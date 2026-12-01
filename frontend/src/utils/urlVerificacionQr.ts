/**
 * Utilidad institucional para garantizar que las URLs codificadas en códigos QR
 * sean accesibles desde dispositivos móviles (celulares) conectados a la misma red Wi-Fi/LAN,
 * evitando dominios ficticios (sigd.iestp-suiza.edu.pe) o direcciones loopback (localhost / 127.0.0.1).
 */

const DEFAULT_LAN_HOST = "192.168.1.50";
const DEFAULT_FRONTEND_PORT = "5173";

export function obtenerUrlBaseQr(): string {
  const envOrigin = (import.meta.env?.VITE_QR_PUBLIC_ORIGIN as string | undefined)?.trim();
  if (envOrigin) {
    return envOrigin.replace(/\/+$/, "");
  }

  if (typeof window !== "undefined" && window.location) {
    const { protocol, hostname, port } = window.location;
    if (hostname && hostname !== "localhost" && hostname !== "127.0.0.1") {
      return `${protocol}//${hostname}${port ? `:${port}` : ""}`;
    }
    const puertoEfectivo = port || DEFAULT_FRONTEND_PORT;
    return `${protocol || "http:"}//${DEFAULT_LAN_HOST}:${puertoEfectivo}`;
  }

  return `http://${DEFAULT_LAN_HOST}:${DEFAULT_FRONTEND_PORT}`;
}

export function normalizarUrlParaQrMovil(valor: string): string {
  if (!valor || typeof valor !== "string") return valor;
  const limpio = valor.trim();

  // Reemplazar dominios institucionales de demostración no registrados en DNS público
  if (/^https?:\/\/sigd\.iestp-?suiza\.edu\.pe/i.test(limpio)) {
    const base = obtenerUrlBaseQr();
    return limpio.replace(/^https?:\/\/sigd\.iestp-?suiza\.edu\.pe(?::\d+)?/i, base);
  }

  // Reemplazar localhost / 127.0.0.1 por la IP LAN para que el celular pueda abrir el enlace
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(limpio)) {
    const base = obtenerUrlBaseQr();
    return limpio.replace(/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i, base);
  }

  return limpio;
}
