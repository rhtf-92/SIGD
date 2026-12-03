import { env } from "../config/env";

const HOSTS_LOCALES = new Set([
  "localhost",
  "127.0.0.1",
  "0.0.0.0",
  "::1",
  "0:0:0:0:0:0:0:1",
  "host.docker.internal",
]);

export function esHostLocalOPrivado(host: string): boolean {
  const hostname = host.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!hostname) return false;
  if (HOSTS_LOCALES.has(hostname) || hostname.endsWith(".localhost")) return true;
  if (hostname.endsWith(".local")) return true;

  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 169 && b === 254) return true;
    return false;
  }

  if (hostname.startsWith("fe80:") || hostname.startsWith("fc") || hostname.startsWith("fd")) {
    return true;
  }

  return false;
}

export function normalizarBaseUrl(valor: string): string {
  return valor.trim().replace(/\/+$/, "");
}

export function resolverBaseUrlPublica(): string {
  const configurada = normalizarBaseUrl(env.publicBaseUrl);
  const origen =
    typeof window !== "undefined" && window.location
      ? normalizarBaseUrl(window.location.origin)
      : "";

  if (!origen) return configurada || "http://localhost:5173";
  if (esHostLocalOPrivado(window.location.hostname)) return origen;
  return configurada || origen;
}

export function construirUrlConsulta(base: string, cut: string): string {
  return `${normalizarBaseUrl(base)}/consulta/${encodeURIComponent(cut)}`;
}

export function resolverUrlConsulta(cut: string): string {
  return construirUrlConsulta(resolverBaseUrlPublica(), cut);
}

export function resolverBaseUrlApi(): string {
  const configurada = normalizarBaseUrl(env.apiBaseUrl);
  if (!configurada) return resolverBaseUrlPublica();

  try {
    const hostname = new URL(configurada).hostname;
    if (esHostLocalOPrivado(hostname)) return resolverBaseUrlPublica();
  } catch {
    return resolverBaseUrlPublica();
  }

  return configurada;
}

export function construirUrlCargoPdf(cut: string): string {
  const baseApi = resolverBaseUrlApi();
  const basePublica = resolverBaseUrlPublica();
  const ruta = `${env.apiPrefix}/tramites/cargo/${encodeURIComponent(cut)}/pdf`;
  return `${baseApi}${ruta}?baseUrl=${encodeURIComponent(basePublica)}`;
}
