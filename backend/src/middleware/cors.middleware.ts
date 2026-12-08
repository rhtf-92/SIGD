import type { Request, Response, NextFunction } from 'express';

const ORIGENES_DEFAULT_PROD = [
  'https://sigd-iestp-suiza.onrender.com',
];

const ORIGENES_DEFAULT_DEV = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:5174',
  'http://127.0.0.1:5174',
  ...ORIGENES_DEFAULT_PROD,
];

const METODOS_PERMITIDOS = 'GET, POST, PUT, PATCH, DELETE, OPTIONS, HEAD';
const CABECERAS_PERMITIDAS =
  'Authorization, Content-Type, X-Correlation-ID, x-correlation-id, X-Usuario-ID, x-usuario-id, X-Contexto-Operacion, x-contexto-operacion, X-Contexto-Activo, x-contexto-activo, X-Contexto, x-contexto, X-Subsanacion-Token, x-subsanacion-token, X-Solicitud-Token, x-solicitud-token, Idempotency-Key, idempotency-key, Accept';
const CABECERAS_EXPUESTAS = 'X-Correlation-ID, x-correlation-id, Date';

function parsearOrigenesPermitidos(): string[] {
  const origenesPorDefecto =
    process.env.NODE_ENV === 'production' ? ORIGENES_DEFAULT_PROD : ORIGENES_DEFAULT_DEV;
  const origenesEnv = [
    process.env.CORS_ORIGIN,
    process.env.PUBLIC_APP_URL,
    process.env.RENDER_EXTERNAL_URL,
    process.env.FRONTEND_URL,
  ]
    .filter(Boolean)
    .join(',');
  if (!origenesEnv) return origenesPorDefecto;
  const configurados = origenesEnv
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter((o) => o.length > 0);
  return Array.from(new Set([...origenesPorDefecto, ...configurados]));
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
