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
  /** Клиент (бизнес), чьим секретарём работает агент. */
  clientId: string;
  /** Название клиента для карточки: считает сервер. */
  clientName: string;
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
  clientId: string;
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

export type Role = "admin" | "client";

export interface SessionUser {
  id: string;
  role: Role;
  name: string;
  clientId?: string;
}

/** Совместимое имя для старых компонентов. */
export type AdminUser = SessionUser;

// --- Клиенты, услуги, расписание, записи -----------------------------------

export type Weekday = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";

export const WEEKDAYS: { key: Weekday; label: string; short: string }[] = [
  { key: "mon", label: "Понедельник", short: "Пн" },
  { key: "tue", label: "Вторник", short: "Вт" },
  { key: "wed", label: "Среда", short: "Ср" },
  { key: "thu", label: "Четверг", short: "Чт" },
  { key: "fri", label: "Пятница", short: "Пт" },
  { key: "sat", label: "Суббота", short: "Сб" },
  { key: "sun", label: "Воскресенье", short: "Вс" },
];

export interface TimeWindow {
  start: string;
  end: string;
}

export interface DaySchedule {
  enabled: boolean;
  windows: TimeWindow[];
}

export type WeeklySchedule = Record<Weekday, DaySchedule>;

export interface ClientSettings {
  slotStepMinutes: number;
  leadTimeMinutes: number;
  horizonDays: number;
  timezone: string;
  currency: string;
  notifyOnBooking: boolean;
  telegramChatId: string;
}

/** Часовые пояса, которые принимает сервер. */
export const TIMEZONES = [
  "Europe/Kaliningrad",
  "Europe/Moscow",
  "Europe/Samara",
  "Asia/Yekaterinburg",
  "Asia/Omsk",
  "Asia/Novosibirsk",
  "Asia/Krasnoyarsk",
  "Asia/Irkutsk",
  "Asia/Yakutsk",
  "Asia/Vladivostok",
  "Asia/Magadan",
  "Asia/Kamchatka",
  "Europe/Minsk",
  "Asia/Almaty",
  "Asia/Tbilisi",
  "Asia/Yerevan",
  "Asia/Bishkek",
  "Asia/Tashkent",
  "Asia/Dubai",
  "UTC",
];

export interface Service {
  id: string;
  name: string;
  description: string;
  durationMinutes: number;
  price: number;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Master {
  id: string;
  name: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DateException {
  date: string;
  closed: boolean;
  windows: TimeWindow[];
  note: string;
}

export interface ClientProfile {
  id: string;
  name: string;
  ownerName: string;
  login: string;
  contact: string;
  note: string;
  active: boolean;
  settings: ClientSettings;
  schedule: WeeklySchedule;
  masters: Master[];
  exceptions: DateException[];
  services: Service[];
  notificationsSeenAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface AgentSummary {
  id: string;
  name: string;
  emoji: string;
  description: string;
  telegram: { state: string; username?: string; botUrl?: string };
  vk: { state: string; screenName?: string; botUrl?: string };
}

export interface ClientWorkspace {
  client: ClientProfile;
  agents: AgentSummary[];
}

export interface BookingMessenger {
  messenger: "telegram" | "vk" | "max";
  externalUserId: string;
  name: string;
  username?: string;
}

export interface Booking {
  id: string;
  clientId: string;
  serviceId: string;
  serviceName: string;
  durationMinutes: number;
  price: number;
  date: string;
  start: string;
  end: string;
  masterId: string;
  masterName: string;
  customerName: string;
  customerPhone: string;
  customerMessenger?: BookingMessenger;
  comment: string;
  source: "ai" | "panel" | "public";
  status: "active" | "cancelled";
  createdAt: string;
  updatedAt: string;
}

export interface Slot {
  start: string;
  end: string;
  minutes: number;
}

export interface Availability {
  date: string;
  service: { id: string; name: string; durationMinutes: number; price: number };
  windows: TimeWindow[];
  slots: Slot[];
  masters: { id: string; name: string }[];
  settings: ClientSettings;
}

export interface NotificationItem {
  id: string;
  date: string;
  start: string;
  customerName: string;
  customerPhone: string;
  serviceName: string;
  masterName: string;
  source: Booking["source"];
  createdAt: string;
}

export interface Notifications {
  unseen: number;
  items: NotificationItem[];
  seenAt: string;
  telegram: { enabled: boolean; chatId: string; agentReady: boolean };
}

export interface ClientSummary {
  id: string;
  name: string;
  ownerName: string;
  login: string;
  contact: string;
  note: string;
  active: boolean;
  servicesCount: number;
  mastersCount: number;
  upcoming: number;
  history: number;
  nextBooking?: { date: string; start: string; customerName: string; serviceName: string };
  recentBookings: { id: string; date: string; start: string; end: string; customerName: string; serviceName: string }[];
  agents: { id: string; name: string; emoji: string }[];
}

export interface ClientFormInput {
  name: string;
  ownerName: string;
  login: string;
  contact: string;
  note: string;
  active?: boolean;
  password?: string;
}

export interface ServiceInput {
  name: string;
  description: string;
  durationMinutes: number;
  price: number;
  active: boolean;
}

export interface ScheduleSaveInput {
  schedule: WeeklySchedule;
  settings: ClientSettings;
  exceptions: DateException[];
}

export interface BookingInput {
  serviceId: string;
  date: string;
  start: string;
  masterId?: string;
  customerName: string;
  customerPhone: string;
  comment: string;
}

export interface MasterInput {
  name: string;
  active: boolean;
}

/** Общий набор методов панели: одинаковый у клиента и у админа. */
export interface WorkspaceApi {
  load: () => Promise<ClientWorkspace>;
  updateProfile: (input: Partial<ClientFormInput>) => Promise<ClientWorkspace>;
  changePassword: (input: { current?: string; next: string }) => Promise<{ ok: boolean }>;
  createService: (input: ServiceInput) => Promise<{ service: Service; client: ClientProfile }>;
  updateService: (id: string, input: ServiceInput) => Promise<{ service: Service; client: ClientProfile }>;
  deleteService: (id: string) => Promise<{ client: ClientProfile }>;
  createMaster: (input: MasterInput) => Promise<{ master: Master; client: ClientProfile }>;
  updateMaster: (id: string, input: MasterInput) => Promise<{ client: ClientProfile }>;
  deleteMaster: (id: string) => Promise<{ client: ClientProfile }>;
  saveSchedule: (input: ScheduleSaveInput) => Promise<{ client: ClientProfile }>;
  availability: (date: string, serviceId: string, masterId?: string, excludeId?: string) => Promise<Availability>;
  listBookings: (from: string, to: string) => Promise<{ bookings: Booking[] }>;
  createBooking: (input: BookingInput) => Promise<{ booking: Booking }>;
  updateBooking: (id: string, input: Partial<BookingInput>) => Promise<{ booking: Booking }>;
  cancelBooking: (id: string) => Promise<{ booking: Booking }>;
  manageLink: (id: string) => Promise<{ token: string; expiresAt: string; path: string }>;
  notifications: () => Promise<Notifications>;
  markNotificationsSeen: () => Promise<{ ok: boolean; seenAt: string }>;
  testNotification: () => Promise<{ ok: boolean }>;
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

function workspace(base: string): WorkspaceApi {
  const json = <T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> =>
    request<T>(`${base}${path}`, {
      ...(init.method ? { method: init.method } : {}),
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });

  return {
    load: () => json<ClientWorkspace>("/profile"),
    updateProfile: (input) => json<ClientWorkspace>("/profile", { method: "PUT", body: input }),
    changePassword: (input) => json<{ ok: boolean }>("/password", { method: "POST", body: input }),
    createService: (input) => json<{ service: Service; client: ClientProfile }>("/services", { method: "POST", body: input }),
    updateService: (id, input) =>
      json<{ service: Service; client: ClientProfile }>(`/services/${encodeURIComponent(id)}`, { method: "PUT", body: input }),
    deleteService: (id) => json<{ client: ClientProfile }>(`/services/${encodeURIComponent(id)}`, { method: "DELETE" }),
    createMaster: (input) => json<{ master: Master; client: ClientProfile }>("/masters", { method: "POST", body: input }),
    updateMaster: (id, input) => json<{ client: ClientProfile }>(`/masters/${encodeURIComponent(id)}`, { method: "PUT", body: input }),
    deleteMaster: (id) => json<{ client: ClientProfile }>(`/masters/${encodeURIComponent(id)}`, { method: "DELETE" }),
    saveSchedule: (input) => json<{ client: ClientProfile }>("/schedule", { method: "PUT", body: input }),
    availability: (date, serviceId, masterId, excludeId) =>
      json<Availability>(
        `/availability?date=${encodeURIComponent(date)}&serviceId=${encodeURIComponent(serviceId)}${
          masterId ? `&masterId=${encodeURIComponent(masterId)}` : ""
        }${excludeId ? `&exclude=${encodeURIComponent(excludeId)}` : ""}`,
      ),
    listBookings: (from, to) =>
      json<{ bookings: Booking[] }>(`/bookings?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),
    createBooking: (input) => json<{ booking: Booking }>("/bookings", { method: "POST", body: input }),
    updateBooking: (id, input) =>
      json<{ booking: Booking }>(`/bookings/${encodeURIComponent(id)}`, { method: "PATCH", body: input }),
    cancelBooking: (id) =>
      json<{ booking: Booking }>(`/bookings/${encodeURIComponent(id)}`, { method: "PATCH", body: { status: "cancelled" } }),
    manageLink: (id) =>
      json<{ token: string; expiresAt: string; path: string }>(`/bookings/${encodeURIComponent(id)}/manage-link`),
    notifications: () => json<Notifications>("/notifications"),
    markNotificationsSeen: () => json<{ ok: boolean; seenAt: string }>("/notifications/seen", { method: "POST" }),
    testNotification: () => json<{ ok: boolean }>("/notifications/test", { method: "POST" }),
  };
}

// --- Публичная онлайн-запись ----------------------------------------------

export interface PublicService {
  id: string;
  name: string;
  description: string;
  durationMinutes: number;
  price: number;
}

export interface PublicInfo {
  business: { id: string; name: string; contact: string; currency: string; timezone: string };
  enabled: boolean;
  services: PublicService[];
  masters: { id: string; name: string }[];
  booking: { today: string; lastDate: string; leadTimeMinutes: number; slotStepMinutes: number };
}

export interface PublicSlots {
  date: string;
  service: { id: string; name: string; durationMinutes: number; price: number };
  windows: TimeWindow[];
  slots: Slot[];
  masters: { id: string; name: string }[];
}

export interface PublicBooking {
  id: string;
  status: "active" | "cancelled";
  date: string;
  start: string;
  end: string;
  serviceId: string;
  serviceName: string;
  masterId: string;
  masterName: string;
  price: number;
  customerName: string;
  customerPhone: string;
  manageToken?: string;
  manageExpiresAt?: string;
}

export interface ManagedBooking {
  business: { id: string; name: string; contact: string; currency: string; timezone: string };
  booking: PublicBooking;
  masters: { id: string; name: string }[];
  limits: { today: string; lastDate: string };
}

export interface PublicBookingInput {
  serviceId: string;
  date: string;
  start: string;
  masterId?: string;
  customerName: string;
  customerPhone: string;
  comment: string;
  website: string;
}

export const publicApi = {
  info: (clientId: string) => request<PublicInfo>(`/api/public/${encodeURIComponent(clientId)}`),
  slots: (clientId: string, date: string, serviceId: string, masterId?: string) =>
    request<PublicSlots>(
      `/api/public/${encodeURIComponent(clientId)}/slots?date=${encodeURIComponent(date)}&serviceId=${encodeURIComponent(serviceId)}${
        masterId ? `&masterId=${encodeURIComponent(masterId)}` : ""
      }`,
    ),
  book: (clientId: string, input: PublicBookingInput) =>
    request<{ booking: PublicBooking }>(`/api/public/${encodeURIComponent(clientId)}/bookings`, {
      method: "POST",
      body: JSON.stringify(input),
    }),
  manage: (clientId: string, bookingId: string, token: string) =>
    request<ManagedBooking>(
      `/api/public/${encodeURIComponent(clientId)}/bookings/${encodeURIComponent(bookingId)}/manage?token=${encodeURIComponent(token)}`,
    ),
  reschedule: (clientId: string, bookingId: string, token: string, date: string, start: string, masterId?: string) =>
    request<{ booking: PublicBooking; message: string }>(
      `/api/public/${encodeURIComponent(clientId)}/bookings/${encodeURIComponent(bookingId)}/manage`,
      { method: "PATCH", body: JSON.stringify({ token, date, start, masterId }) },
    ),
  cancelManaged: (clientId: string, bookingId: string, token: string) =>
    request<{ booking: PublicBooking; message: string }>(
      `/api/public/${encodeURIComponent(clientId)}/bookings/${encodeURIComponent(bookingId)}/manage`,
      { method: "PATCH", body: JSON.stringify({ token, action: "cancel" }) },
    ),
};

export const api = {
  me: () => request<{ user: SessionUser | null }>("/api/auth/me"),
  login: (password: string, login?: string) =>
    request<{ user: SessionUser }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify(login ? { login, password } : { password }),
    }),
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

  // Клиенты — только администратор.
  listClients: () => request<{ clients: ClientSummary[] }>("/api/admin/clients"),
  createClient: (input: ClientFormInput) =>
    request<{ client: ClientProfile; summary: ClientSummary }>("/api/admin/clients", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  updateClient: (id: string, input: Partial<ClientFormInput>) =>
    request<ClientWorkspace>(`/api/admin/clients/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: JSON.stringify(input),
    }),
  deleteClient: (id: string) =>
    request<{ ok: boolean }>(`/api/admin/clients/${encodeURIComponent(id)}`, { method: "DELETE" }),
  resetClientPassword: (id: string, password: string) =>
    request<{ ok: boolean }>(`/api/admin/clients/${encodeURIComponent(id)}/password`, {
      method: "POST",
      body: JSON.stringify({ password }),
    }),
  adminWorkspace: (id: string) => workspace(`/api/admin/clients/${encodeURIComponent(id)}`),
  clientWorkspace: () => workspace("/api/client"),
};
