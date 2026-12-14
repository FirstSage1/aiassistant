import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "./env.js";

/**
 * Секретная ссылка на управление записью. Токен подписывает пару
 * «клиент + запись» и срок действия, поэтому отменить чужую запись,
 * зная только её номер, нельзя.
 */

const TTL_MS = 400 * 24 * 60 * 60 * 1000;

function secret(): string {
  return env.sessionSecret || env.adminPassword || "booking-manage";
}

function sign(payload: string): string {
  return createHmac("sha256", secret()).update(payload).digest("base64url");
}

export interface BookingToken {
  token: string;
  expiresAt: string;
}

export function createBookingToken(clientId: string, bookingId: string): BookingToken {
  const expires = Date.now() + TTL_MS;
  const payload = `${clientId}:${bookingId}:${expires}`;
  return {
    token: `${Buffer.from(payload, "utf8").toString("base64url")}.${sign(payload)}`,
    expiresAt: new Date(expires).toISOString(),
  };
}

export type TokenCheck = "ok" | "invalid" | "expired";

export function verifyBookingToken(token: string, clientId: string, bookingId: string): TokenCheck {
  const [encoded, signature] = token.split(".");
  if (!encoded || !signature) return "invalid";
  let payload: string;
  try {
    payload = Buffer.from(encoded, "base64url").toString("utf8");
  } catch {
    return "invalid";
  }
  const expected = sign(payload);
  const left = Buffer.from(signature);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !timingSafeEqual(left, right)) return "invalid";

  const [tokenClient, tokenBooking, expiresRaw] = payload.split(":");
  if (tokenClient !== clientId || tokenBooking !== bookingId) return "invalid";
  const expires = Number(expiresRaw);
  if (!Number.isFinite(expires) || expires < Date.now()) return "expired";
  return "ok";
}
