import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, api, type ClientWorkspace, type Notifications } from "../api";
import { Logo } from "../components/Logo";
import { MasterButton } from "../components/MasterButton";
import { BookingsTab } from "./client/BookingsTab";
import { MastersTab } from "./client/MastersTab";
import { ScheduleTab } from "./client/ScheduleTab";
import { ServicesTab } from "./client/ServicesTab";
import { SettingsTab } from "./client/SettingsTab";

export type ClientTab = "services" | "masters" | "schedule" | "bookings" | "settings";

export const CLIENT_TABS: { key: ClientTab; label: string }[] = [
  { key: "services", label: "Услуги" },
  { key: "masters", label: "Мастера" },
  { key: "schedule", label: "Расписание" },
  { key: "bookings", label: "Записи" },
  { key: "settings", label: "Настройки" },
];

function Splash({ message }: { message: string }) {
  return (
    <div className="splash">
      <Logo size={40} />
      <span>{message}</span>
    </div>
  );
}

export function ClientWorkspacePage({
  mode,
  clientId,
  tab,
  onTab,
  onBack,
  onLogout,
  dataVersion = 0,
}: {
  mode: "admin" | "client";
  clientId?: string;
  tab: ClientTab;
  onTab: (tab: ClientTab) => void;
  onBack?: () => void;
  onLogout: () => void;
  dataVersion?: number;
}) {
  const [data, setData] = useState<ClientWorkspace | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<Notifications | null>(null);
  const notificationsSeq = useRef(0);

  const ws = useMemo(
    () => (mode === "admin" && clientId ? api.adminWorkspace(clientId) : api.clientWorkspace()),
    [mode, clientId],
  );

  const load = useCallback(async () => {
    try {
      setData(await ws.load());
      setError(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onLogout();
        return;
      }
      setError(err instanceof ApiError ? err.message : "Не удалось загрузить панель");
    }
  }, [ws, onLogout]);

  const refreshNotifications = useCallback(async () => {
    const seq = ++notificationsSeq.current;
    try {
      const next = await ws.notifications();
      if (seq === notificationsSeq.current) setNotifications(next);
    } catch {
      // уведомления не критичны для работы панели
    }
  }, [ws]);

  useEffect(() => {
    void load();
  }, [load, dataVersion]);

  // На вкладке «Записи» счётчик гасит сама вкладка, поэтому опрос там не нужен.
  useEffect(() => {
    if (!data || tab === "bookings") return;
    void refreshNotifications();
    const timer = window.setInterval(() => void refreshNotifications(), 60_000);
    return () => window.clearInterval(timer);
  }, [data, tab, refreshNotifications]);

  const markSeen = useCallback(async () => {
    notificationsSeq.current += 1;
    try {
      await ws.markNotificationsSeen();
      setNotifications((current) => (current ? { ...current, unseen: 0, items: [] } : current));
      await refreshNotifications();
    } catch {
      // не мешаем работе, если отметка не сохранилась
    }
  }, [ws, refreshNotifications]);

  if (!data) {
    if (error) {
      return (
        <div className="empty-state empty-state-page">
          <div className="empty-icon" aria-hidden="true">🔒</div>
          <h2>Панель недоступна</h2>
          <p>{error}</p>
          <div className="empty-actions">
            <button className="btn btn-ghost" type="button" onClick={() => void load()}>Повторить</button>
            <button className="btn btn-primary" type="button" onClick={onLogout}>Выйти</button>
          </div>
        </div>
      );
    }
    return <Splash message="Открываем панель…" />;
  }

  return (
    <div className="admin-page">
      <header className="admin-top client-top">
        <div className="admin-brand">
          <Logo size={30} />
          <div>
            <strong>{data.client.name}</strong>
            <span>
              {mode === "admin" ? "Панель клиента · вы вошли как администратор" : "Кабинет клиента"} · {data.client.login}
            </span>
          </div>
        </div>
        <div className="admin-top-actions">
          {mode === "admin" && <MasterButton />}
          {notifications && notifications.unseen > 0 && (
            <button
              className="btn btn-ghost notification-pill"
              type="button"
              onClick={() => onTab("bookings")}
              title="Новые записи"
            >
              🔔 Новых: {notifications.unseen}
            </button>
          )}
          {mode === "admin" && onBack && (
            <button className="btn btn-ghost" type="button" onClick={onBack}>← К клиентам</button>
          )}
          <button className="btn btn-ghost" type="button" onClick={onLogout}>Выйти</button>
        </div>
      </header>

      <nav className="portal-tabs" aria-label="Разделы панели">
        {CLIENT_TABS.map((item) => (
          <button
            className={`portal-tab${tab === item.key ? " portal-tab-active" : ""}`}
            type="button"
            key={item.key}
            onClick={() => onTab(item.key)}
            aria-current={tab === item.key ? "page" : undefined}
          >
            {item.label}
            {item.key === "bookings" && notifications && notifications.unseen > 0 && (
              <span className="portal-badge">{notifications.unseen}</span>
            )}
          </button>
        ))}
      </nav>

      <main className="admin-main workspace-main">
        {!data.client.active && (
          <div className="form-error workspace-banner">Доступ клиента выключен: войти в панель он не сможет.</div>
        )}

        {notifications && notifications.unseen > 0 && tab !== "bookings" && (
          <div className="notify-banner" role="status">
            <div>
              <strong>Новые записи: {notifications.unseen}</strong>
              <span>{notifications.items.slice(0, 2).map((item) => `${item.customerName} — ${item.date} в ${item.start}`).join(" · ")}</span>
            </div>
            <button className="btn btn-ghost btn-small" type="button" onClick={() => onTab("bookings")}>Открыть записи</button>
          </div>
        )}

        {tab === "services" && <ServicesTab ws={ws} client={data.client} onChanged={load} />}
        {tab === "masters" && <MastersTab ws={ws} client={data.client} onChanged={load} />}
        {tab === "schedule" && <ScheduleTab ws={ws} client={data.client} onChanged={load} />}
        {tab === "bookings" && <BookingsTab ws={ws} client={data.client} onChanged={load} onSeen={markSeen} />}
        {tab === "settings" && (
          <SettingsTab ws={ws} client={data.client} agents={data.agents} mode={mode} onChanged={load} />
        )}
      </main>
    </div>
  );
}
