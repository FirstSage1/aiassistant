import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  ApiError,
  publicApi,
  type PublicBooking,
  type PublicInfo,
  type PublicSlots,
} from "../api";
import { Logo } from "../components/Logo";
import { durationLabel, formatDateRu, money, shiftDate, weekdayRu } from "./client/utils";

export function PublicBookingPage({ clientId }: { clientId: string }) {
  const [info, setInfo] = useState<PublicInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [serviceId, setServiceId] = useState("");
  const [date, setDate] = useState("");
  const [masterId, setMasterId] = useState("");
  const [availability, setAvailability] = useState<PublicSlots | null>(null);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [start, setStart] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [comment, setComment] = useState("");
  const [website, setWebsite] = useState("");
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [done, setDone] = useState<PublicBooking | null>(null);
  const [copied, setCopied] = useState(false);

  const managePath = done?.manageToken
    ? `${window.location.origin}${window.location.pathname}#/book/${encodeURIComponent(clientId)}/manage/${encodeURIComponent(done.id)}/${done.manageToken}`
    : "";

  async function copyManageLink() {
    if (!managePath) return;
    try {
      await navigator.clipboard.writeText(managePath);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt("Скопируйте ссылку на управление записью", managePath);
    }
  }

  useEffect(() => {
    let cancelled = false;
    publicApi
      .info(clientId)
      .then((result) => {
        if (cancelled) return;
        setInfo(result);
        setServiceId(result.services[0]?.id ?? "");
        setDate(result.booking.today);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof ApiError ? err.message : "Не удалось открыть страницу записи");
      });
    return () => {
      cancelled = true;
    };
  }, [clientId]);

  useEffect(() => {
    if (!serviceId || !date) return;
    let cancelled = false;
    setSlotsLoading(true);
    setStart("");
    publicApi
      .slots(clientId, date, serviceId, masterId || undefined)
      .then((result) => {
        if (!cancelled) setAvailability(result);
      })
      .catch(() => {
        if (!cancelled) setAvailability(null);
      })
      .finally(() => {
        if (!cancelled) setSlotsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [clientId, serviceId, date, masterId]);

  const service = useMemo(() => info?.services.find((item) => item.id === serviceId), [info, serviceId]);
  const maxDate = info ? info.booking.lastDate : shiftDate(new Date().toISOString().slice(0, 10), 60);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!serviceId || !start) {
      setFormError("Выберите услугу и свободное время");
      return;
    }
    if (!name.trim() || !phone.trim()) {
      setFormError("Укажите имя и телефон — по ним с вами свяжутся");
      return;
    }
    setBusy(true);
    setFormError(null);
    try {
      const result = await publicApi.book(clientId, {
        serviceId,
        date,
        start,
        masterId: masterId || undefined,
        customerName: name.trim(),
        customerPhone: phone.trim(),
        comment: comment.trim(),
        website,
      });
      setDone(result.booking);
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : "Не удалось записаться");
    } finally {
      setBusy(false);
    }
  }

  function reset() {
    setDone(null);
    setStart("");
    setName("");
    setPhone("");
    setComment("");
    setFormError(null);
  }

  if (error) {
    return (
      <div className="public-shell">
        <div className="empty-state empty-state-page">
          <div className="empty-icon" aria-hidden="true">🔒</div>
          <h2>Запись недоступна</h2>
          <p>{error}</p>
        </div>
      </div>
    );
  }

  if (!info) {
    return (
      <div className="splash">
        <Logo size={40} />
        <span>Открываем запись…</span>
      </div>
    );
  }

  if (done) {
    return (
      <div className="public-shell">
        <header className="public-top">
          <Logo size={32} />
          <div>
            <strong>{info.business.name}</strong>
            <span>Онлайн-запись</span>
          </div>
        </header>
        <div className="public-card public-success">
          <div className="public-success-icon" aria-hidden="true">✓</div>
          <h1>Вы записаны</h1>
          <p className="public-lead">{info.business.name} ждёт вас.</p>
          <div className="public-success-details">
            <div><span>Услуга</span><strong>{done.serviceName}</strong></div>
            <div><span>Дата</span><strong>{formatDateRu(done.date)}, {weekdayRu(done.date)}</strong></div>
            <div><span>Время</span><strong>{done.start}–{done.end}</strong></div>
            {done.masterName && <div><span>Мастер</span><strong>{done.masterName}</strong></div>}
            {done.price > 0 && <div><span>Стоимость</span><strong>{money(done.price, info.business.currency)}</strong></div>}
          </div>
          <p className="panel-note">
            Сохраните ссылку на управление: по ней можно перенести запись или отменить её без звонка.
          </p>
          {managePath && (
            <>
              <a className="public-link" href={managePath}>{managePath}</a>
              <div className="panel-actions public-success-actions">
                <a className="btn btn-primary" href={managePath}>Управлять записью</a>
                <button className="btn btn-ghost" type="button" onClick={copyManageLink}>
                  {copied ? "Скопировано" : "Скопировать ссылку"}
                </button>
              </div>
            </>
          )}
          <button className="btn btn-ghost" type="button" onClick={reset}>Записаться ещё</button>
        </div>
      </div>
    );
  }

  return (
    <div className="public-shell">
      <header className="public-top">
        <Logo size={32} />
        <div>
          <strong>{info.business.name}</strong>
          <span>Онлайн-запись</span>
        </div>
        {info.business.contact && <a className="public-contact" href={`tel:${info.business.contact.replace(/[^\d+]/g, "")}`}>{info.business.contact}</a>}
      </header>

      <main className="public-card">
        <h1>Записаться онлайн</h1>
        <p className="public-lead">Выберите услугу и время — подтверждение придёт сразу на этой странице.</p>

        {!info.enabled ? (
          <div className="empty-state">
            <div className="empty-icon" aria-hidden="true">🕒</div>
            <h2>Запись пока не открыта</h2>
            <p>Свяжитесь с бизнесом напрямую{info.business.contact ? `: ${info.business.contact}` : "."}</p>
          </div>
        ) : (
          <form onSubmit={submit}>
            <div className="public-step">
              <span className="public-step-number">1</span>
              <div>
                <h2>Услуга</h2>
                <div className="public-services">
                  {info.services.map((item) => (
                    <button
                      className={`public-service${serviceId === item.id ? " public-service-active" : ""}`}
                      type="button"
                      key={item.id}
                      onClick={() => setServiceId(item.id)}
                    >
                      <strong>{item.name}</strong>
                      <span>{durationLabel(item.durationMinutes)} · {money(item.price, info.business.currency)}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="public-step">
              <span className="public-step-number">2</span>
              <div>
                <h2>Дата и время</h2>
                <div className="public-date-row">
                  <label className="field field-inline">
                    <span>Дата</span>
                    <input
                      type="date"
                      value={date}
                      min={info.booking.today}
                      max={maxDate}
                      onChange={(event) => event.target.value && setDate(event.target.value)}
                    />
                  </label>
                  {info.masters.length > 0 && (
                    <label className="field field-inline">
                      <span>Мастер</span>
                      <select value={masterId} onChange={(event) => setMasterId(event.target.value)}>
                        <option value="">Любой свободный</option>
                        {info.masters.map((master) => (
                          <option value={master.id} key={master.id}>{master.name}</option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>

                {slotsLoading ? (
                  <p className="panel-empty">Считаем свободные окна…</p>
                ) : !availability || availability.windows.length === 0 ? (
                  <p className="panel-empty">В этот день бизнес не работает — выберите другую дату.</p>
                ) : availability.slots.length === 0 ? (
                  <p className="panel-empty">Свободных окон нет — выберите другую дату или мастера.</p>
                ) : (
                  <div className="slot-grid public-slots">
                    {availability.slots.map((item) => (
                      <button
                        className={`slot-chip${start === item.start ? " slot-chip-active" : ""}`}
                        type="button"
                        key={item.start}
                        onClick={() => setStart(item.start)}
                      >
                        {item.start}
                      </button>
                    ))}
                  </div>
                )}
                {service && start && (
                  <p className="panel-note">
                    {service.name}: {start}–{((): string => {
                      const [hours, minutes] = start.split(":").map(Number);
                      const total = (hours ?? 0) * 60 + (minutes ?? 0) + service.durationMinutes;
                      return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
                    })()}
                  </p>
                )}
              </div>
            </div>

            <div className="public-step">
              <span className="public-step-number">3</span>
              <div>
                <h2>Ваши контакты</h2>
                <div className="form-row form-row-equal">
                  <label className="field">
                    <span>Имя</span>
                    <input autoFocus maxLength={80} value={name} onChange={(event) => setName(event.target.value)} placeholder="Как к вам обращаться" />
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
                    placeholder="Пожелания — необязательно"
                    style={{ minHeight: 60 }}
                  />
                </label>
                <label className="public-honeypot" aria-hidden="true">
                  <span>Website</span>
                  <input tabIndex={-1} autoComplete="off" value={website} onChange={(event) => setWebsite(event.target.value)} />
                </label>
              </div>
            </div>

            {formError && <div className="form-error" role="alert">{formError}</div>}

            <button className="btn btn-primary public-submit" type="submit" disabled={busy || !start || !serviceId}>
              {busy ? "Записываем…" : "Записаться"}
            </button>
            <p className="public-fineprint">Нажимая «Записаться», вы соглашаетесь на обработку контактных данных для этой записи.</p>
          </form>
        )}
      </main>

      <footer className="public-footer">
        Работает на <a href="/" target="_blank" rel="noreferrer">AI-ассистент</a>
      </footer>
    </div>
  );
}
