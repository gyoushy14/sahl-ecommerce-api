# ── Build stage ─────────────────────────────────────────────────────────────
FROM node:24-alpine AS build
WORKDIR /app

# Install all deps (incl. devDependencies for compiling).
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# Compile TypeScript → dist/.
COPY tsconfig.json tsconfig.build.json nest-cli.json ./
COPY src ./src
RUN npm run build

# ── Runtime stage ───────────────────────────────────────────────────────────
FROM node:24-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app

# Production deps only (much smaller image).
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund \
  && npm cache clean --force

# Compiled app + migrations + seed.
COPY --from=build /app/dist ./dist

# Non-root user (defense in depth for containers).
RUN addgroup -S app && adduser -S app -G app
USER app

EXPOSE 3000

# The container entrypoint runs migrations + seed first (see docker-compose.yml),
# then starts the compiled server.
CMD ["node", "dist/main.js"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/health || exit 1