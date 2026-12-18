import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  AgentPanelProvider,
  useAgentPlace,
  type AppDataChange,
  type BrowserToolFunction,
} from "@ykurilov/agent-chat-react/panel";
import { AgentPanel } from "@ykurilov/agent-chat-skin-oduvanchik/chat";
import { API_BASE, api, ApiError, type Agent, type SessionUser } from "./api";
import { Logo } from "./components/Logo";
import { resizableMasterSkin } from "./components/MasterResizablePanel";
import { Login } from "./pages/Login";
import { AgentsAdmin } from "./pages/AgentsAdmin";
import { AdminClientsPage } from "./pages/AdminClientsPage";
import { CLIENT_TABS, ClientWorkspacePage, type ClientTab } from "./pages/ClientWorkspacePage";
import { PublicBookingPage } from "./pages/PublicBookingPage";
import { ManageBookingPage } from "./pages/ManageBookingPage";
import { UsagePage } from "./pages/UsagePage";
import { AgentChat } from "./pages/AgentChat";

type Route =
  | { name: "home" }
  | { name: "login"; mode: "admin" | "client" }
  | { name: "admin" }
  | { name: "clients" }
  | { name: "client-workspace"; clientId: string; tab: ClientTab }
  | { name: "usage" }
  | { name: "chat"; agentId: string }
  | { name: "client"; tab: ClientTab }
  | { name: "public-booking"; clientId: string }
  | { name: "manage-booking"; clientId: string; bookingId: string; token: string };

const CLIENT_TAB_KEYS: ClientTab[] = ["services", "masters", "schedule", "bookings", "settings"];

function parseTab(value: string | undefined): ClientTab {
  return CLIENT_TAB_KEYS.includes(value as ClientTab) ? (value as ClientTab) : "services";
}

function parseRoute(hash: string): Route {
  const clean = hash.replace(/^#\/?/, "");
  const parts = clean.split("/").filter(Boolean);

  if (parts[0] === "login") return { name: "login", mode: parts[1] === "client" ? "client" : "admin" };

  if (parts[0] === "admin") {
    if (parts[1] === "usage") return { name: "usage" };
    if (parts[1] === "clients") {
      if (parts[2]) {
        return { name: "client-workspace", clientId: decodeURIComponent(parts[2]), tab: parseTab(parts[3]) };
      }
      return { name: "clients" };
    }
    return { name: "admin" };
  }

  if (parts[0] === "client") return { name: "client", tab: parseTab(parts[1]) };
  if (parts[0] === "book" && parts[1]) {
    if (parts[2] === "manage" && parts[3] && parts[4]) {
      return {
        name: "manage-booking",
        clientId: decodeURIComponent(parts[1]),
        bookingId: decodeURIComponent(parts[3]),
        token: decodeURIComponent(parts[4]),
      };
    }
    return { name: "public-booking", clientId: decodeURIComponent(parts[1]) };
  }
  if (parts[0] === "chat" && parts[1]) return { name: "chat", agentId: decodeURIComponent(parts[1]) };
  return { name: "home" };
}

function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseRoute(window.location.hash));
  useEffect(() => {
    const onChange = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return route;
}

const go = (hash: string) => {
  if (window.location.hash !== hash) window.location.hash = hash;
};

function asText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Браузерные инструменты агента-мастера: выполняются на открытой вкладке панели. */
const masterBrowserTools: Record<string, BrowserToolFunction> = {
  open_page: (input) => {
    const value = (input ?? {}) as { page?: unknown; clientId?: unknown; tab?: unknown; agentId?: unknown };
    const page = asText(value.page);
    if (page === "agents") {
      go("#/admin");
      return { ok: true, page };
    }
    if (page === "clients") {
      go("#/admin/clients");
      return { ok: true, page };
    }
    if (page === "usage") {
      go("#/admin/usage");
      return { ok: true, page };
    }
    if (page === "client") {
      const clientId = asText(value.clientId);
      if (!clientId) throw new Error("Не указан clientId");
      const tab = parseTab(asText(value.tab) || undefined);
      go(`#/admin/clients/${encodeURIComponent(clientId)}/${tab}`);
      return { ok: true, page, clientId, tab };
    }
    if (page === "agent_chat") {
      const agentId = asText(value.agentId);
      if (!agentId) throw new Error("Не указан agentId");
      go(`#/chat/${encodeURIComponent(agentId)}`);
      return { ok: true, page, agentId };
    }
    throw new Error("Неизвестный раздел. Используй agents, clients, usage, client или agent_chat.");
  },
};

/** Рассказывает мастеру, какой раздел сейчас открыт у администратора. */
function MasterPlace({ description }: { description: string }) {
  useAgentPlace({ description });
  return null;
}

const isAdminRoute = (route: Route): boolean =>
  route.name === "admin" ||
  route.name === "clients" ||
  route.name === "client-workspace" ||
  route.name === "usage" ||
  route.name === "chat";

function Splash({ message }: { message: string }) {
  return (
    <div className="splash">
      <Logo size={40} />
      <span>{message}</span>
    </div>
  );
}

export default function App() {
  const route = useRoute();
  const [user, setUser] = useState<SessionUser | null | undefined>(undefined);
  const [agents, setAgents] = useState<Agent[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dataVersion, setDataVersion] = useState(0);

  useEffect(() => {
    api
      .me()
      .then((result) => setUser(result.user))
      .catch(() => setUser(null));
  }, []);

  const reloadAgents = useCallback(async () => {
    const result = await api.listAgents();
    setAgents(result.agents);
    setLoadError(null);
  }, []);

  // Агент-мастер сообщает, что изменил данные: страницы перечитывают их.
  const onMasterDataChanged = useCallback(
    (change: AppDataChange) => {
      if (change.tag === "agents") void reloadAgents();
      setDataVersion((value) => value + 1);
    },
    [reloadAgents],
  );

  useEffect(() => {
    if (user?.role !== "admin") return;
    reloadAgents().catch((error) => {
      setLoadError(error instanceof ApiError ? error.message : "Не удалось загрузить агентов");
      setAgents([]);
    });
  }, [user, reloadAgents]);

  // Роли не пересекаются: клиент не попадает в админские разделы, админ — в клиентский вход.
  useEffect(() => {
    if (!user) return;
    if (user.role === "client" && (isAdminRoute(route) || route.name === "home" || route.name === "login")) {
      go("#/client");
      return;
    }
    if (user.role === "admin" && (route.name === "client" || route.name === "login" || route.name === "home")) {
      go("#/admin");
    }
  }, [user, route]);

  const onLogin = useCallback((next: SessionUser) => {
    setUser(next);
    setAgents(null);
    go(next.role === "admin" ? "#/admin" : "#/client");
  }, []);

  const onLogout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // выходим локально, даже если сервер не ответил
    }
    setUser(null);
    setAgents(null);
    go("#/login");
  }, []);

  if (user === undefined) return <Splash message="Проверяем вход…" />;

  // Публичная запись доступна без входа и не зависит от роли.
  if (route.name === "public-booking") return <PublicBookingPage clientId={route.clientId} />;
  if (route.name === "manage-booking") {
    return <ManageBookingPage clientId={route.clientId} bookingId={route.bookingId} token={route.token} />;
  }

  if (!user) {
    const mode = route.name === "login" ? route.mode : route.name === "client" ? "client" : "admin";
    return <Login mode={mode} onLogin={onLogin} />;
  }

  if (user.role === "client") {
    const tab = route.name === "client" ? route.tab : "services";
    return (
      <>
        {loadError && <div className="toast-error" role="alert">{loadError}</div>}
        <ClientWorkspacePage
          mode="client"
          tab={tab}
          onTab={(next) => go(`#/client/${next}`)}
          onLogout={onLogout}
        />
      </>
    );
  }

  if (route.name === "login" || route.name === "client" || route.name === "home") {
    return <Splash message="Открываем панель…" />;
  }

  if (agents === null) return <Splash message="Загружаем агентов…" />;

  let content: ReactNode;
  let place = "Панель администратора";

  if (route.name === "usage") {
    content = <UsagePage onBack={() => go("#/admin")} onLogout={onLogout} dataVersion={dataVersion} />;
    place = "Раздел «Расходы на модели»";
  } else if (route.name === "clients") {
    content = (
      <AdminClientsPage
        onOpenClient={(id) => go(`#/admin/clients/${encodeURIComponent(id)}`)}
        onAgents={() => go("#/admin")}
        onUsage={() => go("#/admin/usage")}
        onLogout={onLogout}
        dataVersion={dataVersion}
      />
    );
    place = "Раздел «Клиенты» — список клиентов";
  } else if (route.name === "client-workspace") {
    const tabLabel = CLIENT_TABS.find((item) => item.key === route.tab)?.label ?? route.tab;
    content = (
      <ClientWorkspacePage
        mode="admin"
        clientId={route.clientId}
        tab={route.tab}
        onTab={(next) => go(`#/admin/clients/${encodeURIComponent(route.clientId)}/${next}`)}
        onBack={() => go("#/admin/clients")}
        onLogout={onLogout}
        dataVersion={dataVersion}
      />
    );
    place = `Панель клиента ${route.clientId}, вкладка «${tabLabel}»`;
  } else if (route.name === "admin") {
    content = (
      <AgentsAdmin
        agents={agents}
        onReload={reloadAgents}
        onOpenChat={(id) => go(`#/chat/${id}`)}
        onClients={() => go("#/admin/clients")}
        onUsage={() => go("#/admin/usage")}
        onLogout={onLogout}
        dataVersion={dataVersion}
      />
    );
    place = "Раздел «Агенты» — список агентов";
  } else {
    const agent = agents.find((item) => item.id === route.agentId);
    if (!agent) {
      content = (
        <div className="empty-state empty-state-page">
          <div className="empty-icon" aria-hidden="true">🤖</div>
          <h2>Агент не найден</h2>
          <p>Возможно, его удалили. Вернитесь к списку агентов.</p>
          <button className="btn btn-primary" type="button" onClick={() => go("#/admin")}>К агентам</button>
        </div>
      );
      place = "Чат агента не найден";
    } else {
      content = (
        <AgentChat
          agent={agent}
          agents={agents}
          onOpenAgent={(id) => go(`#/chat/${id}`)}
          onAdmin={() => go("#/admin")}
          onUsage={() => go("#/admin/usage")}
          onLogout={onLogout}
        />
      );
      place = `Чат с агентом «${agent.name}» (${agent.id})`;
    }
  }

  return (
    <AgentPanelProvider
      api={`${API_BASE}/api/admin/master`}
      userKey="admin"
      browserTools={masterBrowserTools}
      onDataChanged={onMasterDataChanged}
      mode="overlay"
    >
      {loadError && <div className="toast-error" role="alert">{loadError}</div>}
      <MasterPlace description={place} />
      <div className="app-content">{content}</div>
      <AgentPanel launcher={false} skin={resizableMasterSkin} />
    </AgentPanelProvider>
  );
}
