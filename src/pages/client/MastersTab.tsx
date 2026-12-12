import { useEffect, useState, type FormEvent } from "react";
import { ApiError, type ClientProfile, type Master, type MasterInput, type WorkspaceApi } from "../../api";

function MasterForm({
  master,
  ws,
  onClose,
  onSaved,
}: {
  master: Master | null;
  ws: WorkspaceApi;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [form, setForm] = useState<MasterInput>({ name: master?.name ?? "", active: master?.active ?? true });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!form.name.trim()) {
      setError("Имя мастера обязательно");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (master) await ws.updateMaster(master.id, { ...form, name: form.name.trim() });
      else await ws.createMaster({ ...form, name: form.name.trim() });
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось сохранить мастера");
      setBusy(false);
    }
  }

  async function remove() {
    if (!master) return;
    if (!window.confirm(`Удалить мастера «${master.name}»?`)) return;
    setBusy(true);
    setError(null);
    try {
      await ws.deleteMaster(master.id);
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось удалить мастера");
      setBusy(false);
    }
  }

  return (
    <div className="modal-overlay" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={master ? "Мастер" : "Новый мастер"}>
        <div className="modal-head">
          <div>
            <h2>{master ? "Редактировать мастера" : "Новый мастер"}</h2>
            <p>Мастер принимает записи в свободные окна расписания.</p>
          </div>
          <button className="icon-btn" type="button" onClick={onClose} aria-label="Закрыть">✕</button>
        </div>
        <form className="modal-body" onSubmit={submit}>
          <label className="field">
            <span>Имя мастера</span>
            <input
              autoFocus
              maxLength={80}
              value={form.name}
              onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}
              placeholder="Например, Анна"
            />
          </label>
          <label className="toggle-row">
            <span className="toggle-text">
              <strong>Принимает записи</strong>
              <small>Выключенный мастер не появляется в расписании и на публичной странице</small>
            </span>
            <input
              type="checkbox"
              checked={form.active}
              onChange={(event) => setForm((current) => ({ ...current, active: event.target.checked }))}
            />
          </label>
          <p className="field-hint">Все мастера оказывают все услуги из списка. Записи одного мастера не блокируют других.</p>

          {error && <div className="form-error" role="alert">{error}</div>}

          <div className="modal-actions">
            {master && (
              <button className="btn btn-danger-ghost" type="button" onClick={remove} disabled={busy}>Удалить</button>
            )}
            <div className="spacer" />
            <button className="btn btn-ghost" type="button" onClick={onClose} disabled={busy}>Отмена</button>
            <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? "Сохраняем…" : "Сохранить"}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function MastersTab({
  ws,
  client,
  onChanged,
}: {
  ws: WorkspaceApi;
  client: ClientProfile;
  onChanged: () => Promise<void>;
}) {
  const [editing, setEditing] = useState<Master | "new" | null>(null);
  const active = client.masters.filter((master) => master.active);

  return (
    <section className="tab-section">
      <div className="tab-head">
        <div>
          <h2>Мастера</h2>
          <p>
            Сотрудники, которые принимают записи. Пока мастеров нет, бизнес работает как один мастер:
            на одно время можно записать только одного человека.
          </p>
        </div>
        <button className="btn btn-primary" type="button" onClick={() => setEditing("new")}>+ Мастер</button>
      </div>

      {client.masters.length === 0 ? (
        <div className="empty-state">
          <div className="empty-icon" aria-hidden="true">👥</div>
          <h2>Пока один мастер по умолчанию</h2>
          <p>
            Добавьте сотрудников, чтобы принимать несколько записей на одно время. Все мастера оказывают
            все услуги из списка; занятость считается по каждому мастеру отдельно.
          </p>
          <button className="btn btn-primary" type="button" onClick={() => setEditing("new")}>Добавить мастера</button>
        </div>
      ) : (
        <>
          <div className="service-grid">
            {client.masters.map((master) => (
              <article className={`service-card${master.active ? "" : " service-card-off"}`} key={master.id}>
                <div className="service-card-head">
                  <h3>{master.name}</h3>
                  <span className="chip">{master.active ? "Принимает" : "Выключен"}</span>
                </div>
                <p className="service-desc">
                  {master.active ? "Свободные окна мастера видны в записи и на публичной странице." : "Записи не принимает."}
                </p>
                <div className="service-actions">
                  <button className="btn btn-ghost" type="button" onClick={() => setEditing(master)}>Изменить</button>
                </div>
              </article>
            ))}
            <button className="service-card service-card-new" type="button" onClick={() => setEditing("new")}>
              <span className="plus">+</span>
              <span>Новый мастер</span>
              <small>Имя и приём записей</small>
            </button>
          </div>
          <p className="tab-note">Активных мастеров: {active.length}.</p>
        </>
      )}

      {editing !== null && (
        <MasterForm
          master={editing === "new" ? null : editing}
          ws={ws}
          onClose={() => setEditing(null)}
          onSaved={onChanged}
        />
      )}
    </section>
  );
}
