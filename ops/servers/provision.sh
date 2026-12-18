#!/usr/bin/env bash
# Agent servers on AWS (ops/servers/README.md): creates, or finds and keeps, everything the gateway and
# the servers need, and prints every id. Idempotent: run it again after a change. Needs the AWS CLI v2
# with credentials that ops/servers/iam/lead-provision-policy.json allows, and Docker with buildx for
# the server image. Tests never run it.
#
#   bash ops/servers/provision.sh --api-ip 203.0.113.10 --alert-email ops@example.com
#     --region us-east-1          (default)
#     --budget 100                US dollars a month for the budget's alerts at 50, 80 and 100%
#     --alarm-vcpus 40            alarm when Fargate runs more vCPUs than this
#     --azs us-east-1a,us-east-1b the gateway goes in the first; servers in both
#     --skip-image                keep the current server image
#     --image-only                only build, push and register the server image
#     --dry-run                   print the plan (every AWS call it would make); calls nothing
# Then: bash ops/servers/deploy-gateway.sh
set -euo pipefail
cd "$(dirname "$0")/../.."

REGION=${REGION:-us-east-1}
API_IP=
EMAIL=
BUDGET=100
ALARM_VCPUS=40
AZS=
DRY=0
SKIP_IMAGE=0
IMAGE_ONLY=0
while [ $# -gt 0 ]; do
  case "$1" in
    --region) REGION=$2; shift ;;
    --api-ip) API_IP=$2; shift ;;
    --alert-email) EMAIL=$2; shift ;;
    --budget) BUDGET=$2; shift ;;
    --alarm-vcpus) ALARM_VCPUS=$2; shift ;;
    --azs) AZS=$2; shift ;;
    --skip-image) SKIP_IMAGE=1 ;;
    --image-only) IMAGE_ONLY=1 ;;
    --dry-run) DRY=1 ;;
    *) echo "unknown option $1 (see the top of $0)" >&2; exit 2 ;;
  esac
  shift
done
AZS=${AZS:-${REGION}a,${REGION}b}
AZ1=${AZS%%,*}
AZ2=${AZS##*,}
if [ "$IMAGE_ONLY" = 0 ]; then
  [[ "$API_IP" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "--api-ip: the BeeDazzle API's static IP (Lightsail's static IP of the API server)" >&2; exit 2; }
  [ -n "$EMAIL" ] || { echo "--alert-email: where budget and alarm emails go" >&2; exit 2; }
fi

# The names everything has. The VPC: the gateway's public subnet and two private ones for servers.
VPC_CIDR=10.42.0.0/16
PUBLIC_CIDR=10.42.0.0/24
TASK_CIDR=10.42.128.0/19 # both servers' subnets
TASK_CIDR_A=10.42.128.0/20
TASK_CIDR_B=10.42.144.0/20
CLUSTER=bd-servers
TASK_FAMILY=beedazzle-server
REPO=beedazzle-server
LOG_GROUP=/beedazzle/servers
SECRET_PARAM=/beedazzle/servers/runner-secret
ZONE=run.beedazzle.app
# What the gateway's first boot installs (pinned; check for newer releases before provisioning).
NODE_VERSION=24.24.0
GO_VERSION=1.26.12
CADDY_VERSION=v2.11.9
XCADDY_VERSION=v0.4.7
CADDY_ROUTE53_VERSION=v1.6.3
ENV_FILE=${BD_GATEWAY_ENV:-${XDG_CONFIG_HOME:-$HOME/.config}/beedazzle/servers-gateway.env}

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

# q: a lookup ("" for nothing); qe: a lookup whose "not found" is an error; mut: a change, printed first.
# With --dry-run, lookups find nothing and changes return a <placeholder>, so the whole plan prints.
q() {
  [ "$DRY" = 1 ] && return 0
  local out
  out=$(aws --region "$REGION" --output text "$@")
  [ "$out" = None ] && out=
  printf '%s' "$out"
}
qe() { q "$@" 2>/dev/null || true; }
mut() {
  local name=$1
  shift
  echo "+ aws $*" | cut -c1-220 >&2
  if [ "$DRY" = 1 ]; then
    [ "$name" = - ] || printf '<%s>' "$name"
    return 0
  fi
  aws --region "$REGION" --output text "$@"
}
say() { printf '%-22s %s\n' "$1" "$2"; }
tags() { echo "ResourceType=$1,Tags=[{Key=Name,Value=$2},{Key=beedazzle:part,Value=servers}]"; }

ACCOUNT=$(q sts get-caller-identity --query Account)
ACCOUNT=${ACCOUNT:-111122223333}
say account "$ACCOUNT"
say region "$REGION"
BUCKET=bd-servers-files-$ACCOUNT-$REGION
render() { # template -> file, with this account's names
  sed -e "s/ACCOUNT_ID/$ACCOUNT/g" -e "s/REGION/$REGION/g" -e "s/BUCKET_NAME/$BUCKET/g" -e "s/RUN_ZONE_ID/${ZONE_ID:-RUN_ZONE_ID}/g" "$1" >"$2"
}

# ---------- IAM: the gateway's role (and instance profile), the servers' execution role ----------
role() { # name trust-template
  render "$2" "$TMP/trust-$1.json"
  local arn
  arn=$(qe iam get-role --role-name "$1" --query Role.Arn)
  [ -n "$arn" ] || arn=$(mut "$1-role" iam create-role --role-name "$1" --assume-role-policy-document "file://$TMP/trust-$1.json" --tags Key=beedazzle:part,Value=servers --query Role.Arn)
  mut - iam update-assume-role-policy --role-name "$1" --policy-document "file://$TMP/trust-$1.json"
  printf '%s' "$arn"
}
EXEC_ROLE=$(role bd-servers-execution ops/servers/iam/trust-ecs-tasks.json)
render ops/servers/iam/execution-role-policy.json "$TMP/execution.json"
mut - iam put-role-policy --role-name bd-servers-execution --policy-name beedazzle-servers-execution --policy-document "file://$TMP/execution.json"
say execution-role "$EXEC_ROLE"

# ---------- logs, the image repository, the image and the one task definition ----------
[ -n "$(q logs describe-log-groups --log-group-name-prefix "$LOG_GROUP" --query "logGroups[?logGroupName=='$LOG_GROUP'].logGroupName")" ] \
  || mut - logs create-log-group --log-group-name "$LOG_GROUP" --tags beedazzle:part=servers
mut - logs put-retention-policy --log-group-name "$LOG_GROUP" --retention-in-days 7
say log-group "$LOG_GROUP (7 days)"

REPO_URI=$(q ecr describe-repositories --query "repositories[?repositoryName=='$REPO'].repositoryUri")
if [ -z "$REPO_URI" ]; then
  REPO_URI=$(mut repo-uri ecr create-repository --repository-name "$REPO" --image-tag-mutability IMMUTABLE \
    --image-scanning-configuration scanOnPush=true --encryption-configuration encryptionType=AES256 \
    --tags Key=beedazzle:part,Value=servers --query repository.repositoryUri)
fi
mut - ecr put-lifecycle-policy --repository-name "$REPO" --lifecycle-policy-text \
  '{"rules":[{"rulePriority":1,"description":"Keep the newest 5 images","selection":{"tagStatus":"any","countType":"imageCountMoreThan","countNumber":5},"action":{"type":"expire"}}]}' >/dev/null
say ecr "$REPO_URI"

IMAGE=$(q ecs describe-task-definition --task-definition "$TASK_FAMILY" --query 'taskDefinition.containerDefinitions[0].image' 2>/dev/null || true)
if [ "$SKIP_IMAGE" = 0 ]; then
  # Tagged with the commit and the time (tags are immutable); the task definition names it by digest.
  TAG="$(git rev-parse --short HEAD)-$(date -u +%Y%m%d%H%M%S)"
  echo "+ docker buildx build --platform linux/arm64 --push $REPO_URI:$TAG ops/servers/image" >&2
  if [ "$DRY" = 0 ]; then
    aws --region "$REGION" ecr get-login-password | docker login --username AWS --password-stdin "${REPO_URI%%/*}" >/dev/null
    docker buildx build --platform linux/arm64 --provenance=false -t "$REPO_URI:$TAG" --push ops/servers/image
  fi
  DIGEST=$(q ecr describe-images --repository-name "$REPO" --image-ids "imageTag=$TAG" --query 'imageDetails[0].imageDigest')
  IMAGE="$REPO_URI@${DIGEST:-<digest>}"
fi
[ -n "$IMAGE" ] || { echo "No server image yet: run without --skip-image." >&2; exit 1; }
CURRENT=$(q ecs describe-task-definition --task-definition "$TASK_FAMILY" --query 'taskDefinition.[containerDefinitions[0].image, taskDefinitionArn]' 2>/dev/null || true)
if [ "${CURRENT%%$'\t'*}" != "$IMAGE" ]; then
  # Every server runs this one definition; a start sets only its size and environment. No task role:
  # nothing inside a server gets AWS credentials. stopTimeout 120 is Fargate's most, bd-init's time to
  # save /root on SIGTERM.
  cat >"$TMP/taskdef.json" <<EOF
{
  "family": "$TASK_FAMILY",
  "requiresCompatibilities": ["FARGATE"],
  "networkMode": "awsvpc",
  "cpu": "256",
  "memory": "512",
  "runtimePlatform": { "cpuArchitecture": "ARM64", "operatingSystemFamily": "LINUX" },
  "executionRoleArn": "$EXEC_ROLE",
  "containerDefinitions": [{
    "name": "server",
    "image": "$IMAGE",
    "essential": true,
    "linuxParameters": { "initProcessEnabled": true },
    "stopTimeout": 120,
    "ulimits": [{ "name": "nofile", "softLimit": 65536, "hardLimit": 65536 }],
    "logConfiguration": {
      "logDriver": "awslogs",
      "options": { "awslogs-group": "$LOG_GROUP", "awslogs-region": "$REGION", "awslogs-stream-prefix": "server", "mode": "non-blocking", "max-buffer-size": "4m" }
    }
  }],
  "tags": [{ "key": "beedazzle:part", "value": "servers" }]
}
EOF
  NEW_DEF=$(mut task-definition ecs register-task-definition --cli-input-json "file://$TMP/taskdef.json" --query taskDefinition.taskDefinitionArn)
  # Running tasks keep their revision; new starts get the newest.
  [ -z "$CURRENT" ] || mut - ecs deregister-task-definition --task-definition "${CURRENT##*$'\t'}" >/dev/null
  say task-definition "$NEW_DEF"
else
  say task-definition "${CURRENT##*$'\t'} (image unchanged)"
fi
say image "$IMAGE"
[ "$IMAGE_ONLY" = 0 ] || exit 0

# ---------- the network ----------
VPC=$(q ec2 describe-vpcs --filters Name=tag:Name,Values=bd-servers --query 'Vpcs[0].VpcId')
if [ -z "$VPC" ]; then
  VPC=$(mut vpc ec2 create-vpc --cidr-block "$VPC_CIDR" --tag-specifications "$(tags vpc bd-servers)" --query Vpc.VpcId)
  mut - ec2 modify-vpc-attribute --vpc-id "$VPC" --enable-dns-support '{"Value":true}'
  mut - ec2 modify-vpc-attribute --vpc-id "$VPC" --enable-dns-hostnames '{"Value":true}'
fi
say vpc "$VPC ($VPC_CIDR)"

IGW=$(q ec2 describe-internet-gateways --filters "Name=attachment.vpc-id,Values=$VPC" --query 'InternetGateways[0].InternetGatewayId')
if [ -z "$IGW" ]; then
  IGW=$(mut igw ec2 create-internet-gateway --tag-specifications "$(tags internet-gateway bd-servers)" --query InternetGateway.InternetGatewayId)
  mut - ec2 attach-internet-gateway --internet-gateway-id "$IGW" --vpc-id "$VPC"
fi
say internet-gateway "$IGW"

subnet() { # name cidr az
  local id
  id=$(q ec2 describe-subnets --filters "Name=vpc-id,Values=$VPC" "Name=tag:Name,Values=$1" --query 'Subnets[0].SubnetId')
  [ -n "$id" ] || id=$(mut "$1" ec2 create-subnet --vpc-id "$VPC" --cidr-block "$2" --availability-zone "$3" --tag-specifications "$(tags subnet "$1")" --query Subnet.SubnetId)
  printf '%s' "$id"
}
PUBLIC=$(subnet bd-gateway-public "$PUBLIC_CIDR" "$AZ1")
TASK_A=$(subnet bd-servers-a "$TASK_CIDR_A" "$AZ1")
TASK_B=$(subnet bd-servers-b "$TASK_CIDR_B" "$AZ2")
say subnet-public "$PUBLIC ($PUBLIC_CIDR, $AZ1)"
say subnets-servers "$TASK_A ($TASK_CIDR_A, $AZ1), $TASK_B ($TASK_CIDR_B, $AZ2)"

table() { # name
  local id
  id=$(q ec2 describe-route-tables --filters "Name=vpc-id,Values=$VPC" "Name=tag:Name,Values=$1" --query 'RouteTables[0].RouteTableId')
  [ -n "$id" ] || id=$(mut "$1" ec2 create-route-table --vpc-id "$VPC" --tag-specifications "$(tags route-table "$1")" --query RouteTable.RouteTableId)
  printf '%s' "$id"
}
default_route() { # table --gateway-id|--network-interface-id target
  if [ -n "$(q ec2 describe-route-tables --route-table-ids "$1" --query "RouteTables[0].Routes[?DestinationCidrBlock=='0.0.0.0/0'].DestinationCidrBlock")" ]; then
    mut - ec2 replace-route --route-table-id "$1" --destination-cidr-block 0.0.0.0/0 "$2" "$3"
  else
    mut - ec2 create-route --route-table-id "$1" --destination-cidr-block 0.0.0.0/0 "$2" "$3" >/dev/null
  fi
}
associate() { # table subnet
  [ "$(q ec2 describe-route-tables --filters "Name=association.subnet-id,Values=$2" --query 'RouteTables[0].RouteTableId')" = "$1" ] \
    || mut - ec2 associate-route-table --route-table-id "$1" --subnet-id "$2" >/dev/null
}
PUBLIC_RT=$(table bd-gateway-public)
TASK_RT=$(table bd-servers-private)
default_route "$PUBLIC_RT" --gateway-id "$IGW"
associate "$PUBLIC_RT" "$PUBLIC"
associate "$TASK_RT" "$TASK_A"
associate "$TASK_RT" "$TASK_B"
say route-tables "public $PUBLIC_RT, servers $TASK_RT"

# S3 without the NAT (image layers, snapshots): a gateway endpoint costs nothing.
S3_ENDPOINT=$(q ec2 describe-vpc-endpoints --filters "Name=vpc-id,Values=$VPC" "Name=service-name,Values=com.amazonaws.$REGION.s3" --query 'VpcEndpoints[0].VpcEndpointId')
[ -n "$S3_ENDPOINT" ] || S3_ENDPOINT=$(mut s3-endpoint ec2 create-vpc-endpoint --vpc-id "$VPC" --vpc-endpoint-type Gateway \
  --service-name "com.amazonaws.$REGION.s3" --route-table-ids "$TASK_RT" --tag-specifications "$(tags vpc-endpoint bd-servers-s3)" --query VpcEndpoint.VpcEndpointId)
say s3-endpoint "$S3_ENDPOINT"

group() { # name description
  local id
  id=$(q ec2 describe-security-groups --filters "Name=vpc-id,Values=$VPC" "Name=group-name,Values=$1" --query 'SecurityGroups[0].GroupId')
  [ -n "$id" ] || id=$(mut "$1-sg" ec2 create-security-group --vpc-id "$VPC" --group-name "$1" --description "$2" --tag-specifications "$(tags security-group "$1")" --query GroupId)
  printf '%s' "$id"
}
allow() { # group ip-permissions (a rule that exists already is fine)
  echo "+ aws ec2 authorize-security-group-ingress --group-id $1 --ip-permissions $2" >&2
  [ "$DRY" = 1 ] && return 0
  local out
  out=$(aws --region "$REGION" ec2 authorize-security-group-ingress --group-id "$1" --ip-permissions "$2" 2>&1) || grep -q InvalidPermission.Duplicate <<<"$out" || { echo "$out" >&2; exit 1; }
}
GW_SG=$(group bd-gateway "BeeDazzle agent-server gateway: SSH and HTTPS for everyone, the runner API for the API")
SRV_SG=$(group bd-servers "BeeDazzle agent servers: reachable only from the gateway")
cidr_rule() { printf '[{"IpProtocol":"tcp","FromPort":%s,"ToPort":%s,"IpRanges":[{"CidrIp":"%s","Description":"%s"}]}]' "$1" "$2" "$3" "$4"; }
group_rule() { printf '[{"IpProtocol":"%s","FromPort":%s,"ToPort":%s,"UserIdGroupPairs":[{"GroupId":"%s","Description":"%s"}]}]' "$1" "$2" "$3" "$4" "$5"; }
allow "$GW_SG" "$(cidr_rule 22 22 0.0.0.0/0 'SSH for agents')"
allow "$GW_SG" "$(cidr_rule 80 80 0.0.0.0/0 'Redirects to HTTPS')"
allow "$GW_SG" "$(cidr_rule 443 443 0.0.0.0/0 'The servers web addresses')"
allow "$GW_SG" "$(cidr_rule 7443 7443 "$API_IP/32" 'The runner API, for the BeeDazzle API only')"
allow "$GW_SG" "$(group_rule -1 -1 -1 "$SRV_SG" 'Servers going out through the NAT')"
allow "$SRV_SG" "$(group_rule tcp 1 65535 "$GW_SG" 'The gateway: web requests and SSH')"
say security-groups "gateway $GW_SG, servers $SRV_SG"

# ---------- the files bucket ----------
if [ -z "$(q s3api list-buckets --query "Buckets[?Name=='$BUCKET'].Name")" ]; then
  if [ "$REGION" = us-east-1 ]; then mut - s3api create-bucket --bucket "$BUCKET" >/dev/null
  else mut - s3api create-bucket --bucket "$BUCKET" --create-bucket-configuration "LocationConstraint=$REGION" >/dev/null; fi
fi
mut - s3api put-public-access-block --bucket "$BUCKET" --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
mut - s3api put-bucket-ownership-controls --bucket "$BUCKET" --ownership-controls 'Rules=[{ObjectOwnership=BucketOwnerEnforced}]'
mut - s3api put-bucket-encryption --bucket "$BUCKET" --server-side-encryption-configuration '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'
mut - s3api put-bucket-lifecycle-configuration --bucket "$BUCKET" --lifecycle-configuration \
  '{"Rules":[{"ID":"abort-incomplete-uploads","Status":"Enabled","Filter":{"Prefix":""},"AbortIncompleteMultipartUpload":{"DaysAfterInitiation":1}},{"ID":"old-gateway-bundles","Status":"Enabled","Filter":{"Prefix":"gateway/"},"Expiration":{"Days":7}}]}'
mut - s3api put-bucket-policy --bucket "$BUCKET" --policy \
  "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Sid\":\"HttpsOnly\",\"Effect\":\"Deny\",\"Principal\":\"*\",\"Action\":\"s3:*\",\"Resource\":[\"arn:aws:s3:::$BUCKET\",\"arn:aws:s3:::$BUCKET/*\"],\"Condition\":{\"Bool\":{\"aws:SecureTransport\":\"false\"}}}]}"
mut - s3api put-bucket-tagging --bucket "$BUCKET" --tagging 'TagSet=[{Key=beedazzle:part,Value=servers}]'
say bucket "$BUCKET (servers/<id>/root.tar.gz)"

# ---------- the cluster ----------
[ "$(q ecs describe-clusters --clusters "$CLUSTER" --query 'clusters[0].status')" = ACTIVE ] \
  || mut - ecs create-cluster --cluster-name "$CLUSTER" --settings name=containerInsights,value=disabled --tags key=beedazzle:part,value=servers >/dev/null
mut - ecs put-cluster-capacity-providers --cluster "$CLUSTER" --capacity-providers FARGATE FARGATE_SPOT \
  --default-capacity-provider-strategy capacityProvider=FARGATE,weight=1 >/dev/null
say cluster "$CLUSTER (FARGATE, FARGATE_SPOT)"

# ---------- the runner secret: made once, never printed ----------
if [ -z "$(qe ssm get-parameter --name "$SECRET_PARAM" --query Parameter.Name)" ]; then
  echo "+ aws ssm put-parameter --name $SECRET_PARAM --type SecureString (32 new random bytes)" >&2
  if [ "$DRY" = 0 ]; then
    (umask 077 && printf '{"Name":"%s","Type":"SecureString","Value":"%s","Description":"BeeDazzle agent servers: the runner secret (SERVERS_RUNNER_SECRET on the API)","Tags":[{"Key":"beedazzle:part","Value":"servers"}]}' \
      "$SECRET_PARAM" "$(openssl rand -base64 32)" >"$TMP/secret.json")
    aws --region "$REGION" ssm put-parameter --cli-input-json "file://$TMP/secret.json" >/dev/null
    rm -f "$TMP/secret.json"
  fi
fi
say runner-secret "$SECRET_PARAM (SecureString)"

# ---------- the DNS zone (delegated from Porkbun) ----------
ZONE_ID=$(q route53 list-hosted-zones-by-name --dns-name "$ZONE" --query "HostedZones[?Name=='$ZONE.'].Id | [0]")
[ -n "$ZONE_ID" ] || ZONE_ID=$(mut zone-id route53 create-hosted-zone --name "$ZONE" --caller-reference "bd-servers-$(date +%s)" \
  --hosted-zone-config Comment="BeeDazzle agent servers" --query HostedZone.Id)
ZONE_ID=${ZONE_ID#/hostedzone/}
say zone "$ZONE_ID ($ZONE)"

# ---------- the gateway's role, now that the zone has an id ----------
GW_ROLE=$(role bd-gateway ops/servers/iam/trust-ec2.json)
render ops/servers/iam/gateway-policy.json "$TMP/gateway.json"
mut - iam put-role-policy --role-name bd-gateway --policy-name beedazzle-gateway --policy-document "file://$TMP/gateway.json"
if [ -z "$(qe iam get-instance-profile --instance-profile-name bd-gateway --query InstanceProfile.Arn)" ]; then
  mut - iam create-instance-profile --instance-profile-name bd-gateway --tags Key=beedazzle:part,Value=servers >/dev/null
  mut - iam add-role-to-instance-profile --instance-profile-name bd-gateway --role-name bd-gateway
fi
say gateway-role "$GW_ROLE"

# ---------- the gateway instance ----------
user_data() {
  printf '#!/bin/bash\nNODE_VERSION=%s GO_VERSION=%s CADDY_VERSION=%s XCADDY_VERSION=%s CADDY_ROUTE53_VERSION=%s\n' \
    "$NODE_VERSION" "$GO_VERSION" "$CADDY_VERSION" "$XCADDY_VERSION" "$CADDY_ROUTE53_VERSION"
  cat <<'BOOT'
# First boot of the agent-server gateway (ops/servers/provision.sh): Node, a Caddy with the Route 53
# module, nftables, forwarding for the NAT, and the users. Files and services come with
# ops/servers/deploy-gateway.sh. Log: /var/log/cloud-init-output.log.
set -euxo pipefail
export DEBIAN_FRONTEND=noninteractive HOME=/root
apt-get update -qq
apt-get install -y -qq curl ca-certificates jq nftables rsync xz-utils gnupg unattended-upgrades \
  debian-keyring debian-archive-keyring apt-transport-https openssh-server
cat >/etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF
# Swap: building Caddy needs more than 2 GB.
if ! swapon --show | grep -q /swapfile; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  echo '/swapfile none swap sw 0 0' >>/etc/fstab
fi
# Port 22 is for people's agents (beedazzle-sshd); admins use SSM Session Manager.
systemctl disable --now ssh.socket ssh.service || true
# The NAT for the servers' subnets.
cat >/etc/sysctl.d/90-beedazzle-gateway.conf <<'EOF'
net.ipv4.ip_forward = 1
net.ipv4.conf.all.send_redirects = 0
net.ipv4.conf.default.send_redirects = 0
net.netfilter.nf_conntrack_max = 262144
EOF
modprobe nf_conntrack
sysctl --system >/dev/null

# Node, from nodejs.org, checked against its SHASUMS256.
tmp=$(mktemp -d)
curl -fsSLo "$tmp/node.tar.xz" "https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-linux-arm64.tar.xz"
curl -fsSLo "$tmp/SHASUMS256.txt" "https://nodejs.org/dist/v$NODE_VERSION/SHASUMS256.txt"
(cd "$tmp" && grep " node-v$NODE_VERSION-linux-arm64.tar.xz\$" SHASUMS256.txt | sed "s/node-v.*/node.tar.xz/" | sha256sum -c -)
rm -rf /usr/local/lib/nodejs && mkdir -p /usr/local/lib/nodejs
tar -xJf "$tmp/node.tar.xz" -C /usr/local/lib/nodejs --strip-components=1
ln -sf /usr/local/lib/nodejs/bin/node /usr/local/bin/node

# Caddy from its apt repository (the unit and the user), then our build with caddy-dns/route53 in
# place of its binary, as Caddy's docs describe. Go checked against go.dev's published SHA-256; the
# Go modules against the Go checksum database.
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' >/etc/apt/sources.list.d/caddy-stable.list
apt-get update -qq && apt-get install -y -qq caddy
systemctl stop caddy
curl -fsSL 'https://go.dev/dl/?mode=json&include=all' -o "$tmp/go.json"
want=$(jq -r --arg f "go$GO_VERSION.linux-arm64.tar.gz" '[.[].files[] | select(.filename == $f) | .sha256][0]' "$tmp/go.json")
curl -fsSLo "$tmp/go.tgz" "https://go.dev/dl/go$GO_VERSION.linux-arm64.tar.gz"
echo "$want  $tmp/go.tgz" | sha256sum -c -
rm -rf /usr/local/go && tar -C /usr/local -xzf "$tmp/go.tgz"
export PATH=/usr/local/go/bin:$PATH GOPATH=/root/go GOFLAGS=-modcacherw
go install "github.com/caddyserver/xcaddy/cmd/xcaddy@$XCADDY_VERSION"
(cd "$tmp" && /root/go/bin/xcaddy build "$CADDY_VERSION" --with "github.com/caddy-dns/route53@$CADDY_ROUTE53_VERSION" --output /usr/local/bin/caddy-route53)
/usr/local/bin/caddy-route53 list-modules | grep -q '^dns.providers.route53'
if ! dpkg-divert --list | grep -q /usr/bin/caddy; then
  dpkg-divert --divert /usr/bin/caddy.default --rename /usr/bin/caddy
  update-alternatives --install /usr/bin/caddy caddy /usr/bin/caddy.default 10
  update-alternatives --install /usr/bin/caddy caddy /usr/local/bin/caddy-route53 50
fi
rm -rf "$tmp" /root/go /usr/local/go

# `bd`: people's SSH sessions (a shell, for sshd's forced command; "*" so sshd without PAM doesn't
# read it as locked). `beedazzle-gw`: the gateway, in bd's group.
id bd >/dev/null 2>&1 || useradd --system --home-dir /home/bd --shell /bin/sh bd
usermod -p '*' bd
install -d -m 0755 -o root -g root /home/bd /home/bd/.ssh
id beedazzle-gw >/dev/null 2>&1 || useradd --system --gid bd --home-dir /var/lib/beedazzle-gateway --shell /usr/sbin/nologin beedazzle-gw
install -d -m 0755 /opt/beedazzle-gateway /etc/beedazzle-gateway
install -d -m 0750 -o beedazzle-gw -g bd /var/lib/beedazzle-gateway
install -d -m 0755 -o caddy -g caddy /var/log/caddy
touch /var/lib/cloud/instance/bd-bootstrap-done
BOOT
}

INSTANCE=$(q ec2 describe-instances --filters Name=tag:Name,Values=bd-gateway Name=instance-state-name,Values=pending,running,stopping,stopped --query 'Reservations[0].Instances[0].InstanceId')
if [ -z "$INSTANCE" ]; then
  AMI=$(q ssm get-parameter --name /aws/service/canonical/ubuntu/server/24.04/stable/current/arm64/hvm/ebs-gp3/ami-id --query Parameter.Value)
  user_data >"$TMP/user-data.sh"
  [ "$(wc -c <"$TMP/user-data.sh")" -lt 16000 ] || { echo "user data is over EC2's 16 KB" >&2; exit 1; }
  # A new instance profile takes a few seconds before EC2 accepts it.
  for try in 1 2 3 4 5 6; do
    INSTANCE=$(mut instance-id ec2 run-instances --image-id "${AMI:-<ubuntu-24.04-arm64-ami>}" --instance-type t4g.small \
      --subnet-id "$PUBLIC" --security-group-ids "$GW_SG" --iam-instance-profile Name=bd-gateway \
      --metadata-options HttpTokens=required,HttpPutResponseHopLimit=1,HttpEndpoint=enabled \
      --block-device-mappings 'DeviceName=/dev/sda1,Ebs={VolumeSize=20,VolumeType=gp3,Encrypted=true,DeleteOnTermination=true}' \
      --user-data "file://$TMP/user-data.sh" \
      --tag-specifications "$(tags instance bd-gateway)" "$(tags volume bd-gateway)" \
      --query 'Instances[0].InstanceId') && break
    [ "$try" = 6 ] && exit 1
    sleep 10
  done
  mut - ec2 wait instance-running --instance-ids "$INSTANCE"
fi
# It forwards the servers' packets: EC2 must let it send what isn't its own.
mut - ec2 modify-instance-attribute --instance-id "$INSTANCE" --no-source-dest-check
ENI=$(q ec2 describe-instances --instance-ids "$INSTANCE" --query 'Reservations[0].Instances[0].NetworkInterfaces[0].NetworkInterfaceId')
default_route "$TASK_RT" --network-interface-id "${ENI:-<gateway-eni>}"
say gateway "$INSTANCE (eni ${ENI:-<gateway-eni>}, IMDSv2 only, hop limit 1)"

ALLOC=$(q ec2 describe-addresses --filters Name=tag:Name,Values=bd-gateway --query 'Addresses[0].AllocationId')
[ -n "$ALLOC" ] || ALLOC=$(mut eip-allocation ec2 allocate-address --domain vpc --tag-specifications "$(tags elastic-ip bd-gateway)" --query AllocationId)
mut - ec2 associate-address --allocation-id "$ALLOC" --instance-id "$INSTANCE" --allow-reassociation >/dev/null
EIP=$(q ec2 describe-addresses --allocation-ids "$ALLOC" --query 'Addresses[0].PublicIp')
EIP=${EIP:-<elastic-ip>}
say elastic-ip "$EIP ($ALLOC)"

# The names in the zone: every server's web address, the runner API and the SSH host.
changes=
for name in "*.$ZONE" "gw.$ZONE" "ssh.$ZONE"; do
  changes="$changes${changes:+,}{\"Action\":\"UPSERT\",\"ResourceRecordSet\":{\"Name\":\"$name\",\"Type\":\"A\",\"TTL\":300,\"ResourceRecords\":[{\"Value\":\"$EIP\"}]}}"
done
mut - route53 change-resource-record-sets --hosted-zone-id "$ZONE_ID" --change-batch "{\"Comment\":\"BeeDazzle agent servers\",\"Changes\":[$changes]}" >/dev/null
say dns "*.$ZONE, gw.$ZONE, ssh.$ZONE -> $EIP"

# ---------- the budget, the alarms ----------
cat >"$TMP/budget.json" <<EOF
{ "BudgetName": "bd-servers", "BudgetType": "COST", "TimeUnit": "MONTHLY", "BudgetLimit": { "Amount": "$BUDGET", "Unit": "USD" },
  "CostFilters": { "Service": ["Amazon Elastic Container Service", "Amazon Elastic Compute Cloud - Compute", "EC2 - Other",
    "Amazon Simple Storage Service", "Amazon Virtual Private Cloud", "Amazon Route 53", "Amazon EC2 Container Registry (ECR)", "AmazonCloudWatch"] } }
EOF
notification() { printf '{"Notification":{"NotificationType":"ACTUAL","ComparisonOperator":"GREATER_THAN","Threshold":%s,"ThresholdType":"PERCENTAGE"},"Subscribers":[{"SubscriptionType":"EMAIL","Address":"%s"}]}' "$1" "$EMAIL"; }
echo "[$(notification 50),$(notification 80),$(notification 100)]" >"$TMP/notifications.json"
if [ -z "$(REGION=us-east-1 qe budgets describe-budget --account-id "$ACCOUNT" --budget-name bd-servers --query Budget.BudgetName)" ]; then
  REGION=us-east-1 mut - budgets create-budget --account-id "$ACCOUNT" --budget "file://$TMP/budget.json" --notifications-with-subscribers "file://$TMP/notifications.json"
else
  REGION=us-east-1 mut - budgets update-budget --account-id "$ACCOUNT" --new-budget "file://$TMP/budget.json"
fi
say budget "\$$BUDGET a month, emails at 50/80/100%"

TOPIC=$(mut alarm-topic sns create-topic --name bd-servers-alarms --tags Key=beedazzle:part,Value=servers --query TopicArn)
[ -n "$(q sns list-subscriptions-by-topic --topic-arn "$TOPIC" --query "Subscriptions[?Endpoint=='$EMAIL'].Endpoint")" ] \
  || mut - sns subscribe --topic-arn "$TOPIC" --protocol email --notification-endpoint "$EMAIL" >/dev/null
# Without Container Insights (which would bill a metric per server) ECS publishes no task count; the
# account's Fargate vCPUs in use (AWS/Usage) are the same signal, since only servers run on Fargate here.
fargate_metric() { printf '{"Id":"%s","ReturnData":false,"MetricStat":{"Metric":{"Namespace":"AWS/Usage","MetricName":"ResourceCount","Dimensions":[{"Name":"Service","Value":"Fargate"},{"Name":"Type","Value":"Resource"},{"Name":"Resource","Value":"vCPU"},{"Name":"Class","Value":"%s"}]},"Period":300,"Stat":"Maximum"}}' "$1" "$2"; }
mut - cloudwatch put-metric-alarm --alarm-name bd-servers-fargate-vcpus --alarm-description "More Fargate vCPUs running than expected: agent servers" \
  --metrics "[$(fargate_metric ondemand Standard/OnDemand),$(fargate_metric spot Standard/Spot),{\"Id\":\"vcpus\",\"Expression\":\"FILL(ondemand,0)+FILL(spot,0)\",\"Label\":\"Fargate vCPUs running\",\"ReturnData\":true}]" \
  --comparison-operator GreaterThanThreshold --threshold "$ALARM_VCPUS" --evaluation-periods 2 --datapoints-to-alarm 2 \
  --treat-missing-data notBreaching --alarm-actions "$TOPIC" --ok-actions "$TOPIC"
mut - cloudwatch put-metric-alarm --alarm-name bd-servers-gateway-down --alarm-description "The agent-server gateway fails its status checks" \
  --namespace AWS/EC2 --metric-name StatusCheckFailed --dimensions "Name=InstanceId,Value=$INSTANCE" --statistic Maximum --period 60 \
  --evaluation-periods 3 --threshold 0 --comparison-operator GreaterThanThreshold --treat-missing-data breaching --alarm-actions "$TOPIC" --ok-actions "$TOPIC"
say alarms "bd-servers-fargate-vcpus (> $ALARM_VCPUS), bd-servers-gateway-down -> $TOPIC"

# ---------- what the gateway is told (no secrets: it reads the runner secret from Parameter Store) ----------
if [ "$DRY" = 0 ]; then
  mkdir -p "$(dirname "$ENV_FILE")"
  cat >"$ENV_FILE" <<EOF
# The agent-server gateway's settings, from ops/servers/provision.sh ($(date -u +%F)). deploy-gateway.sh
# installs this file as /etc/beedazzle-gateway/env.
AWS_REGION=$REGION
API_URL=https://api.beedazzle.app
API_IP=$API_IP
ECS_CLUSTER=$CLUSTER
TASK_DEFINITION=$TASK_FAMILY
TASK_SUBNETS=$TASK_A,$TASK_B
TASK_SECURITY_GROUP=$SRV_SG
TASK_CIDR=$TASK_CIDR
VPC_CIDR=$VPC_CIDR
FILES_BUCKET=$BUCKET
RUNNER_SECRET_PARAMETER=$SECRET_PARAM
GATEWAY_INSTANCE=$INSTANCE
EOF
  say gateway-env "$ENV_FILE"
fi

for code in L-3032A538:on-demand L-36FBB829:spot; do
  quota=$(qe service-quotas get-service-quota --service-code fargate --quota-code "${code%%:*}" --query Quota.Value)
  say "fargate-${code##*:}-vcpus" "${quota:-?} (Service Quotas; raise it before launch if small)"
done

cat <<EOF

Next:
  1. At Porkbun, add NS records for run.beedazzle.app pointing at:
     $(q route53 get-hosted-zone --id "$ZONE_ID" --query 'DelegationSet.NameServers' | tr '\t' ' ')
  2. Confirm the SNS subscription email sent to the alert address.
  3. Wait for the first boot (about 10 minutes: it builds Caddy), then: bash ops/servers/deploy-gateway.sh
  4. Turn it on in the API: ops/servers/README.md, "Turning it on".
EOF
