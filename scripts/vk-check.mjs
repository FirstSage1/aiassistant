/**
 * Проверка подключения сообщества ВКонтакте без настоящего сообщества: поднимает
 * фальшивый VK API и фальшивый DeepSeek, создаёт агента с ключом сообщества, проверяет
 * авторегистрацию сервера Callback API, приём `confirmation` и `message_new`, ответ
 * агента через `messages.send`, секрет адреса и переход подключения через перезапуск.
 *
 * Запуск: node scripts/vk-check.mjs (сборка сервера не нужна — tsx).
 */
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const root = path.resolve(import.meta.dirname, "..");
const TOKEN = "vk1.a.TEST-community-token";
const GROUP = { id: 777001, name: "Тестовое сообщество", screen_name: "test_community" };
const CONFIRMATION = "conf-7f3a91";
const VK_PORT = 3097;
const DEEPSEEK_PORT = 3099;

function json(res, payload) {
  res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

function vkError(res, code, message) {
  json(res, { error: { error_code: code, error_msg: message } });
}

/** VK API: методы сообщества, сервер Callback API и отправка сообщений. */
function createVkMock() {
  const state = {
    servers: new Map(),
    settings: [],
    sent: [],
    addCalls: 0,
    editCalls: 0,
    confirmationAnswers: [],
    calls: [],
  };

  function publicServers() {
    return [...state.servers.values()].map((item) => ({
      id: item.id,
      title: item.title,
      url: item.url,
      secret_key: item.secret_key,
      status: item.status,
    }));
  }

  /** Как настоящий VK: сразу после появления сервера присылает confirmation на адрес. */
  async function confirm(item) {
    try {
      const response = await fetch(item.url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "confirmation", group_id: GROUP.id, secret: item.secret_key }),
        signal: AbortSignal.timeout(10_000),
      });
      const text = (await response.text()).trim();
      state.confirmationAnswers.push(text);
      item.status = text === CONFIRMATION && response.ok ? "ok" : "failed";
    } catch (error) {
      state.confirmationAnswers.push(`сбой: ${error instanceof Error ? error.message : error}`);
      item.status = "failed";
    }
  }

  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const form = new URLSearchParams(body);
    const method = (req.url ?? "").split("/method/")[1] ?? "";
    const token = (req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
    state.calls.push(method);

    if (method !== "groups.getById" && token !== TOKEN) {
      return vkError(res, 5, "User authorization failed: invalid access_token");
    }

    switch (method) {
      case "groups.getById": {
        const requested = (form.get("group_ids") ?? form.get("group_id") ?? "").trim();
        const normalized = requested.replace(/^-/, "");
        if (token !== TOKEN) return vkError(res, 5, "User authorization failed: invalid access_token");
        if (normalized !== String(GROUP.id) && normalized !== GROUP.screen_name) {
          return vkError(res, 100, "One of the parameters specified was missing or invalid: group_ids is invalid");
        }
        return json(res, { response: [{ id: GROUP.id, name: GROUP.name, screen_name: GROUP.screen_name }] });
      }
      case "groups.getCallbackConfirmationCode":
        return json(res, { response: CONFIRMATION });
      case "groups.getCallbackServers":
        return json(res, { response: { count: state.servers.size, items: publicServers() } });
      case "groups.addCallbackServer": {
        state.addCalls += 1;
        const id = 100 + state.addCalls;
        const item = {
          id,
          title: (form.get("title") ?? "").slice(0, 14),
          url: form.get("url") ?? "",
          secret_key: form.get("secret_key") ?? "",
          status: "wait",
        };
        state.servers.set(item.url, item);
        void confirm(item);
        return json(res, { response: { server_id: id } });
      }
      case "groups.editCallbackServer": {
        state.editCalls += 1;
        const id = Number(form.get("server_id") ?? 0);
        for (const item of state.servers.values()) {
          if (item.id !== id) continue;
          item.url = form.get("url") ?? item.url;
          item.secret_key = form.get("secret_key") ?? item.secret_key;
          item.title = form.get("title") ?? item.title;
          item.status = "wait";
          void confirm(item);
        }
        return json(res, { response: 1 });
      }
      case "groups.setCallbackSettings":
        state.settings.push(Object.fromEntries(form.entries()));
        return json(res, { response: 1 });
      case "users.get":
        return json(res, { response: [{ id: Number(form.get("user_ids") ?? 0), first_name: "Иван", last_name: "Петров" }] });
      case "messages.send": {
        const text = form.get("message") ?? "";
        if (text) state.sent.push({ peerId: Number(form.get("peer_id") ?? 0), text });
        return json(res, { response: 5000 + state.sent.length });
      }
      default:
        return json(res, { response: 1 });
    }
  });
  return { state, server };
}

const deepseek = http.createServer((req, res) => {
  if (!req.url?.includes("/chat/completions")) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache" });
  const id = `mock-${Date.now()}`;
  const chunks = ["Привет! ", "Я отвечаю ", "из ВК-проверки."];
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
  return fs.mkdtempSync(path.join(os.tmpdir(), "vk-check-"));
}

function startApp(port, dataDir, extraEnv = {}) {
  const child = spawn(process.execPath, ["node_modules/tsx/dist/cli.mjs", "server/index.ts"], {
    cwd: root,
    env: {
      ...process.env,
      ADMIN_PASSWORD: "test-password",
      SESSION_SECRET: "test-session-secret-0123456789",
      DEEPSEEK_API_KEY: "mock-key",
      DEEPSEEK_BASE_URL: `http://127.0.0.1:${DEEPSEEK_PORT}`,
      VK_API_BASE: `http://127.0.0.1:${VK_PORT}`,
      DATA_DIR: dataDir,
      PORT: String(port),
      NODE_ENV: "test",
      ...extraEnv,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const logs = { text: "" };
  child.stdout.on("data", (chunk) => (logs.text += chunk));
  child.stderr.on("data", (chunk) => (logs.text += chunk));
  return { child, logs };
}

async function login(base) {
  const response = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: "test-password" }),
  });
  if (response.status !== 200) throw new Error(`вход админа: HTTP ${response.status}`);
  return response.headers
    .getSetCookie()
    .map((item) => item.split(";")[0])
    .join("; ");
}

async function readAgent(base, cookie) {
  const response = await fetch(`${base}/api/admin/agents`, { headers: { Cookie: cookie } });
  const payload = await response.json();
  return payload.agents?.[0];
}

function vkEvent(agentId, text, fromId) {
  return {
    type: "message_new",
    event_id: `ev-${fromId}`,
    group_id: GROUP.id,
    secret: "",
    object: {
      message: {
        id: 1,
        date: Math.floor(Date.now() / 1000),
        peer_id: fromId,
        from_id: fromId,
        text,
        attachments: [],
      },
    },
  };
}

async function scenario() {
  const mock = createVkMock();
  await listen(mock.server, VK_PORT);

  const port = 3009;
  const base = `http://127.0.0.1:${port}`;
  const dataDir = tempDataDir();
  let app = startApp(port, dataDir);

  const failures = [];
  const check = (condition, message) => {
    if (!condition) failures.push(message);
  };

  try {
    await waitFor(() => /AI-ассистент API/.test(app.logs.text), 45_000, "сервер поднялся");
    const cookie = await login(base);

    // 1. Сохраняем карточку с ключом сообщества — панель передаёт свой адрес (Origin),
    //    по нему приложение должно зарегистрировать сервер Callback API в сообществе.
    const created = await fetch(`${base}/api/admin/agents`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie, Origin: base },
      body: JSON.stringify({
        name: "Проверка ВК",
        emoji: "💬",
        description: "Временный агент для проверки сообщества",
        instructions: "Ты — тестовый агент. Отвечай коротко.",
        model: "",
        webSearch: false,
        memory: false,
        attachments: false,
        telegramToken: "",
        vkToken: TOKEN,
        vkGroup: GROUP.screen_name,
        vkConfirmation: "",
      }),
    });
    check(created.status === 201, `создание агента: HTTP ${created.status}`);
    const agentId = (await created.json()).agent?.id;
    check(typeof agentId === "string" && agentId.length > 0, "агент создан");

    let agent = null;
    for (let attempt = 0; attempt < 200; attempt += 1) {
      agent = await readAgent(base, cookie);
      if (agent?.vk?.state === "ready") break;
      await new Promise((resolve) => setTimeout(resolve, 200));
      if (attempt === 199) throw new Error(`ВК не подключился: ${JSON.stringify(agent?.vk)}`);
    }

    // 2. Сервер Callback API зарегистрирован в сообществе автоматически.
    const callbackUrl = `${base}/api/vk/${agentId}/vk/callback`;
    const server = [...mock.state.servers.values()][0];
    check(Boolean(server), "сервер Callback API добавлен в сообщество");
    check(server?.url === callbackUrl, `адрес сервера: ${server?.url}`);
    check(/^[0-9a-f]{32}$/.test(server?.secret_key ?? ""), `секрет сервера: ${server?.secret_key}`);
    check(server?.status === "ok", `VK подтвердил адрес: ${server?.status}`);
    check(mock.state.addCalls === 1, `добавлений сервера: ${mock.state.addCalls}`);

    const settings = mock.state.settings[0] ?? {};
    check(String(settings.group_id) === String(GROUP.id), `события для сообщества: ${settings.group_id}`);
    for (const event of ["message_new", "message_event", "message_allow", "message_deny"]) {
      check(String(settings[event]) === "1", `событие ${event} включено`);
    }
    check(String(settings.api_version) === "5.199", `версия Callback API: ${settings.api_version}`);
    check(mock.state.confirmationAnswers.includes(CONFIRMATION), `ответ на confirmation: ${JSON.stringify(mock.state.confirmationAnswers)}`);

    // 3. Панель видит сообщество: название, короткий адрес, адрес приёма и секрет.
    check(agent?.vk?.groupName === GROUP.name, `название сообщества: ${agent?.vk?.groupName}`);
    check(agent?.vk?.screenName === GROUP.screen_name, `короткий адрес: ${agent?.vk?.screenName}`);
    check(agent?.vk?.botUrl === `https://vk.me/${GROUP.screen_name}`, `ссылка на диалог: ${agent?.vk?.botUrl}`);
    check(agent?.vk?.callbackUrl === callbackUrl, `адрес приёма в панели: ${agent?.vk?.callbackUrl}`);
    check(agent?.vk?.secret === server?.secret_key, "секрет в панели совпадает с сообществом");
    check(agent?.vk?.registered === true, "адрес подтверждён по данным панели");
    check(agent?.vk?.error === undefined, `предупреждений нет: ${agent?.vk?.error}`);

    // 4. Событие без секрета и с чужим секретом отклоняется.
    const confirmation = await fetch(callbackUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "confirmation", group_id: GROUP.id, secret: agent.vk.secret }),
    });
    check(confirmation.status === 200, `подтверждение адреса: HTTP ${confirmation.status}`);
    check((await confirmation.text()) === CONFIRMATION, "подтверждение вернуло строку VK");

    const forged = await fetch(callbackUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...vkEvent(agentId, "Подделка", 41), secret: "чужой-секрет" }),
    });
    check(forged.status === 403, `событие с чужим секретом: HTTP ${forged.status}`);

    // 5. Человек пишет сообществу — агент отвечает через messages.send.
    const answer = await fetch(callbackUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...vkEvent(agentId, "Привет, это проверка ВК", 42), secret: agent.vk.secret }),
    });
    check(answer.status === 200, `message_new: HTTP ${answer.status}`);
    check((await answer.text()) === "ok", "message_new вернул ok");

    for (let attempt = 0; attempt < 300; attempt += 1) {
      if (mock.state.sent.some((item) => item.text.includes("из ВК-проверки"))) break;
      await new Promise((resolve) => setTimeout(resolve, 200));
      if (attempt === 299) throw new Error("агент не ответил в сообщество");
    }
    check(
      mock.state.sent.some((item) => item.text.includes("из ВК-проверки")),
      `ответ агента ушёл в сообщество: ${JSON.stringify(mock.state.sent)}`,
    );
    check(mock.state.sent.some((item) => item.peerId === 42), "ответ пришёл тому, кто написал");

    check(fs.existsSync(path.join(dataDir, "vk.json")), "состояние подключения vk.json создано");
    const stored = JSON.parse(fs.readFileSync(path.join(dataDir, "vk.json"), "utf8"));
    check(stored.agents?.[agentId]?.groupId === GROUP.id, `сообщество сохранено: ${JSON.stringify(stored.agents?.[agentId])}`);
    check(fs.existsSync(path.join(dataDir, "messengers.sqlite")), "база моста messengers.sqlite создана");
    check(fs.existsSync(path.join(dataDir, "agents", agentId, "chat.sqlite")), "переписка легла в хранилище агента");

    // 6. Перезапуск: подключение берётся из vk.json, сервер в сообществе не дублируется.
    app.child.kill();
    await new Promise((resolve) => setTimeout(resolve, 800));
    const restarted = startApp(port, dataDir);
    app = restarted;
    await waitFor(() => /AI-ассистент API/.test(app.logs.text), 45_000, "сервер поднялся после перезапуска");
    await waitFor(() => /сообщество «Тестовое сообщество» на связи/.test(app.logs.text), 45_000, "сообщество поднялось после перезапуска");

    const cookie2 = await login(base);
    let after = null;
    for (let attempt = 0; attempt < 200; attempt += 1) {
      after = await readAgent(base, cookie2);
      if (after?.vk?.state === "ready") break;
      await new Promise((resolve) => setTimeout(resolve, 200));
      if (attempt === 199) throw new Error(`ВК не поднялся после перезапуска: ${JSON.stringify(after?.vk)}`);
    }
    check(after?.vk?.state === "ready", `состояние после перезапуска: ${after?.vk?.state}`);
    check(mock.state.addCalls === 1, `сервер не добавлен повторно: добавлений ${mock.state.addCalls}`);
    check(mock.state.servers.size === 1, `серверов в сообществе: ${mock.state.servers.size}`);

    const second = await fetch(callbackUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...vkEvent(agentId, "Привет после перезапуска", 43), secret: after.vk.secret }),
    });
    check(second.status === 200, `message_new после перезапуска: HTTP ${second.status}`);
    for (let attempt = 0; attempt < 300; attempt += 1) {
      if (mock.state.sent.some((item) => item.peerId === 43 && item.text.includes("из ВК-проверки"))) break;
      await new Promise((resolve) => setTimeout(resolve, 200));
      if (attempt === 299) throw new Error("агент не ответил после перезапуска");
    }
    check(
      mock.state.sent.some((item) => item.peerId === 43 && item.text.includes("из ВК-проверки")),
      "агент ответил и после перезапуска",
    );
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
  } finally {
    app.child.kill();
    mock.server.closeAllConnections?.();
    mock.server.close();
    await new Promise((resolve) => setTimeout(resolve, 300));
  }

  console.log("--- ответы в сообщество ---");
  for (const item of mock.state.sent) console.log(JSON.stringify(item));
  if (failures.length > 0) {
    console.log("--- журнал сервера ---");
    console.log(app.logs.text.slice(-7000));
    console.error("ПРОВЕРКА ВК НЕ ПРОШЛА:");
    for (const failure of failures) console.error(` - ${failure}`);
  } else {
    console.log("ПРОВЕРКА ВК ПРОШЛА: сообщество подключилось само, confirmation принят, агент ответил");
  }
  return failures.length === 0;
}

await listen(deepseek, DEEPSEEK_PORT);

let passed = false;
try {
  passed = await scenario();
} finally {
  deepseek.closeAllConnections?.();
  deepseek.close();
}

if (!passed) process.exit(1);
