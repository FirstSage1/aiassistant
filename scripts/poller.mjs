#!/usr/bin/env node
/**
 * Cron-мост Telegram для LITE.HOST.
 *
 * Схема (см. инструкцию): входящие вебхуки от Telegram на shared-хостинг не доходят,
 * поэтому мост сам забирает обновления через getUpdates и передаёт их приложению
 * секретным адресом. Приложение отвечает агентом и пишет ответ в Telegram.
 *
 * Конфиг рядом со скриптом — poller.config.json:
 *   { "baseUrl": "https://agent.aiassistan.ru", "key": "<ключ моста>" }
 * Ключ включается в панели: POST /api/admin/telegram/bridge (или раздел Telegram).
 *
 * Запуск из cron (раз в минуту, не чаще одной копии):
 *   * * * * * /usr/bin/flock -n ~/apps/telegram-poller/poller.lock \
 *     /opt/alt/alt-nodejs22/root/bin/node ~/apps/telegram-poller/poller.mjs \
 *     >> ~/apps/telegram-poller/poller.log 2>&1
 */
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import https from "node:https";
import dns from "node:dns/promises";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const WORK_DEADLINE_MS = 50_000;
const startedAt = Date.now();
let ticked = false;

function log(message) {
  const stamp = new Date().toISOString().replace("T", " ").slice(0, 19);
  console.log(`[${stamp}] ${message}`);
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
  };
}

/** Адреса узла: сначала IPv6 (на LITE.HOST IPv4 до api.telegram.org таймаутит), потом IPv4. */
async function addressesOf(hostname) {
  try {
    const list = await dns.lookup(hostname, { all: true, verbatim: true });
    const v6 = list.filter((item) => item.family === 6).map((item) => item.address);
    const v4 = list.filter((item) => item.family === 4).map((item) => item.address);
    return [...v6, ...v4];
  } catch {
    return [hostname];
  }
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

/** Запрос с перебором адресов: IPv6 первым, IPv4 запасным. */
async function requestJson(url, options = {}) {
  const target = new URL(url);
  const addresses = target.protocol === "https:" ? await addressesOf(target.hostname) : [target.hostname];
  let lastError;
  for (const address of addresses) {
    try {
      return await once(url, { ...options, address });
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

async function tick(config, offsets) {
  const { bots, disabled } = await loadBots(config);
  if (disabled) {
    log("мост выключен в приложении: приём идёт в приложении");
    return;
  }
  if (!ticked) {
    log(`тик: ботов с токеном ${bots.length}`);
    ticked = true;
  }
  if (bots.length === 0) return;

  for (const bot of bots) {
    if (Date.now() - startedAt > WORK_DEADLINE_MS) return;
    try {
      const offset = Number(offsets[bot.agentId]?.offset ?? 0);
      const response = await telegram(config, bot.token, "getUpdates", {
        offset,
        timeout: 4,
        allowed_updates: ["message", "edited_message", "callback_query"],
      });
      if (!response?.ok) {
        log(`${bot.agentId}: getUpdates ответил ${JSON.stringify(response?.description ?? response)}`);
        continue;
      }
      for (const update of response.result ?? []) {
        if (Date.now() - startedAt > WORK_DEADLINE_MS) return;
        await deliver(config, bot, update);
        offsets[bot.agentId] = { offset: update.update_id + 1 };
        writeOffsets(config, offsets);
        log(`${bot.agentId}: обновление ${update.update_id} передано`);
      }
    } catch (error) {
      if (error?.conflict) {
        log(`${bot.agentId}: в Telegram включён вебхук — снимаем его`);
        try {
          await telegram(config, bot.token, "deleteWebhook", { drop_pending_updates: false });
          const info = await telegram(config, bot.token, "getWebhookInfo", {});
          log(`${bot.agentId}: после снятия вебхук = ${JSON.stringify(info?.result?.url ?? null)}`);
        } catch (inner) {
          log(`${bot.agentId}: deleteWebhook не прошёл: ${inner.message}`);
        }
        continue;
      }
      log(`${bot.agentId}: ${error.message}`);
    }
  }
}

async function main() {
  const config = readConfig();
  const offsets = readOffsets(config);
  let lastError = null;
  while (Date.now() - startedAt < WORK_DEADLINE_MS) {
    try {
      await tick(config, offsets);
      lastError = null;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message !== lastError) log(`сбой: ${message}`);
      lastError = message;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

main().catch((error) => {
  log(`остановка: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
});
