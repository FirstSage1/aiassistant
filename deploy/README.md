# Деплой AI-ассистент (agent.aiassistan.ru)

Схема:

```
браузер ──► agent.aiassistan.ru  (статический SPA, shared-хостинг LITE.HOST, cetus)
   │
   └── fetch /api/* ──► api.aiassistan.ru  (Node 22 + Hono + SQLite, VDS)
```

Веб-интерфейс — статика на shared-хостинге, поэтому Node-процесс живёт только на VDS.
DNS-зона `aiassistan.ru` управляется в панели cetus (`Управление DNS`).

## 1. DNS и поддомен

Нужны две A-записи в зоне `aiassistan.ru`:

| Имя | Значение |
|---|---|
| `agent` | `46.8.141.131` (shared-хостинг LITE.HOST) |
| `api` | IP вашего VDS |

Поддомен `agent.aiassistan.ru` создаётся в панели cetus: **Сайты → Поддомены → Создать**,
имя `agent`, домен `aiassistan.ru`. Каталог получится
`/home/bxkqmifr/domains/agent.aiassistan.ru/public_html`.

SSL для обоих имён: у shared-хостинга сертификат `*.aiassistan.ru` выпускается автоматически,
на VDS сертификат `api.aiassistan.ru` выпускает certbot (см. `setup-vds.sh`).

## 2. VDS (api.aiassistan.ru)

Требования: Ubuntu 22.04/24.04, root или sudo, 1–2 ГБ RAM, 10+ ГБ диска.

```bash
# на VDS, от root
apt-get update && apt-get install -y curl git nginx certbot python3-certbot-nginx
# Node.js 22 LTS
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt-get install -y nodejs
corepack enable && corepack prepare pnpm@10.15.0 --activate

# каталог приложения
mkdir -p /opt/agent-hub
```

Скопировать из репозитория `dist-server/`, `node_modules/` не обязательно — на VDS:

```bash
cd /opt/agent-hub
pnpm install --prod=false   # нужен исходный package.json + lockfile
pnpm run build:server       # dist-server/index.mjs
```

Проще: собрать локально и залить по scp каталог `dist-server`, `package.json`, `pnpm-lock.yaml`,
`node_modules` (или выполнить `pnpm install --prod` на VDS). Для SQLite нужны нативные
сборки `better-sqlite3` и `sharp` под Linux — ставьте зависимости на Linux, не копируйте
`node_modules` с Windows.

`.env` на VDS (права 600, владелец сервиса):

```ini
ADMIN_PASSWORD=<пароль администратора>
SESSION_SECRET=<случайные 32+ символа>
DEEPSEEK_API_KEY=<ключ DeepSeek>
FRONTEND_ORIGIN=https://agent.aiassistan.ru
PORT=3001
DATA_DIR=/var/lib/agent-hub
NODE_ENV=production
```

Данные (`/var/lib/agent-hub`) — SQLite-базы агентов и файлы вложений. Бэкап: `tar czf` по cron.

systemd-юнит — `deploy/agent-hub.service`, nginx — `deploy/nginx-api.conf`:

```bash
cp deploy/agent-hub.service /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now agent-hub
cp deploy/nginx-api.conf /etc/nginx/sites-available/api.aiassistan.ru
ln -s /etc/nginx/sites-available/api.aiassistan.ru /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx
certbot --nginx -d api.aiassistan.ru
```

Проверка: `curl https://api.aiassistan.ru/api/health` → `{"ok":true,...}`.

## 3. Фронтенд (agent.aiassistan.ru)

Собрать с адресом API:

```powershell
$env:VITE_API_BASE = "https://api.aiassistan.ru"
pnpm run build:web
```

Загрузить содержимое `dist/` в `/home/bxkqmifr/domains/agent.aiassistan.ru/public_html`:

```powershell
.\host.cmd putdir "agent-app\dist" "domains/agent.aiassistan.ru/public_html"
```

SPA использует hash-маршруты (`#/admin`, `#/chat/<id>`), поэтому rewrite-правила не нужны.

## 4. Проверка

1. `https://agent.aiassistan.ru` — экран входа.
2. Войти паролем из `ADMIN_PASSWORD`.
3. Создать агента, открыть чат, отправить сообщение — ответ печатается по частям.
4. `https://agent.aiassistan.ru/#/admin/usage` — расходы после ответов.
5. Cookie сессии: `api.aiassistan.ru`, `HttpOnly`, `Secure`, `SameSite=Lax`; CORS разрешает
   только `https://agent.aiassistan.ru`.

## 5. Обновление

```bash
# VDS
cd /opt/agent-hub && git pull   # или scp dist-server
systemctl restart agent-hub
# shared
.\host.cmd putdir "agent-app\dist" "domains/agent.aiassistan.ru/public_html"
```
