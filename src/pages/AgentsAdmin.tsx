import { useState } from "react";
import type { Agent } from "../api";
import { Logo } from "../components/Logo";
import { AgentForm } from "../components/AgentForm";

function AgentCard({ agent, onOpen, onEdit }: { agent: Agent; onOpen: () => void; onEdit: () => void }) {
  const capabilities = [
    agent.webSearch ? "Поиск" : null,
    agent.memory ? "Память" : null,
    agent.attachments ? "Файлы" : null,
  ].filter(Boolean) as string[];

  const telegram = agent.telegram;

  return (
    <article className="agent-card">
      <div className="agent-card-top">
        <div className="agent-avatar" aria-hidden="true">{agent.emoji || "🤖"}</div>
        <div className="agent-card-title">
          <h3>{agent.name}</h3>
          <p>{agent.description || "Без описания"}</p>
        </div>
      </div>

      <div className="chips">
        {capabilities.length > 0 ? capabilities.map((item) => <span className="chip" key={item}>{item}</span>) : <span className="chip chip-muted">Только текст</span>}
        {telegram?.state === "ready" && telegram.botUrl && (
          <a className="chip chip-tg" href={telegram.botUrl} target="_blank" rel="noreferrer" title="Открыть бота в Telegram">
            ✈️ @{telegram.username}
          </a>
        )}
        {telegram?.state === "starting" && <span className="chip chip-muted">Telegram: запускаем…</span>}
        {telegram?.state === "error" && (
          <span className="chip chip-error" title={telegram.error}>Telegram: не запустился</span>
        )}
      </div>

      <div className="agent-card-actions">
        <button className="btn btn-primary" type="button" onClick={onOpen}>Открыть чат</button>
        <button className="btn btn-ghost" type="button" onClick={onEdit}>Изменить</button>
      </div>
    </article>
  );
}

export function AgentsAdmin({
  agents,
  onReload,
  onOpenChat,
  onUsage,
  onLogout,
}: {
  agents: Agent[];
  onReload: () => Promise<void>;
  onOpenChat: (id: string) => void;
  onUsage: () => void;
  onLogout: () => void;
}) {
  const [editing, setEditing] = useState<Agent | "new" | null>(null);

  async function handleSaved() {
    setEditing(null);
    await onReload();
  }

  async function handleDeleted() {
    setEditing(null);
    await onReload();
  }

  return (
    <div className="admin-page">
      <header className="admin-top">
        <div className="admin-brand">
          <Logo size={30} />
          <div>
            <strong>AI-ассистент</strong>
            <span>Агенты · aiassistan.ru</span>
          </div>
        </div>
        <div className="admin-top-actions">
          <button className="btn btn-ghost" type="button" onClick={onUsage}>Расходы</button>
          <button className="btn btn-ghost" type="button" onClick={onLogout}>Выйти</button>
          <button className="btn btn-primary" type="button" onClick={() => setEditing("new")}>+ Новый агент</button>
        </div>
      </header>

      <main className="admin-main">
        <div className="admin-hero">
          <h1>Агенты</h1>
          <p>
            Опишите характер и правила агента — он отвечает в вебе и в Telegram: у каждого агента свой бот,
            своя переписка, память и файлы.
          </p>
        </div>

        {agents.length === 0 ? (
          <div className="empty-state">
            <div className="empty-icon" aria-hidden="true">🤖</div>
            <h2>Пока ни одного агента</h2>
            <p>Создайте первого: имя, инструкции и возможности. Это займёт минуту.</p>
            <button className="btn btn-primary" type="button" onClick={() => setEditing("new")}>Создать агента</button>
          </div>
        ) : (
          <div className="agent-grid">
            {agents.map((agent) => (
              <AgentCard
                key={agent.id}
                agent={agent}
                onOpen={() => onOpenChat(agent.id)}
                onEdit={() => setEditing(agent)}
              />
            ))}
            <button className="agent-card agent-card-new" type="button" onClick={() => setEditing("new")}>
              <span className="plus">+</span>
              <span>Новый агент</span>
              <small>Свои инструкции, поиск, память и файлы</small>
            </button>
          </div>
        )}
      </main>

      {editing !== null && (
        <AgentForm
          agent={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={handleSaved}
          onDeleted={handleDeleted}
        />
      )}
    </div>
  );
}
