import { createHmac, createHash, timingSafeEqual } from "node:crypto";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { env, isProd } from "./env.js";

export const SESSION_COOKIE = "ah_session";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface AdminUser {
  id: "admin";
  name: string;
}

function sign(value: string): string {
  return createHmac("sha256", env.sessionSecret).update(value).digest("base64url");
}

function sha256(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

export function passwordMatches(input: string): boolean {
  if (!env.adminPassword) return false;
  return timingSafeEqual(sha256(input), sha256(env.adminPassword));
}

export function createSession(): string {
  const payload = Buffer.from(JSON.stringify({ sub: "admin", exp: Date.now() + SESSION_TTL_MS }), "utf8").toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function verifySession(token: string | undefined): boolean {
  if (!token) return false;
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return false;
  const payload = token.slice(0, dot);
  const signature = token.slice(dot + 1);
  const expected = sign(payload);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return false;
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { sub?: string; exp?: number };
    return parsed.sub === "admin" && typeof parsed.exp === "number" && parsed.exp > Date.now();
  } catch {
    return false;
  }
}

export function readCookie(request: Request, name: string): string | undefined {
  const header = request.headers.get("cookie");
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return undefined;
}

export function userFromRequest(request: Request): AdminUser | null {
  return verifySession(readCookie(request, SESSION_COOKIE)) ? { id: "admin", name: "Администратор" } : null;
}

export function userFromContext(c: Context): AdminUser | null {
  return verifySession(getCookie(c, SESSION_COOKIE)) ? { id: "admin", name: "Администратор" } : null;
}

export function setSessionCookie(c: Context, token: string): void {
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "Lax",
    secure: isProd,
    path: "/",
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
}

export function clearSessionCookie(c: Context): void {
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
}
