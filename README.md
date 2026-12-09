# AI-ассистент — агенты, чат и Telegram

Веб-приложение на `agent-chat-sdk`: администратор создаёт агентов (имя, значок, инструкции,
модель, поиск, память, файлы), общается с ними в чате «как в ChatGPT» и видит расходы.
Telegram подключён: у каждого агента свой бот, человек пишет боту — отвечает тот же агент,
что и в вебе. VK и MAX — следующий этап (SDK их поддерживает тем же пакетом).

## Устройство

```
agent-app/
├── server/            # Hono API: вход, CRUD агентов, расходы, прокси чата, боты Telegram
│   ├── index.ts       # маршруты и CORS
│   ├── auth.ts        # пароль администратора, подписанная cookie-сессия
│   ├── agents.ts      # реестр агентов (data/agents.json)
│   ├── chat.ts        # по одному обработчику и службе чата на агента (SQLite, память, поиск, файлы)
│   ├── messengers.ts  # мост Telegram ↔ агент: бот на агента, опрос или вебхук
│   └── env.ts         # .env
├── src/               # React SPA (Vite + Tailwind + Одуванчик)
│   ├── App.tsx        # вход, hash-маршруты #/admin, #/admin/usage, #/chat/<id>
│   ├── pages/         # Login, AgentsAdmin, UsagePage, AgentChat
│   └── components/    # AgentForm, Logo
├── deploy/            # systemd, nginx, setup-vds.sh, инструкция
├── scripts/           # mock-deepseek, ui-check, chat-check, telegram-check
└── dist/              # сборка фронтенда (для agent.aiassistan.ru)
```

- Каждый агент — отдельный чат-обработчик SDK со своим SQLite (`data/agents/<id>/chat.sqlite`),
  поэтому переписка, память и файлы агентов не смешиваются.
- Список чатов, создание, переименование и удаление — штатные возможности SDK (`chatList: true`).
- Вход — один пароль администратора; сессия в HttpOnly-cookie, подпись HMAC.
- Поиск в интернете — встроенный поиск/чтение DeepSeek (тот же ключ), память — SQLite,
  вложения — диск (`data/agents/<id>/files`).
- Расходы считает SDK; страница «Расходы» суммирует по агентам, включая ходы из Telegram.

## Telegram

У каждого агента свой бот: токен вписывается в карточке агента (поле «Токен Telegram-бота»),
бот поднимается сразу после сохранения. Бот создаётся у [@BotFather](https://t.me/BotFather)
(`/newbot`), ссылка вида `https://t.me/<имя>` появляется чипом в карточке агента.

- **Один человек — один собеседник.** Каждый, кто пишет боту, получает в хранилище агента
  свою переписку и свою долгую память (`tg:<id>` в Telegram). Переписка из Telegram не
  смешивается с чатами администратора в вебе, но расходы по ней видны на странице «Расходы».
- **Ответы** идут тем же агентом: те же инструкции, модель, поиск, память, файлы.
  Файлы принимаются, если в карточке включены «Файлы и картинки»; голосовые не подключены
  (нужен ключ Soniox — следующий шаг).
- **Режимы приёма** (переключаются в панели, блок «Приём Telegram»):
  - `app` — приложение само опрашивает Telegram (`getUpdates`). По умолчанию; так работает
    на Amvera и локально.
  - `bridge` — опрос делает cron-скрипт `scripts/poller.mjs` на хостинге LITE.HOST
    (там входящие вебхуки Telegram блокируются, а Passenger нет — поэтому именно cron-мост).
    Приложение принимает обновления секретным адресом
    `/api/telegram/<id агента>/telegram/webhook` и отвечает агентом; вебхук в Telegram
    не регистрируется, список ботов отдаётся только по ключу моста.
  - `webhook` — `TELEGRAM_MODE=webhook` и `PUBLIC_URL=https://agent.aiassistan.ru`;
    сервер сам зовёт `setWebhook` с секретом, входящий без секрета получает `403`.
- **Прокси Bot API** — `TELEGRAM_API_BASE`, если из вашей сети `api.telegram.org` недоступен.
- Команды бота: `/start` (приветствие), `/stop` (остановить ответ). Пачка сообщений
  склеивается в один ход после 3 секунд тишины — как в вебе.
- Если токен неверный, карточка показывает «Telegram: не запустился» с причиной;
  сервер при этом работает, остальные агенты не страдают.

### Cron-мост на LITE.HOST

Схема из инструкции «Телеграм-бот на Lite Host»: входящие от Telegram на shared-хостинг
не доходят, поэтому мост сам забирает обновления и передаёт их приложению по HTTPS.
Приложение живёт на Amvera, мост — на LITE.HOST (в `/opt/alt` есть Node 22, `flock` и cron).

```bash
# 1. Включить мост в панели (кнопка «Включить cron-мост») — панель выдаст ключ.
# 2. На хостинге:
mkdir -p ~/apps/telegram-poller
#   ~/apps/telegram-poller/poller.mjs   — из scripts/poller.mjs
#   ~/apps/telegram-poller/poller.config.json (chmod 600):
#   { "baseUrl": "https://agent.aiassistan.ru", "key": "<ключ из панели>" }
# 3. Cron (раз в минуту, одна копия за раз):
crontab -e
* * * * * /usr/bin/flock -n ~/apps/telegram-poller/poller.lock \
  /opt/alt/alt-nodejs22/root/bin/node ~/apps/telegram-poller/poller.mjs \
  >> ~/apps/telegram-poller/poller.log 2>&1
```

Мост хранит смещения в `offsets.json`, сначала идёт по IPv6 (на LITE.HOST IPv4 до
`api.telegram.org` таймаутит), при конфликте снимает чужой вебхук, тексты сообщений
в журнал не пишет. Приложение отвечает и отправляет ответ в Telegram само — через тот же
пакет SDK, что и в режиме `app`. Установка задания — `scripts/poller-cron.sh` (на случай,
если панель хостинга перезапишет crontab, просто запустите его ещё раз).

Проверка без настоящего бота (фальшивый Bot API и фальшивый DeepSeek):

```powershell
node scripts/telegram-check.mjs      # опрос, вебхук и cron-мост: бот принял сообщение, агент ответил
node scripts/telegram-ui-check.mjs   # снимок панели: чип @бота в карточке (shot-telegram.png)
```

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

Для Telegram ничего добавлять не нужно: бот забирает сообщения опросом. Если нужен вебхук,
добавьте `TELEGRAM_MODE=webhook` и `PUBLIC_URL=https://agent.aiassistan.ru` — сервер сам
зарегистрирует адрес в Telegram при старте. Для cron-моста переменные не нужны: режим
и ключ хранятся в `DATA_DIR/telegram.json` и переключаются из панели.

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
