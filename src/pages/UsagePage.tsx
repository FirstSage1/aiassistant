import { useEffect, useState } from "react";
import { api, ApiError, type UsageResponse } from "../api";
import { Logo } from "../components/Logo";
import { MasterButton } from "../components/MasterButton";

function formatUsd(value: number): string {
  if (value === 0) return "$0";
  return value < 0.01 ? `$${value.toFixed(4)}` : `$${value.toFixed(2)}`;
}

function formatTokens(value: number): string {
  return new Intl.NumberFormat("ru-RU").format(value);
}

export function UsagePage({ onBack, onLogout, dataVersion = 0 }: { onBack: () => void; onLogout: () => void; dataVersion?: number }) {
  const [data, setData] = useState<UsageResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    api
      .usage()
      .then((result) => alive && setData(result))
      .catch((err) => alive && setError(err instanceof ApiError ? err.message : "Не удалось загрузить расходы"));
    return () => {
      alive = false;
    };
  }, [dataVersion]);

  return (
    <div className="admin-page">
      <header className="admin-top">
        <div className="admin-brand">
          <Logo size={30} />
          <div>
            <strong>AI-ассистент</strong>
            <span>Расходы</span>
          </div>
        </div>
        <div className="admin-top-actions">
          <MasterButton />
          <button className="btn btn-ghost" type="button" onClick={onBack}>← К агентам</button>
          <button className="btn btn-ghost" type="button" onClick={onLogout}>Выйти</button>
        </div>
      </header>

      <main className="admin-main">
        <div className="admin-hero">
          <h1>Расходы на модели</h1>
          <p>Стоимость считается по ценам провайдера на момент ответа. Данные появляются после первых ответов агентов.</p>
        </div>

        {error && <div className="form-error" role="alert">{error}</div>}
        {!data && !error && <p className="muted">Загружаем…</p>}

        {data && (
          <>
            <div className="stat-row">
              <div className="stat-card">
                <span>Всего за всё время</span>
                <strong>{formatUsd(data.total.costUsd)}</strong>
              </div>
              <div className="stat-card">
                <span>Токенов</span>
                <strong>{formatTokens(data.total.tokens)}</strong>
              </div>
              <div className="stat-card">
                <span>Агентов</span>
                <strong>{data.agents.length}</strong>
              </div>
            </div>

            <div className="table-wrap">
              <table className="usage-table">
                <thead>
                  <tr>
                    <th>Агент</th>
                    <th>Чатов</th>
                    <th>Токенов</th>
                    <th>Стоимость</th>
                    <th>Модели</th>
                  </tr>
                </thead>
                <tbody>
                  {data.agents.map((row) => (
                    <tr key={row.id}>
                      <td><span className="emoji">{row.emoji}</span>{row.name}</td>
                      <td>{row.chats}</td>
                      <td>{formatTokens(row.tokens)}</td>
                      <td>{formatUsd(row.costUsd)}</td>
                      <td className="models-cell">
                        {row.models.length === 0
                          ? "—"
                          : row.models.map((model) => (
                              <span className="chip" key={`${model.modelId}-${model.providerId}`}>
                                {model.modelId} · {formatUsd(model.costUsd)}
                              </span>
                            ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
