import fs from "node:fs";
import path from "node:path";
import { createChatHandler } from "@ykurilov/agent-chat-server";
import { createSqliteChatStorage } from "@ykurilov/agent-chat-storage-sqlite";
import { createLongTermMemory } from "@ykurilov/agent-chat-memory";
import { createDeepSeekWebTools, webToolsInstructions } from "@ykurilov/agent-chat-web-tools";
import { createAttachments, createDiskAttachmentStorage } from "@ykurilov/agent-chat-attachments";
import { extendCatalog, standardCatalog } from "@ykurilov/agent-chat-core";
import { env } from "./env.js";
import { getAgent, agentDataDir, type Agent } from "./agents.js";
import { userFromRequest } from "./auth.js";

const catalog = env.deepseekBaseUrl
  ? extendCatalog(standardCatalog, { connectProviders: { deepseek: { baseURL: env.deepseekBaseUrl } } })
  : standardCatalog;

type Storage = ReturnType<typeof createSqliteChatStorage>;
type Handler = ReturnType<typeof createChatHandler>;

interface Runtime {
  storage: Storage;
  handler?: Handler;
}

const runtimes = new Map<string, Runtime>();

function buildInstructions(agent: Agent, withWebTools: boolean): string {
  const parts = [
    agent.instructions.trim(),
    withWebTools ? webToolsInstructions : "",
    "Отвечай по-русски, если человек не попросил другой язык. Будь конкретным и кратким.",
  ].filter((part) => part.length > 0);
  return parts.join("\n\n");
}

function buildHandler(agent: Agent, storage: Storage): Handler {
  const dataDir = agentDataDir(agent.id);
  fs.mkdirSync(dataDir, { recursive: true });

  const attachments = agent.attachments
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

  return createChatHandler({
    basePath: `/api/agents/${agent.id}/chat`,
    storage,
    resolveUser: (request) => userFromRequest(request),
    catalog,
    chatList: true,
    memory,
    attachments,
    allowedOrigins: env.frontendOrigins,
    agent: {
      instructions: buildInstructions(agent, Boolean(webTools)),
      tools: webTools ? (model) => webTools(model) : undefined,
    },
    logError: (message, error) => console.error(`[agent ${agent.id}] ${message}`, error ?? ""),
    logInfo: (message) => console.info(`[agent ${agent.id}] ${message}`),
  });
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

export async function getHandler(agentId: string): Promise<Handler | null> {
  const agent = getAgent(agentId);
  if (!agent) return null;
  const runtime = ensureStorage(agent);
  if (!runtime.handler) {
    runtime.handler = buildHandler(agent, runtime.storage);
    await runtime.handler.recoverInterruptedAnswers();
  }
  return runtime.handler;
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
