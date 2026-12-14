/**
 * Проверка моста Telegram без настоящего бота: поднимает фальшивый Bot API и
 * фальшивый DeepSeek, запускает сервер с временным DATA_DIR, «пишет» боту от
 * лица человека и ждёт ответа агента в Telegram.
 *
 * Проверяются оба способа приёма: опрос (по умолчанию) и вебхук с секретом.
 * Запуск: node scripts/telegram-check.mjs (нужна сборка сервера не нужна — tsx).
 */
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const root = path.resolve(import.meta.dirname, "..");
const TOKEN = "101010:TEST-telegram-token";
const BOT_USERNAME = "ai_secretary_test_bot";
const TG_PORT = 3098;
const DEEPSEEK_PORT = 3099;
const deepseekBodies = [];

function hasLowReasoning(body) {
  try {
    const parsed = JSON.parse(body);
    return parsed?.thinking?.type === "enabled" && parsed?.reasoning_effort === "low";
  } catch {
    return false;
  }
}

function update(id, text) {
  return {
    update_id: id,
    message: {
      message_id: id,
      date: Math.floor(Date.now() / 1000),
      chat: { id: 777, type: "private", first_name: "Иван" },
      from: { id: 777, is_bot: false, first_name: "Иван", username: "ivan" },
      text,
    },
  };
}

function json(res, payload) {
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify(payload));
}

function createTelegramMock() {
  const state = { outbound: [], queue: [], webhookCalls: [] };
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const method = (req.url ?? "").split("/").pop() ?? "";

    if (method === "getUpdates") {
      if (state.queue.length > 0) return json(res, { ok: true, result: state.queue.splice(0) });
      await new Promise((resolve) => setTimeout(resolve, 250));
      return json(res, { ok: true, result: [] });
    }

    if (method === "getMe") {
      return json(res, { ok: true, result: { id: 42, is_bot: true, first_name: "Секретарь", username: BOT_USERNAME } });
    }

    if (method === "sendMessage" || method === "editMessageText" || method === "sendPhoto") {
      let payload = {};
      try {
        payload = JSON.parse(body);
      } catch {
        // не JSON — не наш случай
      }
      if (typeof payload.text === "string") state.outbound.push(payload.text);
      const messageId = typeof payload.message_id === "number" ? payload.message_id : 100 + state.outbound.length;
      return json(res, {
        ok: true,
        result: {
          message_id: messageId,
          date: Math.floor(Date.now() / 1000),
          chat: { id: payload.chat_id ?? 777, type: "private" },
          text: payload.text ?? "",
        },
      });
    }

    if (method === "setWebhook") {
      let payload = {};
      try {
        payload = JSON.parse(body);
      } catch {
        // пусть будет пусто
      }
      state.webhookCalls.push(payload);
      return json(res, { ok: true, result: true });
    }

    if (method === "deleteWebhook" || method === "setMyCommands") {
      return json(res, { ok: true, result: true });
    }

    // typing, deleteMessage, answerCallbackQuery и прочие служебные вызовы
    return json(res, { ok: true, result: true });
  });
  return { state, server };
}

const deepseek = http.createServer(async (req, res) => {
  if (!req.url?.includes("/chat/completions")) {
    res.writeHead(404).end();
    return;
  }
  let requestBody = "";
  for await (const chunk of req) requestBody += chunk;
  deepseekBodies.push(requestBody);
  res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache" });
  const id = `mock-${Date.now()}`;
  const chunks = ["Привет! ", "Я отвечаю ", "из Telegram-проверки."];
  let index = 0;
  const send = () => {
    if (index < chunks.length) {
      res.write(
        `data: ${JSON.stringify({
          id,
          object: "chat.completion.chunk",
          created: Math.floor(Date.now() / 1000),
          model: "deepseek-4.1-flash",
          choices: [{ index: 0, delta: { content: chunks[index] }, finish_reason: null }],
        })}\n\n`,
      );
      index += 1;
      setTimeout(send, 80);
      return;
    }
    res.write(
      `data: ${JSON.stringify({
        id,
        object: "chat.completion.chunk",
        created: Math.floor(Date.now() / 1000),
        model: "deepseek-4.1-flash",
        choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
        usage: { prompt_tokens: 120, completion_tokens: 18, total_tokens: 138 },
      })}\n\n`,
    );
    res.write("data: [DONE]\n\n");
    res.end();
  };
  setTimeout(send, 100);
});

function listen(server, port) {
  return new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
}

function waitFor(check, timeoutMs, label) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (check()) return resolve();
      if (Date.now() - started > timeoutMs) return reject(new Error(`Не дождались: ${label}`));
      setTimeout(tick, 150);
    };
    tick();
  });
}

function tempDataDir() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "tg-check-"));
  fs.writeFileSync(
    path.join(dataDir, "agents.json"),
    JSON.stringify(
      {
        version: 1,
        agents: [
          {
            id: "tg-check",
            name: "Проверка Telegram",
            emoji: "✈️",
            description: "Временный агент для проверки моста",
            instructions: "Ты — тестовый агент. Отвечай коротко.",
            model: "",
            webSearch: false,
            memory: false,
            attachments: false,
            telegramToken: TOKEN,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        ],
      },
      null,
      2,
    ),
  );
  return dataDir;
}

async function scenario(mode) {
  deepseekBodies.length = 0;
  const mock = createTelegramMock();
  await listen(mock.server, TG_PORT);
  if (mode === "polling") mock.state.queue.push(update(1, "Привет, это проверка Telegram"));

  const appPort = mode === "polling" ? 3006 : 3007;
  const dataDir = tempDataDir();
  const child = spawn(process.execPath, ["node_modules/tsx/dist/cli.mjs", "server/index.ts"], {
    cwd: root,
    env: {
      ...process.env,
      ADMIN_PASSWORD: "test-password",
      SESSION_SECRET: "test-session-secret-0123456789",
      DEEPSEEK_API_KEY: "mock-key",
      DEEPSEEK_BASE_URL: `http://127.0.0.1:${DEEPSEEK_PORT}`,
      TELEGRAM_API_BASE: `http://127.0.0.1:${TG_PORT}`,
      TELEGRAM_MODE: mode === "polling" ? "app" : "webhook",
      ...(mode === "webhook" ? { PUBLIC_URL: `http://127.0.0.1:${appPort}` } : {}),
      DATA_DIR: dataDir,
      PORT: String(appPort),
      NODE_ENV: "test",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let logs = "";
  child.stdout.on("data", (chunk) => (logs += chunk));
  child.stderr.on("data", (chunk) => (logs += chunk));

  const failures = [];
  const check = (condition, message) => {
    if (!condition) failures.push(message);
  };
  const base = `http://127.0.0.1:${appPort}`;

  try {
    await waitFor(() => /бот @\S+ на связи/.test(logs), 45_000, `бот на связи (${mode})`);

    if (mode === "webhook") {
      await waitFor(() => mock.state.webhookCalls.length > 0, 20_000, "регистрация вебхука");
      const call = mock.state.webhookCalls[0];
      check(call.url === `${base}/api/telegram/tg-check/telegram/webhook`, `адрес вебхука: ${call.url}`);
      check(typeof call.secret_token === "string" && call.secret_token.length >= 16, "секрет вебхука передан");

      const good = await fetch(call.url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-telegram-bot-api-secret-token": call.secret_token },
        body: JSON.stringify(update(2, "Привет через вебхук")),
      });
      check(good.status === 200, `вебхук с секретом: HTTP ${good.status}`);

      const bad = await fetch(call.url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(update(3, "Без секрета")),
      });
      check(bad.status === 403, `вебхук без секрета: HTTP ${bad.status}`);

      // При опросе адрес вебхука выключен: сервер отвечает 404.
    } else {
      const webhook = await fetch(`${base}/api/telegram/tg-check/telegram/webhook`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      check(webhook.status === 404, `вебхук при опросе выключен: HTTP ${webhook.status}`);
    }

    await waitFor(() => mock.state.outbound.join("\n").includes("из Telegram-проверки"), 60_000, `ответ агента (${mode})`);
    check(mock.state.outbound.some((text) => text.includes("Привет")), "ответ агента ушёл в Telegram");
    check(deepseekBodies.some(hasLowReasoning), "запрос к DeepSeek идёт с низким уровнем рассуждений");

    // Панель админа видит состояние бота.
    const login = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "test-password" }),
    });
    check(login.status === 200, `вход админа: HTTP ${login.status}`);
    const cookie = login.headers
      .getSetCookie()
      .map((item) => item.split(";")[0])
      .join("; ");
    const listed = await fetch(`${base}/api/admin/agents`, { headers: { Cookie: cookie } });
    const payload = await listed.json();
    const agent = payload.agents?.[0];
    check(agent?.telegram?.state === "ready", `состояние бота: ${JSON.stringify(agent?.telegram)}`);
    check(agent?.telegram?.username === BOT_USERNAME, `имя бота: ${agent?.telegram?.username}`);
    check(agent?.telegram?.receive === (mode === "polling" ? "app" : "webhook"), `способ приёма: ${agent?.telegram?.receive}`);

    check(fs.existsSync(path.join(dataDir, "messengers.sqlite")), "база моста messengers.sqlite создана");
    check(fs.existsSync(path.join(dataDir, "agents", "tg-check", "chat.sqlite")), "переписка легла в хранилище агента");
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
  } finally {
    child.kill();
    mock.server.closeAllConnections?.();
    mock.server.close();
    await new Promise((resolve) => setTimeout(resolve, 300));
  }

  console.log(`--- ${mode}: ответы в Telegram ---`);
  for (const text of mock.state.outbound) console.log(JSON.stringify(text));
  if (failures.length > 0) {
    console.log(`--- ${mode}: журнал сервера ---`);
    console.log(logs.slice(-6000));
    console.error(`ПРОВЕРКА (${mode}) НЕ ПРОШЛА:`);
    for (const failure of failures) console.error(` - ${failure}`);
  } else {
    console.log(`ПРОВЕРКА (${mode}) ПРОШЛА: бот принял сообщение и ответил агентом`);
  }
  return failures.length === 0;
}

async function bridgeScenario() {
  deepseekBodies.length = 0;
  const mock = createTelegramMock();
  await listen(mock.server, TG_PORT);
  mock.state.queue.push(update(10, "Привет через cron-мост"));

  const appPort = 3007;
  const dataDir = tempDataDir();
  const child = spawn(process.execPath, ["node_modules/tsx/dist/cli.mjs", "server/index.ts"], {
    cwd: root,
    env: {
      ...process.env,
      ADMIN_PASSWORD: "test-password",
      SESSION_SECRET: "test-session-secret-0123456789",
      DEEPSEEK_API_KEY: "mock-key",
      DEEPSEEK_BASE_URL: `http://127.0.0.1:${DEEPSEEK_PORT}`,
      TELEGRAM_API_BASE: `http://127.0.0.1:${TG_PORT}`,
      TELEGRAM_MODE: "bridge",
      POLLER_KEY: "test-poller-key",
      DATA_DIR: dataDir,
      PORT: String(appPort),
      NODE_ENV: "test",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let logs = "";
  child.stdout.on("data", (chunk) => (logs += chunk));
  child.stderr.on("data", (chunk) => (logs += chunk));

  const failures = [];
  const check = (condition, message) => {
    if (!condition) failures.push(message);
  };
  const base = `http://127.0.0.1:${appPort}`;
  let poller;

  try {
    await waitFor(() => /на связи \(bridge\)/.test(logs), 45_000, "бот в режиме моста");

    // Ключ моста закрывает список ботов от посторонних.
    const denied = await fetch(`${base}/api/telegram/bots`);
    check(denied.status === 401, `список ботов без ключа: HTTP ${denied.status}`);
    const allowed = await fetch(`${base}/api/telegram/bots`, { headers: { "x-poller-key": "test-poller-key" } });
    const botsPayload = await allowed.json();
    check(allowed.status === 200, `список ботов с ключом: HTTP ${allowed.status}`);
    check(botsPayload.bots?.length === 1, `ботов в списке: ${botsPayload.bots?.length}`);

    // Мост по инструкции: cron-скрипт забирает getUpdates и передаёт в приложение.
    const configDir = fs.mkdtempSync(path.join(os.tmpdir(), "tg-poller-"));
    const configPath = path.join(configDir, "poller.config.json");
    fs.writeFileSync(
      configPath,
      JSON.stringify({
        baseUrl: base,
        key: "test-poller-key",
        apiBase: `http://127.0.0.1:${TG_PORT}`,
        stateDir: configDir,
      }),
    );
    poller = spawn(process.execPath, [path.join(root, "scripts/poller.mjs")], {
      env: { ...process.env, POLLER_CONFIG: configPath },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let pollerLogs = "";
    poller.stdout.on("data", (chunk) => (pollerLogs += chunk));
    poller.stderr.on("data", (chunk) => (pollerLogs += chunk));

    try {
      await waitFor(() => mock.state.outbound.join("\n").includes("из Telegram-проверки"), 60_000, "ответ агента через мост");
    } catch (error) {
      console.log("--- журнал моста ---");
      console.log(pollerLogs.slice(-4000));
      throw error;
    }

    const offsets = JSON.parse(fs.readFileSync(path.join(configDir, "offsets.json"), "utf8"));
    check(Number(offsets["tg-check"]?.offset ?? 0) > 10, `смещение обновлений: ${JSON.stringify(offsets)}`);
    check(mock.state.outbound.some((text) => text.includes("Привет")), "ответ ушёл в Telegram через мост");
    check(deepseekBodies.some(hasLowReasoning), "в мосте запрос к DeepSeek идёт с низким уровнем рассуждений");

    // Панель показывает включённый мост и его ключ.
    const login = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "test-password" }),
    });
    const cookie = login.headers
      .getSetCookie()
      .map((item) => item.split(";")[0])
      .join("; ");
    const settings = await fetch(`${base}/api/admin/telegram`, { headers: { Cookie: cookie } });
    const settingsPayload = await settings.json();
    check(settingsPayload.mode === "bridge", `режим в панели: ${settingsPayload.mode}`);
    check(settingsPayload.key === "test-poller-key", "ключ моста в панели");
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
  } finally {
    poller?.kill();
    child.kill();
    mock.server.closeAllConnections?.();
    mock.server.close();
    await new Promise((resolve) => setTimeout(resolve, 300));
  }

  console.log("--- bridge: ответы в Telegram ---");
  for (const text of mock.state.outbound) console.log(JSON.stringify(text));
  if (failures.length > 0) {
    console.log("--- bridge: журнал сервера ---");
    console.log(logs.slice(-6000));
    console.error("ПРОВЕРКА (bridge) НЕ ПРОШЛА:");
    for (const failure of failures) console.error(` - ${failure}`);
  } else {
    console.log("ПРОВЕРКА (bridge) ПРОШЛА: cron-мост забрал сообщение, агент ответил в Telegram");
  }
  return failures.length === 0;
}

await listen(deepseek, DEEPSEEK_PORT);

const results = [];
try {
  results.push(await scenario("polling"));
  results.push(await scenario("webhook"));
  results.push(await bridgeScenario());
} finally {
  deepseek.closeAllConnections?.();
  deepseek.close();
}

if (!results.every(Boolean)) process.exit(1);
console.log("ВСЁ ПРОШЛО: опрос в приложении, вебхук и cron-мост работают");
