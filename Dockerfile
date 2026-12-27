# SkyDock: single multi-arch image (linux/amd64, linux/arm64). State is file-based under data/ dumps/ profiles/.
FROM node:22-alpine
LABEL org.opencontainers.image.source="https://github.com/dhluke/skydock" org.opencontainers.image.licenses="MIT"
WORKDIR /app
COPY package.json ./
# optional sharp (art upload); prebuilt musl binaries are fetched for the build architecture
RUN npm install --omit=dev --no-audit --no-fund
COPY server.js art.js auth.js dumps.js picow.js presets.js profiles.js ws.js ./
COPY public ./public
COPY assets ./assets
RUN mkdir -p data dumps profiles && chown -R 1000:1000 data dumps profiles
USER 1000:1000
ENV HOST=0.0.0.0 PORT=8787
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD wget -q -O /dev/null http://127.0.0.1:${PORT}/api/health || exit 1
CMD ["node", "server.js"]
