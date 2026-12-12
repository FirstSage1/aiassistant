import { useCallback, useEffect, useMemo, useState } from "react";
import { ApiError, api, type ClientWorkspace } from "../api";
import { Logo } from "../components/Logo";
import { BookingsTab } from "./client/BookingsTab";
import { ScheduleTab } from "./client/ScheduleTab";
import { ServicesTab } from "./client/ServicesTab";
import { SettingsTab } from "./client/SettingsTab";

export type ClientTab = "services" | "schedule" | "bookings" | "settings";

export const CLIENT_TABS: { key: ClientTab; label: string }[] = [
  { key: "services", label: "Услуги" },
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
}: {
  mode: "admin" | "client";
  clientId?: string;
  tab: ClientTab;
  onTab: (tab: ClientTab) => void;
  onBack?: () => void;
  onLogout: () => void;
}) {
  const [data, setData] = useState<ClientWorkspace | null>(null);
  const [error, setError] = useState<string | null>(null);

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

  useEffect(() => {
    void load();
  }, [load]);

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
          </button>
        ))}
      </nav>

      <main className="admin-main workspace-main">
        {!data.client.active && (
          <div className="form-error workspace-banner">Доступ клиента выключен: войти в панель он не сможет.</div>
        )}

        {tab === "services" && <ServicesTab ws={ws} client={data.client} onChanged={load} />}
        {tab === "schedule" && <ScheduleTab ws={ws} client={data.client} onChanged={load} />}
        {tab === "bookings" && <BookingsTab ws={ws} client={data.client} onChanged={load} />}
        {tab === "settings" && (
          <SettingsTab ws={ws} client={data.client} agents={data.agents} mode={mode} onChanged={load} />
        )}
      </main>
    </div>
  );
}
