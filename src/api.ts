export interface TelegramStatus {
  state: "off" | "starting" | "ready" | "error";
  receive: "app" | "bridge" | "webhook";
  username?: string;
  botUrl?: string;
  error?: string;
}

export interface VkStatus {
  state: "off" | "starting" | "ready" | "error";
  groupId?: number;
  groupName?: string;
  screenName?: string;
  botUrl?: string;
  callbackUrl?: string;
  secret?: string;
  confirmation?: string;
  registered?: boolean;
  error?: string;
}

export interface TelegramSettings {
  mode: "app" | "bridge" | "webhook";
  key: string;
  publicUrl: string;
}

export interface Agent {
  id: string;
  name: string;
  emoji: string;
  description: string;
  instructions: string;
  model: string;
  webSearch: boolean;
  memory: boolean;
  attachments: boolean;
  telegramToken: string;
  vkToken: string;
  vkGroup: string;
  vkConfirmation: string;
  /** Состояние Telegram-бота агента: считает сервер. */
  telegram: TelegramStatus;
  /** Состояние сообщества ВКонтакте: считает сервер. */
  vk: VkStatus;
  createdAt: string;
  updatedAt: string;
}

export interface AgentInput {
  name: string;
  emoji: string;
  description: string;
  instructions: string;
  model: string;
  webSearch: boolean;
  memory: boolean;
  attachments: boolean;
  telegramToken: string;
  vkToken: string;
  vkGroup: string;
  vkConfirmation: string;
}

export interface UsageRow {
  id: string;
  name: string;
  emoji: string;
  chats: number;
  costUsd: number;
  tokens: number;
  models: { modelId: string; providerId: string; costUsd: number; inputTokens: number; outputTokens: number }[];
}

export interface UsageResponse {
  agents: UsageRow[];
  total: { costUsd: number; tokens: number };
}

export interface AdminUser {
  id: string;
  name: string;
}

export const API_BASE = (import.meta.env.VITE_API_BASE ?? "").replace(/\/+$/, "");

export function apiFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  return fetch(input, { ...init, credentials: "include" });
}

export class ApiError extends Error {
  status: number;
  kind: string;

  constructor(status: number, kind: string, message: string) {
    super(message);
    this.status = status;
    this.kind = kind;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: "include",
    headers: {
      Accept: "application/json",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(init.headers ?? {}),
    },
  });

  if (response.status === 204) return undefined as T;

  const text = await response.text();
  let payload: unknown = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const error = (payload as { error?: { kind?: string; message?: string } } | null)?.error;
    throw new ApiError(response.status, error?.kind ?? "unknown", error?.message ?? `Ошибка ${response.status}`);
  }

  return payload as T;
}

export const api = {
  me: () => request<{ user: AdminUser }>("/api/auth/me"),
  login: (password: string) => request<{ user: AdminUser }>("/api/auth/login", { method: "POST", body: JSON.stringify({ password }) }),
  logout: () => request<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),
  listAgents: () => request<{ agents: Agent[] }>("/api/admin/agents"),
  createAgent: (input: AgentInput) => request<{ agent: Agent }>("/api/admin/agents", { method: "POST", body: JSON.stringify(input) }),
  updateAgent: (id: string, input: AgentInput) =>
    request<{ agent: Agent }>(`/api/admin/agents/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(input) }),
  deleteAgent: (id: string) => request<{ ok: boolean }>(`/api/admin/agents/${encodeURIComponent(id)}`, { method: "DELETE" }),
  usage: () => request<UsageResponse>("/api/admin/usage"),
  telegramSettings: () => request<TelegramSettings>("/api/admin/telegram"),
  enableTelegramBridge: () => request<{ mode: TelegramSettings["mode"]; key: string }>("/api/admin/telegram/bridge", { method: "POST" }),
  disableTelegramBridge: () => request<{ mode: TelegramSettings["mode"] }>("/api/admin/telegram/bridge", { method: "DELETE" }),
};
