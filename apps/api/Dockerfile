# Build from the repository root: docker build -f apps/api/Dockerfile .
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci
COPY apps/api apps/api
RUN npm run build -w apps/api

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --omit=dev -w apps/api && npm cache clean --force
COPY --from=build /app/apps/api/dist apps/api/dist
COPY seeds seeds
WORKDIR /app/apps/api
USER node
EXPOSE 3000
# Migrations run on every start; the bank seed only when RUN_SEED=true (it never overwrites existing rows).
CMD ["sh", "-c", "node dist/db/cli.js migrate && if [ \"$RUN_SEED\" = \"true\" ]; then node dist/db/cli.js seed; fi && exec node dist/main.js"]
