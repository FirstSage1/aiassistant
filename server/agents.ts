import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { env } from "./env.js";
import { getClient } from "./clients.js";

export interface Agent {
  id: string;
  name: string;
  emoji: string;
  description: string;
  instructions: string;
  model: string;
  webSearch: boolean;
  memory: boolean;
  attachments: boolean;
  /** Клиент (бизнес), чьим секретарём работает агент: услуги, расписание и записи. */
  clientId: string;
  telegramToken: string;
  /** Ключ доступа сообщества ВКонтакте (права «Управление сообществом» и «Сообщения сообщества»). */
  vkToken: string;
  /** Сообщество ВКонтакте: номер или короткий адрес, например aiassistan. */
  vkGroup: string;
  /** Строка подтверждения Callback API: заполняется сама, нужна только если VK не отдал её по ключу. */
  vkConfirmation: string;
  createdAt: string;
  updatedAt: string;
}

export interface AgentInput {
  name: string;
  emoji?: string;
  description?: string;
  instructions?: string;
  model?: string;
  webSearch?: boolean;
  memory?: boolean;
  attachments?: boolean;
  clientId?: string;
  telegramToken?: string;
  vkToken?: string;
  vkGroup?: string;
  vkConfirmation?: string;
}

interface RegistryFile {
  version: 1;
  agents: Agent[];
}

export class ValidationError extends Error {}

const registryPath = path.join(env.dataDir, "agents.json");

const TRANSLIT: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "y",
  к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f",
  х: "h", ц: "c", ч: "ch", ш: "sh", щ: "sch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
};

function slugify(value: string): string {
  const base = value
    .toLowerCase()
    .split("")
    .map((char) => TRANSLIT[char] ?? (char.match(/[a-z0-9]/) ? char : "-"))
    .join("")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 24);
  return base || "agent";
}

function load(): Agent[] {
  if (!fs.existsSync(registryPath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(registryPath, "utf8")) as RegistryFile;
    const agents = Array.isArray(parsed.agents) ? parsed.agents : [];
    // Карточки, записанные до появления ВК, читаются как пустые поля ВК.
    return agents.map((agent) => ({
      ...agent,
      clientId: agent.clientId ?? "",
      telegramToken: agent.telegramToken ?? "",
      vkToken: agent.vkToken ?? "",
      vkGroup: agent.vkGroup ?? "",
      vkConfirmation: agent.vkConfirmation ?? "",
    }));
  } catch {
    return [];
  }
}

function save(agents: Agent[]): void {
  fs.mkdirSync(env.dataDir, { recursive: true });
  const toFile: RegistryFile = { version: 1, agents };
  const tmp = `${registryPath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(toFile, null, 2), "utf8");
  fs.renameSync(tmp, registryPath);
}

let agentsCache: Agent[] | null = null;

function all(): Agent[] {
  if (!agentsCache) agentsCache = load();
  return agentsCache;
}

function mutate(fn: (agents: Agent[]) => void): void {
  const agents = all();
  fn(agents);
  save(agents);
}

export function listAgents(): Agent[] {
  return [...all()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function getAgent(id: string): Agent | undefined {
  return all().find((agent) => agent.id === id);
}

function cleanString(value: unknown, field: string, maxLength: number, required = false): string {
  if (value === undefined || value === null) {
    if (required) throw new ValidationError(`Поле «${field}» обязательно`);
    return "";
  }
  if (typeof value !== "string") throw new ValidationError(`Поле «${field}» должно быть строкой`);
  const trimmed = value.trim();
  if (required && trimmed.length === 0) throw new ValidationError(`Поле «${field}» не может быть пустым`);
  if (trimmed.length > maxLength) throw new ValidationError(`Поле «${field}» длиннее ${maxLength} знаков`);
  return trimmed;
}

function cleanBool(value: unknown, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== "boolean") throw new ValidationError("Переключатель должен быть true или false");
  return value;
}

function normalize(input: AgentInput, existing?: Agent): AgentInput {
  const name = cleanString(input.name, "Название", 80, true);
  // Если поле не передали при редактировании, привязка к клиенту сохраняется.
  const rawClientId = input.clientId === undefined ? existing?.clientId : input.clientId;
  const clientId = cleanString(rawClientId, "Клиент", 100);
  if (clientId && !getClient(clientId)) throw new ValidationError("Клиент не найден — обновите список и попробуйте снова");
  return {
    name,
    emoji: cleanString(input.emoji, "Значок", 4) || existing?.emoji || "🤖",
    description: cleanString(input.description, "Краткое описание", 300),
    instructions: cleanString(input.instructions, "Инструкции", 20_000),
    model: cleanString(input.model, "Модель", 100),
    webSearch: cleanBool(input.webSearch, existing?.webSearch ?? true),
    memory: cleanBool(input.memory, existing?.memory ?? true),
    attachments: cleanBool(input.attachments, existing?.attachments ?? true),
    clientId,
    telegramToken: cleanString(input.telegramToken, "Токен Telegram", 200),
    vkToken: cleanString(input.vkToken, "Токен ВКонтакте", 300),
    vkGroup: cleanString(input.vkGroup, "Сообщество ВКонтакте", 100),
    vkConfirmation: cleanString(input.vkConfirmation, "Строка подтверждения ВКонтакте", 100),
  };
}

function newId(name: string): string {
  const existing = new Set(all().map((agent) => agent.id));
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const suffix = randomBytes(3).toString("hex").slice(0, 4);
    const candidate = `${slugify(name)}-${suffix}`;
    if (!existing.has(candidate)) return candidate;
  }
  return `agent-${randomBytes(4).toString("hex")}`;
}

export function createAgent(input: AgentInput): Agent {
  const normalized = normalize(input);
  const now = new Date().toISOString();
  const agent: Agent = {
    id: newId(normalized.name),
    name: normalized.name,
    emoji: normalized.emoji ?? "🤖",
    description: normalized.description ?? "",
    instructions: normalized.instructions ?? "",
    model: normalized.model ?? "",
    webSearch: normalized.webSearch ?? true,
    memory: normalized.memory ?? true,
    attachments: normalized.attachments ?? true,
    clientId: normalized.clientId ?? "",
    telegramToken: normalized.telegramToken ?? "",
    vkToken: normalized.vkToken ?? "",
    vkGroup: normalized.vkGroup ?? "",
    vkConfirmation: normalized.vkConfirmation ?? "",
    createdAt: now,
    updatedAt: now,
  };
  mutate((agents) => agents.push(agent));
  return agent;
}

export function updateAgent(id: string, input: AgentInput): Agent {
  const existing = getAgent(id);
  if (!existing) throw new ValidationError("Агент не найден");
  const normalized = normalize(input, existing);
  const updated: Agent = {
    ...existing,
    ...normalized,
    emoji: normalized.emoji ?? existing.emoji,
    description: normalized.description ?? existing.description,
    instructions: normalized.instructions ?? existing.instructions,
    model: normalized.model ?? existing.model,
    webSearch: normalized.webSearch ?? existing.webSearch,
    memory: normalized.memory ?? existing.memory,
    attachments: normalized.attachments ?? existing.attachments,
    clientId: normalized.clientId ?? existing.clientId,
    telegramToken: normalized.telegramToken ?? existing.telegramToken,
    vkToken: normalized.vkToken ?? existing.vkToken,
    vkGroup: normalized.vkGroup ?? existing.vkGroup,
    vkConfirmation: normalized.vkConfirmation ?? existing.vkConfirmation,
    updatedAt: new Date().toISOString(),
  };
  mutate((agents) => {
    const index = agents.findIndex((agent) => agent.id === id);
    if (index >= 0) agents[index] = updated;
  });
  return updated;
}

export function deleteAgent(id: string): boolean {
  const existing = getAgent(id);
  if (!existing) return false;
  mutate((agents) => {
    const index = agents.findIndex((agent) => agent.id === id);
    if (index >= 0) agents.splice(index, 1);
  });
  return true;
}

export function agentDataDir(id: string): string {
  return path.join(env.dataDir, "agents", id);
}

/** Агенты клиента: по ним видно, кто из секретарей отвечает в его панели. */
export function agentsForClient(clientId: string): Agent[] {
  return listAgents().filter((agent) => agent.clientId === clientId);
}

/** Клиента удалили: агенты остаются, но перестают быть его секретарями. */
export function detachClient(clientId: string): void {
  const affected = all().filter((agent) => agent.clientId === clientId);
  if (affected.length === 0) return;
  mutate((agents) => {
    for (const agent of agents) {
      if (agent.clientId === clientId) {
        agent.clientId = "";
        agent.updatedAt = new Date().toISOString();
      }
    }
  });
}

export function removeAgentData(id: string): void {
  fs.rmSync(agentDataDir(id), { recursive: true, force: true });
}
