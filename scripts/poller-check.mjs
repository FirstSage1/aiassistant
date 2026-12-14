/**
 * Проверка cron-моста Telegram без настоящего бота:
 *  - два запуска подряд не работают одновременно (второй ждёт замок);
 *  - смена заканчивается по часам, второй запуск подхватывает её и забирает
 *    следующее сообщение; смещения сохраняются после каждой доставки.
 *
 * Запуск: node scripts/poller-check.mjs (около минуты).
 */
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const root = path.resolve(import.meta.dirname, "..");
const POLLER = path.join(root, "scripts/poller.mjs");
const TOKEN = "101010:TEST-poller-token";
const BRIDGE_PATH = "/api/telegram/check/telegram/webhook";
const SECRET = "check-secret";
const BOT = { agentId: "check", token: TOKEN, webhookPath: BRIDGE_PATH, secret: SECRET };

function listen(server) {
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
}

function json(res, status, payload) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(payload));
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

function waitFor(check, timeoutMs, label) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (check()) return resolve();
      if (Date.now() - started > timeoutMs) return reject(new Error(`Не дождались: ${label}`));
      setTimeout(tick, 100);
    };
    tick();
  });
}

const deliveries = [];
const updatesQueue = [];
const telegramServer = http.createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  const method = (req.url ?? "").split("/").pop() ?? "";
  let payload = {};
  try {
    payload = JSON.parse(body);
  } catch {
    // пустое тело
  }
  if (method === "getUpdates") {
    const offset = Number(payload.offset ?? 0);
    const batch = updatesQueue.filter((item) => offset === 0 || item.update_id >= offset);
    if (batch.length > 0) {
      for (const item of batch) updatesQueue.splice(updatesQueue.indexOf(item), 1);
      return json(res, 200, { ok: true, result: batch });
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
    return json(res, 200, { ok: true, result: [] });
  }
  if (method === "getWebhookInfo") return json(res, 200, { ok: true, result: { url: "" } });
  return json(res, 200, { ok: true, result: true });
});

const appServer = http.createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  if (req.method === "GET" && req.url === "/api/telegram/bots") {
    if (req.headers["x-poller-key"] !== "check-key") return json(res, 401, { error: "unauthorized" });
    return json(res, 200, { bots: [BOT] });
  }
  if (req.method === "POST" && req.url === BRIDGE_PATH) {
    if (req.headers["x-telegram-bot-api-secret-token"] !== SECRET) return json(res, 403, { error: "forbidden" });
    deliveries.push(JSON.parse(body));
    return json(res, 200, { ok: true });
  }
  if (req.method === "GET" && req.url === "/api/health") return json(res, 200, { ok: true });
  return json(res, 404, { error: "not found" });
});

const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "poller-check-"));
const configPath = path.join(stateDir, "poller.config.json");
const telegramPort = await listen(telegramServer);
const appPort = await listen(appServer);

fs.writeFileSync(
  configPath,
  JSON.stringify({
    baseUrl: `http://127.0.0.1:${appPort}`,
    key: "check-key",
    apiBase: `http://127.0.0.1:${telegramPort}`,
    stateDir,
    verbose: true,
    shiftOverlapMs: 1500,
    lockWaitMs: 70_000,
    maxLongPollMs: 3000,
  }),
);

function startPoller(name) {
  const child = spawn(process.execPath, [POLLER], {
    env: { ...process.env, POLLER_CONFIG: configPath },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  child.stdout.on("data", (chunk) => (logs += chunk));
  child.stderr.on("data", (chunk) => (logs += chunk));
  child.on("exit", (code) => console.log(`[${name}] выход (${code})`));
  console.log(`[${name}] запущен pid=${child.pid}`);
  return { child, logs: () => logs };
}

const failures = [];
const check = (condition, message) => {
  if (!condition) failures.push(message);
};

// Не начинаем проверку в последние секунды минуты: первой смене нужно время,
// чтобы второй запуск действительно подождал замок.
const startSeconds = new Date().getSeconds();
if (startSeconds > 45) await new Promise((resolve) => setTimeout(resolve, (62 - startSeconds) * 1000));

const first = startPoller("первый");
let second = null;
try {
  updatesQueue.push(update(1, "Первое"));
  await waitFor(() => deliveries.length === 1, 30_000, "первое сообщение через мост");
  const offsetsAfterFirst = JSON.parse(fs.readFileSync(path.join(stateDir, "offsets.json"), "utf8"));
  check(offsetsAfterFirst.check?.offset === 2, `смещение после первого: ${JSON.stringify(offsetsAfterFirst)}`);

  second = startPoller("второй");
  await new Promise((resolve) => setTimeout(resolve, 1200));
  check(second.child.exitCode === null, "второй запуск ждёт замок, а не выходит сразу");
  check(deliveries.length === 1, "второй запуск не дублирует доставку, пока работает первый");

  await new Promise((resolve) => {
    if (first.child.exitCode !== null) return resolve();
    const timer = setInterval(() => {
      if (first.child.exitCode !== null) {
        clearInterval(timer);
        resolve();
      }
    }, 100);
  });
  check(first.child.exitCode === 0, `первый вышел без ошибки: ${first.child.exitCode}`);

  updatesQueue.push(update(2, "Второе"));
  await waitFor(() => deliveries.length === 2, 30_000, "второе сообщение принял второй запуск");
  const offsetsAfterSecond = JSON.parse(fs.readFileSync(path.join(stateDir, "offsets.json"), "utf8"));
  check(offsetsAfterSecond.check?.offset === 3, `смещение после второго: ${JSON.stringify(offsetsAfterSecond)}`);
  check(deliveries[0]?.update_id === 1 && deliveries[1]?.update_id === 2, "оба сообщения доставлены по одному разу");
} catch (error) {
  failures.push(error instanceof Error ? error.message : String(error));
} finally {
  second?.child.kill();
  first.child.kill();
  telegramServer.closeAllConnections?.();
  telegramServer.close();
  appServer.closeAllConnections?.();
  appServer.close();
}

console.log("--- журнал первого ---");
console.log(first.logs().slice(-3000));
if (second) {
  console.log("--- журнал второго ---");
  console.log(second.logs().slice(-3000));
}

if (failures.length > 0) {
  console.error("ПРОВЕРКА МОСТА НЕ ПРОШЛА:");
  for (const failure of failures) console.error(` - ${failure}`);
  process.exit(1);
}
console.log("ПРОВЕРКА МОСТА ПРОШЛА: замок, смена по часам и передача смещений работают");
