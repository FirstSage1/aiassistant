import type { Context, Hono } from "hono";
import {
  ValidationError,
  activeMasters,
  changeClientPassword,
  createClient,
  createMaster,
  createService,
  deleteClient,
  deleteMaster,
  deleteService,
  getClient,
  getService,
  listClients,
  markNotificationsSeen,
  publicClient,
  saveSchedule,
  setClientPassword,
  updateClient,
  updateMaster,
  updateService,
  type Client,
} from "./clients.js";
import {
  assignOrphanBookings,
  bookingStats,
  cancelBooking,
  createBooking,
  freeSlots,
  getBooking,
  hasFutureBookings,
  hasFutureBookingsForMaster,
  listBookings,
  removeClientBookings,
  updateBooking,
  windowsFor,
} from "./bookings.js";
import { agentsForClient, detachClient, type Agent } from "./agents.js";
import { statusOf as telegramStatusOf } from "./messengers.js";
import { statusOf as vkStatusOf } from "./vk.js";
import { notifyNewBooking, sendTelegramToOwner } from "./notifications.js";
import { createBookingToken } from "./booking-token.js";

/**
 * API панели клиента и админского управления клиентами.
 * Оба входа работают с одними и теми же данными: админ может править всё, что клиент видит у себя.
 */

function invalid(message: string): Response {
  return Response.json({ error: { kind: "invalid", message } }, { status: 400 });
}

function notFound(): Response {
  return Response.json({ error: { kind: "not_found" } }, { status: 404 });
}

function unauthorized(message?: string): Response {
  return Response.json({ error: { kind: "unauthorized", ...(message ? { message } : {}) } }, { status: 401 });
}

/** Оборачивает обработчик: ошибки проверки данных превращаются в 400 с понятным текстом. */
function route(handler: (c: Context) => Response | Promise<Response>) {
  return async (c: Context): Promise<Response> => {
    try {
      return await handler(c);
    } catch (error) {
      if (error instanceof ValidationError) return invalid(error.message);
      throw error;
    }
  };
}

export interface AgentSummary {
  id: string;
  name: string;
  emoji: string;
  description: string;
  telegram: { state: string; username?: string; botUrl?: string };
  vk: { state: string; screenName?: string; botUrl?: string };
}

/** Только то, что клиенту знать можно: без токенов и служебных настроек бота. */
export function agentSummary(agent: Agent): AgentSummary {
  const telegram = telegramStatusOf(agent.id);
  const vk = vkStatusOf(agent.id);
  return {
    id: agent.id,
    name: agent.name,
    emoji: agent.emoji,
    description: agent.description,
    telegram: { state: telegram.state, username: telegram.username, botUrl: telegram.botUrl },
    vk: { state: vk.state, screenName: vk.screenName, botUrl: vk.botUrl },
  };
}

export function clientProfile(client: Client): { client: ReturnType<typeof publicClient>; agents: AgentSummary[] } {
  return { client: publicClient(client), agents: agentsForClient(client.id).map(agentSummary) };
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

export function clientSummary(client: Client): ClientSummary {
  const stats = bookingStats(client);
  return {
    id: client.id,
    name: client.name,
    ownerName: client.ownerName,
    login: client.login,
    contact: client.contact,
    note: client.note,
    active: client.active,
    servicesCount: client.services.filter((service) => service.active).length,
    mastersCount: activeMasters(client).length,
    upcoming: stats.upcoming,
    history: stats.history,
    nextBooking: stats.next
      ? {
          date: stats.next.date,
          start: stats.next.start,
          customerName: stats.next.customerName,
          serviceName: stats.next.serviceName,
        }
      : undefined,
    recentBookings: stats.recent.map((booking) => ({
      id: booking.id,
      date: booking.date,
      start: booking.start,
      end: booking.end,
      customerName: booking.customerName,
      serviceName: booking.serviceName,
    })),
    agents: agentsForClient(client.id).map((agent) => ({ id: agent.id, name: agent.name, emoji: agent.emoji })),
  };
}

/**
 * Регистрирует маршруты одной панели (клиентской или админской) под общим префиксом.
 * `isAdmin` снимает ограничения: админ может менять логин, активность и пароль без старого пароля.
 */
export function registerWorkspaceRoutes(
  app: Hono,
  base: string,
  clientIdOf: (c: Context) => string,
  isAdmin: boolean,
): void {
  type Resolution = { client: Client } | { response: Response };

  const resolve = (c: Context): Resolution => {
    const client = getClient(clientIdOf(c));
    // Клиента выключили или удалили — старая сессия не должна открывать панель.
    if (!client) return { response: isAdmin ? notFound() : unauthorized() };
    if (!isAdmin && !client.active) return { response: unauthorized("Доступ к панели выключен администратором") };
    return { client };
  };

  app.get(`${base}/profile`, route((c) => {
    const resolved = resolve(c);
    if ("response" in resolved) return resolved.response;
    return c.json(clientProfile(resolved.client));
  }));

  app.put(`${base}/profile`, route(async (c) => {
    const resolved = resolve(c);
    if ("response" in resolved) return resolved.response;
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return invalid("Данные не переданы");
    const updated = updateClient(resolved.client.id, {
      name: body.name,
      ownerName: body.ownerName,
      login: isAdmin ? body.login : undefined,
      contact: body.contact,
      note: body.note,
      ...(isAdmin ? { active: body.active } : {}),
    });
    return c.json(clientProfile(updated));
  }));

  app.post(`${base}/password`, route(async (c) => {
    const resolved = resolve(c);
    if ("response" in resolved) return resolved.response;
    const body = (await c.req.json().catch(() => null)) as { current?: unknown; next?: unknown; password?: unknown } | null;
    if (!body) return invalid("Данные не переданы");
    if (isAdmin) {
      setClientPassword(resolved.client.id, body.next ?? body.password);
    } else {
      changeClientPassword(resolved.client.id, body.current, body.next);
    }
    return c.json({ ok: true });
  }));

  // --- Услуги --------------------------------------------------------------

  app.post(`${base}/services`, route(async (c) => {
    const resolved = resolve(c);
    if ("response" in resolved) return resolved.response;
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") return invalid("Данные не переданы");
    const { client: updated, service } = createService(resolved.client.id, body);
    return c.json({ service, client: publicClient(updated) }, 201);
  }));

  app.put(`${base}/services/:serviceId`, route(async (c) => {
    const resolved = resolve(c);
    if ("response" in resolved) return resolved.response;
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") return invalid("Данные не переданы");
    const serviceId = c.req.param("serviceId") ?? "";
    const updated = updateService(resolved.client.id, serviceId, body);
    const service = updated.services.find((item) => item.id === serviceId);
    return c.json({ service, client: publicClient(updated) });
  }));

  app.delete(`${base}/services/:serviceId`, route((c) => {
    const resolved = resolve(c);
    if ("response" in resolved) return resolved.response;
    const serviceId = c.req.param("serviceId") ?? "";
    const updated = deleteService(resolved.client.id, serviceId, hasFutureBookings(resolved.client.id, serviceId));
    return c.json({ client: publicClient(updated) });
  }));

  // --- Мастера -------------------------------------------------------------

  app.post(`${base}/masters`, route(async (c) => {
    const resolved = resolve(c);
    if ("response" in resolved) return resolved.response;
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") return invalid("Данные не переданы");
    const { client: updated, master } = createMaster(resolved.client.id, body);
    // Первому мастеру отдаём записи, созданные до появления мастеров.
    if (updated.masters.length === 1) assignOrphanBookings(updated.id, master);
    return c.json({ master, client: publicClient(updated) }, 201);
  }));

  app.put(`${base}/masters/:masterId`, route(async (c) => {
    const resolved = resolve(c);
    if ("response" in resolved) return resolved.response;
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") return invalid("Данные не переданы");
    const updated = updateMaster(resolved.client.id, c.req.param("masterId") ?? "", body);
    return c.json({ client: publicClient(updated) });
  }));

  app.delete(`${base}/masters/:masterId`, route((c) => {
    const resolved = resolve(c);
    if ("response" in resolved) return resolved.response;
    const masterId = c.req.param("masterId") ?? "";
    const updated = deleteMaster(resolved.client.id, masterId, hasFutureBookingsForMaster(resolved.client.id, masterId));
    return c.json({ client: publicClient(updated) });
  }));

  // --- Расписание ----------------------------------------------------------

  app.put(`${base}/schedule`, route(async (c) => {
    const resolved = resolve(c);
    if ("response" in resolved) return resolved.response;
    const body = await c.req.json().catch(() => null);
    const updated = saveSchedule(resolved.client.id, body);
    return c.json({ client: publicClient(updated) });
  }));

  app.get(`${base}/availability`, route((c) => {
    const resolved = resolve(c);
    if ("response" in resolved) return resolved.response;
    const client = resolved.client;
    const date = c.req.query("date") ?? "";
    const serviceId = c.req.query("serviceId") ?? "";
    const masterId = c.req.query("masterId") ?? "";
    const excludeId = c.req.query("exclude") ?? "";
    const service = getService(client.id, serviceId);
    if (!service) return invalid("Выберите услугу");
    return c.json({
      date,
      service: { id: service.id, name: service.name, durationMinutes: service.durationMinutes, price: service.price },
      windows: windowsFor(client, date),
      slots: freeSlots(client, service, date, masterId || undefined, excludeId || undefined),
      masters: activeMasters(client).map((master) => ({ id: master.id, name: master.name })),
      settings: client.settings,
    });
  }));

  // --- Уведомления ---------------------------------------------------------

  app.get(`${base}/notifications`, route((c) => {
    const resolved = resolve(c);
    if ("response" in resolved) return resolved.response;
    const client = resolved.client;
    const seenAt = client.notificationsSeenAt;
    const fresh = listBookings(client.id)
      .filter((booking) => booking.createdAt > seenAt)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const items = fresh.slice(0, 20).map((booking) => ({
      id: booking.id,
      date: booking.date,
      start: booking.start,
      customerName: booking.customerName,
      customerPhone: booking.customerPhone,
      serviceName: booking.serviceName,
      masterName: booking.masterName,
      source: booking.source,
      createdAt: booking.createdAt,
    }));
    return c.json({
      unseen: fresh.length,
      items,
      seenAt,
      telegram: {
        enabled: client.settings.notifyOnBooking,
        chatId: client.settings.telegramChatId,
        agentReady: agentsForClient(client.id).some((agent) => Boolean(agent.telegramToken)),
      },
    });
  }));

  app.post(`${base}/notifications/seen`, route((c) => {
    const resolved = resolve(c);
    if ("response" in resolved) return resolved.response;
    const updated = markNotificationsSeen(resolved.client.id);
    return c.json({ ok: true, seenAt: updated.notificationsSeenAt });
  }));

  app.post(`${base}/notifications/test`, route(async (c) => {
    const resolved = resolve(c);
    if ("response" in resolved) return resolved.response;
    const result = await sendTelegramToOwner(resolved.client, `Проверка уведомлений — ${resolved.client.name}`);
    if (!result.ok) return invalid(result.message ?? "Не удалось отправить уведомление");
    return c.json({ ok: true });
  }));

  // --- Записи --------------------------------------------------------------

  app.get(`${base}/bookings`, route((c) => {
    const resolved = resolve(c);
    if ("response" in resolved) return resolved.response;
    const from = c.req.query("from") || undefined;
    const to = c.req.query("to") || undefined;
    const includeCancelled = c.req.query("all") === "1";
    return c.json({ bookings: listBookings(resolved.client.id, { from, to, includeCancelled }) });
  }));

  app.post(`${base}/bookings`, route(async (c) => {
    const resolved = resolve(c);
    if ("response" in resolved) return resolved.response;
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return invalid("Данные не переданы");
    const booking = createBooking(resolved.client.id, { ...body, source: "panel" });
    notifyNewBooking(resolved.client, booking);
    return c.json({ booking }, 201);
  }));

  app.get(`${base}/bookings/:bookingId/manage-link`, route((c) => {
    const resolved = resolve(c);
    if ("response" in resolved) return resolved.response;
    const bookingId = c.req.param("bookingId") ?? "";
    const booking = getBooking(resolved.client.id, bookingId);
    if (!booking) return notFound();
    const manage = createBookingToken(resolved.client.id, booking.id);
    return c.json({
      token: manage.token,
      expiresAt: manage.expiresAt,
      path: `#/book/${encodeURIComponent(resolved.client.id)}/manage/${encodeURIComponent(booking.id)}/${manage.token}`,
    });
  }));

  app.patch(`${base}/bookings/:bookingId`, route(async (c) => {
    const resolved = resolve(c);
    if ("response" in resolved) return resolved.response;
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return invalid("Данные не переданы");
    const bookingId = c.req.param("bookingId") ?? "";
    if (!getBooking(resolved.client.id, bookingId)) return notFound();
    if (body.status === "cancelled") return c.json({ booking: cancelBooking(resolved.client.id, bookingId) });
    return c.json({ booking: updateBooking(resolved.client.id, bookingId, body) });
  }));
}

/** Админские маршруты списка клиентов: создать, изменить, сбросить пароль, удалить. */
export function registerAdminClients(
  app: Hono,
  onClientDeleted: (clientId: string, agentIds: string[], c: Context) => Promise<void>,
): void {
  app.get("/api/admin/clients", (c) => c.json({ clients: listClients().map(clientSummary) }));

  app.post("/api/admin/clients", route(async (c) => {
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") return invalid("Данные не переданы");
    const client = createClient(body);
    return c.json({ client: publicClient(client), summary: clientSummary(client) }, 201);
  }));

  app.get("/api/admin/clients/:clientId", route((c) => {
    const client = getClient(c.req.param("clientId") ?? "");
    if (!client) return notFound();
    return c.json(clientProfile(client));
  }));

  app.put("/api/admin/clients/:clientId", route(async (c) => {
    const client = getClient(c.req.param("clientId") ?? "");
    if (!client) return notFound();
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return invalid("Данные не переданы");
    const updated = updateClient(client.id, body);
    return c.json(clientProfile(updated));
  }));

  app.post("/api/admin/clients/:clientId/password", route(async (c) => {
    const client = getClient(c.req.param("clientId") ?? "");
    if (!client) return notFound();
    const body = (await c.req.json().catch(() => null)) as { password?: unknown; next?: unknown } | null;
    setClientPassword(client.id, body?.password ?? body?.next);
    return c.json({ ok: true });
  }));

  app.delete("/api/admin/clients/:clientId", route(async (c) => {
    const client = getClient(c.req.param("clientId") ?? "");
    if (!client) return notFound();
    const affected = agentsForClient(client.id).map((agent) => agent.id);
    detachClient(client.id);
    removeClientBookings(client.id);
    deleteClient(client.id);
    await onClientDeleted(client.id, affected, c);
    return c.json({ ok: true });
  }));
}
