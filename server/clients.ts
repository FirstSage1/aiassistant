import fs from "node:fs";
import path from "node:path";
import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { env } from "./env.js";
import { writeFileAtomic } from "./atomic.js";

/**
 * Клиенты — самостоятельные бизнесы, которые пользуются ИИ-секретарём.
 * У каждого свой вход, свои услуги, своё расписание и свои записи.
 * Администратор видит и правит всё то же самое через /api/admin/clients/:id.
 */

export type Weekday = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";

export const WEEKDAYS: readonly { key: Weekday; label: string; short: string }[] = [
  { key: "mon", label: "Понедельник", short: "Пн" },
  { key: "tue", label: "Вторник", short: "Вт" },
  { key: "wed", label: "Среда", short: "Ср" },
  { key: "thu", label: "Четверг", short: "Чт" },
  { key: "fri", label: "Пятница", short: "Пт" },
  { key: "sat", label: "Суббота", short: "Сб" },
  { key: "sun", label: "Воскресенье", short: "Вс" },
];

export interface TimeWindow {
  /** Начало окна, «ЧЧ:ММ» по местному времени клиента. */
  start: string;
  /** Конец окна, «ЧЧ:ММ». Запись должна закончиться до него. */
  end: string;
}

export interface DaySchedule {
  enabled: boolean;
  windows: TimeWindow[];
}

export type WeeklySchedule = Record<Weekday, DaySchedule>;

export interface Service {
  id: string;
  name: string;
  description: string;
  durationMinutes: number;
  /** Цена в валюте клиента; 0 — бесплатно. */
  price: number;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Мастер (сотрудник), который принимает записи. Все мастера оказывают все услуги. */
export interface Master {
  id: string;
  name: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Исключение на конкретную дату: выходной или особые окна. */
export interface DateException {
  /** «ГГГГ-ММ-ДД» по часовому поясу клиента. */
  date: string;
  /** true — выходной, записи нет; false — работаем по windows. */
  closed: boolean;
  /** Окна на эту дату вместо недельного расписания. */
  windows: TimeWindow[];
  note: string;
}

export interface ClientSettings {
  /** Шаг сетки слотов, минуты: 15, 30 или 60. */
  slotStepMinutes: number;
  /** За сколько минут до начала ещё можно записаться. */
  leadTimeMinutes: number;
  /** На сколько дней вперёд открыта запись. */
  horizonDays: number;
  /** Часовой пояс расписания, IANA. */
  timezone: string;
  /** Знак валюты в ценах, например ₽. */
  currency: string;
  /** Уведомлять владельца о новых записях. */
  notifyOnBooking: boolean;
  /** Telegram chat_id владельца; уведомления идут через бота его агента. */
  telegramChatId: string;
}

export interface Client {
  id: string;
  /** Название бизнеса: «Салон Ромашка». */
  name: string;
  /** Имя владельца: как обращаться. */
  ownerName: string;
  login: string;
  passwordHash: string;
  /** Телефон, почта или мессенджер для связи. */
  contact: string;
  note: string;
  active: boolean;
  settings: ClientSettings;
  schedule: WeeklySchedule;
  /** Пусто — один неявный мастер: на одно время только одна запись. */
  masters: Master[];
  exceptions: DateException[];
  services: Service[];
  /** Когда владелец последний раз смотрел новые записи. */
  notificationsSeenAt: string;
  createdAt: string;
  updatedAt: string;
}

/** Клиент без хеша пароля: только это уходит в браузер и в ответы API. */
export interface PublicClient extends Omit<Client, "passwordHash"> {}

export interface ClientInput {
  name?: unknown;
  ownerName?: unknown;
  login?: unknown;
  password?: unknown;
  contact?: unknown;
  note?: unknown;
  active?: unknown;
}

export interface ProfileInput {
  name?: unknown;
  ownerName?: unknown;
  login?: unknown;
  contact?: unknown;
  note?: unknown;
  active?: unknown;
}

export interface ScheduleInput {
  schedule: WeeklySchedule;
  settings: ClientSettings;
  exceptions: DateException[];
}

export interface MasterInput {
  name?: unknown;
  active?: unknown;
}

export class ValidationError extends Error {}

interface ClientsFile {
  version: 1;
  clients: Client[];
}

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

const registryPath = path.join(env.dataDir, "clients.json");

const TRANSLIT: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "y",
  к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f",
  х: "h", ц: "c", ч: "ch", ш: "sh", щ: "sch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
};

export function slugify(value: string, fallback = "client"): string {
  const base = value
    .toLowerCase()
    .split("")
    .map((char) => TRANSLIT[char] ?? (char.match(/[a-z0-9]/) ? char : "-"))
    .join("")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 24);
  return base || fallback;
}

export function defaultSchedule(): WeeklySchedule {
  const day = (enabled: boolean): DaySchedule => ({
    enabled,
    windows: enabled ? [{ start: "09:00", end: "18:00" }] : [{ start: "10:00", end: "16:00" }],
  });
  return {
    mon: day(true),
    tue: day(true),
    wed: day(true),
    thu: day(true),
    fri: day(true),
    sat: day(false),
    sun: day(false),
  };
}

export function defaultSettings(): ClientSettings {
  return {
    slotStepMinutes: 30,
    leadTimeMinutes: 60,
    horizonDays: 60,
    timezone: "Europe/Moscow",
    currency: "₽",
    notifyOnBooking: true,
    telegramChatId: "",
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

/** Читает расписание из файла, подставляя умолчания для новых полей. */
function readSchedule(value: unknown): WeeklySchedule {
  const fallback = defaultSchedule();
  if (!isRecord(value)) return fallback;
  const result = {} as WeeklySchedule;
  for (const { key } of WEEKDAYS) {
    const rawDay = value[key];
    if (!isRecord(rawDay)) {
      result[key] = fallback[key];
      continue;
    }
    const windows = Array.isArray(rawDay.windows)
      ? rawDay.windows
          .filter(isRecord)
          .map((window) => ({ start: asString(window.start), end: asString(window.end) }))
          .filter((window) => isTime(window.start) && isTime(window.end) && window.end > window.start)
      : [];
    result[key] = { enabled: rawDay.enabled === true, windows: windows.length > 0 ? windows : fallback[key].windows };
  }
  return result;
}

function readSettings(value: unknown): ClientSettings {
  const fallback = defaultSettings();
  if (!isRecord(value)) return fallback;
  return {
    slotStepMinutes: [15, 30, 60].includes(Number(value.slotStepMinutes)) ? Number(value.slotStepMinutes) : fallback.slotStepMinutes,
    leadTimeMinutes: Number.isFinite(Number(value.leadTimeMinutes)) ? Math.max(0, Math.min(10_080, Number(value.leadTimeMinutes))) : fallback.leadTimeMinutes,
    horizonDays: Number.isFinite(Number(value.horizonDays)) ? Math.max(1, Math.min(365, Number(value.horizonDays))) : fallback.horizonDays,
    timezone: TIMEZONES.includes(asString(value.timezone)) ? asString(value.timezone) : fallback.timezone,
    currency: asString(value.currency, fallback.currency).slice(0, 4) || fallback.currency,
    notifyOnBooking: value.notifyOnBooking !== false,
    telegramChatId: asString(value.telegramChatId).slice(0, 64),
  };
}

function isDateValue(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function readMasters(value: unknown): Master[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(isRecord)
    .map((master) => ({
      id: asString(master.id),
      name: asString(master.name),
      active: master.active !== false,
      createdAt: asString(master.createdAt),
      updatedAt: asString(master.updatedAt),
    }))
    .filter((master) => master.id && master.name)
    .slice(0, 50);
}

function readExceptions(value: unknown): DateException[] {
  if (!Array.isArray(value)) return [];
  const result: DateException[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    if (!isRecord(raw)) continue;
    const date = asString(raw.date);
    if (!isDateValue(date) || seen.has(date)) continue;
    const windows = Array.isArray(raw.windows)
      ? raw.windows
          .filter(isRecord)
          .map((window) => ({ start: asString(window.start), end: asString(window.end) }))
          .filter((window) => isTime(window.start) && isTime(window.end) && window.end > window.start)
      : [];
    const closed = raw.closed === true;
    if (!closed && windows.length === 0) continue;
    seen.add(date);
    result.push({ date, closed, windows: closed ? [] : windows, note: asString(raw.note).slice(0, 200) });
  }
  return result.sort((a, b) => a.date.localeCompare(b.date));
}

function load(): Client[] {
  if (!fs.existsSync(registryPath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(registryPath, "utf8")) as Partial<ClientsFile>;
    const clients = Array.isArray(parsed.clients) ? parsed.clients : [];
    // Карточки, записанные раньше, читаются как есть: недостающие поля берут умолчания.
    return clients.map((client) => ({
      ...client,
      ownerName: client.ownerName ?? "",
      contact: client.contact ?? "",
      note: client.note ?? "",
      active: client.active !== false,
      settings: readSettings(client.settings),
      schedule: readSchedule(client.schedule),
      masters: readMasters(client.masters),
      exceptions: readExceptions(client.exceptions),
      services: Array.isArray(client.services) ? client.services : [],
      notificationsSeenAt: client.notificationsSeenAt ?? client.createdAt ?? "",
    }));
  } catch {
    return [];
  }
}

function save(clients: Client[]): void {
  const toFile: ClientsFile = { version: 1, clients };
  writeFileAtomic(registryPath, JSON.stringify(toFile, null, 2));
}

let cache: Client[] | null = null;

function all(): Client[] {
  if (!cache) cache = load();
  return cache;
}

function mutate(fn: (clients: Client[]) => void): void {
  const clients = all();
  fn(clients);
  save(clients);
}

export function listClients(): Client[] {
  return [...all()].sort((a, b) => a.name.localeCompare(b.name, "ru") || a.createdAt.localeCompare(b.createdAt));
}

export function getClient(id: string): Client | undefined {
  return all().find((client) => client.id === id);
}

export function getClientByLogin(login: string): Client | undefined {
  const normalized = login.trim().toLowerCase();
  return all().find((client) => client.login.toLowerCase() === normalized);
}

export type ClientStats = {
  upcomingBookings: number;
  nextBooking?: { date: string; start: string; customerName: string; serviceName: string };
};

/** Публичная карточка клиента: услуги по порядку, без хеша пароля. */
export function publicClient(client: Client): PublicClient {
  const { passwordHash: _passwordHash, ...rest } = client;
  return {
    ...rest,
    services: [...rest.services].sort((a, b) => a.name.localeCompare(b.name, "ru")),
  };
}

// --- Пароли ----------------------------------------------------------------

const PASSWORD_MIN = 6;
const PASSWORD_MAX = 200;

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [kind, saltHex, hashHex] = stored.split("$");
  if (kind !== "scrypt" || !saltHex || !hashHex) return false;
  try {
    const expected = Buffer.from(hashHex, "hex");
    const actual = scryptSync(password, Buffer.from(saltHex, "hex"), expected.length);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

export function authenticateClient(login: string, password: string): Client | null {
  const client = getClientByLogin(login);
  if (!client || !client.active) return null;
  return verifyPassword(password, client.passwordHash) ? client : null;
}

// --- Проверки --------------------------------------------------------------

function isTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function cleanString(value: unknown, field: string, maxLength: number, required = false): string {
  if (value === undefined || value === null) {
    if (required) throw new ValidationError(`Поле «${field}» обязательно`);
    return "";
  }
  if (typeof value !== "string") throw new ValidationError(`Поле «${field}» должно быть строкой`);
  const trimmed = value.trim();
  if (required && trimmed.length === 0) throw new ValidationError(`Поле «${field}» не может быть пустым`);
  if (trimmed.length > maxLength) throw new ValidationError(`Поле «${field}» длиннее ${maxLength} знаков`);
  return trimmed;
}

function cleanLogin(value: unknown, required = true): string {
  const login = cleanString(value, "Логин", 64, required).toLowerCase();
  if (!login) return "";
  if (!/^[a-z0-9][a-z0-9._@+-]{2,63}$/.test(login)) {
    throw new ValidationError("Логин: 3–64 символа, латиница, цифры и . _ @ + - (без пробелов)");
  }
  if (login === "admin" || login === "administrator") {
    throw new ValidationError("Этот логин занят: выберите другой");
  }
  return login;
}

function cleanPassword(value: unknown, required: boolean): string {
  if (value === undefined || value === null || value === "") {
    if (required) throw new ValidationError("Пароль обязателен");
    return "";
  }
  if (typeof value !== "string") throw new ValidationError("Пароль должен быть строкой");
  if (value.length < PASSWORD_MIN) throw new ValidationError(`Пароль короче ${PASSWORD_MIN} символов`);
  if (value.length > PASSWORD_MAX) throw new ValidationError(`Пароль длиннее ${PASSWORD_MAX} символов`);
  return value;
}

function loginTaken(login: string, exceptId?: string): boolean {
  return all().some((client) => client.id !== exceptId && client.login.toLowerCase() === login);
}

function cleanActive(value: unknown, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  return value !== false;
}

function newId(name: string): string {
  const existing = new Set(all().map((client) => client.id));
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const suffix = randomBytes(2).toString("hex");
    const candidate = `${slugify(name)}-${suffix}`;
    if (!existing.has(candidate)) return candidate;
  }
  return `client-${randomUUID().slice(0, 8)}`;
}

// --- Изменения -------------------------------------------------------------

export function createClient(input: ClientInput): Client {
  const name = cleanString(input.name, "Название бизнеса", 80, true);
  const login = cleanLogin(input.login);
  if (loginTaken(login)) throw new ValidationError("Такой логин уже занят — выберите другой");
  const password = cleanPassword(input.password, true);
  const now = new Date().toISOString();
  const client: Client = {
    id: newId(name),
    name,
    ownerName: cleanString(input.ownerName, "Имя владельца", 80),
    login,
    passwordHash: hashPassword(password),
    contact: cleanString(input.contact, "Контакт", 200),
    note: cleanString(input.note, "Заметка", 1_000),
    active: input.active !== false,
    settings: defaultSettings(),
    schedule: defaultSchedule(),
    masters: [],
    exceptions: [],
    services: [],
    notificationsSeenAt: now,
    createdAt: now,
    updatedAt: now,
  };
  mutate((clients) => clients.push(client));
  return client;
}

export function updateClient(id: string, input: ProfileInput): Client {
  const existing = getClient(id);
  if (!existing) throw new ValidationError("Клиент не найден");
  const login = input.login === undefined ? existing.login : cleanLogin(input.login);
  if (loginTaken(login, id)) throw new ValidationError("Такой логин уже занят — выберите другой");
  const updated: Client = {
    ...existing,
    name: input.name === undefined ? existing.name : cleanString(input.name, "Название бизнеса", 80, true),
    ownerName: input.ownerName === undefined ? existing.ownerName : cleanString(input.ownerName, "Имя владельца", 80),
    login,
    contact: input.contact === undefined ? existing.contact : cleanString(input.contact, "Контакт", 200),
    note: input.note === undefined ? existing.note : cleanString(input.note, "Заметка", 1_000),
    active: input.active === undefined ? existing.active : cleanActive(input.active, existing.active),
    updatedAt: new Date().toISOString(),
  };
  mutate((clients) => {
    const index = clients.findIndex((client) => client.id === id);
    if (index >= 0) clients[index] = updated;
  });
  return updated;
}

export function setClientPassword(id: string, password: unknown): Client {
  const existing = getClient(id);
  if (!existing) throw new ValidationError("Клиент не найден");
  const clean = cleanPassword(password, true);
  const updated: Client = { ...existing, passwordHash: hashPassword(clean), updatedAt: new Date().toISOString() };
  mutate((clients) => {
    const index = clients.findIndex((client) => client.id === id);
    if (index >= 0) clients[index] = updated;
  });
  return updated;
}

export function changeClientPassword(id: string, current: unknown, next: unknown): Client {
  const existing = getClient(id);
  if (!existing) throw new ValidationError("Клиент не найден");
  const currentPassword = typeof current === "string" ? current : "";
  if (!verifyPassword(currentPassword, existing.passwordHash)) throw new ValidationError("Текущий пароль неверный");
  return setClientPassword(id, next);
}

export function deleteClient(id: string): boolean {
  const existing = getClient(id);
  if (!existing) return false;
  mutate((clients) => {
    const index = clients.findIndex((client) => client.id === id);
    if (index >= 0) clients.splice(index, 1);
  });
  return true;
}

// --- Расписание ------------------------------------------------------------

function parseWindows(rawWindows: unknown, label: string, required: boolean): TimeWindow[] {
  const windows: TimeWindow[] = [];
  if (!Array.isArray(rawWindows)) {
    if (required) throw new ValidationError(`${label}: добавьте хотя бы одно окно`);
    return windows;
  }
  for (const rawWindow of rawWindows) {
    if (!isRecord(rawWindow)) throw new ValidationError(`${label}: окно заполнено неверно`);
    const start = cleanString(rawWindow.start, "Начало окна", 5, true);
    const end = cleanString(rawWindow.end, "Конец окна", 5, true);
    if (!isTime(start) || !isTime(end)) throw new ValidationError(`${label}: время в формате ЧЧ:ММ`);
    if (end <= start) throw new ValidationError(`${label}: конец окна должен быть позже начала`);
    windows.push({ start, end });
  }
  windows.sort((a, b) => a.start.localeCompare(b.start));
  for (let index = 1; index < windows.length; index += 1) {
    if (windows[index]!.start < windows[index - 1]!.end) throw new ValidationError(`${label}: окна пересекаются`);
  }
  if (required && windows.length === 0) throw new ValidationError(`${label}: добавьте хотя бы одно окно`);
  return windows;
}

export function normalizeExceptions(value: unknown): DateException[] {
  if (!Array.isArray(value)) throw new ValidationError("Исключения переданы неверно");
  if (value.length > 366) throw new ValidationError("Слишком много исключений — не больше 366");
  const result: DateException[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    if (!isRecord(raw)) throw new ValidationError("Исключение заполнено неверно");
    const date = cleanString(raw.date, "Дата исключения", 10, true);
    if (!isDateValue(date)) throw new ValidationError("Дата исключения — в формате ГГГГ-ММ-ДД");
    if (seen.has(date)) throw new ValidationError(`Дата ${date} указана дважды`);
    seen.add(date);
    const closed = raw.closed === true;
    const note = cleanString(raw.note, "Заметка к исключению", 200);
    const windows = closed ? [] : parseWindows(raw.windows, `Исключение ${date}`, true);
    result.push({ date, closed, windows, note });
  }
  return result.sort((a, b) => a.date.localeCompare(b.date));
}

export function normalizeScheduleInput(input: unknown, existingExceptions: DateException[] = []): ScheduleInput {
  if (!isRecord(input)) throw new ValidationError("Расписание не передано");
  const rawSchedule = input.schedule;
  if (!isRecord(rawSchedule)) throw new ValidationError("Расписание не передано");

  const schedule = {} as WeeklySchedule;
  for (const { key, label } of WEEKDAYS) {
    const rawDay = rawSchedule[key];
    if (!isRecord(rawDay)) throw new ValidationError(`Нет дня «${label}» в расписании`);
    const enabled = rawDay.enabled === true;
    const windows = parseWindows(rawDay.windows, `День «${label}»`, enabled);
    schedule[key] = { enabled, windows };
  }

  const rawSettings = isRecord(input.settings) ? input.settings : {};
  const step = Number(rawSettings.slotStepMinutes);
  if (![15, 30, 60].includes(step)) throw new ValidationError("Шаг слотов — 15, 30 или 60 минут");
  const lead = Number(rawSettings.leadTimeMinutes);
  if (!Number.isInteger(lead) || lead < 0 || lead > 10_080) throw new ValidationError("Время до записи — целое число минут от 0 до 10080");
  const horizon = Number(rawSettings.horizonDays);
  if (!Number.isInteger(horizon) || horizon < 1 || horizon > 365) throw new ValidationError("Горизонт записи — целое число дней от 1 до 365");
  const timezone = cleanString(rawSettings.timezone, "Часовой пояс", 40, true);
  if (!TIMEZONES.includes(timezone)) throw new ValidationError("Неизвестный часовой пояс");
  const currency = cleanString(rawSettings.currency, "Валюта", 4, true);
  if (!currency) throw new ValidationError("Укажите знак валюты");
  const telegramChatId = cleanString(rawSettings.telegramChatId, "Telegram chat_id", 64);
  if (telegramChatId && !/^@?[A-Za-z0-9_-]{1,64}$/.test(telegramChatId)) {
    throw new ValidationError("Telegram chat_id: цифры, @ или минус в начале");
  }

  return {
    schedule,
    settings: {
      slotStepMinutes: step,
      leadTimeMinutes: lead,
      horizonDays: horizon,
      timezone,
      currency,
      notifyOnBooking: rawSettings.notifyOnBooking !== false,
      telegramChatId,
    },
    exceptions: input.exceptions === undefined ? existingExceptions : normalizeExceptions(input.exceptions),
  };
}

export function saveSchedule(id: string, input: unknown): Client {
  const existing = getClient(id);
  if (!existing) throw new ValidationError("Клиент не найден");
  const { schedule, settings, exceptions } = normalizeScheduleInput(input, existing.exceptions);
  const updated: Client = { ...existing, schedule, settings, exceptions, updatedAt: new Date().toISOString() };
  mutate((clients) => {
    const index = clients.findIndex((client) => client.id === id);
    if (index >= 0) clients[index] = updated;
  });
  return updated;
}

// --- Услуги ----------------------------------------------------------------

export interface ServiceInput {
  name?: unknown;
  description?: unknown;
  durationMinutes?: unknown;
  price?: unknown;
  active?: unknown;
}

export function normalizeServiceInput(input: ServiceInput, existing?: Service): Omit<Service, "id" | "createdAt" | "updatedAt"> {
  const name = cleanString(input.name, "Название услуги", 80, true);
  const description = cleanString(input.description, "Описание услуги", 500);
  const duration = Number(input.durationMinutes);
  if (!Number.isInteger(duration) || duration < 5 || duration > 600) {
    throw new ValidationError("Длительность услуги — целое число минут от 5 до 600");
  }
  const price = Number(input.price ?? 0);
  if (!Number.isFinite(price) || price < 0 || price > 1_000_000_000) {
    throw new ValidationError("Цена — число от 0 и больше");
  }
  const active = input.active === undefined ? existing?.active ?? true : input.active !== false;
  return { name, description, durationMinutes: duration, price, active };
}

export function createService(clientId: string, input: ServiceInput): { client: Client; service: Service } {
  const existing = getClient(clientId);
  if (!existing) throw new ValidationError("Клиент не найден");
  const normalized = normalizeServiceInput(input);
  const now = new Date().toISOString();
  const service: Service = {
    id: `svc-${randomBytes(3).toString("hex")}`,
    ...normalized,
    createdAt: now,
    updatedAt: now,
  };
  const updated: Client = { ...existing, services: [...existing.services, service], updatedAt: now };
  mutate((clients) => {
    const index = clients.findIndex((client) => client.id === clientId);
    if (index >= 0) clients[index] = updated;
  });
  return { client: updated, service };
}

export function updateService(clientId: string, serviceId: string, input: ServiceInput): Client {
  const existing = getClient(clientId);
  if (!existing) throw new ValidationError("Клиент не найден");
  const service = existing.services.find((item) => item.id === serviceId);
  if (!service) throw new ValidationError("Услуга не найдена");
  const normalized = normalizeServiceInput(input, service);
  const updatedService: Service = { ...service, ...normalized, updatedAt: new Date().toISOString() };
  const updated: Client = {
    ...existing,
    services: existing.services.map((item) => (item.id === serviceId ? updatedService : item)),
    updatedAt: updatedService.updatedAt,
  };
  mutate((clients) => {
    const index = clients.findIndex((client) => client.id === clientId);
    if (index >= 0) clients[index] = updated;
  });
  return updated;
}

/** Удаляет услугу. Если на неё есть будущие записи, запись останется со снимком названия. */
export function deleteService(clientId: string, serviceId: string, hasFutureBookings: boolean): Client {
  const existing = getClient(clientId);
  if (!existing) throw new ValidationError("Клиент не найден");
  if (!existing.services.some((item) => item.id === serviceId)) throw new ValidationError("Услуга не найдена");
  if (hasFutureBookings) {
    throw new ValidationError("На эту услугу есть будущие записи — сначала отмените их или выключите услугу");
  }
  const updated: Client = {
    ...existing,
    services: existing.services.filter((item) => item.id !== serviceId),
    updatedAt: new Date().toISOString(),
  };
  mutate((clients) => {
    const index = clients.findIndex((client) => client.id === clientId);
    if (index >= 0) clients[index] = updated;
  });
  return updated;
}

export function getService(clientId: string, serviceId: string): Service | undefined {
  return getClient(clientId)?.services.find((service) => service.id === serviceId);
}

// --- Мастера ---------------------------------------------------------------

export function activeMasters(client: Client): Master[] {
  return client.masters.filter((master) => master.active);
}

export function getMaster(clientId: string, masterId: string): Master | undefined {
  return getClient(clientId)?.masters.find((master) => master.id === masterId);
}

export function createMaster(clientId: string, input: MasterInput): { client: Client; master: Master } {
  const existing = getClient(clientId);
  if (!existing) throw new ValidationError("Клиент не найден");
  if (existing.masters.length >= 20) throw new ValidationError("Мастеров уже 20 — больше не поддерживается");
  const name = cleanString(input.name, "Имя мастера", 80, true);
  const now = new Date().toISOString();
  const master: Master = {
    id: `mst-${randomBytes(3).toString("hex")}`,
    name,
    active: input.active !== false,
    createdAt: now,
    updatedAt: now,
  };
  const updated: Client = { ...existing, masters: [...existing.masters, master], updatedAt: now };
  mutate((clients) => {
    const index = clients.findIndex((client) => client.id === clientId);
    if (index >= 0) clients[index] = updated;
  });
  return { client: updated, master };
}

export function updateMaster(clientId: string, masterId: string, input: MasterInput): Client {
  const existing = getClient(clientId);
  if (!existing) throw new ValidationError("Клиент не найден");
  const master = existing.masters.find((item) => item.id === masterId);
  if (!master) throw new ValidationError("Мастер не найден");
  const updatedMaster: Master = {
    ...master,
    name: input.name === undefined ? master.name : cleanString(input.name, "Имя мастера", 80, true),
    active: input.active === undefined ? master.active : input.active !== false,
    updatedAt: new Date().toISOString(),
  };
  const updated: Client = {
    ...existing,
    masters: existing.masters.map((item) => (item.id === masterId ? updatedMaster : item)),
    updatedAt: updatedMaster.updatedAt,
  };
  mutate((clients) => {
    const index = clients.findIndex((client) => client.id === clientId);
    if (index >= 0) clients[index] = updated;
  });
  return updated;
}

/** Мастера с будущими записями не удаляем: сначала их нужно перенести или отменить. */
export function deleteMaster(clientId: string, masterId: string, hasFutureBookings: boolean): Client {
  const existing = getClient(clientId);
  if (!existing) throw new ValidationError("Клиент не найден");
  if (!existing.masters.some((item) => item.id === masterId)) throw new ValidationError("Мастер не найден");
  if (hasFutureBookings) {
    throw new ValidationError("У мастера есть будущие записи — сначала перенесите или отмените их");
  }
  const updated: Client = {
    ...existing,
    masters: existing.masters.filter((item) => item.id !== masterId),
    updatedAt: new Date().toISOString(),
  };
  mutate((clients) => {
    const index = clients.findIndex((client) => client.id === clientId);
    if (index >= 0) clients[index] = updated;
  });
  return updated;
}

export function markNotificationsSeen(clientId: string): Client {
  const existing = getClient(clientId);
  if (!existing) throw new ValidationError("Клиент не найден");
  const updated: Client = { ...existing, notificationsSeenAt: new Date().toISOString() };
  mutate((clients) => {
    const index = clients.findIndex((client) => client.id === clientId);
    if (index >= 0) clients[index] = updated;
  });
  return updated;
}
