import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { env } from "./env.js";
import { writeFileAtomic } from "./atomic.js";
import {
  activeMasters,
  getClient,
  getMaster,
  getService,
  ValidationError,
  WEEKDAYS,
  type Client,
  type Master,
  type Service,
  type TimeWindow,
  type Weekday,
} from "./clients.js";

/**
 * Записи клиентов и сетка свободных окон.
 * Времена — местные для клиента (settings.timezone), даты — «ГГГГ-ММ-ДД».
 * Если у клиента заведены мастера, каждый мастер занимает своё время;
 * без мастеров работает один неявный мастер (старое поведение).
 */

export type BookingSource = "ai" | "panel" | "public";

export type BookingMessengerName = "telegram" | "vk" | "max";

/** Аккаунт человека в мессенджере: по нему бизнес может написать ему сам. */
export interface BookingMessenger {
  messenger: BookingMessengerName;
  externalUserId: string;
  name: string;
  username?: string;
}

export interface Booking {
  id: string;
  clientId: string;
  serviceId: string;
  /** Название услуги на момент записи: услугу можно переименовать или удалить. */
  serviceName: string;
  durationMinutes: number;
  price: number;
  date: string;
  start: string;
  end: string;
  /** Пусто — старый режим без мастеров. */
  masterId: string;
  masterName: string;
  customerName: string;
  customerPhone: string;
  /** Если запись создал ИИ в Telegram/ВК — аккаунт человека для быстрой связи. */
  customerMessenger?: BookingMessenger;
  comment: string;
  /** Откуда пришла запись: ИИ-секретарь, панель или публичная страница. */
  source: BookingSource;
  status: "active" | "cancelled";
  createdAt: string;
  updatedAt: string;
}

export interface BookingInput {
  serviceId?: unknown;
  date?: unknown;
  start?: unknown;
  masterId?: unknown;
  customerName?: unknown;
  customerPhone?: unknown;
  comment?: unknown;
  source?: unknown;
  status?: unknown;
}

/** Данные аккаунта передаёт только инструмент ИИ, не API панели или публичной страницы. */
export interface CreateBookingOptions {
  customerMessenger?: BookingMessenger;
}

function normalizeMessenger(value: BookingMessenger | undefined): BookingMessenger | undefined {
  if (!value) return undefined;
  const messenger = value.messenger;
  if (messenger !== "telegram" && messenger !== "vk" && messenger !== "max") return undefined;
  const externalUserId = String(value.externalUserId ?? "").trim();
  const name = String(value.name ?? "").trim();
  if (!externalUserId || !name) return undefined;
  const username = String(value.username ?? "").replace(/^@+/, "").trim();
  return {
    messenger,
    externalUserId: externalUserId.slice(0, 100),
    name: name.slice(0, 200),
    ...(username ? { username: username.slice(0, 100) } : {}),
  };
}

export interface Slot {
  start: string;
  end: string;
  /** Минуты от начала суток — удобно сортировать на странице. */
  minutes: number;
}

interface BookingsFile {
  version: 1;
  bookings: Booking[];
}

const bookingsPath = path.join(env.dataDir, "bookings.json");

/** Сколько последних прошедших записей показывать в карточке клиента. */
const RECENT_HISTORY = 4;

function load(): Booking[] {
  if (!fs.existsSync(bookingsPath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(bookingsPath, "utf8")) as Partial<BookingsFile>;
    if (!Array.isArray(parsed.bookings)) return [];
    return parsed.bookings.map((booking) => ({
      ...booking,
      masterId: booking.masterId ?? "",
      masterName: booking.masterName ?? "",
      source: booking.source === "panel" || booking.source === "public" ? booking.source : "ai",
    }));
  } catch {
    return [];
  }
}

function save(bookings: Booking[]): void {
  const toFile: BookingsFile = { version: 1, bookings };
  writeFileAtomic(bookingsPath, JSON.stringify(toFile, null, 2));
}

let cache: Booking[] | null = null;

function all(): Booking[] {
  if (!cache) cache = load();
  return cache;
}

function mutate(fn: (bookings: Booking[]) => void): void {
  const bookings = all();
  fn(bookings);
  save(bookings);
}

// --- Время -----------------------------------------------------------------

export function minutesOf(time: string): number {
  const [hours, minutes] = time.split(":").map(Number);
  return (hours ?? 0) * 60 + (minutes ?? 0);
}

export function timeOf(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return `${String(hours).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
}

export function addMinutes(time: string, minutes: number): string {
  return timeOf(minutesOf(time) + minutes);
}

export function isTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function dateParts(timeZone: string): { date: string; minutes: number } {
  const now = new Date();
  const dateFormatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const parts = Object.fromEntries(dateFormatter.formatToParts(now).map((part) => [part.type, part.value]));
  const date = `${parts.year}-${parts.month}-${parts.day}`;

  const timeFormatter = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const time = Object.fromEntries(timeFormatter.formatToParts(now).map((part) => [part.type, part.value]));
  return { date, minutes: Number(time.hour) * 60 + Number(time.minute) };
}

/** Сегодняшняя дата в часовом поясе клиента (не сервера). */
export function todayIn(client: Client): string {
  return dateParts(client.settings.timezone).date;
}

/** Текущее время в минутах от полуночи в часовом поясе клиента. */
export function nowIn(client: Client): number {
  return dateParts(client.settings.timezone).minutes;
}

export function shiftDate(date: string, days: number): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}

export function weekdayOf(date: string): Weekday {
  // 0 — воскресенье; WEEKDAYS начинается с понедельника.
  const index = new Date(`${date}T00:00:00Z`).getUTCDay();
  return WEEKDAYS[(index + 6) % 7]!.key;
}

/** Окна на дату с учётом исключений: выходной или особые часы. */
export function windowsFor(client: Client, date: string): TimeWindow[] {
  if (!isDate(date)) return [];
  const exception = client.exceptions.find((item) => item.date === date);
  if (exception) return exception.closed ? [] : exception.windows;
  const day = client.schedule[weekdayOf(date)];
  return day.enabled ? day.windows : [];
}

// --- Слоты -----------------------------------------------------------------

function overlaps(startA: number, endA: number, startB: number, endB: number): boolean {
  return startA < endB && startB < endA;
}

/** Все слоты сетки на дату для услуги: до фильтра занятости. */
export function gridSlots(client: Client, service: Service, date: string): Slot[] {
  const windows = windowsFor(client, date);
  const step = client.settings.slotStepMinutes;
  const duration = service.durationMinutes;
  const slots: Slot[] = [];
  const seen = new Set<string>();
  for (const window of windows) {
    const windowStart = minutesOf(window.start);
    const windowEnd = minutesOf(window.end);
    for (let start = windowStart; start + duration <= windowEnd; start += step) {
      const time = timeOf(start);
      if (seen.has(time)) continue;
      seen.add(time);
      slots.push({ start: time, end: timeOf(start + duration), minutes: start });
    }
  }
  return slots.sort((a, b) => a.minutes - b.minutes);
}

function activeBookingsOf(clientId: string, date: string): Booking[] {
  return all().filter((booking) => booking.clientId === clientId && booking.date === date && booking.status === "active");
}

function busyIntervals(clientId: string, date: string, masterId: string, excludeId?: string): { start: number; end: number }[] {
  return activeBookingsOf(clientId, date)
    .filter((booking) => booking.id !== excludeId && booking.masterId === masterId)
    .map((booking) => ({ start: minutesOf(booking.start), end: minutesOf(booking.end) }));
}

function withinHorizon(client: Client, date: string): boolean {
  const today = todayIn(client);
  return date >= today && date <= shiftDate(today, client.settings.horizonDays);
}

function tooSoon(client: Client, date: string, start: string): boolean {
  if (date !== todayIn(client)) return date < todayIn(client);
  return minutesOf(start) < nowIn(client) + client.settings.leadTimeMinutes;
}

/**
 * Свободный мастер на промежуток. `` — неявный мастер старого режима.
 * null — свободных нет.
 */
function freeMasterAt(
  client: Client,
  date: string,
  startMinutes: number,
  endMinutes: number,
  options: { preferred?: string; excludeId?: string } = {},
): { id: string; name: string } | null {
  const isFree = (masterId: string) =>
    !busyIntervals(client.id, date, masterId, options.excludeId).some((interval) =>
      overlaps(startMinutes, endMinutes, interval.start, interval.end),
    );

  if (client.masters.length === 0) {
    if (options.preferred) return null;
    return isFree("") ? { id: "", name: "" } : null;
  }

  const preferred = options.preferred;
  const candidates: Master[] = preferred
    ? activeMasters(client).filter((master) => master.id === preferred)
    : activeMasters(client);
  for (const master of candidates) {
    if (isFree(master.id)) return { id: master.id, name: master.name };
  }
  return null;
}

/** Свободные окна на дату: только они — то, что можно предложить человеку. */
export function freeSlots(client: Client, service: Service, date: string, masterId?: string, excludeId?: string): Slot[] {
  if (!isDate(date) || !withinHorizon(client, date) || date < todayIn(client)) return [];
  const preferred = masterId && client.masters.some((master) => master.id === masterId) ? masterId : undefined;
  return gridSlots(client, service, date).filter((slot) => {
    if (tooSoon(client, date, slot.start)) return false;
    return freeMasterAt(client, date, slot.minutes, slot.minutes + service.durationMinutes, { preferred, excludeId }) !== null;
  });
}

export function hasFreeSlots(client: Client, service: Service, date: string): boolean {
  return freeSlots(client, service, date).length > 0;
}

// --- Чтение записей --------------------------------------------------------

export function listBookings(
  clientId: string,
  options: { from?: string; to?: string; includeCancelled?: boolean } = {},
): Booking[] {
  const rows = all().filter((booking) => {
    if (booking.clientId !== clientId) return false;
    if (!options.includeCancelled && booking.status !== "active") return false;
    if (options.from && booking.date < options.from) return false;
    if (options.to && booking.date > options.to) return false;
    return true;
  });
  return rows.sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
}

export function getBooking(clientId: string, bookingId: string): Booking | undefined {
  return all().find((booking) => booking.id === bookingId && booking.clientId === clientId);
}

export function bookingStats(client: Client): { upcoming: number; next?: Booking; history: number; recent: Booking[] } {
  const today = todayIn(client);
  const now = nowIn(client);
  const rows = listBookings(client.id);
  const upcoming = rows.filter(
    (booking) => booking.date > today || (booking.date === today && minutesOf(booking.start) >= now),
  );
  const history = rows.filter(
    (booking) => booking.date < today || (booking.date === today && minutesOf(booking.start) < now),
  );
  return { upcoming: upcoming.length, next: upcoming[0], history: history.length, recent: history.slice(-RECENT_HISTORY).reverse() };
}

export function hasFutureBookings(clientId: string, serviceId: string): boolean {
  const client = getClient(clientId);
  if (!client) return false;
  const today = todayIn(client);
  const now = nowIn(client);
  return all().some(
    (booking) =>
      booking.clientId === clientId &&
      booking.serviceId === serviceId &&
      booking.status === "active" &&
      (booking.date > today || (booking.date === today && minutesOf(booking.start) >= now)),
  );
}

export function hasFutureBookingsForMaster(clientId: string, masterId: string): boolean {
  const client = getClient(clientId);
  if (!client) return false;
  const today = todayIn(client);
  const now = nowIn(client);
  return all().some(
    (booking) =>
      booking.clientId === clientId &&
      booking.masterId === masterId &&
      booking.status === "active" &&
      (booking.date > today || (booking.date === today && minutesOf(booking.start) >= now)),
  );
}

/** Первому мастеру отдаём старые записи без мастера, иначе они «висят» без владельца. */
export function assignOrphanBookings(clientId: string, master: Master): void {
  let changed = false;
  mutate((bookings) => {
    for (const booking of bookings) {
      if (booking.clientId === clientId && !booking.masterId) {
        booking.masterId = master.id;
        booking.masterName = master.name;
        changed = true;
      }
    }
  });
  if (!changed) return;
}

// --- Создание и изменение --------------------------------------------------

function cleanString(value: unknown, field: string, maxLength: number, required: boolean): string {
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

function availableDateHint(client: Client): string {
  return `Запись открыта с ${todayIn(client)} по ${shiftDate(todayIn(client), client.settings.horizonDays)}`;
}

export function createBooking(
  clientId: string,
  input: BookingInput,
  options: CreateBookingOptions = {},
): Booking {
  const client = getClient(clientId);
  if (!client) throw new ValidationError("Клиент не найден");

  const serviceId = cleanString(input.serviceId, "Услуга", 100, true);
  const service = getService(clientId, serviceId);
  if (!service) throw new ValidationError("Услуга не найдена");
  if (!service.active) throw new ValidationError(`Услуга «${service.name}» сейчас не оказывается`);

  const date = cleanString(input.date, "Дата", 10, true);
  if (!isDate(date)) throw new ValidationError("Дата — в формате ГГГГ-ММ-ДД");
  if (date < todayIn(client)) throw new ValidationError("Нельзя записать на прошедшую дату");
  if (!withinHorizon(client, date)) throw new ValidationError(availableDateHint(client));

  const start = cleanString(input.start, "Время", 5, true);
  if (!isTime(start)) throw new ValidationError("Время — в формате ЧЧ:ММ");
  if (tooSoon(client, date, start)) {
    throw new ValidationError(`Слишком поздно: запись возможна не раньше чем за ${client.settings.leadTimeMinutes} минут`);
  }

  const startMinutes = minutesOf(start);
  const endMinutes = startMinutes + service.durationMinutes;
  const window = windowsFor(client, date).find(
    (item) => startMinutes >= minutesOf(item.start) && endMinutes <= minutesOf(item.end),
  );
  if (!window) throw new ValidationError("Это время вне рабочих окон — выберите слот из расписания");
  if ((startMinutes - minutesOf(window.start)) % client.settings.slotStepMinutes !== 0) {
    throw new ValidationError("Время не попадает в сетку слотов — выберите свободное окно");
  }

  const preferred = cleanString(input.masterId, "Мастер", 100, false);
  if (preferred) {
    const master = getMaster(clientId, preferred);
    if (!master) throw new ValidationError("Мастер не найден");
    if (!master.active) throw new ValidationError("Этот мастер сейчас не принимает");
  }

  const master = freeMasterAt(client, date, startMinutes, endMinutes, { preferred: preferred || undefined });
  if (!master) {
    if (preferred) throw new ValidationError("У выбранного мастера это время занято");
    if (activeMasters(client).length > 0) throw new ValidationError("На это время все мастера заняты — выберите другое окно");
    throw new ValidationError("Это время уже занято — выберите другое окно");
  }

  const customerName = cleanString(input.customerName, "Имя клиента", 80, true);
  const customerPhone = cleanString(input.customerPhone, "Телефон", 40, true);
  if (customerPhone.replace(/\D/g, "").length < 3) throw new ValidationError("Телефон указан неверно");
  const comment = cleanString(input.comment, "Комментарий", 1_000, false);
  const source: BookingSource =
    input.source === "panel" || input.source === "public" ? input.source : "ai";
  const customerMessenger = normalizeMessenger(options.customerMessenger);

  const now = new Date().toISOString();
  const booking: Booking = {
    id: `bk-${randomBytes(4).toString("hex")}`,
    clientId,
    serviceId: service.id,
    serviceName: service.name,
    durationMinutes: service.durationMinutes,
    price: service.price,
    date,
    start,
    end: timeOf(endMinutes),
    masterId: master.id,
    masterName: master.name,
    customerName,
    customerPhone,
    ...(customerMessenger ? { customerMessenger } : {}),
    comment,
    source,
    status: "active",
    createdAt: now,
    updatedAt: now,
  };
  mutate((bookings) => bookings.push(booking));
  return booking;
}

/**
 * Полная правка записи: услуга, дата, время, мастер, имя, телефон, комментарий.
 * Перестановка проверяет окна и занятость заново, правка только контактов — нет.
 */
export function updateBooking(clientId: string, bookingId: string, input: BookingInput): Booking {
  const client = getClient(clientId);
  if (!client) throw new ValidationError("Клиент не найден");
  const existing = getBooking(clientId, bookingId);
  if (!existing) throw new ValidationError("Запись не найдена");
  if (input.status === "cancelled") return cancelBooking(clientId, bookingId);
  if (existing.status === "cancelled") throw new ValidationError("Отменённую запись нельзя изменить — создайте новую");

  const serviceId = input.serviceId === undefined ? existing.serviceId : cleanString(input.serviceId, "Услуга", 100, true);
  const service = getService(clientId, serviceId);
  if (!service) throw new ValidationError("Услуга не найдена");
  if (service.id !== existing.serviceId && !service.active) throw new ValidationError(`Услуга «${service.name}» сейчас не оказывается`);

  const date = input.date === undefined ? existing.date : cleanString(input.date, "Дата", 10, true);
  if (!isDate(date)) throw new ValidationError("Дата — в формате ГГГГ-ММ-ДД");
  const start = input.start === undefined ? existing.start : cleanString(input.start, "Время", 5, true);
  if (!isTime(start)) throw new ValidationError("Время — в формате ЧЧ:ММ");
  const masterId = input.masterId === undefined ? existing.masterId : cleanString(input.masterId, "Мастер", 100, false);

  const timeChanged = serviceId !== existing.serviceId || date !== existing.date || start !== existing.start || masterId !== existing.masterId;

  let resolvedMasterId = masterId;
  let resolvedMasterName = masterId ? getMaster(clientId, masterId)?.name ?? existing.masterName : "";

  if (timeChanged) {
    if (date < todayIn(client)) throw new ValidationError("Нельзя перенести запись на прошедшую дату");
    if (!withinHorizon(client, date)) throw new ValidationError(availableDateHint(client));
    if (tooSoon(client, date, start)) {
      throw new ValidationError(`Слишком поздно: запись возможна не раньше чем за ${client.settings.leadTimeMinutes} минут`);
    }
    const startMinutes = minutesOf(start);
    const endMinutes = startMinutes + service.durationMinutes;
    const window = windowsFor(client, date).find(
      (item) => startMinutes >= minutesOf(item.start) && endMinutes <= minutesOf(item.end),
    );
    if (!window) throw new ValidationError("Это время вне рабочих окон — выберите слот из расписания");
    if ((startMinutes - minutesOf(window.start)) % client.settings.slotStepMinutes !== 0) {
      throw new ValidationError("Время не попадает в сетку слотов — выберите свободное окно");
    }
    if (masterId) {
      const master = getMaster(clientId, masterId);
      if (!master || !master.active) throw new ValidationError("Мастер не найден или не принимает");
    }
    const free = freeMasterAt(client, date, startMinutes, endMinutes, {
      preferred: masterId || undefined,
      excludeId: bookingId,
    });
    if (!free) {
      if (masterId) throw new ValidationError("У выбранного мастера это время занято");
      throw new ValidationError("На это время все мастера заняты — выберите другое окно");
    }
    resolvedMasterId = free.id;
    resolvedMasterName = free.name;
  }

  const customerName = input.customerName === undefined ? existing.customerName : cleanString(input.customerName, "Имя клиента", 80, true);
  const customerPhone = input.customerPhone === undefined ? existing.customerPhone : cleanString(input.customerPhone, "Телефон", 40, true);
  if (customerPhone.replace(/\D/g, "").length < 3) throw new ValidationError("Телефон указан неверно");
  const comment = input.comment === undefined ? existing.comment : cleanString(input.comment, "Комментарий", 1_000, false);

  const startMinutes = minutesOf(start);
  const updated: Booking = {
    ...existing,
    serviceId: service.id,
    serviceName: service.name,
    durationMinutes: service.durationMinutes,
    price: service.price,
    date,
    start,
    end: timeOf(startMinutes + service.durationMinutes),
    masterId: resolvedMasterId,
    masterName: resolvedMasterName,
    customerName,
    customerPhone,
    comment,
    updatedAt: new Date().toISOString(),
  };

  mutate((bookings) => {
    const index = bookings.findIndex((item) => item.id === bookingId && item.clientId === clientId);
    if (index >= 0) bookings[index] = updated;
  });
  return updated;
}

export function cancelBooking(clientId: string, bookingId: string): Booking {
  const booking = getBooking(clientId, bookingId);
  if (!booking) throw new ValidationError("Запись не найдена");
  if (booking.status === "cancelled") return booking;
  const updated: Booking = { ...booking, status: "cancelled", updatedAt: new Date().toISOString() };
  mutate((bookings) => {
    const index = bookings.findIndex((item) => item.id === bookingId && item.clientId === clientId);
    if (index >= 0) bookings[index] = updated;
  });
  return updated;
}

/** Удаляет все записи клиента — вызывается вместе с удалением клиента. */
export function removeClientBookings(clientId: string): void {
  mutate((bookings) => {
    for (let index = bookings.length - 1; index >= 0; index -= 1) {
      if (bookings[index]!.clientId === clientId) bookings.splice(index, 1);
    }
  });
}
