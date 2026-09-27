# Agent gateway (Bun). Runs TypeScript directly; shares schema/protocol with the web app.
FROM oven/bun:1.4
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production
COPY gateway ./gateway
COPY src/lib/protocol ./src/lib/protocol
COPY src/lib/server/core ./src/lib/server/core
COPY src/lib/server/db/client.ts ./src/lib/server/db/client.ts
COPY src/lib/server/db/schema ./src/lib/server/db/schema
USER bun
EXPOSE 8787
HEALTHCHECK --interval=10s --timeout=3s --retries=6 \
	CMD bun -e "fetch('http://127.0.0.1:8787/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["bun", "gateway/src/index.ts"]
