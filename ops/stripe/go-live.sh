#!/usr/bin/env bash
# Turns paid plans on (ops/stripe/README.md, "Live"): asks for a live Stripe key, runs setup-stripe.mjs with
# it, puts the key and the lines that writes into /etc/beedazzle/env on the server, restarts the API and
# checks that plans are on sale. Run it in your own terminal:
#
#   bash ops/stripe/go-live.sh [--servers]      --servers: agent servers are on, so the portal may offer Pro
#
# The key is read without showing it and goes only to Stripe (from setup-stripe.mjs) and, over SSH's
# standard input, to the server: never an argument, never printed, never on this computer's disk. A
# restricted key is enough, with Write on Products, Prices, Customer portal, Webhook Endpoints, Customers,
# Checkout Sessions and Subscriptions. Running it again replaces the old lines.
set -euo pipefail
cd "$(dirname "$0")/../.."
for a in "$@"; do [ "$a" = --servers ] || { echo "usage: bash ops/stripe/go-live.sh [--servers]" >&2; exit 2; }; done
SITE=${SITE:-https://beedazzle.app}
SERVER=${SERVER:-ubuntu@beedazzle.app}
SSH=(ssh -i "$HOME/.ssh/beedazzle_lightsail" -o IdentitiesOnly=yes -o IdentityAgent=none -o BatchMode=yes -o ConnectTimeout=15 "$SERVER")

"${SSH[@]}" true || { echo "Can't reach the server over SSH, so nothing was changed." >&2; exit 1; }

printf 'Paste the live Stripe key (rk_live_... or sk_live_...; it stays hidden), then press Enter: '
IFS= read -rs KEY
printf '\n'
KEY=$(printf %s "$KEY" | tr -d '[:space:]')
[[ "$KEY" =~ ^(rk|sk)_live_[A-Za-z0-9]+$ ]] || { echo "That isn't a live Stripe key (rk_live_... or sk_live_...). Nothing was changed." >&2; exit 1; }

OUT=$(mktemp)
trap 'shred -u "$OUT" 2>/dev/null || rm -f "$OUT"' EXIT
STRIPE_SECRET_KEY="$KEY" node ops/stripe/setup-stripe.mjs --live --out "$OUT" "$@"

# The new lines replace the ones with the same names; the rest of the file stays as it is (a webhook secret
# Stripe showed only once, above all).
{ grep -E '^STRIPE_[A-Z0-9_]+=' "$OUT"; printf 'STRIPE_SECRET_KEY=%s\n' "$KEY"; } | "${SSH[@]}" 'sudo bash -c "
  set -euo pipefail
  umask 077
  env=/etc/beedazzle/env
  new=\$(mktemp /etc/beedazzle/env.XXXXXX)
  lines=\$(mktemp /etc/beedazzle/lines.XXXXXX)
  trap \"rm -f \$new \$lines\" EXIT
  cat >\$lines
  awk -F= \"NR==FNR { seen[\\\$1]=1; next } !(\\\$1 in seen)\" \$lines \$env >\$new
  cat \$lines >>\$new
  chown --reference=\$env \$new && chmod --reference=\$env \$new
  mv \$new \$env
  systemctl restart beedazzle
"'
unset KEY

for _ in 1 2 3 4 5 6 7 8 9 10; do
  sleep 2
  if curl -fsS "$SITE/api/billing/plans" 2>/dev/null | grep -q '"available":true'; then
    echo "Paid plans are on: $SITE/pricing"
    exit 0
  fi
done
echo "The lines are on the server, but $SITE/api/billing/plans doesn't say plans are available yet." >&2
echo "The webhook secret is the usual reason: if the endpoint already existed, add STRIPE_WEBHOOK_SECRET by hand (ops/stripe/README.md)." >&2
exit 1
