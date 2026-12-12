import { z } from 'zod';
import { apiClient } from '../api/client';
import type { ArchivoTramite } from '../types/tramiteWizardState';
import type { DocumentacionTramite, RequisitoDocumental, ClasificacionAdjunto } from '../types/documentacionTramite';

const tipoDocItem = z.object({
  id: z.string(),
  codigo: z.string(),
  nombre: z.string(),
  condicion: z.string().nullable(),
});

const requisito = z.object({
  id: z.string(),
  codigo: z.string(),
  nombre: z.string(),
  descripcion: z.string().optional(),
  obligatorio: z.boolean(),
  clasificacion: z.enum(['EXPEDIENTE', 'ANEXO']),
  formatosAdmitidos: z.array(z.string()).optional(),
  observaciones: z.string().optional(),
  fuente: z.string().optional(),
  estadoValidacion: z.string().optional(),
  versionTupa: z.string().optional(),
  tipos: z.array(tipoDocItem),
});

const contrato = z.object({
  id: z.string().uuid(),
  codigo: z.string(),
  codigoVisible: z.string().optional(),
  numeroVisible: z.string().optional(),
  denominacion: z.string(),
  condicionFinanciera: z.enum(['GRATUITO', 'SUJETO_PAGO', 'PENDIENTE_VALIDACION']),
  tarifa: z
    .object({
      id: z.string().optional(),
      importe: z.string().regex(/^\d+(\.\d{1,2})?$/),
      moneda: z.string(),
      concepto: z.string(),
      fuente: z.string().optional(),
    })
    .nullable(),
  estadoValidacion: z.string().optional(),
  sinAnexosEspecificos: z.boolean().optional(),
  observacionInstitucional: z.string().optional(),
  unidadRecepcion: z.string().optional(),
  unidadResponsable: z.string().optional(),
  autoridadResolutiva: z.string().optional(),
  plazoDias: z.number().nullable().optional(),
  silencioAdministrativo: z.string().nullable().optional(),
  versionTupa: z.string().optional(),
  categoriaProcedimiento: z.string().optional(),
  categoriaEtiqueta: z.string().optional(),
  requisitos: z.array(requisito),
  anexos: z.array(requisito),
  requerimientosProcedimiento: z.array(z.object({
    id: z.string(),
    codigo: z.string(),
    denominacion: z.string(),
    descripcion: z.string(),
    obligatorio: z.boolean(),
    formaCumplimiento: z.string(),
    tipoValidacion: z.string(),
    estadoCumplimiento: z.string(),
    requiereArchivoAdjunto: z.boolean(),
    anexosRelacionadosIds: z.array(z.string()),
    fuente: z.string().optional(),
  })).optional(),
  anexosProcedimiento: z.array(z.object({
    id: z.string(),
    codigo: z.string(),
    nombreDocumento: z.string(),
    descripcion: z.string(),
    requerimientoRelacionadoId: z.string().nullable(),
    requerimientoRelacionadoDenominacion: z.string().nullable(),
    obligatorio: z.boolean(),
    formatosPermitidos: z.array(z.string()),
    cantidadArchivosPermitidos: z.number(),
    tipoValidacion: z.string(),
    estadoPresentacion: z.string(),
    clasificacion: z.enum(['EXPEDIENTE', 'ANEXO']),
    observaciones: z.string().optional(),
    fuente: z.string().optional(),
  })).optional(),
  nota: z.string(),
});

export async function consultarDocumentacion(id: string, signal?: AbortSignal): Promise<DocumentacionTramite> {
  const respuesta = await apiClient.get<unknown>(`/api/v1/tramites/tipos/${id}/documentacion`, {
    ...(signal ? { signal } : {}),
  });
  const data = sinRequisitoFut(contrato.parse(respuesta.data));
  if (data.id !== id) throw new Error('El detalle recibido corresponde a otro procedimiento.');
  return data;
}

function esRequisitoFut(r: RequisitoDocumental): boolean {
  return r.codigo.trim().toUpperCase() === 'FUT' || /(?:^|[-_])FUT$/i.test(r.codigo) ||
    (r.tipos.length > 0 && r.tipos.every((tipo) => tipo.codigo.toUpperCase() === 'FUT')) ||
    (/solicitud/i.test(r.nombre) && /\bFUT\b/i.test(r.nombre));
}

function retirarFrasesFut(texto?: string): string | undefined {
  if (!texto) return texto;
  return texto.split(/(?<=[.!?])\s+/u)
    .filter((frase) => !/\bFUT\b|Solicitud\s+Única\s+de\s+Trámite/i.test(frase))
    .join(' ').trim();
}

export function sinRequisitoFut(detalle: DocumentacionTramite): DocumentacionTramite {
  const limpiar = (r: RequisitoDocumental): RequisitoDocumental => ({
    ...r,
    nombre: retirarFrasesFut(r.nombre) || 'Documento del procedimiento',
    descripcion: retirarFrasesFut(r.descripcion),
    observaciones: retirarFrasesFut(r.observaciones),
    tipos: r.tipos.filter((tipo) => tipo.codigo.toUpperCase() !== 'FUT' && tipo.codigo !== 'COMPROBANTE_PAGO'),
  });
  return {
    ...detalle,
    requisitos: detalle.requisitos.filter((r) => !esRequisitoFut(r)).map(limpiar),
    anexos: detalle.anexos.filter((r) => !esRequisitoFut(r)).map(limpiar),
    observacionInstitucional: retirarFrasesFut(detalle.observacionInstitucional),
    nota: retirarFrasesFut(detalle.nota) ?? '',
  };
}

const MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024;

export interface IntegridadArchivoResultado {
  valido: boolean;
  motivo?: string;
}

export function verificarIntegridadArchivo(
  archivo: ArchivoTramite,
  formatosAdmitidos?: readonly string[],
): IntegridadArchivoResultado {
  const permiteImagenes = Boolean(
    formatosAdmitidos?.some((f) => f === 'image/jpeg' || f === 'image/png'),
  );
  const lower = (archivo.nombre ?? '').toLowerCase();
  const extValida = permiteImagenes
    ? (lower.endsWith('.pdf') || lower.endsWith('.jpg') || lower.endsWith('.jpeg') || lower.endsWith('.png'))
    : lower.endsWith('.pdf');
  if (!archivo.nombre || !extValida) {
    return {
      valido: false,
      motivo: permiteImagenes
        ? 'Solo se admiten documentos en formato PDF, JPG, JPEG o PNG.'
        : 'Solo se admiten documentos en formato PDF institucional.',
    };
  }
  const keyRegex = permiteImagenes
    ? /^expedientes\/\d{4}\/[0-9a-f-]+\.(pdf|jpe?g|png)$/i
    : /^expedientes\/\d{4}\/[0-9a-f-]+\.pdf$/i;
  if (archivo.storageUrl && !keyRegex.test(archivo.storageUrl)) {
    return { valido: false, motivo: 'El documento no cuenta con una referencia válida de almacenamiento.' };
  }
  if (!archivo.hashSha256 || !/^[0-9a-f]{64}$/i.test(archivo.hashSha256)) {
    return { valido: false, motivo: 'Falta la huella criptográfica SHA-256 o es inválida.' };
  }
  if (!Number.isInteger(archivo.peso) || archivo.peso <= 0 || archivo.peso > MAX_FILE_SIZE_BYTES) {
    return { valido: false, motivo: 'El tamaño del archivo no es válido (máximo 20 MB).' };
  }
  return { valido: true };
}

export type EstadoCumplimientoRequisito = 'PRESENTADO' | 'PENDIENTE' | 'OBSERVADO';

export function esRequisitoDni(r: { codigo?: string; nombre?: string }): boolean {
  return /DNI/i.test(r.codigo ?? '') || /\bDNI\b|Documento\s+Nacional\s+de\s+Identidad/i.test(r.nombre ?? '');
}

export interface EvaluacionRequisito {
  id: string;
  codigo: string;
  nombre: string;
  obligatorio: boolean;
  clasificacion: ClasificacionAdjunto;
  estado: EstadoCumplimientoRequisito;
  archivoAsociado?: ArchivoTramite;
  archivosAsociados?: ArchivoTramite[];
  motivoObservacion?: string;
}

/**
 * Reconcilia y asocia automáticamente y de forma canónica los archivos adjuntos
 * con los requisitos documentales del procedimiento seleccionado.
 *
 * Criterios institucionales:
 * 1. Respeta la asociación explícita por `requisitoId` generada por el componente de cada anexo.
 * 2. Soporta múltiples archivos asociados a un mismo requisito (ej. DNI cara frontal + cara posterior).
 * 3. Una asociación legacy FUT se conserva como documento general EXPEDIENTE, sin requisito.
 * 4. Completa metadatos institucionales: requisitoId, clasificacion, tipoDocumentalId y tipoDocumentalCodigo.
 */
export function autoAsociarArchivosRequisitos(
  detalle: DocumentacionTramite,
  archivos: ArchivoTramite[]
): ArchivoTramite[] {
  if (!archivos.length) return archivos;

  const todosRequisitos = [...detalle.requisitos, ...detalle.anexos];
  const asignados = new Set<string>();

  // 1. Primera pasada: respetar asociaciones existentes válidas o reconciliar IDs legacy (permitiendo múltiples archivos por requisito)
  const archivosActualizados: ArchivoTramite[] = archivos.map((archivo) => {
    let reqId = archivo.requisitoId;
    let req = reqId ? todosRequisitos.find((r) => r.id === reqId) : undefined;

    if (reqId && !req) {
      if (reqId.includes('FUT')) {
        return { ...archivo, requisitoId: undefined };
      } else {
        const codigoBuscado = reqId.replace(/^(REQ|ANX)-[^-]+-/, '');
        req = todosRequisitos.find((r) => r.codigo === codigoBuscado);
      }
      if (req) {
        reqId = req.id;
      }
    }

    if (req) {
      asignados.add(req.id);
      const tipo = req.tipos.length === 1 ? req.tipos[0] : undefined;
      return {
        ...archivo,
        requisitoId: req.id,
        clasificacion: req.clasificacion,
        tipoDocumentalId: tipo?.id ?? archivo.tipoDocumentalId,
        tipoDocumentalCodigo: tipo?.codigo ?? archivo.tipoDocumentalCodigo,
      };
    }

    return archivo;
  });

  // 2. Segunda pasada: autoasociar archivos pendientes cuando hay coincidencia inequívoca
  return archivosActualizados.map((archivo) => {
    if (archivo.requisitoId && asignados.has(archivo.requisitoId)) {
      return archivo;
    }

    let reqEncontrado: RequisitoDocumental | undefined;

    if (!reqEncontrado && archivo.clasificacion === 'ANEXO') {
      reqEncontrado = detalle.anexos.find((r) => !asignados.has(r.id));
    }

    if (reqEncontrado) {
      asignados.add(reqEncontrado.id);
      const tipo = reqEncontrado.tipos.length === 1 ? reqEncontrado.tipos[0] : undefined;
      return {
        ...archivo,
        requisitoId: reqEncontrado.id,
        clasificacion: reqEncontrado.clasificacion,
        tipoDocumentalId: tipo?.id ?? archivo.tipoDocumentalId,
        tipoDocumentalCodigo: tipo?.codigo ?? archivo.tipoDocumentalCodigo,
      };
    }

    return archivo;
  });
}

export function evaluarRequisitosTramite(
  detalle: DocumentacionTramite,
  archivos: ArchivoTramite[]
): EvaluacionRequisito[] {
  const todos = [...detalle.requisitos, ...detalle.anexos];

  return todos.map((r) => {
    const adjuntos = archivos.filter((a) => a.requisitoId === r.id);
    const archivo = adjuntos[0];
    const esDni = esRequisitoDni(r);
    const formatosEfectivos = esDni
      ? ['application/pdf', 'image/jpeg', 'image/png']
      : r.formatosAdmitidos;

    if (!archivo) {
      return {
        id: r.id,
        codigo: r.codigo,
        nombre: r.nombre,
        obligatorio: r.obligatorio,
        clasificacion: r.clasificacion,
        estado: 'PENDIENTE',
        archivosAsociados: [],
      };
    }

    for (const adj of adjuntos) {
      const integridad = verificarIntegridadArchivo(adj, formatosEfectivos);
      if (!integridad.valido) {
        return {
          id: r.id,
          codigo: r.codigo,
          nombre: r.nombre,
          obligatorio: r.obligatorio,
          clasificacion: r.clasificacion,
          estado: 'OBSERVADO',
          archivoAsociado: adj,
          archivosAsociados: adjuntos,
          motivoObservacion: integridad.motivo,
        };
      }
      if (adj.clasificacion !== r.clasificacion) {
        return {
          id: r.id,
          codigo: r.codigo,
          nombre: r.nombre,
          obligatorio: r.obligatorio,
          clasificacion: r.clasificacion,
          estado: 'OBSERVADO',
          archivoAsociado: adj,
          archivosAsociados: adjuntos,
          motivoObservacion: `La clasificación '${adj.clasificacion}' no coincide con la exigida '${r.clasificacion}'.`,
        };
      }
    }

    // Validación inteligente de DNI: permite 1 PDF con ambas caras O 2 archivos (cara frontal y cara posterior)
    if (esDni && r.obligatorio) {
      const tieneFrontal = adjuntos.some((a) => a.caraDocumento === 'FRONTAL');
      const tienePosterior = adjuntos.some((a) => a.caraDocumento === 'POSTERIOR');
      const tieneUnPdfAmbas =
        adjuntos.length === 1 &&
        (adjuntos[0].caraDocumento === 'AMBAS_CARAS' ||
          (!adjuntos[0].caraDocumento && adjuntos[0].nombre.toLowerCase().endsWith('.pdf')));
      const tieneDosArchivos = adjuntos.length >= 2 && (!tieneFrontal && !tienePosterior ? true : tieneFrontal && tienePosterior);

      if (!tieneUnPdfAmbas && !tieneDosArchivos) {
        const faltaCara =
          tieneFrontal && !tienePosterior
            ? 'Falta adjuntar la cara posterior de tu DNI.'
            : !tieneFrontal && tienePosterior
              ? 'Falta adjuntar la cara frontal de tu DNI.'
              : 'Debes adjuntar ambas caras de tu DNI (un archivo PDF con ambas caras o dos archivos: cara frontal y cara posterior).';
        return {
          id: r.id,
          codigo: r.codigo,
          nombre: r.nombre,
          obligatorio: r.obligatorio,
          clasificacion: r.clasificacion,
          estado: 'OBSERVADO',
          archivoAsociado: archivo,
          archivosAsociados: adjuntos,
          motivoObservacion: faltaCara,
        };
      }
    }

    if (r.tipos.some((t) => t.condicion !== null)) {
      return {
        id: r.id,
        codigo: r.codigo,
        nombre: r.nombre,
        obligatorio: r.obligatorio,
        clasificacion: r.clasificacion,
        estado: 'OBSERVADO',
        archivoAsociado: archivo,
        archivosAsociados: adjuntos,
        motivoObservacion: `La condición documental de ${r.nombre} requiere validación institucional.`,
      };
    }

    return {
      id: r.id,
      codigo: r.codigo,
      nombre: r.nombre,
      obligatorio: r.obligatorio,
      clasificacion: r.clasificacion,
      estado: 'PRESENTADO',
      archivoAsociado: archivo,
      archivosAsociados: adjuntos,
    };
  });
}

export function validarAdjuntosRequisitos(detalle: DocumentacionTramite, archivos: ArchivoTramite[]): string | null {
  const detalleDigital = sinRequisitoFut(detalle);
  const archivosEfectivos = autoAsociarArchivosRequisitos(detalleDigital, archivos);
  const requisitos = [...detalleDigital.requisitos, ...detalleDigital.anexos];
  for (const archivo of archivosEfectivos) {
    if (archivo.clasificacion !== 'EXPEDIENTE' && archivo.clasificacion !== 'ANEXO') {
      return `El archivo ${archivo.nombre} no pudo asociarse correctamente. Elimínalo y vuelve a adjuntarlo.`;
    }
    const r = requisitos.find((req) => req.id === archivo.requisitoId);
    if (archivo.requisitoId && (!r || r.clasificacion !== archivo.clasificacion)) {
      return `Revise el requisito asociado a ${archivo.nombre}.`;
    }
  }

  const evaluaciones = evaluarRequisitosTramite(detalleDigital, archivosEfectivos);

  const observados = evaluaciones.filter((e) => e.estado === 'OBSERVADO');
  if (observados.length > 0) {
    const primero = observados[0];
    return primero.motivoObservacion ?? `Revisa el documento adjunto para ${primero.nombre}.`;
  }

  const faltantes = evaluaciones.filter((e) => e.obligatorio && e.estado === 'PENDIENTE');
  if (faltantes.length > 0) {
    const soloDni = faltantes.length === 1 && esRequisitoDni(faltantes[0]);
    if (soloDni) {
      return 'Debes adjuntar ambas caras de tu DNI (un PDF con ambas caras o dos archivos: cara frontal y cara posterior).';
    }
    return `Faltan documentos obligatorios por adjuntar: ${faltantes.map((r) => r.nombre).join('; ')}.`;
  }

  return null;
}
