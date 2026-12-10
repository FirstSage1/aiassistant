import fs from "node:fs";
import path from "node:path";
import type { ClosableMessengerStore } from "@ykurilov/agent-chat-messengers";
import { createSqliteMessengerStore } from "@ykurilov/agent-chat-messengers/sqlite";
import { env } from "./env.js";

/**
 * Общая база моста мессенджеров: привязки, принятые обновления, кнопки под ответами.
 * Один файл `DATA_DIR/messengers.sqlite` на всех ботов — и Telegram, и ВКонтакте.
 */

let storePromise: Promise<ClosableMessengerStore> | null = null;

export function getMessengerStore(): Promise<ClosableMessengerStore> {
  if (!storePromise) {
    storePromise = (async () => {
      fs.mkdirSync(env.dataDir, { recursive: true });
      return createSqliteMessengerStore({ filePath: path.join(env.dataDir, "messengers.sqlite") });
    })().catch((error) => {
      storePromise = null;
      throw error;
    });
  }
  return storePromise;
}

/** Закрыть базу один раз при остановке сервера: ею пользуются все мосты. */
export async function closeMessengerStore(): Promise<void> {
  const store = storePromise ? await storePromise.catch(() => null) : null;
  storePromise = null;
  await store?.close().catch((error) => console.error("[messengers] не удалось закрыть хранилище моста", error));
}
