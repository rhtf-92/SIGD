import { ForbiddenError, NotFoundError } from '../../shared/domain/errors/index.js';
import { ESTADOS_POR_PESTANA, type ActorRutaDoc, type ContadoresRutaDoc, type FiltrosRutaDoc, type ResultadoBandeja } from './rutadoc.types.js';
import { codificarCursor, decodificarCursor } from './rutadoc.cursor.js';
import type { RepositorioRutaDoc } from './rutadoc.repository.js';

const ROLES_BANDEJA = new Set(['SUPERADMINISTRADOR', 'ADMINISTRADOR', 'DIRECTOR', 'ESPECIALISTA', 'SECRETARIO', 'MESA_PARTES']);

export class ServicioRutaDoc {
  constructor(private readonly repositorio: RepositorioRutaDoc) {}

  async listar(filtros: FiltrosRutaDoc, actor: ActorRutaDoc): Promise<ResultadoBandeja> {
    if (actor.contextoOperacion === 'PERSONAL') {
      throw new ForbiddenError({
        code: 'CONTEXTO_PERSONAL_SIN_FACULTADES_INSTITUCIONALES',
        detail: 'Cambie a contexto Institucional para consultar las bandejas operativas.',
      });
    }
    if (actor.esSoloTecnicoSinAccesoExpedientes) {
      throw new ForbiddenError({
        code: 'PODER_TECNICO_SIN_ACCESO_EXPEDIENTES',
        detail: 'Los perfiles de administración técnica no acceden al contenido sustantivo de expedientes.',
      });
    }
    if (!actor.roles.some((rol) => ROLES_BANDEJA.has(rol))) throw new ForbiddenError();

    const esSupervisionGlobal = actor.roles.some((r) => ['SUPERADMINISTRADOR', 'ADMINISTRADOR', 'DIRECTOR'].includes(r));
    const filtrosEfectivos: FiltrosRutaDoc = { ...filtros };
    const alcance: { areaActorId?: string; esMesaPartes?: boolean } = {};

    // Si el actor es operador de área (Especialista o Secretario) y no tiene rol de supervisión global,
    // acotar forzosamente a su unidad orgánica en bandejas de área. En Mi Bandeja (PERSONAL) se filtra
    // estrictamente por asignación nominativa activa del actor en BD (incluyendo asignaciones válidas desde áreas hijas).
    if (!esSupervisionGlobal && actor.roles.some((r) => ['ESPECIALISTA', 'SECRETARIO'].includes(r))) {
      if (!actor.unidadOrganicaId) {
        throw new ForbiddenError({ detail: 'Operador sin unidad orgánica asignada.' });
      }
      if (filtrosEfectivos.areaId && filtrosEfectivos.areaId !== actor.unidadOrganicaId) {
        throw new ForbiddenError({ detail: 'No autorizado para consultar bandejas de otras unidades orgánicas.' });
      }
      if (filtrosEfectivos.bandeja !== 'PERSONAL') {
        filtrosEfectivos.areaId = actor.unidadOrganicaId;
        alcance.areaActorId = actor.unidadOrganicaId;
      }
    } else if (!esSupervisionGlobal && actor.roles.includes('MESA_PARTES')) {
      alcance.esMesaPartes = true;
      if (actor.unidadOrganicaId) {
        alcance.areaActorId = actor.unidadOrganicaId;
      }
    }

    if (filtrosEfectivos.bandeja === 'PERSONAL') {
      filtrosEfectivos.usuarioAsignadoId = actor.id;
      if (actor.idPersona) {
        filtrosEfectivos.personaAsignadaId = actor.idPersona;
      }
    }

    const estadosBase = ESTADOS_POR_PESTANA[filtrosEfectivos.pestana];
    const estadosSolicitados =
      filtrosEfectivos.estadoEspecifico &&
      (estadosBase as readonly string[]).includes(filtrosEfectivos.estadoEspecifico)
        ? [filtrosEfectivos.estadoEspecifico]
        : estadosBase;

    const posicion = filtrosEfectivos.cursor ? decodificarCursor(filtrosEfectivos.cursor, filtrosEfectivos) : null;
    const resultado =
      this.repositorio.listarConAlcance &&
      (alcance.areaActorId || alcance.esMesaPartes || filtrosEfectivos.usuarioAsignadoId)
        ? await this.repositorio.listarConAlcance(filtrosEfectivos, estadosSolicitados, posicion, alcance)
        : await this.repositorio.listar(filtrosEfectivos, estadosSolicitados, posicion);
    let elementos = resultado.elementos;
    if (filtrosEfectivos.bandeja === 'PERSONAL') {
      elementos = elementos.filter(
        (e) =>
          e.usuarioAsignadoId === actor.id ||
          (Boolean(actor.idPersona) && e.personaAsignadaId === actor.idPersona),
      );
    }
    const tieneMas = elementos.length > filtrosEfectivos.limite;
    elementos = elementos.slice(0, filtrosEfectivos.limite);
    const ultimo = elementos.at(-1);
    const contadores = resultado.porPestana ?? Object.fromEntries(Object.entries(ESTADOS_POR_PESTANA).map(
      ([pestana, estados]) => [pestana, estados.reduce(
        (total, estado) => total + (resultado.porEstado[estado] ?? 0), 0)],
    )) as ContadoresRutaDoc;
    return {
      elementos,
      siguienteCursor: tieneMas && ultimo ? codificarCursor({
        fechaRadicacion: ultimo.fechaRadicacion,
        idExpediente: ultimo.idExpediente,
      }, filtrosEfectivos) : null,
      tieneMas,
      contadores,
    };
  }

  async obtener(idExpediente: string, actor: ActorRutaDoc) {
    if (!actor.puedeVerExpediente || !await actor.puedeVerExpediente(idExpediente)) {
      throw new ForbiddenError();
    }
    const expediente = await this.repositorio.obtener(idExpediente);
    if (!expediente) throw new NotFoundError({ detail: 'El expediente no existe.' });
    return expediente;
  }
}
