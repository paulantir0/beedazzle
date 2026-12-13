#!/usr/bin/env bash
# Deploy BeeDazzle to its server: the API (server/), the website (web/dist), Caddy and systemd
# config. Run from the repo root:   npm run deploy            (or: bash ops/deploy/deploy.sh)
#
#   BD_HOST   ssh destination (default: ubuntu@beedazzle.app)
#   BD_KEY    ssh key (default: ~/.ssh/beedazzle_lightsail)
#   --api-only / --web-only to deploy one half.
# Secrets live only on the server in /etc/beedazzle/env; this script never copies them.
set -euo pipefail
cd "$(dirname "$0")/../.."

HOST=${BD_HOST:-ubuntu@beedazzle.app}
KEY=${BD_KEY:-$HOME/.ssh/beedazzle_lightsail}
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

"${SSH[@]}" "$HOST" 'mkdir -p /tmp/bd-deploy/server /tmp/bd-deploy/web'
if [ "$DO_API" = 1 ]; then
  rsync -az -e "$RSYNC_SSH" ops/deploy/beedazzle-traffic.{service,timer} "$HOST:/tmp/bd-deploy/"
  rsync -az --delete -e "$RSYNC_SSH" server/src server/package.json server/package-lock.json "$HOST:/tmp/bd-deploy/server/"
fi
if [ "$DO_WEB" = 1 ]; then
  rsync -az --delete -e "$RSYNC_SSH" web/dist/ "$HOST:/tmp/bd-deploy/web/"
fi
rsync -az -e "$RSYNC_SSH" ops/deploy/Caddyfile ops/deploy/beedazzle.service "$HOST:/tmp/bd-deploy/"

"${SSH[@]}" "$HOST" "sudo DO_API=$DO_API DO_WEB=$DO_WEB bash -s" <<'REMOTE'
set -euo pipefail
APP=/opt/beedazzle
if [ "$DO_API" = 1 ]; then
  rsync -a --delete /tmp/bd-deploy/server/ "$APP/server/"
  cd "$APP/server" && npm ci --omit=dev --no-audit --no-fund --loglevel=error
  chown -R root:root "$APP/server" && chmod -R a+rX "$APP/server"
fi
if [ "$DO_WEB" = 1 ]; then
  rsync -a --delete /tmp/bd-deploy/web/ "$APP/web/"
  chown -R root:root "$APP/web" && chmod -R a+rX "$APP/web"
fi
if ! cmp -s /tmp/bd-deploy/beedazzle.service /etc/systemd/system/beedazzle.service; then
  install -m 0644 /tmp/bd-deploy/beedazzle.service /etc/systemd/system/beedazzle.service
  systemctl daemon-reload
  systemctl enable beedazzle >/dev/null 2>&1
fi
if ! cmp -s /tmp/bd-deploy/Caddyfile /etc/caddy/Caddyfile; then
  caddy validate --config /tmp/bd-deploy/Caddyfile --adapter caddyfile >/dev/null 2>&1 || caddy validate --config /tmp/bd-deploy/Caddyfile --adapter caddyfile
  install -m 0644 /tmp/bd-deploy/Caddyfile /etc/caddy/Caddyfile
  # validate runs as root and can create the log file; Caddy itself runs as caddy.
  mkdir -p /var/log/caddy && chown -R caddy:caddy /var/log/caddy
  systemctl reload caddy 2>/dev/null || systemctl restart caddy
fi
if [ "$DO_API" = 1 ]; then
  # Keep the reader separate from the API. Only the report inherits the API group.
  install -d -m 2750 -o caddy -g beedazzle "$APP/traffic"
  install -m 0644 /tmp/bd-deploy/beedazzle-traffic.{service,timer} /etc/systemd/system/
  systemctl daemon-reload
  systemctl restart beedazzle
  systemctl enable --now beedazzle-traffic.timer
  systemctl start beedazzle-traffic.service
  sudo -u beedazzle /usr/local/bin/node -e '
    const r = JSON.parse(require("fs").readFileSync("/opt/beedazzle/traffic/report.json", "utf8"))
    if (!(r.generatedAt > Date.now() - 600000 && r.windows?.[7]?.series?.length)) process.exit(1)
  '
  echo "traffic report ready"
fi
for i in $(seq 1 20); do
  curl -fsS http://127.0.0.1:8787/healthz >/dev/null 2>&1 && break
  sleep 0.5
done
curl -fsS http://127.0.0.1:8787/healthz >/dev/null && echo "api healthy"
rm -rf /tmp/bd-deploy
REMOTE
echo "deployed to $HOST"
