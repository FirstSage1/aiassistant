import type { Context, Hono } from "hono";
import { activeMasters, getClient, getService, ValidationError, type Client } from "./clients.js";
import {
  cancelBooking,
  createBooking,
  freeSlots,
  getBooking,
  minutesOf,
  nowIn,
  shiftDate,
  todayIn,
  updateBooking,
  windowsFor,
  type Booking,
} from "./bookings.js";
import { notifyBookingChanged, notifyNewBooking } from "./notifications.js";
import { createBookingToken, verifyBookingToken } from "./booking-token.js";

/**
 * Публичная онлайн-запись: страница бизнеса без входа.
 * Наружу отдаём только услуги, свободные окна и имя мастера —
 * чужие записи, телефоны и настройки не показываем.
 */

const attempts = new Map<string, number[]>();

function clientKey(c: Context): string {
  const forwarded = c.req.header("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || c.req.header("x-real-ip") || "unknown";
}

function allow(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const recent = (attempts.get(key) ?? []).filter((time) => now - time < windowMs);
  if (recent.length >= limit) {
    attempts.set(key, recent);
    return false;
  }
  recent.push(now);
  attempts.set(key, recent);
  return true;
}

function tooMany(): Response {
  return Response.json({ error: { kind: "too_many", message: "Слишком много запросов. Попробуйте позже." } }, { status: 429 });
}

function unavailable(message = "Онлайн-запись недоступна"): Response {
  return Response.json({ error: { kind: "unavailable", message } }, { status: 404 });
}

function invalid(message: string): Response {
  return Response.json({ error: { kind: "invalid", message } }, { status: 400 });
}

function forbidden(): Response {
  return Response.json(
    { error: { kind: "forbidden", message: "Ссылка недействительна или устарела" } },
    { status: 403 },
  );
}

function publicBooking(booking: Booking) {
  return {
    id: booking.id,
    status: booking.status,
    date: booking.date,
    start: booking.start,
    end: booking.end,
    serviceId: booking.serviceId,
    serviceName: booking.serviceName,
    masterId: booking.masterId,
    masterName: booking.masterName,
    price: booking.price,
    customerName: booking.customerName,
    customerPhone: booking.customerPhone,
  };
}

function managePayload(client: Client, booking: Booking) {
  return {
    business: {
      id: client.id,
      name: client.name,
      contact: client.contact,
      currency: client.settings.currency,
      timezone: client.settings.timezone,
    },
    booking: publicBooking(booking),
    masters: activeMasters(client).map((master) => ({ id: master.id, name: master.name })),
    limits: {
      today: todayIn(client),
      lastDate: shiftDate(todayIn(client), client.settings.horizonDays),
    },
  };
}

export function registerPublicApi(app: Hono): void {
  app.get("/api/public/:clientId", (c) => {
    if (!allow(`info:${clientKey(c)}`, 120, 60_000)) return tooMany();
    const client = getClient(c.req.param("clientId"));
    if (!client || !client.active) return unavailable();
    const masters = activeMasters(client);
    const services = client.services.filter((service) => service.active);
    const enabled = services.length > 0 && (client.masters.length === 0 || masters.length > 0);
    return c.json({
      business: {
        id: client.id,
        name: client.name,
        contact: client.contact,
        currency: client.settings.currency,
        timezone: client.settings.timezone,
      },
      enabled,
      services: services
        .map((service) => ({
          id: service.id,
          name: service.name,
          description: service.description,
          durationMinutes: service.durationMinutes,
          price: service.price,
        }))
        .sort((a, b) => a.name.localeCompare(b.name, "ru")),
      masters: masters.map((master) => ({ id: master.id, name: master.name })),
      booking: {
        today: todayIn(client),
        lastDate: shiftDate(todayIn(client), client.settings.horizonDays),
        leadTimeMinutes: client.settings.leadTimeMinutes,
        slotStepMinutes: client.settings.slotStepMinutes,
      },
    });
  });

  app.get("/api/public/:clientId/slots", (c) => {
    if (!allow(`slots:${clientKey(c)}`, 120, 60_000)) return tooMany();
    const client = getClient(c.req.param("clientId"));
    if (!client || !client.active) return unavailable();
    const service = getService(client.id, c.req.query("serviceId") ?? "");
    if (!service || !service.active) return invalid("Выберите услугу");
    const date = c.req.query("date") ?? "";
    const masterId = c.req.query("masterId") ?? "";
    return c.json({
      date,
      service: { id: service.id, name: service.name, durationMinutes: service.durationMinutes, price: service.price },
      windows: windowsFor(client, date),
      slots: freeSlots(client, service, date, masterId || undefined),
      masters: activeMasters(client).map((master) => ({ id: master.id, name: master.name })),
    });
  });

  app.post("/api/public/:clientId/bookings", async (c) => {
    const key = clientKey(c);
    if (!allow(`book:${key}`, 8, 60 * 60_000)) return tooMany();
    const client = getClient(c.req.param("clientId"));
    if (!client || !client.active) return unavailable();
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return invalid("Данные не переданы");
    // Honeypot: настоящий человек это поле не заполняет.
    if (typeof body.website === "string" && body.website.trim()) {
      return c.json({ booking: { id: "ok", date: "", start: "", serviceName: "", masterName: "", price: 0 } }, 201);
    }
    try {
      const booking = createBooking(client.id, { ...body, source: "public" });
      notifyNewBooking(client, booking);
      const manage = createBookingToken(client.id, booking.id);
      return c.json(
        {
          booking: {
            ...publicBooking(booking),
            manageToken: manage.token,
            manageExpiresAt: manage.expiresAt,
          },
        },
        201,
      );
    } catch (error) {
      if (error instanceof ValidationError) return invalid(error.message);
      throw error;
    }
  });

  // --- Управление записью по секретной ссылке ------------------------------

  app.get("/api/public/:clientId/bookings/:bookingId/manage", (c) => {
    if (!allow(`manage:${clientKey(c)}`, 60, 60_000)) return tooMany();
    const client = getClient(c.req.param("clientId"));
    if (!client || !client.active) return unavailable();
    const bookingId = c.req.param("bookingId");
    const token = c.req.query("token") ?? "";
    const check = verifyBookingToken(token, client.id, bookingId);
    if (check !== "ok") return forbidden();
    const booking = getBooking(client.id, bookingId);
    if (!booking) return unavailable("Запись не найдена");
    return c.json(managePayload(client, booking));
  });

  app.patch("/api/public/:clientId/bookings/:bookingId/manage", async (c) => {
    if (!allow(`manage:${clientKey(c)}`, 60, 60_000)) return tooMany();
    const client = getClient(c.req.param("clientId"));
    if (!client || !client.active) return unavailable();
    const bookingId = c.req.param("bookingId");
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const token = typeof body?.token === "string" ? body.token : "";
    if (verifyBookingToken(token, client.id, bookingId) !== "ok") return forbidden();
    const booking = getBooking(client.id, bookingId);
    if (!booking) return unavailable("Запись не найдена");
    if (booking.status === "cancelled") {
      return c.json({ booking: publicBooking(booking), message: "Запись уже отменена" });
    }
    const today = todayIn(client);
    if (booking.date < today || (booking.date === today && minutesOf(booking.start) <= nowIn(client))) {
      return invalid("Запись уже прошла — изменить её нельзя");
    }

    try {
      if (body?.action === "cancel") {
        const cancelled = cancelBooking(client.id, bookingId);
        notifyBookingChanged(client, cancelled, "cancelled");
        return c.json({ booking: publicBooking(cancelled), message: "Запись отменена" });
      }

      const date = typeof body?.date === "string" ? body.date : "";
      const start = typeof body?.start === "string" ? body.start : "";
      if (!date || !start) return invalid("Выберите новую дату и время");
      const masterId = typeof body?.masterId === "string" ? body.masterId : undefined;
      const updated = updateBooking(client.id, bookingId, {
        date,
        start,
        ...(masterId === undefined ? {} : { masterId }),
      });
      notifyBookingChanged(client, updated, "rescheduled");
      return c.json({ booking: publicBooking(updated), message: "Запись перенесена" });
    } catch (error) {
      if (error instanceof ValidationError) return invalid(error.message);
      throw error;
    }
  });
}
