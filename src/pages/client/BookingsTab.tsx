import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  ApiError,
  type Availability,
  type Booking,
  type ClientProfile,
  type Service,
  type WorkspaceApi,
} from "../../api";
import { formatDateRu, money, shiftDate, sourceLabel, todayIn, weekdayRu } from "./utils";

function BookingForm({
  slot,
  date,
  service,
  client,
  ws,
  onClose,
  onSaved,
}: {
  slot: string;
  date: string;
  service: Service;
  client: ClientProfile;
  ws: WorkspaceApi;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
    if (!name.trim() || !phone.trim()) {
      setError("Нужны имя и телефон — по ним вы найдёте клиента");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await ws.createBooking({
        serviceId: service.id,
        date,
        start: slot,
        customerName: name.trim(),
        customerPhone: phone.trim(),
        comment: comment.trim(),
      });
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось создать запись");
      setBusy(false);
    }
  }

  const end = (() => {
    const [hours, minutes] = slot.split(":").map(Number);
    const total = (hours ?? 0) * 60 + (minutes ?? 0) + service.durationMinutes;
    return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
  })();

  return (
    <div className="modal-overlay" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="modal modal-small" role="dialog" aria-modal="true" aria-label="Новая запись">
        <div className="modal-head">
          <div>
            <h2>Записать клиента</h2>
            <p>{formatDateRu(date)}, {slot}–{end}</p>
          </div>
          <button className="icon-btn" type="button" onClick={onClose} aria-label="Закрыть">✕</button>
        </div>
        <form className="modal-body" onSubmit={submit}>
          <div className="booking-summary">
            <strong>{service.name}</strong>
            <span>{money(service.price, client.settings.currency)} · {service.durationMinutes} мин</span>
          </div>

          <label className="field">
            <span>Имя клиента</span>
            <input autoFocus maxLength={80} value={name} onChange={(event) => setName(event.target.value)} placeholder="Например, Анна" />
          </label>

          <label className="field">
            <span>Телефон</span>
            <input
              type="tel"
              maxLength={40}
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              placeholder="+7 900 000-00-00"
            />
          </label>

          <label className="field">
            <span>Комментарий</span>
            <textarea
              rows={2}
              maxLength={1000}
              value={comment}
              onChange={(event) => setComment(event.target.value)}
              placeholder="Пожелания, детали — необязательно"
              style={{ minHeight: 64 }}
            />
          </label>

          {error && <div className="form-error" role="alert">{error}</div>}

          <div className="modal-actions">
            <div className="spacer" />
            <button className="btn btn-ghost" type="button" onClick={onClose} disabled={busy}>Отмена</button>
            <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? "Записываем…" : "Записать"}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function BookingsTab({
  ws,
  client,
  onChanged,
}: {
  ws: WorkspaceApi;
  client: ClientProfile;
  onChanged: () => Promise<void>;
}) {
  const timezone = client.settings.timezone;
  const today = todayIn(timezone);
  const [date, setDate] = useState(today);
  const [serviceId, setServiceId] = useState(() => client.services.find((service) => service.active)?.id ?? "");
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [availability, setAvailability] = useState<Availability | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [slot, setSlot] = useState<string | null>(null);

  const activeServices = client.services.filter((service) => service.active);

  useEffect(() => {
    if (serviceId && client.services.some((service) => service.id === serviceId)) return;
    setServiceId(client.services.find((service) => service.active)?.id ?? "");
  }, [client.services, serviceId]);

  const loadBookings = useCallback(async () => {
    try {
      const result = await ws.listBookings(date, date);
      setBookings(result.bookings);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось загрузить записи");
    }
  }, [ws, date]);

  const loadAvailability = useCallback(async () => {
    if (!serviceId) {
      setAvailability(null);
      return;
    }
    try {
      setAvailability(await ws.availability(date, serviceId));
    } catch (err) {
      setAvailability(null);
      setError(err instanceof ApiError ? err.message : "Не удалось загрузить свободные окна");
    }
  }, [ws, date, serviceId]);

  useEffect(() => {
    setLoading(true);
    void Promise.all([loadBookings(), loadAvailability()]).finally(() => setLoading(false));
  }, [loadBookings, loadAvailability]);

  const service = client.services.find((item) => item.id === serviceId);

  async function reload() {
    await Promise.all([loadBookings(), loadAvailability()]);
    await onChanged();
  }

  async function cancel(booking: Booking) {
    if (!window.confirm(`Отменить запись «${booking.customerName}» на ${booking.start}?`)) return;
    try {
      await ws.cancelBooking(booking.id);
      await reload();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось отменить запись");
    }
  }

  const maxDate = shiftDate(today, client.settings.horizonDays);

  return (
    <section className="tab-section">
      <div className="tab-head">
        <div>
          <h2>Записи</h2>
          <p>
            Свободные окна дня и кто уже записан. Сюда попадают записи ИИ-секретаря из чатов, Telegram и ВКонтакте —
            и те, что вы добавите вручную.
          </p>
        </div>
      </div>

      <div className="booking-toolbar">
        <div className="date-nav">
          <button className="btn btn-ghost btn-small" type="button" onClick={() => setDate((current) => shiftDate(current, -1))}>←</button>
          <input
            type="date"
            value={date}
            min={today}
            max={maxDate}
            onChange={(event) => event.target.value && setDate(event.target.value)}
            aria-label="Дата"
          />
          <button className="btn btn-ghost btn-small" type="button" onClick={() => setDate((current) => shiftDate(current, 1))}>→</button>
          {date !== today && (
            <button className="btn btn-ghost btn-small" type="button" onClick={() => setDate(today)}>Сегодня</button>
          )}
          <span className="date-caption">{weekdayRu(date)}</span>
        </div>

        <label className="field field-inline">
          <span>Услуга</span>
          <select value={serviceId} onChange={(event) => setServiceId(event.target.value)}>
            {activeServices.length === 0 && <option value="">нет активных услуг</option>}
            {activeServices.map((item) => (
              <option value={item.id} key={item.id}>
                {item.name} · {item.durationMinutes} мин
              </option>
            ))}
          </select>
        </label>
      </div>

      {error && <div className="form-error" role="alert">{error}</div>}

      {client.services.length === 0 ? (
        <div className="empty-state">
          <div className="empty-icon" aria-hidden="true">📅</div>
          <h2>Сначала добавьте услугу</h2>
          <p>Свободные окна считаются от длительности услуги. Добавьте её на вкладке «Услуги».</p>
        </div>
      ) : activeServices.length === 0 ? (
        <div className="empty-state">
          <div className="empty-icon" aria-hidden="true">⏸️</div>
          <h2>Все услуги выключены</h2>
          <p>Включите хотя бы одну услугу — иначе ИИ-секретарь не сможет записывать.</p>
        </div>
      ) : (
        <div className="booking-layout">
          <div className="panel">
            <div className="panel-head">
              <h3>Свободные окна</h3>
              <span>{loading ? "…" : `${availability?.slots.length ?? 0} слотов`}</span>
            </div>

            {availability && availability.windows.length === 0 ? (
              <p className="panel-empty">В этот день бизнес не работает — выберите другой день.</p>
            ) : availability && availability.windows.length > 0 && availability.slots.length === 0 ? (
              <p className="panel-empty">
                Свободных окон нет: всё занято или время уже прошло. Выберите другой день или услугу.
              </p>
            ) : (
              <div className="slot-grid">
                {(availability?.slots ?? []).map((item) => (
                  <button className="slot-chip" type="button" key={item.start} onClick={() => setSlot(item.start)} title="Записать на это время">
                    {item.start}
                  </button>
                ))}
                {!availability && <p className="panel-empty">{loading ? "Считаем…" : "Нет данных"}</p>}
              </div>
            )}

            {availability && availability.windows.length > 0 && (
              <p className="panel-note">
                Рабочие окна: {availability.windows.map((window) => `${window.start}–${window.end}`).join(", ")}
              </p>
            )}
          </div>

          <div className="panel">
            <div className="panel-head">
              <h3>Записи на день</h3>
              <span>{bookings.length}</span>
            </div>

            {bookings.length === 0 ? (
              <p className="panel-empty">На этот день записей нет.</p>
            ) : (
              <div className="booking-list">
                {bookings.map((booking) => (
                  <article className="booking-item" key={booking.id}>
                    <div className="booking-time">
                      <strong>{booking.start}</strong>
                      <span>{booking.end}</span>
                    </div>
                    <div className="booking-main">
                      <strong>{booking.customerName}</strong>
                      <span>{booking.serviceName} · {money(booking.price, client.settings.currency)}</span>
                      <a href={`tel:${booking.customerPhone.replace(/[^\d+]/g, "")}`}>{booking.customerPhone}</a>
                      {booking.comment && <small>{booking.comment}</small>}
                    </div>
                    <div className="booking-side">
                      <span className={`chip ${booking.source === "ai" ? "chip-ai" : "chip-muted"}`}>
                        {sourceLabel(booking.source)}
                      </span>
                      <button className="icon-btn" type="button" onClick={() => cancel(booking)} aria-label="Отменить запись" title="Отменить запись">
                        ✕
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {slot && service && (
        <BookingForm
          slot={slot}
          date={date}
          service={service}
          client={client}
          ws={ws}
          onClose={() => setSlot(null)}
          onSaved={reload}
        />
      )}
    </section>
  );
}
