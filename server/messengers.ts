import { createHmac } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  createMessengers,
  type AttachmentIngest,
  type ClosableMessengerStore,
  type MessengerChatService,
} from "@ykurilov/agent-chat-messengers";
import { createSqliteMessengerStore } from "@ykurilov/agent-chat-messengers/sqlite";
import { telegramBot, type TelegramMessengerBot } from "@ykurilov/agent-chat-messengers/telegram";
import { env } from "./env.js";
import { userFromRequest } from "./auth.js";
import { listAgents, type Agent } from "./agents.js";
import { getAttachments, getService } from "./chat.js";
import { telegramMode, type TelegramMode } from "./telegram-settings.js";

/**
 * Мост между Telegram и агентом: у каждого агента свой бот со своим токеном.
 * Человек пишет боту — отвечает тот же агент, что и в вебе, со своей перепиской,
 * памятью и файлами (чат-хранилище агента).
 *
 * Режим приёма (`telegramMode()`):
 * - `app` — приложение само опрашивает Telegram;
 * - `bridge` — Telegram опрашивает cron-мост на хостинге (LITE.HOST) и присылает
 *   обновления секретным адресом; вебхук в Telegram не регистрируется;
 * - `webhook` — Telegram присылает обновления сам (нужен публичный HTTPS).
 */

export type TelegramState = "off" | "starting" | "ready" | "error";

export interface TelegramStatus {
  state: TelegramState;
  receive: TelegramMode;
  /** Имя бота без @ — из ответа Telegram на getMe(). */
  username?: string;
  /** Ссылка вида https://t.me/<username>. */
  botUrl?: string;
  error?: string;
}

interface BotInstance {
  messengers: ReturnType<typeof createMessengers>;
  bot: TelegramMessengerBot;
}

const bots = new Map<string, BotInstance>();
const statuses = new Map<string, TelegramStatus>();

let storePromise: Promise<ClosableMessengerStore> | null = null;
let stopping = false;

/** Секрет вебхука стабилен между перезапусками: иначе Telegram отвергнет обновления. */
function webhookSecret(agentId: string): string {
  return createHmac("sha256", env.sessionSecret).update(`telegram:${agentId}`).digest("hex").slice(0, 32);
}

/** Мост опрашивает Telegram сам: снимаем чужой вебхук, иначе getUpdates даст конфликт. */
async function clearTelegramWebhook(token: string): Promise<void> {
  const base = env.telegramApiBase || "https://api.telegram.org";
  try {
    await fetch(`${base}/bot${token}/deleteWebhook`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ drop_pending_updates: false }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (error) {
    console.warn("[telegram] не удалось снять вебхук", error instanceof Error ? error.message : error);
  }
}

function getStore(): Promise<ClosableMessengerStore> {
  if (!storePromise) {
    storePromise = (async () => {
      fs.mkdirSync(env.dataDir, { recursive: true });
      return createSqliteMessengerStore({ filePath: path.join(env.dataDir, "messengers.sqlite") });
    })().catch((error) => {
      storePromise = null;
      throw error;
    });
  }
  return storePromise;
}

async function readBotUsername(token: string): Promise<{ ok: true; username: string } | { ok: false; error: string }> {
  const base = env.telegramApiBase || "https://api.telegram.org";
  try {
    const response = await fetch(`${base}/bot${token}/getMe`, { signal: AbortSignal.timeout(10_000) });
    const body = (await response.json().catch(() => null)) as
      | { ok?: boolean; description?: string; result?: { username?: string } }
      | null;
    if (body?.ok && body.result?.username) return { ok: true, username: body.result.username };
    return {
      ok: false,
      error: body?.description ? `Telegram не принял токен: ${body.description}` : `Telegram ответил HTTP ${response.status}`,
    };
  } catch (error) {
    return { ok: false, error: `Telegram недоступен: ${error instanceof Error ? error.message : String(error)}` };
  }
}

export function statusOf(agentId: string): TelegramStatus {
  return statuses.get(agentId) ?? { state: "off", receive: telegramMode() };
}

/** Остановить бота агента (токен убрали, агента удалили или меняют). */
export async function stopAgent(agentId: string): Promise<void> {
  const instance = bots.get(agentId);
  if (!instance) return;
  bots.delete(agentId);
  try {
    await instance.messengers.stop();
  } catch (error) {
    console.error(`[telegram ${agentId}] сбой остановки бота`, error);
  }
}

/**
 * Привести бота агента в соответствие с его карточкой: без токена — выключить,
 * с токеном — проверить токен у Telegram и поднять бота.
 */
export async function syncAgent(agent: Agent): Promise<void> {
  await stopAgent(agent.id);

  const token = agent.telegramToken.trim();
  const mode = telegramMode();
  if (!token) {
    statuses.set(agent.id, { state: "off", receive: mode });
    return;
  }
  if (stopping) return;

  statuses.set(agent.id, { state: "starting", receive: mode });
  const info = await readBotUsername(token);
  if (!info.ok) {
    statuses.set(agent.id, { state: "error", receive: mode, error: info.error });
    console.error(`[telegram ${agent.id}] ${info.error}`);
    return;
  }

  let started: ReturnType<typeof createMessengers> | undefined;
  try {
    const service = await getService(agent.id);
    if (!service) throw new Error("агент не найден");

    const basePath = `/api/telegram/${agent.id}`;
    const secret = webhookSecret(agent.id);
    const bot = telegramBot({
      token,
      username: info.username,
      receive: mode === "app" ? { polling: true } : { webhook: { secret } },
      ...(env.telegramApiBase ? { api: { baseUrl: env.telegramApiBase } } : {}),
    });

    const attachments = agent.attachments ? getAttachments(agent.id) : undefined;
    const ingest: AttachmentIngest | undefined = attachments
      ? ({ ownerId, chatId, bytes, name }) => attachments.ingestFile({ userId: ownerId, chatId, bytes, name })
      : undefined;

    const messengers = createMessengers({
      store: await getStore(),
      bots: [bot],
      basePath,
      service: service as unknown as MessengerChatService,
      resolveUser: async (request) => userFromRequest(request),
      // Каждый человек в Telegram — свой собеседник агента: отдельная переписка и память.
      resolveAccount: async (account) => ({ userId: `tg:${account.externalUserId}` }),
      ...(ingest ? { attachments: ingest } : {}),
      logError: (error) => console.error(`[telegram ${agent.id}]`, error),
    });
    started = messengers;

    await messengers.start();

    if (mode === "bridge") {
      // Опрос делает мост на хостинге; вебхук в Telegram не нужен и мешает.
      await clearTelegramWebhook(token);
    }
    if (mode === "webhook") {
      if (!env.publicUrl) throw new Error("PUBLIC_URL не задан: некуда регистрировать вебхук");
      await bot.registerWebhook(`${env.publicUrl}${basePath}/telegram/webhook`);
    }

    bots.set(agent.id, { messengers, bot });
    statuses.set(agent.id, {
      state: "ready",
      receive: mode,
      username: info.username,
      botUrl: `https://t.me/${info.username}`,
    });
    console.log(`[telegram ${agent.id}] бот @${info.username} на связи (${mode})`);
  } catch (error) {
    await started?.stop().catch((stopError) => console.error(`[telegram ${agent.id}] сбой отката`, stopError));
    const message = error instanceof Error ? error.message : String(error);
    statuses.set(agent.id, { state: "error", receive: mode, username: info.username, error: message });
    console.error(`[telegram ${agent.id}] не удалось запустить бота`, error);
  }
}

/**
 * Боты для cron-моста на хостинге: токены и секреты нужны только ему.
 * Отдаётся по ключу моста, никогда — панели.
 */
export function listBotsForPoller(): Array<{ agentId: string; token: string; secret: string; webhookPath: string }> {
  return listAgents()
    .filter((agent) => agent.telegramToken.trim().length > 0)
    .map((agent) => ({
      agentId: agent.id,
      token: agent.telegramToken.trim(),
      secret: webhookSecret(agent.id),
      webhookPath: `/api/telegram/${agent.id}/telegram/webhook`,
    }));
}

/** Пересоздать ботов после смены режима приёма. */
export async function restartAll(): Promise<void> {
  stopping = false;
  for (const agentId of [...bots.keys()]) {
    await stopAgent(agentId);
  }
  await Promise.all(listAgents().map((agent) => syncAgent(agent)));
}

/** Поднять ботов всех агентов при старте сервера. */
export async function startAll(): Promise<void> {
  stopping = false;
  await Promise.all(
    listAgents()
      .filter((agent) => agent.telegramToken.trim().length > 0)
      .map((agent) => syncAgent(agent)),
  );
}

/** Остановить всех ботов и закрыть общую базу моста. */
export async function stopAll(): Promise<void> {
  stopping = true;
  for (const agentId of [...bots.keys()]) {
    await stopAgent(agentId);
  }
  if (storePromise) {
    const store = await storePromise.catch(() => null);
    storePromise = null;
    await store?.close().catch((error) => console.error("[telegram] не удалось закрыть хранилище моста", error));
  }
}

/** Вебхук Telegram: адрес внутри basePath бота — /api/telegram/<agentId>/telegram/webhook. */
export async function handleWebhook(agentId: string, request: Request): Promise<Response> {
  const instance = bots.get(agentId);
  if (!instance) return new Response("not found", { status: 404 });
  return instance.messengers.handler.fetch(request);
}
