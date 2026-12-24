# Bam server image. Build context is the repository root. Build web/dist first
# (cd web && npm ci && npm run build), or the server shows only a plain page; deploy/pi.sh does that.
FROM node:24-trixie-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
 && rm -rf /var/lib/apt/lists/*
# LG's tools, for putting the app on the television from the setup page.
RUN npm install -g --no-audit --no-fund @webos-tools/cli@3.2.6 && npm cache clean --force
WORKDIR /app
COPY server/package.json server/package.json
COPY server/src server/src
COPY tv/webos/shell tv/webos/shell
# The built web interface; the server shows a plain page while this is empty.
COPY web/dist web/dist
ENV PORT=8780 DATA_DIR=/data WEB_DIR=/app/web/dist HLS_DIR=/tmp/bam-hls NODE_ENV=production
EXPOSE 8780
USER node
# Raspberry Pi OS's kernel has no memory limit for containers, so the limit is set here: the server
# normally uses about 100 MB of heap (stream buffers are outside it and capped separately).
CMD ["node", "--max-old-space-size=1024", "server/src/main.ts"]
