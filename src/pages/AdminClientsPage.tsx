import { useCallback, useEffect, useState } from "react";
import { api, ApiError, type ClientSummary } from "../api";
import { ClientForm } from "../components/ClientForm";
import { Logo } from "../components/Logo";
import { MasterButton } from "../components/MasterButton";
import { formatDateShort, plural } from "./client/utils";

function ClientCard({
  client,
  onOpen,
  onEdit,
}: {
  client: ClientSummary;
  onOpen: () => void;
  onEdit: () => void;
}) {
  return (
    <article className={`client-card${client.active ? "" : " client-card-off"}`}>
      <div className="client-card-top">
        <div className="client-avatar" aria-hidden="true">🏢</div>
        <div className="client-card-title">
          <h3>{client.name}</h3>
          <p>{client.ownerName ? `${client.ownerName} · ${client.login}` : client.login}</p>
        </div>
        {!client.active && <span className="chip chip-muted">выключен</span>}
      </div>

      <div className="chips">
        <span className="chip">{client.servicesCount} {plural(client.servicesCount, "услуга", "услуги", "услуг")}</span>
        {client.mastersCount > 0 && (
          <span className="chip">{client.mastersCount} {plural(client.mastersCount, "мастер", "мастера", "мастеров")}</span>
        )}
        <span className="chip">
          {client.upcoming} {plural(client.upcoming, "запись", "записи", "записей")} впереди
        </span>
        {client.agents.map((agent) => (
          <span className="chip chip-agent" key={agent.id}>{agent.emoji} {agent.name}</span>
        ))}
        {client.contact && <span className="chip chip-muted">{client.contact}</span>}
      </div>

      {client.nextBooking ? (
        <p className="client-next">
          Ближайшая: {formatDateShort(client.nextBooking.date)} в {client.nextBooking.start} — {client.nextBooking.customerName},
          {" "}{client.nextBooking.serviceName}
        </p>
      ) : client.history === 0 ? (
        <p className="client-next muted">Записей пока нет</p>
      ) : null}

      {client.history > 0 && (
        <div className="client-history">
          <div className="client-history-head">
            <span>История записей</span>
            <span>{client.history}</span>
          </div>
          <ul className="client-history-list">
            {client.recentBookings.map((booking) => (
              <li key={booking.id}>
                <span className="client-history-when">
                  {formatDateShort(booking.date)}, {booking.start}–{booking.end}
                </span>
                <span className="client-history-who">
                  <strong>{booking.customerName}</strong> · {booking.serviceName}
                </span>
              </li>
            ))}
          </ul>
          {client.history > client.recentBookings.length && (
            <p className="client-history-more">и ещё {client.history - client.recentBookings.length}</p>
          )}
        </div>
      )}

      <div className="agent-card-actions">
        <button className="btn btn-primary" type="button" onClick={onOpen}>Открыть панель</button>
        <button className="btn btn-ghost" type="button" onClick={onEdit}>Изменить</button>
      </div>
    </article>
  );
}

export function AdminClientsPage({
  onOpenClient,
  onAgents,
  onUsage,
  onLogout,
  dataVersion = 0,
}: {
  onOpenClient: (id: string) => void;
  onAgents: () => void;
  onUsage: () => void;
  onLogout: () => void;
  dataVersion?: number;
}) {
  const [clients, setClients] = useState<ClientSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<ClientSummary | "new" | null>(null);

  const load = useCallback(async () => {
    try {
      const result = await api.listClients();
      setClients(result.clients);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось загрузить клиентов");
      setClients([]);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, dataVersion]);

  return (
    <div className="admin-page">
      <header className="admin-top">
        <div className="admin-brand">
          <Logo size={30} />
          <div>
            <strong>AI-ассистент</strong>
            <span>Клиенты · aiassistan.ru</span>
          </div>
        </div>
        <div className="admin-top-actions">
          <MasterButton />
          <button className="btn btn-ghost" type="button" onClick={onAgents}>Агенты</button>
          <button className="btn btn-ghost" type="button" onClick={onUsage}>Расходы</button>
          <button className="btn btn-ghost" type="button" onClick={onLogout}>Выйти</button>
          <button className="btn btn-primary" type="button" onClick={() => setEditing("new")}>+ Новый клиент</button>
        </div>
      </header>

      <main className="admin-main">
        <div className="admin-hero">
          <h1>Клиенты</h1>
          <p>
            У каждого клиента отдельный вход: он ведёт свои услуги, расписание и видит записи. Вы можете открыть
            его панель и поправить всё то же самое.
          </p>
        </div>

        {error && <div className="form-error" role="alert">{error}</div>}

        {clients === null ? (
          <div className="empty-state">
            <div className="empty-icon" aria-hidden="true">⏳</div>
            <h2>Загружаем клиентов…</h2>
          </div>
        ) : clients.length === 0 ? (
          <div className="empty-state">
            <div className="empty-icon" aria-hidden="true">🏢</div>
            <h2>Пока ни одного клиента</h2>
            <p>
              Создайте первый аккаунт: логин и пароль, которые вы передадите бизнесу. Дальше клиент сам добавит
              услуги и настроит расписание.
            </p>
            <button className="btn btn-primary" type="button" onClick={() => setEditing("new")}>Создать клиента</button>
          </div>
        ) : (
          <div className="client-grid">
            {clients.map((client) => (
              <ClientCard
                client={client}
                key={client.id}
                onOpen={() => onOpenClient(client.id)}
                onEdit={() => setEditing(client)}
              />
            ))}
            <button className="client-card client-card-new" type="button" onClick={() => setEditing("new")}>
              <span className="plus">+</span>
              <span>Новый клиент</span>
              <small>Логин, пароль и отдельный вход</small>
            </button>
          </div>
        )}
      </main>

      {editing !== null && (
        <ClientForm
          client={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={load}
          onDeleted={load}
        />
      )}
    </div>
  );
}
