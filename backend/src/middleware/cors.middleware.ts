import type { Request, Response, NextFunction } from 'express';

const ORIGENES_DEFAULT = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
];

const METODOS_PERMITIDOS = 'GET, POST, PUT, PATCH, DELETE, OPTIONS, HEAD';
const CABECERAS_PERMITIDAS =
  'Authorization, Content-Type, X-Correlation-ID, x-correlation-id, X-Usuario-ID, x-usuario-id, X-Nombre-Archivo, Accept';
const CABECERAS_EXPUESTAS = 'X-Correlation-ID, x-correlation-id, Date';

function normalizarPatronOrigen(raw: string): string[] {
  const limpio = raw.trim().replace(/\/+$/, '');
  if (!limpio) return [];
  if (/^https?:\/\//i.test(limpio)) return [limpio];
  return [`https://${limpio}`, `http://${limpio}`];
}

function parsearOrigenesPermitidos(): string[] {
  const origenesEnv = process.env.CORS_ORIGIN;
  if (!origenesEnv) return ORIGENES_DEFAULT;
  const configurados = origenesEnv
    .split(',')
    .flatMap(normalizarPatronOrigen);
  return Array.from(new Set([...ORIGENES_DEFAULT, ...configurados]));
}

function coincidePatronOrigen(origin: string, patron: string): boolean {
  if (patron === origin) return true;
  if (!patron.includes('*')) return false;
  const escaped = patron
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '[^/]+');
  return new RegExp(`^${escaped}$`, 'i').test(origin);
}

function esOrigenPermitido(origin: string | undefined, origenesValidos: string[]): boolean {
  if (!origin) return true;
  if (origenesValidos.some((patron) => coincidePatronOrigen(origin, patron))) {
    return true;
  }

  // En desarrollo o entornos de prueba se admiten orígenes locales sobre cualquier puerto
  if (process.env.NODE_ENV !== 'production') {
    if (/^https?:\/\/(localhost|127\.0\.0\.1)(:[0-9]+)?$/.test(origin)) {
      return true;
    }
  }

  return false;
}

export function corsMiddleware(req: Request, res: Response, next: NextFunction): void {
  const origin = req.headers.origin;
  const origenesValidos = parsearOrigenesPermitidos();

  if (origin && esOrigenPermitido(origin, origenesValidos)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  } else if (!origin && process.env.NODE_ENV !== 'production') {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }

  res.setHeader('Access-Control-Allow-Methods', METODOS_PERMITIDOS);
  res.setHeader('Access-Control-Allow-Headers', CABECERAS_PERMITIDAS);
  res.setHeader('Access-Control-Expose-Headers', CABECERAS_EXPUESTAS);

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  next();
}
