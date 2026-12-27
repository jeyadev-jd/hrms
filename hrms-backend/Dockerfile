FROM node:26-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY prisma ./prisma
RUN npx prisma generate
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

# One-shot migration image (forward-only `prisma migrate deploy`): docker build --target migrate .
FROM node:26-alpine AS migrate
WORKDIR /app
COPY package*.json ./
RUN npm ci && npx prisma --version >/dev/null
COPY prisma ./prisma
RUN addgroup -S app && adduser -S app -G app
USER app
CMD ["npx", "prisma", "migrate", "deploy"]

FROM node:26-alpine
WORKDIR /app
ENV NODE_ENV=production
RUN addgroup -S app && adduser -S app -G app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/prisma ./prisma
COPY package.json ./
USER app
EXPOSE 4000
HEALTHCHECK CMD wget -qO- http://127.0.0.1:4000/health || exit 1
CMD ["node", "dist/server.js"]
