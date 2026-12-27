#!/usr/bin/env bash
# Installs the newest version from GitHub:  bash /opt/hic-maintenance/deploy/update.sh
set -euo pipefail
APP=/opt/hic-maintenance
BRANCH="${BRANCH:-stage-3-stock}"
as_app() { sudo -u hic -H "$@"; }
cd "$APP"
before="$(as_app git rev-parse --short HEAD)"
as_app git fetch -q origin "$BRANCH"
as_app git reset -q --hard "origin/$BRANCH"
echo "Version $before -> $(as_app git rev-parse --short HEAD)"
as_app npm ci --no-audit --no-fund --loglevel=error
as_app npm run build --silent
sudo systemctl restart hic-maintenance
PORT="$(sudo grep -E '^PORT=' "$APP/.env" | cut -d= -f2 | tr -d '\r')"
for _ in $(seq 1 60); do curl -fs -o /dev/null "http://127.0.0.1:${PORT:-3001}/api/health" && { echo "Updated, and running."; exit 0; }; sleep 2; done
echo "It did not start again. Its last lines:"; sudo journalctl -u hic-maintenance -n 30 --no-pager; exit 1
