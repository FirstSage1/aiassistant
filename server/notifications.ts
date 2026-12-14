import { env } from "./env.js";
import { listAgents } from "./agents.js";
import type { Booking } from "./bookings.js";
import type { Client } from "./clients.js";

/**
 * Уведомления владельцу о новой записи.
 * В панели они видны как счётчик новых записей, а в Telegram уходят через бота
 * любого агента этого клиента — отдельный бот для уведомлений не нужен.
 */

export interface NotifyResult {
  ok: boolean;
  message?: string;
}

export function bookingSourceLabel(booking: Booking): string {
  if (booking.source === "public") return "онлайн-запись";
  if (booking.source === "panel") return "панель";
  return "ИИ-секретарь";
}

export function bookingNotifyText(client: Client, booking: Booking): string {
  const master = booking.masterName ? `\nМастер: ${booking.masterName}` : "";
  const price = booking.price > 0 ? ` · ${booking.price} ${client.settings.currency}` : "";
  return [
    `Новая запись — ${client.name}`,
    `${booking.date} в ${booking.start} (${booking.serviceName}${price})${master}`,
    `${booking.customerName}, ${booking.customerPhone}`,
    `Источник: ${bookingSourceLabel(booking)}`,
  ].join("\n");
}

export async function sendTelegramToOwner(client: Client, text: string): Promise<NotifyResult> {
  const chatId = client.settings.telegramChatId.trim();
  if (!chatId) return { ok: false, message: "Не указан Telegram chat_id" };
  const agent = listAgents().find((item) => item.clientId === client.id && item.telegramToken);
  if (!agent) return { ok: false, message: "Нет агента с подключённым Telegram-ботом" };

  const base = env.telegramApiBase || "https://api.telegram.org";
  try {
    const response = await fetch(`${base}/bot${agent.telegramToken}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await response.json().catch(() => null)) as { ok?: boolean; description?: string } | null;
    if (body?.ok) return { ok: true };
    return { ok: false, message: body?.description ?? `Telegram ответил ${response.status}` };
  } catch {
    return { ok: false, message: "Telegram недоступен" };
  }
}

/** Не блокирует создание записи: ошибка уведомления не должна ломать запись. */
export function notifyNewBooking(client: Client, booking: Booking): void {
  if (!client.settings.notifyOnBooking || !client.settings.telegramChatId) return;
  void sendTelegramToOwner(client, bookingNotifyText(client, booking)).catch((error) => {
    console.error("[notify] не удалось отправить уведомление", error);
  });
}

export type BookingChange = "rescheduled" | "cancelled";

export function bookingChangedText(client: Client, booking: Booking, change: BookingChange): string {
  const master = booking.masterName ? `\nМастер: ${booking.masterName}` : "";
  const title = change === "cancelled" ? "Запись отменена" : "Запись перенесена";
  return [
    `${title} — ${client.name}`,
    `${booking.date} в ${booking.start} (${booking.serviceName})${master}`,
    `${booking.customerName}, ${booking.customerPhone}`,
    `Источник: ${bookingSourceLabel(booking)}`,
  ].join("\n");
}

/** Уведомление владельцу о переносе или отмене — тоже не блокирует ответ. */
export function notifyBookingChanged(client: Client, booking: Booking, change: BookingChange): void {
  if (!client.settings.notifyOnBooking || !client.settings.telegramChatId) return;
  void sendTelegramToOwner(client, bookingChangedText(client, booking, change)).catch((error) => {
    console.error("[notify] не удалось отправить уведомление об изменении", error);
  });
}
