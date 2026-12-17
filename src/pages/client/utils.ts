/** Мелочи панели клиента: даты в часовом поясе бизнеса, деньги, подписи. */

import type { BookingMessenger } from "../../api";

export function todayIn(timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date());
    const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    return `${map.year}-${map.month}-${map.day}`;
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function shiftDate(date: string, days: number): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}

const WEEKDAY_NAMES = ["воскресенье", "понедельник", "вторник", "среда", "четверг", "пятница", "суббота"];
const MONTHS = [
  "января", "февраля", "марта", "апреля", "мая", "июня",
  "июля", "августа", "сентября", "октября", "ноября", "декабря",
];

export function formatDateRu(date: string): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return date;
  return `${parsed.getUTCDate()} ${MONTHS[parsed.getUTCMonth()]} ${parsed.getUTCFullYear()}`;
}

export function formatDateShort(date: string): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return date;
  return `${String(parsed.getUTCDate()).padStart(2, "0")}.${String(parsed.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function weekdayRu(date: string): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return "";
  return WEEKDAY_NAMES[parsed.getUTCDay()] ?? "";
}

export function isToday(date: string, timeZone: string): boolean {
  return date === todayIn(timeZone);
}

export function money(value: number, currency: string): string {
  if (!value) return "бесплатно";
  return `${value.toLocaleString("ru-RU")} ${currency}`;
}

export function durationLabel(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} мин`;
  if (rest === 0) return `${hours} ч`;
  return `${hours} ч ${rest} мин`;
}

export function plural(count: number, one: string, few: string, many: string): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return few;
  return many;
}

export const SOURCE_LABELS: Record<string, string> = {
  ai: "ИИ-секретарь",
  panel: "Вручную",
  public: "Онлайн-запись",
};

export function sourceLabel(source: string): string {
  return SOURCE_LABELS[source] ?? source;
}

/** Подпись аккаунта мессенджера рядом с телефоном посетителя. */
export function messengerAccountLabel(account: BookingMessenger): string {
  if (account.messenger === "telegram") {
    return account.username ? `Telegram: @${account.username}` : `Telegram: ${account.name}`;
  }
  if (account.messenger === "vk") return `VK: ${account.name}`;
  return `MAX: ${account.name}`;
}

/** Ссылка, открывающая диалог с посетителем в его мессенджере. */
export function messengerAccountUrl(account: BookingMessenger): string {
  const externalId = encodeURIComponent(account.externalUserId);
  if (account.messenger === "telegram") {
    return account.username
      ? `https://t.me/${encodeURIComponent(account.username)}`
      : `tg://user?id=${externalId}`;
  }
  if (account.messenger === "vk") return `https://vk.com/write${externalId}`;
  return "";
}
