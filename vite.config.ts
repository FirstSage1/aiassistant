import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
    watch: {
      // Данные тестов и серверный код не должны попадать в наблюдение Vite:
      // иначе dev-сервер держит файлы .test-*/clients.json и ловит EBUSY.
      ignored: ["**/.test-*/**", "**/server/**", "**/dist-server/**", "**/.tools/**", "**/scripts/**", "**/*.tmp"],
    },
    proxy: {
      "/api": {
        target: "http://127.0.0.1:3001",
        changeOrigin: false,
      },
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: false,
  },
});
