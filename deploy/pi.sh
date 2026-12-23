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
  --include='/deploy/' --include='/deploy/***' \
  --exclude='*' ./ "$HOST":bam/app/
ssh "$HOST" 'cp ~/bam/app/deploy/docker-compose.yml ~/bam/docker-compose.yml && cd ~/bam && docker compose up -d --build 2>&1 | tail -4 && sleep 3 && docker compose ps --format "{{.Name}} {{.Status}}" && curl -s -m 5 localhost:8780/api/status | head -c 300'
echo
