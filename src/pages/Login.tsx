import { useState, type FormEvent } from "react";
import { api, ApiError, type AdminUser } from "../api";
import { Logo } from "../components/Logo";

export function Login({ onLogin }: { onLogin: (user: AdminUser) => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!password || busy) return;
    setBusy(true);
    setError(null);
    try {
      const { user } = await api.login(password);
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
            <h1>AI-ассистент</h1>
            <p>Панель агентов aiassistan.ru</p>
          </div>
        </div>

        <label className="field">
          <span>Пароль администратора</span>
          <input
            type="password"
            autoFocus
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

        <p className="auth-hint">Один администратор. Агенты и чаты доступны только после входа.</p>
      </form>
    </div>
  );
}
