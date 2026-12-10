import path from "node:path";

try {
  process.loadEnvFile(path.resolve(".env"));
} catch {
  // .env не обязателен: переменные можно задать окружением
}

export const frontendOrigins = (process.env.FRONTEND_ORIGIN ?? "http://localhost:5173")
  .split(",")
  .map((origin) => origin.trim().replace(/\/+$/, ""))
  .filter(Boolean);

export type TelegramMode = "app" | "bridge" | "webhook";

function readTelegramMode(value: string | undefined): TelegramMode | undefined {
  return value === "app" || value === "bridge" || value === "webhook" ? value : undefined;
}

export const env = {
  port: Number(process.env.PORT ?? 3001),
  dataDir: path.resolve(process.env.DATA_DIR ?? "data"),
  adminPassword: process.env.ADMIN_PASSWORD ?? "",
  sessionSecret: process.env.SESSION_SECRET ?? "",
  frontendOrigin: frontendOrigins[0] ?? "",
  frontendOrigins,
  deepseekKey: process.env.DEEPSEEK_API_KEY ?? "",
  deepseekBaseUrl: process.env.DEEPSEEK_BASE_URL ?? "",
  nodeEnv: process.env.NODE_ENV ?? "development",
  /**
   * Как принимаются сообщения Telegram: `app` — опрос в приложении, `bridge` —
   * опрос делает cron-мост на хостинге, `webhook` — Telegram присылает сам.
   * Не задано — берётся из DATA_DIR/telegram.json, иначе `app`.
   */
  telegramModeEnv: readTelegramMode((process.env.TELEGRAM_MODE ?? "").trim() || undefined),
  /** Ключ моста: без него адрес со списком ботов закрыт. */
  pollerKeyEnv: (process.env.POLLER_KEY ?? "").trim(),
  /** Публичный адрес приложения без слэша в конце: нужен для вебхука Telegram и Callback API ВК. */
  publicUrl: (process.env.PUBLIC_URL ?? "").trim().replace(/\/+$/, ""),
  /** Адрес Bot API через прокси (по умолчанию https://api.telegram.org). */
  telegramApiBase: (process.env.TELEGRAM_API_BASE ?? "").trim().replace(/\/+$/, ""),
  /** Адрес VK API через прокси (по умолчанию https://api.vk.com). */
  vkApiBase: (process.env.VK_API_BASE ?? "").trim().replace(/\/+$/, ""),
};

export const isProd = env.nodeEnv === "production";

export function assertConfig(): void {
  const problems: string[] = [];
  if (!env.adminPassword) problems.push("ADMIN_PASSWORD не задан");
  if (!env.sessionSecret || env.sessionSecret.length < 16) problems.push("SESSION_SECRET не задан или короче 16 символов");
  if (problems.length > 0) {
    throw new Error(`Конфигурация сервера неполная:\n - ${problems.join("\n - ")}`);
  }
  if (!env.deepseekKey) {
    console.warn("[config] DEEPSEEK_API_KEY не задан: чат не сможет отвечать, поиск в интернете выключен");
  }
  if (env.telegramModeEnv === "webhook" && !env.publicUrl) {
    console.warn("[config] TELEGRAM_MODE=webhook, но PUBLIC_URL не задан: Telegram-боты не смогут зарегистрировать вебхук");
  }
}
