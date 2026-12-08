import path from "node:path";

try {
  process.loadEnvFile(path.resolve(".env"));
} catch {
  // .env не обязателен: переменные можно задать окружением
}

export const frontendOrigins = (process.env.FRONTEND_ORIGIN ?? "http://localhost:5173")
  .split(",")
  .map((origin) => origin.trim().replace(/\/+$/, ""))
  .filter(Boolean);

export const env = {
  port: Number(process.env.PORT ?? 3001),
  dataDir: path.resolve(process.env.DATA_DIR ?? "data"),
  adminPassword: process.env.ADMIN_PASSWORD ?? "",
  sessionSecret: process.env.SESSION_SECRET ?? "",
  frontendOrigin: frontendOrigins[0] ?? "",
  frontendOrigins,
  deepseekKey: process.env.DEEPSEEK_API_KEY ?? "",
  deepseekBaseUrl: process.env.DEEPSEEK_BASE_URL ?? "",
  nodeEnv: process.env.NODE_ENV ?? "development",
};

export const isProd = env.nodeEnv === "production";

export function assertConfig(): void {
  const problems: string[] = [];
  if (!env.adminPassword) problems.push("ADMIN_PASSWORD не задан");
  if (!env.sessionSecret || env.sessionSecret.length < 16) problems.push("SESSION_SECRET не задан или короче 16 символов");
  if (problems.length > 0) {
    throw new Error(`Конфигурация сервера неполная:\n - ${problems.join("\n - ")}`);
  }
  if (!env.deepseekKey) {
    console.warn("[config] DEEPSEEK_API_KEY не задан: чат не сможет отвечать, поиск в интернете выключен");
  }
}
