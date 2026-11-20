import { RepositorioBandejaOperativa } from './bandejaOperativa.repository.js';
import type {
  ActorBandeja,
  CanalIngresoBandeja,
  EstadoFlujoBandeja,
  ExpedienteBandejaDTO,
  FondoCcdDTO,
  FilaExpedienteBandeja,
  FilaSerieCcd,
  PrioridadBandeja,
} from './bandejaOperativa.types.js';

/** Reducción de los 10 estados canónicos RutaDoc a las 6 pestañas operativas. */
export const MAPA_ESTADOS_BANDEJA: Readonly<Record<string, EstadoFlujoBandeja>> = {
  REGISTRADO: 'PENDIENTE',
  RECEPCIONADO: 'PENDIENTE',
  EN_CALIFICACION: 'PENDIENTE',
  EN_REVISION: 'EN_PROCESO',
  SUBSANADO: 'EN_PROCESO',
  OBSERVADO: 'OBSERVADO',
  DERIVADO: 'DERIVADO',
  EN_FIRMA: 'NOTIFICADO',
  RESUELTO: 'NOTIFICADO',
  ARCHIVADO: 'ARCHIVADO',
};

const MAPA_TIPO_DOCUMENTO: Readonly<Record<string, ExpedienteBandejaDTO['metadatos']['tipoDocumentoPrincipal']>> = {
  OFICIO: 'OFICIO',
  INFORME: 'INFORME',
  ACTA: 'INFORME',
  CARTA: 'CARTA',
  RESOLUCION: 'RESOLUCION_DIRECTORAL',
  RESOLUCION_DIRECTORAL: 'RESOLUCION_DIRECTORAL',
  SOLICITUD: 'SOLICITUD',
  PROVEIDO: 'PROVEIDO',
};

export function mapearEstadoBandeja(estado: string | null | undefined): EstadoFlujoBandeja {
  if (!estado) return 'PENDIENTE';
  return MAPA_ESTADOS_BANDEJA[estado.trim().toUpperCase()] ?? 'PENDIENTE';
}

export function mapearPrioridad(prioridad: string | null | undefined): PrioridadBandeja {
  const valor = prioridad?.trim().toUpperCase();
  return valor === 'URGENTE' || valor === 'MUY_URGENTE' ? valor : 'NORMAL';
}

function aIso(valor: Date | string | null | undefined, alternativa: Date): string {
  const fecha = valor ? new Date(valor) : alternativa;
  return Number.isNaN(fecha.getTime()) ? alternativa.toISOString() : fecha.toISOString();
}

function aTexto(valor: unknown, alternativa = ''): string {
  return typeof valor === 'string' && valor.trim() !== '' ? valor : alternativa;
}

function mapearPalabrasClave(valor: unknown): string[] {
  if (Array.isArray(valor)) {
    return valor.filter((item): item is string => typeof item === 'string');
  }
  if (typeof valor === 'string') {
    try {
      const parseado: unknown = JSON.parse(valor);
      return Array.isArray(parseado)
        ? parseado.filter((item): item is string => typeof item === 'string')
        : [];
    } catch {
      return [];
    }
  }
  return [];
}

function mapearCanalIngreso(canal: string | null | undefined): CanalIngresoBandeja {
  return canal?.toUpperCase() === 'MESA_VIRTUAL'
    ? 'MESA_DE_PARTES_VIRTUAL'
    : 'VENTANILLA_PRESENCIAL';
}

function mapearTipoDocumento(codigo: string | null | undefined) {
  if (!codigo) return 'SOLICITUD' as const;
  return MAPA_TIPO_DOCUMENTO[codigo.trim().toUpperCase()] ?? ('SOLICITUD' as const);
}

function mapearTipoDocumentoIdentidad(tipo: string | null | undefined, numero: string) {
  const esJuridica = tipo?.toUpperCase() === 'JURIDICA' || numero.length === 11;
  return {
    tipoPersona: esJuridica ? ('JURIDICA' as const) : ('NATURAL' as const),
    tipoDocumento: (esJuridica ? 'RUC' : 'DNI') as 'RUC' | 'DNI',
  };
}

export function mapearExpedienteBandeja(fila: FilaExpedienteBandeja): ExpedienteBandejaDTO {
  const ingreso = new Date(fila.fecha_radicacion);
  // Si el expediente no tiene fecha_limite persistida, se aplica el plazo
  // ordinario LPAG de 30 días corridos como último recurso (nunca NaN).
  const limitePorDefecto = new Date(ingreso.getTime() + 30 * 24 * 60 * 60 * 1000);
  const identidad = mapearTipoDocumentoIdentidad(
    fila.tipo_persona,
    aTexto(fila.numero_documento),
  );

  return {
    id: fila.id,
    codigoExpediente: fila.codigo_expediente,
    asunto: aTexto(fila.asunto, 'Sin asunto registrado'),
    solicitante: {
      tipoPersona: identidad.tipoPersona,
      tipoDocumento: identidad.tipoDocumento,
      numeroDocumento: aTexto(fila.numero_documento),
      nombreOrazonSocial: aTexto(fila.nombre_solicitante, 'Solicitante no registrado'),
      correoNotificacion: aTexto(fila.correo_notificacion),
      telefonoContacto: aTexto(fila.telefono_contacto),
    },
    clasificacionCCD: {
      fondo: 'IESTP_SUIZA',
      seccion: aTexto(fila.seccion_ccd_nombre, 'SECRETARIA_ACADEMICA'),
      serieDocumental: aTexto(fila.serie_ccd_nombre, 'Matrícula y Actas'),
      subserieDocumental: fila.subserie_ccd_nombre ?? undefined,
      codigoSerie: aTexto(fila.serie_ccd_codigo, 'CCD-SA-MAT'),
      codigoSubserie: fila.subserie_ccd_codigo ?? undefined,
    },
    metadatos: {
      tipoDocumentoPrincipal: mapearTipoDocumento(fila.tipo_documental_codigo),
      palabrasClave: mapearPalabrasClave(fila.palabras_clave),
      creadorId: aTexto(fila.responsable_id, 'sistema'),
      creadorNombre: aTexto(fila.responsable_nombre, 'Mesa de Partes'),
      responsableAsignadoId: fila.responsable_id ?? undefined,
      responsableAsignadoNombre: fila.responsable_nombre ?? undefined,
      canalIngreso: mapearCanalIngreso(fila.canal_recepcion),
    },
    areaOrigen: aTexto(fila.area_origen, 'Mesa de Partes'),
    areaActual: aTexto(fila.area_actual, 'Mesa de Partes'),
    estadoFlujo: mapearEstadoBandeja(fila.estado_actual),
    prioridad: mapearPrioridad(fila.prioridad),
    fechaIngreso: aIso(fila.fecha_radicacion, ingreso),
    fechaUltimoMovimiento: aIso(fila.fecha_ultimo_movimiento, ingreso),
    fechaLimiteAtencion: aIso(fila.fecha_limite, limitePorDefecto),
    versionesDocumentos: [],
    cantidadFolios: typeof fila.total_folios === 'number' ? fila.total_folios : 0,
  };
}

export function mapearArbolCcd(filas: readonly FilaSerieCcd[]): FondoCcdDTO[] {
  const secciones = new Map<string, FondoCcdDTO['secciones'][number]>();

  for (const fila of filas) {
    const idSeccion = `sec-${fila.seccion_codigo.toLowerCase()}`;
    let seccion = secciones.get(idSeccion);
    if (!seccion) {
      seccion = {
        tipo: 'seccion',
        id: idSeccion,
        nombre: fila.seccion_nombre,
        series: [],
      };
      secciones.set(idSeccion, seccion);
    }
    seccion.series.push({
      tipo: 'serie',
      id: `ser-${fila.codigo.toLowerCase()}`,
      nombre: fila.nombre,
      codigo: fila.codigo,
    });
  }

  return [
    {
      tipo: 'fondo',
      id: 'fondo-iestp',
      nombre: 'IESTP_SUIZA',
      secciones: [...secciones.values()],
    },
  ];
}

export class ServicioBandejaOperativa {
  constructor(private readonly repositorio: RepositorioBandejaOperativa) {}

  async listar(actor: ActorBandeja, esAdministrador: boolean): Promise<ExpedienteBandejaDTO[]> {
    const areas = esAdministrador ? null : await this.repositorio.obtenerAreasActor(actor.id);
    const filas = await this.repositorio.listarExpedientes(areas);
    return filas.map(mapearExpedienteBandeja);
  }

  async listarCcd(): Promise<FondoCcdDTO[]> {
    return mapearArbolCcd(await this.repositorio.listarSeriesCcd());
  }
}
