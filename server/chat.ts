import fs from "node:fs";
import path from "node:path";
import { createChatServer, type ChatHandler, type ChatServerService } from "@ykurilov/agent-chat-server";
import { createSqliteChatStorage } from "@ykurilov/agent-chat-storage-sqlite";
import { createLongTermMemory } from "@ykurilov/agent-chat-memory";
import { createDeepSeekWebTools, webToolsInstructions } from "@ykurilov/agent-chat-web-tools";
import { createAttachments, createDiskAttachmentStorage } from "@ykurilov/agent-chat-attachments";
import { extendCatalog, standardCatalog } from "@ykurilov/agent-chat-core";
import { env } from "./env.js";
import { getAgent, agentDataDir, type Agent } from "./agents.js";
import { getClient, type Client } from "./clients.js";
import { bookingInstructions, createBookingTools } from "./booking-tools.js";
import { userFromRequest } from "./auth.js";

export const catalog = env.deepseekBaseUrl
  ? extendCatalog(standardCatalog, { connectProviders: { deepseek: { baseURL: env.deepseekBaseUrl } } })
  : standardCatalog;

type Storage = ReturnType<typeof createSqliteChatStorage>;
type Attachments = ReturnType<typeof createAttachments>;
type Memory = ReturnType<typeof createLongTermMemory>;
type StoredChat = NonNullable<Awaited<ReturnType<Storage["getChat"]>>>;

/** Мессенджеры, для которых ответ важнее глубины рассуждений: «низкий» уровень вместо умолчания модели. */
const MESSENGER_ORIGINS: ReadonlySet<string> = new Set(["telegram", "vk", "max"]);
const FAST_REASONING = "low";
const DEFAULT_MODEL_ID = "deepseek-4.1-flash";

/** Уровень рассуждений по умолчанию у DeepSeek 4.1 Flash — high; для ботов ставим самый лёгкий доступный. */
function fastReasoningOf(profile: (typeof catalog.models)[number] | undefined): string | undefined {
  const levels = profile?.reasoning.levels ?? [];
  if (levels.includes(FAST_REASONING)) return FAST_REASONING;
  if (levels.includes("minimal")) return "minimal";
  if (levels.includes("off")) return "off";
  return undefined;
}

/** Выбор модели для нового чата: модель агента (если она есть у DeepSeek) и низкий reasoning. */
function fastModelChoiceFor(modelId: string) {
  const profile =
    catalog.models.find((model) => model.id === modelId && model.providerModelIds.deepseek) ??
    catalog.models.find((model) => model.id === DEFAULT_MODEL_ID && model.providerModelIds.deepseek) ??
    catalog.models.find((model) => model.providerModelIds.deepseek) ??
    catalog.models[0];
  const reasoning = fastReasoningOf(profile);
  return {
    modelId: profile?.id ?? DEFAULT_MODEL_ID,
    providerId: "deepseek",
    ...(reasoning ? { reasoning } : {}),
  };
}

function fastModelChoice(agent: Agent) {
  return fastModelChoiceFor(agent.model);
}

/** Модель служебных чатов приложения (например, агента-мастера): та же, что по умолчанию у агентов. */
export function defaultFastModelChoice() {
  return fastModelChoiceFor(DEFAULT_MODEL_ID);
}

/**
 * Старые чаты Telegram/ВК сохранили reasoning: "high" (умолчание SDK на момент создания).
 * Для мессенджеров отдаём «low» без переписывания базы: человек в мессенджере уровень не выбирает.
 */
function fastMessengerChat(chat: StoredChat): StoredChat {
  if (!chat.origin || !MESSENGER_ORIGINS.has(chat.origin) || chat.reasoning === FAST_REASONING) return chat;
  return { ...chat, reasoning: FAST_REASONING };
}

function withFastMessengerReasoning(storage: Storage): Storage {
  return new Proxy(storage, {
    get(target, property, receiver) {
      if (property === "getChat") {
        return async (chatId: string) => {
          const chat = await target.getChat(chatId);
          return chat ? fastMessengerChat(chat) : chat;
        };
      }
      if (property === "listChats") {
        return async (...args: Parameters<Storage["listChats"]>) => {
          const chats = await target.listChats(...args);
          return chats.map(fastMessengerChat);
        };
      }
      if (property === "findChatBySubject") {
        return async (...args: Parameters<NonNullable<Storage["findChatBySubject"]>>) => {
          const chat = target.findChatBySubject ? await target.findChatBySubject(...args) : null;
          return chat ? fastMessengerChat(chat) : chat;
        };
      }
      if (property === "createChat") {
        return async (input: Parameters<Storage["createChat"]>[0]) => {
          const next =
            input.origin && MESSENGER_ORIGINS.has(input.origin)
              ? { ...input, reasoning: FAST_REASONING }
              : input;
          return target.createChat(next);
        };
      }
      const value = Reflect.get(target, property, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

interface Runtime {
  storage: Storage;
  handler?: ChatHandler;
  service?: ChatServerService;
  attachments?: Attachments;
  memory?: Memory;
}

interface Built {
  handler: ChatHandler;
  service: ChatServerService;
  attachments?: Attachments;
  memory?: Memory;
}

const runtimes = new Map<string, Runtime>();

function buildInstructions(agent: Agent, withWebTools: boolean, client: Client | undefined): string {
  const parts = [
    agent.instructions.trim(),
    client ? bookingInstructions(client) : "",
    withWebTools ? webToolsInstructions : "",
    "Отвечай по-русски, если человек не попросил другой язык. Будь конкретным и кратким.",
  ].filter((part) => part.length > 0);
  return parts.join("\n\n");
}

function buildRuntime(agent: Agent, storage: Storage): Built {
  const dataDir = agentDataDir(agent.id);
  fs.mkdirSync(dataDir, { recursive: true });

  const client = agent.clientId ? getClient(agent.clientId) : undefined;
  const hasBookingTools = Boolean(client);

  const attachments: Attachments | undefined = agent.attachments
    ? createAttachments({
        storage: createDiskAttachmentStorage({ directory: path.join(dataDir, "files") }),
      })
    : undefined;

  const memory = agent.memory ? createLongTermMemory({ storage }) : undefined;

  const webTools =
    agent.webSearch && env.deepseekKey
      ? createDeepSeekWebTools({
          apiKey: env.deepseekKey,
          ...(env.deepseekBaseUrl ? { baseUrl: env.deepseekBaseUrl } : {}),
          spending: { storage },
        })
      : undefined;

  const { handler, service } = createChatServer({
    basePath: `/api/agents/${agent.id}/chat`,
    storage: withFastMessengerReasoning(storage),
    resolveUser: async (request) => userFromRequest(request),
    catalog,
    defaultChoice: fastModelChoice(agent),
    chatList: true,
    memory,
    attachments,
    allowedOrigins: env.frontendOrigins,
    agent: {
      instructions: buildInstructions(agent, Boolean(webTools), client),
      tools: webTools || hasBookingTools
        ? (model) => ({
            ...(webTools ? webTools(model) : {}),
            // Инструменты записи собираются на ход: так они знают владельца чата
            // и могут сохранить аккаунт Telegram/ВК рядом с телефоном.
            ...(hasBookingTools ? createBookingTools(agent.id, { ownerId: model.ownerId }) : {}),
          })
        : undefined,
      // Запись — действие с последствием: не даём двум вызовам идти одновременно.
      ...(hasBookingTools ? { sequentialTools: ["booking_create"] } : {}),
      ...(client ? { timeZone: client.settings.timezone } : {}),
    },
    logError: (message, error) => console.error(`[agent ${agent.id}] ${message}`, error ?? ""),
    logInfo: (message) => console.info(`[agent ${agent.id}] ${message}`),
  });

  return { handler, service, attachments, memory };
}

function ensureStorage(agent: Agent): Runtime {
  const existing = runtimes.get(agent.id);
  if (existing) return existing;
  const dataDir = agentDataDir(agent.id);
  fs.mkdirSync(dataDir, { recursive: true });
  const storage = createSqliteChatStorage({ filePath: path.join(dataDir, "chat.sqlite") });
  const runtime: Runtime = { storage };
  runtimes.set(agent.id, runtime);
  return runtime;
}

async function ensureRuntime(agentId: string): Promise<Runtime | null> {
  const agent = getAgent(agentId);
  if (!agent) return null;
  const runtime = ensureStorage(agent);
  if (!runtime.handler || !runtime.service) {
    const built = buildRuntime(agent, runtime.storage);
    runtime.handler = built.handler;
    runtime.service = built.service;
    runtime.attachments = built.attachments;
    runtime.memory = built.memory;
    await built.handler.recoverInterruptedAnswers();
  }
  return runtime;
}

export async function getHandler(agentId: string): Promise<ChatHandler | null> {
  return (await ensureRuntime(agentId))?.handler ?? null;
}

/**
 * Служба чата агента: тот же обработчик, что отвечает вебу, но без HTTP.
 * Её зовёт мост мессенджеров, чтобы Telegram и веб отвечал один и тот же агент.
 */
export async function getService(agentId: string): Promise<ChatServerService | null> {
  return (await ensureRuntime(agentId))?.service ?? null;
}

/** Вложения агента: через них файлы из мессенджеров попадают в тот же чат. */
export function getAttachments(agentId: string): Attachments | undefined {
  return runtimes.get(agentId)?.attachments;
}

export function getStorage(agentId: string): Storage | null {
  const agent = getAgent(agentId);
  if (!agent) return null;
  return ensureStorage(agent).storage;
}

/**
 * Очистить долгую память человека у агента. Нужно при сбросе диалога:
 * новый чат не видит старую переписку, а записи памяти переживают чаты.
 * Возвращает число удалённых записей; без памяти у агента — 0.
 */
export async function clearUserMemory(agentId: string, userId: string): Promise<number> {
  const runtime = await ensureRuntime(agentId);
  if (!runtime?.memory) return 0;
  return runtime.memory.clear(userId);
}

export async function disposeAgent(agentId: string): Promise<void> {
  const runtime = runtimes.get(agentId);
  if (!runtime) return;
  runtimes.delete(agentId);
  try {
    // Штатная остановка SDK до закрытия SQLite: иначе фоновые проверки
    // брошенных ответов и пачек продолжат работать с закрытой базой.
    await runtime.handler?.flush();
  } catch (error) {
    console.error(`[agent ${agentId}] сбой остановки`, error);
  }
  try {
    runtime.storage.close();
  } catch (error) {
    console.error(`[agent ${agentId}] не удалось закрыть хранилище`, error);
  }
}

export async function flushAll(): Promise<void> {
  const tasks: Promise<void>[] = [];
  for (const [agentId, runtime] of runtimes) {
    if (!runtime.handler) continue;
    tasks.push(
      runtime.handler
        .flush({ waitForAnswersMs: 5_000 })
        .catch((error) => console.error(`[agent ${agentId}] сбой остановки`, error)),
    );
  }
  await Promise.all(tasks);
}

export async function closeAll(): Promise<void> {
  for (const agentId of [...runtimes.keys()]) {
    await disposeAgent(agentId);
  }
}
