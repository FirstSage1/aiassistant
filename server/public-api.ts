import type { Context, Hono } from "hono";
import { activeMasters, getClient, getService, ValidationError } from "./clients.js";
import { createBooking, freeSlots, shiftDate, todayIn, windowsFor } from "./bookings.js";
import { notifyNewBooking } from "./notifications.js";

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
      return c.json(
        {
          booking: {
            id: booking.id,
            date: booking.date,
            start: booking.start,
            end: booking.end,
            serviceName: booking.serviceName,
            masterName: booking.masterName,
            price: booking.price,
            customerName: booking.customerName,
          },
        },
        201,
      );
    } catch (error) {
      if (error instanceof ValidationError) return invalid(error.message);
      throw error;
    }
  });
}
