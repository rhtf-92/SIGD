import crypto from 'node:crypto';
import { a4GeneratorService } from '../docucore/a4Generator.service.js';
import { formatearFechaHoraPeru } from '../../shared/utils/fechaPeru.js';
type BloqueResolucion = Parameters<typeof a4GeneratorService.generar>[0]['bloques'][number];
import { cargarInsigniaSuizaPng, sanitizarTextoPdfWinAnsi } from './futPdf.service.js';

export const CARGO_RECEPCION_PLANTILLA_VERSION = 'CARGO-RECEPCION-IESTP-SUIZA-2026-V1';

export interface DatosCargoRecepcionPdf {
  numeroCargo: string;
  cut: string;
  numeroExpediente: string;
  solicitanteNombre: string;
  solicitanteDocumento?: string | null;
  procedimientoCodigo?: string | null;
  procedimientoNombre: string;
  fechaHoraRecepcion: Date;
  operadorNombreCompleto: string;
  operadorCargo: string;
  areaAtencionNombre: string;
  estadoRecepcion: string;
  canalRecepcion: string;
  observaciones?: string | null;
  esDemo?: boolean;
}

export interface ResultadoCargoRecepcionPdf {
  bytes: Buffer;
  sha256: string;
  paginas: number;
  tamanoBytes: number;
  plantillaVersion: string;
}

function formatearFechaLima(fecha: Date | string): string {
  const formateada = formatearFechaHoraPeru(fecha);
  return formateada === '—' ? String(fecha) : formateada;
}

/**
 * Genera el PDF A4 independiente del Cargo de Recepción Formal de Mesa de Partes:
 * - Insignia oficial del IESTP Público «Suiza».
 * - CUT, número de expediente, solicitante, procedimiento, fecha/hora de recepción.
 * - Nombre completo, cargo institucional y área de atención del operador autenticado.
 * - Estado de recepción.
 * - Sin firmas ni sellos inventados.
 */
export async function generarCargoRecepcionPdfInstitucional(
  datos: DatosCargoRecepcionPdf,
): Promise<ResultadoCargoRecepcionPdf> {
  const s = sanitizarTextoPdfWinAnsi;
  const logoPngBytes = cargarInsigniaSuizaPng();
  const fechaTxt = formatearFechaLima(datos.fechaHoraRecepcion);

  const bloques: BloqueResolucion[] = [];

  if (datos.esDemo) {
    bloques.push({
      tipo: 'parrafo',
      texto: 'DOCUMENTO DE DEMOSTRACION - SIN VALIDEZ LEGAL (GENERADO EN ENTORNO DE PRUEBAS SIGD RENATO)',
      estilo: 'negrita',
      alineacion: 'centro',
      cuerpo: 9.5,
      espacioAntes: 2,
      espacioDespues: 8,
    });
  }

  bloques.push({
    tipo: 'parrafo',
    texto:
      'Por medio del presente documento, Mesa de Partes del Instituto de Educación Superior Tecnológico Público "Suiza" deja constancia de la recepción formal del expediente administrativo que se detalla a continuación:',
    alineacion: 'justificado',
    cuerpo: 10,
    espacioAntes: 2,
    espacioDespues: 8,
  });

  const procTexto = datos.procedimientoCodigo
    ? `${datos.procedimientoCodigo} - ${datos.procedimientoNombre}`
    : datos.procedimientoNombre;

  const filasExpediente: string[][] = [
    ['N.° de Cargo de Recepción', s(datos.numeroCargo)],
    ['Código Único de Trámite (CUT)', s(datos.cut)],
    ['N.° de Expediente', s(datos.numeroExpediente)],
    ['Solicitante', s(datos.solicitanteNombre)],
  ];
  if (datos.solicitanteDocumento?.trim()) {
    filasExpediente.push(['Documento de Identidad', s(datos.solicitanteDocumento.trim())]);
  }
  filasExpediente.push(
    ['Procedimiento Solicitado', s(procTexto)],
    ['Fecha y Hora de Recepción', s(`${fechaTxt} (Hora oficial Perú)`)],
    ['Canal de Atención', s(datos.canalRecepcion === 'MESA_PRESENCIAL' ? 'Ventanilla Presencial' : 'Mesa de Partes Virtual')],
    ['Estado de Recepción', s(datos.estadoRecepcion)],
  );

  bloques.push({
    tipo: 'tabla',
    columnas: ['I. DATOS DEL EXPEDIENTE RECEPCIONADO', 'DETALLE'],
    filas: filasExpediente,
    anchosRelativos: [0.38, 0.62],
    cuerpo: 9.5,
    espacioDespues: 10,
  });

  bloques.push({
    tipo: 'tabla',
    columnas: ['II. RESPONSABLE DE LA RECEPCIÓN EN MESA DE PARTES', 'IDENTIFICACIÓN INSTITUCIONAL'],
    filas: [
      ['Operador que Atendió el FUT', s(datos.operadorNombreCompleto)],
      ['Cargo Institucional', s(datos.operadorCargo)],
      ['Área de Atención', s(datos.areaAtencionNombre)],
    ],
    anchosRelativos: [0.38, 0.62],
    cuerpo: 9.5,
    espacioDespues: 10,
  });

  if (datos.observaciones?.trim()) {
    bloques.push(
      {
        tipo: 'encabezado',
        nivel: 2,
        texto: 'III. OBSERVACIONES DE RECEPCIÓN',
        espacioAntes: 4,
        espacioDespues: 4,
      },
      {
        tipo: 'parrafo',
        texto: s(datos.observaciones.trim()),
        alineacion: 'justificado',
        cuerpo: 9.5,
        espacioDespues: 8,
      },
    );
  }

  bloques.push({
    tipo: 'parrafo',
    texto: s(
      'Nota: Este cargo acredita únicamente la recepción formal del expediente en Mesa de Partes y la identificación del operador que lo atendió. No constituye comprobante de pago ni resolución del procedimiento.',
    ),
    estilo: 'cursiva',
    alineacion: 'justificado',
    cuerpo: 8.8,
    espacioAntes: 6,
    espacioDespues: 4,
  });

  const generado = await a4GeneratorService.generar(
    {
      titulo: 'CARGO DE RECEPCIÓN FORMAL DE EXPEDIENTE',
      subtitulo: s(
        datos.esDemo
          ? `DEMOSTRACION SIN VALIDEZ LEGAL | ${datos.numeroCargo} - CUT: ${datos.cut}`
          : `${datos.numeroCargo} - CUT: ${datos.cut}`,
      ),
      bloques,
    },
    {
      membrete: {
        institucion: 'INSTITUTO DE EDUCACIÓN SUPERIOR TECNOLÓGICO PÚBLICO "SUIZA"',
        unidad: 'MESA DE PARTES - SISTEMA INTEGRAL DE GESTIÓN DOCUMENTARIA (SIGD)',
        direccion: 'Av. Centenario Km. 3.500 - Pucallpa, Ucayali, Perú',
        tipoDocumento: 'CARGO DE RECEPCIÓN',
        numeroDocumento: s(datos.numeroCargo),
        correlativo: s(datos.numeroCargo),
        sigla: s(`IESTP SUIZA | ${datos.numeroCargo}`),
        pieNota: s(
          datos.esDemo
            ? `DEMOSTRACION SIN VALIDEZ LEGAL - Cargo de Recepción ${datos.numeroCargo} (${datos.cut}).`
            : `Constancia electrónica de recepción formal emitida por Mesa de Partes (${datos.cut}).`,
        ),
        ...(logoPngBytes ? { logoPngBytes } : {}),
      },
    },
  );

  const bytes = Buffer.from(generado.bytes);
  const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');

  return {
    bytes,
    sha256,
    paginas: generado.paginas,
    tamanoBytes: bytes.byteLength,
    plantillaVersion: CARGO_RECEPCION_PLANTILLA_VERSION,
  };
}
