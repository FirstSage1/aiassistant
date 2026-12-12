import { useEffect, useState, type FormEvent } from "react";
import { ApiError, type ClientProfile, type Service, type ServiceInput, type WorkspaceApi } from "../../api";
import { durationLabel, money } from "./utils";

function toInput(service: Service | null): ServiceInput {
  return {
    name: service?.name ?? "",
    description: service?.description ?? "",
    durationMinutes: service?.durationMinutes ?? 60,
    price: service?.price ?? 0,
    active: service?.active ?? true,
  };
}

function ServiceForm({
  service,
  currency,
  onClose,
  onSaved,
  ws,
}: {
  service: Service | null;
  currency: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
  ws: WorkspaceApi;
}) {
  const [form, setForm] = useState<ServiceInput>(() => toInput(service));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  function update<K extends keyof ServiceInput>(key: K, value: ServiceInput[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!form.name.trim()) {
      setError("Название услуги обязательно");
      return;
    }
    if (!Number.isFinite(form.durationMinutes) || form.durationMinutes < 5) {
      setError("Длительность — не меньше 5 минут");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const payload: ServiceInput = {
        ...form,
        name: form.name.trim(),
        durationMinutes: Number(form.durationMinutes),
        price: Number(form.price) || 0,
      };
      if (service) await ws.updateService(service.id, payload);
      else await ws.createService(payload);
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось сохранить услугу");
      setBusy(false);
    }
  }

  async function remove() {
    if (!service) return;
    if (!window.confirm(`Удалить услугу «${service.name}»?`)) return;
    setBusy(true);
    setError(null);
    try {
      await ws.deleteService(service.id);
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось удалить услугу");
      setBusy(false);
    }
  }

  return (
    <div className="modal-overlay" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={service ? "Услуга" : "Новая услуга"}>
        <div className="modal-head">
          <div>
            <h2>{service ? "Редактировать услугу" : "Новая услуга"}</h2>
            <p>Её сможет предложить ИИ-секретарь и записать на неё клиента.</p>
          </div>
          <button className="icon-btn" type="button" onClick={onClose} aria-label="Закрыть">✕</button>
        </div>
        <form className="modal-body" onSubmit={submit}>
          <label className="field">
            <span>Название</span>
            <input
              autoFocus
              maxLength={80}
              value={form.name}
              onChange={(event) => update("name", event.target.value)}
              placeholder="Например, Стрижка"
            />
          </label>

          <label className="field">
            <span>Описание</span>
            <textarea
              rows={3}
              maxLength={500}
              value={form.description}
              onChange={(event) => update("description", event.target.value)}
              placeholder="Что входит в услугу — это видит ИИ-секретарь"
              style={{ minHeight: 80 }}
            />
          </label>

          <div className="form-row">
            <label className="field">
              <span>Длительность, мин</span>
              <input
                type="number"
                min={5}
                max={600}
                step={5}
                value={form.durationMinutes}
                onChange={(event) => update("durationMinutes", Number(event.target.value))}
              />
            </label>
            <label className="field">
              <span>Цена, {currency}</span>
              <input
                type="number"
                min={0}
                step={50}
                value={form.price}
                onChange={(event) => update("price", Number(event.target.value))}
              />
            </label>
          </div>

          <label className="toggle-row">
            <span className="toggle-text">
              <strong>Услуга оказывается</strong>
              <small>Выключенную услугу ИИ-секретарь не предлагает и не записывает на неё</small>
            </span>
            <input type="checkbox" checked={form.active} onChange={(event) => update("active", event.target.checked)} />
          </label>

          {error && <div className="form-error" role="alert">{error}</div>}

          <div className="modal-actions">
            {service && (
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

export function ServicesTab({
  ws,
  client,
  onChanged,
}: {
  ws: WorkspaceApi;
  client: ClientProfile;
  onChanged: () => Promise<void>;
}) {
  const [editing, setEditing] = useState<Service | "new" | null>(null);
  const active = client.services.filter((service) => service.active);

  return (
    <section className="tab-section">
      <div className="tab-head">
        <div>
          <h2>Услуги</h2>
          <p>
            Список того, на что записывает ИИ-секретарь. Указывайте реальную длительность: от неё зависит,
            какие окна он предложит клиенту.
          </p>
        </div>
        <button className="btn btn-primary" type="button" onClick={() => setEditing("new")}>+ Услуга</button>
      </div>

      {client.services.length === 0 ? (
        <div className="empty-state">
          <div className="empty-icon" aria-hidden="true">✂️</div>
          <h2>Пока нет ни одной услуги</h2>
          <p>Добавьте первую — после этого ИИ-секретарь сможет предлагать её и записывать клиентов.</p>
          <button className="btn btn-primary" type="button" onClick={() => setEditing("new")}>Добавить услугу</button>
        </div>
      ) : (
        <>
          <div className="service-grid">
            {client.services.map((service) => (
              <article className={`service-card${service.active ? "" : " service-card-off"}`} key={service.id}>
                <div className="service-card-head">
                  <h3>{service.name}</h3>
                  <span className="service-price">{money(service.price, client.settings.currency)}</span>
                </div>
                <p className="service-desc">{service.description || "Без описания"}</p>
                <div className="chips">
                  <span className="chip">{durationLabel(service.durationMinutes)}</span>
                  {!service.active && <span className="chip chip-muted">Выключена</span>}
                </div>
                <div className="service-actions">
                  <button className="btn btn-ghost" type="button" onClick={() => setEditing(service)}>Изменить</button>
                </div>
              </article>
            ))}
            <button className="service-card service-card-new" type="button" onClick={() => setEditing("new")}>
              <span className="plus">+</span>
              <span>Новая услуга</span>
              <small>Название, длительность и цена</small>
            </button>
          </div>
          <p className="tab-note">Активных услуг: {active.length}.</p>
        </>
      )}

      {editing !== null && (
        <ServiceForm
          service={editing === "new" ? null : editing}
          currency={client.settings.currency}
          ws={ws}
          onClose={() => setEditing(null)}
          onSaved={onChanged}
        />
      )}
    </section>
  );
}
