#!/usr/bin/env bash
# One-time (idempotent) setup of the TamperAgent server: Ubuntu 24.04 on AWS Lightsail.
# Run on the server as root:   sudo bash provision.sh
#
# Installs Node 24 (official tarball, checksum verified) and Caddy (official apt repo), creates the
# `tamperagent` system user and its folders, adds swap, and turns on unattended security updates.
# Secrets live in /etc/tamperagent/env (root:tamperagent, 0640); this script only creates the file.
set -euo pipefail

NODE_VERSION=${NODE_VERSION:-24.22.3}
APP=/opt/tamperagent

[ "$(id -u)" -eq 0 ] || { echo "run as root" >&2; exit 1; }
export DEBIAN_FRONTEND=noninteractive

apt-get update -qq
apt-get install -y -qq curl ca-certificates gnupg debian-keyring debian-archive-keyring apt-transport-https \
  unattended-upgrades sqlite3 jq xz-utils >/dev/null

# Swap: 1 GB of RAM is enough to run, not to build.
if ! swapon --show | grep -q /swapfile; then
  fallocate -l 1G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >>/etc/fstab
fi

# Node, from nodejs.org, verified against its SHASUMS256.
if ! command -v node >/dev/null || [ "$(node -v)" != "v$NODE_VERSION" ]; then
  arch=$(dpkg --print-architecture); [ "$arch" = amd64 ] && arch=x64
  tmp=$(mktemp -d)
  curl -fsSLo "$tmp/node.tar.xz" "https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-linux-$arch.tar.xz"
  curl -fsSLo "$tmp/SHASUMS256.txt" "https://nodejs.org/dist/v$NODE_VERSION/SHASUMS256.txt"
  (cd "$tmp" && grep " node-v$NODE_VERSION-linux-$arch.tar.xz\$" SHASUMS256.txt | sed "s/node-v.*/node.tar.xz/" | sha256sum -c -)
  rm -rf /usr/local/lib/nodejs && mkdir -p /usr/local/lib/nodejs
  tar -xJf "$tmp/node.tar.xz" -C /usr/local/lib/nodejs --strip-components=1
  ln -sf /usr/local/lib/nodejs/bin/node /usr/local/bin/node
  ln -sf /usr/local/lib/nodejs/bin/npm /usr/local/bin/npm
  rm -rf "$tmp"
fi

# Caddy, from its official apt repository.
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' >/etc/apt/sources.list.d/caddy-stable.list
  apt-get update -qq && apt-get install -y -qq caddy >/dev/null
fi

# The service user and its folders.
id tamperagent >/dev/null 2>&1 || useradd --system --home-dir "$APP" --shell /usr/sbin/nologin tamperagent
mkdir -p "$APP/server" "$APP/web" "$APP/data" "$APP/backups" /etc/tamperagent
chown -R tamperagent:tamperagent "$APP/data" "$APP/backups"
chmod 750 "$APP/data" "$APP/backups"
if [ ! -f /etc/tamperagent/env ]; then
  install -m 0640 -o root -g tamperagent /dev/null /etc/tamperagent/env
fi

# Unattended security updates (reboots are left to us).
cat >/etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF

# SSH: keys only.
sed -i 's/^#\?PasswordAuthentication .*/PasswordAuthentication no/; s/^#\?KbdInteractiveAuthentication .*/KbdInteractiveAuthentication no/' /etc/ssh/sshd_config
systemctl reload ssh || true

echo "node $(node -v), caddy $(caddy version | cut -d' ' -f1), swap $(swapon --show --noheadings | awk '{print $3}')"
