import { createHash } from 'node:crypto';
import { ForbiddenError, NotFoundError } from '../../shared/domain/errors/index.js';
import type { ActorRutaDoc } from './rutadoc.types.js';
import type { ActuacionTrazabilidad, RepositorioTrazabilidadRutaDoc } from './trazabilidad.types.js';

export class ServicioTrazabilidadRutaDoc {
  constructor(private readonly repositorio: RepositorioTrazabilidadRutaDoc) {}

  async obtener(idExpediente: string, actor: ActorRutaDoc): Promise<{
    expedienteId: string; actuaciones: readonly ActuacionTrazabilidad[];
  }> {
    if (!await this.repositorio.existeExpediente(idExpediente)) throw new NotFoundError({ detail: 'El expediente no existe.' });
    const puedeVerTodasLasAreas = actor.roles.includes('DIRECTOR');
    if (!puedeVerTodasLasAreas &&
        (!actor.puedeVerExpediente || !await actor.puedeVerExpediente(idExpediente))) {
      throw new ForbiddenError();
    }
    const historial = await this.repositorio.listar(idExpediente);
    const actuaciones = historial.map((actuacion, indice) => {
      const siguiente = historial[indice + 1];
      const duracionMs = siguiente ? Date.parse(siguiente.fechaHora) - Date.parse(actuacion.fechaHora) : null;
      const hashTransaccion = createHash('sha256')
        .update(`${actuacion.movimientoId}|${actuacion.fechaHora}|${actuacion.evento}|${actuacion.estadoAnterior}|${actuacion.estadoNuevo}`)
        .digest('hex');
      return { ...actuacion,
        duracionMs, duracionMinutos: duracionMs === null ? null : duracionMs / 60_000,
        hashTransaccion };
    });
    // La actuación abierta no tiene duración de ciclo cerrada; no se extiende a “ahora”.
    return { expedienteId: idExpediente, actuaciones };
  }
}
