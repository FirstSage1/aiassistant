# AI-ассистент — агенты и чат

Веб-приложение на `agent-chat-sdk`: администратор создаёт агентов (имя, значок, инструкции,
модель, поиск, память, файлы), общается с ними в чате «как в ChatGPT» и видит расходы.
Мессенджеры (Telegram/VK/MAX) — следующий этап, поле токена бота уже есть в карточке агента.

## Устройство

```
agent-app/
├── server/            # Hono API: вход, CRUD агентов, расходы, прокси чата
│   ├── index.ts       # маршруты и CORS
│   ├── auth.ts        # пароль администратора, подписанная cookie-сессия
│   ├── agents.ts      # реестр агентов (data/agents.json)
│   ├── chat.ts        # по одному createChatHandler на агента (SQLite, память, поиск, файлы)
│   └── env.ts         # .env
├── src/               # React SPA (Vite + Tailwind + Одуванчик)
│   ├── App.tsx        # вход, hash-маршруты #/admin, #/admin/usage, #/chat/<id>
│   ├── pages/         # Login, AgentsAdmin, UsagePage, AgentChat
│   └── components/    # AgentForm, Logo
├── deploy/            # systemd, nginx, setup-vds.sh, инструкция
├── scripts/           # mock-deepseek, ui-check, chat-check (Playwright)
└── dist/              # сборка фронтенда (для agent.aiassistan.ru)
```

- Каждый агент — отдельный чат-обработчик SDK со своим SQLite (`data/agents/<id>/chat.sqlite`),
  поэтому переписка, память и файлы агентов не смешиваются.
- Список чатов, создание, переименование и удаление — штатные возможности SDK (`chatList: true`).
- Вход — один пароль администратора; сессия в HttpOnly-cookie, подпись HMAC.
- Поиск в интернете — встроенный поиск/чтение DeepSeek (тот же ключ), память — SQLite,
  вложения — диск (`data/agents/<id>/files`).
- Расходы считает SDK; страница «Расходы» суммирует по агентам.

## Локальный запуск

```powershell
# зависимости (Node 22+, pnpm 10)
pnpm install

# .env: ADMIN_PASSWORD, SESSION_SECRET, DEEPSEEK_API_KEY, FRONTEND_ORIGIN
pnpm dev:server     # API на http://127.0.0.1:3001
pnpm dev:web        # SPA на http://localhost:5173 (проксирует /api)
```

Проверка интерфейса без реального ключа:

```powershell
node scripts/mock-deepseek.mjs          # заглушка DeepSeek на 127.0.0.1:3099
$env:DEEPSEEK_API_KEY="mock-key"; $env:DEEPSEEK_BASE_URL="http://127.0.0.1:3099"
pnpm dev:server
node scripts/chat-check.mjs             # логин + сообщение + стриминговый ответ
```

## Сборка и деплой

### Продакшн на Amvera

- Приложение: **https://agent.aiassistan.ru** (HTTPS, сертификат Amvera выпускает сам).
- Служебный адрес: https://aiassistant-vladimir3o.mia0.amvera.tech
- Проект Amvera: `vladimir3o / aiassistant` (регион Miami-0), репозиторий `FirstSage1/aiassistant`, ветка `main`.
- Один процесс Node отдаёт и SPA (`dist/`), и API (`/api/*`); данные лежат в постоянном хранилище `/data`
  (`DATA_DIR=/data`), поэтому агенты и переписка переживают пересборку и перезапуск.

`amvera.yml` в корне:

```yaml
meta:
  environment: nodejs        # именно nodejs, значение node даёт «Ошибка конфигурации»
  toolchain:
    name: npm                # pnpm-тулчейн Amvera падает на старте (corepack), поэтому npm
    version: 22
build:
  additionalCommands: npm run build:web && npm run build:server
run:
  persistenceMount: /data
  scriptName: dist-server/index.mjs   # scriptName, а не command: чистый node без обёрток
  containerPort: 3001
```

Переменные окружения в Amvera (раздел «Переменные»): `ADMIN_PASSWORD`, `SESSION_SECRET`,
`DEEPSEEK_API_KEY`, `DATA_DIR=/data`, `NODE_ENV=production`, `PORT=3001`,
`FRONTEND_ORIGIN=https://aiassistant-vladimir3o.mia0.amvera.tech,https://agent.aiassistan.ru`.

Деплой = `git push` в `main`: Amvera собирает проект и перезапускает контейнер.
DNS в панели LITE.HOST (зона `aiassistan.ru`):

| Тип   | Имя                    | Значение                     |
| ----- | ---------------------- | ---------------------------- |
| CNAME | `agent`                | `edge.mia0.amvera.tech.`     |
| TXT   | `_amvera.agent`        | `vladimir3o-aiassistant`     |

### Локальная сборка

```powershell
pnpm build          # dist/ (фронтенд) + dist-server/index.mjs (API)
```

`deploy/README.md` описывает вариант с VDS (systemd + nginx) — он больше не нужен для продакшна,
но остаётся как запасной.
