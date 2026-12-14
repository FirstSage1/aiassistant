#!/usr/bin/env node
/**
 * Cron-мост Telegram для LITE.HOST.
 *
 * Слушатель работает сменами «встык»: смена живёт до нескольких секунд после начала
 * следующей минуты, следующий запуск по cron ждёт замок и сразу подхватывает смену.
 * Замок — unix-сокет рядом со скриптом, поэтому лишних процессов (flock, sh) нет:
 * один процесс Node, пара служебных потоков. Смещение сохраняется после каждой
 * доставки — при передаче смены сообщения не теряются и не обрабатываются дважды.
 *
 * Конфиг рядом со скриптом — poller.config.json:
 *   { "baseUrl": "https://agent.aiassistan.ru", "key": "<ключ моста>" }
 * Необязательные поля: heartbeatMs (пинг приложения, по умолчанию выключен —
 * контейнер Amvera не засыпает), shiftOverlapMs, lockWaitMs, maxLongPollMs, verbose.
 *
 * Запуск из cron (раз в минуту; замок и ожидание — внутри скрипта):
 *   * * * * * exec env UV_THREADPOOL_SIZE=2 /opt/alt/alt-nodejs22/root/bin/node \
 *     ~/apps/telegram-poller/poller.mjs >> ~/apps/telegram-poller/poller.log 2>&1
 */
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import dns from "node:dns/promises";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const SHIFT_OVERLAP_MS = 3000;
const LOCK_WAIT_MS = 55_000;
const MAX_LONG_POLL_MS = 25_000;
const DNS_TTL_MS = 300_000;
const SHIFT_TAIL_MS = 500;
const ALLOWED_UPDATES = ["message", "edited_message", "callback_query"];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

function log(message) {
  const stamp = new Date().toISOString().replace("T", " ").slice(0, 19);
  console.log(`[${stamp}] ${message}`);
}

function numberOr(value, fallback) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : fallback;
}

function readConfig() {
  const file = process.env.POLLER_CONFIG || path.join(here, "poller.config.json");
  let raw;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch {
    throw new Error(`нет файла настроек ${file}`);
  }
  const parsed = JSON.parse(raw.replace(/^\uFEFF/, ""));
  if (!parsed.baseUrl || !parsed.key) throw new Error("в poller.config.json нужны baseUrl и key");
  return {
    baseUrl: String(parsed.baseUrl).replace(/\/+$/, ""),
    key: String(parsed.key),
    apiBase: String(parsed.apiBase || "https://api.telegram.org").replace(/\/+$/, ""),
    stateDir: parsed.stateDir ? path.resolve(here, parsed.stateDir) : here,
    heartbeatMs: numberOr(parsed.heartbeatMs, 0),
    heartbeatPath: String(parsed.heartbeatPath || "/api/health"),
    shiftOverlapMs: numberOr(parsed.shiftOverlapMs, SHIFT_OVERLAP_MS),
    lockWaitMs: numberOr(parsed.lockWaitMs, LOCK_WAIT_MS),
    maxLongPollMs: numberOr(parsed.maxLongPollMs, MAX_LONG_POLL_MS),
    verbose: parsed.verbose === true,
  };
}

/** Имена адресов узла с запоминанием удачного: IPv6 первым (на LITE.HOST IPv4 до Telegram таймаутит). */
const dnsCache = new Map();

async function addressesOf(hostname) {
  const cached = dnsCache.get(hostname);
  if (cached && Date.now() - cached.at < DNS_TTL_MS) return cached;
  let list;
  try {
    const found = await dns.lookup(hostname, { all: true, verbatim: true });
    const v6 = found.filter((item) => item.family === 6).map((item) => item.address);
    const v4 = found.filter((item) => item.family === 4).map((item) => item.address);
    list = [...v6, ...v4];
  } catch {
    list = [hostname];
  }
  const entry = {
    list: [...new Set(list)],
    at: Date.now(),
    lastGood: cached?.lastGood && list.includes(cached.lastGood) ? cached.lastGood : null,
  };
  dnsCache.set(hostname, entry);
  return entry;
}

function once(url, options) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const address = options.address;
    const isV6 = address.includes(":");
    const transport = target.protocol === "https:" ? https : http;
    const request = transport.request(
      {
        protocol: target.protocol,
        hostname: address,
        port: target.port || (target.protocol === "https:" ? 443 : 80),
        path: `${target.pathname}${target.search}`,
        method: options.method ?? "GET",
        agent: false,
        headers: {
          host: target.host,
          accept: "application/json",
          ...(options.body ? { "content-type": "application/json" } : {}),
          ...(options.headers ?? {}),
        },
        family: isV6 ? 6 : 4,
        servername: target.protocol === "https:" ? target.hostname : undefined,
        rejectUnauthorized: true,
        timeout: options.timeoutMs ?? 20_000,
      },
      (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let json = null;
          try {
            json = text ? JSON.parse(text) : null;
          } catch {
            // не JSON — вернём как есть
          }
          resolve({ status: response.statusCode ?? 0, text, json });
        });
      },
    );
    request.on("timeout", () => request.destroy(new Error("timeout")));
    request.on("error", reject);
    if (options.body) request.write(options.body);
    request.end();
  });
}

/** Запрос с перебором адресов; удачный адрес запоминается и пробуется первым. */
async function requestJson(url, options = {}) {
  const target = new URL(url);
  let entry = null;
  let addresses;
  if (target.protocol === "https:" || target.protocol === "http:") {
    entry = await addressesOf(target.hostname);
    addresses = entry.lastGood
      ? [entry.lastGood, ...entry.list.filter((address) => address !== entry.lastGood)]
      : entry.list;
  } else {
    addresses = [target.hostname];
  }
  let lastError;
  for (const address of addresses) {
    try {
      const response = await once(url, { ...options, address });
      if (entry) entry.lastGood = address;
      return response;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError ?? new Error("нет адресов для запроса");
}

async function telegram(config, token, method, payload = {}, timeoutMs = 20_000) {
  const response = await requestJson(`${config.apiBase}/bot${token}/${method}`, {
    method: "POST",
    body: JSON.stringify(payload),
    timeoutMs,
  });
  if (response.status === 409) {
    const error = new Error("conflict");
    error.conflict = true;
    throw error;
  }
  return response.json;
}

function readOffsets(config) {
  try {
    return JSON.parse(fs.readFileSync(path.join(config.stateDir, "offsets.json"), "utf8"));
  } catch {
    return {};
  }
}

function writeOffsets(config, offsets) {
  const file = path.join(config.stateDir, "offsets.json");
  const temp = `${file}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(offsets, null, 2), "utf8");
  fs.renameSync(temp, file);
}

function offsetOf(offsets, agentId) {
  return Number(offsets[agentId]?.offset ?? 0) || 0;
}

/**
 * Замок одним процессом: unix-сокет (или именованный канал на Windows для проверок).
 * ОС освобождает его при падении слушателя; устаревший файл сокета уводим в сторону.
 */
function lockPathOf(config) {
  if (process.platform === "win32") {
    const hash = createHash("sha256").update(path.resolve(config.stateDir)).digest("hex").slice(0, 16);
    return `\\\\.\\pipe\\agent-poller-${hash}`;
  }
  return path.join(config.stateDir, "poller.sock");
}

function listenOnSocket(server, socketPath) {
  return new Promise((resolve, reject) => {
    const onError = (error) => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = () => {
      server.off("error", onError);
      resolve();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(socketPath);
  });
}

function socketIsAlive(socketPath) {
  return new Promise((resolve) => {
    let settled = false;
    let socket;
    const done = (value) => {
      if (settled) return;
      settled = true;
      socket?.destroy();
      resolve(value);
    };
    socket = net.connect(socketPath);
    socket.setTimeout(500, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

async function acquireLock(socketPath, waitMs) {
  const deadline = Date.now() + waitMs;
  for (;;) {
    const server = net.createServer((socket) => socket.destroy());
    try {
      await listenOnSocket(server, socketPath);
      server.on("error", (error) => log(`замок: ${error.message}`));
      return server;
    } catch (error) {
      if (error?.code !== "EADDRINUSE") throw error;
      const alive = await socketIsAlive(socketPath);
      if (!alive) {
        if (process.platform === "win32") {
          await sleep(100);
          continue;
        }
        // Хозяин замка погиб без уборки: уводим старый сокет в сторону и пробуем снова.
        const stale = `${socketPath}.stale.${process.pid}.${Date.now()}`;
        try {
          fs.renameSync(socketPath, stale);
          fs.rmSync(stale, { force: true });
        } catch {
          // сокет уже убрал другой ожидающий запуск
        }
        continue;
      }
      if (Date.now() >= deadline) return null;
      await sleep(Math.min(200, Math.max(20, deadline - Date.now())));
    }
  }
}

function releaseLock(server, socketPath) {
  if (process.platform !== "win32") {
    // Сначала убираем имя: с этого момента следующий запуск может занять смену.
    try {
      fs.rmSync(socketPath, { force: true });
    } catch {
      // нечего убирать
    }
  }
  try {
    server?.close();
  } catch {
    // уже закрыт
  }
}

async function loadBots(config) {
  const response = await requestJson(`${config.baseUrl}/api/telegram/bots`, {
    method: "GET",
    headers: { "x-poller-key": config.key },
    timeoutMs: 20_000,
  });
  if (response.status === 401) throw new Error("приложение не приняло ключ моста (401)");
  if (response.status === 404) return { bots: [], disabled: true };
  if (response.status !== 200 || !response.json?.bots) {
    throw new Error(`список ботов: HTTP ${response.status}`);
  }
  return { bots: response.json.bots, disabled: false };
}

async function deliver(config, bot, update) {
  const response = await requestJson(`${config.baseUrl}${bot.webhookPath}`, {
    method: "POST",
    headers: { "x-telegram-bot-api-secret-token": bot.secret },
    body: JSON.stringify(update),
    timeoutMs: 25_000,
  });
  if (response.status !== 200) {
    throw new Error(`приложение ответило ${response.status} на обновление ${update.update_id}`);
  }
}

/** Один бот может стоять у нескольких агентов: токен опрашиваем один раз, доставляем каждому. */
function groupBots(bots) {
  const groups = new Map();
  for (const bot of bots) {
    const token = String(bot.token);
    let group = groups.get(token);
    if (!group) {
      group = { token, bots: [] };
      groups.set(token, group);
    }
    group.bots.push(bot);
  }
  return [...groups.values()];
}

/** Слушатель держит соединения и ошибки, чтобы не сыпать одинаковыми строками в журнал. */
function createLogger() {
  const last = new Map();
  return {
    error(key, message) {
      if (last.get(key) === message) return;
      last.set(key, message);
      log(message);
    },
    ok(key) {
      last.delete(key);
    },
  };
}

async function pollGroup(config, group, offsets, shiftEnd, logger) {
  const key = `group:${group.bots[0].agentId}`;
  while (Date.now() < shiftEnd) {
    const remaining = shiftEnd - Date.now();
    if (remaining <= SHIFT_TAIL_MS) {
      await sleep(remaining);
      break;
    }
    const maxSec = Math.max(1, Math.floor(config.maxLongPollMs / 1000));
    // Ждём обновления не дольше остатка смены; хвост оставляем на доставку и выход.
    const timeoutSec = Math.min(maxSec, Math.max(0, Math.floor((remaining - 700) / 1000)));
    const requestTimeout = Math.max(500, Math.min(remaining, timeoutSec * 1000 + 2000));
    const offset = Math.min(...group.bots.map((bot) => offsetOf(offsets, bot.agentId)));
    const started = Date.now();
    let response;
    try {
      response = await telegram(
        config,
        group.token,
        "getUpdates",
        { offset, timeout: timeoutSec, allowed_updates: ALLOWED_UPDATES },
        requestTimeout,
      );
    } catch (error) {
      if (error?.conflict) {
        logger.ok(key);
        log(`${group.bots[0].agentId}: в Telegram включён вебхук — снимаем его`);
        try {
          await telegram(config, group.token, "deleteWebhook", { drop_pending_updates: false });
          const info = await telegram(config, group.token, "getWebhookInfo", {});
          log(`${group.bots[0].agentId}: после снятия вебхук = ${JSON.stringify(info?.result?.url ?? null)}`);
        } catch (inner) {
          log(`${group.bots[0].agentId}: deleteWebhook не прошёл: ${inner.message}`);
        }
        continue;
      }
      logger.error(key, `сбой: ${error.message}`);
      await sleep(Math.min(2000, Math.max(0, shiftEnd - Date.now())));
      continue;
    }
    logger.ok(key);
    if (!response?.ok) {
      logger.error(key, `${group.bots[0].agentId}: getUpdates ответил ${JSON.stringify(response?.description ?? response)}`);
      await sleep(Math.min(2000, Math.max(0, shiftEnd - Date.now())));
      continue;
    }
    const updates = response.result ?? [];
    for (const update of updates) {
      for (const bot of group.bots) {
        if (update.update_id < offsetOf(offsets, bot.agentId)) continue;
        try {
          await deliver(config, bot, update);
          offsets[bot.agentId] = { offset: update.update_id + 1 };
          writeOffsets(config, offsets);
          log(`${bot.agentId}: обновление ${update.update_id} передано`);
          logger.ok(`bot:${bot.agentId}`);
        } catch (error) {
          logger.error(`bot:${bot.agentId}`, `${bot.agentId}: ${error.message}`);
        }
      }
    }
    // Сервер без длинного опроса (заглушка, прокси) отвечает сразу — не крутим цикл вхолостую.
    if (updates.length === 0 && Date.now() - started < 1000) {
      await sleep(Math.min(500, Math.max(0, shiftEnd - Date.now())));
    }
  }
}

function startHeartbeat(config) {
  if (!config.heartbeatMs || config.heartbeatMs < 1000) return null;
  let busy = false;
  const ping = () => {
    if (busy) return;
    busy = true;
    requestJson(`${config.baseUrl}${config.heartbeatPath}`, { method: "GET", timeoutMs: 10_000 })
      .catch(() => {
        // приложение перезапускается — следующий пинг поднимет его
      })
      .finally(() => {
        busy = false;
      });
  };
  ping();
  const timer = setInterval(ping, config.heartbeatMs);
  timer.unref();
  return timer;
}

async function runShift(config, offsets, shiftEnd, logger) {
  let state;
  let lastLoadError = null;
  for (;;) {
    try {
      state = await loadBots(config);
      break;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.error("main", `сбой: ${message}`);
      lastLoadError = message;
      if (Date.now() + 1000 >= shiftEnd) {
        if (lastLoadError) log(`список ботов не получен до конца смены: ${lastLoadError}`);
        return;
      }
      await sleep(Math.min(3000, Math.max(0, shiftEnd - Date.now())));
    }
  }
  logger.ok("main");
  if (state.disabled) {
    if (config.verbose) log("мост выключен в приложении: приём идёт в приложении");
    return;
  }
  if (state.bots.length === 0) {
    if (config.verbose) log("ботов с токеном нет");
    return;
  }
  const groups = groupBots(state.bots);
  for (const group of groups) {
    if (group.bots.length > 1) {
      log(`один токен у агентов ${group.bots.map((bot) => bot.agentId).join(", ")} — обновления получают все`);
    }
  }
  if (config.verbose) log(`смена: ботов ${state.bots.length}, токенов ${groups.length}`);
  await Promise.all(groups.map((group) => pollGroup(config, group, offsets, shiftEnd, logger)));
}

async function main() {
  const config = readConfig();
  const socketPath = lockPathOf(config);
  const lock = await acquireLock(socketPath, config.lockWaitMs);
  if (!lock) {
    log(`замок занят дольше ${Math.round(config.lockWaitMs / 1000)} с — выхожу`);
    return;
  }
  let heartbeat = null;
  try {
    const startedAt = Date.now();
    const shiftEnd = Math.floor(startedAt / 60_000) * 60_000 + 60_000 + config.shiftOverlapMs;
    if (config.verbose) {
      log(`смена: ${new Date(startedAt).toISOString()} — ${new Date(shiftEnd).toISOString()}`);
    }
    const offsets = readOffsets(config);
    heartbeat = startHeartbeat(config);
    await runShift(config, offsets, shiftEnd, createLogger());
  } finally {
    if (heartbeat) clearInterval(heartbeat);
    releaseLock(lock, socketPath);
  }
}

main().catch((error) => {
  log(`остановка: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
});
