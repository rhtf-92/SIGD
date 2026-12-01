import { ForbiddenError, NotFoundError } from '../../shared/domain/errors/index.js';
import { ESTADOS_POR_PESTANA, type ActorRutaDoc, type ContadoresRutaDoc, type FiltrosRutaDoc, type ResultadoBandeja } from './rutadoc.types.js';
import { codificarCursor, decodificarCursor } from './rutadoc.cursor.js';
import type { RepositorioRutaDoc } from './rutadoc.repository.js';

const ROLES_BANDEJA = new Set(['ADMINISTRADOR', 'DIRECTOR', 'ESPECIALISTA', 'SECRETARIO', 'MESA_PARTES']);

export class ServicioRutaDoc {
  constructor(private readonly repositorio: RepositorioRutaDoc) {}

  async listar(filtros: FiltrosRutaDoc, actor: ActorRutaDoc): Promise<ResultadoBandeja> {
    if (!actor.roles.some((rol) => ROLES_BANDEJA.has(rol))) throw new ForbiddenError();

    const esSupervisionGlobal = actor.roles.some((r) => ['ADMINISTRADOR', 'DIRECTOR'].includes(r));
    const filtrosEfectivos: FiltrosRutaDoc = { ...filtros };

    // Si el actor es operador de área (Especialista o Secretario) y no tiene rol de supervisión global,
    // acotar forzosamente a su unidad orgánica cuando consulta la bandeja de área.
    if (!esSupervisionGlobal && actor.roles.some((r) => ['ESPECIALISTA', 'SECRETARIO'].includes(r))) {
      if (!actor.unidadOrganicaId) {
        throw new ForbiddenError({ detail: 'Operador sin unidad orgánica asignada.' });
      }
      if (!filtrosEfectivos.bandeja || filtrosEfectivos.bandeja === 'AREA') {
        if (filtrosEfectivos.areaId && filtrosEfectivos.areaId !== actor.unidadOrganicaId) {
          throw new ForbiddenError({ detail: 'No autorizado para consultar bandejas de otras unidades orgánicas.' });
        }
        filtrosEfectivos.areaId = actor.unidadOrganicaId;
      }
    }

    if (filtrosEfectivos.bandeja === 'PERSONAL') {
      filtrosEfectivos.usuarioAsignadoId = actor.id;
      if (actor.idPersona) {
        filtrosEfectivos.personaAsignadaId = actor.idPersona;
      }
      // En la bandeja personal se listan todos los expedientes asignados al operador sin filtrar por área física
      filtrosEfectivos.areaId = undefined;
    }

    const posicion = filtrosEfectivos.cursor ? decodificarCursor(filtrosEfectivos.cursor, filtrosEfectivos) : null;
    const esEspecialista = actor.roles.includes('ESPECIALISTA');
    // Para un especialista (tanto en Mi Bandeja como en Bandeja de Área), un expediente en estado
    // EN_REVISION o DERIVADO constituye un pendiente activo de evaluación técnica en su pestaña Pendientes.
    const estadosConsulta =
      (filtrosEfectivos.bandeja === 'PERSONAL' || esEspecialista) && filtrosEfectivos.pestana === 'PENDIENTES'
        ? (['REGISTRADO', 'RECEPCIONADO', 'EN_CALIFICACION', 'DERIVADO', 'EN_REVISION'] as const)
        : ESTADOS_POR_PESTANA[filtrosEfectivos.pestana];

    const limiteConsulta =
      filtrosEfectivos.bandeja === 'PERSONAL'
        ? Math.max(filtrosEfectivos.limite * 5, 100)
        : filtrosEfectivos.limite;

    const resultado = await this.repositorio.listar(
      { ...filtrosEfectivos, limite: limiteConsulta },
      estadosConsulta,
      posicion,
    );
    let elementos = resultado.elementos;
    if (filtrosEfectivos.bandeja === 'PERSONAL') {
      const areasCompatibles = new Set<string>();
      if (actor.unidadOrganicaId) {
        areasCompatibles.add(actor.unidadOrganicaId);
        // Compatibilidad jerárquica SDA <-> Centro de Idiomas para especialistas de idiomas
        if (
          actor.unidadOrganicaId === 'a0000000-0000-0000-0000-000000000003' ||
          actor.unidadOrganicaId === 'a0000000-0000-0000-0000-000000000001'
        ) {
          areasCompatibles.add('a0000000-0000-0000-0000-000000000003');
          areasCompatibles.add('a0000000-0000-0000-0000-000000000001');
        }
      }
      elementos = elementos.filter((e) => {
        const asignadoAMi =
          e.usuarioAsignadoId === actor.id ||
          (Boolean(actor.idPersona) && e.personaAsignadaId === actor.idPersona);
        if (asignadoAMi) return true;
        // Si fue derivado al área del especialista (ej. Centro de Idiomas) y aún no tiene otro especialista asignado
        if (
          esEspecialista &&
          !e.usuarioAsignadoId &&
          !e.personaAsignadaId &&
          e.areaActualId &&
          areasCompatibles.has(e.areaActualId)
        ) {
          return true;
        }
        return false;
      });
    }
    const tieneMas = elementos.length > filtrosEfectivos.limite;
    elementos = elementos.slice(0, filtrosEfectivos.limite);
    const ultimo = elementos.at(-1);
    let contadores = resultado.porPestana ?? Object.fromEntries(Object.entries(ESTADOS_POR_PESTANA).map(
      ([pestana, estados]) => [pestana, estados.reduce(
        (total, estado) => total + (resultado.porEstado[estado] ?? 0), 0)],
    )) as ContadoresRutaDoc;
    if (filtrosEfectivos.bandeja === 'PERSONAL') {
      contadores = {
        ...contadores,
        [filtrosEfectivos.pestana]: elementos.length,
      };
    }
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
      throw new ForbiddenError({ detail: 'No cuenta con facultades de acceso sobre este expediente.' });
    }
    const expediente = await this.repositorio.obtener(idExpediente);
    if (!expediente) throw new NotFoundError({ detail: 'El expediente no existe.' });
    return expediente;
  }
}
