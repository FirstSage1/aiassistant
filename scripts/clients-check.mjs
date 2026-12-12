/**
 * Проверка клиентской панели без браузера:
 * вход клиента и администратора, услуги, расписание, слоты, записи, права.
 *
 * Запуск (сервер уже поднят на PORT, DATA_DIR — временный):
 *   node scripts/clients-check.mjs
 * Переменные: BASE (по умолчанию http://127.0.0.1:3001), ADMIN_PASSWORD — из .env.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const base = process.env.BASE ?? "http://127.0.0.1:3001";

function readEnv(name) {
  if (process.env[name]) return process.env[name];
  try {
    const text = fs.readFileSync(path.join(root, ".env"), "utf8");
    const line = text.split(/\r?\n/).find((row) => row.startsWith(`${name}=`));
    return line ? line.slice(name.length + 1).trim() : "";
  } catch {
    return "";
  }
}

const adminPassword = readEnv("ADMIN_PASSWORD");
if (!adminPassword) {
  console.error("ADMIN_PASSWORD не найден: заполните .env");
  process.exit(1);
}

let failures = 0;
function check(name, condition, details) {
  if (condition) {
    console.log(`  ok  ${name}`);
  } else {
    failures += 1;
    console.error(`  FAIL ${name}${details === undefined ? "" : ` — ${JSON.stringify(details)}`}`);
  }
}

async function call(pathname, { method = "GET", body, cookie } = {}) {
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: {
      Accept: "application/json",
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(cookie ? { cookie } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  const setCookies = response.headers.getSetCookie?.() ?? [];
  const sessionCookie = setCookies
    .map((value) => value.split(";")[0])
    .find((value) => value.startsWith("ah_session="));
  return { status: response.status, data, cookie: sessionCookie };
}

function todayIn(timeZone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

function shiftDate(date, days) {
  const parsed = new Date(`${date}T00:00:00Z`);
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}

const timezone = "Europe/Moscow";
const login = `test-${Date.now().toString(36).slice(-5)}`;
const password = "secret123";
const newPassword = "secret456";

// Все дни 09:00–18:00, шаг 30 минут.
const schedule = Object.fromEntries(
  ["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((day) => [day, { enabled: true, windows: [{ start: "09:00", end: "18:00" }] }]),
);
const settings = {
  slotStepMinutes: 30,
  leadTimeMinutes: 0,
  horizonDays: 60,
  timezone,
  currency: "₽",
};

console.log(`База: ${base}`);

// --- Администратор ---------------------------------------------------------
console.log("\nАдминистратор");
const adminLogin = await call("/api/auth/login", { method: "POST", body: { password: adminPassword } });
check("вход по паролю", adminLogin.status === 200 && adminLogin.data?.user?.role === "admin", adminLogin.data);
const admin = adminLogin.cookie;
check("админ не может пользоваться клиентским API", (await call("/api/client/profile", { cookie: admin })).status === 401);

const created = await call("/api/admin/clients", {
  method: "POST",
  cookie: admin,
  body: { name: "Тест Салон", ownerName: "Анна", login, password, contact: "+7 900 000-00-00" },
});
check("клиент создан", created.status === 201 && created.data?.client?.login === login, created.data);
const clientId = created.data?.client?.id;
if (!clientId) process.exit(1);

const duplicate = await call("/api/admin/clients", {
  method: "POST",
  cookie: admin,
  body: { name: "Ещё салон", login, password },
});
check("логин не повторяется", duplicate.status === 400, duplicate.data);

const list = await call("/api/admin/clients", { cookie: admin });
check("список клиентов", list.status === 200 && list.data.clients.some((client) => client.id === clientId), list.data);

const ws = `/api/admin/clients/${encodeURIComponent(clientId)}`;

const service1 = await call(`${ws}/services`, {
  method: "POST",
  cookie: admin,
  body: { name: "Стрижка", description: "Женская стрижка", durationMinutes: 60, price: 1500, active: true },
});
check("услуга создана", service1.status === 201 && service1.data?.service?.name === "Стрижка", service1.data);

const service2 = await call(`${ws}/services`, {
  method: "POST",
  cookie: admin,
  body: { name: "Укладка", durationMinutes: 30, price: 800, active: true },
});
check("вторая услуга создана", service2.status === 201, service2.data);

const badService = await call(`${ws}/services`, {
  method: "POST",
  cookie: admin,
  body: { name: "", durationMinutes: 0 },
});
check("пустая услуга отклонена", badService.status === 400, badService.data);

const savedSchedule = await call(`${ws}/schedule`, { method: "PUT", cookie: admin, body: { schedule, settings } });
check("расписание сохранено", savedSchedule.status === 200 && savedSchedule.data?.client?.settings?.slotStepMinutes === 30, savedSchedule.data);

const overlap = await call(`${ws}/schedule`, {
  method: "PUT",
  cookie: admin,
  body: {
    schedule: { ...schedule, mon: { enabled: true, windows: [{ start: "09:00", end: "12:00" }, { start: "11:00", end: "15:00" }] } },
    settings,
  },
});
check("пересечение окон отклонено", overlap.status === 400, overlap.data);

const serviceId = service1.data?.service?.id;
const service2Id = service2.data?.service?.id;
const today = todayIn(timezone);
const day = shiftDate(today, 7);

const availability = await call(`${ws}/availability?date=${day}&serviceId=${encodeURIComponent(serviceId)}`, { cookie: admin });
check("свободные окна посчитаны", availability.status === 200 && availability.data?.slots?.length > 0, availability.data);
const freeStart = availability.data?.slots?.[0]?.start;
check("слоты начинаются в 09:00", freeStart === "09:00", freeStart);

// --- Клиент ---------------------------------------------------------------
console.log("\nКлиент");
const clientLogin = await call("/api/auth/login", { method: "POST", body: { login, password } });
check("клиент вошёл по логину", clientLogin.status === 200 && clientLogin.data?.user?.role === "client", clientLogin.data);
const client = clientLogin.cookie;

const wrongLogin = await call("/api/auth/login", { method: "POST", body: { login, password: "wrong-password" } });
check("неверный пароль клиента отклонён", wrongLogin.status === 401, wrongLogin.data);

const profile = await call("/api/client/profile", { cookie: client });
check("клиент видит свой бизнес", profile.status === 200 && profile.data?.client?.id === clientId, profile.data?.client?.name);
check("клиент не видит чужие токены", !JSON.stringify(profile.data).includes("passwordHash"));
check("клиент не попадает в админку", (await call("/api/admin/clients", { cookie: client })).status === 401);

const clientAvailability = await call(`/api/client/availability?date=${day}&serviceId=${encodeURIComponent(serviceId)}`, { cookie: client });
check("клиент видит те же окна", clientAvailability.status === 200 && clientAvailability.data?.slots?.length === availability.data?.slots?.length);

const booking = await call("/api/client/bookings", {
  method: "POST",
  cookie: client,
  body: { serviceId, date: day, start: freeStart, customerName: "Иван", customerPhone: "+7 900 111-22-33", comment: "первый раз" },
});
check("клиент записал клиента", booking.status === 201 && booking.data?.booking?.start === freeStart, booking.data);
const bookingId = booking.data?.booking?.id;

const double = await call("/api/client/bookings", {
  method: "POST",
  cookie: client,
  body: { serviceId, date: day, start: freeStart, customerName: "Пётр", customerPhone: "+7 900 222-33-44" },
});
check("двойная запись на слот отклонена", double.status === 400, double.data);

const afterBooking = await call(`/api/client/availability?date=${day}&serviceId=${encodeURIComponent(serviceId)}`, { cookie: client });
check("занятый слот пропал из свободных", !afterBooking.data?.slots?.some((slot) => slot.start === freeStart));

const otherStart = availability.data?.slots?.[2]?.start;
const otherBooking = await call("/api/client/bookings", {
  method: "POST",
  cookie: client,
  body: { serviceId: service2Id, date: day, start: otherStart, customerName: "Мария", customerPhone: "+7 900 333-44-55" },
});
check("вторая услуга записана", otherBooking.status === 201, otherBooking.data);

const dayBookings = await call(`/api/client/bookings?from=${day}&to=${day}`, { cookie: client });
check("клиент видит, кто записан", dayBookings.status === 200 && dayBookings.data.bookings.length === 2, dayBookings.data);
check("в записи есть имя и телефон", dayBookings.data.bookings.some((item) => item.customerName === "Иван" && item.customerPhone.includes("111")));

const adminView = await call(`${ws}/bookings?from=${day}&to=${day}`, { cookie: admin });
check("админ видит записи клиента", adminView.status === 200 && adminView.data.bookings.length === 2);

const deleteBusyService = await call(`${ws}/services/${encodeURIComponent(serviceId)}`, { method: "DELETE", cookie: admin });
check("услугу с будущими записями не удалить", deleteBusyService.status === 400, deleteBusyService.data);

const cancel = await call(`/api/client/bookings/${encodeURIComponent(bookingId)}`, { method: "PATCH", cookie: client, body: { status: "cancelled" } });
check("запись отменена", cancel.status === 200 && cancel.data?.booking?.status === "cancelled", cancel.data);

const afterCancel = await call(`/api/client/availability?date=${day}&serviceId=${encodeURIComponent(serviceId)}`, { cookie: client });
check("после отмены слот снова свободен", afterCancel.data?.slots?.some((slot) => slot.start === freeStart));

const cancelled = await call(`/api/client/bookings?from=${day}&to=${day}`, { cookie: client });
check("отменённая запись скрыта из списка", cancelled.data.bookings.length === 1, cancelled.data.bookings.length);

// --- Пароли ---------------------------------------------------------------
console.log("\nПароли");
const changed = await call("/api/client/password", {
  method: "POST",
  cookie: client,
  body: { current: password, next: newPassword },
});
check("клиент сменил пароль", changed.status === 200, changed.data);
check("старый пароль больше не работает", (await call("/api/auth/login", { method: "POST", body: { login, password } })).status === 401);
check("новый пароль работает", (await call("/api/auth/login", { method: "POST", body: { login, password: newPassword } })).status === 200);

const reset = await call(`${ws}/password`, { method: "POST", cookie: admin, body: { password } });
check("админ сбросил пароль", reset.status === 200, reset.data);
check("сброшенный пароль работает", (await call("/api/auth/login", { method: "POST", body: { login, password } })).status === 200);

// --- Оффлайн клиента ------------------------------------------------------
const offline = await call(`/api/admin/clients/${clientId}`, { method: "PUT", cookie: admin, body: { active: false } });
check("клиента выключили", offline.status === 200 && offline.data?.client?.active === false, offline.data);
check("выключенный клиент не входит", (await call("/api/auth/login", { method: "POST", body: { login, password } })).status === 401);
check("старая сессия выключенного клиента закрыта", (await call("/api/client/profile", { cookie: client })).status === 401);

// --- Агент клиента --------------------------------------------------------
const agent = await call("/api/admin/agents", {
  method: "POST",
  cookie: admin,
  body: { name: `Секретарь ${login}`, instructions: "", webSearch: false, clientId },
});
check("агент привязан к клиенту", agent.status === 201 && agent.data?.agent?.clientId === clientId, agent.data);
const agentId = agent.data?.agent?.id;

const kept = await call(`/api/admin/agents/${agentId}`, {
  method: "PUT",
  cookie: admin,
  body: { name: `Секретарь ${login}`, instructions: "", webSearch: false },
});
check("правка без поля clientId не отвязывает агента", kept.status === 200 && kept.data?.agent?.clientId === clientId, kept.data);

// --- Удаление -------------------------------------------------------------
const removed = await call(`/api/admin/clients/${clientId}`, { method: "DELETE", cookie: admin });
check("клиент удалён", removed.status === 200, removed.data);
check("в списке его больше нет", (await call("/api/admin/clients", { cookie: admin })).data.clients.every((item) => item.id !== clientId));

const agentsAfter = await call("/api/admin/agents", { cookie: admin });
const detached = agentsAfter.data?.agents?.find((item) => item.id === agentId);
check("агент остался, но отвязан от клиента", Boolean(detached) && detached.clientId === "", detached);
if (agentId) await call(`/api/admin/agents/${encodeURIComponent(agentId)}`, { method: "DELETE", cookie: admin });

console.log(`\n${failures === 0 ? "Все проверки пройдены." : `Провалено проверок: ${failures}`}`);
process.exit(failures === 0 ? 0 : 1);
