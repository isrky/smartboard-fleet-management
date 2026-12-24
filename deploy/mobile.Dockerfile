# Mobile HTTP API (JSON + SSE) for the native Android/iOS clients.
# Shares the web console's Postgres, secrets and gateway. Build context is the repo root.
FROM oven/bun:1.4

WORKDIR /app
ENV NODE_ENV=production

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

COPY tsconfig.json ./
COPY src ./src
COPY mobile/server ./mobile/server

# The volume is shared with the web console, which runs as uid 1000 (`node` there, `bun` here).
RUN mkdir -p /app/data/releases && chown -R bun:bun /app/data
USER bun

EXPOSE 8790

HEALTHCHECK --interval=10s --timeout=3s --retries=6 \
	CMD bun -e "fetch('http://127.0.0.1:8790/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["bun", "mobile/server/index.ts"]
