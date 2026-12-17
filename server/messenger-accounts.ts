import type { ExternalAccount } from "@ykurilov/agent-chat-messengers";
import type { BookingMessenger } from "./bookings.js";

/**
 * Последний аккаунт мессенджера, с которого писал человек.
 * Нужен инструменту записи: он получает только userId чата, а имя и username
 * остаются в объекте входящего сообщения. Ключ — тот же userId, что возвращает
 * resolveAccount (`tg:<id>` или `vk:<id>`).
 */
const accounts = new Map<string, BookingMessenger>();

export function rememberMessengerAccount(userId: string, account: ExternalAccount): void {
  const externalUserId = String(account.externalUserId ?? "").trim();
  const name = String(account.name ?? "").trim() || account.username || externalUserId;
  if (!externalUserId || !name) return;
  const username = String(account.username ?? "").replace(/^@+/, "").trim();
  accounts.set(userId, {
    messenger: account.messenger,
    externalUserId: externalUserId.slice(0, 100),
    name: name.slice(0, 200),
    ...(username ? { username: username.slice(0, 100) } : {}),
  });
}

export function messengerAccountOf(userId: string | undefined): BookingMessenger | undefined {
  return userId ? accounts.get(userId) : undefined;
}
