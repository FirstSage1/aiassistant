import { API_BASE } from "./api.js";

// SDK зовёт глобальный fetch для запросов чата. Когда фронтенд и API живут на разных
// поддоменах, куки сессии уходят только с credentials: "include".
const nativeFetch = window.fetch.bind(window);

window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
  const isApi = API_BASE
    ? url === API_BASE || url.startsWith(`${API_BASE}/`)
    : url.startsWith("/api/") || url.startsWith("/api");

  if (isApi) {
    return nativeFetch(input, { credentials: "include", ...(init ?? {}) });
  }
  return nativeFetch(input, init);
}) as typeof window.fetch;

export {};
