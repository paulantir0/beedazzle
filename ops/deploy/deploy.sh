#!/usr/bin/env bash
# Deploy TamperAgent to its server: the API (server/), the website (web/dist), Caddy and systemd
# config. Run from the repo root:   npm run deploy            (or: bash ops/deploy/deploy.sh)
#
#   TA_HOST   ssh destination (default: ubuntu@tamperagent.com)
#   TA_KEY    ssh key (default: ~/.ssh/tamperagent_lightsail)
#   --api-only / --web-only to deploy one half.
# Secrets live only on the server in /etc/tamperagent/env; this script never copies them.
set -euo pipefail
cd "$(dirname "$0")/../.."

HOST=${TA_HOST:-ubuntu@tamperagent.com}
KEY=${TA_KEY:-$HOME/.ssh/tamperagent_lightsail}
SSH=(ssh -i "$KEY" -o IdentitiesOnly=yes -o IdentityAgent=none -o StrictHostKeyChecking=accept-new -o ConnectTimeout=15)
RSYNC_SSH="ssh -i $KEY -o IdentitiesOnly=yes -o IdentityAgent=none -o StrictHostKeyChecking=accept-new"
DO_API=1
DO_WEB=1
case "${1-}" in
  --api-only) DO_WEB=0 ;;
  --web-only) DO_API=0 ;;
esac

if [ "$DO_WEB" = 1 ]; then
  node scripts/verify-macos-download.mjs
  node scripts/verify-linux-download.mjs
  node scripts/verify-windows-download.mjs
  # npm run passes the user's npm config down as npm_config_*; a user-level allow-scripts makes a nested
  # project install fail (EALLOWSCRIPTS), so drop it here.
  (cd web && env -u npm_config_allow_scripts npm ci --no-audit --no-fund --loglevel=error && npm run build | tail -3) || { echo "web build failed; not deploying" >&2; exit 1; }
fi
if [ "$DO_API" = 1 ]; then
  (cd server && npm test >/dev/null) || { echo "server tests failed; not deploying" >&2; exit 1; }
fi

"${SSH[@]}" "$HOST" 'mkdir -p /tmp/ta-deploy/server /tmp/ta-deploy/web'
if [ "$DO_API" = 1 ]; then
  rsync -az --delete -e "$RSYNC_SSH" server/src server/package.json server/package-lock.json "$HOST:/tmp/ta-deploy/server/"
fi
if [ "$DO_WEB" = 1 ]; then
  rsync -az --delete -e "$RSYNC_SSH" web/dist/ "$HOST:/tmp/ta-deploy/web/"
fi
rsync -az -e "$RSYNC_SSH" ops/deploy/Caddyfile ops/deploy/tamperagent.service "$HOST:/tmp/ta-deploy/"

"${SSH[@]}" "$HOST" "sudo DO_API=$DO_API DO_WEB=$DO_WEB bash -s" <<'REMOTE'
set -euo pipefail
APP=/opt/tamperagent
if [ "$DO_API" = 1 ]; then
  rsync -a --delete /tmp/ta-deploy/server/ "$APP/server/"
  cd "$APP/server" && npm ci --omit=dev --no-audit --no-fund --loglevel=error
  chown -R root:root "$APP/server" && chmod -R a+rX "$APP/server"
fi
if [ "$DO_WEB" = 1 ]; then
  rsync -a --delete /tmp/ta-deploy/web/ "$APP/web/"
  chown -R root:root "$APP/web" && chmod -R a+rX "$APP/web"
fi
if ! cmp -s /tmp/ta-deploy/tamperagent.service /etc/systemd/system/tamperagent.service; then
  install -m 0644 /tmp/ta-deploy/tamperagent.service /etc/systemd/system/tamperagent.service
  systemctl daemon-reload
  systemctl enable tamperagent >/dev/null 2>&1
fi
if ! cmp -s /tmp/ta-deploy/Caddyfile /etc/caddy/Caddyfile; then
  caddy validate --config /tmp/ta-deploy/Caddyfile --adapter caddyfile >/dev/null 2>&1 || caddy validate --config /tmp/ta-deploy/Caddyfile --adapter caddyfile
  install -m 0644 /tmp/ta-deploy/Caddyfile /etc/caddy/Caddyfile
  # validate runs as root and can create the log file; Caddy itself runs as caddy.
  mkdir -p /var/log/caddy && chown -R caddy:caddy /var/log/caddy
  systemctl reload caddy 2>/dev/null || systemctl restart caddy
fi
[ "$DO_API" = 1 ] && systemctl restart tamperagent
for i in $(seq 1 20); do
  curl -fsS http://127.0.0.1:8787/healthz >/dev/null 2>&1 && break
  sleep 0.5
done
curl -fsS http://127.0.0.1:8787/healthz >/dev/null && echo "api healthy"
rm -rf /tmp/ta-deploy
REMOTE
echo "deployed to $HOST"
