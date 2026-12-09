import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { env, type TelegramMode } from "./env.js";

export type { TelegramMode };

/**
 * Режим приёма сообщений Telegram:
 * - `app` — приложение само опрашивает Telegram (по умолчанию);
 * - `bridge` — Telegram опрашивает cron-мост на хостинге, а приложение принимает
 *   обновления секретным адресом `/api/telegram/<агент>/telegram/webhook`;
 * - `webhook` — Telegram сам присылает обновления (нужен публичный HTTPS).
 *
 * Режим и ключ моста хранятся в `DATA_DIR/telegram.json`, чтобы переключаться
 * из панели без пересборки и переменных окружения Amvera. `TELEGRAM_MODE` и
 * `POLLER_KEY` из окружения главнее файла.
 */

interface StoredSettings {
  mode?: TelegramMode;
  key?: string;
}

const storePath = (): string => path.join(env.dataDir, "telegram.json");

let cached: StoredSettings | null = null;

function read(): StoredSettings {
  if (cached) return cached;
  try {
    const parsed = JSON.parse(fs.readFileSync(storePath(), "utf8")) as unknown;
    cached = parsed && typeof parsed === "object" ? (parsed as StoredSettings) : {};
  } catch {
    cached = {};
  }
  return cached;
}

function write(next: StoredSettings): void {
  fs.mkdirSync(env.dataDir, { recursive: true });
  const temp = `${storePath()}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(next, null, 2), "utf8");
  fs.renameSync(temp, storePath());
  cached = next;
}

export function telegramMode(): TelegramMode {
  if (env.telegramModeEnv) return env.telegramModeEnv;
  const mode = read().mode;
  return mode === "bridge" || mode === "webhook" ? mode : "app";
}

export function pollerKey(): string {
  return env.pollerKeyEnv || read().key || "";
}

/** Включить мост: ключ создаётся один раз и переживает переключения режима. */
export function enableBridge(): { mode: TelegramMode; key: string } {
  const key = read().key || randomBytes(24).toString("hex");
  write({ mode: "bridge", key });
  return { mode: "bridge", key };
}

/** Вернуть приём в приложение (ключ моста сохраняем — он ещё пригодится). */
export function disableBridge(): { mode: TelegramMode; key: string } {
  const settings = read();
  write({ mode: "app", ...(settings.key ? { key: settings.key } : {}) });
  return { mode: "app", key: settings.key ?? "" };
}
