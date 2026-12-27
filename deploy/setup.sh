#!/usr/bin/env bash
# Sets up HIC Maintenance on a new Ubuntu server, such as Oracle Cloud or Google Cloud.
# Put the .env file next to this script, then run it once:  bash setup.sh
# Running it again is safe: it repairs what is missing, and adds HTTPS once the address points here.
set -euo pipefail

DOMAIN="${DOMAIN:?Set DOMAIN, for example DOMAIN=maintenance.example.org}"
REPO="${REPO:?Set REPO to the git address of your copy of this project}"
BRANCH="${BRANCH:-stage-3-stock}"
APP=/opt/hic-maintenance
HOMEDIR=/var/lib/hic
HERE="$(cd "$(dirname "$0")" && pwd)"
step() { printf '\n\033[1;32m== %s\033[0m\n' "$*"; }
as_app() { sudo -u hic -H "$@"; }

if [ ! -f "$APP/.env" ] && [ ! -f "$HERE/.env" ]; then echo "Put the .env file next to this script first."; exit 1; fi

step "1/8 Updating the server and installing what is needed"
sudo apt-get update -y -q
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -q git nginx certbot python3-certbot-nginx iptables-persistent ca-certificates curl
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y -q nodejs
fi
echo "Node.js $(node -v)"

step "2/8 Spare memory on the disk, for small servers"
if [ "$(free -m | awk '/Mem:/ {print $2}')" -lt 2500 ] && ! swapon --show | grep -q .; then
  sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap -q /swapfile && sudo swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
  echo "2 GB of swap added."
else
  echo "Not needed."
fi

step "3/8 Opening the web ports 80 and 443 on this server"
for port in 80 443; do
  sudo iptables -C INPUT -p tcp --dport "$port" -j ACCEPT 2>/dev/null || sudo iptables -I INPUT 1 -p tcp --dport "$port" -j ACCEPT
done
sudo netfilter-persistent save >/dev/null 2>&1 || true

step "4/8 A key, so this server may read the code on GitHub"
sudo useradd --system --create-home --home-dir "$HOMEDIR" --shell /usr/sbin/nologin hic 2>/dev/null || true
KEY="$HOMEDIR/.ssh/id_ed25519"
if ! sudo test -f "$KEY"; then
  as_app mkdir -p -m 700 "$HOMEDIR/.ssh"
  as_app ssh-keygen -q -t ed25519 -N "" -C "hic-maintenance-server" -f "$KEY"
fi
as_app sh -c "ssh-keyscan -t ed25519 github.com 2>/dev/null > $HOMEDIR/.ssh/known_hosts"
until as_app git ls-remote "$REPO" >/dev/null 2>&1; do
  echo
  echo "GitHub does not know this server yet. On github.com, open the repository, then"
  echo "Settings > Deploy keys > Add deploy key. Title: Oracle server. Leave 'Allow write access' off."
  echo "Paste this whole line as the key:"
  echo
  sudo cat "$KEY.pub"
  echo
  read -rp "Press Enter once it is added... " _
done
echo "GitHub lets this server read the code."

step "5/8 Fetching and building the app (a few minutes)"
sudo mkdir -p "$APP" && sudo chown hic:hic "$APP"
if as_app test -d "$APP/.git"; then
  as_app git -C "$APP" fetch -q origin "$BRANCH"
  as_app git -C "$APP" reset -q --hard "origin/$BRANCH"
else
  as_app git clone -q -b "$BRANCH" "$REPO" "$APP"
fi
if [ -f "$HERE/.env" ]; then sudo install -o hic -g hic -m 600 "$HERE/.env" "$APP/.env"; fi
cd "$APP"
as_app npm ci --no-audit --no-fund --loglevel=error
as_app npm run build --silent
PORT="$(sudo grep -E '^PORT=' "$APP/.env" | cut -d= -f2 | tr -d '\r')"; PORT="${PORT:-3001}"

step "6/8 Keeping the app running, also after a restart of the server"
sudo tee /etc/systemd/system/hic-maintenance.service >/dev/null <<UNIT
[Unit]
Description=HIC Maintenance
After=network-online.target
Wants=network-online.target

[Service]
User=hic
WorkingDirectory=$APP
Environment=NODE_ENV=production
ExecStart=/usr/bin/node server.mjs
Restart=always
RestartSec=5
# It is told to stop, finishes what it is doing, and then stops.
KillSignal=SIGTERM
TimeoutStopSec=30

[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload
sudo systemctl enable -q hic-maintenance
sudo systemctl restart hic-maintenance
for _ in $(seq 1 60); do curl -fs -o /dev/null "http://127.0.0.1:$PORT/api/health" && break; sleep 2; done
if curl -fs -o /dev/null "http://127.0.0.1:$PORT/api/health"; then echo "The app is running."; else
  echo "The app did not start. Its last lines:"; sudo journalctl -u hic-maintenance -n 30 --no-pager; exit 1; fi

step "7/8 The web address $DOMAIN"
sudo tee /etc/nginx/sites-available/hic-maintenance >/dev/null <<SITE
server {
  listen 80;
  listen [::]:80;
  server_name $DOMAIN;
  client_max_body_size 40m;
  location / {
    proxy_pass http://127.0.0.1:$PORT;
    proxy_http_version 1.1;
    proxy_buffering off;
    proxy_read_timeout 1h;
    proxy_set_header Host \$host;
    proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto \$scheme;
  }
}
SITE
sudo ln -sf /etc/nginx/sites-available/hic-maintenance /etc/nginx/sites-enabled/hic-maintenance
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t -q && sudo systemctl reload nginx

step "8/8 HTTPS"
HERE_IP="$(curl -fs4 https://ifconfig.me || true)"
POINTS="$(getent ahostsv4 "$DOMAIN" | awk 'NR==1 {print $1}' || true)"
if [ -n "$HERE_IP" ] && [ "$HERE_IP" = "$POINTS" ]; then
  CONTACT="$(sudo grep -E '^SMTP_USER=' "$APP/.env" | cut -d= -f2 | tr -d '\r')"
  sudo certbot --nginx -n --agree-tos --redirect -d "$DOMAIN" ${CONTACT:+-m "$CONTACT"} ${CONTACT:---register-unsafely-without-email}
  echo
  echo "Done. Open https://$DOMAIN"
else
  echo "$DOMAIN does not point to this server yet${POINTS:+ (it points to $POINTS)}."
  echo "Ask for an A record: $DOMAIN -> ${HERE_IP:-the public IP address of this server}"
  echo "Once it does, run this script again to add HTTPS: bash setup.sh"
fi
