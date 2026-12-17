import { randomBytes } from "node:crypto";
import {
  createMessengers,
  type AttachmentIngest,
  type MessengerChatService,
} from "@ykurilov/agent-chat-messengers";
import { vkBot } from "@ykurilov/agent-chat-messengers/vk";
import { env } from "./env.js";
import { userFromRequest } from "./auth.js";
import { listAgents, type Agent } from "./agents.js";
import { clearUserMemory, getAttachments, getService } from "./chat.js";
import { conversationOpener, dialogResetTexts, withDialogResetCommand } from "./messenger-commands.js";
import { rememberMessengerAccount } from "./messenger-accounts.js";
import { getMessengerStore } from "./messenger-store.js";
import { clearConnection, readConnection, saveConnection } from "./vk-settings.js";

/**
 * Мост между сообществом ВКонтакте и агентом: человек пишет сообществу — отвечает тот же
 * агент, что и в вебе, со своей перепиской, памятью и файлами.
 *
 * Приём — только Callback API (вебхук VK): `https://<адрес>/api/vk/<агент>/vk/callback`.
 * Приложению доступны настройки сообщества через ключ с правом «Управление сообществом»:
 * оно само добавляет сервер Callback API, вписывает секретный ключ и включает события
 * (`message_new`, `message_event`, `message_allow`, `message_deny`). Если права на
 * управление нет, адрес и секрет из панели вписывают в настройки сообщества вручную.
 */

export type VkState = "off" | "starting" | "ready" | "error";

export interface VkStatus {
  state: VkState;
  groupId?: number;
  groupName?: string;
  /** Короткий адрес сообщества: из него ссылка `vk.me/<адрес>`. */
  screenName?: string;
  /** Ссылка на диалог с сообществом. */
  botUrl?: string;
  /** Адрес приёма в нашем приложении — его ждёт Callback API. */
  callbackUrl?: string;
  /** Секретный ключ Callback API: тот же должен стоять в настройках сообщества. */
  secret?: string;
  /** Строка подтверждения адреса — её же VK присылает в событии `confirmation`. */
  confirmation?: string;
  /** VK подтвердил адрес? Неизвестно, если настройки сообщества приложению недоступны. */
  registered?: boolean;
  /** Понятное человеку объяснение: почему состояние `error` или что стоит поправить руками. */
  error?: string;
}

interface VkInstance {
  messengers: ReturnType<typeof createMessengers>;
}

interface GroupInfo {
  id: number;
  name: string;
  screenName: string;
}

interface CallbackServer {
  id: number;
  title: string;
  url: string;
  secretKey: string;
  status: string;
}

const VK_VERSION = "5.199";
/** Название сервера в настройках сообщества: VK принимает не длиннее 14 знаков. */
const CALLBACK_TITLE = "AI-secretar";

const bots = new Map<string, VkInstance>();
const statuses = new Map<string, VkStatus>();

let stopping = false;

function messageOf(error: unknown): string {
  if (error instanceof VkApiError) return error.message;
  return error instanceof Error ? error.message : String(error);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class VkApiError extends Error {
  code: number;

  constructor(code: number, message: string) {
    super(message);
    this.name = "VkApiError";
    this.code = code;
  }
}

/** Ответ метода VK API: либо `response`, либо `error`. */
interface VkReply {
  response?: unknown;
  error?: { error_code?: number; error_msg?: string };
}

/** Вызов метода VK API от имени сообщества: ключ в заголовке, параметры формой. */
async function vkCall<T>(
  method: string,
  params: Record<string, string | number | undefined>,
  token: string,
  signal?: AbortSignal,
): Promise<T> {
  const base = (env.vkApiBase || "https://api.vk.com").replace(/\/+$/, "");
  const body = new URLSearchParams({ v: VK_VERSION });
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") body.set(key, String(value));
  }

  let response: Response;
  try {
    response = await fetch(`${base}/method/${method}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body,
      signal: signal ?? AbortSignal.timeout(15_000),
    });
  } catch (error) {
    throw new VkApiError(0, `VK недоступен: ${messageOf(error)}`);
  }

  const text = await response.text();
  let payload: VkReply | null = null;
  try {
    payload = JSON.parse(text) as VkReply;
  } catch {
    throw new VkApiError(response.status, `VK ответил не JSON (HTTP ${response.status})`);
  }

  if (payload?.error) {
    throw new VkApiError(Number(payload.error.error_code ?? 0), String(payload.error.error_msg ?? "ошибка VK"));
  }
  if (!response.ok) throw new VkApiError(response.status, `VK ответил HTTP ${response.status}`);
  return payload?.response as T;
}

/** `aiassistan`, `777`, `-777`, `vk.com/aiassistan` — всё приводим к тому, что ждёт groups.getById. */
function groupRefValue(ref: string): string {
  const trimmed = ref.trim().replace(/^@/, "");
  const fromUrl = trimmed.match(/vk\.(?:com|ru)\/([^/?#]+)/i)?.[1];
  const value = (fromUrl ?? trimmed).replace(/^club|^public/i, "").replace(/^-/, "");
  return value;
}

function pickGroup(raw: unknown): Record<string, unknown> | undefined {
  if (Array.isArray(raw)) return raw[0] as Record<string, unknown> | undefined;
  if (raw && typeof raw === "object") {
    const value = raw as Record<string, unknown>;
    if (Array.isArray(value.groups)) return value.groups[0] as Record<string, unknown> | undefined;
    if (value.id !== undefined || value.screen_name !== undefined) return value;
  }
  return undefined;
}

/** Сообщество по номеру или короткому адресу: так проверяем ключ и узнаём ссылку vk.me. */
async function resolveGroup(token: string, ref: string): Promise<GroupInfo> {
  const raw = await vkCall<unknown>("groups.getById", { group_ids: groupRefValue(ref) }, token);
  const group = pickGroup(raw);
  const id = Number(group?.id ?? 0);
  if (!Number.isInteger(id) || id <= 0) {
    throw new Error(`VK не нашёл сообщество «${ref}»: проверьте номер или короткий адрес`);
  }
  return {
    id,
    name: typeof group?.name === "string" ? group.name : String(id),
    screenName: typeof group?.screen_name === "string" ? group.screen_name : "",
  };
}

/** Строка подтверждения адреса: VK выдаёт её сообществу и меняет время от времени. */
async function readConfirmationCode(token: string, groupId: number): Promise<string> {
  const code = await vkCall<string>("groups.getCallbackConfirmationCode", { group_id: groupId }, token);
  return typeof code === "string" ? code.trim() : "";
}

async function listCallbackServers(token: string, groupId: number): Promise<CallbackServer[]> {
  const raw = await vkCall<{ count?: number; items?: Array<Record<string, unknown>> }>(
    "groups.getCallbackServers",
    { group_id: groupId },
    token,
  );
  const items = Array.isArray(raw?.items) ? raw.items : [];
  return items.map((item) => ({
    id: Number(item.id ?? 0),
    title: typeof item.title === "string" ? item.title : "",
    url: typeof item.url === "string" ? item.url : "",
    secretKey: typeof item.secret_key === "string" ? item.secret_key : "",
    status: typeof item.status === "string" ? item.status : "",
  }));
}

/** Сервер Callback API в сообществе: свой ищем по адресу, иначе добавляем; события включаем всегда. */
async function ensureCallbackServer(input: {
  token: string;
  groupId: number;
  url: string;
  secret: string;
}): Promise<{ serverId: number; registered: boolean }> {
  const { token, groupId, url, secret } = input;
  const existing = (await listCallbackServers(token, groupId)).find((item) => item.url === url);

  let serverId: number;
  if (existing) {
    serverId = existing.id;
    if (existing.secretKey !== secret) {
      await vkCall<number>(
        "groups.editCallbackServer",
        { group_id: groupId, server_id: serverId, url, title: CALLBACK_TITLE, secret_key: secret },
        token,
      );
    }
  } else {
    const added = await vkCall<{ server_id?: number } | number>(
      "groups.addCallbackServer",
      { group_id: groupId, url, title: CALLBACK_TITLE, secret_key: secret },
      token,
    );
    serverId = typeof added === "number" ? added : Number(added?.server_id ?? 0);
    if (!serverId) throw new Error("VK не вернул номер добавленного сервера Callback API");
  }

  await vkCall<number>(
    "groups.setCallbackSettings",
    {
      group_id: groupId,
      server_id: serverId,
      api_version: VK_VERSION,
      message_new: 1,
      message_event: 1,
      message_allow: 1,
      message_deny: 1,
    },
    token,
  );

  // VK подтверждает адрес сам: присылает confirmation на наш сервер и ждёт строку.
  // Бот к этому времени уже запущен, поэтому достаточно подождать смену статуса.
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const servers = await listCallbackServers(token, groupId).catch(() => [] as CallbackServer[]);
    const ours = servers.find((item) => item.id === serverId);
    if (ours?.status === "ok") return { serverId, registered: true };
    if (ours?.status === "failed") break;
    await sleep(700);
  }
  return { serverId, registered: false };
}

function sanitizeOrigin(value: string | undefined): string {
  if (!value) return "";
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return "";
    return url.origin;
  } catch {
    return "";
  }
}

/** Публичный адрес приложения: из переменной окружения, из запроса панели или из сохранённого адреса. */
function publicBaseOf(fromPanel: string | undefined): string {
  return (env.publicUrl || sanitizeOrigin(fromPanel) || "").replace(/\/+$/, "");
}

function originOf(url: string | undefined): string {
  return url ? sanitizeOrigin(url) : "";
}

async function startBot(
  agent: Agent,
  input: { group: GroupInfo; secret: string; confirmation: string },
): Promise<ReturnType<typeof createMessengers>> {
  const service = await getService(agent.id);
  if (!service) throw new Error("агент не найден");

  const bot = vkBot({
    token: agent.vkToken.trim(),
    groupId: input.group.id,
    groupScreenName: input.group.screenName || String(input.group.id),
    receive: { callback: { secret: input.secret, confirmation: input.confirmation } },
    ...(env.vkApiBase ? { api: { baseUrl: env.vkApiBase } } : {}),
  });

  const attachments = agent.attachments ? getAttachments(agent.id) : undefined;
  const ingest: AttachmentIngest | undefined = attachments
    ? ({ ownerId, chatId, bytes, name }) => attachments.ingestFile({ userId: ownerId, chatId, bytes, name })
    : undefined;

  const messengers = createMessengers({
    store: await getMessengerStore(),
    bots: [withDialogResetCommand(bot)],
    basePath: `/api/vk/${agent.id}`,
    service: service as unknown as MessengerChatService,
    resolveUser: async (request) => userFromRequest(request),
    // Каждый человек в ВК — свой собеседник агента: отдельная переписка и память.
    resolveAccount: async (account) => {
      const userId = `vk:${account.externalUserId}`;
      // Пригодится инструменту записи: сохранить аккаунт рядом с телефоном.
      rememberMessengerAccount(userId, account);
      return { userId };
    },
    // Сброс диалога: /сброс, /reset или штатный /new открывают новый чат и очищают память.
    conversations: "many",
    chatForConversation: conversationOpener(agent.id, "vk", service, clearUserMemory),
    texts: dialogResetTexts,
    ...(ingest ? { attachments: ingest } : {}),
    logError: (error) => console.error(`[vk ${agent.id}]`, error),
  });
  await messengers.start();
  return messengers;
}

export function statusOf(agentId: string): VkStatus {
  return statuses.get(agentId) ?? { state: "off" };
}

/** Остановить бота сообщества (токен убрали, агента удалили или меняют карточку). */
export async function stopAgent(agentId: string): Promise<void> {
  const instance = bots.get(agentId);
  if (!instance) return;
  bots.delete(agentId);
  try {
    await instance.messengers.stop();
  } catch (error) {
    console.error(`[vk ${agentId}] сбой остановки бота`, error);
  }
}

/**
 * Привести подключение к сообществу в соответствие с карточкой агента: без токена —
 * выключить, с токеном — проверить сообщество у VK, поднять приём и настроить
 * сервер Callback API. `publicBase` передаёт панель (адрес, с которого её открыли),
 * чтобы после сохранения карточки сразу зарегистрировать адрес приёма в сообществе.
 */
export async function syncAgent(agent: Agent, options: { publicBase?: string } = {}): Promise<void> {
  await stopAgent(agent.id);

  const token = agent.vkToken.trim();
  const groupRef = agent.vkGroup.trim();
  if (!token) {
    statuses.set(agent.id, { state: "off" });
    return;
  }
  if (stopping) return;
  if (!groupRef) {
    statuses.set(agent.id, {
      state: "error",
      error: "Укажите сообщество ВК: номер или короткий адрес, например aiassistan",
    });
    return;
  }

  statuses.set(agent.id, { state: "starting" });

  const warnings: string[] = [];
  let started: ReturnType<typeof createMessengers> | undefined;

  try {
    let connection = readConnection(agent.id);
    if (connection && connection.groupRef !== groupRef) {
      // В карточке сменили сообщество: прежнее подключение больше не наше дело.
      clearConnection(agent.id);
      connection = null;
    }

    let group: GroupInfo;
    try {
      group = await resolveGroup(token, groupRef);
    } catch (error) {
      if (!connection?.groupId) throw error;
      group = { id: connection.groupId, name: connection.groupName, screenName: connection.screenName };
      warnings.push(`Сведения о сообществе VK не отдал (${messageOf(error)}) — работаем с сохранёнными`);
    }

    let confirmation = "";
    try {
      confirmation = await readConfirmationCode(token, group.id);
    } catch (error) {
      warnings.push(`Строку подтверждения VK не отдал: ${messageOf(error)}`);
    }
    if (!confirmation) confirmation = agent.vkConfirmation.trim() || connection?.confirmation || "";
    if (!confirmation) {
      throw new Error(
        "VK не отдал строку подтверждения адреса. Включите у ключа право «Управление сообществом» " +
          "или впишите строку подтверждения из настроек Callback API сообщества в карточку агента.",
      );
    }

    // Секрет стабилен между перезапусками: иначе VK отвергнет события с прежним ключом.
    const secret = connection?.secret || randomBytes(16).toString("hex");

    const base = publicBaseOf(options.publicBase);
    const storedBase = originOf(connection?.callbackUrl);
    const publicBase = base || storedBase;
    const callbackUrl = publicBase ? `${publicBase}/api/vk/${agent.id}/vk/callback` : "";

    // 1. Приём должен отвечать до того, как VK начнёт подтверждать адрес.
    const messengers = await startBot(agent, { group, secret, confirmation });
    started = messengers;
    bots.set(agent.id, { messengers });

    // 2. Сервер Callback API: если ключ не даёт управлять сообществом — адрес и секрет
    //    остаются в панели, их вписывают в настройки сообщества руками.
    let registered: boolean | undefined;
    let registrationError = "";
    let serverId = connection?.serverId ?? null;
    if (callbackUrl) {
      try {
        const result = await ensureCallbackServer({ token, groupId: group.id, url: callbackUrl, secret });
        registered = result.registered;
        serverId = result.serverId;
        if (!result.registered) {
          registrationError = "VK пока не подтвердил адрес приёма: проверьте, что он открыт снаружи";
        }
      } catch (error) {
        registrationError = `Сервер Callback API не настроен автоматически: ${messageOf(error)}`;
      }
    } else {
      registrationError = "Не знаем публичный адрес приложения: сохраните карточку из панели или задайте PUBLIC_URL";
    }

    saveConnection(agent.id, {
      groupRef,
      groupId: group.id,
      groupName: group.name,
      screenName: group.screenName,
      secret,
      confirmation,
      callbackUrl,
      serverId,
      connectedAt: new Date().toISOString(),
    });

    statuses.set(agent.id, {
      state: "ready",
      groupId: group.id,
      groupName: group.name,
      screenName: group.screenName,
      botUrl: group.screenName ? `https://vk.me/${group.screenName}` : `https://vk.com/write-${group.id}`,
      ...(callbackUrl ? { callbackUrl } : {}),
      secret,
      confirmation,
      ...(registered === undefined ? {} : { registered }),
      ...(warnings.length > 0 || registrationError
        ? { error: [...warnings, registrationError].filter(Boolean).join("; ") }
        : {}),
    });

    console.log(
      `[vk ${agent.id}] сообщество «${group.name}» на связи` +
        (registered === true ? " (Callback API подтверждён)" : "") +
        (registered === false ? " (адрес ещё не подтверждён)" : ""),
    );
  } catch (error) {
    await started?.stop().catch((stopError) => console.error(`[vk ${agent.id}] сбой отката`, stopError));
    bots.delete(agent.id);
    statuses.set(agent.id, { state: "error", error: messageOf(error) });
    console.error(`[vk ${agent.id}] не удалось подключить сообщество`, error);
  }
}

/** Поднять приём сообществ при старте сервера. */
export async function startAll(): Promise<void> {
  stopping = false;
  await Promise.all(
    listAgents()
      .filter((agent) => agent.vkToken.trim().length > 0)
      .map((agent) => syncAgent(agent)),
  );
}

/** Остановить всех ботов ВК. */
export async function stopAll(): Promise<void> {
  stopping = true;
  for (const agentId of [...bots.keys()]) {
    await stopAgent(agentId);
  }
}

/** Вебхук VK: адрес внутри basePath бота — /api/vk/<agentId>/vk/callback. */
export async function handleWebhook(agentId: string, request: Request): Promise<Response> {
  const instance = bots.get(agentId);
  if (instance) return instance.messengers.handler.fetch(request);
  return fallbackWebhook(agentId, request);
}

/**
 * Бот выключен, а VK всё ещё присылает события: отвечаем «ok», чтобы VK не отключил
 * сервер за ошибки, и возвращаем строку подтверждения при повторном подтверждении адреса.
 * События при этом теряются — в журнал пишем, что сообщество не обслуживается.
 */
async function fallbackWebhook(agentId: string, request: Request): Promise<Response> {
  let payload: { type?: unknown; secret?: unknown } | null = null;
  try {
    payload = (await request.clone().json()) as { type?: unknown; secret?: unknown };
  } catch {
    payload = null;
  }

  const connection = readConnection(agentId);
  if (payload?.type === "confirmation") {
    return new Response(connection?.confirmation ?? "ok", { status: 200 });
  }

  console.warn(`[vk ${agentId}] событие без запущенного бота (${String(payload?.type ?? "?")}) — пропущено`);
  return new Response("ok", { status: 200 });
}
