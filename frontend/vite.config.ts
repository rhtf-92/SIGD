/// <reference types="vitest/config" />
import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const envDir = fileURLToPath(new URL(".", import.meta.url));
  const env = loadEnv(mode, envDir, "VITE_");
  const defaultProxyTarget = mode === "lab" ? "http://127.0.0.1:3001" : "http://127.0.0.1:3000";
  const apiProxyTarget =
    process.env.VITE_API_PROXY_TARGET ||
    env.VITE_API_PROXY_TARGET ||
    (mode === "production" ? undefined : defaultProxyTarget);

  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        "@": fileURLToPath(new URL("./src", import.meta.url)),
      },
    },
    server: {
      ...(apiProxyTarget
        ? {
            proxy: {
              "/api": {
                target: apiProxyTarget,
                changeOrigin: true,
                secure: false,
              },
            },
          }
        : {}),
    },
    build: {
      chunkSizeWarningLimit: 600,
      rollupOptions: {
        output: {
          manualChunks: {
            "vendor-react": ["react", "react-dom", "react-router-dom"],
            "vendor-query": ["@tanstack/react-query"],
            "vendor-icons": ["lucide-react"],
          },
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
  };
});
