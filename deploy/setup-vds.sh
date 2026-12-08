#!/usr/bin/env bash
# Подготовка Ubuntu 22.04/24.04 под API агентов (api.aiassistan.ru).
# Запускать от root: bash setup-vds.sh
set -euo pipefail

APP_DIR=/opt/agent-hub
DATA_DIR=/var/lib/agent-hub
SERVICE_USER=agent-hub

apt-get update
apt-get install -y curl git nginx certbot python3-certbot-nginx ca-certificates

# Node.js 22 LTS
if ! command -v node >/dev/null 2>&1 || [ "$(node -v | cut -c2- | cut -d. -f1)" -lt 22 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

corepack enable
corepack prepare pnpm@10.15.0 --activate

# Служебный пользователь и каталоги
id -u "$SERVICE_USER" >/dev/null 2>&1 || useradd --system --create-home --shell /usr/sbin/nologin "$SERVICE_USER"
mkdir -p "$APP_DIR" "$DATA_DIR"
chown -R "$SERVICE_USER:$SERVICE_USER" "$APP_DIR" "$DATA_DIR"
chmod 750 "$DATA_DIR"

cat > /etc/nginx/sites-available/api.aiassistan.ru <<'NGINX'
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}

server {
    listen 80;
    listen [::]:80;
    server_name api.aiassistan.ru;

    client_max_body_size 25m;

    location / {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 300s;
        proxy_send_timeout 300s;
    }
}
NGINX

ln -sf /etc/nginx/sites-available/api.aiassistan.ru /etc/nginx/sites-enabled/api.aiassistan.ru
nginx -t
systemctl reload nginx

echo "Готово. Дальше:"
echo "  1. Скопируйте приложение в $APP_DIR, создайте .env (см. deploy/README.md)."
echo "  2. cp deploy/agent-hub.service /etc/systemd/system/ && systemctl daemon-reload && systemctl enable --now agent-hub"
echo "  3. certbot --nginx -d api.aiassistan.ru"
