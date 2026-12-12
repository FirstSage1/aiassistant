import { createHmac, createHash, timingSafeEqual } from "node:crypto";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { env, isProd } from "./env.js";

export const SESSION_COOKIE = "ah_session";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export type Role = "admin" | "client";

/** Кто вошёл: администратор сервиса или клиент (бизнес) в своей панели. */
export interface SessionUser {
  id: string;
  role: Role;
  name: string;
  /** Заполнено только у клиента: его собственный бизнес. */
  clientId?: string;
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

export function createSession(user: SessionUser): string {
  const payload = Buffer.from(
    JSON.stringify({ sub: user.id, role: user.role, name: user.name, clientId: user.clientId, exp: Date.now() + SESSION_TTL_MS }),
    "utf8",
  ).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function verifySession(token: string | undefined): SessionUser | null {
  if (!token) return null;
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const payload = token.slice(0, dot);
  const signature = token.slice(dot + 1);
  const expected = sign(payload);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      sub?: string;
      role?: string;
      name?: string;
      clientId?: string;
      exp?: number;
    };
    if (typeof parsed.exp !== "number" || parsed.exp <= Date.now()) return null;

    if (parsed.sub === "admin") {
      return { id: "admin", role: "admin", name: parsed.name || "Администратор" };
    }
    if (parsed.role === "client" && typeof parsed.sub === "string" && parsed.sub.length > 0) {
      return {
        id: parsed.sub,
        role: "client",
        name: parsed.name || "Клиент",
        clientId: typeof parsed.clientId === "string" && parsed.clientId.length > 0 ? parsed.clientId : parsed.sub,
      };
    }
    return null;
  } catch {
    return null;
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

/** Только администратор: чат агента и служебные страницы клиентам недоступны. */
export function userFromRequest(request: Request): SessionUser | null {
  const user = verifySession(readCookie(request, SESSION_COOKIE));
  return user?.role === "admin" ? user : null;
}

export function sessionFromContext(c: Context): SessionUser | null {
  return verifySession(getCookie(c, SESSION_COOKIE));
}

export function adminFromContext(c: Context): SessionUser | null {
  const user = sessionFromContext(c);
  return user?.role === "admin" ? user : null;
}

export function clientFromContext(c: Context): SessionUser | null {
  const user = sessionFromContext(c);
  return user?.role === "client" && user.clientId ? user : null;
}

/** Совместимость со старым кодом: считаем администратора вошедшим. */
export function userFromContext(c: Context): SessionUser | null {
  return adminFromContext(c);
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
