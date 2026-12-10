# Builds the static web app and serves it with nginx. No backend exists:
# the container only hands out files; transfers never touch it.
FROM node:24-alpine AS build
WORKDIR /src
COPY . .
RUN npm ci && npm run build

FROM nginx:1.29-alpine
COPY --from=build /src/apps/web/dist /usr/share/nginx/html
RUN printf 'server {\n  listen 8080;\n  root /usr/share/nginx/html;\n  add_header X-Content-Type-Options "nosniff" always;\n  add_header X-Frame-Options "DENY" always;\n  add_header Referrer-Policy "no-referrer" always;\n  add_header Permissions-Policy "camera=(self), microphone=(), geolocation=()" always;\n  location = /sw.js { add_header Cache-Control "no-cache"; }\n  location = /index.html { add_header Cache-Control "no-cache"; }\n  location /assets/ { add_header Cache-Control "public, max-age=31536000, immutable"; }\n  types { application/wasm wasm; application/manifest+json webmanifest; }\n  include /etc/nginx/mime.types;\n}\n' > /etc/nginx/conf.d/default.conf
EXPOSE 8080
