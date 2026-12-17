import { createAgent, deleteAgent, getAgent, removeAgentData, updateAgent, type Agent, type AgentInput } from "./agents.js";
import { disposeAgent } from "./chat.js";
import { stopAgent as stopTelegramAgent, syncAgent as syncTelegramAgent } from "./messengers.js";
import { stopAgent as stopVkAgent, syncAgent as syncVkAgent } from "./vk.js";

/**
 * Изменения агентов, требующие перезапуска его ботов и чатов.
 * Одни и те же действия нужны и HTTP-панели, и агенту-мастеру:
 * поэтому здесь порядок остановки/запуска живёт в одном месте.
 */

function publicBaseOf(value: string | undefined): { publicBase?: string } {
  return value ? { publicBase: value } : {};
}

export async function createAgentAndConnect(input: AgentInput, publicBase?: string): Promise<Agent> {
  const agent = createAgent(input);
  await syncTelegramAgent(agent);
  await syncVkAgent(agent, publicBaseOf(publicBase));
  return agent;
}

export async function updateAgentAndReconnect(id: string, input: AgentInput, publicBase?: string): Promise<Agent> {
  const agent = updateAgent(id, input);
  await stopTelegramAgent(id);
  await stopVkAgent(id);
  await disposeAgent(id);
  await syncTelegramAgent(agent);
  await syncVkAgent(agent, publicBaseOf(publicBase));
  return agent;
}

export async function deleteAgentAndData(id: string): Promise<boolean> {
  const agent = getAgent(id);
  if (!agent) return false;
  await stopTelegramAgent(id);
  await stopVkAgent(id);
  await disposeAgent(id);
  deleteAgent(id);
  removeAgentData(id);
  return true;
}

/** Перезапустить агентов после смены их клиента или удаления клиента. */
export async function restartAgents(agentIds: string[], publicBase?: string): Promise<void> {
  for (const id of agentIds) {
    await stopTelegramAgent(id);
    await stopVkAgent(id);
    await disposeAgent(id);
    const agent = getAgent(id);
    if (!agent) continue;
    await syncTelegramAgent(agent);
    await syncVkAgent(agent, publicBaseOf(publicBase));
  }
}
