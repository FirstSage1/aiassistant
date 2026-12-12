/**
 * РџСЂРѕРІРµСЂРєРё РІС‚РѕСЂРѕР№ РІРѕР»РЅС‹: РјР°СЃС‚РµСЂР°, РёСЃРєР»СЋС‡РµРЅРёСЏ, РїСѓР±Р»РёС‡РЅР°СЏ Р·Р°РїРёСЃСЊ, РїСЂР°РІРєР° Р·Р°РїРёСЃРё,
 * СѓРІРµРґРѕРјР»РµРЅРёСЏ. РЎРµСЂРІРµСЂ СѓР¶Рµ РїРѕРґРЅСЏС‚ РЅР° BASE, DATA_DIR вЂ” РІСЂРµРјРµРЅРЅС‹Р№.
 *
 *   $env:BASE="http://127.0.0.1:3003"; node scripts/clients-v2-check.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const base = process.env.BASE ?? "http://127.0.0.1:3003";
const env = fs.readFileSync(path.join(root, ".env"), "utf8");
const adminPassword = env.split(/\r?\n/).find((line) => line.startsWith("ADMIN_PASSWORD=")).split("=")[1].trim();

let failures = 0;

function check(name, condition, details) {
  if (condition) {
    console.log(`  ok  ${name}`);
  } else {
    failures += 1;
    console.log(`  FAIL ${name}`);
    if (details !== undefined) console.log("       ", JSON.stringify(details).slice(0, 600));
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
  body: { name: "РЎР°Р»РѕРЅ Р’РµРєС‚РѕСЂ", ownerName: "РћР»СЊРіР°", login, password: "secret123", contact: "+7 900 111-22-33" },
});
const clientId = created.data?.client?.id;
check("РєР»РёРµРЅС‚ СЃРѕР·РґР°РЅ", created.status === 201 && Boolean(clientId), created.data);

const service = await call(`/api/admin/clients/${clientId}/services`, {
  method: "POST",
  cookie: admin,
  body: { name: "РЎС‚СЂРёР¶РєР°", durationMinutes: 60, price: 1500, active: true },
});
const serviceId = service.data?.service?.id;
check("СѓСЃР»СѓРіР° СЃРѕР·РґР°РЅР°", service.status === 201 && Boolean(serviceId), service.data);

const masterA = await call(`/api/admin/clients/${clientId}/masters`, { method: "POST", cookie: admin, body: { name: "РђРЅРЅР°" } });
const masterB = await call(`/api/admin/clients/${clientId}/masters`, { method: "POST", cookie: admin, body: { name: "Р‘РѕСЂРёСЃ" } });
check("РјР°СЃС‚РµСЂР° СЃРѕР·РґР°РЅС‹", masterA.status === 201 && masterB.status === 201, { a: masterA.data, b: masterB.data });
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
      { date: "2027-01-19", closed: true, windows: [], note: "Р’С‹С…РѕРґРЅРѕР№" },
      { date: "2027-01-20", closed: false, windows: [{ start: "12:00", end: "14:00" }], note: "РљРѕСЂРѕС‚РєРёР№ РґРµРЅСЊ" },
    ],
  },
});
check("РёСЃРєР»СЋС‡РµРЅРёСЏ СЃРѕС…СЂР°РЅРµРЅС‹", schedule.status === 200 && schedule.data.client.exceptions.length === 2, schedule.data);

const closed = await call(`/api/admin/clients/${clientId}/availability?date=2027-01-19&serviceId=${serviceId}`, { cookie: admin });
check("РІС‹С…РѕРґРЅРѕР№: РѕРєРѕРЅ РЅРµС‚", closed.status === 200 && closed.data.slots.length === 0 && closed.data.windows.length === 0, closed.data);

const short = await call(`/api/admin/clients/${clientId}/availability?date=2027-01-20&serviceId=${serviceId}`, { cookie: admin });
check(
  "РёСЃРєР»СЋС‡РµРЅРёРµ РјРµРЅСЏРµС‚ РѕРєРЅР° РЅР° РґР°С‚Сѓ",
  short.status === 200 && short.data.slots[0]?.start === "12:00" && short.data.slots.at(-1)?.start === "13:00",
  short.data,
);

const day = "2027-01-18";
const first = await call(`/api/admin/clients/${clientId}/bookings`, {
  method: "POST",
  cookie: admin,
  body: { serviceId, date: day, start: "10:00", masterId: a, customerName: "РРІР°РЅ", customerPhone: "+7 900 000-00-01", comment: "" },
});
const second = await call(`/api/admin/clients/${clientId}/bookings`, {
  method: "POST",
  cookie: admin,
  body: { serviceId, date: day, start: "10:00", masterId: b, customerName: "РџС‘С‚СЂ", customerPhone: "+7 900 000-00-02", comment: "" },
});
check("РґРІР° РјР°СЃС‚РµСЂР° РїСЂРёРЅРёРјР°СЋС‚ РѕРґРЅРѕ РІСЂРµРјСЏ", first.status === 201 && second.status === 201, { first: first.data, second: second.data });

const third = await call(`/api/admin/clients/${clientId}/bookings`, {
  method: "POST",
  cookie: admin,
  body: { serviceId, date: day, start: "10:00", customerName: "РўСЂРµС‚РёР№", customerPhone: "+7 900 000-00-03", comment: "" },
});
check("С‚СЂРµС‚СЊРµРіРѕ РЅР° Р·Р°РЅСЏС‚РѕРµ РІСЂРµРјСЏ РЅРµ Р·Р°РїРёСЃР°С‚СЊ", third.status === 400, third.data);

const again = await call(`/api/admin/clients/${clientId}/bookings`, {
  method: "POST",
  cookie: admin,
  body: { serviceId, date: day, start: "10:00", masterId: a, customerName: "Р•С‰С‘", customerPhone: "+7 900 000-00-04", comment: "" },
});
check("Р·Р°РЅСЏС‚РѕРіРѕ РјР°СЃС‚РµСЂР° РЅРµ Р·Р°РїРёСЃР°С‚СЊ", again.status === 400, again.data);

const bookingId = first.data?.booking?.id;
const moved = await call(`/api/admin/clients/${clientId}/bookings/${bookingId}`, {
  method: "PATCH",
  cookie: admin,
  body: { start: "11:00", customerName: "РРІР°РЅ РџРµС‚СЂРѕРІ", customerPhone: "+7 900 000-00-09" },
});
check(
  "Р·Р°РїРёСЃСЊ РїРµСЂРµРЅРµСЃРµРЅР° Рё РёСЃРїСЂР°РІР»РµРЅР°",
  moved.status === 200 && moved.data.booking.start === "11:00" && moved.data.booking.customerName === "РРІР°РЅ РџРµС‚СЂРѕРІ",
  moved.data,
);

const slotsAfter = await call(`/api/admin/clients/${clientId}/availability?date=${day}&serviceId=${serviceId}`, { cookie: admin });
check("РѕСЃРІРѕР±РѕРґРёРІС€РµРµСЃСЏ РІСЂРµРјСЏ РІРµСЂРЅСѓР»РѕСЃСЊ РІ СЃР»РѕС‚С‹", slotsAfter.data.slots.some((slot) => slot.start === "10:00"), slotsAfter.data);

const publicInfo = await call(`/api/public/${clientId}`);
check(
  "РїСѓР±Р»РёС‡РЅР°СЏ СЃС‚СЂР°РЅРёС†Р° РІРёРґРёС‚ СѓСЃР»СѓРіРё Рё РјР°СЃС‚РµСЂРѕРІ",
  publicInfo.status === 200 && publicInfo.data.enabled && publicInfo.data.services.length === 1 && publicInfo.data.masters.length === 2,
  publicInfo.data,
);

const publicSlots = await call(`/api/public/${clientId}/slots?date=2027-01-21&serviceId=${serviceId}`);
check("РїСѓР±Р»РёС‡РЅС‹Рµ РѕРєРЅР° РїСЂРёС…РѕРґСЏС‚ Р±РµР· РІС…РѕРґР°", publicSlots.status === 200 && publicSlots.data.slots.length > 0, publicSlots.data);

const publicBooking = await call(`/api/public/${clientId}/bookings`, {
  method: "POST",
  body: {
    serviceId,
    date: "2027-01-21",
    start: publicSlots.data.slots[0].start,
    customerName: "РћРЅР»Р°Р№РЅ РљР»РёРµРЅС‚",
    customerPhone: "+7 900 555-44-33",
    comment: "РЎ РїСѓР±Р»РёС‡РЅРѕР№ СЃС‚СЂР°РЅРёС†С‹",
    website: "",
  },
});
check("РїСѓР±Р»РёС‡РЅР°СЏ Р·Р°РїРёСЃСЊ СЃРѕР·РґР°РЅР°", publicBooking.status === 201 && publicBooking.data.booking.id, publicBooking.data);
check("РїСѓР±Р»РёС‡РЅРѕР№ Р·Р°РїРёСЃРё РЅР°Р·РЅР°С‡РµРЅ РјР°СЃС‚РµСЂ", Boolean(publicBooking.data?.booking?.masterName), publicBooking.data);

const panelBookings = await call(`/api/admin/clients/${clientId}/bookings?from=2027-01-21&to=2027-01-21`, { cookie: admin });
check(
  "РїСѓР±Р»РёС‡РЅР°СЏ Р·Р°РїРёСЃСЊ РІРёРґРЅР° РІ РїР°РЅРµР»Рё СЃ РёСЃС‚РѕС‡РЅРёРєРѕРј",
  panelBookings.status === 200 && panelBookings.data.bookings.some((item) => item.source === "public"),
  panelBookings.data,
);

const notifications = await call(`/api/admin/clients/${clientId}/notifications`, { cookie: admin });
check("СѓРІРµРґРѕРјР»РµРЅРёСЏ СЃС‡РёС‚Р°СЋС‚ РЅРѕРІС‹Рµ Р·Р°РїРёСЃРё", notifications.status === 200 && notifications.data.unseen >= 3, notifications.data);

const seen = await call(`/api/admin/clients/${clientId}/notifications/seen`, { method: "POST", cookie: admin });
const afterSeen = await call(`/api/admin/clients/${clientId}/notifications`, { cookie: admin });
check("РїРѕСЃР»Рµ РїСЂРѕСЃРјРѕС‚СЂР° СЃС‡С‘С‚С‡РёРє РѕР±РЅСѓР»РёР»СЃСЏ", seen.status === 200 && afterSeen.data.unseen === 0, afterSeen.data);

const testNotify = await call(`/api/admin/clients/${clientId}/notifications/test`, { method: "POST", cookie: admin });
check("Р±РµР· Telegram-Р±РѕС‚Р° РїСЂРѕРІРµСЂРєР° РґР°С‘С‚ РїРѕРЅСЏС‚РЅСѓСЋ РѕС€РёР±РєСѓ", testNotify.status === 400 && /Telegram|Р°РіРµРЅС‚Р°/i.test(testNotify.data?.error?.message ?? ""), testNotify.data);

const deleteMaster = await call(`/api/admin/clients/${clientId}/masters/${a}`, { method: "DELETE", cookie: admin });
check("РјР°СЃС‚РµСЂР° СЃ Р±СѓРґСѓС‰РёРјРё Р·Р°РїРёСЃСЏРјРё РЅРµ СѓРґР°Р»РёС‚СЊ", deleteMaster.status === 400, deleteMaster.data);

const cancelled = await call(`/api/admin/clients/${clientId}/bookings/${bookingId}`, {
  method: "PATCH",
  cookie: admin,
  body: { status: "cancelled" },
});
check("Р·Р°РїРёСЃСЊ РѕС‚РјРµРЅРµРЅР°", cancelled.status === 200 && cancelled.data.booking.status === "cancelled", cancelled.data);

const removed = await call(`/api/admin/clients/${clientId}`, { method: "DELETE", cookie: admin });
check("РєР»РёРµРЅС‚ СѓРґР°Р»С‘РЅ РІРјРµСЃС‚Рµ СЃ Р·Р°РїРёСЃСЏРјРё", removed.status === 200, removed.data);

console.log(failures === 0 ? "\nР’СЃРµ РїСЂРѕРІРµСЂРєРё РїСЂРѕР№РґРµРЅС‹." : `\nРџСЂРѕРІР°Р»РµРЅРѕ РїСЂРѕРІРµСЂРѕРє: ${failures}`);
process.exitCode = failures === 0 ? 0 : 1;

