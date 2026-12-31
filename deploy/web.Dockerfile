# Frontend: build the SPA, serve it with nginx (TLS, caching, /api proxy). Build context: ../hrms-frontend
FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginx:1.27-alpine
ARG HRMS_VERSION=dev
LABEL org.opencontainers.image.version=$HRMS_VERSION org.opencontainers.image.title=hrms-web
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80 443
