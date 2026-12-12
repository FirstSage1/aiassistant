import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError, type SessionUser } from "../api";
import { Logo } from "../components/Logo";

export function Login({ mode, onLogin }: { mode: "admin" | "client"; onLogin: (user: SessionUser) => void }) {
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setError(null);
    setPassword("");
  }, [mode]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!password || busy) return;
    if (mode === "client" && !login.trim()) {
      setError("Введите логин, который выдал администратор");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { user } = await api.login(password, mode === "client" ? login.trim() : undefined);
      onLogin(user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось войти. Проверьте связь с сервером.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-page">
      <form className="auth-card" onSubmit={submit}>
        <div className="auth-brand">
          <Logo size={44} />
          <div>
            <h1>{mode === "admin" ? "AI-ассистент" : "Кабинет клиента"}</h1>
            <p>{mode === "admin" ? "Управление сервисом aiassistan.ru" : "Услуги, расписание и записи"}</p>
          </div>
        </div>

        <div className="auth-tabs" role="tablist" aria-label="Кто входит">
          <a className={`auth-tab${mode === "admin" ? " auth-tab-active" : ""}`} href="#/login" role="tab" aria-selected={mode === "admin"}>
            Администратор
          </a>
          <a className={`auth-tab${mode === "client" ? " auth-tab-active" : ""}`} href="#/login/client" role="tab" aria-selected={mode === "client"}>
            Клиент
          </a>
        </div>

        {mode === "client" && (
          <label className="field">
            <span>Логин</span>
            <input
              autoFocus
              autoComplete="username"
              value={login}
              onChange={(event) => setLogin(event.target.value)}
              placeholder="например, romashka"
              spellCheck={false}
            />
          </label>
        )}

        <label className="field">
          <span>Пароль</span>
          <input
            type="password"
            autoFocus={mode === "admin"}
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder="Введите пароль"
          />
        </label>

        {error && <div className="form-error" role="alert">{error}</div>}

        <button className="btn btn-primary btn-block" type="submit" disabled={busy || !password}>
          {busy ? "Входим…" : "Войти"}
        </button>

        <p className="auth-hint">
          {mode === "admin"
            ? "Администратор управляет агентами, клиентами, их услугами и расписанием."
            : "Логин и пароль выдаёт администратор сервиса. Здесь вы ведёте услуги, расписание и записи."}
        </p>
      </form>
    </div>
  );
}
