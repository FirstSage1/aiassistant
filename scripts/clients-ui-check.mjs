/**
 * Снимки клиентской панели: админ создаёт клиента, услугу, расписание и запись,
 * затем клиент входит в свой кабинет.
 *
 * Запуск: node scripts/clients-ui-check.mjs
 * Нужны запущенные API (3001) и Vite (5173); BASE можно переопределить.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const base = process.env.UI_BASE ?? "http://localhost:5173";

function readEnv(name) {
  if (process.env[name]) return process.env[name];
  const text = fs.readFileSync(path.join(root, ".env"), "utf8");
  const line = text.split(/\r?\n/).find((row) => row.startsWith(`${name}=`));
  return line ? line.slice(name.length + 1).trim() : "";
}

const adminPassword = readEnv("ADMIN_PASSWORD");
const login = `ui-${Date.now().toString(36).slice(-5)}`;
const password = "secret123";

function shift(date, days) {
  const parsed = new Date(`${date}T00:00:00Z`);
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}

const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Moscow" }).format(new Date());
const bookDate = shift(today, 3);

const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--hide-scrollbars"] });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const errors = [];
page.on("console", (message) => {
  if (message.type() === "error") errors.push(message.text());
});
page.on("pageerror", (error) => errors.push(String(error)));

async function shot(name) {
  await page.screenshot({ path: name });
}

await page.goto(`${base}/#/admin`, { waitUntil: "networkidle" });
await page.locator('input[type="password"]').fill(adminPassword);
await page.getByRole("button", { name: "Войти", exact: true }).click();
await page.waitForTimeout(1200);

// Клиенты
await page.goto(`${base}/#/admin/clients`, { waitUntil: "networkidle" });
await page.waitForTimeout(600);
await shot("shot-clients-empty.png");

await page.getByRole("button", { name: "+ Новый клиент", exact: true }).first().click();
await page.getByLabel("Название бизнеса").fill("Салон «Ромашка»");
await page.getByLabel("Имя владельца").fill("Анна Петрова");
await page.getByLabel("Логин для входа").fill(login);
await page.getByLabel("Пароль", { exact: true }).fill(password);
await page.getByLabel("Контакт для связи").fill("+7 900 123-45-67");
await shot("shot-client-form.png");
await page.getByRole("button", { name: "Сохранить", exact: true }).click();
await page.waitForTimeout(1200);
await shot("shot-clients-list.png");

await page.getByRole("button", { name: "Открыть панель", exact: true }).last().click();
await page.waitForTimeout(1000);
await shot("shot-client-services-empty.png");

// Услуга
await page.getByRole("button", { name: "+ Услуга", exact: true }).click();
await page.getByLabel("Название", { exact: true }).fill("Стрижка");
await page.getByLabel("Описание").fill("Женская стрижка с укладкой");
await page.getByLabel("Длительность, мин").fill("60");
await page.getByLabel("Цена, ₽").fill("1500");
await page.getByRole("button", { name: "Сохранить", exact: true }).click();
await page.waitForTimeout(1000);
await shot("shot-client-services.png");

// Расписание
await page.getByRole("button", { name: "Расписание", exact: true }).click();
await page.waitForTimeout(600);
const saturday = page.locator(".day-row").nth(5).locator('input[type="checkbox"]');
if (!(await saturday.isChecked())) await saturday.check();
await page.getByRole("button", { name: "Сохранить", exact: true }).click();
await page.waitForTimeout(1200);
await shot("shot-client-schedule.png");

// Записи
await page.getByRole("button", { name: "Записи", exact: true }).click();
await page.waitForTimeout(500);
await page.locator('input[type="date"]').fill(bookDate);
await page.waitForTimeout(1200);
await shot("shot-client-bookings-empty.png");

await page.locator(".slot-chip").first().click();
await page.getByLabel("Имя клиента").fill("Иван Смирнов");
await page.getByLabel("Телефон").fill("+7 900 555-66-77");
await page.getByLabel("Комментарий").fill("Первый раз");
await shot("shot-client-booking-form.png");
await page.getByRole("button", { name: "Записать", exact: true }).click();
await page.waitForTimeout(1400);
await shot("shot-client-bookings.png");

// Настройки
await page.getByRole("button", { name: "Настройки", exact: true }).click();
await page.waitForTimeout(500);
await shot("shot-client-settings.png");

// Выход и вход клиента
await page.getByRole("button", { name: "Выйти", exact: true }).click();
await page.waitForTimeout(800);
await page.goto(`${base}/#/client`, { waitUntil: "networkidle" });
await page.waitForTimeout(500);
await shot("shot-client-login.png");
await page.locator('input[autocomplete="username"]').fill(login);
await page.locator('input[type="password"]').fill(password);
await page.getByRole("button", { name: "Войти", exact: true }).click();
await page.waitForTimeout(1600);
await shot("shot-client-home.png");

// Клиент не попадает в админку
await page.goto(`${base}/#/admin/clients`, { waitUntil: "networkidle" });
await page.waitForTimeout(800);
console.log("URL после #/admin/clients у клиента:", page.url());

// Записи клиента после входа
await page.goto(`${base}/#/client/bookings`, { waitUntil: "networkidle" });
await page.waitForTimeout(500);
await page.locator('input[type="date"]').fill(bookDate);
await page.waitForTimeout(1200);
await shot("shot-client-bookings-client.png");

console.log("LOGIN:", login);
console.log("ERRORS:", errors.length ? JSON.stringify(errors, null, 2) : "none");
await browser.close();
