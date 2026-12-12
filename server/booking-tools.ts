import { tool, type ToolSet } from "ai";
import { z } from "zod";
import { getAgent } from "./agents.js";
import { WEEKDAYS, ValidationError, activeMasters, getClient, type Client } from "./clients.js";
import { createBooking, freeSlots, isDate, todayIn, windowsFor } from "./bookings.js";
import { notifyNewBooking } from "./notifications.js";

/**
 * Инструменты ИИ-секретаря: сведения о бизнесе, свободные окна и запись.
 * Агент получает их, только если администратор привязал его к клиенту.
 * Клиенту показываются только свободные окна — кто ещё записан, он не видит.
 */

function clientOf(agentId: string): Client | undefined {
  const agent = getAgent(agentId);
  if (!agent?.clientId) return undefined;
  return getClient(agent.clientId);
}

function scheduleSummary(client: Client): string {
  const parts = WEEKDAYS.map(({ key, short }) => {
    const day = client.schedule[key];
    if (!day.enabled || day.windows.length === 0) return `${short}: выходной`;
    return `${short}: ${day.windows.map((window) => `${window.start}–${window.end}`).join(", ")}`;
  });
  return parts.join("; ");
}

function money(client: Client, price: number): string {
  return price > 0 ? `${price} ${client.settings.currency}` : "бесплатно";
}

/** Инструкция к системному промпту: как секретарь ведёт запись. */
export function bookingInstructions(client: Client): string {
  return [
    `Ты — ИИ-секретарь бизнеса «${client.name}». Ты записываешь клиентов на услуги.`,
    "Для этого есть инструменты:",
    "- booking_info — услуги, цены и график работы;",
    "- booking_slots — свободные окна на конкретную дату;",
    "- booking_create — создать запись.",
    "Порядок записи:",
    "1. Уточни, какая услуга нужна (если человек не сказал — предложи из booking_info).",
    "2. Уточни дату. Если человек говорит «завтра», «в пятницу», переведи это в дату ГГГГ-ММ-ДД.",
    "3. Вызови booking_slots и предложи 2–3 свободных окна на выбор.",
    "4. Попроси имя и телефон для записи.",
    "5. Запиши через booking_create и повтори подтверждение: услуга, дата, время, цена.",
    "Правила:",
    "- Записывай только те услуги и окна, которые вернули инструменты. Не выдумывай цены, время и адреса.",
    "- Никогда не называй занятые окна свободными и не показывай, кто ещё записан: только свободные окна.",
    "- Если на дату нет окон, предложи ближайшую другую дату.",
    "- Если человек передумал или хочет отменить запись, скажи, что запись отменит администратор бизнеса: сам ничего не удаляй.",
    "- Не записывай человека без имени и телефона.",
    "- Если у бизнеса несколько мастеров, не спрашивай, к какому записать: система сама выберет свободного мастера.",
    `Часовой пояс бизнеса: ${client.settings.timezone}.`,
  ].join("\n");
}

export function createBookingTools(agentId: string): ToolSet {
  return {
    booking_info: tool({
      description:
        "Сведения о бизнесе: название, услуги с ценами и длительностью, график работы и правила записи. Вызывай в начале разговора о записи и когда человек спрашивает про услуги, цены или часы работы.",
      inputSchema: z.object({}),
      execute: async () => {
        const client = clientOf(agentId);
        if (!client) return { ok: false, error: "Бизнес не найден. Скажи человеку, что запись сейчас недоступна." };
        return {
          ok: true,
          business: client.name,
          timezone: client.settings.timezone,
          today: todayIn(client),
          currency: client.settings.currency,
          services: client.services
            .filter((service) => service.active)
            .map((service) => ({
              id: service.id,
              name: service.name,
              durationMinutes: service.durationMinutes,
              price: service.price,
              priceLabel: money(client, service.price),
              description: service.description,
            })),
          schedule: scheduleSummary(client),
          masters: activeMasters(client).map((master) => master.name),
          exceptions: client.exceptions
            .filter((item) => item.date >= todayIn(client))
            .slice(0, 8)
            .map((item) => ({
              date: item.date,
              closed: item.closed,
              windows: item.closed ? [] : item.windows.map((window) => `${window.start}–${window.end}`),
              note: item.note,
            })),
          bookingHorizonDays: client.settings.horizonDays,
          minimumLeadMinutes: client.settings.leadTimeMinutes,
        };
      },
    }),

    booking_slots: tool({
      description:
        "Свободные окна на дату для услуги. Возвращает только свободное время в формате ЧЧ:ММ. Дату присылай в формате ГГГГ-ММ-ДД, идентификатор услуги бери из booking_info.",
      inputSchema: z.object({
        date: z.string().describe("Дата в формате ГГГГ-ММ-ДД, например 2026-12-15"),
        serviceId: z.string().describe("Идентификатор услуги из booking_info"),
      }),
      execute: async ({ date, serviceId }) => {
        const client = clientOf(agentId);
        if (!client) return { ok: false, error: "Бизнес не найден. Скажи человеку, что запись сейчас недоступна." };
        const service = client.services.find((item) => item.id === serviceId && item.active);
        if (!service) return { ok: false, error: "Услуга не найдена. Вызови booking_info и возьми идентификатор оттуда." };
        if (!isDate(date)) return { ok: false, error: "Дата должна быть в формате ГГГГ-ММ-ДД." };
        const windows = windowsFor(client, date);
        if (windows.length === 0) {
          return { ok: true, date, service: service.name, free: [], hint: "В этот день бизнес не работает — предложи другую дату." };
        }
        const free = freeSlots(client, service, date).map((slot) => slot.start);
        return {
          ok: true,
          date,
          service: service.name,
          durationMinutes: service.durationMinutes,
          free,
          today: todayIn(client),
          ...(free.length === 0 ? { hint: "На эту дату свободных окон нет — предложи другую дату." } : {}),
        };
      },
    }),

    booking_create: tool({
      description:
        "Создать запись клиента на свободное окно. Вызывай только после того, как узнал услугу, дату, время, имя и телефон. Время должно быть одним из свободных окон booking_slots.",
      inputSchema: z.object({
        serviceId: z.string().describe("Идентификатор услуги из booking_info"),
        date: z.string().describe("Дата в формате ГГГГ-ММ-ДД"),
        start: z.string().describe("Время начала в формате ЧЧ:ММ из свободных окон booking_slots"),
        customerName: z.string().describe("Имя человека, который записывается"),
        customerPhone: z.string().describe("Телефон для связи"),
        comment: z.string().optional().describe("Пожелания или комментарий человека, если есть"),
      }),
      execute: async ({ serviceId, date, start, customerName, customerPhone, comment }) => {
        const client = clientOf(agentId);
        if (!client) return { ok: false, error: "Бизнес не найден. Скажи человеку, что запись сейчас недоступна." };
        try {
          const booking = createBooking(client.id, {
            serviceId,
            date,
            start,
            customerName,
            customerPhone,
            comment,
            source: "ai",
          });
          notifyNewBooking(client, booking);
          return {
            ok: true,
            booking: {
              id: booking.id,
              service: booking.serviceName,
              date: booking.date,
              start: booking.start,
              end: booking.end,
              masterName: booking.masterName,
              price: booking.price,
              priceLabel: money(client, booking.price),
              customerName: booking.customerName,
              customerPhone: booking.customerPhone,
            },
            message: "Запись создана. Подтверди её человеку: услуга, дата, время и цена.",
          };
        } catch (error) {
          if (error instanceof ValidationError) return { ok: false, error: error.message };
          throw error;
        }
      },
    }),
  };
}
