# syntax=docker/dockerfile:1
FROM docker.io/oven/bun:1-alpine AS base
WORKDIR /app

# Dependencies first so source edits don't invalidate the install layer.
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

COPY . .

# Run unprivileged. node:unprivileged style user, no root at runtime.
USER bun

ENV NODE_ENV=production \
    PORT=3000
EXPOSE 3000

# No /healthz route exists in this app. Probe a static asset instead:
# express.static is mounted before any route or database access, so a 200 here
# proves the process is serving without requiring Supabase to be reachable.
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s \
  CMD wget -q --spider "http://127.0.0.1:${PORT}/" || exit 1

CMD ["bun", "run", "index.js"]
