/**
 * Проверки второй волны: мастера, исключения, публичная запись, управление
 * записью по ссылке, правка и уведомления.
 *
 *   $env:BASE="http://127.0.0.1:3003"; node scripts/clients-v2-check.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const base = process.env.BASE ?? "http://127.0.0.1:3003";
const envFile = fs.existsSync(path.join(root, ".env")) ? fs.readFileSync(path.join(root, ".env"), "utf8") : "";
const filePassword = envFile.split(/\r?\n/).find((line) => line.startsWith("ADMIN_PASSWORD="))?.split("=").slice(1).join("=").trim();
const adminPassword = process.env.ADMIN_PASSWORD?.trim() || filePassword;
if (!adminPassword) throw new Error("Не задан ADMIN_PASSWORD");

let failures = 0;

function check(name, condition, details) {
  if (condition) {
    console.log(`  ok  ${name}`);
  } else {
    failures += 1;
    console.log(`  FAIL ${name}`);
    if (details !== undefined) console.log("       ", JSON.stringify(details).slice(0, 700));
  }
}

async function call(pathname, { method = "GET", body, cookie, baseUrl = base } = {}) {
  const response = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(cookie ? { cookie } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  const set = response.headers.getSetCookie?.() ?? [];
  const session = set.map((value) => value.split(";")[0]).find((value) => value.startsWith("ah_session="));
  return { status: response.status, data, cookie: session };
}

const admin = (await call("/api/auth/login", { method: "POST", body: { password: adminPassword } })).cookie;
const suffix = Date.now().toString(36).slice(-5);
const login = `v2-${suffix}`;

const created = await call("/api/admin/clients", {
  method: "POST",
  cookie: admin,
  body: { name: "Салон Вектор", ownerName: "Ольга", login, password: "secret123", contact: "+7 900 111-22-33" },
});
const clientId = created.data?.client?.id;
check("клиент создан", created.status === 201 && Boolean(clientId), created.data);

const service = await call(`/api/admin/clients/${clientId}/services`, {
  method: "POST",
  cookie: admin,
  body: { name: "Стрижка", durationMinutes: 60, price: 1500, active: true },
});
const serviceId = service.data?.service?.id;
check("услуга создана", service.status === 201 && Boolean(serviceId), service.data);

const masterA = await call(`/api/admin/clients/${clientId}/masters`, { method: "POST", cookie: admin, body: { name: "Анна" } });
const masterB = await call(`/api/admin/clients/${clientId}/masters`, { method: "POST", cookie: admin, body: { name: "Борис" } });
check("мастера созданы", masterA.status === 201 && masterB.status === 201, { a: masterA.data, b: masterB.data });
const a = masterA.data?.master?.id;
const b = masterB.data?.master?.id;

const profile = (await call(`/api/admin/clients/${clientId}`, { cookie: admin })).data.client;
const schedule = await call(`/api/admin/clients/${clientId}/schedule`, {
  method: "PUT",
  cookie: admin,
  body: {
    schedule: profile.schedule,
    settings: profile.settings,
    exceptions: [
      { date: "2027-01-19", closed: true, windows: [], note: "Выходной" },
      { date: "2027-01-20", closed: false, windows: [{ start: "12:00", end: "14:00" }], note: "Короткий день" },
    ],
  },
});
check("исключения сохранены", schedule.status === 200 && schedule.data.client.exceptions.length === 2, schedule.data);

const closed = await call(`/api/admin/clients/${clientId}/availability?date=2027-01-19&serviceId=${serviceId}`, { cookie: admin });
check("выходной: окон нет", closed.status === 200 && closed.data.slots.length === 0 && closed.data.windows.length === 0, closed.data);

const short = await call(`/api/admin/clients/${clientId}/availability?date=2027-01-20&serviceId=${serviceId}`, { cookie: admin });
check(
  "исключение меняет окна на дату",
  short.status === 200 && short.data.slots[0]?.start === "12:00" && short.data.slots.at(-1)?.start === "13:00",
  short.data,
);

const day = "2027-01-18";
const first = await call(`/api/admin/clients/${clientId}/bookings`, {
  method: "POST",
  cookie: admin,
  body: { serviceId, date: day, start: "10:00", masterId: a, customerName: "Иван", customerPhone: "+7 900 000-00-01", comment: "" },
});
const second = await call(`/api/admin/clients/${clientId}/bookings`, {
  method: "POST",
  cookie: admin,
  body: { serviceId, date: day, start: "10:00", masterId: b, customerName: "Пётр", customerPhone: "+7 900 000-00-02", comment: "" },
});
check("два мастера принимают одно время", first.status === 201 && second.status === 201, { first: first.data, second: second.data });

const third = await call(`/api/admin/clients/${clientId}/bookings`, {
  method: "POST",
  cookie: admin,
  body: { serviceId, date: day, start: "10:00", customerName: "Третий", customerPhone: "+7 900 000-00-03", comment: "" },
});
check("третьего на занятое время не записать", third.status === 400, third.data);

const again = await call(`/api/admin/clients/${clientId}/bookings`, {
  method: "POST",
  cookie: admin,
  body: { serviceId, date: day, start: "10:00", masterId: a, customerName: "Ещё", customerPhone: "+7 900 000-00-04", comment: "" },
});
check("занятого мастера не записать", again.status === 400, again.data);

const bookingId = first.data?.booking?.id;
const moved = await call(`/api/admin/clients/${clientId}/bookings/${bookingId}`, {
  method: "PATCH",
  cookie: admin,
  body: { start: "11:00", customerName: "Иван Петров", customerPhone: "+7 900 000-00-09" },
});
check(
  "запись перенесена и исправлена",
  moved.status === 200 && moved.data.booking.start === "11:00" && moved.data.booking.customerName === "Иван Петров",
  moved.data,
);

const slotsAfter = await call(`/api/admin/clients/${clientId}/availability?date=${day}&serviceId=${serviceId}`, { cookie: admin });
check("освободившееся время вернулось в слоты", slotsAfter.data.slots.some((slot) => slot.start === "10:00"), slotsAfter.data);

const publicInfo = await call(`/api/public/${clientId}`);
check(
  "публичная страница видит услуги и мастеров",
  publicInfo.status === 200 && publicInfo.data.enabled && publicInfo.data.services.length === 1 && publicInfo.data.masters.length === 2,
  publicInfo.data,
);

const publicSlots = await call(`/api/public/${clientId}/slots?date=2027-01-21&serviceId=${serviceId}`);
check("публичные окна приходят без входа", publicSlots.status === 200 && publicSlots.data.slots.length > 0, publicSlots.data);

const publicStart = publicSlots.data.slots[0].start;
const publicBooking = await call(`/api/public/${clientId}/bookings`, {
  method: "POST",
  body: {
    serviceId,
    date: "2027-01-21",
    start: publicStart,
    customerName: "Онлайн Клиент",
    customerPhone: "+7 900 555-44-33",
    comment: "С публичной страницы",
    website: "",
  },
});
check("публичная запись создана", publicBooking.status === 201 && publicBooking.data.booking.id, publicBooking.data);
check("публичной записи назначен мастер", Boolean(publicBooking.data?.booking?.masterName), publicBooking.data);

const manageToken = publicBooking.data?.booking?.manageToken;
const publicBookingId = publicBooking.data?.booking?.id;
check("для записи выдана ссылка управления", Boolean(manageToken), publicBooking.data);

const managed = await call(
  `/api/public/${clientId}/bookings/${publicBookingId}/manage?token=${encodeURIComponent(manageToken)}`,
);
check(
  "посетитель открывает свою запись по ссылке",
  managed.status === 200 && managed.data.booking.id === publicBookingId,
  managed.data,
);

const badManage = await call(`/api/public/${clientId}/bookings/${publicBookingId}/manage?token=подделка`);
check("без правильного токена запись не открыть", badManage.status === 403, badManage.data);

const secondStart = publicSlots.data.slots.find((slot) => slot.start !== publicStart)?.start;
const movedPublic = await call(`/api/public/${clientId}/bookings/${publicBookingId}/manage`, {
  method: "PATCH",
  body: { token: manageToken, date: "2027-01-21", start: secondStart },
});
check(
  "посетитель переносит запись на другое время",
  movedPublic.status === 200 && movedPublic.data.booking.start === secondStart,
  movedPublic.data,
);

const panelMoved = await call(`/api/admin/clients/${clientId}/bookings?from=2027-01-21&to=2027-01-21`, { cookie: admin });
check(
  "перенос посетителя виден в панели",
  panelMoved.data.bookings.some((item) => item.id === publicBookingId && item.start === secondStart),
  panelMoved.data,
);

const panelLink = await call(`/api/admin/clients/${clientId}/bookings/${publicBookingId}/manage-link`, { cookie: admin });
check(
  "панель может скопировать ссылку для клиента",
  panelLink.status === 200 && panelLink.data.path.includes("/manage/") && Boolean(panelLink.data.token),
  panelLink.data,
);

const publicCancelled = await call(`/api/public/${clientId}/bookings/${publicBookingId}/manage`, {
  method: "PATCH",
  body: { token: manageToken, action: "cancel" },
});
check(
  "посетитель отменяет запись",
  publicCancelled.status === 200 && publicCancelled.data.booking.status === "cancelled",
  publicCancelled.data,
);

const managedAfterCancel = await call(
  `/api/public/${clientId}/bookings/${publicBookingId}/manage?token=${encodeURIComponent(manageToken)}`,
);
check(
  "после отмены ссылка показывает статус «отменена»",
  managedAfterCancel.status === 200 && managedAfterCancel.data.booking.status === "cancelled",
  managedAfterCancel.data,
);

const notifications = await call(`/api/admin/clients/${clientId}/notifications`, { cookie: admin });
check("уведомления считают новые записи", notifications.status === 200 && notifications.data.unseen >= 2, notifications.data);

const seen = await call(`/api/admin/clients/${clientId}/notifications/seen`, { method: "POST", cookie: admin });
const afterSeen = await call(`/api/admin/clients/${clientId}/notifications`, { cookie: admin });
check("после просмотра счётчик обнулился", seen.status === 200 && afterSeen.data.unseen === 0, afterSeen.data);

const testNotify = await call(`/api/admin/clients/${clientId}/notifications/test`, { method: "POST", cookie: admin });
check("без Telegram-бота проверка даёт понятную ошибку", testNotify.status === 400 && /Telegram|агента/i.test(testNotify.data?.error?.message ?? ""), testNotify.data);

const deleteMaster = await call(`/api/admin/clients/${clientId}/masters/${a}`, { method: "DELETE", cookie: admin });
check("мастера с будущими записями не удалить", deleteMaster.status === 400, deleteMaster.data);

const cancelled = await call(`/api/admin/clients/${clientId}/bookings/${bookingId}`, {
  method: "PATCH",
  cookie: admin,
  body: { status: "cancelled" },
});
check("запись отменена", cancelled.status === 200 && cancelled.data.booking.status === "cancelled", cancelled.data);

const removed = await call(`/api/admin/clients/${clientId}`, { method: "DELETE", cookie: admin });
check("клиент удалён вместе с записями", removed.status === 200, removed.data);

console.log(failures === 0 ? "\nВсе проверки пройдены." : `\nПровалено проверок: ${failures}`);
process.exitCode = failures === 0 ? 0 : 1;
