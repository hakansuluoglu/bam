#!/bin/bash
# Deploys Bam to the home server: copies the source, builds the image there, restarts the container.
# Usage: deploy/pi.sh [ssh-host]      (default host: pi)
set -euo pipefail
HOST="${1:-pi}"
cd "$(dirname "$0")/.."
if [ -f web/package.json ]; then
  (cd web && npm install --silent && npm run build)
fi
mkdir -p web/dist
ssh "$HOST" 'mkdir -p ~/bam/app ~/bam/data'
rsync -az --delete \
  --include='/server/' --include='/server/package.json' --include='/server/src/***' \
  --include='/web/' --include='/web/dist/***' \
  --include='/tv/' --include='/tv/webos/' --include='/tv/webos/shell/***' \
  --include='/deploy/' --include='/deploy/***' \
  --exclude='*' ./ "$HOST":bam/app/
# The address televisions and phones at home use: the server's first private-network address.
ADDRESS=$(ssh "$HOST" 'set -eo pipefail
  ip=$(hostname -I | tr " " "\n" | grep -E "^(192\.168|10\.|172\.(1[6-9]|2[0-9]|3[01]))\." | grep -v "^172\.1[7-9]\." | head -1)
  [ -n "$ip" ] || { echo "no home-network address found on this machine" >&2; exit 1; }
  touch ~/bam/.env
  { grep -v "^BAM_ADDRESSES=" ~/bam/.env || true; echo "BAM_ADDRESSES=http://$ip:8780"; } > ~/bam/.env.new && mv ~/bam/.env.new ~/bam/.env
  echo "http://$ip:8780"')
echo "BAM_ADDRESSES=$ADDRESS"
# A failed build must stop here: otherwise the old container keeps running and looks like a success.
# The status answer names the provider, so only whether it answered is shown.
ssh "$HOST" 'set -eo pipefail
  cp ~/bam/app/deploy/docker-compose.yml ~/bam/docker-compose.yml
  cd ~/bam
  docker compose up -d --build 2>&1 | tail -4
  sleep 3
  docker compose ps --format "{{.Name}} {{.Status}}"
  curl -fsS -m 5 -o /dev/null localhost:8780/api/status && echo "server answers"'
# For the household: where to open Bam, and how to keep that address from changing.
echo
echo "Telefonda ve bilgisayarda açılacak adres: $ADDRESS"
echo "Bu adres değişmesin: modemin ayarlarında bu sunucuya ve televizyona sabit adres ayır (DHCP rezervasyonu)."
echo "Adres değişirse televizyondaki Bam sunucuyu bulamaz ve telefondan yeniden kurmak gerekir."
