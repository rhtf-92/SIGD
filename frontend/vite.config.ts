/// <reference types="vitest/config" />
import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const backendProxyTarget =
  process.env.SIGD_BACKEND_PROXY_TARGET ??
  process.env.VITE_PROXY_TARGET ??
  "http://localhost:3000";

// El bind mount de Windows hacia Docker no propaga eventos inotify; con polling
// Vite sí detecta los cambios hechos desde el host.
const usePolling =
  process.env.VITE_USE_POLLING === "true" || process.env.CHOKIDAR_USEPOLLING === "true";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  server: {
    host: true,
    allowedHosts: [".trycloudflare.com"],
    watch: usePolling ? { usePolling: true, interval: 300 } : undefined,
    proxy: {
      "/api": {
        target: backendProxyTarget,
        changeOrigin: true,
        xfwd: true,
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
