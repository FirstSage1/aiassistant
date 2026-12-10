/**
 * Снимок панели: карточка агента с сообществом ВКонтакте и поля подключения в форме.
 * Поднимает фальшивый VK API и DeepSeek, сервер со временным DATA_DIR; сообщество
 * подключается при старте (PUBLIC_URL), панель показывает чип «ВК · адрес».
 * Запуск: node scripts/vk-ui-check.mjs (нужна сборка dist-server).
 */
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { chromium } from "playwright-core";

const root = path.resolve(import.meta.dirname, "..");
const TOKEN = "vk1.a.TEST-community-token";
const GROUP = { id: 777001, name: "Тестовое сообщество", screen_name: "test_community" };
const CONFIRMATION = "conf-7f3a91";
const VK_PORT = 3097;
const DEEPSEEK_PORT = 3099;
const APP_PORT = 3013;
const BASE = `http://127.0.0.1:${APP_PORT}`;

function json(res, payload) {
  res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

const servers = new Map();
function confirm(item) {
  void fetch(item.url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: "confirmation", group_id: GROUP.id, secret: item.secret_key }),
    signal: AbortSignal.timeout(10_000),
  })
    .then(async (response) => {
      item.status = (await response.text()).trim() === CONFIRMATION && response.ok ? "ok" : "failed";
    })
    .catch(() => {
      item.status = "failed";
    });
}

const vk = http.createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  const form = new URLSearchParams(body);
  const method = (req.url ?? "").split("/method/")[1] ?? "";

  switch (method) {
    case "groups.getById":
      return json(res, { response: [{ id: GROUP.id, name: GROUP.name, screen_name: GROUP.screen_name }] });
    case "groups.getCallbackConfirmationCode":
      return json(res, { response: CONFIRMATION });
    case "groups.getCallbackServers":
      return json(res, { response: { count: servers.size, items: [...servers.values()] } });
    case "groups.addCallbackServer": {
      const item = {
        id: 101,
        title: form.get("title") ?? "",
        url: form.get("url") ?? "",
        secret_key: form.get("secret_key") ?? "",
        status: "wait",
      };
      servers.set(item.url, item);
      void confirm(item);
      return json(res, { response: { server_id: item.id } });
    }
    case "groups.setCallbackSettings":
      return json(res, { response: 1 });
    case "users.get":
      return json(res, { response: [{ id: 1, first_name: "Иван" }] });
    default:
      return json(res, { response: 1 });
  }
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
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "vk-ui-"));
  const now = new Date().toISOString();
  fs.writeFileSync(
    path.join(dataDir, "agents.json"),
    JSON.stringify(
      {
        version: 1,
        agents: [
          {
            id: "sekretar-vk",
            name: "Секретарь",
            emoji: "🗂",
            description: "Отвечает клиентам во ВКонтакте",
            instructions: "Ты — секретарь компании. Отвечай коротко.",
            model: "",
            webSearch: false,
            memory: true,
            attachments: false,
            telegramToken: "",
            vkToken: TOKEN,
            vkGroup: GROUP.screen_name,
            vkConfirmation: "",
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
            vkToken: "",
            vkGroup: "",
            vkConfirmation: "",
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

await listen(vk, VK_PORT);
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
    VK_API_BASE: `http://127.0.0.1:${VK_PORT}`,
    PUBLIC_URL: BASE,
    DATA_DIR: dataDir,
    PORT: String(APP_PORT),
    NODE_ENV: "test",
  },
  stdio: ["ignore", "pipe", "pipe"],
});

let logs = "";
child.stdout.on("data", (chunk) => (logs += chunk));
child.stderr.on("data", (chunk) => (logs += chunk));

let browser;
try {
  const started = Date.now();
  while (!/сообщество «Тестовое сообщество» на связи/.test(logs)) {
    if (Date.now() - started > 45_000) throw new Error("сообщество не подключилось:\n" + logs);
    await wait(200);
  }

  browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--hide-scrollbars"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 980 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));

  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.locator('input[type="password"]').fill("test-password");
  await page.getByRole("button", { name: "Войти" }).click();
  await page.waitForTimeout(1200);
  await page.goto(`${BASE}/#/admin`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1200);

  const chip = page.getByText(`ВК · ${GROUP.screen_name}`, { exact: false }).first();
  await chip.waitFor({ timeout: 15_000 });
  const chipText = (await chip.textContent())?.trim();
  const href = await chip.getAttribute("href");
  await page.screenshot({ path: path.join(root, "shot-vk.png") });
  if (await page.getByText("ВК: настройки вручную").count()) {
    throw new Error("панель показывает предупреждение о настройке вручную");
  }

  // Форма карточки: поля подключения сообщества и адрес приёма.
  await page.locator(".agent-card", { hasText: "Секретарь" }).getByRole("button", { name: "Изменить" }).click();
  await page.getByText("Токен сообщества ВКонтакте").waitFor({ timeout: 15_000 });
  await page.getByText("Адрес Callback API").waitFor({ timeout: 15_000 });
  await page.getByText("Токен сообщества ВКонтакте").scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  const formText = await page.locator(".modal").innerText();
  await page.screenshot({ path: path.join(root, "shot-vk-form.png") });

  console.log("чип:", JSON.stringify(chipText), "ссылка:", href);
  console.log("ошибки страницы:", errors.length ? JSON.stringify(errors) : "нет");

  if (!chipText?.includes(GROUP.screen_name)) throw new Error("чип ВК неверный");
  if (href !== `https://vk.me/${GROUP.screen_name}`) throw new Error(`ссылка чипа ВК: ${href}`);
  if (!formText.includes("Сообщество ВКонтакте")) throw new Error("в форме нет поля сообщества");
  if (!formText.includes(`${BASE}/api/vk/sekretar-vk/vk/callback`)) throw new Error("в форме нет адреса приёма");
  if (formText.includes("ВК не подключился")) throw new Error("сообщество помечено как сломанное");
} finally {
  await browser?.close();
  child.kill();
  vk.close();
  deepseek.close();
  await wait(300);
}
console.log("ПАНЕЛЬ ПОКАЗЫВАЕТ СООБЩЕСТВО: shot-vk.png, shot-vk-form.png");
