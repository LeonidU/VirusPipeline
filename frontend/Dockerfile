# Build stage
FROM node:18-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci --silent
COPY . .
RUN npm install --save-dev terser
# Application, then the self-contained report template (dist/report.html);
# the second build keeps dist/ (emptyOutDir: false in vite.report.config.ts).
RUN npx vite build && npx vite build --config vite.report.config.ts

# Production stage
FROM nginx:alpine
COPY --from=builder /app/dist /usr/share/nginx/html

# nginx.conf is a template: the image entrypoint renders
# /etc/nginx/templates/*.template -> /etc/nginx/conf.d/ with envsubst at
# container start. Restrict substitution to NGINX_* so nginx's own $host,
# $uri, $http_upgrade, ... are never touched.
COPY nginx.conf.template /etc/nginx/templates/default.conf.template
ENV NGINX_ENVSUBST_FILTER="^NGINX_"

# Derives NGINX_CLIENT_MAX_BODY_SIZE from UPLOAD_CHUNK_SIZE (project-root .env,
# passed through docker-compose). Runs before 20-envsubst-on-templates.sh.
COPY docker-entrypoint.d/10-upload-limit.envsh /docker-entrypoint.d/10-upload-limit.envsh
RUN chmod +x /docker-entrypoint.d/10-upload-limit.envsh

EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
