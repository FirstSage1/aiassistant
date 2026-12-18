import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { existsSync } from "node:fs";
import { timingSafeEqual } from "node:crypto";
import path from "node:path";
import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import { env, assertConfig, isProd } from "./env.js";
import { listAgents, getAgent, ValidationError, type AgentInput } from "./agents.js";
import { createAgentAndConnect, deleteAgentAndData, restartAgents, updateAgentAndReconnect } from "./admin-actions.js";
import {
  adminFromContext,
  clientFromContext,
  sessionFromContext,
  createSession,
  passwordMatches,
  setSessionCookie,
  clearSessionCookie,
} from "./auth.js";
import { authenticateClient, getClient } from "./clients.js";
import { registerAdminClients, registerWorkspaceRoutes } from "./client-api.js";
import { registerPublicApi } from "./public-api.js";
import { getHandler, getStorage, flushAll, closeAll } from "./chat.js";
import { getMasterHandler, flushMaster, closeMaster } from "./master.js";
import {
  statusOf,
  startAll as startTelegram,
  stopAll as stopTelegram,
  handleWebhook,
  listBotsForPoller,
  restartAll as restartTelegramBots,
} from "./messengers.js";
import {
  statusOf as vkStatusOf,
  startAll as startVk,
  stopAll as stopVk,
  handleWebhook as handleVkWebhook,
} from "./vk.js";
import { closeMessengerStore } from "./messenger-store.js";
import { enableBridge, disableBridge, telegramMode, pollerKey } from "./telegram-settings.js";

assertConfig();

const app = new Hono();

const allowedOrigins = new Set(env.frontendOrigins);
if (!isProd) allowedOrigins.add("http://localhost:5173");

app.use(
  "/api/*",
  cors({
    origin: (origin) => (allowedOrigins.has(origin) ? origin : undefined),
    credentials: true,
    allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowHeaders: ["Content-Type", "Accept", "Last-Event-ID", "X-Requested-With"],
    exposeHeaders: ["Content-Type"],
    maxAge: 600,
  }),
);

app.get("/api/health", (c) =>
  c.json({
    ok: true,
    name: "aiassistant-agent-hub",
    features: ["messenger-dialog-reset", "booking-messenger-account", "booking-full-phone", "admin-master", "admin-master-resize", "admin-master-push"],
  }),
);

// --- Вход -----------------------------------------------------------------

const loginAttempts = new Map<string, { count: number; resetAt: number }>();

function clientKey(c: Context): string {
  return c.req.header("x-forwarded-for")?.split(",")[0]?.trim() || c.req.header("x-real-ip") || "local";
}

function loginBlocked(key: string): boolean {
  const entry = loginAttempts.get(key);
  if (!entry) return false;
  if (entry.resetAt < Date.now()) {
    loginAttempts.delete(key);
    return false;
  }
  return entry.count >= 10;
}

function registerFailedLogin(key: string): void {
  const entry = loginAttempts.get(key);
  if (!entry || entry.resetAt < Date.now()) {
    loginAttempts.set(key, { count: 1, resetAt: Date.now() + 10 * 60 * 1000 });
    return;
  }
  entry.count += 1;
}

app.post("/api/auth/login", async (c) => {
  const key = clientKey(c);
  if (loginBlocked(key)) return c.json({ error: { kind: "too_many_attempts", message: "Слишком много попыток входа. Подождите 10 минут." } }, 429);

  const body = (await c.req.json().catch(() => null)) as { login?: unknown; password?: unknown } | null;
  const password = typeof body?.password === "string" ? body.password : "";
  const login = typeof body?.login === "string" ? body.login.trim() : "";

  // Клиент входит по логину; администратор — только по своему паролю.
  if (login) {
    const client = authenticateClient(login, password);
    if (!client) {
      registerFailedLogin(key);
      return c.json({ error: { kind: "invalid_credentials", message: "Неверный логин или пароль" } }, 401);
    }
    loginAttempts.delete(key);
    const user = { id: client.id, role: "client" as const, name: client.name, clientId: client.id };
    setSessionCookie(c, createSession(user));
    return c.json({ user });
  }

  if (!passwordMatches(password)) {
    registerFailedLogin(key);
    return c.json({ error: { kind: "invalid_password", message: "Неверный пароль" } }, 401);
  }
  loginAttempts.delete(key);
  const user = { id: "admin", role: "admin" as const, name: "Администратор" };
  setSessionCookie(c, createSession(user));
  return c.json({ user });
});

app.post("/api/auth/logout", (c) => {
  clearSessionCookie(c);
  return c.json({ ok: true });
});

app.get("/api/auth/me", (c) => {
  // Не вошедший — это не ошибка: страница входа открывается без шума в консоли.
  return c.json({ user: sessionFromContext(c) });
});

app.use("/api/admin/*", async (c, next) => {
  if (!adminFromContext(c)) return c.json({ error: { kind: "unauthorized" } }, 401);
  await next();
});

app.use("/api/client/*", async (c, next) => {
  if (!clientFromContext(c)) return c.json({ error: { kind: "unauthorized" } }, 401);
  await next();
});

app.use("/api/agents/*", async (c, next) => {
  if (!adminFromContext(c)) return c.json({ error: { kind: "unauthorized" } }, 401);
  await next();
});

// --- Агенты ---------------------------------------------------------------

function withTelegram<T extends { id: string; clientId?: string }>(agent: T) {
  const client = agent.clientId ? getClient(agent.clientId) : undefined;
  return { ...agent, clientName: client?.name ?? "", telegram: statusOf(agent.id), vk: vkStatusOf(agent.id) };
}

/** Публичный адрес, с которого открыли панель: по нему регистрируем приём Callback API ВК. */
function panelOrigin(c: Context): string | undefined {
  const origin = c.req.header("origin")?.trim();
  if (origin) return origin;

  const referer = c.req.header("referer")?.trim();
  if (referer) {
    try {
      return new URL(referer).origin;
    } catch {
      // битый Referer — пробуем дальше
    }
  }

  const host = (c.req.header("x-forwarded-host") || c.req.header("host") || "").split(",")[0].trim();
  if (!host) return undefined;
  const proto = (c.req.header("x-forwarded-proto") ?? "").split(",")[0].trim();
  const local = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host);
  return `${proto || (local ? "http" : "https")}://${host}`;
}

app.get("/api/admin/agents", (c) => c.json({ agents: listAgents().map(withTelegram) }));

app.post("/api/admin/agents", async (c) => {
  try {
    const input = (await c.req.json()) as AgentInput;
    const agent = await createAgentAndConnect(input, panelOrigin(c));
    return c.json({ agent: withTelegram(agent) }, 201);
  } catch (error) {
    if (error instanceof ValidationError) return c.json({ error: { kind: "invalid", message: error.message } }, 400);
    throw error;
  }
});

app.put("/api/admin/agents/:id", async (c) => {
  const id = c.req.param("id");
  if (!getAgent(id)) return c.json({ error: { kind: "not_found" } }, 404);
  try {
    const input = (await c.req.json()) as AgentInput;
    const agent = await updateAgentAndReconnect(id, input, panelOrigin(c));
    return c.json({ agent: withTelegram(agent) });
  } catch (error) {
    if (error instanceof ValidationError) return c.json({ error: { kind: "invalid", message: error.message } }, 400);
    throw error;
  }
});

app.delete("/api/admin/agents/:id", async (c) => {
  const id = c.req.param("id");
  if (!getAgent(id)) return c.json({ error: { kind: "not_found" } }, 404);
  await deleteAgentAndData(id);
  return c.json({ ok: true });
});

// --- Клиенты --------------------------------------------------------------
// Клиентская панель и админское управление клиентами работают с одними данными:
// админ открывает ту же панель по /api/admin/clients/:clientId и может править всё.

registerWorkspaceRoutes(app, "/api/admin/clients/:clientId", (c) => c.req.param("clientId") ?? "", true);
registerWorkspaceRoutes(app, "/api/client", (c) => clientFromContext(c)?.clientId ?? "", false);
registerPublicApi(app);

registerAdminClients(app, async (_clientId, agentIds, c) => {
  // Клиента удалили: его агенты остаются, но перезапускаются уже без услуг и расписания.
  await restartAgents(agentIds, panelOrigin(c));
});

// --- Приём Telegram: переключение режима -----------------------------------

app.get("/api/admin/telegram", (c) => {
  const mode = telegramMode();
  return c.json({
    mode,
    key: mode === "bridge" ? pollerKey() : "",
    publicUrl: env.publicUrl,
  });
});

// Включить cron-мост: приложение перестаёт опрашивать Telegram само,
// обновления присылает скрипт poller.mjs на хостинге по секретному адресу.
app.post("/api/admin/telegram/bridge", async (c) => {
  const { mode, key } = enableBridge();
  await restartTelegramBots();
  return c.json({ mode, key });
});

// Вернуть опрос в приложение.
app.delete("/api/admin/telegram/bridge", async (c) => {
  const { mode } = disableBridge();
  await restartTelegramBots();
  return c.json({ mode });
});

app.get("/api/admin/usage", async (c) => {  const rows: unknown[] = [];
  let totalCost = 0;
  let totalTokens = 0;
  for (const agent of listAgents()) {
    const storage = getStorage(agent.id);
    if (!storage) continue;
    const [sums, chats] = await Promise.all([storage.sumUsage({}), storage.listChats("admin")]);
    const costUsd = sums.reduce((sum, item) => sum + item.costUsd, 0);
    const tokens = sums.reduce((sum, item) => sum + item.inputTokens + item.outputTokens, 0);
    totalCost += costUsd;
    totalTokens += tokens;
    rows.push({
      id: agent.id,
      name: agent.name,
      emoji: agent.emoji,
      chats: chats.length,
      costUsd,
      tokens,
      models: sums.map((item) => ({
        modelId: item.modelId,
        providerId: item.providerId,
        costUsd: item.costUsd,
        inputTokens: item.inputTokens,
        outputTokens: item.outputTokens,
      })),
    });
  }
  return c.json({ agents: rows, total: { costUsd: totalCost, tokens: totalTokens } });
});

// --- Чат ------------------------------------------------------------------

async function dispatchChat(c: Context): Promise<Response> {
  const agentId = c.req.param("agentId") ?? "";
  const handler = await getHandler(agentId);
  if (!handler) return c.json({ error: { kind: "not_found" } }, 404);
  return handler.fetch(c.req.raw);
}

app.all("/api/agents/:agentId/chat", dispatchChat);
app.all("/api/agents/:agentId/chat/*", dispatchChat);

// --- Агент-мастер ---------------------------------------------------------
// Служебный чат администратора для управления приложением. Закрыт проверкой
// /api/admin/* выше и ещё раз — resolveUser внутри обработчика.

async function dispatchMaster(c: Context): Promise<Response> {
  const handler = await getMasterHandler();
  return handler.fetch(c.req.raw);
}

app.all("/api/admin/master", dispatchMaster);
app.all("/api/admin/master/*", dispatchMaster);

// --- Мессенджеры ----------------------------------------------------------
// Список ботов для cron-моста на хостинге: токены отдаются только по ключу моста.
app.get("/api/telegram/bots", (c) => {
  if (telegramMode() !== "bridge") return c.json({ error: { kind: "not_found" } }, 404);
  const expected = pollerKey();
  const given = c.req.header("x-poller-key") ?? "";
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  if (!expected || a.length !== b.length || !timingSafeEqual(a, b)) {
    return c.json({ error: { kind: "unauthorized" } }, 401);
  }
  return c.json({ bots: listBotsForPoller() });
});

// Приём обновлений от Telegram: /api/telegram/<agentId>/telegram/webhook.
// В режиме bridge сюда их присылает cron-мост, в режиме webhook — сам Telegram.
app.all("/api/telegram/:agentId/*", (c) => handleWebhook(c.req.param("agentId") ?? "", c.req.raw));

// Приём событий сообщества ВКонтакте: /api/vk/<agentId>/vk/callback.
// Адрес и секретный ключ регистрируются в сообществе автоматически по ключу доступа.
app.all("/api/vk/:agentId/*", (c) => handleVkWebhook(c.req.param("agentId") ?? "", c.req.raw));

// --- Фронтенд -------------------------------------------------------------
// Один процесс может отдавать и SPA (agent.aiassistan.ru), и API.
const distDir = path.resolve(process.cwd(), "dist");
if (existsSync(path.join(distDir, "index.html"))) {
  app.use("/assets/*", serveStatic({ root: "./dist" }));
  app.get("/", serveStatic({ path: "./dist/index.html" }));
  app.get("/favicon.ico", serveStatic({ path: "./dist/favicon.ico" }));
  console.log(`Фронтенд: раздаём ${distDir}`);
}

app.notFound((c) => c.json({ error: { kind: "not_found" } }, 404));

app.onError((error, c) => {
  console.error("[http] необработанная ошибка", error);
  return c.json({ error: { kind: "internal", message: "Внутренняя ошибка сервера" } }, 500);
});

// Сначала слушаем порт, потом поднимаем ботов: VK подтверждает адрес приёма запросом
// на этот же сервер, поэтому при старте он уже должен быть доступен.
const server = serve({ fetch: app.fetch, port: env.port }, (info) => {
  console.log(`AI-ассистент API: http://127.0.0.1:${info.port}`);
  console.log(`Разрешённый источник фронтенда: ${env.frontendOrigin}`);
});

for (const agent of listAgents()) {
  await getHandler(agent.id).catch((error) => console.error(`[agent ${agent.id}] не удалось подготовить`, error));
}
await getMasterHandler().catch((error) => console.error("[master] не удалось подготовить", error));

await startTelegram().catch((error) => console.error("[telegram] не удалось поднять ботов", error));
await startVk().catch((error) => console.error("[vk] не удалось поднять сообщества", error));

let stoppingProcess = false;
async function shutdown(signal: string): Promise<void> {
  if (stoppingProcess) return;
  stoppingProcess = true;
  console.log(`[${signal}] останавливаемся…`);
  await stopTelegram();
  await stopVk();
  await flushAll();
  await flushMaster();
  await closeMessengerStore();
  await closeAll();
  await closeMaster();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 10_000).unref();
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
