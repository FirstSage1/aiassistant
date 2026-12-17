import fs from "node:fs";
import path from "node:path";
import { createChatServer, type ChatHandler, type ChatServerService } from "@ykurilov/agent-chat-server";
import { createSqliteChatStorage } from "@ykurilov/agent-chat-storage-sqlite";
import { createDeepSeekWebTools, webToolsInstructions } from "@ykurilov/agent-chat-web-tools";
import { env } from "./env.js";
import { userFromRequest } from "./auth.js";
import { catalog, defaultFastModelChoice } from "./chat.js";
import { createMasterTools, MASTER_INSTRUCTIONS, masterBrowserTools } from "./master-tools.js";

/**
 * Агент-мастер: служебный чат администратора, встроенный в приложение как правая панель.
 * Он не хранится в реестре агентов: у него своя база, свои инструменты администрирования
 * и доступ только по сессии администратора.
 */

type MasterStorage = ReturnType<typeof createSqliteChatStorage>;

interface MasterRuntime {
  storage: MasterStorage;
  handler: ChatHandler;
  service: ChatServerService;
}

let runtime: MasterRuntime | null = null;
let building: Promise<MasterRuntime> | null = null;

function build(): Promise<MasterRuntime> {
  const dataDir = path.join(env.dataDir, "master");
  fs.mkdirSync(dataDir, { recursive: true });
  const storage = createSqliteChatStorage({ filePath: path.join(dataDir, "chat.sqlite") });

  const webTools = env.deepseekKey
    ? createDeepSeekWebTools({
        apiKey: env.deepseekKey,
        ...(env.deepseekBaseUrl ? { baseUrl: env.deepseekBaseUrl } : {}),
        spending: { storage },
      })
    : undefined;

  const { handler, service } = createChatServer({
    basePath: "/api/admin/master",
    storage,
    resolveUser: async (request) => userFromRequest(request),
    catalog,
    defaultChoice: defaultFastModelChoice(),
    chatList: true,
    allowedOrigins: env.frontendOrigins,
    agent: {
      instructions: [MASTER_INSTRUCTIONS, webTools ? webToolsInstructions : ""].filter((part) => part.length > 0).join("\n\n"),
      browserTools: masterBrowserTools,
      tools: (model) => ({
        ...(webTools ? webTools(model) : {}),
        ...createMasterTools({
          notifyDataChanged: model.notifyDataChanged,
          publicBase: env.publicUrl || undefined,
        }),
      }),
      // Админские изменения последовательны: не даём двум инструментам менять реестр одновременно.
      sequentialTools: true,
    },
    logError: (message, error) => console.error(`[master] ${message}`, error ?? ""),
    logInfo: (message) => console.info(`[master] ${message}`),
  });

  return handler.recoverInterruptedAnswers().then(() => ({ storage, handler, service }));
}

async function ensureRuntime(): Promise<MasterRuntime> {
  if (runtime) return runtime;
  if (!building) {
    building = build()
      .then((value) => {
        runtime = value;
        return value;
      })
      .finally(() => {
        building = null;
      });
  }
  return building;
}

export async function getMasterHandler(): Promise<ChatHandler> {
  return (await ensureRuntime()).handler;
}

export async function flushMaster(): Promise<void> {
  if (!runtime) return;
  await runtime.handler.flush({ waitForAnswersMs: 5_000 });
}

export async function closeMaster(): Promise<void> {
  if (building) {
    await building.catch(() => undefined);
  }
  const current = runtime;
  runtime = null;
  if (!current) return;
  try {
    await current.handler.flush();
  } catch (error) {
    console.error("[master] сбой остановки", error);
  }
  try {
    current.storage.close();
  } catch (error) {
    console.error("[master] не удалось закрыть хранилище", error);
  }
}
