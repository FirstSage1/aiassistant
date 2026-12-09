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

/**
 * Мост между Telegram и агентом: у каждого агента свой бот со своим токеном.
 * Человек пишет боту — отвечает тот же агент, что и в вебе, со своей перепиской,
 * памятью и файлами (чат-хранилище агента).
 */

export type TelegramState = "off" | "starting" | "ready" | "error";

export interface TelegramStatus {
  state: TelegramState;
  receive: "polling" | "webhook";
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

function receiveMode(): "polling" | "webhook" {
  return env.telegramReceive;
}

/** Секрет вебхука стабилен между перезапусками: иначе Telegram отвергнет обновления. */
function webhookSecret(agentId: string): string {
  return createHmac("sha256", env.sessionSecret).update(`telegram:${agentId}`).digest("hex").slice(0, 32);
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
  return statuses.get(agentId) ?? { state: "off", receive: receiveMode() };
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
  const receive = receiveMode();
  if (!token) {
    statuses.set(agent.id, { state: "off", receive });
    return;
  }
  if (stopping) return;

  statuses.set(agent.id, { state: "starting", receive });
  const info = await readBotUsername(token);
  if (!info.ok) {
    statuses.set(agent.id, { state: "error", receive, error: info.error });
    console.error(`[telegram ${agent.id}] ${info.error}`);
    return;
  }

  let started: ReturnType<typeof createMessengers> | undefined;
  try {
    const service = await getService(agent.id);
    if (!service) throw new Error("агент не найден");

    const basePath = `/api/telegram/${agent.id}`;
    const bot = telegramBot({
      token,
      username: info.username,
      receive: receive === "webhook" ? { webhook: { secret: webhookSecret(agent.id) } } : { polling: true },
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

    if (receive === "webhook") {
      if (!env.publicUrl) throw new Error("PUBLIC_URL не задан: некуда регистрировать вебхук");
      await bot.registerWebhook(`${env.publicUrl}${basePath}/telegram/webhook`);
    }

    bots.set(agent.id, { messengers, bot });
    statuses.set(agent.id, {
      state: "ready",
      receive,
      username: info.username,
      botUrl: `https://t.me/${info.username}`,
    });
    console.log(`[telegram ${agent.id}] бот @${info.username} на связи (${receive})`);
  } catch (error) {
    await started?.stop().catch((stopError) => console.error(`[telegram ${agent.id}] сбой отката`, stopError));
    const message = error instanceof Error ? error.message : String(error);
    statuses.set(agent.id, { state: "error", receive, username: info.username, error: message });
    console.error(`[telegram ${agent.id}] не удалось запустить бота`, error);
  }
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
