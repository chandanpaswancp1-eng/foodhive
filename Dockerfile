# FoodHive Operations & Sales Dashboard: production image (Coolify).
# Runs the api/*.js handlers against Neon through docker/server.js (see there).
# Build:  docker build -t foodhive .
# Run:    docker run --env-file .env -p 3000:3000 foodhive

# ---- build: install everything, generate the Prisma client ----
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json prisma.config.ts ./
COPY prisma ./prisma
# postinstall runs `prisma generate` (needs only the schema, no database).
RUN npm ci --no-audit --no-fund

# ---- deps: production dependencies only, plus the generated client ----
FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY --from=build /app/node_modules/.prisma ./node_modules/.prisma

# ---- runtime ----
FROM node:24-alpine
ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0
WORKDIR /app
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json vercel.json ./
COPY --chown=node:node api ./api
COPY --chown=node:node public ./public
COPY --chown=node:node docker ./docker
COPY --chown=node:node data/cached_items.json data/official_foodhive_brands.json ./data/
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "docker/server.js"]
