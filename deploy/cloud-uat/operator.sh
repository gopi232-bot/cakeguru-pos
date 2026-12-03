#!/usr/bin/env bash
# Makes the first BakeWise operator. A temporary password is shown once on the screen.
set -euo pipefail
cd "$(dirname "$0")/../.."
[ $# -eq 2 ] || { echo 'Use: sudo bash deploy/cloud-uat/operator.sh "<name>" <email>'; exit 1; }
docker compose --env-file deploy/cloud-uat/.env -f deploy/cloud/docker-compose.yml -f deploy/cloud-uat/docker-compose.uat.yml exec app node scripts/first-owner.js "$1" "$2"
