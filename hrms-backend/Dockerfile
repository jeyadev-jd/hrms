FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY prisma ./prisma
RUN npx prisma generate
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

# One-shot migration image (forward-only `prisma migrate deploy`): docker build --target migrate .
FROM node:22-alpine AS migrate
WORKDIR /app
COPY package*.json ./
RUN npm ci && npx prisma --version >/dev/null
COPY prisma ./prisma
RUN addgroup -S app && adduser -S app -G app
ARG HRMS_VERSION=dev
LABEL org.opencontainers.image.version=$HRMS_VERSION org.opencontainers.image.title=hrms-migrate
USER app
CMD ["npx", "prisma", "migrate", "deploy"]

# Backup and restore drill: docker build --target backup . (service "backup" in deploy/docker-compose.prod.yml)
# Based on the Postgres image so that pg_dump and pg_restore are the same major version as the server.
FROM postgres:16-alpine AS backup
WORKDIR /app
RUN apk add --no-cache bash coreutils findutils gnupg nodejs npm tar \
  && addgroup -S -g 101 app && adduser -S -u 100 -G app app \
  && mkdir -p /data/storage /data/backups && chown -R app:app /data
# Same user id as the API image: both use the storage and backup volumes.
COPY --from=migrate /app ./
COPY scripts/backup ./scripts/backup
ARG HRMS_VERSION=dev
LABEL org.opencontainers.image.version=$HRMS_VERSION org.opencontainers.image.title=hrms-backup
USER app
ENTRYPOINT []
CMD ["scripts/backup/backup.sh"]

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
RUN addgroup -S -g 101 app && adduser -S -u 100 -G app app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/prisma ./prisma
COPY package.json ./
# A new named volume takes over the owner of the folder it is mounted on; without this it would belong to root.
RUN mkdir -p /data/storage /data/backups && chown -R app:app /data
ARG HRMS_VERSION=dev
LABEL org.opencontainers.image.version=$HRMS_VERSION org.opencontainers.image.title=hrms-api
ENV HRMS_VERSION=$HRMS_VERSION
USER app
EXPOSE 4000
HEALTHCHECK CMD wget -qO- http://127.0.0.1:4000/health || exit 1
CMD ["node", "dist/server.js"]
