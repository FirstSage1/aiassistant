import fs from "node:fs";
import path from "node:path";
import { env } from "./env.js";

/**
 * Состояние подключения сообщества ВКонтакте — отдельно от карточки агента.
 * В `agents.json` лежит только то, что вписал админ (токен, сообщество, необязательная
 * строка подтверждения), а всё техническое — номер и название сообщества, короткий адрес,
 * секретный ключ Callback API, адрес приёма и номер сервера в сообществе — здесь:
 * `DATA_DIR/vk.json`. Так секрет и адрес переживают перезапуск и не смешиваются
 * с карточкой, которую видит панель.
 */

export interface VkConnection {
  /** Сообщество так, как его ввёл админ: номер или короткий адрес. */
  groupRef: string;
  groupId: number;
  groupName: string;
  screenName: string;
  /** Секретный ключ Callback API: придумывает приложение, в настройках сообщества вписывают тот же. */
  secret: string;
  /** Строка, которую сервер возвращает на уведомление `confirmation`. */
  confirmation: string;
  /** Публичный адрес приёма, если сервер Callback API уже настроен. */
  callbackUrl: string;
  /** Номер сервера Callback API в сообществе: добавленный приложением или найденный по адресу. */
  serverId: number | null;
  /** Когда подключение последний раз удалось. */
  connectedAt: string;
}

interface VkStore {
  version: 1;
  agents: Record<string, VkConnection>;
}

const storePath = (): string => path.join(env.dataDir, "vk.json");

let cache: VkStore | null = null;

function load(): VkStore {
  if (cache) return cache;
  try {
    const parsed = JSON.parse(fs.readFileSync(storePath(), "utf8")) as VkStore;
    cache = parsed && typeof parsed === "object" && parsed.agents ? parsed : { version: 1, agents: {} };
  } catch {
    cache = { version: 1, agents: {} };
  }
  return cache;
}

function save(next: VkStore): void {
  fs.mkdirSync(env.dataDir, { recursive: true });
  const temp = `${storePath()}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(next, null, 2), "utf8");
  fs.renameSync(temp, storePath());
  cache = next;
}

export function readConnection(agentId: string): VkConnection | null {
  return load().agents[agentId] ?? null;
}

export function saveConnection(agentId: string, connection: VkConnection): void {
  const store = load();
  save({ version: 1, agents: { ...store.agents, [agentId]: connection } });
}

export function patchConnection(agentId: string, patch: Partial<VkConnection>): VkConnection | null {
  const current = readConnection(agentId);
  if (!current) return null;
  const next = { ...current, ...patch };
  saveConnection(agentId, next);
  return next;
}

export function clearConnection(agentId: string): void {
  const store = load();
  if (!store.agents[agentId]) return;
  const agents = { ...store.agents };
  delete agents[agentId];
  save({ version: 1, agents });
}
