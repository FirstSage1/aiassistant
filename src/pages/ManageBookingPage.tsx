import { useEffect, useState } from "react";
import { ApiError, publicApi, type ManagedBooking, type PublicSlots } from "../api";
import { Logo } from "../components/Logo";
import { formatDateRu, money, weekdayRu } from "./client/utils";

function Details({ data }: { data: ManagedBooking }) {
  const booking = data.booking;
  return (
    <div className="public-success-details">
      <div><span>Услуга</span><strong>{booking.serviceName}</strong></div>
      <div><span>Дата</span><strong>{formatDateRu(booking.date)}, {weekdayRu(booking.date)}</strong></div>
      <div><span>Время</span><strong>{booking.start}–{booking.end}</strong></div>
      {booking.masterName && <div><span>Мастер</span><strong>{booking.masterName}</strong></div>}
      {booking.price > 0 && <div><span>Стоимость</span><strong>{money(booking.price, data.business.currency)}</strong></div>}
      <div>
        <span>Статус</span>
        <strong>{booking.status === "cancelled" ? "отменена" : "подтверждена"}</strong>
      </div>
    </div>
  );
}

export function ManageBookingPage({
  clientId,
  bookingId,
  token,
}: {
  clientId: string;
  bookingId: string;
  token: string;
}) {
  const [data, setData] = useState<ManagedBooking | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [mode, setMode] = useState<"view" | "reschedule">("view");
  const [date, setDate] = useState("");
  const [masterId, setMasterId] = useState("");
  const [slots, setSlots] = useState<PublicSlots | null>(null);
  const [start, setStart] = useState("");
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    publicApi
      .manage(clientId, bookingId, token)
      .then((result) => {
        if (cancelled) return;
        setData(result);
        setDate(result.booking.date);
        setMasterId(result.booking.masterId);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof ApiError ? err.message : "Не удалось открыть запись");
      });
    return () => {
      cancelled = true;
    };
  }, [clientId, bookingId, token]);

  useEffect(() => {
    if (mode !== "reschedule" || !data || !date) return;
    let cancelled = false;
    setSlotsLoading(true);
    setStart("");
    publicApi
      .slots(clientId, date, data.booking.serviceId, masterId || undefined)
      .then((result) => {
        if (!cancelled) setSlots(result);
      })
      .catch(() => {
        if (!cancelled) setSlots(null);
      })
      .finally(() => {
        if (!cancelled) setSlotsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, data, clientId, date, masterId]);

  function openReschedule() {
    if (!data) return;
    setNotice(null);
    setError(null);
    setMode("reschedule");
    setDate(data.booking.date);
    setMasterId(data.booking.masterId);
    setSlots(null);
    setStart("");
  }

  async function reschedule() {
    if (!data || !start || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await publicApi.reschedule(clientId, bookingId, token, date, start, masterId || undefined);
      setData({ ...data, booking: result.booking });
      setNotice(result.message || "Запись перенесена");
      setMode("view");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось перенести запись");
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    if (!data || busy) return;
    if (!window.confirm("Точно отменить запись? Это действие нельзя отменить.")) return;
    setBusy(true);
    setError(null);
    try {
      const result = await publicApi.cancelManaged(clientId, bookingId, token);
      setData({ ...data, booking: result.booking });
      setNotice(result.message || "Запись отменена");
      setMode("view");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось отменить запись");
    } finally {
      setBusy(false);
    }
  }

  if (error && !data) {
    return (
      <div className="public-shell">
        <div className="empty-state empty-state-page">
          <div className="empty-icon" aria-hidden="true">🔒</div>
          <h2>Ссылка не подходит</h2>
          <p>{error}</p>
          <p className="panel-note">Ссылка действует ограниченное время. Если запись нужно изменить, свяжитесь с бизнесом.</p>
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="splash">
        <Logo size={40} />
        <span>Открываем запись…</span>
      </div>
    );
  }

  const booking = data.booking;
  const cancelled = booking.status === "cancelled";

  return (
    <div className="public-shell">
      <header className="public-top">
        <Logo size={32} />
        <div>
          <strong>{data.business.name}</strong>
          <span>Управление записью</span>
        </div>
        {data.business.contact && (
          <a className="public-contact" href={`tel:${data.business.contact.replace(/[^\d+]/g, "")}`}>{data.business.contact}</a>
        )}
      </header>

      <main className="public-card public-manage">
        <h1>{cancelled ? "Запись отменена" : "Ваша запись"}</h1>
        <p className="public-lead">
          {cancelled
            ? "Если хотите записаться снова — откройте страницу онлайн-записи."
            : "Здесь можно перенести запись на другое время или отменить её."}
        </p>

        <Details data={data} />

        {notice && <div className="manage-notice" role="status">{notice}</div>}
        {error && <div className="form-error" role="alert">{error}</div>}

        {!cancelled && mode === "view" && (
          <div className="panel-actions manage-actions">
            <button className="btn btn-primary" type="button" onClick={openReschedule}>Перенести</button>
            <button className="btn btn-danger-ghost" type="button" onClick={cancel} disabled={busy}>
              {busy ? "Отменяем…" : "Отменить запись"}
            </button>
          </div>
        )}

        {!cancelled && mode === "reschedule" && (
          <div className="manage-editor">
            <h2>Новое время</h2>
            <div className="form-row form-row-equal">
              <label className="field">
                <span>Дата</span>
                <input
                  type="date"
                  value={date}
                  min={data.limits.today}
                  max={data.limits.lastDate}
                  onChange={(event) => event.target.value && setDate(event.target.value)}
                />
              </label>
              {data.masters.length > 0 && (
                <label className="field">
                  <span>Мастер</span>
                  <select value={masterId} onChange={(event) => setMasterId(event.target.value)}>
                    <option value="">Любой свободный</option>
                    {data.masters.map((master) => (
                      <option value={master.id} key={master.id}>{master.name}</option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            {slotsLoading ? (
              <p className="panel-empty">Считаем свободные окна…</p>
            ) : !slots || slots.windows.length === 0 ? (
              <p className="panel-empty">В этот день бизнес не работает — выберите другую дату.</p>
            ) : slots.slots.length === 0 ? (
              <p className="panel-empty">Свободных окон нет — выберите другую дату или мастера.</p>
            ) : (
              <div className="slot-grid">
                {slots.slots.map((slot) => (
                  <button
                    className={`slot-chip${start === slot.start ? " slot-chip-active" : ""}`}
                    type="button"
                    key={slot.start}
                    onClick={() => setStart(slot.start)}
                  >
                    {slot.start}
                  </button>
                ))}
              </div>
            )}

            <div className="panel-actions manage-actions">
              <button className="btn btn-primary" type="button" onClick={reschedule} disabled={!start || busy}>
                {busy ? "Переносим…" : "Перенести запись"}
              </button>
              <button className="btn btn-ghost" type="button" onClick={() => setMode("view")} disabled={busy}>Отмена</button>
            </div>
          </div>
        )}

        <p className="panel-note">
          Если что-то пошло не так, свяжитесь с бизнесом{data.business.contact ? `: ${data.business.contact}` : "."}
        </p>
      </main>
    </div>
  );
}
