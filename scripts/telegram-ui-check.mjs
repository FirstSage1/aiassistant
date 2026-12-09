/**
 * Снимок панели агентов с подключённым Telegram-ботом.
 * Поднимает фальшивый Bot API и DeepSeek, сервер с временным DATA_DIR и
 * показывает карточку агента с ботом. Запуск: node scripts/telegram-ui-check.mjs
 */
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { chromium } from "playwright-core";

const root = path.resolve(import.meta.dirname, "..");
const TOKEN = "101010:TEST-telegram-token";
const BOT_USERNAME = "ai_secretary_test_bot";
const TG_PORT = 3098;
const DEEPSEEK_PORT = 3099;
const APP_PORT = 3008;

function json(res, payload) {
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify(payload));
}

const telegram = http.createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  const method = (req.url ?? "").split("/").pop() ?? "";

  if (method === "getUpdates") {
    await new Promise((resolve) => setTimeout(resolve, 300));
    return json(res, { ok: true, result: [] });
  }
  if (method === "getMe") {
    return json(res, { ok: true, result: { id: 42, is_bot: true, first_name: "Секретарь", username: BOT_USERNAME } });
  }
  if (method === "sendMessage" || method === "editMessageText") {
    let payload = {};
    try {
      payload = JSON.parse(body);
    } catch {
      // пусто
    }
    return json(res, {
      ok: true,
      result: {
        message_id: 100,
        date: Math.floor(Date.now() / 1000),
        chat: { id: payload.chat_id ?? 777, type: "private" },
        text: payload.text ?? "",
      },
    });
  }
  return json(res, { ok: true, result: true });
});

const deepseek = http.createServer((req, res) => {
  if (!req.url?.includes("/chat/completions")) return res.writeHead(404).end();
  res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8" });
  res.write('data: {"id":"m","object":"chat.completion.chunk","created":0,"model":"deepseek-4.1-flash","choices":[{"index":0,"delta":{"content":"Ок"},"finish_reason":null}]}\n\n');
  res.write('data: {"id":"m","object":"chat.completion.chunk","created":0,"model":"deepseek-4.1-flash","choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":1,"total_tokens":2}}\n\n');
  res.end("data: [DONE]\n\n");
});

const listen = (server, port) => new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function tempDataDir() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "tg-ui-"));
  const now = new Date().toISOString();
  fs.writeFileSync(
    path.join(dataDir, "agents.json"),
    JSON.stringify(
      {
        version: 1,
        agents: [
          {
            id: "sekretar-tg",
            name: "Секретарь",
            emoji: "🗂",
            description: "Отвечает клиентам в Telegram",
            instructions: "Ты — секретарь компании. Отвечай коротко.",
            model: "",
            webSearch: false,
            memory: true,
            attachments: false,
            telegramToken: TOKEN,
            createdAt: now,
            updatedAt: now,
          },
          {
            id: "pomoschnik-web",
            name: "Помощник",
            emoji: "🧠",
            description: "Помогает с текстами — только в вебе",
            instructions: "Ты — редактор.",
            model: "",
            webSearch: false,
            memory: true,
            attachments: false,
            telegramToken: "",
            createdAt: now,
            updatedAt: now,
          },
        ],
      },
      null,
      2,
    ),
  );
  return dataDir;
}

await listen(telegram, TG_PORT);
await listen(deepseek, DEEPSEEK_PORT);

const dataDir = tempDataDir();
const child = spawn(process.execPath, ["dist-server/index.mjs"], {
  cwd: root,
  env: {
    ...process.env,
    ADMIN_PASSWORD: "test-password",
    SESSION_SECRET: "test-session-secret-0123456789",
    DEEPSEEK_API_KEY: "mock-key",
    DEEPSEEK_BASE_URL: `http://127.0.0.1:${DEEPSEEK_PORT}`,
    TELEGRAM_API_BASE: `http://127.0.0.1:${TG_PORT}`,
    TELEGRAM_RECEIVE: "polling",
    DATA_DIR: dataDir,
    PORT: String(APP_PORT),
    NODE_ENV: "test",
  },
  stdio: ["ignore", "pipe", "pipe"],
});

let logs = "";
child.stdout.on("data", (chunk) => (logs += chunk));
child.stderr.on("data", (chunk) => (logs += chunk));

const base = `http://127.0.0.1:${APP_PORT}`;
let browser;
try {
  const started = Date.now();
  while (!/бот @\S+ на связи/.test(logs)) {
    if (Date.now() - started > 45_000) throw new Error("бот не запустился:\n" + logs);
    await wait(200);
  }

  browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--hide-scrollbars"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));

  await page.goto(base, { waitUntil: "networkidle" });
  await page.locator('input[type="password"]').fill("test-password");
  await page.getByRole("button", { name: "Войти" }).click();
  await page.waitForTimeout(1200);
  await page.goto(`${base}/#/admin`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1200);

  const chip = page.getByText(`@${BOT_USERNAME}`, { exact: false }).first();
  await chip.waitFor({ timeout: 15_000 });
  const chipText = (await chip.textContent())?.trim();
  const href = await chip.getAttribute("href");
  const pageText = await page.locator(".admin-main").innerText();

  await page.screenshot({ path: path.join(root, "shot-telegram.png") });

  console.log("чип:", JSON.stringify(chipText), "ссылка:", href);
  console.log("ошибки страницы:", errors.length ? JSON.stringify(errors) : "нет");

  if (!chipText?.includes(BOT_USERNAME) || href !== `https://t.me/${BOT_USERNAME}`) {
    throw new Error("чип Telegram неверный");
  }
  if (!pageText.includes("Помощник")) {
    throw new Error("второй агент без бота не показан");
  }
  if (pageText.includes("Telegram: не запустился")) throw new Error("бот помечен как сломанный");
} finally {
  await browser?.close();
  child.kill();
  telegram.close();
  deepseek.close();
  await wait(300);
}
console.log("ПАНЕЛЬ ПОКАЗЫВАЕТ БОТА: shot-telegram.png");
