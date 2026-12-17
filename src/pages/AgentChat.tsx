import { useMemo } from "react";
import { AppShellChatWorkspace } from "@ykurilov/agent-chat-skin-oduvanchik/chat";
import { attachmentsClient } from "@ykurilov/agent-chat-attachments/react";
import { useAgentPanel } from "@ykurilov/agent-chat-react/panel";
import { SquaresFour, ChartLineUp, Robot } from "@phosphor-icons/react";
import { API_BASE, apiFetch, type Agent } from "../api";
import { Logo } from "../components/Logo";

export function AgentChat({
  agent,
  agents,
  onOpenAgent,
  onAdmin,
  onUsage,
  onLogout,
}: {
  agent: Agent;
  agents: Agent[];
  onOpenAgent: (id: string) => void;
  onAdmin: () => void;
  onUsage: () => void;
  onLogout: () => void;
}) {
  const chatApi = `${API_BASE}/api/agents/${agent.id}/chat`;
  const masterPanel = useAgentPanel();

  const shell = useMemo(
    () => ({
      brand: { label: "AI-ассистент", logo: <Logo size={26} /> },
      navigation: [
        { id: "agents", label: "Все агенты", icon: SquaresFour, onSelect: onAdmin },
        { id: "usage", label: "Расходы", icon: ChartLineUp, onSelect: onUsage },
        { id: "master", label: "Мастер", icon: Robot, onSelect: () => masterPanel.setOpen(true) },
      ],
      groups: [
        {
          id: "agents",
          label: "Агенты",
          visibleCount: 8,
          items: agents.map((item) => ({
            id: item.id,
            label: `${item.emoji} ${item.name}`,
            active: item.id === agent.id,
            onSelect: () => onOpenAgent(item.id),
          })),
        },
      ],
      account: {
        name: "Администратор",
        show: "name" as const,
        menu: [
          { label: "Управление агентами", onSelect: onAdmin },
          { label: "Выйти", onSelect: onLogout },
        ],
      },
      storageKey: "aiassistant-nav",
    }),
    [agents, agent.id, onAdmin, onUsage, onOpenAgent, onLogout, masterPanel],
  );

  return (
    <div className="chat-page">
      <AppShellChatWorkspace
        key={agent.id}
        api={chatApi}
        fetch={apiFetch}
        attachments={agent.attachments ? attachmentsClient : undefined}
        composerOptions={{ variant: "standard" }}
        historyVisibleCount={20}
        shell={shell}
      />
    </div>
  );
}
