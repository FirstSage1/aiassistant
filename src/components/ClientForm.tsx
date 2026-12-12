import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError, type ClientFormInput, type ClientSummary } from "../api";

export function ClientForm({
  client,
  onClose,
  onSaved,
  onDeleted,
}: {
  client: ClientSummary | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onDeleted: () => Promise<void>;
}) {
  const [form, setForm] = useState<ClientFormInput>({
    name: client?.name ?? "",
    ownerName: client?.ownerName ?? "",
    login: client?.login ?? "",
    contact: client?.contact ?? "",
    note: client?.note ?? "",
    active: client?.active ?? true,
    password: "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  function update<K extends keyof ClientFormInput>(key: K, value: ClientFormInput[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!form.name.trim()) {
      setError("Название бизнеса обязательно");
      return;
    }
    if (!form.login.trim()) {
      setError("Логин обязателен: по нему клиент входит в панель");
      return;
    }
    if (!client && (form.password ?? "").length < 6) {
      setError("Пароль — не короче 6 символов");
      return;
    }
    if (client && form.password && form.password.length < 6) {
      setError("Новый пароль — не короче 6 символов");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const payload: ClientFormInput = {
        name: form.name.trim(),
        ownerName: form.ownerName.trim(),
        login: form.login.trim().toLowerCase(),
        contact: form.contact.trim(),
        note: form.note.trim(),
        active: form.active,
      };
      if (client) {
        await api.updateClient(client.id, payload);
        if (form.password) await api.resetClientPassword(client.id, form.password);
      } else {
        await api.createClient({ ...payload, password: form.password });
      }
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось сохранить клиента");
      setBusy(false);
    }
  }

  async function remove() {
    if (!client) return;
    if (!window.confirm(`Удалить клиента «${client.name}»? Его услуги, расписание и записи тоже удалятся.`)) return;
    setBusy(true);
    setError(null);
    try {
      await api.deleteClient(client.id);
      await onDeleted();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось удалить клиента");
      setBusy(false);
    }
  }

  return (
    <div className="modal-overlay" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={client ? "Редактирование клиента" : "Новый клиент"}>
        <div className="modal-head">
          <div>
            <h2>{client ? "Редактировать клиента" : "Новый клиент"}</h2>
            <p>Отдельный вход: клиент видит только свои услуги, расписание и записи.</p>
          </div>
          <button className="icon-btn" type="button" onClick={onClose} aria-label="Закрыть">✕</button>
        </div>

        <form className="modal-body" onSubmit={submit}>
          <div className="form-row">
            <label className="field field-check">
              <span>Доступ</span>
              <input
                type="checkbox"
                className="check-input"
                checked={form.active !== false}
                onChange={(event) => update("active", event.target.checked)}
              />
            </label>
            <label className="field">
              <span>Название бизнеса</span>
              <input
                autoFocus
                maxLength={80}
                value={form.name}
                onChange={(event) => update("name", event.target.value)}
                placeholder="Салон «Ромашка»"
              />
            </label>
          </div>

          <label className="field">
            <span>Имя владельца</span>
            <input
              maxLength={80}
              value={form.ownerName}
              onChange={(event) => update("ownerName", event.target.value)}
              placeholder="Анна Петрова"
            />
          </label>

          <label className="field">
            <span>Логин для входа</span>
            <input
              maxLength={64}
              value={form.login}
              onChange={(event) => update("login", event.target.value)}
              placeholder="romashka"
              autoComplete="off"
              spellCheck={false}
            />
            <small>Латиница, цифры и . _ @ + - — клиент вводит его вместе с паролем.</small>
          </label>

          <label className="field">
            <span>{client ? "Новый пароль (если нужно сменить)" : "Пароль"}</span>
            <input
              type="password"
              value={form.password ?? ""}
              onChange={(event) => update("password", event.target.value)}
              placeholder={client ? "оставьте пустым, чтобы не менять" : "не короче 6 символов"}
              autoComplete="new-password"
            />
          </label>

          <label className="field">
            <span>Контакт для связи</span>
            <input
              maxLength={200}
              value={form.contact}
              onChange={(event) => update("contact", event.target.value)}
              placeholder="Телефон, почта или @ник"
            />
          </label>

          <label className="field">
            <span>Заметка</span>
            <textarea
              rows={2}
              maxLength={1000}
              value={form.note}
              onChange={(event) => update("note", event.target.value)}
              placeholder="Внутренняя заметка администратора"
              style={{ minHeight: 64 }}
            />
          </label>

          {error && <div className="form-error" role="alert">{error}</div>}

          <div className="modal-actions">
            {client && (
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
