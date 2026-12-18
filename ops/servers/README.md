# Agent servers on AWS

People's AI agents create small Linux servers through BeeDazzle's MCP tools: run commands, deploy a service,
open a port as `https://<name>-<handle>.run.beedazzle.app`, and SSH in with a key made for that server.
Temporary servers are deleted when idle (30 minutes) or at their maximum lifetime; kept servers stop when
idle and keep only `/root`, which comes back on the next SSH connection, web request or tool call. We pay
only while a server runs.

The API (`server/src/servers.js`, on Lightsail) owns the records, states, quotas, idle timers and hours. It
drives a gateway on AWS over the signed runner protocol (`server/src/servers-runner.js`), and the gateway
does the work on ECS Fargate. The local Docker provider (`server/src/servers-docker.js`) is the same thing
on one machine, for development and tests.

```
  agents (MCP)          browsers                         people's agents (ssh)
       |                    |  https://<name>-<handle>.run.beedazzle.app   |  ssh bd@ssh.run.beedazzle.app
       v                    v                                               v
  api.beedazzle.app   +-------------------- gateway: EC2 t4g.small, Elastic IP ---------------------+
  (Lightsail)         | Caddy :443  *.run.beedazzle.app (wildcard cert, DNS-01 in Route 53)          |
    |   ^             |    -> ingress 127.0.0.1:8080 (servers-edge.mjs: wakes stopped servers)       |
    |   |  wake,      | Caddy :7443 gw.run.beedazzle.app (only the API's IP) -> runner API :7070     |
    |   |  activity,  | beedazzle-sshd :22 (user bd) -> bd-enter -> control socket -> ssh into task  |
    |   |  events     | beedazzle-gateway (Node): runner API, Fargate, ingress, keys, control socket |
    |   +-------------| nftables: NAT for the servers' subnets, egress filter, rate limit           |
    +---------------->+----------------------------------+-------------------------------------------+
     signed requests                                     | 10.42.0.0/24 public | route 0.0.0.0/0 -> gateway ENI
                                                         v
                            private subnets 10.42.128.0/20 (AZ a), 10.42.144.0/20 (AZ b), no public IPs
                            +----------------+ +----------------+
                            | Fargate task   | | Fargate task   |  one per running server, ARM64,
                            | bd-init, sshd  | | (Spot when     |  no task role, reachable only
                            | the service    | |  temporary)    |  from the gateway
                            +----------------+ +----------------+
                                    | /root snapshots (presigned URLs)
                                    v
                            S3 bd-servers-files-<account>-<region>/servers/<id>/root.tar.gz
```

## The pieces

| What | Where | What it does |
| --- | --- | --- |
| Runner API | `gateway/gateway.mjs` | Every `/v1/...` endpoint of `servers-runner.js`, signatures checked with `verifyRequest` and a nonce cache (60 s window, one use each). |
| Fargate backend | `gateway/fargate.mjs` | `start`: RunTask on the one task definition `beedazzle-server` with the size (`overrides.cpu`/`memory`, rounded up to a Fargate pair) and the environment (`BD_SERVER_ID`, `BD_SERVER_NAME`, `BD_KEEP_FILES`, `BD_DISK_MB`, `BD_TRANSPORT_KEY`, `BD_RESTORE_URL` only when a snapshot exists), FARGATE_SPOT for temporary servers (FARGATE when Spot has no room), then waits for `/run/beedazzle/ready`. `stop`: snapshot of `/root` over SSH, then StopTask. `remove`: StopTask, delete the snapshot (again 5 minutes later, in case a SIGTERM upload was under way). `exec`/`files`: over SSH. `list`: ListTasks + DescribeTasks. Every minute: tasks that stopped by themselves become `interrupted`/`exited`/`failed` events, tasks no record knows are stopped, snapshot URLs are renewed. |
| AWS without the SDK | `gateway/aws.mjs` | IMDSv2 credentials, ECS and SSM over JSON 1.1 signed with `signV4` (`server/src/ai-bedrock.js`), S3 presigned URLs (single path encoding, `UNSIGNED-PAYLOAD`). |
| Transport | `fargate.mjs` `runSsh` | A new ed25519 key pair for each start (`sshKeyPair` from `server/src/servers-keys.js`): the public half goes to the task as `BD_TRANSPORT_KEY`, the private half stays in `/var/lib/beedazzle-gateway/tasks/<id>/` (`key` 0600 for the gateway, `key-enter` 0640 for bd-enter). No config files, agents, forwarding or escape character. |
| Ingress | `server/src/servers-edge.mjs` | `resolve(host)` looks the route up; a stopped server is woken through the API (`/v1/servers/runner/wake`, which calls our `/start`), and `woke` tells the edge to wait for the port. Activity is sent to the API every 30 s. |
| SSH | `gateway/sshd_config`, `beedazzle-sshd.service`, `bd-enter` | A second sshd on port 22, user `bd`, public keys only. Each line of `/var/lib/beedazzle-gateway/ssh/authorized_keys` is `restrict,pty,command="/usr/local/bin/bd-enter <server id> <key id>" ssh-ed25519 <key> <key id>`, written whole and renamed into place. bd-enter (`server/src/servers-enter.mjs`) asks the control socket `enter`; the answer is the ssh into the task (`-tt` for a terminal, `-s sftp` for scp/sftp, the command as one string otherwise). |
| Control socket | `/run/beedazzle-gateway/ctl.sock` (`servers-ctl.js`) | `route`, `who`, `activity`, `enter`; group `bd`, mode 0660. |
| Caddy | `gateway/Caddyfile` | Built with `caddy-dns/route53`: one wildcard certificate for `*.run.beedazzle.app` and one for `gw.run.beedazzle.app`, by DNS-01 with the instance role. HSTS, no `Server`/`Via`, 100 MB bodies, 64 KB headers. |
| NAT and egress | `gateway/nftables.conf` | Servers go out only through the gateway (their route table points 0.0.0.0/0 at its ENI; source/dest check off). Dropped and logged (10 a minute): private, shared, loopback, link-local (metadata) and reserved addresses, the API except HTTPS, mail ports 25/465/587/2525, UDP other than 53/123/443, more than 20 new connections a second (burst 200) per server. SSH sessions (user `bd`) may only reach a server's port 22. |
| Provisioning | `provision.sh` | Everything below, idempotent, with `--dry-run`. |
| Deploying | `deploy-gateway.sh` | Code and config to `/opt/beedazzle-gateway` through SSM Run Command. |
| IAM | `iam/*.json` | Templates (`ACCOUNT_ID`, `REGION`, `BUCKET_NAME`, `RUN_ZONE_ID` filled in by provision.sh). |

State on the gateway: `/var/lib/beedazzle-gateway/state.json` (routes, keys, tasks, which servers have a
snapshot; 0600, written atomically). If it is lost, the API's next restart sends routes and keys again
(`PUT /v1/sync`), snapshots are found in S3, and tasks no record knows are stopped within 5 minutes.

### What keeps whom out

- Servers have no AWS credentials (no task role; the execution role only pulls the image and writes logs),
  no public IP, no inbound from anything but the gateway's security group, and no route to each other's
  ports (no self rule in `bd-servers`). They can't reach the gateway's own services or its metadata service.
- A server's files live only in its own task and its own S3 object, reached through presigned URLs for that
  one key; never a shared file system.
- The runner API is reachable only from the API's static IP (security group and nftables), over TLS, and
  every request is signed for its method, path, body and time, usable once.
- A key opens only its own server: the forced command is fixed by the gateway from checked ids, and
  sshd allows no forwarding, environment, rc files or agent. The inner ssh runs with `-e none` and
  `ClearAllForwardings`, and nftables lets user `bd` reach only servers' port 22.
- The gateway's role can run only `beedazzle-server` tasks in `bd-servers`, pass only the execution role,
  touch only `servers/*` in the bucket, write only `_acme-challenge` TXT records in the run zone, and read
  only the runner secret. Admins come in through SSM Session Manager; there is no SSH for admins.

## Provisioning

You need the AWS CLI v2, Docker with buildx (the image is built for linux/arm64), Node 24, and credentials
whose policy is `iam/lead-provision-policy.json` (fill in `ACCOUNT_ID` and `REGION`), approved by Paul.

1. Check the pinned versions at the top of `provision.sh` (Node, Go, Caddy, xcaddy, caddy-dns/route53) and
   the prices in "Costs" below against the AWS pricing pages.
2. Look first: `bash ops/servers/provision.sh --dry-run --api-ip <API static IP> --alert-email <address>`
   prints every call it would make and calls nothing.
3. Run it for real with the same flags (`--budget 100`, `--alarm-vcpus 40`, `--region us-east-1` and
   `--azs us-east-1a,us-east-1b` are the defaults). It prints every id and writes the gateway's settings to
   `~/.config/beedazzle/servers-gateway.env` (no secrets in it). It creates: the VPC `bd-servers`
   (10.42.0.0/16) with its internet gateway, the public subnet and two private ones, their route tables and a
   free S3 gateway endpoint; security groups `bd-gateway` and `bd-servers`; the bucket (public access
   blocked, SSE-S3, HTTPS only, unfinished uploads aborted after a day); the log group `/beedazzle/servers`
   (7 days); the ECR repository `beedazzle-server` (scan on push, immutable tags, newest 5 kept) with the
   image and the task definition `beedazzle-server`; the cluster `bd-servers` with FARGATE and FARGATE_SPOT;
   the roles `bd-gateway` and `bd-servers-execution`; the runner secret in Parameter Store; the Route 53 zone
   `run.beedazzle.app` with `*`, `gw` and `ssh` pointing at the Elastic IP; the gateway instance (Ubuntu
   24.04 arm64, IMDSv2 only, hop limit 1, encrypted 20 GB gp3, source/dest check off); the budget `bd-servers`
   (emails at 50, 80 and 100%, counting only the services servers use, not Bedrock); the alarms
   `bd-servers-fargate-vcpus` and `bd-servers-gateway-down` on the SNS topic `bd-servers-alarms`.
4. At Porkbun, add the four NS records it prints for `run.beedazzle.app` (a delegation: Porkbun keeps
   `beedazzle.app`, Route 53 answers for `run.beedazzle.app`). Check with `dig NS run.beedazzle.app`.
5. Confirm the SNS subscription email.
6. Check the Fargate vCPU quotas it prints (new accounts get few). At 0.5 vCPU a server, the quota divided by
   0.5 is how many run at once; ask Service Quotas for more before launch.
7. Wait for the instance's first boot (about 10 minutes: it builds Caddy). Watch it with
   `aws ssm start-session --target <instance id>` then `tail -f /var/log/cloud-init-output.log`.
8. `bash ops/servers/deploy-gateway.sh`. It runs the gateway's tests, sends the bundle, installs the units,
   sshd, nftables and Caddy config, starts everything and prints the SSH host key.

New server image (after a change in `ops/servers/image/`): `bash ops/servers/provision.sh --image-only`.
Running servers keep their image until they stop. New gateway code: `bash ops/servers/deploy-gateway.sh`.
If the API's static IP changes, run provision.sh with the new `--api-ip`, remove the old 7443 rule from
`bd-gateway`, and deploy again (nftables has the address too).

## Turning it on

This also puts the Pro plan on sale, if paid plans are on. Afterwards run `ops/stripe/setup-stripe.mjs --live --servers`
(ops/stripe/README.md), so Plus subscribers can switch to it.

1. Read the secret (never paste it anywhere else):
   `aws ssm get-parameter --name /beedazzle/servers/runner-secret --with-decryption --query Parameter.Value --output text`
2. On the API server, add to `/etc/beedazzle/env`:
   ```
   SERVERS_PROVIDER=aws
   SERVERS_RUNNER_URL=https://gw.run.beedazzle.app:7443
   SERVERS_RUNNER_SECRET=…            # the value from step 1
   SERVERS_DOMAIN=run.beedazzle.app
   SERVERS_SSH_HOST=ssh.run.beedazzle.app
   SERVERS_SSH_PORT=22
   ```
   and `sudo systemctl restart beedazzle`. On start the API sends the gateway every route and key (sync).
   Only accounts whose plan includes servers (or `SERVERS_ALLOW`) get them.

## Smoke test

1. From the API server, the gateway answers and refuses what isn't signed:
   `curl -s https://gw.run.beedazzle.app:7443/v1/health` gives `{"error":…,"code":"unsigned"}`. Signed:
   ```
   sudo bash -c 'set -a; . /etc/beedazzle/env; cd /opt/beedazzle/server && node --input-type=module -e "
     import { createRunnerClient } from \"./src/servers-runner.js\";
     const c = createRunnerClient({ url: process.env.SERVERS_RUNNER_URL, secret: process.env.SERVERS_RUNNER_SECRET });
     console.log(await c.health(), await c.list());"'
   ```
   gives `{ ok: true, provider: 'aws', version: … } []`.
2. With an agent connected to BeeDazzle (an allowed account): create a temporary server, run `uname -m`
   (`aarch64`), start `python3 -m http.server 8080` in it and expose port 8080; open its address in a browser.
3. Make an SSH key for it and `ssh` in; `scp` a file in and out; `sftp`.
4. Create a kept server, write a file in `/root`, stop it, open its address (it wakes, the file is there).
5. Delete both. `aws ecs list-tasks --cluster bd-servers` is empty, and
   `aws s3 ls s3://bd-servers-files-<account>-<region>/servers/` no longer lists them.
6. On the gateway (Session Manager): `journalctl -u beedazzle-gateway -n 50`, `journalctl -k | grep bd-drop`
   (try `curl http://169.254.169.254/` and `nc -vz smtp.example.com 25` from a server first: both dropped).

## Turning it off, and the kill switch

- Stop everything and start nothing: `SERVERS_PAUSED=1` in `/etc/beedazzle/env`, restart the API. It stops
  every running server (kept ones save their files first).
- Turn the feature off: remove `SERVERS_PROVIDER` and restart. Running tasks are then nobody's: stop them
  with the kill switch below.
- The kill switch, from any machine with the lead's credentials, whatever the API is doing (each task
  gets SIGTERM, so kept servers still upload their files):
  ```
  aws ecs list-tasks --cluster bd-servers --desired-status RUNNING --query taskArns --output text | tr '\t' '\n' |
    while read -r t; do [ -n "$t" ] && aws ecs stop-task --cluster bd-servers --task "$t" --reason "BeeDazzle: kill switch" >/dev/null; done
  ```
  To keep new ones from starting too: `aws ssm start-session --target <gateway>` and
  `sudo systemctl stop beedazzle-gateway` (the runner API, ingress and SSH all stop answering).
- Stop paying for the gateway: stop the instance (the Elastic IP and the volume are still billed).

## Costs

List prices for us-east-1 as of December 2026, **to check on the AWS pricing pages before launch** (EC2,
Fargate, S3, VPC public IPv4, Route 53, CloudWatch, data transfer). Free tiers aren't counted.

Fixed, a month (730 hours):

| | |
| --- | --- |
| Gateway t4g.small on demand ($0.0168/h) | $12.26 |
| EBS 20 GB gp3 ($0.08/GB) | $1.60 |
| Elastic IP, public IPv4 ($0.005/h) | $3.65 |
| Route 53 zone | $0.50 |
| **Fixed** | **$18.01** |
| Also: CloudWatch Logs ($0.50/GB in, $0.03/GB stored), ECR (~1.5 GB at $0.10/GB), alarms ($0.10 each) | about $1 |

Per server-hour, Fargate Linux/ARM on demand: $0.03238 per vCPU-hour + $0.00356 per GB-hour. Fargate Spot is
roughly 70% less (it varies). The default 20 GB of task storage costs nothing.

| Size | On demand | Spot (about) |
| --- | --- | --- |
| 0.25 vCPU, 0.5 GB | $0.0099/h | $0.0030/h |
| 0.5 vCPU, 1 GB | $0.0198/h | $0.0059/h |
| 1 vCPU, 2 GB | $0.0395/h | $0.0119/h |
| 2 vCPU, 4 GB | $0.0790/h | $0.0237/h |

A month, assuming each user runs 100 server-hours on 0.5 vCPU / 1 GB, keeps 1 GB of files in S3
($0.023/GB) and sends 1 GB out to the internet ($0.09/GB). Kept servers run on demand and temporary ones on
Spot, so a real month falls between the two totals.

| Users | Server-hours | Compute on demand | Compute on Spot | Files | Data out | Fixed | **Total, on demand** | **Total, Spot** |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 10 | 1,000 | $19.75 | $5.93 | $0.23 | $0.90 | $18.01 | **$38.89** | **$25.07** |
| 100 | 10,000 | $197.50 | $59.25 | $2.30 | $9.00 | $18.01 | **$226.81** | **$88.56** |
| 1,000 | 100,000 | $1,975.00 | $592.50 | $23.00 | $90.00 | $18.01 | **$2,106.01** | **$723.51** |

Notes: a NAT instance has no per-GB charge (a NAT Gateway would add $0.045/GB and $33/month). Servers in
the second zone pay $0.01/GB each way to reach the gateway. At 1,000 users about 140 servers run at once on
average: the gateway should be a t4g.medium or larger by then (one t4g.small is also a single point of
failure; EC2 recovers it on hardware faults). A service that logs a lot costs $0.50 per GB in CloudWatch Logs.

## Known limits, before launch

- `*.run.beedazzle.app` is the same site as `beedazzle.app`: a server's page can set cookies for
  `beedazzle.app` and send same-site requests to it, and `SameSite=Lax` doesn't stop those. Put servers on a
  domain of their own (or at least get `run.beedazzle.app` onto the Public Suffix List and give the API's
  cookies the `__Host-` prefix) before people's servers are public.
- One gateway in one zone: if it is down, servers can't be reached or started (running ones keep running).
- The SSH host key is made on the gateway's first deploy and printed then; the API doesn't hand it out yet
  (`known_hosts` line from deploy-gateway.sh's output).
