#!/usr/bin/env bash
# Deploys the agent-server gateway (ops/servers/README.md): its code, in the repo's layout, and its
# config files to /opt/beedazzle-gateway on the instance, through SSM Run Command (no SSH). The bundle
# goes to the files bucket under gateway/ and the instance fetches it with a 15-minute presigned URL,
# so the instance role needs no access to it. The settings come from provision.sh's env file.
#   bash ops/servers/deploy-gateway.sh          (BD_GATEWAY_ENV=… for another env file)
# Needs the AWS CLI v2 with credentials that ops/servers/iam/lead-provision-policy.json allows.
set -euo pipefail
cd "$(dirname "$0")/../.."

ENV_FILE=${BD_GATEWAY_ENV:-${XDG_CONFIG_HOME:-$HOME/.config}/beedazzle/servers-gateway.env}
[ -f "$ENV_FILE" ] || { echo "No $ENV_FILE: run ops/servers/provision.sh first." >&2; exit 1; }
get() { sed -n "s/^$1=//p" "$ENV_FILE" | tail -1; }
REGION=$(get AWS_REGION)
BUCKET=$(get FILES_BUCKET)
INSTANCE=$(get GATEWAY_INSTANCE)
[ -n "$REGION" ] && [ -n "$BUCKET" ] && [ -n "$INSTANCE" ] || { echo "$ENV_FILE lacks AWS_REGION, FILES_BUCKET or GATEWAY_INSTANCE." >&2; exit 1; }

# A gateway that fails its tests isn't sent.
(cd server && node --test test/servers-gateway.test.js >/dev/null) || { echo "gateway tests failed; not deploying" >&2; exit 1; }

STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/code/server/src" "$STAGE/code/ops/servers/gateway"
cp server/package.json "$STAGE/code/server/" # "type": "module" for the .js files
for f in servers-runner.js servers-edge.mjs servers-ctl.js servers-enter.mjs servers-net.js servers-keys.js ai-bedrock.js; do
  cp "server/src/$f" "$STAGE/code/server/src/"
done
cp ops/servers/gateway/* "$STAGE/code/ops/servers/gateway/"
VERSION=$(git describe --always --dirty)
{ cat "$ENV_FILE"; echo "BD_GATEWAY_VERSION=$VERSION"; } >"$STAGE/gateway.env"
tar -C "$STAGE" -czf "$STAGE/bundle.tgz" code gateway.env
SHA=$(sha256sum "$STAGE/bundle.tgz" | cut -d' ' -f1)
aws --region "$REGION" s3 cp "$STAGE/bundle.tgz" "s3://$BUCKET/gateway/$SHA.tgz" --only-show-errors
URL=$(aws --region "$REGION" s3 presign "s3://$BUCKET/gateway/$SHA.tgz" --expires-in 900)
case "$URL" in https://*) ;; *) echo "unexpected presigned URL" >&2; exit 1 ;; esac
case "$URL" in *"'"*) echo "unexpected quote in the presigned URL" >&2; exit 1 ;; esac

# What runs on the instance, as root (Run Command's shell is sh; the work is done by bash).
{
  printf "export URL='%s' SHA=%s\n" "$URL" "$SHA"
  echo "bash <<'BD_REMOTE'"
  cat <<'REMOTE'
set -euo pipefail
[ -f /var/lib/cloud/instance/bd-bootstrap-done ] || { echo "The first boot hasn't finished: /var/log/cloud-init-output.log" >&2; exit 1; }
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
curl -fsS --retry 3 -o "$work/bundle.tgz" "$URL"
echo "$SHA  $work/bundle.tgz" | sha256sum -c - >/dev/null
tar -xzf "$work/bundle.tgz" -C "$work"
G=/opt/beedazzle-gateway
E=/etc/beedazzle-gateway
S=$G/ops/servers/gateway
rsync -a --delete "$work/code/" "$G/"
chown -R root:root "$G" && chmod -R u=rwX,go=rX "$G"
install -d -m 0755 "$E"
install -m 0600 "$work/gateway.env" "$E/env" # read by systemd itself; holds no secret
setting() { sed -n "s/^$1=//p" "$E/env" | tail -1; }

# The sshd for people's agents: its config, its host key (made once, then kept), the forced command.
install -m 0644 "$S/sshd_config" "$E/sshd_config"
[ -f "$E/ssh_host_ed25519_key" ] || ssh-keygen -q -t ed25519 -N '' -C ssh.run.beedazzle.app -f "$E/ssh_host_ed25519_key"
install -m 0755 "$S/bd-enter" /usr/local/bin/bd-enter
install -d -m 0755 /run/sshd # sshd -t wants it, and no sshd has run yet on a new instance
/usr/sbin/sshd -t -f "$E/sshd_config"

# Firewall and NAT, checked before they replace the rules in force.
printf 'define api_ip = %s\ndefine task_net = %s\ndefine vpc_net = %s\ndefine bd_uid = %s\n' \
  "$(setting API_IP)" "$(setting TASK_CIDR)" "$(setting VPC_CIDR)" "$(id -u bd)" >"$E/nft-vars.nft"
nft -c -f "$S/nftables.conf"
install -m 0644 "$S/nftables.conf" /etc/nftables.conf
systemctl enable nftables >/dev/null 2>&1
nft -f /etc/nftables.conf
systemctl start nftables # the same rules again on a new instance, so the unit shows as active

# Caddy: the Route 53 module finds the instance role by itself and needs only the region.
caddy validate --config "$S/Caddyfile" --adapter caddyfile >/dev/null
printf '[Service]\nEnvironment=AWS_REGION=%s\n' "$(setting AWS_REGION)" >"$work/caddy.conf"
install -d /etc/systemd/system/caddy.service.d
caddy=start
cmp -s "$S/Caddyfile" /etc/caddy/Caddyfile || { install -m 0644 "$S/Caddyfile" /etc/caddy/Caddyfile; caddy=reload; }
cmp -s "$work/caddy.conf" /etc/systemd/system/caddy.service.d/beedazzle.conf || { install -m 0644 "$work/caddy.conf" /etc/systemd/system/caddy.service.d/beedazzle.conf; caddy=restart; }
install -d -o caddy -g caddy /var/log/caddy
chown -R caddy:caddy /var/log/caddy # validate, as root, may have made the log file

install -m 0644 "$S/beedazzle-gateway.service" "$S/beedazzle-sshd.service" /etc/systemd/system/
systemctl daemon-reload
systemctl enable beedazzle-gateway beedazzle-sshd caddy >/dev/null 2>&1
systemctl restart beedazzle-gateway
systemctl reload-or-restart beedazzle-sshd
case "$caddy" in
  restart) systemctl restart caddy ;;
  reload) systemctl reload caddy || systemctl restart caddy ;;
  *) systemctl start caddy ;;
esac
sleep 3
systemctl is-active beedazzle-gateway beedazzle-sshd caddy nftables
journalctl -u beedazzle-gateway -n 3 --no-pager -o cat
echo "ssh host key: $(ssh-keygen -lf "$E/ssh_host_ed25519_key.pub")"
echo "known_hosts: ssh.run.beedazzle.app $(cut -d' ' -f1,2 "$E/ssh_host_ed25519_key.pub")"
REMOTE
  echo "BD_REMOTE"
} >"$STAGE/remote.sh"
node -e 'process.stdout.write(JSON.stringify({ commands: [require("fs").readFileSync(0, "utf8")], executionTimeout: ["600"] }))' <"$STAGE/remote.sh" >"$STAGE/params.json"

CID=$(aws --region "$REGION" ssm send-command --instance-ids "$INSTANCE" --document-name AWS-RunShellScript \
  --comment "beedazzle-gateway $VERSION" --parameters "file://$STAGE/params.json" --query Command.CommandId --output text)
echo "deploying $VERSION to $INSTANCE (command $CID)"
while :; do
  sleep 4
  STATUS=$(aws --region "$REGION" ssm get-command-invocation --command-id "$CID" --instance-id "$INSTANCE" --query Status --output text 2>/dev/null || echo Pending)
  case "$STATUS" in Pending | InProgress | Delayed) ;; *) break ;; esac
done
aws --region "$REGION" ssm get-command-invocation --command-id "$CID" --instance-id "$INSTANCE" --query StandardOutputContent --output text
aws --region "$REGION" ssm get-command-invocation --command-id "$CID" --instance-id "$INSTANCE" --query StandardErrorContent --output text >&2
[ "$STATUS" = Success ] || { echo "deploy: $STATUS" >&2; exit 1; }
echo "deployed $VERSION"
