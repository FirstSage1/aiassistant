import { useEffect, useState } from "react";
import { api, ApiError, type Agent, type ClientSummary, type TelegramSettings } from "../api";
import { Logo } from "../components/Logo";
import { AgentForm } from "../components/AgentForm";
import { MasterButton } from "../components/MasterButton";

function AgentCard({ agent, onOpen, onEdit }: { agent: Agent; onOpen: () => void; onEdit: () => void }) {
  const capabilities = [
    agent.webSearch ? "Поиск" : null,
    agent.memory ? "Память" : null,
    agent.attachments ? "Файлы" : null,
  ].filter(Boolean) as string[];

  const telegram = agent.telegram;
  const vk = agent.vk;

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
        {agent.clientName && <span className="chip chip-agent">🏢 {agent.clientName}</span>}
        {telegram?.state === "ready" && telegram.botUrl && (
          <a className="chip chip-tg" href={telegram.botUrl} target="_blank" rel="noreferrer" title="Открыть бота в Telegram">
            ✈️ @{telegram.username}
          </a>
        )}
        {telegram?.state === "starting" && <span className="chip chip-muted">Telegram: запускаем…</span>}
        {telegram?.state === "error" && (
          <span className="chip chip-error" title={telegram.error}>Telegram: не запустился</span>
        )}
        {vk?.state === "ready" && vk.botUrl && (
          <a className="chip chip-vk" href={vk.botUrl} target="_blank" rel="noreferrer" title="Открыть диалог с сообществом">
            ВК{vk.screenName ? ` · ${vk.screenName}` : ""}
          </a>
        )}
        {vk?.state === "starting" && <span className="chip chip-muted">ВК: подключаем…</span>}
        {vk?.state === "error" && (
          <span className="chip chip-error" title={vk.error}>ВК: не подключился</span>
        )}
        {vk?.state === "ready" && vk.error && (
          <span className="chip chip-warn" title={vk.error}>ВК: настройки вручную</span>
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
  onClients,
  onUsage,
  onLogout,
  dataVersion = 0,
}: {
  agents: Agent[];
  onReload: () => Promise<void>;
  onOpenChat: (id: string) => void;
  onClients: () => void;
  onUsage: () => void;
  onLogout: () => void;
  dataVersion?: number;
}) {
  const [editing, setEditing] = useState<Agent | "new" | null>(null);
  const [telegram, setTelegram] = useState<TelegramSettings | null>(null);
  const [telegramBusy, setTelegramBusy] = useState(false);
  const [telegramError, setTelegramError] = useState<string | null>(null);
  const [clients, setClients] = useState<ClientSummary[]>([]);

  useEffect(() => {
    api.telegramSettings().then(setTelegram).catch(() => setTelegram(null));
    api.listClients().then((result) => setClients(result.clients)).catch(() => setClients([]));
  }, [dataVersion]);

  async function toggleBridge(enable: boolean) {
    if (telegramBusy) return;
    setTelegramBusy(true);
    setTelegramError(null);
    try {
      if (enable) await api.enableTelegramBridge();
      else await api.disableTelegramBridge();
      setTelegram(await api.telegramSettings());
      await onReload();
    } catch (error) {
      setTelegramError(error instanceof ApiError ? error.message : "Не удалось переключить режим Telegram");
    } finally {
      setTelegramBusy(false);
    }
  }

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
          <MasterButton />
          <button className="btn btn-ghost" type="button" onClick={onClients}>Клиенты</button>
          <button className="btn btn-ghost" type="button" onClick={onUsage}>Расходы</button>
          <button className="btn btn-ghost" type="button" onClick={onLogout}>Выйти</button>
          <button className="btn btn-primary" type="button" onClick={() => setEditing("new")}>+ Новый агент</button>
        </div>
      </header>

      <main className="admin-main">
        <div className="admin-hero">
          <h1>Агенты</h1>
          <p>
            Опишите характер и правила агента — он отвечает в вебе, в Telegram и во ВКонтакте: у каждого агента
            свой бот и своя переписка, память и файлы.
          </p>
        </div>

        {telegram && (
          <div className="telegram-panel">
            <div className="telegram-panel-text">
              <strong>Приём Telegram</strong>
              <span>
                {telegram.mode === "bridge"
                  ? "cron-мост на хостинге LITE.HOST забирает сообщения и передаёт их приложению"
                  : telegram.mode === "webhook"
                    ? "Telegram присылает обновления вебхуком"
                    : "приложение само опрашивает Telegram"}
              </span>
              {telegram.mode === "bridge" && telegram.key && (
                <small>
                  Ключ моста: <code>{telegram.key}</code>
                </small>
              )}
            </div>
            <button
              className="btn btn-ghost"
              type="button"
              disabled={telegramBusy}
              onClick={() => toggleBridge(telegram.mode !== "bridge")}
            >
              {telegramBusy ? "Переключаем…" : telegram.mode === "bridge" ? "Вернуть опрос в приложение" : "Включить cron-мост"}
            </button>
            {telegramError && <span className="form-error">{telegramError}</span>}
          </div>
        )}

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
          clients={clients}
          onClose={() => setEditing(null)}
          onSaved={handleSaved}
          onDeleted={handleDeleted}
        />
      )}
    </div>
  );
}
