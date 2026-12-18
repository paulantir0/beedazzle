# Agent servers

Paul's ask: "some plans will allow you to spin up servers as well … for your agents to SSH into, and set up stuff on
there, but containerized and everything neatly. So you can have a server that people can connect to and authenticate
to." And: "they can be ephemeral, or they turn off whenever they aren't running." The example he gave, a relay for an
end-to-end-encrypted Discord change, is worked through in [AGENT-SERVERS-EXAMPLE.md](AGENT-SERVERS-EXAMPLE.md).

An **agent server** is a small Linux machine (Debian with Node 24, Python and git; the agent is root inside it) that a
person's agent creates through BeeDazzle's MCP tools, runs commands on, gives a service to, puts on the web at
`https://<name>-<handle>.run.beedazzle.app` and opens SSH keys for. It costs money only while it runs.

- **keep** (the default; "Kept" on screen): stops by itself after 15 minutes nobody used it, keeps `/root`, and starts
  again on the next web request, SSH connection or tool call.
- **ephemeral** ("Temporary"): deleted after 30 idle minutes, 24 hours after it was made, or when it's stopped.

"Used" means a tool call, a web request (an open WebSocket counts the whole time), or an open SSH session.

Code: server/src/servers.js (records, states, plans, hours, the idle sweep, the MCP tools, the dashboard API, the
gateway's callbacks); servers-docker.js (this machine's Docker); servers-runner.js (the signed protocol to the AWS
gateway); servers-edge.mjs (web requests in, the proxy out); servers-enter.mjs (what sshd runs per connection);
servers-ctl.js, servers-net.js, servers-keys.js; ops/servers/image/ (the image and its init); ops/servers/ (AWS:
the gateway, provisioning, IAM). The dashboard page is web/src/app/ServersView.tsx. The contract is in
[API.md](API.md#agent-servers-serversrcserversjs), the security model in [SECURITY.md](SECURITY.md#agent-servers).

## The AWS shape: one Fargate task per running server, a small gateway, files in S3

```
 agents (MCP) ──► api.beedazzle.app (Lightsail) ── signed HTTPS ──► gateway (EC2 t4g.small, its own VPC)
 people (web)                │  records, states, plans, hours          ├─ Caddy: *.run.beedazzle.app (wildcard TLS)
                             ◄── signed callbacks: wake, activity ─────├─ edge: wakes a server, forwards to its port
                                                                       ├─ sshd :22 ─► bd-enter ─► ssh into the task
 browsers ── https://relay-ada.run.beedazzle.app ──► gateway ──────────├─ NAT for the tasks, with egress rules
 ssh -i key bd@ssh.run.beedazzle.app ──────────────► gateway           └─ ECS + S3 calls (its instance role)
                                                                             │ RunTask / StopTask
                                                         private subnets ◄───┘
                                                         ┌──────────────┐ ┌──────────────┐
                                                         │ Fargate task │ │ Fargate task │  one per running server,
                                                         │ (microVM)    │ │ (microVM)    │  no AWS credentials,
                                                         └──────┬───────┘ └──────────────┘  no public address
                                                                └─ /root as a snapshot in S3 while stopped
```

- **Servers** are ECS tasks on Fargate, ARM64, one task per running server, from one task definition with per-run
  CPU/memory/environment overrides. Each Fargate task is its own Firecracker microVM. Kept servers run on FARGATE,
  temporary ones on FARGATE_SPOT (an interruption costs a temporary server nothing it was promised). A stopped
  server is no task at all: **nothing runs and nothing is billed but its snapshot in S3**.
- **Files**: only `/root` is kept, as `servers/<id>/root.tar.gz` in a private S3 bucket. The gateway hands the task a
  presigned GET for it at start, uploads a fresh snapshot (presigned PUT) before every planned stop, and keeps a
  presigned PUT URL fresh inside the task so bd-init can save a last snapshot on SIGTERM (a Spot interruption gives
  two minutes). If a restore fails the server refuses to start, so an empty `/root` never overwrites the saved one.
- **The gateway** is the only always-on piece: Caddy with a wildcard certificate for `*.run.beedazzle.app` (DNS-01
  against a Route 53 zone the lead delegates from Porkbun, so no Porkbun keys on the machine), the edge
  (servers-edge.mjs: finds the server for a host name, asks the API to wake it, waits for the port, forwards HTTP and
  WebSockets), sshd with one forced command per key, NAT with egress rules for the tasks' subnets, and the runner
  API the BeeDazzle API calls. Its instance role is the only AWS identity that can start tasks or touch snapshots.
- **The API stays the source of truth**: which servers exist, their states, plans, hours, keys and routes. The gateway
  holds routes and keys only to serve them, and gets the whole set again (`PUT /v1/sync`) whenever the API restarts.

### Why this and not the alternatives

| | Cost while stopped | Isolation | Wake | Operations |
|---|---|---|---|---|
| **Fargate task per running server + S3 snapshots (chosen)** | the snapshot only | microVM per server, no credentials inside, own ENI | 20–40 s (image pull); ~1 s locally | one small gateway to patch; AWS runs the hosts |
| EC2 runner hosts, Docker + gVisor, files on the host | the hosts run all month | gVisor sandbox, shared host kernel underneath | ~1–2 s | patch, scale and drain hosts; a server is pinned to the host holding its files |
| Fargate + ECS Exec for shells | same as chosen | needs a task role (credentials inside every server) and SSM | same | no plain SSH, scp or rsync |
| Lightsail containers | $7+/month per service, always on | fine | n/a | no scale to zero, no SSH |
| Firecracker on our own metal | the metal (~$1,500+/month) | best | < 1 s | a project of its own |
| EFS for files instead of S3 | $0.16–0.30/GB-month | one shared NFS file system: a server with a userspace NFS client can reach other servers' files unless every server gets its own IAM role | same | access points, IAM roles per server |
| EBS volumes per task from snapshots | $0.05/GB-month snapshots | good | slower (volume from snapshot, lazy loading) | ECS infrastructure role, snapshot lifecycle |

The deciding numbers are below: with the expected pattern (agents work in bursts; a relay is busy for some hours a
day), Fargate's per-second billing beats hosts sized for peak at every scale and roughly ties a perfectly packed,
autoscaled fleet, without running one. The price is a slower wake (20–40 s instead of 1–2 s); the edge holds a
request up to 90 s and SSH prints "starting your server…". If wakes need to be faster later, keep one or two
generic tasks warm and hand them a server's snapshot when it wakes (about $14 a month per warm task).

### Monthly cost (us-east-1 list prices on 2026-12-18; verify on the AWS pricing pages before launch)

Per running server-hour, Fargate ARM64 on demand ($0.03238 per vCPU-hour, $0.00356 per GB-hour):

| Size | vCPU / memory | On demand | Spot (about 70% less, temporary servers) |
|---|---|---|---|
| small | 0.5 / 1 GB | **$0.0198** | about $0.006 |
| medium | 1 / 2 GB | **$0.0395** | about $0.012 |

Fixed: gateway t4g.small $12.26, its 20 GB gp3 disk $1.60, its public IPv4 address $3.65, the Route 53 zone $0.50,
ECR (one ~250 MB image) $0.03, a few CloudWatch alarms and logs ~$1: **about $19 a month**. Snapshots $0.023 per
GB-month. Data out of AWS $0.09/GB after the account's free 100 GB a month.

Assuming every person uses their whole 100 server hours a month on small servers, keeps 1 GB of files and sends 1 GB
out:

| People | Server hours | Fargate | S3 | Data out | Fixed | **Total** | Per person |
|---|---|---|---|---|---|---|---|
| 10 | 1,000 | $19.75 | $0.23 | $0 | $19 | **about $39** | $3.90 |
| 100 | 10,000 | $197.50 | $2.30 | $0 | $19 | **about $219** | $2.19 |
| 1,000 | 100,000 | $1,975 | $23 | $81 | $60 (two larger gateways) | **about $2,139** | $2.14 |

The same people on EC2 runner hosts (m7g.xlarge, 4 vCPU / 16 GB, $119 a month on demand, about 14 small servers
each with gVisor overhead), sized for a peak of three times the average number running:

| People | Average running | Peak | Hosts | **Total** |
|---|---|---|---|---|
| 10 | 1.4 | 5 | 1 (t4g.large is enough) | **about $57** |
| 100 | 14 | 41 | 3 | **about $400** |
| 1,000 | 137 | 411 | 30 | **about $3,700** (about $2,300 with a 3-year Savings Plan; less with autoscaling, which needs the files off the hosts anyway) |

Most people will use far less than 100 hours, which makes Fargate's side smaller and leaves the hosts' side unchanged.
A plan with 100 server hours a month costs BeeDazzle about $2 per person on small servers.

## Isolation and threats

| Threat | What stops it |
|---|---|
| Escaping the container | Each server is its own Firecracker microVM (Fargate). Locally, its own container under gVisor when Docker has `runsc`, else runc with every capability but CHOWN, DAC_OVERRIDE, FOWNER, FSETID, KILL, SETGID, SETUID, NET_BIND_SERVICE dropped, `no-new-privileges`, Docker's seccomp and AppArmor profiles. |
| Credentials inside a server | Fargate tasks have no task role, so no AWS credentials exist inside. The EC2 metadata service (169.254.169.254) isn't reachable from Fargate; the task metadata endpoint (169.254.170.2) only describes the task itself. |
| Reaching another server, the gateway's own services, our API's private side, the VPC | Tasks have no public address; their security group accepts connections only from the gateway's, and nothing from other tasks. Their only route out is the gateway's NAT, which drops private, link-local, CGNAT, multicast and reserved ranges (servers-net.js holds the same list for the local proxy). The API is reachable only the way anyone on the internet reaches it. Locally, each server is on its own internal network with no address on the host: it can reach only the edge, whose proxy refuses private addresses by name or number (checked after DNS, then connected to the checked address). |
| One person's data reaching another | No shared file system: snapshots are separate S3 objects reached only through presigned URLs the gateway makes per server. SSH keys are forced into their own server. Owner checks on every tool and route (404 for anyone else's server). |
| Crypto mining | CPU and memory are the plan's size; hours are counted and capped per plan (no hours, no running); idle servers stop; `SERVERS_MAX_RUNNING` caps every account's servers together; AWS Budgets alarms at 50/80/100%. A miner keeps a server "in use" only through tool calls, web requests or SSH, all of which are visible. |
| Spam | Outbound mail ports (25, 465, 587, 2525) are dropped. Locally the proxy allows only ports 80 and 443. |
| Scanning, attacks from our addresses | Outbound new connections are rate-limited per server (gateway nftables; 240 a minute locally), dropped packets are logged for abuse reviews. |
| Phishing and malware on our domain | Only accounts with a paying plan; a public report endpoint (`POST /api/servers/report`); the admin's takedown (off the web, stopped, keys revoked, optionally the whole account barred from servers) and an email to the owner. **Decision before launch:** serve servers from a registrable domain of their own (e.g. a new `beedazzle-run.app`, set as `SERVERS_DOMAIN`) or keep `run.beedazzle.app` and first rename the dashboard's `bd_session` cookie to `__Host-bd_session`: today a page on a subdomain could set a `bd_session` cookie for `beedazzle.app` and sign a visitor into the wrong account. A separate domain also keeps a blocklisting of one bad server from touching beedazzle.app. |
| Noisy neighbours | A microVM each on AWS; locally CPU, memory and process limits per container (`--cpus`, `--memory` with no swap, `--pids-limit 512`, open files 4096/8192). |
| Disk filling | Fargate's 20 GB per task; the snapshot is refused above the size's disk (5 GB small, 10 GB medium); service logs rotate at 1 MB. |
| Cost blowups | Plans cap hours (no overage unless the plan says so), running servers at once and servers in all; `SERVERS_MAX_RUNNING` (50) caps everyone together; temporary servers end after 24 hours; AWS Budgets and a running-task alarm; `SERVERS_PAUSED=1` stops everything. |
| A leaked agent token | It needs the new `servers` permission; the owner sees every server, command (secrets hidden) and key in the server's history and the activity log, and can revoke the token, the keys or delete the server. |
| A forged gateway or API request | HMAC-SHA256 per direction under a secret only the two hold, over method, path, body, time (60 s) and a nonce kept until it expires; TLS; the gateway's API port accepts only the API server's address. |
| SSH tricks | `restrict` keys (no forwarding, no agent, no X11) whose forced command opens only their own server; the command a client sends is passed to the server's own shell as one string, never run on the gateway. |

What is recorded: the account's activity log gets `server_created`, `server_deleted`, `server_exposed`,
`server_key_created`, `server_key_revoked`, `server_taken_down`; every MCP call is a `tool_call` as before. Each server
has its own history (`server_events`): starts with what woke it, stops with why, commands (first 160 characters, with
anything that looks like a secret replaced by "…"), files written, service changes, keys, the address.

## Life of a server

`starting → running → stopping → stopped → starting …`, any step can end in `failed`, and `deleting → deleted`. Each
server's operations run one at a time. A server's row stays after it's deleted (state `deleted`) so its hours stay
countable; deleting the account deletes the rows.

- **Waking**: any tool on a stopped server starts it (`via: agent`); the edge asks to wake it for a web request
  (`via: https`) and waits until its port listens; bd-enter asks for an SSH connection (`via: ssh`). Each wake checks
  the plan again: hours left, servers running at once, the kill switch, takedowns.
- **The sweep** (every minute): stops idle kept servers, deletes idle or expired temporary ones, stops servers of
  accounts past their hours (unless the plan allows overage), without a plan any more, barred or taken down, and
  everything while `SERVERS_PAUSED=1`; notices servers that stopped by themselves (a crash, a Spot interruption) and
  closes their run; finishes deletes that failed half-way.
- **Hours**: every stretch from start to stop is a row in `server_runs` (size, what woke it, why it stopped).
  `servers.usage(userId, from, to)` gives hours in total, per server and per size, to a third of a second; the
  dashboard shows them against the plan's `hours_per_month` for the period (the billing period when the plan gives
  one, else the calendar month).

## Plans (billing)

servers.js reads billing.js's `planLimits(userId)` (synchronous): `{ name, period_start, period_end, prepaid_left_usd,
servers: { max, hours_per_month, sizes, extra_hour_usd, storage_gb } | null }` (null: no servers). Hours count in the
plan's billing period (the calendar month when it gives none). Past `hours_per_month`, a server keeps running only
while prepaid credits can pay `extra_hour_usd` for the next hour: the sweep calls billing's
`chargeServerHours(userId, 1, { ref })` once for every hour started past the allowance (the ref,
`servers:<user>:<period start>:<n>`, makes a repeat free), and stops the account's servers the first time it
answers `ok: false`. Starting is refused (402 `out_of_hours`) while there's neither allowance nor credit for an hour.
`servers.usage(userId, from, to)` gives hours in total, per server and per size for invoices.

server/src/main.js passes billing's `planLimits` and `chargeServerHours` to `createServers` (createApp takes stand-ins
for tests). An account whose plan includes no servers but is listed in `SERVERS_ALLOW` (ids or emails) gets the
trial instead: 2 servers, 1 running, 20 hours, no extra hours. Today Pro includes servers (server/src/plans.js: 2 at
once, 100 hours a month, 10 GB of files, extra hours $0.03 each from prepaid credits); Plus doesn't.

Sizes: billing's `SERVER_SIZES` and servers.js's `SIZES` agree on small, 0.5 vCPU / 1 GB ($0.0198 an hour); a
medium (1 vCPU / 2 GB, $0.0395) can be offered by adding it to `SERVER_SIZES` and a plan's `sizes` in plans.js. A size id servers.js
doesn't know runs as small.

## Running it

Off unless `SERVERS_PROVIDER` is set in /etc/beedazzle/env; then only accounts whose plan includes servers see
anything (the dashboard's Servers page, the `servers` permission, the tools). Turning it on for AWS is in
ops/servers/README.md.

| Setting | Default | |
|---|---|---|
| `SERVERS_PROVIDER` | (off) | `docker` (this machine) or `aws` (the gateway) |
| `SERVERS_RUNNER_URL`, `SERVERS_RUNNER_SECRET` | | the gateway's API and the shared secret (`openssl rand -base64 32`) |
| `SERVERS_DOMAIN` | `run.beedazzle.app` (`localhost` in development) | web addresses are `<name>-<handle>.<domain>` |
| `SERVERS_SSH_HOST`, `SERVERS_SSH_PORT`, `SERVERS_SSH_USER` | `ssh.run.beedazzle.app`, 22, `bd` | what keys are for |
| `SERVERS_IDLE_MINUTES` | 15 | kept servers stop after this long unused |
| `SERVERS_EPHEMERAL_IDLE_MINUTES`, `SERVERS_EPHEMERAL_HOURS` | 30, 24 | temporary servers |
| `SERVERS_MAX_RUNNING` | 50 | all accounts together |
| `SERVERS_PAUSED` | | `1`: stop every server and start none (the kill switch) |
| `SERVERS_ALLOW` | | the trial list, until billing decides |
| `SERVERS_DOCKER_PREFIX`, `SERVERS_STATE_DIR`, `SERVERS_EDGE_PORT`, `SERVERS_URL_PORT`, `SERVERS_DOCKER_RUNTIME`, `SERVERS_LOCAL_SSHD_PORT` | `bd-`, `<data>/servers`, 8899, (none), `auto`, (none) | the Docker provider |

Limits per server (LIMITS in config.js): a command runs at most 5 minutes, its stdout and stderr are each cut at
100 KB, a written file is at most 1 MB, 10 SSH keys at once (a new one past that replaces the oldest), 120 server
tool calls a minute per account.

### On this machine (development and tests)

```
SERVERS_PROVIDER=docker SERVERS_ALLOW=you@example.com SERVERS_URL_PORT=8899 SERVERS_LOCAL_SSHD_PORT=2222 npm --prefix server run dev
```

The Docker provider builds the image from ops/servers/image on first use and behaves like AWS: a server is a
container on an internal network with no address on the host (Docker 28.2+), stopping removes the container and keeps
only its `/root` volume, starting makes a fresh one, and the edge container (published on 127.0.0.1:8899) forwards
`http://<name>-<handle>.localhost:8899` and wakes servers. Outbound traffic goes only through the edge's proxy
(`HTTP_PROXY`), which allows public addresses on ports 80 and 443. With `SERVERS_LOCAL_SSHD_PORT` it runs an sshd as
you on 127.0.0.1 that takes the servers' keys (log in as your own user). runc locally is not a boundary between
strangers; install gVisor (`runsc`) for that.

`node --test server/test/servers-docker.test.js` runs the whole thing on real containers (all named `bd-test-`) and
removes them; CI skips it unless `BEEDAZZLE_DOCKER_TEST=1`.

## Not done yet

- Wire billing's `planLimits` and `chargeServerHours` in main.js once billing is merged, and its sizes to Fargate
  pairs (above).
- The decision on the domain or the `__Host-` session cookie (above), before the first public server.
- A report form on the website (the endpoint exists), and an admin view of reports (the API exists:
  `GET /api/servers/admin/reports`, `POST /api/servers/:id/takedown`).
- Per-server bandwidth accounting from the gateway (counted per connection today, logged on drops only).
- Faster wakes with warm tasks, if 20–40 s turns out to matter.
