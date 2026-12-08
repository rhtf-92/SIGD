import crypto from 'node:crypto';
import path from 'node:path';
import type { Pool, PoolClient } from 'pg';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import {
  ConflictError,
  DomainError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../../shared/domain/errors/index.js';
import { secretoJwt } from '../../core/auth/jwt.service.js';
import { obtenerConfiguracionS3 } from '../../config/s3.config.js';
import { EntregaExternaService } from './entregaExterna.service.js';
import { TupaRequisitosService, type DtoProgresoRequisitosExpediente } from './tupaRequisitos.service.js';
import { bloquearExpedienteRutaDoc } from '../rutadoc/rutadoc.lock.js';
import { subsanarExpediente } from '../rutadoc/derivaciones.service.js';
import {
  ExpedienteObservacionService,
  type DocumentoSubsanacionRef,
  type DtoExpedienteObservacion,
} from '../rutadoc/expedienteObservacion.service.js';

export interface ClaimsSubsanacionCiudadana {
  sub: string;
  typ: 'subsanacion_ciudadana';
  expedienteId: string;
  personaId: string;
  cut: string;
  verificacionId: string;
  correoVerificado: string;
  iat: number;
  exp: number;
}

export interface ArchivoSubsanacionInput {
  nombreArchivo: string;
  contenidoBase64: string;
  idRequisito?: string | null;
}

export interface RequisitoSubsanacionInput {
  idRequisito: string;
  evidenciaPreviaId?: string | null;
  observacion?: string | null;
  datosDeclaracion?: Record<string, unknown> | null;
}

export interface RegistrarSubsanacionCiudadanaInput {
  expedienteId: string;
  personaId: string;
  usuarioId?: string | null;
  canalSubsanacion: 'CUENTA_AUTENTICADA' | 'CONSULTA_VERIFICADA_OTP' | 'VENTANILLA_MESA_PARTES';
  textoRespuesta: string;
  documentosAdjuntos?: ArchivoSubsanacionInput[];
  subsanacionesRequisitos?: RequisitoSubsanacionInput[];
}

export interface DtoRequisitoObservadoDetalle {
  idRequisito: string;
  nombre: string;
  descripcion: string | null;
  tipoRequisito: string;
  obligatorio: boolean;
  requiereArchivo: boolean;
  estadoActualRequisito: string;
  evidenciaPreviaId: string | null;
  documentoPrevioNombre: string | null;
}

export interface DtoObservacionActualCiudadana {
  expedienteId: string;
  cut: string;
  asunto: string;
  estadoExpediente: string;
  puedeSubsanar: boolean;
  motivoBloqueo: string | null;
  requiereDocumentoAdjunto: boolean;
  permiteSoloTexto: boolean;
  observacionActual: (DtoExpedienteObservacion & {
    requisitosAfectadosDetalle: DtoRequisitoObservadoDetalle[];
  }) | null;
  historialObservaciones: DtoExpedienteObservacion[];
  progresoRequisitos: DtoProgresoRequisitosExpediente | null;
}

export interface ResultadoSubsanacionCiudadana {
  ok: true;
  estado: 'SUBSANADO';
  estadoRutaDoc: 'SUBSANADO';
  expedienteId: string;
  cut: string;
  movimientoId: string;
  areaCustodiaId: string | null;
  numeroConstancia: string;
  fechaSubsanacion: string;
  canalSubsanacion: string;
  motivoSubsanacion: string;
  documentosAdjuntos: DocumentoSubsanacionRef[];
  constancia: {
    numeroConstancia: string;
    cut: string;
    fechaHora: string;
    estadoResultante: 'SUBSANADO';
    canal: string;
    cantidadAdjuntos: number;
    hashIntegridad: string;
  };
}

const MAX_BYTES_PDF = 10 * 1024 * 1024;
const MAX_ADJUNTOS_SUBSANACION = 5;
const TIPOS_REQUISITO_SIN_ARCHIVO = new Set([
  'DECLARATIVO',
  'DECLARACION',
  'FINANCIERO',
  'DATO_INTERNO',
  'GENERADO_INSTITUCION',
  'INTERNO',
]);

function base64url(datos: Buffer | string): string {
  return Buffer.from(datos).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64url(texto: string): Buffer {
  const normalizado = texto.replace(/-/g, '+').replace(/_/g, '/');
  const relleno = normalizado.length % 4 === 0 ? '' : '='.repeat(4 - (normalizado.length % 4));
  return Buffer.from(normalizado + relleno, 'base64');
}

function normalizarDocumento(doc: string): string {
  return doc.trim().replace(/[-\s]/g, '').toLowerCase();
}

export function firmarTokenSubsanacionCiudadana(
  datos: Omit<ClaimsSubsanacionCiudadana, 'sub' | 'typ' | 'iat' | 'exp'>,
  opciones: { expiraSegundos?: number; ahoraMs?: number; secreto?: string } = {},
): string {
  const ahora = Math.floor((opciones.ahoraMs ?? Date.now()) / 1000);
  const claims: ClaimsSubsanacionCiudadana = {
    sub: datos.personaId,
    typ: 'subsanacion_ciudadana',
    expedienteId: datos.expedienteId,
    personaId: datos.personaId,
    cut: datos.cut,
    verificacionId: datos.verificacionId,
    correoVerificado: datos.correoVerificado,
    iat: ahora,
    exp: ahora + (opciones.expiraSegundos ?? 3600),
  };

  const encabezado = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const cuerpo = base64url(JSON.stringify(claims));
  const firma = crypto
    .createHmac('sha256', opciones.secreto ?? secretoJwt())
    .update(`${encabezado}.${cuerpo}`)
    .digest('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

  return `${encabezado}.${cuerpo}.${firma}`;
}

export function verificarTokenSubsanacionCiudadana(
  token: string,
  opciones: { ahoraMs?: number; secreto?: string } = {},
): ClaimsSubsanacionCiudadana {
  const partes = token.trim().split('.');
  if (partes.length !== 3 || !partes.every((p) => /^[A-Za-z0-9_-]+$/.test(p))) {
    throw new UnauthorizedError({ detail: 'Token de subsanación mal formado.' });
  }

  const [encabezadoCrudo, cuerpoCrudo, firma] = partes;
  const esperado = crypto
    .createHmac('sha256', opciones.secreto ?? secretoJwt())
    .update(`${encabezadoCrudo}.${cuerpoCrudo}`)
    .digest('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

  const firmaRecibida = Buffer.from(firma);
  const firmaEsperada = Buffer.from(esperado);
  if (
    firmaRecibida.length !== firmaEsperada.length ||
    !crypto.timingSafeEqual(firmaRecibida, firmaEsperada)
  ) {
    throw new UnauthorizedError({ detail: 'Firma inválida del token de subsanación.' });
  }

  let claims: ClaimsSubsanacionCiudadana;
  try {
    claims = JSON.parse(fromBase64url(cuerpoCrudo).toString('utf8')) as ClaimsSubsanacionCiudadana;
  } catch {
    throw new UnauthorizedError({ detail: 'Carga útil inválida en el token de subsanación.' });
  }

  const ahora = Math.floor((opciones.ahoraMs ?? Date.now()) / 1000);
  if (
    claims.typ !== 'subsanacion_ciudadana' ||
    !claims.expedienteId ||
    !claims.personaId ||
    typeof claims.exp !== 'number' ||
    claims.exp <= ahora
  ) {
    throw new UnauthorizedError({ detail: 'El acceso temporal para subsanación ha expirado o es inválido.' });
  }

  return claims;
}

export async function generarConstanciaSubsanacionPdf(datos: {
  numeroConstancia: string;
  cut: string;
  asunto: string;
  fechaSubsanacionIso: string;
  canalSubsanacion: string;
  areaReceptora: string;
  motivoObservacion: string;
  motivoSubsanacion: string;
  documentos: DocumentoSubsanacionRef[];
  hashIntegridad: string;
}): Promise<Buffer> {
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([595.28, 841.89]);
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const drawText = (texto: string, x: number, y: number, size = 10, isBold = false) => {
    page.drawText(texto, {
      x,
      y,
      size,
      font: isBold ? bold : font,
      color: rgb(0.08, 0.08, 0.08),
    });
  };

  let y = 785;
  drawText('INSTITUTO DE EDUCACION SUPERIOR TECNOLOGICO PUBLICO "SUIZA"', 50, y, 11, true);
  y -= 18;
  drawText('CONSTANCIA ELECTRONICA DE SUBSANACION DE EXPEDIENTE', 50, y, 13, true);
  y -= 10;
  page.drawLine({ start: { x: 50, y }, end: { x: 545, y }, thickness: 1, color: rgb(0.15, 0.15, 0.15) });
  y -= 24;

  const campos: Array<[string, string]> = [
    ['Numero de Constancia:', datos.numeroConstancia],
    ['Codigo Unico de Tramite (CUT):', datos.cut],
    ['Asunto:', datos.asunto.slice(0, 80)],
    ['Fecha y hora de registro:', new Date(datos.fechaSubsanacionIso).toLocaleString('es-PE')],
    ['Canal de presentacion:', datos.canalSubsanacion],
    ['Unidad que emitio observacion:', datos.areaReceptora],
    ['Estado resultante:', 'SUBSANADO (Pendiente de revision institucional)'],
  ];

  for (const [etiqueta, valor] of campos) {
    drawText(etiqueta, 50, y, 9.5, true);
    drawText(valor, 230, y, 9.5, false);
    y -= 18;
  }

  y -= 8;
  drawText('Observacion atendida:', 50, y, 10, true);
  y -= 14;
  drawText(datos.motivoObservacion.replace(/\s+/g, ' ').slice(0, 180), 50, y, 9.5, false);
  y -= 24;

  drawText('Respuesta / descargo presentado por el administrado:', 50, y, 10, true);
  y -= 14;
  drawText(datos.motivoSubsanacion.replace(/\s+/g, ' ').slice(0, 180), 50, y, 9.5, false);
  y -= 24;

  drawText(`Documentos adjuntos presentados (${datos.documentos.length}):`, 50, y, 10, true);
  y -= 14;
  if (datos.documentos.length === 0) {
    drawText('- Respuesta textual sin archivos PDF adjuntos.', 60, y, 9.5, false);
    y -= 16;
  } else {
    for (const doc of datos.documentos.slice(0, 10)) {
      drawText(
        `- ${doc.nombreArchivo} (${Math.max(1, Math.round(doc.tamanoBytes / 1024))} KB, SHA-256: ${doc.sha256.slice(0, 16)}...)`,
        60,
        y,
        9,
        false,
      );
      y -= 15;
    }
  }

  y -= 14;
  drawText(`Huella de integridad SHA-256: ${datos.hashIntegridad}`, 50, y, 8.5, false);
  y -= 14;
  drawText('Documento emitido automaticamente por el SIGD - IESTP Suiza conforme al TUO de la Ley N° 27444.', 50, y, 8, false);

  const bytes = await pdfDoc.save();
  return Buffer.from(bytes);
}

export class SubsanacionCiudadanaService {
  private readonly obsService: ExpedienteObservacionService;
  private readonly reqService: TupaRequisitosService;

  constructor(
    private readonly pool: Pool,
    private readonly s3Client?: S3Client,
    private readonly entregaExternaService?: EntregaExternaService,
  ) {
    this.obsService = new ExpedienteObservacionService(pool);
    this.reqService = new TupaRequisitosService(pool);
  }

  private obtenerEntregaService(): EntregaExternaService {
    return this.entregaExternaService ?? new EntregaExternaService(this.pool, undefined, this.s3Client);
  }

  private async validarExpedientePublicoYCorreo(params: {
    cut: string;
    numeroDocumento: string;
    correo: string;
  }): Promise<{
    expedienteId: string;
    cut: string;
    solicitanteId: string;
    numeroDocumentoRegistrado: string;
    estadoActual: string;
    correoRegistrado: string | null;
  }> {
    const cutNorm = params.cut.trim().toUpperCase();
    const docIngresado = normalizarDocumento(params.numeroDocumento);
    const correoIngresado = params.correo.trim().toLowerCase();

    const res = await this.pool.query<{
      expediente_id: string;
      codigo_expediente: string;
      solicitante_id: string;
      numero_documento: string | null;
      estado_actual: string;
      correo_registrado: string | null;
      tiene_observaciones: boolean;
    }>(
      `SELECT e.expediente_id::text,
              e.codigo_expediente,
              e.solicitante_id::text,
              p.id_documento AS numero_documento,
              COALESCE(u.estado_nuevo, e.estado) AS estado_actual,
              COALESCE(cfg.correo_destino, cu.correo, pn.correo) AS correo_registrado,
              EXISTS (
                SELECT 1 FROM sigd_rut.expediente_observacion eo
                 WHERE eo.expediente_id = e.expediente_id
              ) AS tiene_observaciones
         FROM sigd_tra.expediente e
         JOIN sigd_auth.persona p ON p.id_persona = e.solicitante_id
    LEFT JOIN sigd_rut.estado_actual_expediente u ON u.expediente_id = e.expediente_id
    LEFT JOIN sigd_tra.expediente_entrega_configuracion cfg ON cfg.expediente_id = e.expediente_id
    LEFT JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = e.id_usuario_creador AND cu.activo = true
    LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = e.solicitante_id
        WHERE UPPER(e.codigo_expediente) = $1
        LIMIT 1`,
      [cutNorm],
    );

    const row = res.rows[0];
    const docRegistrado = normalizarDocumento(row?.numero_documento ?? '');
    const correoRegistrado = row?.correo_registrado ? row.correo_registrado.trim().toLowerCase() : null;
    const tieneEstadoSubsanable = Boolean(
      row && (row.tiene_observaciones || row.estado_actual === 'OBSERVADO' || row.estado_actual === 'SUBSANADO'),
    );

    // Respuesta homogénea fail-closed (404 genérico) para impedir enumeración de CUT, DNI, correo o estado
    if (
      !row ||
      !docRegistrado ||
      docRegistrado !== docIngresado ||
      !correoRegistrado ||
      correoRegistrado !== correoIngresado ||
      !tieneEstadoSubsanable
    ) {
      throw new NotFoundError({
        message: 'No fue posible validar el acceso con los datos proporcionados.',
        detail: 'Verifique los datos ingresados o comuníquese con Mesa de Partes.',
      });
    }

    return {
      expedienteId: row.expediente_id,
      cut: row.codigo_expediente,
      solicitanteId: row.solicitante_id,
      numeroDocumentoRegistrado: row.numero_documento!,
      estadoActual: row.estado_actual,
      correoRegistrado,
    };
  }

  async solicitarAccesoSubsanacionPublica(params: {
    cut: string;
    numeroDocumento: string;
    correo: string;
  }) {
    const exp = await this.validarExpedientePublicoYCorreo(params);
    const otp = await this.obtenerEntregaService().solicitarVerificacionCorreo({
      correo: params.correo.trim().toLowerCase(),
      documentoIdentidad: exp.numeroDocumentoRegistrado,
    });
    // No exponer expedienteId, estadoActual ni metadatos del expediente antes de confirmar el OTP
    return otp;
  }

  async confirmarAccesoSubsanacionPublica(params: {
    cut: string;
    numeroDocumento: string;
    correo: string;
    verificacionId: string;
    codigo: string;
  }) {
    const exp = await this.validarExpedientePublicoYCorreo(params);
    const verif = await this.obtenerEntregaService().confirmarVerificacionCorreo({
      verificacionId: params.verificacionId,
      correo: params.correo.trim().toLowerCase(),
      documentoIdentidad: exp.numeroDocumentoRegistrado,
      codigo: params.codigo,
    });

    const tokenSubsanacion = firmarTokenSubsanacionCiudadana({
      expedienteId: exp.expedienteId,
      personaId: exp.solicitanteId,
      cut: exp.cut,
      verificacionId: verif.verificacionId,
      correoVerificado: verif.correo,
    });

    return {
      verificado: true as const,
      expedienteId: exp.expedienteId,
      cut: exp.cut,
      estadoActual: exp.estadoActual,
      correo: verif.correo,
      tokenSubsanacion,
      expiraEnMinutos: 60,
    };
  }

  async obtenerDetalleObservacion(expedienteId: string): Promise<DtoObservacionActualCiudadana> {
    const expRes = await this.pool.query<{
      expediente_id: string;
      codigo_expediente: string;
      asunto: string;
      estado_actual: string;
      area_actual_id: string | null;
      area_actual_nombre: string | null;
    }>(
      `SELECT e.expediente_id::text,
              e.codigo_expediente,
              COALESCE(tr.asunto, td.nombre, 'Trámite TUPA') AS asunto,
              CASE WHEN e.estado = 'PENDIENTE_PAGO' THEN 'PENDIENTE_PAGO' ELSE COALESCE(u.estado_nuevo, e.estado, 'REGISTRADO') END AS estado_actual,
              COALESCE(u.area_actual_id, e.area_destino_id::text) AS area_actual_id,
              a.nombre AS area_actual_nombre
         FROM sigd_tra.expediente e
    LEFT JOIN sigd_tra.tramite tr ON tr.expediente_id = e.expediente_id
    LEFT JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = e.tipo_documental_id
    LEFT JOIN sigd_rut.estado_actual_expediente u ON u.expediente_id = e.expediente_id
    LEFT JOIN sigd_org.area a ON a.area_id::text = COALESCE(u.area_actual_id, e.area_destino_id::text)
        WHERE e.expediente_id = $1::uuid
        LIMIT 1`,
      [expedienteId],
    );

    const exp = expRes.rows[0];
    if (!exp) {
      throw new NotFoundError({
        message: 'Expediente no encontrado.',
        detail: `No existe expediente ${expedienteId}.`,
      });
    }

    const historialObservaciones = await this.obsService.listarObservacionesPorExpediente(expedienteId).catch(() => []);

    let progresoRequisitos: DtoProgresoRequisitosExpediente | null = null;
    try {
      progresoRequisitos = await this.reqService.obtenerProgresoExpediente(expedienteId);
    } catch {
      progresoRequisitos = null;
    }

    const obsActiva =
      [...historialObservaciones].reverse().find((o) => o.estadoObservacion === 'OBSERVADO') ??
      historialObservaciones[historialObservaciones.length - 1] ??
      null;

    let observacionActual: DtoObservacionActualCiudadana['observacionActual'] = null;
    if (obsActiva) {
      const reqMap = new Map(
        (progresoRequisitos?.requisitos ?? []).map((r) => [r.idRequisito, r]),
      );
      const idsAfectados = new Set<string>(obsActiva.requisitosAfectados ?? []);
      // También incluir requisitos con estado OBSERVADO en progresoRequisitos
      for (const r of progresoRequisitos?.requisitos ?? []) {
        if (r.estado === 'OBSERVADO') {
          idsAfectados.add(r.idRequisito);
        }
      }

      const requisitosAfectadosDetalle: DtoRequisitoObservadoDetalle[] = Array.from(idsAfectados)
        .map((idReq): DtoRequisitoObservadoDetalle | null => {
          const req = reqMap.get(idReq);
          if (!req) return null;
          const tipo = String(req.tipoRequisito ?? 'DOCUMENTAL').toUpperCase();
          const requiereArchivo = !TIPOS_REQUISITO_SIN_ARCHIVO.has(tipo);
          const ultimaEvid = req.evidencias[req.evidencias.length - 1] ?? null;
          return {
            idRequisito: req.idRequisito,
            nombre: req.nombre,
            descripcion: req.descripcion ?? null,
            tipoRequisito: tipo,
            obligatorio: req.obligatorio,
            requiereArchivo,
            estadoActualRequisito: String(req.estado),
            evidenciaPreviaId: ultimaEvid?.idEvidencia ?? null,
            documentoPrevioNombre: ultimaEvid?.documento?.nombreArchivo ?? null,
          };
        })
        .filter((x): x is DtoRequisitoObservadoDetalle => x !== null);

      observacionActual = {
        ...obsActiva,
        requisitosAfectadosDetalle,
      };
    } else if (exp.estado_actual === 'OBSERVADO') {
      // Fallback defensivo si el expediente pasó a OBSERVADO en movimiento_tramite sin fila previa en expediente_observacion
      const movRes = await this.pool.query<{ id_movimiento: string; datos: any; fecha_hora: Date }>(
        `SELECT id_movimiento::text, datos, fecha_hora
           FROM sigd_rut.movimiento_tramite
          WHERE expediente_id = $1::uuid
            AND estado_nuevo = 'OBSERVADO'
          ORDER BY secuencia DESC
          LIMIT 1`,
        [expedienteId],
      );
      const mov = movRes.rows[0];
      if (mov) {
        observacionActual = {
          idObservacion: mov.id_movimiento,
          expedienteId: exp.expediente_id,
          numeroObservacion: 1,
          estadoObservacion: 'OBSERVADO',
          estadoAnteriorExpediente: 'EN_REVISION',
          motivo: String(mov.datos?.motivo ?? mov.datos?.detalle ?? 'Expediente observado por revisión institucional.'),
          observadoPorPersonaId: '',
          observadoPorUsuarioId: '',
          areaObservacionId: exp.area_actual_id ?? '',
          areaObservacionNombre: exp.area_actual_nombre ?? 'Área Evaluadora',
          areaObservacionCodigo: null,
          idMovimientoObservacion: mov.id_movimiento,
          requisitosAfectados: Array.isArray(mov.datos?.requisitosAfectados) ? mov.datos.requisitosAfectados : [],
          subsanadoEn: null,
          subsanadoPorPersonaId: null,
          subsanadoPorUsuarioId: null,
          motivoSubsanacion: null,
          idMovimientoSubsanacion: null,
          numeroConstancia: null,
          canalSubsanacion: null,
          documentosSubsanacion: [],
          fechaLimiteSubsanacion: null,
          creadoEn: mov.fecha_hora instanceof Date ? mov.fecha_hora.toISOString() : String(mov.fecha_hora),
          requisitosAfectadosDetalle: [],
        };
      }
    }

    const puedeSubsanar = exp.estado_actual === 'OBSERVADO';
    const motivoBloqueo =
      exp.estado_actual === 'SUBSANADO'
        ? 'La subsanación ya fue presentada y se encuentra pendiente de revisión por la unidad competente.'
        : exp.estado_actual !== 'OBSERVADO'
          ? `El expediente en estado ${exp.estado_actual} no admite nuevas subsanaciones.`
          : null;

    const requiereDocumentoAdjunto = Boolean(
      observacionActual?.requisitosAfectadosDetalle.some((r) => r.requiereArchivo),
    );
    const permiteSoloTexto = !requiereDocumentoAdjunto;

    return {
      expedienteId: exp.expediente_id,
      cut: exp.codigo_expediente,
      asunto: exp.asunto,
      estadoExpediente: exp.estado_actual,
      puedeSubsanar,
      motivoBloqueo,
      requiereDocumentoAdjunto,
      permiteSoloTexto,
      observacionActual,
      historialObservaciones,
      progresoRequisitos,
    };
  }

  private async validarYPrepararPdfs(adjuntos: ArchivoSubsanacionInput[]): Promise<Array<{
    nombreSeguro: string;
    buffer: Buffer;
    sha256: string;
    folios: number;
    idRequisito: string | null;
  }>> {
    if (adjuntos.length > MAX_ADJUNTOS_SUBSANACION) {
      throw new ValidationError({
        message: `Se permite adjuntar como máximo ${MAX_ADJUNTOS_SUBSANACION} archivos PDF por subsanación.`,
        invalidParams: [{ name: 'documentosAdjuntos', reason: 'Se excedió la cantidad máxima de archivos.' }],
      });
    }

    const preparados: Array<{
      nombreSeguro: string;
      buffer: Buffer;
      sha256: string;
      folios: number;
      idRequisito: string | null;
    }> = [];

    for (const adj of adjuntos) {
      const base64Limpio = adj.contenidoBase64.replace(/^data:application\/pdf;base64,/i, '').trim();
      const buffer = Buffer.from(base64Limpio, 'base64');

      if (buffer.length === 0 || buffer.length > MAX_BYTES_PDF) {
        throw new ValidationError({
          message: `El archivo "${adj.nombreArchivo}" excede el tamaño permitido (1B - 10 MB) o está vacío.`,
          invalidParams: [{ name: 'documentosAdjuntos', reason: 'Tamaño de archivo PDF inválido.' }],
        });
      }

      if (buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
        throw new ValidationError({
          message: `El archivo "${adj.nombreArchivo}" no tiene firma PDF auténtica (%PDF-). Solo se aceptan PDFs válidos.`,
          invalidParams: [{ name: 'documentosAdjuntos', reason: 'Cabecera mágica %PDF- inválida.' }],
        });
      }

      const pdfDoc = await PDFDocument.load(buffer, { ignoreEncryption: true }).catch(() => {
        throw new ValidationError({
          message: `El archivo "${adj.nombreArchivo}" está dañado o no es un PDF legible.`,
          invalidParams: [{ name: 'documentosAdjuntos', reason: 'PDF corrupto o ilegible.' }],
        });
      });

      const folios = Math.max(1, pdfDoc.getPageCount());
      const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
      const nombreBase = path.basename(adj.nombreArchivo).replace(/[^a-zA-Z0-9._-]/g, '_');
      const nombreSeguro = nombreBase.toLowerCase().endsWith('.pdf') ? nombreBase : `${nombreBase}.pdf`;

      preparados.push({
        nombreSeguro,
        buffer,
        sha256,
        folios,
        idRequisito: adj.idRequisito ?? null,
      });
    }

    return preparados;
  }

  async registrarSubsanacion(input: RegistrarSubsanacionCiudadanaInput): Promise<ResultadoSubsanacionCiudadana> {
    const textoLimpio = input.textoRespuesta.trim();
    const adjuntosRaw = input.documentosAdjuntos ?? [];
    if (textoLimpio.length < 3) {
      throw new ValidationError({
        message: 'Debe ingresar una respuesta o descripción de subsanación de al menos 3 caracteres.',
        invalidParams: [{ name: 'textoRespuesta', reason: 'Respuesta de subsanación demasiado corta.' }],
      });
    }

    // 1. Validar todos los PDFs antes de iniciar transacción o subir a MinIO
    const pdfsPreparados = await this.validarYPrepararPdfs(adjuntosRaw);

    const { s3Client, configS3 } = await import('../../core/storage/s3-storage.service.js').then(() => {
      const cfg = obtenerConfiguracionS3();
      return { s3Client: this.s3Client, configS3: cfg };
    });

    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');
      await bloquearExpedienteRutaDoc(cliente, input.expedienteId);

      // 2. Verificar estado vigente y metadatos base dentro del bloqueo transaccional
      const expRes = await cliente.query<{
        expediente_id: string;
        codigo_expediente: string;
        tipo_documental_id: string;
        solicitante_id: string;
        estado_actual: string;
        area_actual_id: string | null;
      }>(
        `SELECT e.expediente_id::text,
                e.codigo_expediente,
                e.tipo_documental_id::text,
                e.solicitante_id::text,
                CASE WHEN e.estado = 'PENDIENTE_PAGO' THEN 'PENDIENTE_PAGO' ELSE COALESCE(u.estado_nuevo, e.estado, 'REGISTRADO') END AS estado_actual,
                COALESCE(u.area_actual_id, e.area_destino_id::text) AS area_actual_id
           FROM sigd_tra.expediente e
      LEFT JOIN sigd_rut.estado_actual_expediente u ON u.expediente_id = e.expediente_id
          WHERE e.expediente_id = $1::uuid`,
        [input.expedienteId],
      );

      const exp = expRes.rows[0];
      if (!exp) {
        throw new NotFoundError({ detail: `Expediente ${input.expedienteId} no encontrado.` });
      }
      if (exp.estado_actual === 'SUBSANADO') {
        throw new ConflictError({
          code: 'SUBSANACION_DUPLICADA',
          message: `El expediente ${exp.codigo_expediente} ya cuenta con una subsanación registrada pendiente de revisión.`,
        });
      }
      if (exp.estado_actual !== 'OBSERVADO') {
        throw new DomainError({
          code: 'ESTADO_INVALIDO',
          message: `Solo se pueden subsanar expedientes en estado OBSERVADO (actual: ${exp.estado_actual}).`,
        });
      }

      // 3. Consultar último folio asignado y requisitos del expediente
      const folioRes = await cliente.query<{ max_folio: number | null }>(
        `SELECT MAX(folio_fin)::int AS max_folio
           FROM sigd_tra.expediente_documento_folio
          WHERE expediente_id = $1::uuid`,
        [input.expedienteId],
      );
      let folioCursor = folioRes.rows[0]?.max_folio ?? 0;

      const progreso = await this.reqService
        .obtenerProgresoExpediente(input.expedienteId, cliente)
        .catch(() => null);
      const reqMap = new Map((progreso?.requisitos ?? []).map((r) => [r.idRequisito, r]));

      const docsSubsanacion: DocumentoSubsanacionRef[] = [];

      // 4. Subir PDFs a MinIO y registrar en sigd_doc.documento_adjunto + folio + evidencia TUPA
      for (const pdf of pdfsPreparados) {
        const docId = crypto.randomUUID();
        const s3Key = `subsanaciones/${input.expedienteId}/${docId}-${pdf.nombreSeguro}`;

        if (s3Client) {
          await s3Client.send(
            new PutObjectCommand({
              Bucket: configS3.bucket,
              Key: s3Key,
              Body: pdf.buffer,
              ContentType: 'application/pdf',
            }),
          );
        }

        await cliente.query(
          `INSERT INTO sigd_doc.documento_adjunto (
             documento_adjunto_id, expediente_tra_id, tipo_documental_id, nombre_archivo,
             s3_bucket, s3_key, sha256, tamano_bytes, mime_type, magic_bytes, subido_por, id_requisito, creado_en
           ) VALUES (
             $1::uuid, $2::uuid, $3::uuid, $4,
             $5, $6, $7, $8, 'application/pdf', '25504446', $9::uuid, $10::uuid, now()
           )`,
          [
            docId,
            input.expedienteId,
            exp.tipo_documental_id,
            pdf.nombreSeguro,
            configS3.bucket,
            s3Key,
            pdf.sha256,
            pdf.buffer.length,
            input.personaId,
            pdf.idRequisito,
          ],
        );

        const folioIni = folioCursor + 1;
        const folioFin = folioIni + pdf.folios - 1;
        folioCursor = folioFin;

        await cliente.query(
          `INSERT INTO sigd_tra.expediente_documento_folio (
             id_folio, expediente_id, id_documento, folio_inicio, folio_fin, asignado_por, creado_en
           ) VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3, $4, $5::uuid, now())`,
          [input.expedienteId, docId, folioIni, folioFin, input.personaId],
        );

        docsSubsanacion.push({
          documentoAdjuntoId: docId,
          idRequisito: pdf.idRequisito,
          nombreArchivo: pdf.nombreSeguro,
          sha256: pdf.sha256,
          tamanoBytes: pdf.buffer.length,
          folios: pdf.folios,
        });

        if (pdf.idRequisito && reqMap.has(pdf.idRequisito)) {
          await this.registrarOActualizarEvidenciaSubsanada(cliente, {
            expedienteId: input.expedienteId,
            idRequisito: pdf.idRequisito,
            reqInfo: reqMap.get(pdf.idRequisito)!,
            documentoAdjuntoId: docId,
            personaId: input.personaId,
            usuarioId: input.usuarioId ?? null,
            canal: input.canalSubsanacion === 'VENTANILLA_MESA_PARTES' ? 'PRESENCIAL' : 'VIRTUAL',
            observacion: textoLimpio,
          });
        }
      }

      // 5. Registrar respuestas textuales / declaraciones de requisitos sin archivo si fueron enviados
      for (const reqItem of input.subsanacionesRequisitos ?? []) {
        const yaSubsanadoPorArchivo = docsSubsanacion.some((d) => d.idRequisito === reqItem.idRequisito);
        if (yaSubsanadoPorArchivo || !reqMap.has(reqItem.idRequisito)) continue;
        await this.registrarOActualizarEvidenciaSubsanada(cliente, {
          expedienteId: input.expedienteId,
          idRequisito: reqItem.idRequisito,
          reqInfo: reqMap.get(reqItem.idRequisito)!,
          evidenciaPreviaId: reqItem.evidenciaPreviaId ?? null,
          datosDeclaracion: reqItem.datosDeclaracion ?? { respuestaCiudadana: textoLimpio },
          personaId: input.personaId,
          usuarioId: input.usuarioId ?? null,
          canal: input.canalSubsanacion === 'VENTANILLA_MESA_PARTES' ? 'PRESENCIAL' : 'VIRTUAL',
          observacion: reqItem.observacion?.trim() || textoLimpio,
          tipoEvidencia: 'DECLARACION',
        });
      }

      // 6. Emitir número de constancia trazable y ejecutar transición canónica en RutaDoc FSM
      const numeroConstancia = `CONST-SUB-${exp.codigo_expediente}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const resRutaDoc = await subsanarExpediente(cliente, input.expedienteId, textoLimpio, {
        personaId: input.personaId,
        usuarioActorId: input.usuarioId ?? null,
        numeroConstancia,
        canalSubsanacion: input.canalSubsanacion,
        documentosSubsanacion: docsSubsanacion,
      });

      const fechaSubsanacion = new Date().toISOString();
      const hashIntegridad = crypto
        .createHash('sha256')
        .update(
          JSON.stringify({
            numeroConstancia,
            expedienteId: input.expedienteId,
            cut: exp.codigo_expediente,
            movimientoId: resRutaDoc.movimientoId,
            textoLimpio,
            docs: docsSubsanacion.map((d) => d.sha256),
          }),
        )
        .digest('hex');

      await cliente.query('COMMIT');

      return {
        ok: true,
        estado: 'SUBSANADO',
        estadoRutaDoc: 'SUBSANADO',
        expedienteId: input.expedienteId,
        cut: exp.codigo_expediente,
        movimientoId: resRutaDoc.movimientoId,
        areaCustodiaId: resRutaDoc.areaCustodiaId,
        numeroConstancia: resRutaDoc.numeroConstancia,
        fechaSubsanacion,
        canalSubsanacion: input.canalSubsanacion,
        motivoSubsanacion: textoLimpio,
        documentosAdjuntos: docsSubsanacion,
        constancia: {
          numeroConstancia: resRutaDoc.numeroConstancia,
          cut: exp.codigo_expediente,
          fechaHora: fechaSubsanacion,
          estadoResultante: 'SUBSANADO',
          canal: input.canalSubsanacion,
          cantidadAdjuntos: docsSubsanacion.length,
          hashIntegridad,
        },
      };
    } catch (error) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      cliente.release();
    }
  }

  private async registrarOActualizarEvidenciaSubsanada(
    cliente: PoolClient,
    params: {
      expedienteId: string;
      idRequisito: string;
      reqInfo: DtoProgresoRequisitosExpediente['requisitos'][number];
      documentoAdjuntoId?: string | null;
      evidenciaPreviaId?: string | null;
      datosDeclaracion?: Record<string, unknown> | null;
      personaId: string;
      usuarioId: string | null;
      canal: 'VIRTUAL' | 'PRESENCIAL';
      observacion: string;
      tipoEvidencia?: 'DOCUMENTO' | 'DECLARACION';
    },
  ): Promise<void> {
    const ultimaEvid = params.reqInfo.evidencias[params.reqInfo.evidencias.length - 1] ?? null;
    const evidenciaPreviaId = params.evidenciaPreviaId ?? ultimaEvid?.idEvidencia ?? null;

    if (evidenciaPreviaId) {
      await this.reqService.subsanarRequisito(
        {
          expedienteId: params.expedienteId,
          idRequisito: params.idRequisito,
          evidenciaPreviaId,
          tipoEvidencia: params.tipoEvidencia ?? 'DOCUMENTO',
          documentoAdjuntoId: params.documentoAdjuntoId ?? null,
          datosDeclaracion: params.datosDeclaracion ?? null,
          idPersona: params.personaId,
          idUsuario: params.usuarioId,
          canal: params.canal,
          observacion: params.observacion,
        },
        cliente,
      );
      return;
    }

    await this.reqService.registrarEvidencia(
      {
        expedienteId: params.expedienteId,
        idRequisito: params.idRequisito,
        tipoEvidencia: params.tipoEvidencia ?? 'DOCUMENTO',
        documentoAdjuntoId: params.documentoAdjuntoId ?? null,
        datosDeclaracion: params.datosDeclaracion ?? null,
        idPersona: params.personaId,
        idUsuario: params.usuarioId,
        canal: params.canal,
        estadoValidacion: 'SUBSANADO',
        esSubsanacion: true,
        observacion: params.observacion,
      },
      cliente,
    );
  }
}
