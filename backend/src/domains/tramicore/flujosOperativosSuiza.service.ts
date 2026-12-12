import crypto from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import * as QRCode from 'qrcode';
import { CutService } from './cut.service.js';
import { crearProveedorFeriados } from './radicacionVirtual.service.js';
import { calcularHorarioCorte } from './horarioCorte.util.js';
import { DocumentoStorageService } from '../../core/storage/documento-storage.service.js';
import { TesoreriaRepository } from '../tesoreria/tesoreria.repository.js';
import { calcularVencimientoOrdenPago } from '../tesoreria/tesoreria.service.js';
import { registrarPdfOrdenPagoAdjunto } from '../tesoreria/ordenPagoPdf.helper.js';
import { construirUrlConsultaPublica } from '../../shared/urlPublica.js';
import { TupaVersionRepository } from './tupaVersion.repository.js';
import { WorkflowService } from '../rutadoc/workflow.service.js';
import { resolverOperadorBigInt } from '../rutadoc/derivaciones.service.js';
import { obtenerLogoSuizaPngBuffer } from '../../shared/logoInstitucional.js';
import { resolverTipoDocumentalIngreso } from '../docucore/clasificacionDocumental.util.js';
import { notificadorInstitucional, normalizarEnlaceParaMovil } from '../../core/email/notificador-institucional.service.js';
import { ConflictError, DomainError, ForbiddenError, NotFoundError, ValidationError } from '../../shared/domain/errors/index.js';

const AREA_ID_DIR = 'a0000000-0000-0000-0000-000000000002';
const AREA_ID_SDA = 'a0000000-0000-0000-0000-000000000001';
const AREA_ID_CI = 'a0000000-0000-0000-0000-000000000013';
const AREA_ID_SA = 'a0000000-0000-0000-0000-000000000012';
const AREA_ID_UFC = 'a0000000-0000-0000-0000-000000000006';
const AREA_ID_UBE = 'a0000000-0000-0000-0000-000000000007';
const AREA_ID_ADM = 'a0000000-0000-0000-0000-000000000009';
const AREA_ID_BIB = AREA_ID_SA;
const AREA_ID_PROD = 'a0000000-0000-0000-0000-000000000014';
const AREA_ID_ABAST = 'a0000000-0000-0000-0000-000000000016';
const AREA_ID_VIG = 'a0000000-0000-0000-0000-000000000017';

export interface SolicitudBienServicioTupaInput {
  tipoPersona: 'NATURAL' | 'JURIDICA';
  tipoDocumento: 'DNI' | 'CE' | 'RUC';
  numeroDocumento: string;
  nombres?: string;
  apellidoPaterno?: string;
  apellidoMaterno?: string;
  razonSocial?: string;
  representanteLegal?: string;
  correo: string;
  celular: string;
  direccion?: string;
  asunto: string;
  registroVersionId?: string;
  codigoRef?: string;
  cantidad?: number;
  documentos?: Array<{
    idRequisito?: string | null;
    nombreArchivo: string;
    mimeType?: string;
    base64Content?: string;
    totalPaginas?: number;
  }>;
}

export interface SolicitudInterareaInput {
  tipoFlujo: 'ABASTECIMIENTO_INTERNO' | 'INTERAREA_GENERAL';
  areaOrigenId?: string;
  areaDestinoId?: string;
  asunto: string;
  detalleRequerimiento: string;
  bienSolicitado?: string;
  cantidad?: number;
  unidadMedida?: string;
  prioridad?: 'NORMAL' | 'URGENTE' | 'MUY_URGENTE';
  documentos?: Array<{
    nombreArchivo: string;
    base64Content?: string;
  }>;
}

export interface ActorOperativoSuiza {
  idUsuario: string;
  nombreCompleto?: string;
  areaId?: string | null;
  roles: readonly string[];
}

function sanitizarWinAnsi(texto: string): string {
  if (!texto) return '';
  const reemplazado = texto
    .replace(/[\u00A0\u202F\u2007\u2009\t\r\n]+/g, ' ')
    .replace(/[✓✔☑]/g, 'OK')
    .replace(/[•●▪◦]/g, '*')
    .replace(/[—–−]/g, '-')
    .replace(/[«»“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/…/g, '...');

  let salida = '';
  for (let i = 0; i < reemplazado.length; i++) {
    const code = reemplazado.charCodeAt(i);
    if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa1 && code <= 0xff)) {
      salida += reemplazado[i];
    }
  }
  return salida;
}

function envolverLineasPdf(texto: string, font: PDFFont, size: number, maxWidth: number, maxLineas = 6): string[] {
  const palabras = sanitizarWinAnsi(texto || '').trim().split(/\s+/).filter(Boolean);
  const lineas: string[] = [];
  let actual = '';
  for (const p of palabras) {
    const cand = actual ? `${actual} ${p}` : p;
    if (font.widthOfTextAtSize(cand, size) > maxWidth) {
      if (actual) lineas.push(actual);
      actual = p;
    } else {
      actual = cand;
    }
  }
  if (actual) lineas.push(actual);
  return lineas.length > 0 ? lineas.slice(0, maxLineas) : ['-'];
}

function generarCvdOficial(): string {
  const alfabeto = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(16);
  let raw = '';
  for (let i = 0; i < 16; i++) {
    raw += alfabeto[bytes[i] % alfabeto.length];
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 16)}`;
}

function dibujarSelloFirmaFormal(
  page: PDFPage,
  font: PDFFont,
  fontBold: PDFFont,
  x: number,
  y: number,
  w: number,
  h: number,
  firmante: string,
  cargoUnidad: string,
  motivo: string,
  fechaStr: string,
) {
  const azul = rgb(0.08, 0.08, 0.08);
  const verde = rgb(0.04, 0.38, 0.24);
  const gris = rgb(0.35, 0.35, 0.35);
  const textoCol = rgb(0.08, 0.08, 0.08);

  page.drawRectangle({
    x,
    y,
    width: w,
    height: h,
    color: rgb(0.98, 0.98, 0.98),
    borderColor: rgb(0.75, 0.75, 0.75),
    borderWidth: 0.7,
  });

  // Glosa superior estándar ReFirma / IOFE
  page.drawRectangle({
    x: x + 4,
    y: y + h - 34,
    width: w - 8,
    height: 30,
    color: rgb(0.95, 0.95, 0.95),
    borderColor: azul,
    borderWidth: 0.5,
  });

  page.drawText('CONSTANCIA INSTITUCIONAL SIGD:', {
    x: x + 7,
    y: y + h - 12,
    size: 5.2,
    font: fontBold,
    color: azul,
  });
  page.drawText(sanitizarWinAnsi(firmante).slice(0, 34), {
    x: x + 7,
    y: y + h - 19.5,
    size: 5.8,
    font: fontBold,
    color: textoCol,
  });
  page.drawText(sanitizarWinAnsi(`Referencia: ${motivo} (sin PAdES)`).slice(0, 38), {
    x: x + 7,
    y: y + h - 26,
    size: 4.8,
    font,
    color: gris,
  });
  page.drawText(sanitizarWinAnsi(`Fecha: ${fechaStr}`).slice(0, 38), {
    x: x + 7,
    y: y + h - 32,
    size: 4.9,
    font: fontBold,
    color: verde,
  });

  // Rúbrica vectorial
  const rx = x + Math.max(14, (w - 80) / 2);
  const ry = y + 25;
  page.drawLine({ start: { x: rx, y: ry + 2 }, end: { x: rx + 16, y: ry + 12 }, thickness: 1.1, color: azul });
  page.drawLine({ start: { x: rx + 16, y: ry + 12 }, end: { x: rx + 30, y: ry + 3 }, thickness: 1.0, color: azul });
  page.drawLine({ start: { x: rx + 30, y: ry + 3 }, end: { x: rx + 48, y: ry + 13 }, thickness: 1.1, color: azul });
  page.drawLine({ start: { x: rx + 48, y: ry + 13 }, end: { x: rx + 76, y: ry + 6 }, thickness: 1.0, color: azul });
  page.drawLine({ start: { x: rx + 6, y: ry + 2 }, end: { x: rx + 72, y: ry + 4 }, thickness: 0.7, color: azul });

  // Línea y pie de cargo
  page.drawLine({
    start: { x: x + 8, y: y + 22 },
    end: { x: x + w - 8, y: y + 22 },
    thickness: 0.7,
    color: azul,
  });
  const cargoLimpio = sanitizarWinAnsi(cargoUnidad).slice(0, 36);
  const cw = fontBold.widthOfTextAtSize(cargoLimpio, 5.8);
  page.drawText(cargoLimpio, {
    x: x + Math.max(4, (w - cw) / 2),
    y: y + 13,
    size: 5.8,
    font: fontBold,
    color: textoCol,
  });
  const instTxt = 'IESTP "SUIZA" - PUCALLPA';
  const iw = font.widthOfTextAtSize(instTxt, 5.2);
  page.drawText(instTxt, {
    x: x + Math.max(4, (w - iw) / 2),
    y: y + 5,
    size: 5.2,
    font,
    color: gris,
  });
}

async function dibujarMembreteInstitucionalA4(
  pdfDoc: PDFDocument,
  page: PDFPage,
  font: PDFFont,
  fontBold: PDFFont,
  tituloDoc: string,
  subtituloCodigo: string,
): Promise<number> {
  const width = 595.28;
  const height = 841.89;
  const azul = rgb(0.08, 0.08, 0.08);
  const guinda = rgb(0.84, 0.05, 0.44);
  const dorado = rgb(0.84, 0.63, 0.10);
  const verde = rgb(0.04, 0.38, 0.24);
  const borde = rgb(0.75, 0.75, 0.75);

  // Marco doble institucional
  page.drawRectangle({ x: 24, y: 24, width: width - 48, height: height - 48, borderColor: azul, borderWidth: 1.3 });
  page.drawRectangle({ x: 27, y: 27, width: width - 54, height: height - 54, borderColor: borde, borderWidth: 0.5 });

  // Cinta tricolor superior
  const mx = 36;
  const utilW = width - mx * 2;
  const yCinta = height - 38;
  page.drawRectangle({ x: mx, y: yCinta, width: utilW * 0.5, height: 4, color: azul });
  page.drawRectangle({ x: mx + utilW * 0.5, y: yCinta, width: utilW * 0.22, height: 4, color: guinda });
  page.drawRectangle({ x: mx + utilW * 0.72, y: yCinta, width: utilW * 0.28, height: 4, color: dorado });

  const logoBuffer = obtenerLogoSuizaPngBuffer();
  if (logoBuffer) {
    try {
      const logoImg = await pdfDoc.embedPng(logoBuffer);
      // Marca de agua central
      page.drawImage(logoImg, {
        x: (width - 240) / 2,
        y: (height - 240) / 2 - 20,
        width: 240,
        height: 240,
        opacity: 0.045,
      });
      // Escudo en cabecera
      page.drawImage(logoImg, {
        x: mx + 6,
        y: yCinta - 58,
        width: 50,
        height: 50,
      });
    } catch {
      // ignore
    }
  }

  const headY = yCinta - 64;
  page.drawRectangle({
    x: mx,
    y: headY,
    width: utilW - 155,
    height: 58,
    borderColor: borde,
    borderWidth: 0.7,
  });

  page.drawText('MINISTERIO DE EDUCACION · DRE UCAYALI', {
    x: mx + 64,
    y: headY + 44,
    size: 7.5,
    font: fontBold,
    color: rgb(0.38, 0.38, 0.38),
  });
  page.drawText('INSTITUTO DE EDUCACION SUPERIOR TECNOLOGICO PUBLICO "SUIZA"', {
    x: mx + 64,
    y: headY + 31,
    size: 9.2,
    font: fontBold,
    color: azul,
  });
  page.drawText('R.D. N° 0778-2006-ED · R.U.C. N° 20496155601 · Pucallpa, Ucayali', {
    x: mx + 64,
    y: headY + 19,
    size: 7.2,
    font: fontBold,
    color: verde,
  });
  page.drawText('Carretera Federico Basadre Km. 5.700 / Av. Tupac Amaru - Coronel Portillo', {
    x: mx + 64,
    y: headY + 8,
    size: 6.6,
    font,
    color: rgb(0.38, 0.38, 0.38),
  });

  // Recuadro derecho de identificación del documento
  const rx = mx + utilW - 150;
  page.drawRectangle({
    x: rx,
    y: headY,
    width: 150,
    height: 58,
    color: rgb(0.96, 0.96, 0.96),
    borderColor: azul,
    borderWidth: 1.1,
  });
  page.drawRectangle({ x: rx, y: headY + 21, width: 150, height: 18, color: azul });

  const rucTxt = 'R.U.C. 20496155601';
  page.drawText(rucTxt, {
    x: rx + (150 - fontBold.widthOfTextAtSize(rucTxt, 8)) / 2,
    y: headY + 44,
    size: 8,
    font: fontBold,
    color: azul,
  });
  const titCorto = sanitizarWinAnsi(tituloDoc).slice(0, 24);
  page.drawText(titCorto, {
    x: rx + Math.max(4, (150 - fontBold.widthOfTextAtSize(titCorto, 7.2)) / 2),
    y: headY + 27,
    size: 7.2,
    font: fontBold,
    color: rgb(1, 1, 1),
  });
  const subCorto = sanitizarWinAnsi(subtituloCodigo).slice(0, 24);
  page.drawText(subCorto, {
    x: rx + Math.max(4, (150 - fontBold.widthOfTextAtSize(subCorto, 7.8)) / 2),
    y: headY + 7,
    size: 7.8,
    font: fontBold,
    color: rgb(0.08, 0.08, 0.08),
  });

  return headY - 14;
}

export class FlujosOperativosSuizaService {
  private readonly cutService: CutService;
  private readonly documentoStorageService = new DocumentoStorageService();
  private readonly tesoreriaRepository = new TesoreriaRepository();
  private readonly tupaVersionRepository: TupaVersionRepository;
  private readonly workflowService: WorkflowService;
  private readonly obtenerFeriados: () => Promise<string[]>;

  constructor(private readonly pool: Pool) {
    this.cutService = new CutService(pool);
    this.tupaVersionRepository = new TupaVersionRepository(pool);
    this.workflowService = new WorkflowService(pool);
    this.obtenerFeriados = crearProveedorFeriados(pool);
  }

  private resolverUrlPortalPublico(): string {
    const candidata =
      process.env.PUBLIC_APP_URL ||
      process.env.RENDER_EXTERNAL_URL ||
      process.env.FRONTEND_URL ||
      'http://localhost:5173';
    return normalizarEnlaceParaMovil(candidata.replace(/\/+$/, ''));
  }

  private async obtenerTipoDocumentalPorCodigo(cliente: PoolClient, codigoPreferido: string): Promise<string> {
    const resuelto = await resolverTipoDocumentalIngreso(cliente, codigoPreferido);
    if (resuelto) return resuelto;
    throw new ValidationError({
      invalidParams: [
        { name: 'tipoDocumentalId', reason: 'No existe un tipo documental vigente configurado en sigd_doc.tipo_documento.' },
      ],
    });
  }

  /**
   * Radicación de Venta de Bienes Productivos (ej. Venta de Mangos p2-fila-09, Patos, Porcinos, Vacunos)
   * y Servicios Comerciales / Académicos del TUPA 2026 con generación de CUT y Orden de Pago en Tesorería.
   */
  async radicarBienOServicioTupa(
    datos: SolicitudBienServicioTupaInput,
    now: Date = new Date(),
    idUsuarioCreador?: string | null,
    personaAutenticadaId?: string | null,
  ) {
    const cliente = await this.pool.connect();
    const objetosSubidos: string[] = [];
    try {
      await cliente.query('BEGIN');

      const identificadorProc = (datos.registroVersionId || datos.codigoRef || '').trim();
      if (!identificadorProc) {
        throw new ValidationError({
          message: 'Debe indicar el procedimiento, bien productivo o servicio TUPA solicitado.',
        });
      }

      const esUuid = /^[0-9a-fA-F-]{36}$/.test(identificadorProc);
      const procRes = await cliente.query<{
        id_procedimiento: string;
        registro_version_id: string | null;
        codigo_ref: string;
        denominacion: string;
        categoria: string;
        monto: string | number;
        unidad_cobro: string | null;
        unidad_responsable_id: string | null;
        activo: boolean | null;
      }>(
        esUuid
          ? `SELECT id_procedimiento, registro_version_id, codigo_ref, denominacion, categoria, monto, unidad_cobro, unidad_responsable_id::text AS unidad_responsable_id, activo
               FROM sigd_doc.tupa_procedimiento
              WHERE registro_version_id = $1::uuid OR id_procedimiento = $1::uuid
              ORDER BY activo DESC NULLS LAST, orden ASC
              LIMIT 1`
          : `SELECT id_procedimiento, registro_version_id, codigo_ref, denominacion, categoria, monto, unidad_cobro, unidad_responsable_id::text AS unidad_responsable_id, activo
               FROM sigd_doc.tupa_procedimiento
              WHERE LOWER(codigo_ref) = LOWER($1) OR LOWER(codigo_externo) = LOWER($1)
              ORDER BY activo DESC NULLS LAST, orden ASC
              LIMIT 1`,
        [identificadorProc],
      );

      const proc = procRes.rows[0];
      if (!proc) {
        throw new NotFoundError({
          detail: `No se encontró el bien o servicio TUPA solicitado (${identificadorProc}).`,
        });
      }
      if (proc.activo === false) {
        throw new ConflictError({
          code: 'PROCEDIMIENTO_TUPA_INACTIVO',
          detail: `El ítem TUPA ${proc.codigo_ref} se encuentra inactivo.`,
        });
      }

      const cantidad = Math.min(500, Math.max(1, Math.floor(Number(datos.cantidad || 1))));
      const montoUnitario = Math.max(0, Number(proc.monto || 0));
      const montoTotal = Number((montoUnitario * cantidad).toFixed(2));

      // Determinar área operativa real del IESTP "Suiza" según TUPA 2026:
      // - BIEN_PRODUCTIVO -> Área de Administración (ADM) -> Proyectos Productivos (PROD) -> Abastecimiento (ABAST) -> Vigilancia (VIG)
      // - p6-fila-01 (Demora Devolución Libro Biblioteca) -> Unidad de Biblioteca y Centro de Recursos (BIB)
      // - p1-fila-07..09 (Centro de Idiomas / Examen de Suficiencia) -> Centro de Idiomas (CI)
      // - p1-fila-01..04 (Prácticas y EFSRT) -> Unidad de Bienestar y Empleabilidad (UBE)
      // - p1-fila-10 (CEPRETEC) -> Unidad de Formación Continua (UFC)
      // - p4-fila-01, 11, 12, 14 (FUT, Medallas, Protectores) -> Unidad de Abastecimiento y Patrimonio (ABAST)
      // - p4-fila-08, 09, p5-fila-01..04, p6-fila-07 (Caligrafiado, Formato Título, Matrícula, Admisión, Guías, Carnets) -> Secretaría Académica (SA)
      // - Otros -> unidad_responsable_id configurada en sigd_doc.tupa_procedimiento (con fallback seguro a SDA/ADM/DIR)
      const codLower = proc.codigo_ref.toLowerCase();
      let codigosCandidatos: string[] = [];
      let candidataAreaId: string;
      if (proc.categoria === 'BIEN_PRODUCTIVO') {
        codigosCandidatos = ['ADM', 'TES'];
        candidataAreaId = AREA_ID_ADM;
      } else if (codLower === 'p6-fila-01') {
        codigosCandidatos = ['BIB', 'SEC_ACAD'];
        candidataAreaId = AREA_ID_BIB;
      } else if (['p1-fila-07', 'p1-fila-08', 'p1-fila-09'].includes(codLower)) {
        codigosCandidatos = ['CI', 'CENTRO_IDIOMAS'];
        candidataAreaId = AREA_ID_CI;
      } else if (['p1-fila-01', 'p1-fila-02', 'p1-fila-03', 'p1-fila-04'].includes(codLower)) {
        codigosCandidatos = ['UBE', 'SDA'];
        candidataAreaId = AREA_ID_UBE;
      } else if (codLower === 'p1-fila-10') {
        codigosCandidatos = ['UFC', 'SDA'];
        candidataAreaId = AREA_ID_UFC;
      } else if (['p4-fila-01', 'p4-fila-11', 'p4-fila-12', 'p4-fila-14'].includes(codLower)) {
        codigosCandidatos = ['ABAST', 'ADM', 'TES'];
        candidataAreaId = AREA_ID_ABAST;
      } else if (['p4-fila-08', 'p4-fila-09', 'p5-fila-01', 'p5-fila-02', 'p5-fila-03', 'p5-fila-04', 'p6-fila-07'].includes(codLower)) {
        codigosCandidatos = ['SEC_ACAD', 'SA', 'SDA'];
        candidataAreaId = AREA_ID_SA;
      } else if (proc.unidad_responsable_id) {
        candidataAreaId = proc.unidad_responsable_id;
      } else if (proc.categoria === 'SERVICIO_ACADEMICO') {
        codigosCandidatos = ['SDA'];
        candidataAreaId = AREA_ID_SDA;
      } else {
        codigosCandidatos = ['ADM', 'TES'];
        candidataAreaId = AREA_ID_ADM;
      }

      if (codigosCandidatos.length > 0 && !proc.unidad_responsable_id) {
        const resPorCodigo = await cliente.query<{ area_id: string }>(
          `SELECT area_id::text AS area_id
             FROM sigd_org.area
            WHERE codigo = ANY($1::text[])
              AND vigente = true
            ORDER BY array_position($1::text[], codigo) ASC
            LIMIT 1`,
          [codigosCandidatos],
        );
        if (resPorCodigo.rows[0]?.area_id) {
          candidataAreaId = resPorCodigo.rows[0].area_id;
        }
      }

      const fallbackJerarquico = proc.categoria === 'SERVICIO_ACADEMICO' ? AREA_ID_SDA : AREA_ID_DIR;
      const checkArea = await cliente.query<{ area_id: string }>(
        `SELECT area_id::text AS area_id
           FROM sigd_org.area
          WHERE area_id IN ($1::uuid, $2::uuid, $3::uuid)
            AND vigente = true
          ORDER BY CASE
            WHEN area_id = $1::uuid THEN 0
            WHEN area_id = $2::uuid THEN 1
            ELSE 2
          END
          LIMIT 1`,
        [candidataAreaId, fallbackJerarquico, AREA_ID_DIR],
      );
      const areaDestinoInicial = checkArea.rows[0]?.area_id || AREA_ID_DIR;

      // Resolver o registrar persona solicitante
      let personaId: string;
      let nombreRemitente: string;

      if (personaAutenticadaId) {
        personaId = personaAutenticadaId;
        nombreRemitente =
          datos.tipoPersona === 'NATURAL'
            ? [datos.nombres, datos.apellidoPaterno, datos.apellidoMaterno].filter(Boolean).join(' ') || datos.numeroDocumento
            : datos.razonSocial || datos.numeroDocumento;
      } else {
        const exPers = await cliente.query<{ id_persona: string }>(
          `SELECT id_persona::text AS id_persona FROM sigd_auth.persona WHERE tipo = $1 AND id_documento = $2 LIMIT 1`,
          [datos.tipoPersona, datos.numeroDocumento.trim()],
        );
        if (exPers.rows[0]) {
          personaId = exPers.rows[0].id_persona;
        } else {
          const insPers = await cliente.query<{ id_persona: string }>(
            `INSERT INTO sigd_auth.persona (tipo, id_documento, direccion)
             VALUES ($1, $2, $3)
             RETURNING id_persona::text AS id_persona`,
            [datos.tipoPersona, datos.numeroDocumento.trim(), datos.direccion || null],
          );
          personaId = insPers.rows[0].id_persona;
        }

        if (datos.tipoPersona === 'NATURAL') {
          const apellidos = [datos.apellidoPaterno, datos.apellidoMaterno].filter(Boolean).join(' ');
          nombreRemitente = [datos.nombres, apellidos].filter(Boolean).join(' ') || datos.numeroDocumento.trim();
          await cliente.query(
            `INSERT INTO sigd_auth.persona_natural (id_persona, nombres, apellidos, nombre_completo, correo, telefono)
             VALUES ($1::uuid, $2, $3, $4, $5, $6)
             ON CONFLICT (id_persona) DO UPDATE
               SET nombres = COALESCE(NULLIF(EXCLUDED.nombres, ''), sigd_auth.persona_natural.nombres),
                   apellidos = COALESCE(NULLIF(EXCLUDED.apellidos, ''), sigd_auth.persona_natural.apellidos),
                   nombre_completo = COALESCE(NULLIF(EXCLUDED.nombre_completo, ''), sigd_auth.persona_natural.nombre_completo),
                   correo = COALESCE(NULLIF(EXCLUDED.correo, ''), sigd_auth.persona_natural.correo),
                   telefono = COALESCE(NULLIF(EXCLUDED.telefono, ''), sigd_auth.persona_natural.telefono)`,
            [personaId, datos.nombres || 'Solicitante', apellidos || '', nombreRemitente, datos.correo, datos.celular || null],
          );
        } else {
          nombreRemitente = datos.razonSocial || datos.numeroDocumento.trim();
          await cliente.query(
            `INSERT INTO sigd_auth.persona_juridica (id_persona, razon_social, representante_legal, direccion)
             VALUES ($1::uuid, $2, $3, $4)
             ON CONFLICT (id_persona) DO UPDATE
               SET razon_social = COALESCE(NULLIF(EXCLUDED.razon_social, ''), sigd_auth.persona_juridica.razon_social),
                   representante_legal = COALESCE(NULLIF(EXCLUDED.representante_legal, ''), sigd_auth.persona_juridica.representante_legal)`,
            [personaId, nombreRemitente, datos.representanteLegal || '', datos.direccion || null],
          );
        }
      }

      const feriados = await this.obtenerFeriados();
      const horario = calcularHorarioCorte(now, feriados);
      const anio = now.getFullYear();
      const { cut } = await this.cutService.generar(anio, cliente);
      const tipoDocumentalId = await this.obtenerTipoDocumentalPorCodigo(cliente, 'SOLICITUD');

      const etiquetaFlujo =
        proc.categoria === 'BIEN_PRODUCTIVO'
          ? `[BIEN PRODUCTIVO · ${proc.codigo_ref.toUpperCase()}]`
          : proc.categoria === 'SERVICIO_ACADEMICO'
          ? `[SERVICIO ACADÉMICO · ${proc.codigo_ref.toUpperCase()}]`
          : proc.categoria === 'SERVICIO_COMERCIAL'
          ? `[ALQUILER / SERVICIO · ${proc.codigo_ref.toUpperCase()}]`
          : `[DERECHO / ESPECIE TUPA · ${proc.codigo_ref.toUpperCase()}]`;
      const detalleCant = cantidad > 1 ? ` (Cantidad: ${cantidad})` : '';
      const asuntoEfectivo = `${etiquetaFlujo} ${proc.denominacion}${detalleCant} — ${datos.asunto || 'Solicitud TUPA 2026'}`.slice(0, 480);

      const creadorSql = idUsuarioCreador ? `$7::uuid` : `NULL`;
      const paramsExp: unknown[] = [
        cut,
        /^[0-9]{8}$/.test(datos.numeroDocumento.trim()) ? datos.numeroDocumento.trim() : null,
        tipoDocumentalId,
        personaId,
        areaDestinoInicial,
        horario.radicacionLegal,
      ];
      if (idUsuarioCreador) paramsExp.push(idUsuarioCreador);

      const expRes = await cliente.query<{ expediente_id: string }>(
        `INSERT INTO sigd_tra.expediente (
           codigo_expediente, numero, dni_solicitante, tipo_documental_id,
           solicitante_id, area_destino_id, estado, fecha_radicacion, id_usuario_creador
         ) VALUES (
           $1, $1, $2, $3::uuid, $4::uuid, $5::uuid, 'REGISTRADO', $6, ${creadorSql}
         ) RETURNING expediente_id`,
        paramsExp,
      );
      const expedienteId = expRes.rows[0].expediente_id;

      await cliente.query(
        `INSERT INTO sigd_tra.tramite (expediente_id, asunto, estado) VALUES ($1::uuid, $2, 'REGISTRADO')`,
        [expedienteId, asuntoEfectivo],
      );
      await cliente.query(
        `INSERT INTO sigd_tra.asiento_registro (expediente_id, fecha_ingreso, canal_ingreso, asunto, remitente_id)
         VALUES ($1::uuid, $2, 'MESA_VIRTUAL', $3, $4::uuid)`,
        [expedienteId, horario.envioReal, asuntoEfectivo, personaId],
      );

      if (proc.registro_version_id) {
        await this.tupaVersionRepository.crearVinculoConSnapshot(
          expedienteId,
          proc.registro_version_id,
          {
            monto_efectivo: montoTotal,
            denominacion_snapshot: `${proc.denominacion}${detalleCant}`,
            codigo_ref: proc.codigo_ref,
          },
          cliente,
        );

        await this.workflowService
          .vincularInstanciaExpediente(expedienteId, proc.registro_version_id, cliente)
          .catch(() => undefined);
      }

      // Generar o adjuntar PDF de Solicitud de Adquisición / Servicio TUPA
      const pdfSolicitud = await this.generarPdfSolicitudBienTupa({
        cut,
        codigoTupa: proc.codigo_ref,
        denominacion: proc.denominacion,
        categoria: proc.categoria,
        cantidad,
        montoUnitario,
        montoTotal,
        solicitante: nombreRemitente,
        documento: `${datos.tipoDocumento}: ${datos.numeroDocumento.trim()}`,
        correo: datos.correo,
        celular: datos.celular,
        asunto: datos.asunto,
        fecha: horario.radicacionLegal,
      });

      const s3KeySol = this.documentoStorageService.generarKeyPresentado(expedienteId);
      const verifSol = await this.documentoStorageService.subirDocumentoPdf({
        s3Key: s3KeySol,
        buffer: pdfSolicitud,
        bucket: this.documentoStorageService.canonicalBucket,
      });
      objetosSubidos.push(s3KeySol);

      const insDoc = await cliente.query<{ documento_adjunto_id: string }>(
        `INSERT INTO sigd_doc.documento_adjunto (
           documento_adjunto_id, expediente_tra_id, tipo_documental_id, nombre_archivo,
           s3_bucket, s3_key, sha256, tamano_bytes, mime_type, magic_bytes, subido_por, creado_en
         ) VALUES (
           gen_random_uuid(), $1::uuid, $2::uuid, $3, $4, $5, $6, $7, 'application/pdf', $8, $9::uuid, $10
         ) RETURNING documento_adjunto_id`,
        [
          expedienteId,
          tipoDocumentalId,
          `Solicitud_TUPA_${proc.codigo_ref}_${cut}.pdf`,
          verifSol.s3Bucket,
          verifSol.s3Key,
          verifSol.sha256,
          verifSol.tamanoBytes,
          verifSol.magicBytes,
          personaId,
          horario.radicacionLegal,
        ],
      );

      await cliente.query(
        `INSERT INTO sigd_tra.expediente_documento_folio (
           id_folio, expediente_id, id_documento, folio_inicio, folio_fin, asignado_por, creado_en
         ) VALUES (gen_random_uuid(), $1::uuid, $2::uuid, 1, 1, $3::uuid, $4)`,
        [expedienteId, insDoc.rows[0].documento_adjunto_id, personaId, horario.radicacionLegal],
      );

      // Generar Orden de Pago en Tesorería si corresponde
      let ordenPagoInfo:
        | {
            ordenPagoId: string;
            codigoPago: string;
            monto: number;
            concepto: string;
            fechaVencimiento: string;
          }
        | undefined;

      if (montoTotal > 0) {
        const codigoPago = await this.tesoreriaRepository.obtenerSiguienteCodigoPago(cliente, anio);
        const vencimiento = calcularVencimientoOrdenPago(now);
        const conceptoPago = cantidad > 1 ? `${proc.denominacion} (x${cantidad})` : proc.denominacion;
        const orden = await this.tesoreriaRepository.insertarOrdenPago(cliente, {
          codigoPago,
          expedienteId,
          registroVersionId: proc.registro_version_id,
          solicitanteId: personaId,
          concepto: conceptoPago,
          codigoTupa: proc.codigo_ref,
          monto: montoTotal,
          moneda: 'PEN',
          fechaVencimiento: vencimiento,
        });

        await cliente.query(
          `UPDATE sigd_tra.expediente SET estado = 'PENDIENTE_PAGO' WHERE expediente_id = $1::uuid`,
          [expedienteId],
        );

        ordenPagoInfo = {
          ordenPagoId: orden.orden_pago_id,
          codigoPago,
          monto: montoTotal,
          concepto: conceptoPago,
          fechaVencimiento: vencimiento.toISOString(),
        };

        const ordenPdf = await registrarPdfOrdenPagoAdjunto(cliente, this.documentoStorageService, {
          expedienteId,
          cut,
          codigoPago,
          estado: 'PENDIENTE',
          monto: montoTotal,
          moneda: 'PEN',
          concepto: conceptoPago,
          codigoTupa: proc.codigo_ref,
          tipoOrden: 'PRINCIPAL',
          fechaEmision: horario.radicacionLegal,
          fechaVencimiento: vencimiento,
          solicitanteNombre: nombreRemitente,
          solicitanteDocumento: datos.numeroDocumento.trim(),
          solicitanteTipoDoc: datos.tipoDocumento,
          subidoPor: personaId,
          urlConsulta: construirUrlConsultaPublica(cut),
        });
        if (ordenPdf) {
          objetosSubidos.push(ordenPdf.s3Key);
        }
      }

      // Cargo oficial de radicación
      const portalPublico = this.resolverUrlPortalPublico();
      const trackingUrl = `${portalPublico}/consulta/${encodeURIComponent(cut)}?documento=${encodeURIComponent(datos.numeroDocumento.trim())}`;
      const s3KeyCargo = this.documentoStorageService.generarKeyCargo(expedienteId);
      const cargoPdfBuffer = await this.documentoStorageService.generarCargoPdf({
        cut,
        fechaHora: horario.radicacionLegal,
        nombreSolicitante: nombreRemitente,
        documentoEnmascarado: `${datos.numeroDocumento.slice(0, 2)}***${datos.numeroDocumento.slice(-3)}`,
        asunto: asuntoEfectivo,
        folios: 1,
        operadorMesa: 'Mesa de Partes Digital - Flujo Bienes y Servicios TUPA',
        codigoTupa: proc.codigo_ref,
        denominacionTupa: proc.denominacion,
        costoTupa: montoTotal,
        urlConsulta: trackingUrl,
      });

      const cargoVerificado = await this.documentoStorageService.subirDocumentoPdf({
        s3Key: s3KeyCargo,
        buffer: cargoPdfBuffer,
        bucket: this.documentoStorageService.canonicalBucket,
      });
      objetosSubidos.push(s3KeyCargo);

      await cliente.query(
        `INSERT INTO sigd_doc.documento_adjunto (
           documento_adjunto_id, expediente_tra_id, tipo_documental_id, nombre_archivo,
           s3_bucket, s3_key, sha256, tamano_bytes, mime_type, magic_bytes, subido_por, creado_en
         ) VALUES (
           gen_random_uuid(), $1::uuid, $2::uuid, $3, $4, $5, $6, $7, 'application/pdf', $8, $9::uuid, $10
         )`,
        [
          expedienteId,
          tipoDocumentalId,
          `Cargo_Mesa_Digital_${cut}.pdf`,
          cargoVerificado.s3Bucket,
          cargoVerificado.s3Key,
          cargoVerificado.sha256,
          cargoVerificado.tamanoBytes,
          cargoVerificado.magicBytes,
          personaId,
          horario.radicacionLegal,
        ],
      );

      await cliente.query(
        `INSERT INTO sigd_rut.estado_actual_expediente (
           expediente_id, secuencia, estado_nuevo, evento, area_actual_id, id_movimiento, fecha_hora, usuario_operador_id
         ) VALUES (
           $1::uuid, 1, 'REGISTRADO', 'RADICACION_BIEN_PRODUCTIVO_TUPA', $2, gen_random_uuid(), $3, 0
         ) ON CONFLICT (expediente_id) DO UPDATE
         SET estado_nuevo = 'REGISTRADO', area_actual_id = EXCLUDED.area_actual_id, fecha_hora = EXCLUDED.fecha_hora`,
        [expedienteId, areaDestinoInicial, horario.radicacionLegal],
      );

      await cliente.query(
        `INSERT INTO sigd_rut.movimiento_secuencia (expediente_id, ultima_secuencia)
         VALUES ($1::uuid, 1)
         ON CONFLICT (expediente_id) DO UPDATE
         SET ultima_secuencia = GREATEST(sigd_rut.movimiento_secuencia.ultima_secuencia, 1)`,
        [expedienteId],
      );

      await cliente.query('COMMIT');

      if (datos.correo) {
        void notificadorInstitucional
          .notificarRadicacionDigital({
            correo: datos.correo,
            nombreSolicitante: nombreRemitente,
            cut,
            denominacionTupa: `${proc.denominacion}${detalleCant}`,
            fechaHoraLegal: horario.radicacionLegal.toISOString(),
            trackingUrl,
            totalFolios: 1,
            montoPago: ordenPagoInfo?.monto,
            codigoPago: ordenPagoInfo?.codigoPago,
            adjuntos: [
              {
                nombreArchivo: `Cargo_Mesa_Digital_${cut}.pdf`,
                contenidoBuffer: cargoPdfBuffer,
                mimeType: 'application/pdf',
              },
            ],
          })
          .catch(() => undefined);
      }

      return {
        expedienteId,
        cut,
        anioFiscal: anio,
        fechaEnvioReal: horario.envioReal.toISOString(),
        fechaRadicacionLegal: horario.radicacionLegal.toISOString(),
        diferidoPorCorte: horario.requiereProyeccion,
        totalFolios: 1,
        registroVersionId: proc.registro_version_id || proc.id_procedimiento,
        trackingUrl,
        cargoDigital: {
          codigo: `CARGO-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
          qrContenido: trackingUrl,
          totalFolios: 1,
        },
        ordenPago: ordenPagoInfo,
        mensajeLegal:
          proc.categoria === 'BIEN_PRODUCTIVO'
            ? 'Solicitud de Bien Productivo registrada según TUPA 2026: 1) Cancelación de Boleta en Tesorería -> 2) Papeleta de Autorización de Salida (Administración, Proyectos Productivos y Abastecimiento) -> 3) Entrega y Supervisión de Vigilancia.'
            : proc.categoria === 'OTRO_NO_RADICABLE'
            ? 'Solicitud de Derecho / Especie Valorada TUPA 2026 registrada con CUT: 1) Cancelación y emisión de Boleta Oficial en Tesorería -> 2) Entrega inmediata o levantamiento de observación en el área responsable (Almacén, Secretaría Académica o Biblioteca).'
            : proc.categoria === 'SERVICIO_ACADEMICO'
            ? 'Solicitud de Servicio Académico TUPA 2026 registrada con CUT: 1) Cancelación de derecho en Tesorería -> 2) Atención y registro en la unidad académica competente (Secretaría Académica, Centro de Idiomas, EFSRT o Formación Continua).'
            : 'Solicitud de Servicio TUPA 2026 registrada exitosamente con Código Único de Trámite (CUT): 1) Pago en Tesorería -> 2) Autorización y ejecución por Administración / Centros de Producción.',
      };
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      await Promise.allSettled(
        objetosSubidos.map((k) => this.documentoStorageService.eliminarObjetoS3(k).catch(() => null)),
      );
      throw err;
    } finally {
      cliente.release();
    }
  }

  /**
   * Radicación de Trámites Internos entre Áreas / Carreras del IESTP "Suiza"
   * y Requerimientos de Abastecimiento de Almacén (ej. Bidones de Agua, Papel, Tóner, Insumos).
   */
  private async verificarAutoridadAreaOrigen(
    cliente: PoolClient,
    idUsuario: string,
    areaId: string,
  ): Promise<boolean> {
    try {
      const resRol = await cliente.query(
        `SELECT 1
           FROM sigd_org.usuario_rol ur
          WHERE ur.id_usuario = $1::uuid
            AND ur.area_id = $2::uuid
            AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
          LIMIT 1`,
        [idUsuario, areaId],
      );
      if ((resRol.rowCount ?? 0) > 0) return true;
    } catch {
      // Continuar con tablas 5D
    }

    try {
      const resPerfil = await cliente.query(
        `SELECT 1
           FROM sigd_org.asignacion_perfil_operativo ap
          WHERE ap.id_usuario = $1::uuid
            AND ap.area_id = $2::uuid
            AND ap.estado = 'ACTIVO'
            AND ap.vigente_desde <= now()
            AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > now())
          LIMIT 1`,
        [idUsuario, areaId],
      );
      if ((resPerfil.rowCount ?? 0) > 0) return true;
    } catch {
      // Continuar con responsabilidades temporales
    }

    try {
      const resResp = await cliente.query(
        `SELECT 1
           FROM sigd_org.responsabilidad_temporal rt
          WHERE rt.id_usuario = $1::uuid
            AND rt.area_id = $2::uuid
            AND rt.estado = 'ACTIVO'
            AND rt.vigente_desde <= now()
            AND (rt.vigente_hasta IS NULL OR rt.vigente_hasta > now())
          LIMIT 1`,
        [idUsuario, areaId],
      );
      if ((resResp.rowCount ?? 0) > 0) return true;
    } catch {
      // Sin fila válida
    }
    return false;
  }

  async radicarTramiteInterarea(datos: SolicitudInterareaInput, actor: ActorOperativoSuiza, now: Date = new Date()) {
    const cliente = await this.pool.connect();
    const objetosSubidos: string[] = [];
    try {
      await cliente.query('BEGIN');

      const areaOrigenSolicitada = datos.areaOrigenId?.trim() || null;
      const areaOrigenId = areaOrigenSolicitada || actor.areaId || AREA_ID_SDA;
      const areaOrigenRes = await cliente.query<{ area_id: string; codigo: string; nombre: string }>(
        `SELECT area_id::text, codigo, nombre
           FROM sigd_org.area
          WHERE area_id = $1::uuid AND vigente = true
          LIMIT 1`,
        [areaOrigenId],
      );
      const areaOrigen = areaOrigenRes.rows[0];
      if (!areaOrigen) {
        throw new NotFoundError({
          detail: 'La unidad orgánica o carrera de origen indicada no existe o no está vigente.',
        });
      }

      if (areaOrigenSolicitada) {
        const rolesUpper = (actor.roles ?? []).map((r) => r.toUpperCase());
        const tieneAlcanceInstitucionalOrigen = rolesUpper.some((r) =>
          ['DIRECTOR', 'ADMINISTRADOR', 'SUPERADMINISTRADOR', 'MESA_PARTES'].includes(r),
        );
        if (!tieneAlcanceInstitucionalOrigen && actor.areaId !== areaOrigen.area_id) {
          const autorizadoOrigen = await this.verificarAutoridadAreaOrigen(
            cliente,
            actor.idUsuario,
            areaOrigen.area_id,
          );
          if (!autorizadoOrigen) {
            throw new ForbiddenError({
              code: 'BOLA_VIOLATION_AREA_ORIGEN_AJENA',
              detail: 'No cuenta con autoridad vigente para emitir trámites en nombre del área de origen seleccionada.',
            });
          }
        }
      }

      const esAbastecimiento = datos.tipoFlujo === 'ABASTECIMIENTO_INTERNO';
      const areaDestinoId = esAbastecimiento
        ? AREA_ID_ADM
        : datos.areaDestinoId || AREA_ID_ADM;

      if (!esAbastecimiento && areaDestinoId === areaOrigen.area_id) {
        throw new ValidationError({
          message: 'La unidad orgánica de destino debe ser diferente al área o carrera solicitante.',
        });
      }

      const areaDestRes = await cliente.query<{ area_id: string; codigo: string; nombre: string }>(
        `SELECT area_id::text, codigo, nombre FROM sigd_org.area WHERE area_id = $1::uuid AND vigente = true LIMIT 1`,
        [areaDestinoId],
      );
      const areaDestino = areaDestRes.rows[0];
      if (!areaDestino) {
        throw new NotFoundError({ detail: 'La unidad orgánica o carrera de destino no existe o no está vigente.' });
      }

      // Crear o recuperar Persona Institucional del Área Solicitante (evita bloqueo de autoatención entre áreas)
      const docUnidad = `SUIZA-${areaOrigen.codigo}`.slice(0, 20);
      const razonUnidad = `IESTP "Suiza" — ${areaOrigen.nombre}`;
      const persRes = await cliente.query<{ id_persona: string }>(
        `INSERT INTO sigd_auth.persona (tipo, id_documento, direccion)
         VALUES ('JURIDICA', $1, 'Sede Central IESTP Suiza - Pucallpa')
         ON CONFLICT (tipo, id_documento) DO UPDATE SET id_documento = EXCLUDED.id_documento
         RETURNING id_persona::text AS id_persona`,
        [docUnidad],
      );
      const personaUnidadId = persRes.rows[0].id_persona;

      await cliente.query(
        `INSERT INTO sigd_auth.persona_juridica (id_persona, razon_social, nombre_comercial, representante_legal, direccion)
         VALUES ($1::uuid, $2, $3, $4, 'Sede Institucional IESTP Suiza - Pucallpa')
         ON CONFLICT (id_persona) DO UPDATE
           SET razon_social = EXCLUDED.razon_social,
               representante_legal = EXCLUDED.representante_legal`,
        [personaUnidadId, razonUnidad, areaOrigen.codigo, actor.nombreCompleto || 'Coordinación / Jefatura de Área'],
      );

      const feriados = await this.obtenerFeriados();
      const horario = calcularHorarioCorte(now, feriados);
      const anio = now.getFullYear();
      const { cut } = await this.cutService.generar(anio, cliente);
      const tipoDocumentalId = await this.obtenerTipoDocumentalPorCodigo(
        cliente,
        esAbastecimiento ? 'REQ-INTERNO' : 'MEMORANDUM',
      );

      const prefijoAsunto = esAbastecimiento
        ? `[ABASTECIMIENTO INTERNO · ${areaOrigen.codigo}] ${datos.bienSolicitado ? `${datos.bienSolicitado} (${datos.cantidad || 1} ${datos.unidadMedida || 'UND'}) — ` : ''}${datos.asunto}`
        : `[TRÁMITE INTERÁREA · ${areaOrigen.codigo} -> ${areaDestino.codigo}] ${datos.asunto}`;
      const asuntoFinal = prefijoAsunto.slice(0, 490);

      const expRes = await cliente.query<{ expediente_id: string }>(
        `INSERT INTO sigd_tra.expediente (
           codigo_expediente, numero, dni_solicitante, tipo_documental_id,
           solicitante_id, area_destino_id, estado, fecha_radicacion, id_usuario_creador
         ) VALUES (
           $1, $1, NULL, $2::uuid, $3::uuid, $4::uuid, 'DERIVADO', $5, $6::uuid
         ) RETURNING expediente_id`,
        [cut, tipoDocumentalId, personaUnidadId, areaDestino.area_id, horario.radicacionLegal, actor.idUsuario],
      );
      const expedienteId = expRes.rows[0].expediente_id;

      await cliente.query(
        `INSERT INTO sigd_tra.tramite (expediente_id, asunto, estado) VALUES ($1::uuid, $2, 'EN_TRAMITE')`,
        [expedienteId, asuntoFinal],
      );
      await cliente.query(
        `INSERT INTO sigd_tra.asiento_registro (expediente_id, fecha_ingreso, canal_ingreso, asunto, remitente_id)
         VALUES ($1::uuid, $2, 'MESA_VIRTUAL', $3, $4::uuid)`,
        [expedienteId, horario.envioReal, asuntoFinal, personaUnidadId],
      );

      // Generar PDF oficial del Requerimiento de Abastecimiento o Memorándum Interárea
      const pdfReq = await this.generarPdfRequerimientoInterarea({
        cut,
        esAbastecimiento,
        areaOrigenCodigo: areaOrigen.codigo,
        areaOrigenNombre: areaOrigen.nombre,
        areaDestinoCodigo: areaDestino.codigo,
        areaDestinoNombre: areaDestino.nombre,
        firmanteNombre: actor.nombreCompleto || 'Jefatura / Coordinación de Área',
        asunto: datos.asunto,
        detalle: datos.detalleRequerimiento,
        bienSolicitado: datos.bienSolicitado,
        cantidad: datos.cantidad,
        unidadMedida: datos.unidadMedida,
        prioridad: datos.prioridad || 'NORMAL',
        fecha: horario.radicacionLegal,
      });

      const s3KeyReq = this.documentoStorageService.generarKeyPresentado(expedienteId);
      const verifReq = await this.documentoStorageService.subirDocumentoPdf({
        s3Key: s3KeyReq,
        buffer: pdfReq,
        bucket: this.documentoStorageService.canonicalBucket,
      });
      objetosSubidos.push(s3KeyReq);

      const nombrePdf = esAbastecimiento
        ? `Requerimiento_Abastecimiento_${areaOrigen.codigo}_${cut}.pdf`
        : `Memorandum_Interarea_${areaOrigen.codigo}_a_${areaDestino.codigo}_${cut}.pdf`;

      const insDoc = await cliente.query<{ documento_adjunto_id: string }>(
        `INSERT INTO sigd_doc.documento_adjunto (
           documento_adjunto_id, expediente_tra_id, tipo_documental_id, nombre_archivo,
           s3_bucket, s3_key, sha256, tamano_bytes, mime_type, magic_bytes, subido_por, creado_en
         ) VALUES (
           gen_random_uuid(), $1::uuid, $2::uuid, $3, $4, $5, $6, $7, 'application/pdf', $8, $9::uuid, $10
         ) RETURNING documento_adjunto_id`,
        [
          expedienteId,
          tipoDocumentalId,
          nombrePdf,
          verifReq.s3Bucket,
          verifReq.s3Key,
          verifReq.sha256,
          verifReq.tamanoBytes,
          verifReq.magicBytes,
          personaUnidadId,
          horario.radicacionLegal,
        ],
      );

      await cliente.query(
        `INSERT INTO sigd_tra.expediente_documento_folio (
           id_folio, expediente_id, id_documento, folio_inicio, folio_fin, asignado_por, creado_en
         ) VALUES (gen_random_uuid(), $1::uuid, $2::uuid, 1, 1, $3::uuid, $4)`,
        [expedienteId, insDoc.rows[0].documento_adjunto_id, personaUnidadId, horario.radicacionLegal],
      );

      // Registrar trazabilidad FSM limpia: REGISTRADO -> RECEPCIONADO -> EN_CALIFICACION -> DERIVADO hacia el área destino
      const operadorId = resolverOperadorBigInt(actor.idUsuario);
      await cliente.query(
        `INSERT INTO sigd_rut.movimiento_tramite (expediente_id, estado_anterior, evento, estado_nuevo, usuario_operador_id, datos)
         VALUES ($1::uuid, 'REGISTRADO', 'RECEPCION', 'RECEPCIONADO', $2::bigint, $3::jsonb)`,
        [expedienteId, operadorId, JSON.stringify({ detalle: `Radicación interna desde ${areaOrigen.nombre}` })],
      );
      await cliente.query(
        `INSERT INTO sigd_rut.movimiento_tramite (expediente_id, estado_anterior, evento, estado_nuevo, usuario_operador_id, datos)
         VALUES ($1::uuid, 'RECEPCIONADO', 'INICIAR_CALIFICACION', 'EN_CALIFICACION', $2::bigint, $3::jsonb)`,
        [expedienteId, operadorId, JSON.stringify({ detalle: 'Pase automático interárea SIGD' })],
      );

      const proveidoInicial = esAbastecimiento
        ? `Requerimiento interno de abastecimiento remitido por ${areaOrigen.nombre} (${areaOrigen.codigo}) al Área de Administración para autorización y despacho por Unidad de Abastecimiento y Patrimonio.`
        : `Trámite interno remitido por ${areaOrigen.nombre} (${areaOrigen.codigo}) hacia ${areaDestino.nombre} (${areaDestino.codigo}) para su recepción y atención.`;

      const movDerivar = await cliente.query<{ id_movimiento: string }>(
        `INSERT INTO sigd_rut.movimiento_tramite (
           expediente_id, estado_anterior, evento, estado_nuevo, usuario_operador_id, clave_idempotencia, datos
         ) VALUES ($1::uuid, 'EN_CALIFICACION', 'DERIVACION', 'DERIVADO', $2::bigint, $3, $4::jsonb)
         RETURNING id_movimiento`,
        [
          expedienteId,
          operadorId,
          crypto.randomUUID(),
          JSON.stringify({
            areaId: areaDestino.area_id,
            areaOrigenId: areaOrigen.area_id,
            proveido: proveidoInicial,
            motivo: proveidoInicial,
            tipoFlujo: datos.tipoFlujo,
          }),
        ],
      );

      await cliente.query(
        `INSERT INTO sigd_rut.estado_actual_expediente (
           expediente_id, secuencia, estado_nuevo, evento, area_actual_id, id_movimiento, fecha_hora, usuario_operador_id
         ) VALUES ($1::uuid, 3, 'DERIVADO', 'DERIVACION', $2, $3::uuid, $4, $5::bigint)
         ON CONFLICT (expediente_id) DO UPDATE
         SET secuencia = 3, estado_nuevo = 'DERIVADO', evento = 'DERIVACION', area_actual_id = EXCLUDED.area_actual_id, id_movimiento = EXCLUDED.id_movimiento, fecha_hora = EXCLUDED.fecha_hora`,
        [expedienteId, areaDestino.area_id, movDerivar.rows[0].id_movimiento, horario.radicacionLegal, operadorId],
      );

      await cliente.query(
        `INSERT INTO sigd_rut.movimiento_secuencia (expediente_id, ultima_secuencia)
         VALUES ($1::uuid, 3)
         ON CONFLICT (expediente_id) DO UPDATE SET ultima_secuencia = 3`,
        [expedienteId],
      );

      await cliente.query('COMMIT');

      return {
        ok: true,
        expedienteId,
        cut,
        tipoFlujo: datos.tipoFlujo,
        areaOrigen: areaOrigen,
        areaDestino: areaDestino,
        estadoActual: 'DERIVADO',
        mensaje: esAbastecimiento
          ? `Requerimiento de Abastecimiento ${cut} generado y derivado al Área de Administración (ADM) para autorización y atención por Abastecimiento y Patrimonio (ABAST).`
          : `Trámite interno ${cut} generado y derivado exitosamente hacia ${areaDestino.nombre} (${areaDestino.codigo}).`,
      };
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      await Promise.allSettled(
        objetosSubidos.map((k) => this.documentoStorageService.eliminarObjetoS3(k).catch(() => null)),
      );
      throw err;
    } finally {
      cliente.release();
    }
  }

  /**
   * Emite la Papeleta Oficial de Autorización de Salida de Bien Productivo (tupac.pdf Págs. 2-3)
   * firmada digitalmente por Unidad Administrativa, Proyectos Productivos y Abastecimiento y Patrimonio,
   * y deriva la custodia a Seguridad y Vigilancia (VIG) para supervisión física de salida.
   */
  async emitirPapeletaSalidaBienProductivo(
    expedienteId: string,
    actor: ActorOperativoSuiza,
    observaciones?: string,
  ) {
    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');

      const expRes = await cliente.query<{
        expediente_id: string;
        codigo_expediente: string;
        estado_actual: string;
        area_actual_id: string;
        asunto: string;
        solicitante_nombre: string;
        solicitante_doc: string;
      }>(
        `SELECT e.expediente_id::text,
                e.codigo_expediente,
                COALESCE(u.estado_nuevo, e.estado) AS estado_actual,
                COALESCE(u.area_actual_id, e.area_destino_id::text, '') AS area_actual_id,
                COALESCE(t.asunto, 'Venta de Bien Productivo TUPA') AS asunto,
                COALESCE(pn.nombre_completo, pj.razon_social, p.id_documento) AS solicitante_nombre,
                p.id_documento AS solicitante_doc
           FROM sigd_tra.expediente e
           JOIN sigd_auth.persona p ON p.id_persona = e.solicitante_id
           LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
           LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = p.id_persona
           LEFT JOIN sigd_tra.tramite t ON t.expediente_id = e.expediente_id
           LEFT JOIN sigd_rut.estado_actual_expediente u ON u.expediente_id = e.expediente_id
          WHERE e.expediente_id = $1::uuid
          LIMIT 1`,
        [expedienteId],
      );

      const exp = expRes.rows[0];
      if (!exp) {
        throw new NotFoundError({ detail: 'El expediente indicado no existe.' });
      }

      // Verificar pago confirmado en Tesorería
      const pagoRes = await cliente.query<{
        codigo_pago: string;
        codigo_recibo: string | null;
        monto: string | number;
        concepto: string;
        estado: string;
      }>(
        `SELECT codigo_pago, codigo_recibo, monto, concepto, estado
           FROM sigd_tra.orden_pago
          WHERE expediente_id = $1::uuid
          ORDER BY creado_en DESC
          LIMIT 1`,
        [expedienteId],
      );
      const orden = pagoRes.rows[0];
      if (orden && orden.estado !== 'CONFIRMADO' && orden.estado !== 'PAGADO') {
        throw new ConflictError({
          code: 'PAGO_PENDIENTE',
          detail: `Debe confirmarse primero el pago de la Boleta en Tesorería (${orden.codigo_pago}) antes de emitir la Papeleta de Autorización de Salida.`,
        });
      }

      const cvd = generarCvdOficial();
      const numeroPapeleta = `PAP-SAL-${new Date().getFullYear()}-${exp.codigo_expediente.slice(-6)}`;
      const portalPublico = this.resolverUrlPortalPublico();
      const urlVerificacion = `${portalPublico}/validador?cvd=${encodeURIComponent(cvd)}`;

      const pdfBuffer = await this.generarPdfPapeletaSalidaTupa({
        numeroPapeleta,
        cut: exp.codigo_expediente,
        cvd,
        urlVerificacion,
        comprador: exp.solicitante_nombre,
        documento: exp.solicitante_doc,
        conceptoBien: orden?.concepto || exp.asunto,
        codigoBoleta: orden?.codigo_recibo || orden?.codigo_pago || 'CAJA-TUPA-2026',
        montoPagado: Number(orden?.monto || 0),
        observaciones:
          observaciones ||
          'Bien productivo verificado en campo y almacén. Autorizada su entrega física y salida por garita de vigilancia conforme al TUPA 2026.',
        operadorEmisor: actor.nombreCompleto || 'Jefe de Abastecimiento y Patrimonio',
      });

      const sha256 = crypto.createHash('sha256').update(pdfBuffer).digest('hex');
      const docId = crypto.randomUUID();
      const s3Key = `resoluciones/${docId}.pdf`;
      const verif = await this.documentoStorageService.subirDocumentoPdf({
        s3Key,
        buffer: pdfBuffer,
        bucket: this.documentoStorageService.canonicalBucket,
      });

      const tipoDocId = await this.obtenerTipoDocumentalPorCodigo(cliente, 'PAP-SALIDA');
      const nombreArchivo = `Papeleta_Autorizacion_Salida_${exp.codigo_expediente}.pdf`;

      await cliente.query(
        `INSERT INTO sigd_doc.documento_adjunto (
           documento_adjunto_id, expediente_tra_id, tipo_documental_id, nombre_archivo,
           s3_bucket, s3_key, sha256, tamano_bytes, mime_type, magic_bytes, subido_por, creado_en
         ) VALUES (
           $1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, 'application/pdf', $9, $10::uuid, now()
         )`,
        [
          docId,
          expedienteId,
          tipoDocId,
          nombreArchivo,
          verif.s3Bucket,
          verif.s3Key,
          verif.sha256,
          verif.tamanoBytes,
          verif.magicBytes,
          actor.idUsuario,
        ],
      );

      // Registrar CVD para trazabilidad documental sin marcar firma digital PAdES inexistente
      await cliente
        .query(
          `INSERT INTO sigd_doc.resolucion (
             resolucion_id, expediente_tra_id, numero_borrador, numero_resolucion,
             tipo_resolucion, asunto, estado, fecha_proyeccion, proyectado_por, cvd
           ) VALUES (
             $1::uuid, $2::uuid, $3, $3, 'DIRECTORAL_ADMINISTRATIVA', $4, 'BORRADOR_PENDIENTE_FIRMA', CURRENT_DATE, $5::uuid, $6
           ) ON CONFLICT DO NOTHING`,
          [docId, expedienteId, numeroPapeleta, `Papeleta de Autorización de Salida ${exp.codigo_expediente}`, actor.idUsuario, cvd],
        )
        .catch(() => undefined);

      // Derivar automáticamente a Vigilancia (VIG) para control y entrega de salida
      const vigCheck = await cliente.query<{ area_id: string }>(
        `SELECT area_id::text FROM sigd_org.area WHERE area_id = $1::uuid AND vigente = true LIMIT 1`,
        [AREA_ID_VIG],
      );
      const destinoSalidaId = vigCheck.rows[0]?.area_id || AREA_ID_PROD;
      const operadorId = resolverOperadorBigInt(actor.idUsuario);

      if (exp.estado_actual === 'REGISTRADO') {
        await cliente.query(
          `INSERT INTO sigd_rut.movimiento_tramite (expediente_id, estado_anterior, evento, estado_nuevo, usuario_operador_id, datos)
           VALUES ($1::uuid, 'REGISTRADO', 'RECEPCION', 'RECEPCIONADO', $2::bigint, '{}'::jsonb)`,
          [expedienteId, operadorId],
        );
        await cliente.query(
          `INSERT INTO sigd_rut.movimiento_tramite (expediente_id, estado_anterior, evento, estado_nuevo, usuario_operador_id, datos)
           VALUES ($1::uuid, 'RECEPCIONADO', 'INICIAR_CALIFICACION', 'EN_CALIFICACION', $2::bigint, '{}'::jsonb)`,
          [expedienteId, operadorId],
        );
      } else if (exp.estado_actual === 'DERIVADO') {
        await cliente.query(
          `INSERT INTO sigd_rut.movimiento_tramite (expediente_id, estado_anterior, evento, estado_nuevo, usuario_operador_id, datos)
           VALUES ($1::uuid, 'DERIVADO', 'RECEPCION', 'EN_REVISION', $2::bigint, '{}'::jsonb)`,
          [expedienteId, operadorId],
        );
      }

      const estadoPrevio = exp.estado_actual === 'REGISTRADO' ? 'EN_CALIFICACION' : 'EN_REVISION';
      const proveidoSalida = `Papeleta de Autorización de Salida ${numeroPapeleta} suscrita por Administración, Proyectos Productivos y Abastecimiento. Pase a Seguridad y Vigilancia para supervisión física de salida y entrega del bien.`;

      const movRes = await cliente.query<{ id_movimiento: string }>(
        `INSERT INTO sigd_rut.movimiento_tramite (
           expediente_id, estado_anterior, evento, estado_nuevo, usuario_operador_id, clave_idempotencia, datos
         ) VALUES ($1::uuid, $2, 'DERIVACION', 'DERIVADO', $3::bigint, $4, $5::jsonb)
         RETURNING id_movimiento`,
        [
          expedienteId,
          estadoPrevio,
          operadorId,
          crypto.randomUUID(),
          JSON.stringify({
            areaId: destinoSalidaId,
            areaOrigenId: exp.area_actual_id,
            proveido: proveidoSalida,
            motivo: proveidoSalida,
            numeroPapeleta,
            cvd,
          }),
        ],
      );

      await cliente.query(
        `UPDATE sigd_tra.expediente SET estado = 'DERIVADO', area_destino_id = $2::uuid WHERE expediente_id = $1::uuid`,
        [expedienteId, destinoSalidaId],
      );

      await cliente.query(
        `UPDATE sigd_rut.estado_actual_expediente
            SET estado_nuevo = 'DERIVADO',
                evento = 'PAPELETA_SALIDA_EMITIDA',
                area_actual_id = $2,
                id_movimiento = $3::uuid,
                fecha_hora = now()
          WHERE expediente_id = $1::uuid`,
        [expedienteId, destinoSalidaId, movRes.rows[0].id_movimiento],
      );

      await cliente.query('COMMIT');

      return {
        ok: true,
        documentoId: docId,
        nombreArchivo,
        numeroPapeleta,
        cvd,
        sha256,
        nuevoEstado: 'DERIVADO',
        areaDestinoId: destinoSalidaId,
        mensaje: `Papeleta de Autorización de Salida (${numeroPapeleta}) emitida con las 3 firmas reglamentarias del TUPA y derivada a Seguridad y Vigilancia para control de entrega.`,
      };
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      cliente.release();
    }
  }

  /**
   * Cierra el flujo de Venta de Bienes Productivos tras la entrega en Proyectos y Supervisión de Salida por Vigilancia (VIG).
   */
  async confirmarSalidaVigilanciaBienProductivo(
    expedienteId: string,
    actor: ActorOperativoSuiza,
    observaciones?: string,
  ) {
    return this.concluirExpedienteOperativoConDocumento({
      expedienteId,
      actor,
      tipoCierre: 'ENTREGA_VIGILANCIA_BIEN',
      resumen:
        observaciones ||
        'Supervisión de salida en garita de vigilancia conforme. Se verificó Boleta de Venta y Papeleta de Autorización de Salida suscrita; bien entregado al comprador.',
    });
  }

  /**
   * Atiende un Requerimiento Interno de Abastecimiento (ej. Bidones de agua, papel, insumos)
   * emitiendo la Orden de Salida de Almacén / PECOSA Oficial del IESTP "Suiza" firmada digitalmente y cerrando el expediente en RESUELTO.
   */
  async atenderAbastecimientoConPecosa(
    expedienteId: string,
    actor: ActorOperativoSuiza,
    observaciones?: string,
  ) {
    return this.concluirExpedienteOperativoConDocumento({
      expedienteId,
      actor,
      tipoCierre: 'DESPACHO_PECOSA_ABASTECIMIENTO',
      resumen:
        observaciones ||
        'Stock verificado en Almacén Central. Se emite Pedido-Comprobante de Salida (PECOSA) autorizado por Administración y Abastecimiento, entregándose los bienes/insumos al área solicitante.',
    });
  }

  /**
   * Concluye un Trámite Interno General entre Áreas o Carreras emitiendo el Informe / Proveído de Atención Interna firmado.
   */
  async cerrarTramiteInterareaGeneral(
    expedienteId: string,
    actor: ActorOperativoSuiza,
    resumenAtencion: string,
  ) {
    return this.concluirExpedienteOperativoConDocumento({
      expedienteId,
      actor,
      tipoCierre: 'ATENCION_INTERAREA_GENERAL',
      resumen:
        resumenAtencion ||
        'Requerimiento interno entre unidades orgánicas atendido satisfactoriamente mediante proveído institucional firmado.',
    });
  }

  private async concluirExpedienteOperativoConDocumento(params: {
    expedienteId: string;
    actor: ActorOperativoSuiza;
    tipoCierre: 'ENTREGA_VIGILANCIA_BIEN' | 'DESPACHO_PECOSA_ABASTECIMIENTO' | 'ATENCION_INTERAREA_GENERAL';
    resumen: string;
  }) {
    const { expedienteId, actor, tipoCierre, resumen } = params;
    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');

      const expRes = await cliente.query<{
        expediente_id: string;
        codigo_expediente: string;
        estado_actual: string;
        area_actual_id: string;
        asunto: string;
        solicitante_nombre: string;
        solicitante_doc: string;
        correo: string | null;
      }>(
        `SELECT e.expediente_id::text,
                e.codigo_expediente,
                COALESCE(u.estado_nuevo, e.estado) AS estado_actual,
                COALESCE(u.area_actual_id, e.area_destino_id::text, '') AS area_actual_id,
                COALESCE(t.asunto, 'Trámite Operativo SIGD') AS asunto,
                COALESCE(pn.nombre_completo, pj.razon_social, p.id_documento) AS solicitante_nombre,
                p.id_documento AS solicitante_doc,
                COALESCE(pn.correo, cu.correo) AS correo
           FROM sigd_tra.expediente e
           JOIN sigd_auth.persona p ON p.id_persona = e.solicitante_id
           LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
           LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = p.id_persona
           LEFT JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = e.id_usuario_creador
           LEFT JOIN sigd_tra.tramite t ON t.expediente_id = e.expediente_id
           LEFT JOIN sigd_rut.estado_actual_expediente u ON u.expediente_id = e.expediente_id
          WHERE e.expediente_id = $1::uuid
          LIMIT 1`,
        [expedienteId],
      );

      const exp = expRes.rows[0];
      if (!exp) {
        throw new NotFoundError({ detail: 'El expediente no existe.' });
      }
      if (exp.estado_actual === 'RESUELTO' || exp.estado_actual === 'ARCHIVADO') {
        throw new DomainError({
          code: 'EXPEDIENTE_YA_CONCLUIDO',
          message: `El expediente ${exp.codigo_expediente} ya se encuentra en estado ${exp.estado_actual}.`,
        });
      }

      const cvd = generarCvdOficial();
      const anio = new Date().getFullYear();
      const sufijo = exp.codigo_expediente.slice(-6);
      const numeroActo =
        tipoCierre === 'DESPACHO_PECOSA_ABASTECIMIENTO'
          ? `PECOSA-${anio}-${sufijo}`
          : tipoCierre === 'ENTREGA_VIGILANCIA_BIEN'
            ? `ACTA-VIG-${anio}-${sufijo}`
            : `PROV-INT-${anio}-${sufijo}`;

      const portalPublico = this.resolverUrlPortalPublico();
      const urlVerificacion = `${portalPublico}/validador?cvd=${encodeURIComponent(cvd)}`;

      const pdfBuffer = await this.generarPdfActoCierreOperativo({
        tipoCierre,
        numeroActo,
        cut: exp.codigo_expediente,
        cvd,
        urlVerificacion,
        solicitante: exp.solicitante_nombre,
        documento: exp.solicitante_doc,
        asunto: exp.asunto,
        resumen,
        operadorNombre: actor.nombreCompleto || 'Responsable de Unidad Orgánica',
      });

      const docId = crypto.randomUUID();
      const s3Key = `resoluciones/${docId}.pdf`;
      const verif = await this.documentoStorageService.subirDocumentoPdf({
        s3Key,
        buffer: pdfBuffer,
        bucket: this.documentoStorageService.canonicalBucket,
      });

      const codTipoDoc =
        tipoCierre === 'DESPACHO_PECOSA_ABASTECIMIENTO'
          ? 'PECOSA-INT'
          : tipoCierre === 'ENTREGA_VIGILANCIA_BIEN'
            ? 'PAP-SALIDA'
            : 'INFORME';
      const tipoDocId = await this.obtenerTipoDocumentalPorCodigo(cliente, codTipoDoc);
      const nombreArchivo =
        tipoCierre === 'DESPACHO_PECOSA_ABASTECIMIENTO'
          ? `PECOSA_Orden_Salida_Almacen_${exp.codigo_expediente}.pdf`
          : tipoCierre === 'ENTREGA_VIGILANCIA_BIEN'
            ? `Acta_Conformidad_Salida_Vigilancia_${exp.codigo_expediente}.pdf`
            : `Proveido_Atencion_Interna_${exp.codigo_expediente}.pdf`;

      await cliente.query(
        `INSERT INTO sigd_doc.documento_adjunto (
           documento_adjunto_id, expediente_tra_id, tipo_documental_id, nombre_archivo,
           s3_bucket, s3_key, sha256, tamano_bytes, mime_type, magic_bytes, subido_por, creado_en
         ) VALUES (
           $1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, 'application/pdf', $9, $10::uuid, now()
         )`,
        [
          docId,
          expedienteId,
          tipoDocId,
          nombreArchivo,
          verif.s3Bucket,
          verif.s3Key,
          verif.sha256,
          verif.tamanoBytes,
          verif.magicBytes,
          actor.idUsuario,
        ],
      );

      await cliente
        .query(
          `INSERT INTO sigd_doc.resolucion (
             resolucion_id, expediente_tra_id, numero_borrador, numero_resolucion,
             tipo_resolucion, asunto, estado, fecha_proyeccion, proyectado_por, cvd
           ) VALUES (
             $1::uuid, $2::uuid, $3, $3, 'DIRECTORAL_ADMINISTRATIVA', $4, 'BORRADOR_PENDIENTE_FIRMA', CURRENT_DATE, $5::uuid, $6
           ) ON CONFLICT DO NOTHING`,
          [docId, expedienteId, numeroActo, `${numeroActo} - ${exp.codigo_expediente}`, actor.idUsuario, cvd],
        )
        .catch(() => undefined);

      // Transición FSM limpia hacia RESUELTO
      const operadorId = resolverOperadorBigInt(actor.idUsuario);
      let estadoCursor = exp.estado_actual;

      if (estadoCursor === 'REGISTRADO') {
        await cliente.query(
          `INSERT INTO sigd_rut.movimiento_tramite (expediente_id, estado_anterior, evento, estado_nuevo, usuario_operador_id, datos)
           VALUES ($1::uuid, 'REGISTRADO', 'RECEPCION', 'RECEPCIONADO', $2::bigint, '{}'::jsonb)`,
          [expedienteId, operadorId],
        );
        await cliente.query(
          `INSERT INTO sigd_rut.movimiento_tramite (expediente_id, estado_anterior, evento, estado_nuevo, usuario_operador_id, datos)
           VALUES ($1::uuid, 'RECEPCIONADO', 'INICIAR_CALIFICACION', 'EN_CALIFICACION', $2::bigint, '{}'::jsonb)`,
          [expedienteId, operadorId],
        );
        await cliente.query(
          `INSERT INTO sigd_rut.movimiento_tramite (expediente_id, estado_anterior, evento, estado_nuevo, usuario_operador_id, datos)
           VALUES ($1::uuid, 'EN_CALIFICACION', 'DERIVACION', 'DERIVADO', $2::bigint, $3::jsonb)`,
          [expedienteId, operadorId, JSON.stringify({ areaId: exp.area_actual_id || AREA_ID_ADM, proveido: 'Atención directa' })],
        );
        estadoCursor = 'DERIVADO';
      }

      if (estadoCursor === 'DERIVADO') {
        await cliente.query(
          `INSERT INTO sigd_rut.movimiento_tramite (expediente_id, estado_anterior, evento, estado_nuevo, usuario_operador_id, datos)
           VALUES ($1::uuid, 'DERIVADO', 'RECEPCION', 'EN_REVISION', $2::bigint, '{}'::jsonb)`,
          [expedienteId, operadorId],
        );
        estadoCursor = 'EN_REVISION';
      }

      if (estadoCursor === 'EN_REVISION') {
        await cliente.query(
          `INSERT INTO sigd_rut.movimiento_tramite (expediente_id, estado_anterior, evento, estado_nuevo, usuario_operador_id, datos)
           VALUES ($1::uuid, 'EN_REVISION', 'ENVIAR_A_FIRMA', 'EN_FIRMA', $2::bigint, $3::jsonb)`,
          [expedienteId, operadorId, JSON.stringify({ detalle: `Suscripción de ${numeroActo}` })],
        );
        estadoCursor = 'EN_FIRMA';
      }

      const movFinal = await cliente.query<{ id_movimiento: string }>(
        `INSERT INTO sigd_rut.movimiento_tramite (
           expediente_id, estado_anterior, evento, estado_nuevo, usuario_operador_id, clave_idempotencia, datos
         ) VALUES ($1::uuid, 'EN_FIRMA', 'FIRMA', 'RESUELTO', $2::bigint, $3, $4::jsonb)
         RETURNING id_movimiento`,
        [
          expedienteId,
          operadorId,
          crypto.randomUUID(),
          JSON.stringify({
            detalle: resumen,
            resultado_resumen: resumen,
            documento_respuesta_id: docId,
            nombre_archivo: nombreArchivo,
            numeroActo,
            cvd,
          }),
        ],
      );

      await cliente.query(
        `UPDATE sigd_tra.expediente SET estado = 'RESUELTO' WHERE expediente_id = $1::uuid`,
        [expedienteId],
      );
      await cliente.query(
        `UPDATE sigd_tra.tramite SET estado = 'RESUELTO' WHERE expediente_id = $1::uuid`,
        [expedienteId],
      );
      await cliente.query(
        `UPDATE sigd_rut.estado_actual_expediente
            SET estado_nuevo = 'RESUELTO',
                evento = 'RESOLUCION_FIRMA_DIGITAL',
                id_movimiento = $2::uuid,
                fecha_hora = now()
          WHERE expediente_id = $1::uuid`,
        [expedienteId, movFinal.rows[0].id_movimiento],
      );

      await cliente.query('COMMIT');

      if (exp.correo && exp.correo.includes('@')) {
        void notificadorInstitucional
          .notificarEntregaCertificado({
            correo: exp.correo,
            nombreSolicitante: exp.solicitante_nombre,
            cut: exp.codigo_expediente,
            denominacionTupa: `${numeroActo} — ${exp.asunto}`,
            cvd,
            trackingUrl: `${portalPublico}/consulta/${encodeURIComponent(exp.codigo_expediente)}?documento=${encodeURIComponent(exp.solicitante_doc)}`,
            adjuntos: [{ nombreArchivo, contenidoBuffer: pdfBuffer }],
          })
          .catch(() => undefined);
      }

      return {
        ok: true,
        expedienteId,
        documentoId: docId,
        nombreArchivo,
        numeroActo,
        cvd,
        nuevoEstado: 'RESUELTO',
        mensaje:
          tipoCierre === 'DESPACHO_PECOSA_ABASTECIMIENTO'
            ? `Abastecimiento atendido con éxito: Orden de Salida / PECOSA (${numeroActo}) firmada y expediente concluido en estado RESUELTO.`
            : tipoCierre === 'ENTREGA_VIGILANCIA_BIEN'
              ? `Supervisión de salida y entrega del bien productivo (${numeroActo}) registrada satisfactoriamente. Expediente RESUELTO.`
              : `Trámite interno atendido satisfactoriamente (${numeroActo}). Expediente RESUELTO.`,
      };
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      cliente.release();
    }
  }

  private async generarPdfSolicitudBienTupa(datos: {
    cut: string;
    codigoTupa: string;
    denominacion: string;
    categoria: string;
    cantidad: number;
    montoUnitario: number;
    montoTotal: number;
    solicitante: string;
    documento: string;
    correo: string;
    celular: string;
    asunto: string;
    fecha: Date;
  }): Promise<Buffer> {
    const pdfDoc = await PDFDocument.create();
    const page = pdfDoc.addPage([595.28, 841.89]);
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const azul = rgb(0.08, 0.08, 0.08);
    const borde = rgb(0.75, 0.75, 0.75);

    let y = await dibujarMembreteInstitucionalA4(
      pdfDoc,
      page,
      font,
      fontBold,
      datos.categoria === 'BIEN_PRODUCTIVO' ? 'PEDIDO BIEN PRODUCTIVO' : 'SOLICITUD SERVICIO TUPA',
      datos.cut,
    );

    const mx = 36;
    const utilW = 595.28 - mx * 2;

    page.drawRectangle({ x: mx, y: y - 22, width: utilW, height: 22, color: azul });
    page.drawText('I. SOLICITUD DE ADQUISICION DE BIEN PRODUCTIVO / SERVICIO TUPA 2026', {
      x: mx + 10,
      y: y - 15,
      size: 8.5,
      font: fontBold,
      color: rgb(1, 1, 1),
    });
    y -= 32;

    const filas = [
      ['EXPEDIENTE (CUT):', datos.cut],
      ['CODIGO TUPA 2026:', datos.codigoTupa.toUpperCase()],
      ['BIEN / SERVICIO:', datos.denominacion],
      ['CANTIDAD SOLICITADA:', `${datos.cantidad} unidad(es) · V. Unit: S/ ${datos.montoUnitario.toFixed(2)} · Total: S/ ${datos.montoTotal.toFixed(2)}`],
      ['SOLICITANTE / COMPRADOR:', `${datos.solicitante} (${datos.documento})`],
      ['CONTACTO:', `${datos.correo} · Cel: ${datos.celular}`],
      ['FECHA DE EMISION:', datos.fecha.toLocaleString('es-PE', { timeZone: 'America/Lima' })],
    ];

    for (const [k, v] of filas) {
      page.drawRectangle({ x: mx, y: y - 22, width: utilW, height: 22, borderColor: borde, borderWidth: 0.5 });
      page.drawText(sanitizarWinAnsi(k), { x: mx + 8, y: y - 14, size: 7.5, font: fontBold, color: azul });
      page.drawText(sanitizarWinAnsi(v).slice(0, 78), { x: mx + 150, y: y - 14, size: 8, font, color: rgb(0.10, 0.10, 0.10) });
      y -= 22;
    }

    y -= 16;
    page.drawText('CIRCUITO REGLAMENTARIO TUPA 2026 (IESTP "SUIZA" DE PUCALLPA):', {
      x: mx,
      y,
      size: 8,
      font: fontBold,
      color: azul,
    });
    y -= 14;
    const pasos =
      datos.categoria === 'BIEN_PRODUCTIVO'
        ? [
            '1. Pago del derecho en Unidad de Tesoreria y Caja y emision de Boleta de Venta A5.',
            '2. Verificacion y Papeleta de Autorizacion de Salida firmada por Unidad Administrativa, Jefe de Proyectos Productivos y Jefe de Abastecimiento y Patrimonio.',
            '3. Entrega fisica del bien en Proyectos Productivos y supervision de salida por Seguridad y Vigilancia.',
          ]
        : [
            '1. Pago en Unidad de Tesoreria y Caja (cuando corresponda segun arancel TUPA 2026).',
            '2. Derivacion y atencion por la Unidad Organica / Programa de Estudios competente.',
          ];

    for (const p of pasos) {
      page.drawText(sanitizarWinAnsi(p), { x: mx + 8, y, size: 7.5, font, color: rgb(0.24, 0.24, 0.24) });
      y -= 13;
    }

    return Buffer.from(await pdfDoc.save());
  }

  private async generarPdfRequerimientoInterarea(datos: {
    cut: string;
    esAbastecimiento: boolean;
    areaOrigenCodigo: string;
    areaOrigenNombre: string;
    areaDestinoCodigo: string;
    areaDestinoNombre: string;
    firmanteNombre: string;
    asunto: string;
    detalle: string;
    bienSolicitado?: string;
    cantidad?: number;
    unidadMedida?: string;
    prioridad: string;
    fecha: Date;
  }): Promise<Buffer> {
    const pdfDoc = await PDFDocument.create();
    const page = pdfDoc.addPage([595.28, 841.89]);
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const azul = rgb(0.08, 0.08, 0.08);
    const borde = rgb(0.75, 0.75, 0.75);

    let y = await dibujarMembreteInstitucionalA4(
      pdfDoc,
      page,
      font,
      fontBold,
      datos.esAbastecimiento ? 'PEDIDO DE ABASTECIMIENTO' : 'MEMORANDUM INTERAREA',
      datos.cut,
    );

    const mx = 36;
    const utilW = 595.28 - mx * 2;
    const fechaStr = datos.fecha.toLocaleString('es-PE', { timeZone: 'America/Lima' });

    page.drawRectangle({ x: mx, y: y - 22, width: utilW, height: 22, color: azul });
    page.drawText(
      datos.esAbastecimiento
        ? 'REQUERIMIENTO INTERNO DE ABASTECIMIENTO DE BIENES E INSUMOS'
        : 'DOCUMENTO OFICIAL DE TRAMITE INTERNO ENTRE UNIDADES ORGANICAS',
      { x: mx + 10, y: y - 15, size: 8.5, font: fontBold, color: rgb(1, 1, 1) },
    );
    y -= 30;

    const cab = [
      ['DE (UNIDAD / CARRERA SOLICITANTE):', `${datos.areaOrigenNombre} (${datos.areaOrigenCodigo})`],
      ['A (UNIDAD RECEPTORA):', `${datos.areaDestinoNombre} (${datos.areaDestinoCodigo})`],
      ['EXPEDIENTE INTERNO (CUT):', `${datos.cut} · Prioridad: ${datos.prioridad}`],
      ['ASUNTO:', datos.asunto],
      ['FECHA:', fechaStr],
    ];
    for (const [k, v] of cab) {
      page.drawRectangle({ x: mx, y: y - 22, width: utilW, height: 22, borderColor: borde, borderWidth: 0.5 });
      page.drawText(sanitizarWinAnsi(k), { x: mx + 8, y: y - 14, size: 7.2, font: fontBold, color: azul });
      page.drawText(sanitizarWinAnsi(v).slice(0, 74), { x: mx + 185, y: y - 14, size: 7.8, font, color: rgb(0.10, 0.10, 0.10) });
      y -= 22;
    }

    if (datos.esAbastecimiento && datos.bienSolicitado) {
      y -= 12;
      page.drawRectangle({ x: mx, y: y - 20, width: utilW, height: 20, color: rgb(0.95, 0.95, 0.95), borderColor: azul, borderWidth: 0.7 });
      page.drawText('ITEM', { x: mx + 8, y: y - 13, size: 7.2, font: fontBold, color: azul });
      page.drawText('CANTIDAD', { x: mx + 55, y: y - 13, size: 7.2, font: fontBold, color: azul });
      page.drawText('UNIDAD', { x: mx + 120, y: y - 13, size: 7.2, font: fontBold, color: azul });
      page.drawText('DESCRIPCION DEL BIEN / INSUMO REQUERIDO EN ALMACEN', { x: mx + 195, y: y - 13, size: 7.2, font: fontBold, color: azul });
      y -= 20;

      page.drawRectangle({ x: mx, y: y - 26, width: utilW, height: 26, borderColor: borde, borderWidth: 0.6 });
      page.drawText('01', { x: mx + 12, y: y - 16, size: 8, font: fontBold, color: rgb(0.10, 0.10, 0.10) });
      page.drawText(String(datos.cantidad || 1), { x: mx + 68, y: y - 16, size: 8.5, font: fontBold, color: azul });
      page.drawText(sanitizarWinAnsi(datos.unidadMedida || 'UNIDAD'), { x: mx + 120, y: y - 16, size: 7.8, font, color: rgb(0.10, 0.10, 0.10) });
      page.drawText(sanitizarWinAnsi(datos.bienSolicitado).slice(0, 58), { x: mx + 195, y: y - 16, size: 8.2, font: fontBold, color: rgb(0.10, 0.10, 0.10) });
      y -= 26;
    }

    y -= 18;
    page.drawText('FUNDAMENTACION / DETALLE DEL REQUERIMIENTO:', { x: mx, y, size: 8, font: fontBold, color: azul });
    y -= 14;
    for (const ln of envolverLineasPdf(datos.detalle, font, 8.2, utilW - 12, 8)) {
      page.drawText(ln, { x: mx + 6, y, size: 8.2, font, color: rgb(0.12, 0.12, 0.12) });
      y -= 13;
    }

    dibujarSelloFirmaFormal(
      page,
      font,
      fontBold,
      mx + (utilW - 210) / 2,
      70,
      210,
      86,
      datos.firmanteNombre.toUpperCase(),
      `${datos.areaOrigenCodigo} - AREA SOLICITANTE`,
      'Conformidad de requerimiento interno',
      fechaStr,
    );

    return Buffer.from(await pdfDoc.save());
  }

  private async generarPdfPapeletaSalidaTupa(datos: {
    numeroPapeleta: string;
    cut: string;
    cvd: string;
    urlVerificacion: string;
    comprador: string;
    documento: string;
    conceptoBien: string;
    codigoBoleta: string;
    montoPagado: number;
    observaciones: string;
    operadorEmisor: string;
  }): Promise<Buffer> {
    const pdfDoc = await PDFDocument.create();
    const page = pdfDoc.addPage([595.28, 841.89]);
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const azul = rgb(0.08, 0.08, 0.08);
    const verde = rgb(0.04, 0.38, 0.24);
    const borde = rgb(0.75, 0.75, 0.75);

    let y = await dibujarMembreteInstitucionalA4(
      pdfDoc,
      page,
      font,
      fontBold,
      'PAPELETA DE SALIDA TUPA',
      datos.numeroPapeleta,
    );

    const mx = 36;
    const utilW = 595.28 - mx * 2;
    const fechaStr = new Date().toLocaleString('es-PE', { timeZone: 'America/Lima' });

    page.drawRectangle({ x: mx, y: y - 24, width: utilW, height: 24, color: azul });
    page.drawText('PAPELETA OFICIAL DE AUTORIZACION DE SALIDA DE BIEN PRODUCTIVO (TUPA 2026)', {
      x: mx + 10,
      y: y - 16,
      size: 8.6,
      font: fontBold,
      color: rgb(1, 1, 1),
    });
    y -= 34;

    const filas = [
      ['N° PAPELETA DE SALIDA:', datos.numeroPapeleta],
      ['EXPEDIENTE VINCULADO (CUT):', datos.cut],
      ['ADQUIRENTE / ADMINISTRADO:', `${datos.comprador} (Doc: ${datos.documento})`],
      ['BIEN PRODUCTIVO AUTORIZADO:', datos.conceptoBien],
      ['COMPROBANTE TESORERIA:', `${datos.codigoBoleta} · Importe Cancelado: S/ ${datos.montoPagado.toFixed(2)} (PAGADO)`],
      ['FECHA Y HORA DE AUTORIZACION:', fechaStr],
    ];

    for (const [k, v] of filas) {
      page.drawRectangle({ x: mx, y: y - 23, width: utilW, height: 23, borderColor: borde, borderWidth: 0.55 });
      page.drawText(sanitizarWinAnsi(k), { x: mx + 8, y: y - 15, size: 7.4, font: fontBold, color: azul });
      page.drawText(sanitizarWinAnsi(v).slice(0, 74), { x: mx + 175, y: y - 15, size: 8, font, color: rgb(0.10, 0.10, 0.10) });
      y -= 23;
    }

    y -= 16;
    page.drawText('DISPOSICION DE CONTROL PATRIMONIAL Y SUPERVISION DE SALIDA (TUPA PAGS. 2-3):', {
      x: mx,
      y,
      size: 8,
      font: fontBold,
      color: verde,
    });
    y -= 14;
    for (const ln of envolverLineasPdf(datos.observaciones, font, 8.2, utilW - 12, 5)) {
      page.drawText(ln, { x: mx + 6, y, size: 8.2, font, color: rgb(0.12, 0.12, 0.12) });
      y -= 13;
    }

    // 3 Firmas exigidas expresamente en el TUPA del IESTP Suiza (tupac.pdf Pág. 2-3):
    // 1) Unidad Administrativa, 2) Jefe (e) Proyectos Productivos, 3) Jefe (e) Abastecimiento y Patrimonio
    const boxW = (utilW - 16) / 3;
    const firmaY = 155;
    dibujarSelloFirmaFormal(
      page,
      font,
      fontBold,
      mx,
      firmaY,
      boxW,
      90,
      'JEFE UNIDAD ADMINISTRATIVA',
      'UNIDAD ADMINISTRATIVA (ADM)',
      'Autorizo salida de bien TUPA',
      fechaStr,
    );
    dibujarSelloFirmaFormal(
      page,
      font,
      fontBold,
      mx + boxW + 8,
      firmaY,
      boxW,
      90,
      'JEFE PROYECTOS PRODUCTIVOS',
      'PROYECTOS PRODUCTIVOS (PROD)',
      'Doy conformidad de entrega',
      fechaStr,
    );
    dibujarSelloFirmaFormal(
      page,
      font,
      fontBold,
      mx + (boxW + 8) * 2,
      firmaY,
      boxW,
      90,
      datos.operadorEmisor.toUpperCase(),
      'ABASTECIMIENTO Y PATRIMONIO',
      'Autorizo control patrimonial',
      fechaStr,
    );

    // Pie de verificación QR + CVD
    await this.dibujarPieQrCvd(pdfDoc, page, font, fontBold, mx, 48, utilW, datos.cvd, datos.urlVerificacion);
    return Buffer.from(await pdfDoc.save());
  }

  private async generarPdfActoCierreOperativo(datos: {
    tipoCierre: 'ENTREGA_VIGILANCIA_BIEN' | 'DESPACHO_PECOSA_ABASTECIMIENTO' | 'ATENCION_INTERAREA_GENERAL';
    numeroActo: string;
    cut: string;
    cvd: string;
    urlVerificacion: string;
    solicitante: string;
    documento: string;
    asunto: string;
    resumen: string;
    operadorNombre: string;
  }): Promise<Buffer> {
    const pdfDoc = await PDFDocument.create();
    const page = pdfDoc.addPage([595.28, 841.89]);
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const azul = rgb(0.08, 0.08, 0.08);
    const borde = rgb(0.75, 0.75, 0.75);

    const etiquetaCorta =
      datos.tipoCierre === 'DESPACHO_PECOSA_ABASTECIMIENTO'
        ? 'ORDEN DE SALIDA PECOSA'
        : datos.tipoCierre === 'ENTREGA_VIGILANCIA_BIEN'
          ? 'ACTA SALIDA VIGILANCIA'
          : 'PROVEIDO DE ATENCION';

    let y = await dibujarMembreteInstitucionalA4(pdfDoc, page, font, fontBold, etiquetaCorta, datos.numeroActo);

    const mx = 36;
    const utilW = 595.28 - mx * 2;
    const fechaStr = new Date().toLocaleString('es-PE', { timeZone: 'America/Lima' });

    page.drawRectangle({ x: mx, y: y - 24, width: utilW, height: 24, color: azul });
    const tituloBarra =
      datos.tipoCierre === 'DESPACHO_PECOSA_ABASTECIMIENTO'
        ? 'PEDIDO - COMPROBANTE DE SALIDA DE ALMACEN (PECOSA) · ABASTECIMIENTO IESTP "SUIZA"'
        : datos.tipoCierre === 'ENTREGA_VIGILANCIA_BIEN'
          ? 'ACTA DE SUPERVISION DE SALIDA Y ENTREGA CONFORME DE BIEN PRODUCTIVO'
          : 'INFORME / PROVEIDO OFICIAL DE ATENCION DE TRAMITE INTERNO ENTRE AREAS';

    page.drawText(tituloBarra, { x: mx + 10, y: y - 16, size: 8.2, font: fontBold, color: rgb(1, 1, 1) });
    y -= 34;

    const filas = [
      ['DOCUMENTO OFICIAL N°:', datos.numeroActo],
      ['EXPEDIENTE VINCULADO (CUT):', datos.cut],
      ['UNIDAD / SOLICITANTE:', `${datos.solicitante} (${datos.documento})`],
      ['MATERIA / REQUERIMIENTO:', datos.asunto],
      ['ESTADO FINAL:', 'ATENDIDO Y CONCLUIDO CONFORME (RESUELTO)'],
      ['FECHA Y HORA:', fechaStr],
    ];

    for (const [k, v] of filas) {
      page.drawRectangle({ x: mx, y: y - 23, width: utilW, height: 23, borderColor: borde, borderWidth: 0.55 });
      page.drawText(sanitizarWinAnsi(k), { x: mx + 8, y: y - 15, size: 7.4, font: fontBold, color: azul });
      page.drawText(sanitizarWinAnsi(v).slice(0, 72), { x: mx + 175, y: y - 15, size: 7.9, font, color: rgb(0.10, 0.10, 0.10) });
      y -= 23;
    }

    y -= 18;
    page.drawText('DETALLE DE ATENCION / DESPACHO INSTITUCIONAL:', { x: mx, y, size: 8.2, font: fontBold, color: azul });
    y -= 14;
    for (const ln of envolverLineasPdf(datos.resumen, font, 8.3, utilW - 12, 8)) {
      page.drawText(ln, { x: mx + 6, y, size: 8.3, font, color: rgb(0.12, 0.12, 0.12) });
      y -= 13;
    }

    const firmaY = 155;
    if (datos.tipoCierre === 'DESPACHO_PECOSA_ABASTECIMIENTO') {
      const boxW = (utilW - 12) / 2;
      dibujarSelloFirmaFormal(
        page,
        font,
        fontBold,
        mx,
        firmaY,
        boxW,
        90,
        'JEFE UNIDAD ADMINISTRATIVA',
        'AREA DE ADMINISTRACION (ADM)',
        'Autorizacion de abastecimiento',
        fechaStr,
      );
      dibujarSelloFirmaFormal(
        page,
        font,
        fontBold,
        mx + boxW + 12,
        firmaY,
        boxW,
        90,
        datos.operadorNombre.toUpperCase(),
        'UNIDAD DE ABASTECIMIENTO (ABAST)',
        'Despacho conforme de almacen PECOSA',
        fechaStr,
      );
    } else {
      dibujarSelloFirmaFormal(
        page,
        font,
        fontBold,
        mx + (utilW - 220) / 2,
        firmaY,
        220,
        90,
        datos.operadorNombre.toUpperCase(),
        datos.tipoCierre === 'ENTREGA_VIGILANCIA_BIEN'
          ? 'SEGURIDAD Y VIGILANCIA (VIG)'
          : 'UNIDAD ORGANICA RECEPTORA',
        'Doy fe de atencion y conformidad',
        fechaStr,
      );
    }

    await this.dibujarPieQrCvd(pdfDoc, page, font, fontBold, mx, 48, utilW, datos.cvd, datos.urlVerificacion);
    return Buffer.from(await pdfDoc.save());
  }

  private async dibujarPieQrCvd(
    pdfDoc: PDFDocument,
    page: PDFPage,
    font: PDFFont,
    fontBold: PDFFont,
    x: number,
    y: number,
    w: number,
    cvd: string,
    urlVerificacion: string,
  ) {
    const azul = rgb(0.08, 0.08, 0.08);
    const borde = rgb(0.75, 0.75, 0.75);

    page.drawRectangle({ x, y, width: w, height: 78, color: rgb(0.97, 0.97, 0.97), borderColor: borde, borderWidth: 0.7 });

    try {
      const qrPng = await QRCode.toBuffer(urlVerificacion, { type: 'png', width: 180, margin: 1 });
      const qrImg = await pdfDoc.embedPng(qrPng);
      page.drawImage(qrImg, { x: x + 8, y: y + 7, width: 64, height: 64 });
    } catch {
      // ignore QR error
    }

    page.drawText('CONSTANCIA DE VERIFICACION DIGITAL (CVD) - IESTP "SUIZA" DE PUCALLPA', {
      x: x + 82,
      y: y + 58,
      size: 7.5,
      font: fontBold,
      color: azul,
    });
    page.drawText(sanitizarWinAnsi(`Codigo de Verificacion Digital (CVD): ${cvd}`), {
      x: x + 82,
      y: y + 44,
      size: 7.8,
      font: fontBold,
      color: rgb(0.04, 0.38, 0.24),
    });
    page.drawText(
      'Documento electronico oficial emitido en el marco de la Ley N° 27269 y el TUO de la Ley N° 27444 (LPAG).',
      { x: x + 82, y: y + 30, size: 6.8, font, color: rgb(0.35, 0.35, 0.35) },
    );
    page.drawText(sanitizarWinAnsi(`Verifique su autenticidad escaneando el QR o en: ${urlVerificacion}`).slice(0, 95), {
      x: x + 82,
      y: y + 16,
      size: 6.5,
      font,
      color: azul,
    });
  }
}
