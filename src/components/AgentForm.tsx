import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError, type Agent, type AgentInput, type ClientSummary } from "../api";

const Toggle = ({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) => (
  <label className="toggle-row">
    <span className="toggle-text">
      <strong>{label}</strong>
      <small>{hint}</small>
    </span>
    <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
  </label>
);

function toInput(agent: Agent | null): AgentInput {
  return {
    name: agent?.name ?? "",
    emoji: agent?.emoji ?? "🤖",
    description: agent?.description ?? "",
    instructions: agent?.instructions ?? "",
    model: agent?.model ?? "",
    webSearch: agent?.webSearch ?? true,
    memory: agent?.memory ?? true,
    attachments: agent?.attachments ?? true,
    clientId: agent?.clientId ?? "",
    telegramToken: agent?.telegramToken ?? "",
    vkToken: agent?.vkToken ?? "",
    vkGroup: agent?.vkGroup ?? "",
    vkConfirmation: agent?.vkConfirmation ?? "",
  };
}

export function AgentForm({
  agent,
  clients,
  onClose,
  onSaved,
  onDeleted,
}: {
  agent: Agent | null;
  clients: ClientSummary[];
  onClose: () => void;
  onSaved: (agent: Agent) => void;
  onDeleted: (id: string) => void;
}) {
  const [form, setForm] = useState<AgentInput>(() => toInput(agent));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  function update<K extends keyof AgentInput>(key: K, value: AgentInput[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!form.name.trim()) {
      setError("Придумайте название агенту");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (agent) {
        const { agent: saved } = await api.updateAgent(agent.id, form);
        onSaved(saved);
      } else {
        const { agent: saved } = await api.createAgent(form);
        onSaved(saved);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось сохранить агента");
      setBusy(false);
    }
  }

  async function remove() {
    if (!agent) return;
    if (!window.confirm(`Удалить агента «${agent.name}»? Вся его переписка и файлы будут удалены.`)) return;
    setBusy(true);
    setError(null);
    try {
      await api.deleteAgent(agent.id);
      onDeleted(agent.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось удалить агента");
      setBusy(false);
    }
  }

  return (
    <div className="modal-overlay" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={agent ? "Редактирование агента" : "Новый агент"}>
        <div className="modal-head">
          <div>
            <h2>{agent ? "Редактировать агента" : "Новый агент"}</h2>
            <p>Имя, характер и возможности. Чат появится сразу после сохранения.</p>
          </div>
          <button className="icon-btn" type="button" onClick={onClose} aria-label="Закрыть">
            ✕
          </button>
        </div>

        <form className="modal-body" onSubmit={submit}>
          <div className="form-row">
            <label className="field field-emoji">
              <span>Значок</span>
              <input
                value={form.emoji}
                maxLength={4}
                onChange={(event) => update("emoji", event.target.value)}
                placeholder="🤖"
              />
            </label>
            <label className="field">
              <span>Название</span>
              <input
                value={form.name}
                maxLength={80}
                autoFocus
                onChange={(event) => update("name", event.target.value)}
                placeholder="Например, Секретарь"
              />
            </label>
          </div>

          <label className="field">
            <span>Краткое описание</span>
            <input
              value={form.description}
              maxLength={300}
              onChange={(event) => update("description", event.target.value)}
              placeholder="Что делает агент — видно в списке"
            />
          </label>

          <label className="field">
            <span>Инструкции</span>
            <textarea
              value={form.instructions}
              rows={10}
              maxLength={20_000}
              onChange={(event) => update("instructions", event.target.value)}
              placeholder={"Кто ты, как разговариваешь, что знаешь, чего не делаешь.\n\nНапример: Ты — секретарь компании aiassistan.ru. Отвечай дружелюбно и коротко, записывай клиентов на консультацию и не выдумывай цены."}
            />
            <small>Это системный характер агента. Он не виден человеку в чате.</small>
          </label>

          <label className="field">
            <span>Модель</span>
            <select value={form.model} onChange={(event) => update("model", event.target.value)}>
              <option value="">По умолчанию — DeepSeek 4.1 Flash</option>
              <option value="deepseek-4.1-flash">DeepSeek 4.1 Flash</option>
            </select>
          </label>

          <label className="field">
            <span>Клиент (бизнес)</span>
            <select value={form.clientId} onChange={(event) => update("clientId", event.target.value)}>
              <option value="">Без клиента — обычный агент</option>
              {clients.map((client) => (
                <option value={client.id} key={client.id}>{client.name}</option>
              ))}
            </select>
            <small>
              {form.clientId
                ? "Секретарь получит услуги, расписание и сможет записывать клиентов этого бизнеса."
                : "Агент отвечает как обычный ассистент: услуги и запись не подключены."}
            </small>
          </label>

          <div className="toggles">
            <Toggle
              label="Поиск в интернете"
              hint="Агент ищет и читает страницы через DeepSeek"
              checked={form.webSearch}
              onChange={(value) => update("webSearch", value)}
            />
            <Toggle
              label="Долгая память"
              hint="Запоминает клиента между чатами"
              checked={form.memory}
              onChange={(value) => update("memory", value)}
            />
            <Toggle
              label="Файлы и картинки"
              hint="Можно прикреплять документы и фото"
              checked={form.attachments}
              onChange={(value) => update("attachments", value)}
            />
          </div>

          <label className="field">
            <span>Токен Telegram-бота</span>
            <input
              value={form.telegramToken}
              maxLength={200}
              onChange={(event) => update("telegramToken", event.target.value)}
              placeholder="123456789:AA… — токен от @BotFather"
              autoComplete="off"
              spellCheck={false}
            />
            <small>
              {agent?.telegram?.state === "ready"
                ? `Бот @${agent.telegram.username} на связи — напишите ему в Telegram.`
                : agent?.telegram?.state === "error"
                  ? `Бот не запустился: ${agent.telegram.error ?? "проверьте токен"}.`
                  : "Создайте бота у @BotFather (/newbot) и вставьте токен — он заработает сразу после сохранения. Пустое поле — агент только в вебе."}
            </small>
          </label>

          <label className="field">
            <span>Токен сообщества ВКонтакте</span>
            <input
              value={form.vkToken}
              maxLength={300}
              onChange={(event) => update("vkToken", event.target.value)}
              placeholder="vk1.a.… — ключ доступа сообщества"
              autoComplete="off"
              spellCheck={false}
            />
            <small>
              {agent?.vk?.state === "ready"
                ? `Сообщество «${agent.vk.groupName ?? "ВКонтакте"}» на связи — напишите в ${agent.vk.screenName ? `vk.me/${agent.vk.screenName}` : "диалог сообщества"}.`
                : agent?.vk?.state === "error"
                  ? `ВК не подключился: ${agent.vk.error ?? "проверьте ключ и сообщество"}.`
                  : "Ключ сообщества: «Управление» → «Дополнительно» → «Работа с API» → «Создать ключ». Отметьте права «Управление сообществом» и «Сообщения сообщества»."}
            </small>
          </label>

          <label className="field">
            <span>Сообщество ВКонтакте</span>
            <input
              value={form.vkGroup}
              maxLength={100}
              onChange={(event) => update("vkGroup", event.target.value)}
              placeholder="aiassistan или 123456789"
              autoComplete="off"
              spellCheck={false}
            />
            <small>
              Номер сообщества или короткий адрес из ссылки vk.com/… После сохранения приложение само
              добавит сервер Callback API и включит события — писать сообществу можно сразу.
            </small>
          </label>

          <label className="field">
            <span>Строка подтверждения ВКонтакте</span>
            <input
              value={form.vkConfirmation}
              maxLength={100}
              onChange={(event) => update("vkConfirmation", event.target.value)}
              placeholder="заполняется автоматически"
              autoComplete="off"
              spellCheck={false}
            />
            <small>
              Нужна, только если у ключа нет права «Управление сообществом»: возьмите её в настройках
              Callback API сообщества и впишите сюда.
            </small>
          </label>

          {agent?.vk?.state === "ready" && (
            <div className="vk-details">
              <div className="vk-details-row">
                <span>Адрес Callback API</span>
                <code>{agent.vk.callbackUrl || "— сохраните карточку из панели, чтобы узнать адрес"}</code>
              </div>
              <div className="vk-details-row">
                <span>Секретный ключ</span>
                <code>{agent.vk.secret ?? "—"}</code>
              </div>
              {agent.vk.registered === false && (
                <span className="vk-warn">VK ещё не подтвердил адрес — проверьте, что приложение открыто снаружи.</span>
              )}
            </div>
          )}

          {error && <div className="form-error" role="alert">{error}</div>}

          <div className="modal-actions">
            {agent && (
              <button className="btn btn-danger-ghost" type="button" onClick={remove} disabled={busy}>
                Удалить
              </button>
            )}
            <div className="spacer" />
            <button className="btn btn-ghost" type="button" onClick={onClose} disabled={busy}>
              Отмена
            </button>
            <button className="btn btn-primary" type="submit" disabled={busy}>
              {busy ? "Сохраняем…" : "Сохранить"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
