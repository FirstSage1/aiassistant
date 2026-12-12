import { useEffect, useMemo, useState } from "react";
import {
  ApiError,
  TIMEZONES,
  WEEKDAYS,
  type ClientProfile,
  type ClientSettings,
  type DaySchedule,
  type WorkspaceApi,
  type WeeklySchedule,
} from "../../api";

function cloneSchedule(schedule: WeeklySchedule): WeeklySchedule {
  return Object.fromEntries(
    WEEKDAYS.map(({ key }) => [
      key,
      { enabled: schedule[key].enabled, windows: schedule[key].windows.map((window) => ({ ...window })) },
    ]),
  ) as WeeklySchedule;
}

export function ScheduleTab({
  ws,
  client,
  onChanged,
}: {
  ws: WorkspaceApi;
  client: ClientProfile;
  onChanged: () => Promise<void>;
}) {
  const [schedule, setSchedule] = useState<WeeklySchedule>(() => cloneSchedule(client.schedule));
  const [settings, setSettings] = useState<ClientSettings>(() => ({ ...client.settings }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    setSchedule(cloneSchedule(client.schedule));
    setSettings({ ...client.settings });
    setDirty(false);
    setSaved(false);
    setError(null);
  }, [client.updatedAt, client.schedule, client.settings]);

  function changeSchedule(next: WeeklySchedule) {
    setSchedule(next);
    setDirty(true);
    setSaved(false);
  }

  function updateDay(key: string, patch: Partial<DaySchedule>) {
    const day = schedule[key as keyof WeeklySchedule];
    changeSchedule({ ...schedule, [key]: { ...day, ...patch } });
  }

  function setDayEnabled(key: string, enabled: boolean) {
    const day = schedule[key as keyof WeeklySchedule];
    const windows = enabled && day.windows.length === 0 ? [{ start: "09:00", end: "18:00" }] : day.windows;
    updateDay(key, { enabled, windows });
  }

  function updateWindow(key: string, index: number, field: "start" | "end", value: string) {
    const day = schedule[key as keyof WeeklySchedule];
    const windows = day.windows.map((window, position) => (position === index ? { ...window, [field]: value } : window));
    updateDay(key, { windows });
  }

  function addWindow(key: string) {
    const day = schedule[key as keyof WeeklySchedule];
    const last = day.windows[day.windows.length - 1];
    const start = last?.end ?? "10:00";
    const hour = Math.min(23, Number(start.slice(0, 2)) + 1);
    const end = `${String(hour).padStart(2, "0")}:00`;
    updateDay(key, { windows: [...day.windows, { start, end: end > start ? end : "23:00" }] });
  }

  function removeWindow(key: string, index: number) {
    const day = schedule[key as keyof WeeklySchedule];
    updateDay(key, { windows: day.windows.filter((_, position) => position !== index) });
  }

  function changeSettings(patch: Partial<ClientSettings>) {
    setSettings((current) => ({ ...current, ...patch }));
    setDirty(true);
    setSaved(false);
  }

  async function save() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await ws.saveSchedule({ schedule, settings });
      await onChanged();
      setDirty(false);
      setSaved(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось сохранить расписание");
    } finally {
      setBusy(false);
    }
  }

  const totals = useMemo(
    () =>
      WEEKDAYS.reduce(
        (sum, { key }) => sum + (schedule[key].enabled ? schedule[key].windows.length : 0),
        0,
      ),
    [schedule],
  );

  const stepLabel = settings.slotStepMinutes === 15 ? "15 минут" : settings.slotStepMinutes === 30 ? "30 минут" : "1 час";
  const leadLabel = settings.leadTimeMinutes === 0 ? "без ограничения" : `${settings.leadTimeMinutes} мин`;

  return (
    <section className="tab-section">
      <div className="tab-head">
        <div>
          <h2>Расписание</h2>
          <p>
            В какие окна ИИ-секретарь может записывать клиентов. Внутри окон он сам предложит свободное время
            с шагом сетки и не даст записать двоих на одно время.
          </p>
        </div>
        <button className="btn btn-primary" type="button" onClick={save} disabled={busy || !dirty}>
          {busy ? "Сохраняем…" : dirty ? "Сохранить" : saved ? "Сохранено" : "Сохранить"}
        </button>
      </div>

      <div className="settings-grid">
        <label className="field">
          <span>Шаг сетки</span>
          <select
            value={settings.slotStepMinutes}
            onChange={(event) => changeSettings({ slotStepMinutes: Number(event.target.value) })}
          >
            <option value={15}>15 минут</option>
            <option value={30}>30 минут</option>
            <option value={60}>1 час</option>
          </select>
          <small>Как часто начинаются слоты внутри окна</small>
        </label>

        <label className="field">
          <span>Запись не позже чем за, мин</span>
          <input
            type="number"
            min={0}
            max={10080}
            step={15}
            value={settings.leadTimeMinutes}
            onChange={(event) => changeSettings({ leadTimeMinutes: Number(event.target.value) })}
          />
          <small>0 — можно записаться даже за 5 минут</small>
        </label>

        <label className="field">
          <span>Открыто вперёд, дней</span>
          <input
            type="number"
            min={1}
            max={365}
            value={settings.horizonDays}
            onChange={(event) => changeSettings({ horizonDays: Number(event.target.value) })}
          />
          <small>На сколько дней вперёд видит свободные окна</small>
        </label>

        <label className="field">
          <span>Часовой пояс</span>
          <select value={settings.timezone} onChange={(event) => changeSettings({ timezone: event.target.value })}>
            {TIMEZONES.map((zone) => (
              <option value={zone} key={zone}>{zone}</option>
            ))}
          </select>
          <small>По нему считаются «сегодня» и начало записи</small>
        </label>

        <label className="field">
          <span>Валюта</span>
          <input
            maxLength={4}
            value={settings.currency}
            onChange={(event) => changeSettings({ currency: event.target.value })}
            placeholder="₽"
          />
          <small>Знак в ценах услуг</small>
        </label>
      </div>

      <div className="week-editor">
        {WEEKDAYS.map(({ key, label }) => {
          const day = schedule[key];
          return (
            <div className={`day-row${day.enabled ? "" : " day-row-off"}`} key={key}>
              <label className="day-toggle">
                <input
                  type="checkbox"
                  checked={day.enabled}
                  onChange={(event) => setDayEnabled(key, event.target.checked)}
                />
                <span>{label}</span>
              </label>

              {day.enabled ? (
                <div className="day-windows">
                  {day.windows.map((window, index) => (
                    <span className="window-row" key={`${key}-${index}`}>
                      <input
                        type="time"
                        value={window.start}
                        onChange={(event) => updateWindow(key, index, "start", event.target.value)}
                        aria-label={`${label}: начало окна`}
                      />
                      <span className="window-dash">—</span>
                      <input
                        type="time"
                        value={window.end}
                        onChange={(event) => updateWindow(key, index, "end", event.target.value)}
                        aria-label={`${label}: конец окна`}
                      />
                      {day.windows.length > 1 && (
                        <button
                          className="icon-btn"
                          type="button"
                          onClick={() => removeWindow(key, index)}
                          aria-label="Убрать окно"
                          title="Убрать окно"
                        >
                          ✕
                        </button>
                      )}
                    </span>
                  ))}
                  <button className="btn btn-ghost btn-small" type="button" onClick={() => addWindow(key)}>
                    + Окно
                  </button>
                </div>
              ) : (
                <span className="day-off">выходной</span>
              )}
            </div>
          );
        })}
      </div>

      <div className="schedule-summary">
        <span>Окон в неделю: {totals}</span>
        <span>Слоты каждые {stepLabel}</span>
        <span>Запись не позже чем за {leadLabel}</span>
        <span>Открыто на {settings.horizonDays} дн.</span>
      </div>

      {error && <div className="form-error" role="alert">{error}</div>}

      {dirty && <p className="tab-note">Есть несохранённые изменения.</p>}
    </section>
  );
}
