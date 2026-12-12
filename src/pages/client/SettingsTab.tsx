import { useEffect, useState, type FormEvent } from "react";
import { ApiError, type AgentSummary, type ClientProfile, type WorkspaceApi } from "../../api";

export function SettingsTab({
  ws,
  client,
  agents,
  mode,
  onChanged,
}: {
  ws: WorkspaceApi;
  client: ClientProfile;
  agents: AgentSummary[];
  mode: "admin" | "client";
  onChanged: () => Promise<void>;
}) {
  const [name, setName] = useState(client.name);
  const [ownerName, setOwnerName] = useState(client.ownerName);
  const [contact, setContact] = useState(client.contact);
  const [note, setNote] = useState(client.note);
  const [active, setActive] = useState(client.active);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const [currentPassword, setCurrentPassword] = useState("");
  const [nextPassword, setNextPassword] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSaved, setPasswordSaved] = useState(false);

  const [telegramChatId, setTelegramChatId] = useState(client.settings.telegramChatId);
  const [notifyOnBooking, setNotifyOnBooking] = useState(client.settings.notifyOnBooking);
  const [notifyBusy, setNotifyBusy] = useState(false);
  const [notifyError, setNotifyError] = useState<string | null>(null);
  const [notifySaved, setNotifySaved] = useState(false);
  const [copied, setCopied] = useState(false);

  const publicLink = `${window.location.origin}${window.location.pathname}#/book/${encodeURIComponent(client.id)}`;
  const telegramReady = agents.some((agent) => agent.telegram.state === "ready");

  useEffect(() => {
    setName(client.name);
    setOwnerName(client.ownerName);
    setContact(client.contact);
    setNote(client.note);
    setActive(client.active);
    setTelegramChatId(client.settings.telegramChatId);
    setNotifyOnBooking(client.settings.notifyOnBooking);
    setSaved(false);
    setNotifySaved(false);
  }, [client.updatedAt, client.name, client.ownerName, client.contact, client.note, client.active, client.settings]);

  async function saveProfile(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!name.trim()) {
      setError("Название бизнеса обязательно");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await ws.updateProfile({
        name: name.trim(),
        ownerName: ownerName.trim(),
        contact: contact.trim(),
        note: note.trim(),
        ...(mode === "admin" ? { active } : {}),
      });
      await onChanged();
      setSaved(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось сохранить настройки");
    } finally {
      setBusy(false);
    }
  }

  async function savePassword(event: FormEvent) {
    event.preventDefault();
    if (passwordBusy) return;
    if (nextPassword.length < 6) {
      setPasswordError("Новый пароль — не короче 6 символов");
      return;
    }
    setPasswordBusy(true);
    setPasswordError(null);
    setPasswordSaved(false);
    try {
      await ws.changePassword(mode === "admin" ? { next: nextPassword } : { current: currentPassword, next: nextPassword });
      setCurrentPassword("");
      setNextPassword("");
      setPasswordSaved(true);
    } catch (err) {
      setPasswordError(err instanceof ApiError ? err.message : "Не удалось сменить пароль");
    } finally {
      setPasswordBusy(false);
    }
  }

  async function saveNotifications(event: FormEvent) {
    event.preventDefault();
    if (notifyBusy) return;
    setNotifyBusy(true);
    setNotifyError(null);
    setNotifySaved(false);
    try {
      await ws.saveSchedule({
        schedule: client.schedule,
        settings: { ...client.settings, notifyOnBooking, telegramChatId: telegramChatId.trim() },
        exceptions: client.exceptions,
      });
      await onChanged();
      setNotifySaved(true);
    } catch (err) {
      setNotifyError(err instanceof ApiError ? err.message : "Не удалось сохранить уведомления");
    } finally {
      setNotifyBusy(false);
    }
  }

  async function testNotification() {
    if (notifyBusy) return;
    setNotifyBusy(true);
    setNotifyError(null);
    try {
      await ws.testNotification();
      setNotifySaved(true);
    } catch (err) {
      setNotifyError(err instanceof ApiError ? err.message : "Не удалось отправить проверку");
    } finally {
      setNotifyBusy(false);
    }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(publicLink);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt("Скопируйте ссылку", publicLink);
    }
  }
  return (
    <section className="tab-section">
      <div className="tab-head">
        <div>
          <h2>Настройки</h2>
          <p>Название бизнеса, контакты и вход в панель.</p>
        </div>
      </div>

      <div className="settings-columns">
        <form className="panel form-panel" onSubmit={saveProfile}>
          <div className="panel-head">
            <h3>Бизнес</h3>
          </div>

          <label className="field">
            <span>Название бизнеса</span>
            <input maxLength={80} value={name} onChange={(event) => setName(event.target.value)} placeholder="Салон «Ромашка»" />
          </label>

          <label className="field">
            <span>Имя владельца</span>
            <input maxLength={80} value={ownerName} onChange={(event) => setOwnerName(event.target.value)} placeholder="Как к вам обращаться" />
          </label>

          <label className="field">
            <span>Контакт для связи</span>
            <input maxLength={200} value={contact} onChange={(event) => setContact(event.target.value)} placeholder="Телефон, почта или @ник" />
          </label>

          <label className="field">
            <span>Заметка</span>
            <textarea
              rows={3}
              maxLength={1000}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="Внутренняя заметка — клиенту не показывается"
              style={{ minHeight: 80 }}
            />
          </label>

          <label className="field">
            <span>Логин для входа</span>
            <input value={client.login} readOnly disabled />
            <small>Логин меняет администратор сервиса.</small>
          </label>

          {mode === "admin" && (
            <label className="toggle-row">
              <span className="toggle-text">
                <strong>Доступ открыт</strong>
                <small>Выключенный клиент не сможет войти в панель</small>
              </span>
              <input type="checkbox" checked={active} onChange={(event) => setActive(event.target.checked)} />
            </label>
          )}

          {error && <div className="form-error" role="alert">{error}</div>}

          <div className="panel-actions">
            <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? "Сохраняем…" : "Сохранить"}</button>
            {saved && <span className="saved-hint">Сохранено</span>}
          </div>
        </form>

        <div className="settings-side">
          <div className="panel public-link-panel">
            <div className="panel-head">
              <h3>Онлайн-запись</h3>
            </div>
            <p className="panel-note">Ссылка для клиентов: они сами выберут услугу, мастера и свободное время.</p>
            <a className="public-link" href={publicLink} target="_blank" rel="noreferrer">{publicLink}</a>
            <div className="panel-actions">
              <button className="btn btn-ghost" type="button" onClick={copyLink}>{copied ? "Скопировано" : "Скопировать"}</button>
              <a className="btn btn-ghost" href={publicLink} target="_blank" rel="noreferrer">Открыть</a>
            </div>
          </div>

          <form className="panel form-panel" onSubmit={saveNotifications}>
            <div className="panel-head">
              <h3>Уведомления о записях</h3>
            </div>

            <label className="toggle-row">
              <span className="toggle-text">
                <strong>Сообщать о новой записи</strong>
                <small>В панели счётчик новых записей виден всегда</small>
              </span>
              <input type="checkbox" checked={notifyOnBooking} onChange={(event) => setNotifyOnBooking(event.target.checked)} />
            </label>

            <label className="field">
              <span>Telegram chat_id владельца</span>
              <input
                maxLength={64}
                value={telegramChatId}
                onChange={(event) => setTelegramChatId(event.target.value)}
                placeholder="например, 123456789"
              />
              <small>
                {telegramReady
                  ? "Узнать свой ID можно у @userinfobot. Отправляем через бота вашего ИИ-секретаря."
                  : "Сначала подключите Telegram-бота агенту — уведомления пойдут через него."}
              </small>
            </label>

            {notifyError && <div className="form-error" role="alert">{notifyError}</div>}

            <div className="panel-actions">
              <button className="btn btn-primary" type="submit" disabled={notifyBusy}>
                {notifyBusy ? "Сохраняем…" : "Сохранить"}
              </button>
              <button
                className="btn btn-ghost"
                type="button"
                onClick={testNotification}
                disabled={notifyBusy || !telegramReady || !telegramChatId.trim()}
              >
                Проверить
              </button>
              {notifySaved && <span className="saved-hint">Готово</span>}
            </div>
          </form>

          <form className="panel form-panel" onSubmit={savePassword}>
            <div className="panel-head">
              <h3>{mode === "admin" ? "Сбросить пароль" : "Сменить пароль"}</h3>
            </div>

            {mode === "client" && (
              <label className="field">
                <span>Текущий пароль</span>
                <input type="password" autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} />
              </label>
            )}

            <label className="field">
              <span>{mode === "admin" ? "Новый пароль" : "Новый пароль"}</span>
              <input type="password" autoComplete="new-password" value={nextPassword} onChange={(event) => setNextPassword(event.target.value)} placeholder="не короче 6 символов" />
            </label>

            {passwordError && <div className="form-error" role="alert">{passwordError}</div>}

            <div className="panel-actions">
              <button className="btn btn-ghost" type="submit" disabled={passwordBusy || !nextPassword}>
                {passwordBusy ? "Меняем…" : mode === "admin" ? "Сбросить" : "Сменить"}
              </button>
              {passwordSaved && <span className="saved-hint">Пароль обновлён</span>}
            </div>
          </form>

          <div className="panel assistant-panel">
            <div className="panel-head">
              <h3>ИИ-секретарь</h3>
            </div>
            {agents.length === 0 ? (
              <p className="panel-empty">Секретарь пока не привязан. Администратор подключит его в карточке агента.</p>
            ) : (
              <div className="assistant-list">
                {agents.map((agent) => (
                  <div className="assistant-row" key={agent.id}>
                    <span className="assistant-avatar" aria-hidden="true">{agent.emoji || "🤖"}</span>
                    <div>
                      <strong>{agent.name}</strong>
                      <small>{agent.description || "ИИ-секретарь бизнеса"}</small>
                      <span className="assistant-links">
                        {agent.telegram.state === "ready" && agent.telegram.botUrl && (
                          <a className="chip chip-tg" href={agent.telegram.botUrl} target="_blank" rel="noreferrer">
                            ✈️ @{agent.telegram.username}
                          </a>
                        )}
                        {agent.vk.state === "ready" && agent.vk.botUrl && (
                          <a className="chip chip-vk" href={agent.vk.botUrl} target="_blank" rel="noreferrer">
                            ВК{agent.vk.screenName ? ` · ${agent.vk.screenName}` : ""}
                          </a>
                        )}
                        {agent.telegram.state !== "ready" && agent.vk.state !== "ready" && (
                          <span className="chip chip-muted">только в вебе</span>
                        )}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
