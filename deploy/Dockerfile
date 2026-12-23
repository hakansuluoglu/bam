# Bam server image. Build context is the repository root.
FROM node:24-trixie-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY server/package.json server/package.json
COPY server/src server/src
# The built web interface; the server shows a plain page while this is empty.
COPY web/dist web/dist
ENV PORT=8780 DATA_DIR=/data WEB_DIR=/app/web/dist HLS_DIR=/tmp/bam-hls NODE_ENV=production
EXPOSE 8780
USER node
CMD ["node", "server/src/main.ts"]
