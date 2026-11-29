import { randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import type { PoolClient } from 'pg';
import { getRequestContext } from '../../shared/request-context/request-context.js';
import type { OperacionBitacora } from '../../shared/types/index.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const CLAVES_PERSONALES_PROHIBIDAS = new Set([
  'dni',
  'dni_solicitante',
  'dnisolicitante',
  'id_documento',
  'iddocumento',
  'numero_documento',
  'numerodocumento',
  'correo',
  'email',
  'telefono',
  'celular',
  'nombres',
  'apellidos',
  'nombre_completo',
  'nombrecompleto',
  'nombre_solicitante',
  'nombresolicitante',
  'razon_social',
  'razonsocial',
  'direccion',
  'password',
  'password_hash',
  'passwordhash',
]);

function normalizarIp(ip?: string | null): string | null {
  if (!ip) return null;
  const limpia = ip.trim();
  if (!limpia) return null;
  return isIP(limpia) > 0 ? limpia : null;
}

function sanitizarValor(valor: unknown): unknown {
  if (Array.isArray(valor)) {
    return valor.map((item) => sanitizarValor(item));
  }
  if (valor !== null && typeof valor === 'object') {
    const limpio: Record<string, unknown> = {};
    for (const [clave, contenido] of Object.entries(valor as Record<string, unknown>)) {
      if (CLAVES_PERSONALES_PROHIBIDAS.has(clave.toLowerCase())) {
        continue;
      }
      limpio[clave] = sanitizarValor(contenido);
    }
    return limpio;
  }
  return valor;
}

export interface RegistrarAuditoriaTesoreriaParams {
  tabla: string;
  operacion: OperacionBitacora;
  usuarioId?: string | null;
  datosAntes?: Record<string, unknown> | null;
  datosDespues: Record<string, unknown>;
}

/**
 * Registra mutaciones del dominio Tesorería en la bitácora forense WORM
 * garantizando trazabilidad del operador autenticado y ausencia absoluta de PII.
 */
export async function registrarAuditoriaTesoreria(
  cliente: PoolClient,
  params: RegistrarAuditoriaTesoreriaParams,
): Promise<void> {
  const contexto = getRequestContext();
  const correlationId =
    contexto?.correlation_id && UUID_RE.test(contexto.correlation_id)
      ? contexto.correlation_id
      : randomUUID();
  const usuarioId =
    params.usuarioId && UUID_RE.test(params.usuarioId)
      ? params.usuarioId
      : contexto?.usuario_id && UUID_RE.test(contexto.usuario_id)
        ? contexto.usuario_id
        : null;
  const ipOrigen = normalizarIp(contexto?.ip_origen);
  const userAgent = contexto?.user_agent ? contexto.user_agent.slice(0, 512) : null;

  const antesLimpio = params.datosAntes ? sanitizarValor(params.datosAntes) : null;
  const despuesLimpio = sanitizarValor(params.datosDespues);

  await cliente.query(
    `INSERT INTO sigd_audit.bitacora_auditoria
       (correlation_id, usuario_id, ip_origen, user_agent, esquema, tabla, operacion, datos_antes, datos_despues)
     VALUES ($1::uuid, $2::uuid, $3::inet, $4, 'sigd_tes', $5, $6, $7::jsonb, $8::jsonb)`,
    [
      correlationId,
      usuarioId,
      ipOrigen,
      userAgent,
      params.tabla,
      params.operacion,
      antesLimpio === null ? null : JSON.stringify(antesLimpio),
      JSON.stringify(despuesLimpio),
    ],
  );
}
