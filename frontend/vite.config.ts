/// <reference types="vitest/config" />
import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  server: {
    // En Docker Desktop el frontend corre sobre un bind mount de Windows:
    // los eventos inotify no llegan al contenedor, así que Vite seguía
    // sirviendo la versión cacheada de los archivos y los cambios del host
    // no se veían en el navegador. Con polling el watcher sí reacciona.
    watch: {
      usePolling: process.env.VITE_WATCH_POLLING === "true",
      interval: 400,
    },
    proxy: {
      "/api": {
        // Dentro de Docker `localhost` es el propio contenedor de Vite, no el
        // backend: el compose define VITE_PROXY_TARGET=http://backend:3000.
        target: process.env.VITE_PROXY_TARGET ?? "http://localhost:3000",
        changeOrigin: true,
        secure: false,
      },
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: "./tests/setup.ts",
    coverage: {
      provider: "v8",
      reporter: ["text", "html", "lcov"],
      reportsDirectory: "coverage",
      thresholds: {
        lines: 80,
        functions: 80,
        branches: 80,
        statements: 80,
      },
      include: [
        "src/schemas/registroCiudadano.schema.ts",
        "src/schemas/consentimiento.schema.ts",
        "src/data/ucayali.ts",
        "src/hooks/useUbigeoCascade.ts",
        "src/hooks/useCasilla.ts",
        "src/components/registro/**",
        "src/components/casilla/**",
        "src/components/common/UbigeoSelector.tsx",
        "src/pages/registro/**",
        "src/pages/casilla/**",
      ],
    },
  },
});
