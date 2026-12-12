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

const catalog = env.deepseekBaseUrl
  ? extendCatalog(standardCatalog, { connectProviders: { deepseek: { baseURL: env.deepseekBaseUrl } } })
  : standardCatalog;

type Storage = ReturnType<typeof createSqliteChatStorage>;
type Attachments = ReturnType<typeof createAttachments>;

interface Runtime {
  storage: Storage;
  handler?: ChatHandler;
  service?: ChatServerService;
  attachments?: Attachments;
}

interface Built {
  handler: ChatHandler;
  service: ChatServerService;
  attachments?: Attachments;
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
  const bookingTools = client ? createBookingTools(agent.id) : undefined;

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
    storage,
    resolveUser: async (request) => userFromRequest(request),
    catalog,
    chatList: true,
    memory,
    attachments,
    allowedOrigins: env.frontendOrigins,
    agent: {
      instructions: buildInstructions(agent, Boolean(webTools), client),
      tools: webTools || bookingTools
        ? (model) => ({ ...(webTools ? webTools(model) : {}), ...(bookingTools ?? {}) })
        : undefined,
      // Запись — действие с последствием: не даём двум вызовам идти одновременно.
      ...(bookingTools ? { sequentialTools: ["booking_create"] } : {}),
      ...(client ? { timeZone: client.settings.timezone } : {}),
    },
    logError: (message, error) => console.error(`[agent ${agent.id}] ${message}`, error ?? ""),
    logInfo: (message) => console.info(`[agent ${agent.id}] ${message}`),
  });

  return { handler, service, attachments };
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

export function disposeAgent(agentId: string): void {
  const runtime = runtimes.get(agentId);
  if (!runtime) return;
  runtimes.delete(agentId);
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

export function closeAll(): void {
  for (const agentId of [...runtimes.keys()]) {
    disposeAgent(agentId);
  }
}
