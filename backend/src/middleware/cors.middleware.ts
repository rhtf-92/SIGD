import type { Request, Response, NextFunction } from 'express';

const ORIGENES_DEFAULT = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
];

const METODOS_PERMITIDOS = 'GET, POST, PUT, PATCH, DELETE, OPTIONS, HEAD';
const CABECERAS_PERMITIDAS =
  'Authorization, Content-Type, X-Correlation-ID, x-correlation-id, X-Usuario-ID, x-usuario-id, Accept, X-SIGD-Public-Session, X-SIGD-File-Name, X-SIGD-Tupa, X-SIGD-Public-Tracking-Token, x-sigd-public-tracking-token, X-SIGD-Tracking-Token, x-sigd-tracking-token';
const CABECERAS_EXPUESTAS = 'X-Correlation-ID, x-correlation-id, Date';

function parsearOrigenesPermitidos(): string[] {
  const origenesEnv = process.env.CORS_ORIGIN ?? '';
  const configurados = origenesEnv
    .split(',')
    .map((o) => o.trim())
    .filter((o) => o.length > 0);

  for (const candidata of [
    process.env.RENDER_EXTERNAL_URL,
    process.env.SIGD_PUBLIC_BASE_URL,
    process.env.FRONTEND_URL,
    process.env.HOST_PUBLICO,
  ]) {
    if (candidata && candidata.trim().length > 0) {
      try {
        configurados.push(new URL(candidata.trim()).origin);
      } catch {
        // Ignorar valores que no sean URL válidas
      }
    }
  }

  if (configurados.length === 0) return ORIGENES_DEFAULT;
  return Array.from(new Set([...ORIGENES_DEFAULT, ...configurados]));
}

function esOrigenPermitido(origin: string | undefined, origenesValidos: string[]): boolean {
  if (!origin) return true;
  if (origenesValidos.includes(origin)) return true;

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

export function origenPermitido(origin: string | undefined): boolean {
  return esOrigenPermitido(origin, parsearOrigenesPermitidos());
}
