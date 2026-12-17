import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  ApiError,
  type Availability,
  type Booking,
  type BookingMessenger,
  type ClientProfile,
  type Service,
  type WorkspaceApi,
} from "../../api";
import {
  formatDateRu,
  messengerAccountLabel,
  messengerAccountUrl,
  money,
  shiftDate,
  sourceLabel,
  todayIn,
  weekdayRu,
} from "./utils";

function MessengerAccount({ account }: { account: BookingMessenger }) {
  const label = messengerAccountLabel(account);
  const url = messengerAccountUrl(account);
  if (!url) return <span className="booking-messenger">{label}</span>;
  return (
    <a
      className="booking-messenger"
      href={url}
      target="_blank"
      rel="noreferrer"
      title="Открыть чат в мессенджере"
    >
      {label}
    </a>
  );
}

function endOf(start: string, durationMinutes: number): string {
  const [hours, minutes] = start.split(":").map(Number);
  const total = (hours ?? 0) * 60 + (minutes ?? 0) + durationMinutes;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

function BookingEditor({
  booking,
  initial,
  client,
  ws,
  onClose,
  onSaved,
}: {
  booking?: Booking;
  initial: { date: string; serviceId: string; start: string; masterId: string };
  client: ClientProfile;
  ws: WorkspaceApi;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const activeServices = client.services.filter((service) => service.active);
  const editorServices = client.services.filter((service) => service.active || service.id === booking?.serviceId);
  const masters = client.masters.filter((master) => master.active);
  const [serviceId, setServiceId] = useState(initial.serviceId);
  const [date, setDate] = useState(initial.date);
  const [start, setStart] = useState(initial.start);
  const [masterId, setMasterId] = useState(initial.masterId);
  const [name, setName] = useState(booking?.customerName ?? "");
  const [phone, setPhone] = useState(booking?.customerPhone ?? "");
  const [comment, setComment] = useState(booking?.comment ?? "");
  const [availability, setAvailability] = useState<Availability | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    if (!serviceId || !date) return;
    let cancelled = false;
    setLoading(true);
    ws.availability(date, serviceId, masterId || undefined, booking?.id)
      .then((result) => {
        if (!cancelled) setAvailability(result);
      })
      .catch(() => {
        if (!cancelled) setAvailability(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [ws, date, serviceId, masterId, booking?.id]);

  const service = client.services.find((item) => item.id === serviceId);
  const slotOptions = availability?.slots.map((item) => item.start) ?? [];
  const isCurrentSlot =
    booking &&
    booking.date === date &&
    booking.serviceId === serviceId &&
    booking.start === start &&
    (booking.masterId || "") === (masterId || "");
  const visibleSlots = isCurrentSlot && !slotOptions.includes(start) ? [start, ...slotOptions] : slotOptions;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!serviceId) {
      setError("Выберите услугу");
      return;
    }
    if (!start) {
      setError("Выберите свободное время");
      return;
    }
    if (!name.trim() || !phone.trim()) {
      setError("Нужны имя и телефон — по ним вы найдёте клиента");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const payload = {
        serviceId,
        date,
        start,
        masterId,
        customerName: name.trim(),
        customerPhone: phone.trim(),
        comment: comment.trim(),
      };
      if (booking) await ws.updateBooking(booking.id, payload);
      else await ws.createBooking(payload);
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось сохранить запись");
      setBusy(false);
    }
  }

  return (
    <div className="modal-overlay" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="modal modal-wide" role="dialog" aria-modal="true" aria-label={booking ? "Изменить запись" : "Новая запись"}>
        <div className="modal-head">
          <div>
            <h2>{booking ? "Изменить запись" : "Записать клиента"}</h2>
            <p>{formatDateRu(date)}{start ? `, ${start}–${endOf(start, service?.durationMinutes ?? 0)}` : ""}</p>
          </div>
          <button className="icon-btn" type="button" onClick={onClose} aria-label="Закрыть">✕</button>
        </div>
        <form className="modal-body" onSubmit={submit}>
          <div className="form-row">
            <label className="field">
              <span>Услуга</span>
              <select value={serviceId} onChange={(event) => { setServiceId(event.target.value); setStart(""); }}>
                {editorServices.length === 0 && <option value="">нет активных услуг</option>}
                {editorServices.map((item) => (
                  <option value={item.id} key={item.id}>{item.name} · {item.durationMinutes} мин</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Дата</span>
              <input
                type="date"
                value={date}
                min={todayIn(client.settings.timezone)}
                max={shiftDate(todayIn(client.settings.timezone), client.settings.horizonDays)}
                onChange={(event) => { setDate(event.target.value); setStart(""); }}
              />
            </label>
            {masters.length > 0 && (
              <label className="field">
                <span>Мастер</span>
                <select value={masterId} onChange={(event) => { setMasterId(event.target.value); setStart(""); }}>
                  <option value="">Любой свободный</option>
                  {masters.map((master) => (
                    <option value={master.id} key={master.id}>{master.name}</option>
                  ))}
                </select>
              </label>
            )}
          </div>

          <div className="field">
            <span>Время</span>
            {loading ? (
              <p className="panel-empty">Считаем свободные окна…</p>
            ) : visibleSlots.length === 0 ? (
              <p className="panel-empty">Свободных окон нет — выберите другую дату или мастера.</p>
            ) : (
              <div className="slot-grid slot-grid-compact">
                {visibleSlots.map((time) => (
                  <button
                    className={`slot-chip${start === time ? " slot-chip-active" : ""}`}
                    type="button"
                    key={time}
                    onClick={() => setStart(time)}
                  >
                    {time}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="form-row form-row-equal">
            <label className="field">
              <span>Имя клиента</span>
              <input autoFocus maxLength={80} value={name} onChange={(event) => setName(event.target.value)} placeholder="Например, Анна" />
            </label>
            <label className="field">
              <span>Телефон</span>
              <input type="tel" maxLength={40} value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="+7 900 000-00-00" />
            </label>
          </div>

          <label className="field">
            <span>Комментарий</span>
            <textarea
              rows={2}
              maxLength={1000}
              value={comment}
              onChange={(event) => setComment(event.target.value)}
              placeholder="Пожелания, детали — необязательно"
              style={{ minHeight: 60 }}
            />
          </label>

          {service && (
            <div className="booking-summary">
              <strong>{service.name}</strong>
              <span>{money(service.price, client.settings.currency)} · {service.durationMinutes} мин</span>
            </div>
          )}

          {error && <div className="form-error" role="alert">{error}</div>}

          <div className="modal-actions">
            <div className="spacer" />
            <button className="btn btn-ghost" type="button" onClick={onClose} disabled={busy}>Отмена</button>
            <button className="btn btn-primary" type="submit" disabled={busy}>
              {busy ? "Сохраняем…" : booking ? "Сохранить" : "Записать"}
            </button>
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
  onSeen,
}: {
  ws: WorkspaceApi;
  client: ClientProfile;
  onChanged: () => Promise<void>;
  onSeen: () => Promise<void>;
}) {
  const timezone = client.settings.timezone;
  const today = todayIn(timezone);
  const [date, setDate] = useState(today);
  const [serviceId, setServiceId] = useState(() => client.services.find((service) => service.active)?.id ?? "");
  const [masterId, setMasterId] = useState("");
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [availability, setAvailability] = useState<Availability | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState<{ start: string; masterId: string } | null>(null);
  const [editing, setEditing] = useState<Booking | null>(null);

  const activeServices = client.services.filter((service) => service.active);
  const activeMasters = client.masters.filter((master) => master.active);
  const service = client.services.find((item) => item.id === serviceId);

  useEffect(() => {
    void onSeen();
  }, [onSeen]);

  useEffect(() => {
    if (serviceId && client.services.some((item) => item.id === serviceId)) return;
    setServiceId(client.services.find((item) => item.active)?.id ?? "");
  }, [client.services, serviceId]);

  useEffect(() => {
    if (masterId && !client.masters.some((master) => master.id === masterId && master.active)) setMasterId("");
  }, [client.masters, masterId]);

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
      setAvailability(await ws.availability(date, serviceId, masterId || undefined));
    } catch (err) {
      setAvailability(null);
      setError(err instanceof ApiError ? err.message : "Не удалось загрузить свободные окна");
    }
  }, [ws, date, serviceId, masterId]);

  useEffect(() => {
    setLoading(true);
    void Promise.all([loadBookings(), loadAvailability()]).finally(() => setLoading(false));
  }, [loadBookings, loadAvailability]);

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

  async function copyManageLink(booking: Booking) {
    try {
      const link = await ws.manageLink(booking.id);
      const url = `${window.location.origin}${window.location.pathname}${link.path}`;
      try {
        await navigator.clipboard.writeText(url);
        window.alert("Ссылка для клиента скопирована. Отправьте её посетителю — по ней он сможет перенести или отменить запись.");
      } catch {
        window.prompt("Ссылка для клиента", url);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось получить ссылку");
    }
  }

  const maxDate = shiftDate(today, client.settings.horizonDays);

  return (
    <section className="tab-section">
      <div className="tab-head">
        <div>
          <h2>Записи</h2>
          <p>
            Свободные окна дня и кто уже записан. Сюда попадают записи ИИ-секретаря, онлайн-записи и те,
            что вы добавили вручную.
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

        {activeMasters.length > 0 && (
          <label className="field field-inline">
            <span>Мастер</span>
            <select value={masterId} onChange={(event) => setMasterId(event.target.value)}>
              <option value="">Любой свободный</option>
              {activeMasters.map((master) => (
                <option value={master.id} key={master.id}>{master.name}</option>
              ))}
            </select>
          </label>
        )}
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
                Свободных окон нет: всё занято или время уже прошло. Выберите другой день, услугу или мастера.
              </p>
            ) : (
              <div className="slot-grid">
                {(availability?.slots ?? []).map((item) => (
                  <button
                    className="slot-chip"
                    type="button"
                    key={item.start}
                    onClick={() => setCreating({ start: item.start, masterId })}
                    title="Записать на это время"
                  >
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
                      {booking.masterName && <span className="booking-master">{booking.masterName}</span>}
                    </div>
                    <div className="booking-main">
                      <strong>{booking.customerName}</strong>
                      <span>{booking.serviceName} · {money(booking.price, client.settings.currency)}</span>
                      <a href={`tel:${booking.customerPhone.replace(/[^\d+]/g, "")}`}>{booking.customerPhone}</a>
                      {booking.customerMessenger && <MessengerAccount account={booking.customerMessenger} />}
                      {booking.comment && <small>{booking.comment}</small>}
                    </div>
                    <div className="booking-side">
                      <span className={`chip ${booking.source === "ai" ? "chip-ai" : "chip-muted"}`}>
                        {sourceLabel(booking.source)}
                      </span>
                      <button className="btn btn-ghost btn-small" type="button" onClick={() => setEditing(booking)}>
                        Изменить
                      </button>
                      <button
                        className="btn btn-ghost btn-small"
                        type="button"
                        onClick={() => copyManageLink(booking)}
                        title="Скопировать ссылку для клиента"
                      >
                        Ссылка
                      </button>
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

      {creating && service && (
        <BookingEditor
          initial={{ date, serviceId, start: creating.start, masterId: creating.masterId }}
          client={client}
          ws={ws}
          onClose={() => setCreating(null)}
          onSaved={reload}
        />
      )}

      {editing && (
        <BookingEditor
          booking={editing}
          initial={{ date: editing.date, serviceId: editing.serviceId, start: editing.start, masterId: editing.masterId }}
          client={client}
          ws={ws}
          onClose={() => setEditing(null)}
          onSaved={reload}
        />
      )}
    </section>
  );
}
