import type { PoolClient } from 'pg';
import { ValidationError } from '../../shared/domain/errors/index.js';

export async function obtenerAreaMesaPartes(cliente: PoolClient): Promise<string> {
  const resultado = await cliente.query<{ area_id: string }>(`
    SELECT area_id::text AS area_id
      FROM sigd_org.area
     WHERE codigo = 'MESA_PARTES' AND vigente = TRUE
     LIMIT 1
  `);
  const areaId = resultado.rows[0]?.area_id;
  if (!areaId) {
    throw new ValidationError({
      invalidParams: [{
        name: 'areaReceptora',
        reason: 'AREA_MESA_PARTES_NO_CONFIGURADA: falta un área Mesa de Partes vigente en el organigrama.',
      }],
    });
  }
  return areaId;
}
