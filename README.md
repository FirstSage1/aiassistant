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

```powershell
$env:VITE_API_BASE = "https://api.aiassistan.ru"
pnpm build          # dist/ (фронтенд) + dist-server/index.mjs (API)
```

Дальше — `deploy/README.md`: A-записи, поддомен `agent` в панели cetus, установка API на VDS,
certbot, загрузка статики через `host.cmd putdir`.
