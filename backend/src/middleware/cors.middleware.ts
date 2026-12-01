import type { Request, Response, NextFunction } from 'express';

const ORIGENES_DEFAULT = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'https://sigd-iestp-suiza.onrender.com',
];

const METODOS_PERMITIDOS = 'GET, POST, PUT, PATCH, DELETE, OPTIONS, HEAD';
const CABECERAS_PERMITIDAS =
  'Authorization, Content-Type, X-Correlation-ID, x-correlation-id, X-Usuario-ID, x-usuario-id, X-Contexto-Operacion, x-contexto-operacion, X-Contexto-Activo, x-contexto-activo, X-Contexto, x-contexto, Idempotency-Key, idempotency-key, Accept';
const CABECERAS_EXPUESTAS = 'X-Correlation-ID, x-correlation-id, Date';

function parsearOrigenesPermitidos(): string[] {
  const origenesEnv = [
    process.env.CORS_ORIGIN,
    process.env.PUBLIC_APP_URL,
    process.env.RENDER_EXTERNAL_URL,
    process.env.FRONTEND_URL,
  ]
    .filter(Boolean)
    .join(',');
  if (!origenesEnv) return ORIGENES_DEFAULT;
  const configurados = origenesEnv
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter((o) => o.length > 0);
  return Array.from(new Set([...ORIGENES_DEFAULT, ...configurados]));
}

function esOrigenPermitido(origin: string | undefined, origenesValidos: string[]): boolean {
  if (!origin) return true;
  if (origenesValidos.includes(origin)) return true;

  // En desarrollo o entornos de prueba se admiten orígenes locales y de red LAN sobre cualquier puerto
  if (process.env.NODE_ENV !== 'production') {
    if (
      /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+)(:[0-9]+)?$/.test(
        origin,
      )
    ) {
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
  if (req.headers['access-control-request-private-network'] === 'true') {
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
  }

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  next();
}
