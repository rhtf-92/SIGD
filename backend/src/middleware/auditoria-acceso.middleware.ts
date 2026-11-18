import type { NextFunction, Request, Response } from 'express';
import type { Pool } from 'pg';
import { getRequestContext } from '../shared/request-context/request-context.js';

/**
 * Middleware de acceso de auditoría.
 *
 * Registra cada petición HTTP que llega al servidor como un evento de acceso
 * en la bitácora forense `sigd_audit.bitacora_auditoria` (operación INSERT,
 * tabla `acceso`). Esto permite tener trazabilidad real de quién accedió a qué
 * recurso, desde qué IP, con qué user_agent y bajo qué X-Correlation-ID.
 *
 * El resultado se clasifica con `res.statusCode` al evento `finish`, que es la
 * fuente de verdad de Express (2xx = Exitoso, 401/403 = Denegado, resto = Error).
 *
 * Se excluyen las rutas de salud y de auditoría misma para evitar bucles y ruido.
 */

/** Mapa de prefijos de ruta → módulo de negocio mostrado en el visor forense. */
const MODULOS_POR_RUTA: ReadonlyArray<readonly [string, string]> = [
  ['/api/v1/auth', 'Autenticación'],
  ['/api/v1/usuarios', 'Seguridad'],
  ['/api/v1/admin/auditoria', 'Auditoría'],
  ['/api/v1/admin', 'Administración'],
  ['/api/v1/auditoria', 'Auditoría'],
  ['/api/v1/expedientes', 'Expedientes'],
  ['/api/v1/documentos', 'Documentos'],
  ['/api/v1/tramites', 'Trámites'],
  ['/api/v1/firma', 'Firmas'],
  ['/api/v1/realtime', 'Notificaciones'],
];

export function resolverModuloAuditoria(ruta: string): string {
  for (const [prefijo, modulo] of MODULOS_POR_RUTA) {
    if (ruta.startsWith(prefijo)) return modulo;
  }
  return 'Sistema';
}

const RUTAS_EXCLUIDAS = new Set([
  '/health',
  '/ready',
  '/api/v1/health',
  '/api/v1/auditoria/logs',
  '/api/v1/auditoria/resumen',
  '/api/v1/auditoria/validar-worm',
  '/api/v1/auditoria/acceso',
  '/api/v1/auditoria/accion',
]);

function esRutaExcluida(ruta: string): boolean {
  if (RUTAS_EXCLUIDAS.has(ruta)) return true;
  // El detalle de un registro no debe generar una nueva fila al abrir "Ver".
  return /^\/api\/v1\/auditoria\/logs\/[^/]+$/.test(ruta);
}

export function crearAuditoriaAccesoMiddleware(pool: Pool) {
  return async function auditoriaAcceso(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    const rutaOriginal = req.path;
    const metodo = req.method;
    const inicio = Date.now();

    // Ejecutar el resto de la cadena de middlewares.
    next();

    if (esRutaExcluida(rutaOriginal)) {
      return;
    }

    res.on('finish', async () => {
      try {
        const contexto = getRequestContext();
        const codigoEstado = res.statusCode;

        let resultado: 'Exitoso' | 'Denegado' | 'Error';
        if (codigoEstado >= 200 && codigoEstado < 300) {
          resultado = 'Exitoso';
        } else if (codigoEstado === 401 || codigoEstado === 403) {
          resultado = 'Denegado';
        } else {
          resultado = 'Error';
        }

        const accion = `${metodo} ${rutaOriginal}`;
        const modulo = resolverModuloAuditoria(rutaOriginal);
        const registro = `${metodo} ${rutaOriginal}`;

        await pool.query(
          `INSERT INTO sigd_audit.bitacora_auditoria
             (correlation_id, usuario_id, ip_origen, user_agent, esquema, tabla, operacion, datos_antes, datos_despues)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            contexto?.correlation_id ?? null,
            contexto?.usuario_id ?? null,
            contexto?.ip_origen ?? null,
            contexto?.user_agent ?? null,
            'sigd_http',
            'acceso',
            'INSERT',
            null,
            JSON.stringify({
              tipo: 'ACCESO_HTTP',
              metodo,
              ruta: rutaOriginal,
              codigo_estado: codigoEstado,
              resultado,
              duracion_ms: Date.now() - inicio,
              accion,
              modulo,
              registro,
            }),
          ],
        );
      } catch {
        // Nunca dejamos que una falla de auditoría rompa la respuesta al cliente.
      }
    });
  };
}
