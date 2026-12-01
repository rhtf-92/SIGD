/// <reference types="vitest/config" />
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const requireCjs = createRequire(import.meta.url);

/**
 * Garantiza compatibilidad visual 100% en navegadores de Windows 7 / 8.1 (Chrome <= 109),
 * Android WebView y Safari antiguos convirtiendo colores oklch(), color-mix() y gradientes
 * "in oklab" de Tailwind CSS v4 a equivalentes universales HEX / RGBA + CSS3 estándar.
 */
function compatibilidadCssUniversalPlugin(): Plugin {
  const transformarCssLegacy = (cssTexto: string, nombreArchivo: string, minificar: boolean): string => {
    const sinGradienteOklab = cssTexto.replace(
      /(--tw-gradient-position\s*:\s*[^;}]+?)\s+in\s+(?:oklab|oklch|srgb|hsl)\b/g,
      "$1",
    );
    try {
      const { transform } = requireCjs("lightningcss") as {
        transform: (opts: {
          filename: string;
          code: Buffer;
          minify: boolean;
          targets: Record<string, number>;
          errorRecovery?: boolean;
        }) => { code: Uint8Array };
      };
      const resultado = transform({
        filename: nombreArchivo,
        code: Buffer.from(sinGradienteOklab, "utf8"),
        minify: minificar,
        errorRecovery: true,
        targets: {
          chrome: 85 << 16,
          edge: 85 << 16,
          firefox: 78 << 16,
          safari: 13 << 16,
          ios_saf: 13 << 16,
        },
      });
      return Buffer.from(resultado.code).toString("utf8");
    } catch {
      return sinGradienteOklab;
    }
  };

  return {
    name: "sigd-css-universal-compat",
    enforce: "post",
    transform(code, id) {
      if (!/\.css($|\?)/.test(id)) return null;

      // En modo desarrollo local (npm run dev), vite:css-post ya envolvió el CSS en un módulo JS HMR:
      //   const __vite__css = "..."
      const matchViteCssJs = code.match(/const __vite__css\s*=\s*("(?:\\.|[^"\\])*")/);
      if (matchViteCssJs) {
        try {
          const cssOriginal = JSON.parse(matchViteCssJs[1]) as string;
          const cssCompatible = transformarCssLegacy(cssOriginal, "styles.css", false);
          return {
            code: code.replace(matchViteCssJs[0], `const __vite__css = ${JSON.stringify(cssCompatible)}`),
            map: null,
          };
        } catch {
          return null;
        }
      }

      // Si ya es un módulo JS (por ejemplo ?inline export default "..."), no procesarlo como CSS puro
      if (/^\s*(?:import|export|const|let|var)\s/.test(code)) {
        return null;
      }

      return {
        code: transformarCssLegacy(code, "styles.css", false),
        map: null,
      };
    },
    generateBundle(_options, bundle) {
      for (const [fileName, item] of Object.entries(bundle)) {
        if (item.type === "asset" && fileName.endsWith(".css")) {
          const fuente =
            typeof item.source === "string"
              ? item.source
              : Buffer.from(item.source).toString("utf8");
          item.source = transformarCssLegacy(fuente, fileName, true);
        }
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), compatibilidadCssUniversalPlugin()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  server: {
    host: true,
    watch: {
      usePolling: true,
      interval: 500,
    },
    proxy: {
      "/api": {
        target: process.env.VITE_API_PROXY_TARGET || "http://127.0.0.1:3000",
        changeOrigin: true,
        secure: false,
      },
      "/demo-pay": {
        target: process.env.VITE_API_PROXY_TARGET || "http://127.0.0.1:3000",
        changeOrigin: true,
        secure: false,
      },
    },
  },
  build: {
    target: ["es2020", "chrome87", "edge88", "firefox78", "safari14"],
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
});
