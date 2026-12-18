# The image every agent server runs: Debian with Node, Python, git and the usual tools, and bd-init
# (bd-init.mjs), which restores /root, runs the server's service and keeps its log. Built for the
# local Docker provider by server/src/servers-docker.js, and for AWS (linux/arm64, pushed to ECR) by
# ops/servers/provision.sh. Commands run as root inside the server: the server itself is the boundary.
FROM node:24-bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates curl git jq less nano procps python3 python3-venv python3-pip sqlite3 \
      openssh-server openssh-sftp-server rsync unzip xz-utils zstd iproute2 dnsutils \
 && rm -rf /var/lib/apt/lists/* /etc/ssh/ssh_host_* \
 && mkdir -p /run/sshd /root/.beedazzle

COPY bd-init.mjs /usr/local/lib/beedazzle/bd-init.mjs
ENV HOME=/root
WORKDIR /root
STOPSIGNAL SIGTERM
ENTRYPOINT ["node", "/usr/local/lib/beedazzle/bd-init.mjs"]
