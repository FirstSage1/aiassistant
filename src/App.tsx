import { useCallback, useEffect, useState } from "react";
import { api, ApiError, type AdminUser, type Agent } from "./api";
import { Logo } from "./components/Logo";
import { Login } from "./pages/Login";
import { AgentsAdmin } from "./pages/AgentsAdmin";
import { UsagePage } from "./pages/UsagePage";
import { AgentChat } from "./pages/AgentChat";

type Route =
  | { name: "home" }
  | { name: "admin" }
  | { name: "usage" }
  | { name: "chat"; agentId: string };

function parseRoute(hash: string): Route {
  const clean = hash.replace(/^#\/?/, "");
  const [first, second] = clean.split("/");
  if (first === "admin") return second === "usage" ? { name: "usage" } : { name: "admin" };
  if (first === "chat" && second) return { name: "chat", agentId: decodeURIComponent(second) };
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
  const [user, setUser] = useState<AdminUser | null | undefined>(undefined);
  const [agents, setAgents] = useState<Agent[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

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

  useEffect(() => {
    if (!user) return;
    reloadAgents().catch((error) => {
      setLoadError(error instanceof ApiError ? error.message : "Не удалось загрузить агентов");
      setAgents([]);
    });
  }, [user, reloadAgents]);

  useEffect(() => {
    if (!user || agents === null || route.name !== "home") return;
    if (agents.length > 0) go(`#/chat/${agents[0].id}`);
    else go("#/admin");
  }, [user, agents, route.name]);

  const onLogout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // выходим локально, даже если сервер не ответил
    }
    setUser(null);
    setAgents(null);
    go("#/admin");
  }, []);

  if (user === undefined) return <Splash message="Проверяем вход…" />;
  if (!user) return <Login onLogin={(next) => setUser(next)} />;
  if (agents === null) return <Splash message="Загружаем агентов…" />;

  if (route.name === "home") return <Splash message="Открываем чат…" />;

  if (route.name === "usage") {
    return <UsagePage onBack={() => go("#/admin")} onLogout={onLogout} />;
  }

  if (route.name === "admin") {
    return (
      <>
        {loadError && <div className="toast-error" role="alert">{loadError}</div>}
        <AgentsAdmin
          agents={agents}
          onReload={reloadAgents}
          onOpenChat={(id) => go(`#/chat/${id}`)}
          onUsage={() => go("#/admin/usage")}
          onLogout={onLogout}
        />
      </>
    );
  }

  const agent = agents.find((item) => item.id === route.agentId);
  if (!agent) {
    return (
      <div className="empty-state empty-state-page">
        <div className="empty-icon" aria-hidden="true">🤖</div>
        <h2>Агент не найден</h2>
        <p>Возможно, его удалили. Вернитесь к списку агентов.</p>
        <button className="btn btn-primary" type="button" onClick={() => go("#/admin")}>К агентам</button>
      </div>
    );
  }

  return (
    <>
      {loadError && <div className="toast-error" role="alert">{loadError}</div>}
      <AgentChat
        agent={agent}
        agents={agents}
        onOpenAgent={(id) => go(`#/chat/${id}`)}
        onAdmin={() => go("#/admin")}
        onUsage={() => go("#/admin/usage")}
        onLogout={onLogout}
      />
    </>
  );
}
