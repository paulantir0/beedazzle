#!/usr/bin/env bash
# Puts BeeDazzle's "Continue with Google" client on the server: GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET
# in /etc/tamperagent/env (a dated backup of the old file stays beside it), then asks Google whether the
# pair is valid. If the deployed API already supports Google sign-in it is restarted to pick them up;
# otherwise the next deploy does that.
#
#   bash ops/google/setup-google-signin.sh            paste the secret at the hidden prompt
#   bash ops/google/setup-google-signin.sh --check    only ask Google whether the saved pair works
#
# The client lives in Google Cloud project beedazzle-516920 (Google Auth Platform → Clients →
# "BeeDazzle web sign-in"); its redirect URIs are https://beedazzle.app/api/auth/google/callback and
# http://localhost:5197/api/auth/google/callback. The secret is read hidden and travels to the server on
# SSH's stdin: it is never echoed, written on this computer, or put in a command line.
set -euo pipefail

CLIENT_ID=${GOOGLE_CLIENT_ID:-669818893188-t3lj25m99vfvii0jvkpsebunjgndd1hp.apps.googleusercontent.com}
HOST=${TA_HOST:-ubuntu@tamperagent.com}
KEY=${TA_KEY:-$HOME/.ssh/tamperagent_lightsail}
SSH=(ssh -i "$KEY" -o IdentitiesOnly=yes -o IdentityAgent=none -o StrictHostKeyChecking=accept-new -o ConnectTimeout=15)

# On the server, as root. stdin: the client ID line, then the secret line (empty for --check).
# Google answers a made-up code with invalid_grant when the ID and secret are right, invalid_client when not.
REMOTE='set -euo pipefail
ENV=/etc/tamperagent/env
IFS= read -r id
IFS= read -r secret || true
if [ -n "$secret" ]; then
  cp -p "$ENV" "$ENV.bak-$(date +%Y%m%d-%H%M%S)"
  tmp=$(mktemp)
  grep -vE "^(GOOGLE_CLIENT_ID|GOOGLE_CLIENT_SECRET)=" "$ENV" > "$tmp" || true
  printf "GOOGLE_CLIENT_ID=%s\nGOOGLE_CLIENT_SECRET=%s\n" "$id" "$secret" >> "$tmp"
  install -m 0640 -o root -g tamperagent "$tmp" "$ENV"
  rm -f "$tmp"
  echo "saved GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in $ENV"
else
  id=$(sed -n "s/^GOOGLE_CLIENT_ID=//p" "$ENV")
  secret=$(sed -n "s/^GOOGLE_CLIENT_SECRET=//p" "$ENV")
  [ -n "$id" ] && [ -n "$secret" ] || { echo "no Google client in $ENV yet"; exit 1; }
fi
answer=$(printf "%s" "$secret" | curl -sS -m 20 https://oauth2.googleapis.com/token \
  --data-urlencode "client_id=$id" --data-urlencode "client_secret@-" \
  -d grant_type=authorization_code -d code=beedazzle-setup-check \
  --data-urlencode "redirect_uri=https://beedazzle.app/api/auth/google/callback" || true)
error=$(printf "%s" "$answer" | sed -n "s/.*\"error\": *\"\([a-z_]*\)\".*/\1/p" | head -n1)
case "$error" in
  invalid_grant) echo "Google accepts the client ID and secret." ;;
  invalid_client|unauthorized_client) echo "Google rejected the client ID or secret ($error). A new secret can take a few minutes to work; run --check again soon."; exit 2 ;;
  *) echo "Could not check with Google (${error:-no answer})."; exit 3 ;;
esac
# Restart only once the deployed API knows about Google; before that the new lines just wait for the deploy.
if grep -q GOOGLE_CLIENT_ID /opt/tamperagent/server/src/config.js && systemctl is-active --quiet tamperagent; then
  systemctl restart tamperagent
  for i in $(seq 1 20); do curl -fsS http://127.0.0.1:8787/healthz >/dev/null 2>&1 && break; sleep 0.5; done
  curl -fsS http://127.0.0.1:8787/healthz >/dev/null && echo "API restarted and healthy"
fi'

if [ "${1-}" = --check ]; then
  printf '%s\n\n' "$CLIENT_ID" | "${SSH[@]}" "$HOST" "sudo bash -c $(printf %q "$REMOTE")"
  exit
fi

echo "Google Cloud → BeeDazzle project → Google Auth Platform → Clients → BeeDazzle web sign-in."
echo "Copy its client secret (Add secret makes a new one), then paste it here."
read -rsp 'Client secret (hidden): ' SECRET
echo
SECRET=${SECRET//[[:space:]]/}
if ! [[ "$SECRET" =~ ^GOCSPX-[A-Za-z0-9_-]{20,}$ ]]; then
  echo "That doesn't look like a Google client secret (they start with GOCSPX-). Nothing changed." >&2
  exit 1
fi
printf '%s\n%s\n' "$CLIENT_ID" "$SECRET" | "${SSH[@]}" "$HOST" "sudo bash -c $(printf %q "$REMOTE")"
unset SECRET
