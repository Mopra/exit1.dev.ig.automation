# exit1.dev IG downtime image renderer — HTML→PNG via headless Chrome.
# Debian base (not Alpine): Puppeteer's bundled Chromium needs glibc + system libs.
FROM node:22-bookworm-slim

# System libraries headless Chrome needs to launch on a slim image.
# (Debian bookworm uses libasound2 — not the Ubuntu 24.04 't64' name.)
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates fonts-liberation \
      libnss3 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 \
      libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 \
      libgbm1 libasound2 libpango-1.0-0 libcairo2 libatspi2.0-0 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV NODE_ENV=production
# Puppeteer downloads Chrome here during `npm install`; keep it inside /app so
# the unprivileged runtime user can read it after the chown below.
ENV PUPPETEER_CACHE_DIR=/app/.cache/puppeteer

# Install deps first for layer caching. No lockfile in the repo, so plain install.
COPY package.json ./
RUN npm install --omit=dev

# App source (node_modules/.env/.git excluded via .dockerignore).
COPY . .

# Render output dir; drop root. Chrome launches with --no-sandbox, so the
# process must NOT run as root.
RUN mkdir -p /app/public/renders && chown -R node:node /app
USER node

EXPOSE 3000

# Health endpoint (does not launch the browser, so it comes up fast).
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://localhost:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
