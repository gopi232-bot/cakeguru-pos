#!/usr/bin/env bash
# Sets up or updates the BakeWise UAT cloud on an Ubuntu server with Docker. Run:  sudo bash deploy/cloud-uat/setup-uat.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
ENVFILE=deploy/cloud-uat/.env
compose() { docker compose --env-file "$ENVFILE" -f deploy/cloud/docker-compose.yml -f deploy/cloud-uat/docker-compose.uat.yml "$@"; }
stop() { echo; echo "  $1"; exit 1; }

[ "$(id -u)" = 0 ] || stop "Run this with sudo."
command -v docker >/dev/null || stop "Docker is not installed. See START HERE UAT.txt."
CERT=$(find deploy/cloud/certs -maxdepth 1 -type f \( -name '*.crt' -o -name '*.pem' \) | head -n 1)
[ -n "$CERT" ] || stop "Put Supabase's certificate file in deploy/cloud/certs first."
chmod 644 "$CERT"

if [ ! -f "$ENVFILE" ]; then
  read -rp "Admin web address (for example uat-admin.example.in): " ADMIN
  read -rp "App web address (for example uat-app.example.in): " APPNAME
  for d in "$ADMIN" "$APPNAME"; do [[ "$d" =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$ ]] || stop "That web address does not look right: $d"; done
  [ "$ADMIN" != "$APPNAME" ] || stop "The two web addresses must be different."
  echo "Paste the Supabase Session pooler address, with the password in it. It is not shown on screen."
  read -rsp "Database address: " URL; echo
  [[ "$URL" =~ ^postgres(ql)?://.+@.+:5432/.+$ ]] || stop "That is not a Session pooler address (it ends in :5432/postgres)."
  case "$URL" in *"'"*|*"[YOUR-PASSWORD]"*) stop "Put the real database password in the address. A password with ' in it cannot be used.";; esac
  umask 077
  {
    echo "ADMIN_DOMAIN=$ADMIN"
    echo "APP_DOMAIN=$APPNAME"
    echo "TZ=Asia/Kolkata"
    echo "BACKUP_FOLDER=/opt/bakewise-uat-backups"
    echo "HUB_DATABASE_URL='$URL'"
    echo "HUB_DATABASE_CA=/certs/$(basename "$CERT")"
  } > "$ENVFILE"
  umask 022
fi
mkdir -p /opt/bakewise-uat-backups
chown 1000:"${SUDO_GID:-0}" /opt/bakewise-uat-backups
chmod 2750 /opt/bakewise-uat-backups

compose up -d --build
echo "Waiting for BakeWise to start..."
ok=
for _ in $(seq 1 40); do
  if compose exec -T app node -e "fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))" >/dev/null 2>&1; then ok=1; break; fi
  sleep 3
done
[ -n "$ok" ] || { compose logs --tail 20 app; stop "BakeWise did not start. The lines above say why. Check them before sharing: never share a password."; }
compose logs app | grep -q 'PostgreSQL (schema bakewise_uat)' || stop "BakeWise started but is not on the Supabase UAT schema. Call the developer."
echo
echo "  BakeWise UAT is running, with its data in Supabase."
echo "  Make the first operator (only once):"
echo "  sudo bash deploy/cloud-uat/operator.sh \"<name>\" <email>"
