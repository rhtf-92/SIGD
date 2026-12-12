import { ForbiddenError, NotFoundError } from '../../shared/domain/errors/index.js';
import type { ActorRutaDoc } from './rutadoc.types.js';
import type {
  ActuacionTrazabilidad,
  CategoriaMovimientoTrazabilidad,
  RepositorioTrazabilidadRutaDoc,
  ResumenTrazabilidadExpediente,
} from './trazabilidad.types.js';

const ROLES_RESPONSABLE_DETALLADO = new Set([
  'DIRECTOR',
  'JEFE_UNIDAD_ACADEMICA',
  'COORDINADOR_AREA',
  'SECRETARIO',
  'MESA_PARTES',
  'DOCENTE',
  'SUPER_ADMIN',
  'ADMINISTRADOR',
  'TESORERO',
  'GESTOR_APOYO_AREA',
]);

function clasificarMovimiento(actuacion: Omit<ActuacionTrazabilidad, 'duracionMs' | 'duracionMinutos'>): {
  categoria: CategoriaMovimientoTrazabilidad;
  trasladaCustodia: boolean;
} {
  const ev = (actuacion.evento || '').toUpperCase();
  const org = (actuacion.origen || '').toUpperCase();
  if (
    actuacion.tipoActuacion === 'FINANCIERO' ||
    org === 'TESORERIA' ||
    ev.includes('PAGO') ||
    ev.includes('ORDEN_PAGO') ||
    ev === 'EXPEDIENTE_HABILITADO'
  ) {
    // Regla explícita: la confirmación económica en Tesorería NO traslada custodia física del expediente.
    return { categoria: 'MOVIMIENTO_ECONOMICO', trasladaCustodia: false };
  }

  if (
    ev === 'RADICACION_ASIENTO_REGISTRAL' ||
    ev === 'DERIVACION' ||
    ev === 'RECEPCION' ||
    ev === 'REVERSION_ADMINISTRATIVA' ||
    ev === 'CUSTODIA_ARCHIVO_CENTRAL' ||
    ev === 'ASIGNACION_EVALUADOR_DOCENTE' ||
    actuacion.tipoActuacion === 'CUSTODIA'
  ) {
    return { categoria: 'TRANSFERENCIA_CUSTODIA', trasladaCustodia: true };
  }

  return { categoria: 'ACTUACION_DOCUMENTAL', trasladaCustodia: false };
}

function extraerDocumentoSustento(actuacion: Omit<ActuacionTrazabilidad, 'duracionMs' | 'duracionMinutos'>): string {
  const d = actuacion.datosAsociados ?? {};
  const candidatos = [
    d.numero_documento_sustento,
    d.numeroDocumentoSustento,
    d.documentoSustento,
    d.numeroResolucion,
    d.numero_resolucion,
    d.numeroDocumento,
    d.numeroBorrador,
    d.cvd,
    d.ordenCodigo,
    d.numeroRecibo != null ? `Recibo N.º ${String(d.numeroRecibo)}` : null,
  ];

  const tipoDoc = typeof d.tipo_documento_sustento === 'string' && d.tipo_documento_sustento.trim()
    ? d.tipo_documento_sustento.trim()
    : null;

  for (const cand of candidatos) {
    if (typeof cand === 'string' && cand.trim()) {
      return tipoDoc ? `${tipoDoc} ${cand.trim()}` : cand.trim();
    }
    if (typeof cand === 'number') {
      return tipoDoc ? `${tipoDoc} ${cand}` : String(cand);
    }
  }
  return tipoDoc ?? '—';
}

function puedeVerResponsableDetallado(actor: ActorRutaDoc): boolean {
  const roles = actor.roles ?? [];
  if (roles.some((r) => ROLES_RESPONSABLE_DETALLADO.has(r)) && !roles.includes('PERSONAL')) {
    return true;
  }
  const permisos = actor.permisos ?? [];
  return permisos.some((p) =>
    ['EXPEDIENTE_LEER', 'EXPEDIENTE_DERIVAR', 'EXPEDIENTE_RESOLVER', 'ADMIN_USUARIOS', 'TESORERIA_LEER'].includes(p.codigo),
  );
}

export class ServicioTrazabilidadRutaDoc {
  constructor(private readonly repositorio: RepositorioTrazabilidadRutaDoc) {}

  async obtener(idExpediente: string, actor: ActorRutaDoc): Promise<{
    expedienteId: string;
    resumen?: ResumenTrazabilidadExpediente | null;
    actuaciones: readonly ActuacionTrazabilidad[];
  }> {
    if (!actor.puedeVerExpediente || !await actor.puedeVerExpediente(idExpediente)) throw new ForbiddenError();
    // Autorizar antes de consultar existencia evita distinguir un expediente
    // ajeno de un identificador inexistente. Los errores del repositorio se
    // propagan sin convertirlos en una denegación de acceso.
    if (!await this.repositorio.existeExpediente(idExpediente)) throw new NotFoundError({ detail: 'El expediente no existe.' });

    const [historial, resumen] = await Promise.all([
      this.repositorio.listar(idExpediente),
      typeof this.repositorio.obtenerResumen === 'function'
        ? this.repositorio.obtenerResumen(idExpediente).catch(() => null)
        : Promise.resolve(undefined),
    ]);

    const verResponsable = puedeVerResponsableDetallado(actor);

    const actuaciones: ActuacionTrazabilidad[] = historial.map((actuacion, indice) => {
      const siguiente = historial[indice + 1];
      const duracionMs = siguiente ? Date.parse(siguiente.fechaHora) - Date.parse(actuacion.fechaHora) : null;
      const { categoria, trasladaCustodia } = clasificarMovimiento(actuacion);
      const evUpper = (actuacion.evento || '').toUpperCase();
      const stNuevoUpper = (actuacion.estadoNuevo || '').toUpperCase();

      let estadoRecepcion: ActuacionTrazabilidad['estadoRecepcion'] = 'NO_APLICA';
      let fechaRecepcion: string | null = null;
      if (evUpper === 'RECEPCION' || stNuevoUpper === 'RECEPCIONADO') {
        estadoRecepcion = 'RECEPCIONADO';
        fechaRecepcion = actuacion.fechaHora;
      } else if (evUpper === 'DERIVACION' || stNuevoUpper === 'DERIVADO') {
        const recepcionPosterior = historial
          .slice(indice + 1)
          .find((post) => {
            const evP = (post.evento || '').toUpperCase();
            return evP === 'RECEPCION' || evP === 'DERIVACION';
          });
        if (recepcionPosterior && recepcionPosterior.evento.toUpperCase() === 'RECEPCION') {
          estadoRecepcion = 'RECEPCIONADO';
          fechaRecepcion = recepcionPosterior.fechaHora;
        } else {
          estadoRecepcion = 'DERIVADO_PENDIENTE_RECEPCION';
          fechaRecepcion = null;
        }
      }

      const responsableVisible = verResponsable
        ? (actuacion.usuarioOperadorNombre?.trim() || '—')
        : (actuacion.unidadOrganica?.trim() || 'Personal institucional competente');

      const areaOrigenVisible = actuacion.remitente?.trim() || '—';
      const areaDestinoVisible = actuacion.destinatario?.trim() || actuacion.unidadOrganica?.trim() || '—';

      return {
        ...actuacion,
        ...(verResponsable ? {} : { usuarioOperadorNombre: responsableVisible }),
        duracionMs,
        duracionMinutos: duracionMs === null ? null : duracionMs / 60_000,
        categoriaMovimiento: categoria,
        trasladaCustodia,
        areaOrigenVisible,
        areaDestinoVisible,
        responsableVisible,
        fechaRecepcion,
        estadoRecepcion,
        documentoSustento: extraerDocumentoSustento(actuacion),
      };
    });

    // La actuación abierta no tiene duración de ciclo cerrada; no se extiende a “ahora”.
    return {
      expedienteId: idExpediente,
      ...(resumen ? { resumen } : {}),
      actuaciones,
    };
  }
}
