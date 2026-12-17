import { Robot } from "@phosphor-icons/react";
import { useAgentPanelLauncher } from "@ykurilov/agent-chat-react/panel";

/** Кнопка вызова агента-мастера. Работает внутри AgentPanelProvider (админские страницы). */
export function MasterButton({ className = "btn btn-ghost" }: { className?: string }) {
  const launcher = useAgentPanelLauncher();
  return (
    <button className={className} title="Агент-мастер: управление приложением" {...launcher}>
      <Robot size={18} aria-hidden="true" />
      Мастер
    </button>
  );
}
