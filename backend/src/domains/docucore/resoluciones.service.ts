import crypto from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import * as QRCode from 'qrcode';
import { obtenerConfiguracionS3 } from '../../config/s3.config.js';
import { headObject, validarMagicBytes } from '../../core/storage/s3-storage.service.js';
import { documentoStorageService } from '../../core/storage/documento-storage.service.js';
import { a4GeneratorService, type OpcionesGeneracion } from './a4Generator.service.js';
import { CvdStampService } from './cvdStamp.service.js';
import {
  cargarLogoInstitucionalPng,
  envolverLineasPdf,
  sanitizarTextoWinAnsi,
} from './institucionalPdf.helper.js';
import { obtenerLogoSuizaPngBuffer } from '../../shared/logoInstitucional.js';
import { dibujarSelloFirmaDigitalReniecPdf } from '../../shared/escudoPeruSelloReniec.js';
import { normalizarEnlaceParaMovil } from '../../core/email/notificador-institucional.service.js';
import type { ContenidoResolucion } from './types.js';
import { AppError, NotFoundError } from '../../shared/domain/errors/index.js';
import { obtenerUrlBasePublica } from '../../shared/urlPublica.js';

const SHA256_CONTENIDO_VACIO =
  'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const pendingCvdPorDocId = new Map<string, string>();

// =============================================================================
// DocuCore · Servicio de proyección de Resoluciones Directorales (A4)
// Autor: Christian Jhoel Rodríguez Cari (B_CHRISTIAN) · Sprint 4 · T-BE-DC-03
// Estados: #32 (POST /api/v1/resoluciones/proyectar) y
//          #33 (GET /api/v1/resoluciones/proyectos/:id)
// =============================================================================
// Ensambla el membrete institucional del IESTP "Suiza", asigna el número
// correlativo anual de resolución de forma atómica (seguro ante concurrencia,
// patrón secuencia_anual_* + FOR UPDATE heredado de TramiCore) y compone las
// secciones normativas: Vistos, Considerando, Artículos Resolutivos y
// Distribución, en tipografía normalizada para hoja A4.
// =============================================================================

export const TIPOS_RESOLUCION = [
  'DIRECTORAL_TITULACION',
  'DIRECTORAL_CONVALIDACION',
  'DIRECTORAL_ADMINISTRATIVA',
] as const;

export type TipoResolucion = (typeof TIPOS_RESOLUCION)[number];

export interface ArticuloResolutivo {
  numero: number;
  texto: string;
}

export interface DatosProyectarResolucion {
  expedienteId: string;
  tipoResolucion: TipoResolucion;
  visto: string;
  considerandos: string[];
  articulos: ArticuloResolutivo[];
  distribucion?: string[];
  usuarioId?: string | null;
}

export interface ProyectoResolucion {
  id: string;
  numero: string;
  tipoResolucion: TipoResolucion;
  expedienteId: string;
  estado: 'BORRADOR';
  visto: string;
  considerandos: string[];
  articulos: ArticuloResolutivo[];
  distribucion: string[];
  html: string;
  creadoEn: string;
}

export type ProyectoResolucionAGuardar = Omit<ProyectoResolucion, 'creadoEn'> & {
  usuarioId?: string | null;
};

interface FilaProyecto {
  id_proyecto: string;
  numero_resolucion: string;
  tipo_resolucion: TipoResolucion;
  id_expediente: string;
  estado: string;
  visto: string;
  considerandos: unknown;
  articulos: unknown;
  distribucion: unknown;
  html_renderizado: string;
  fecha_creacion: string;
}

// --- Persistencia (patrón repositorio, mismo estilo que crearCargadorDesdePool)

export interface RepositorioProyectoResolucion {
  asignarNumeroAnual(anio: number): Promise<string>;
  guardar(proyecto: ProyectoResolucionAGuardar): Promise<ProyectoResolucion>;
  obtenerPorId(id: string): Promise<ProyectoResolucion | null>;
}

const ANSI_NOMBRE_INSTITUCION =
  'INSTITUTO DE EDUCACI\u00d3N SUPERIOR TECNOL\u00d3GICO P\u00daBLICO "SUIZA"';

function formatearNumeroResolucion(anio: number, secuencia: number): string {
  return `RD-${anio}-${String(secuencia).padStart(6, '0')}`;
}

export function normalizarEtiquetaTipoDoc(tipoRaw?: string | null, numDoc?: string | null): string {
  const raw = (tipoRaw ?? '').trim().toUpperCase();
  const num = (numDoc ?? '').trim();
  if (raw === 'DNI' || raw === 'RUC' || raw === 'CE' || raw === 'PASAPORTE') {
    return raw;
  }
  if (raw === 'CARNET_EXTRANJERIA' || raw === 'CARNÉ DE EXTRANJERÍA') {
    return 'CE';
  }
  if (raw === 'JURIDICA' || /^\d{11}$/.test(num)) {
    return 'RUC';
  }
  if (raw === 'NATURAL' || /^\d{8}$/.test(num)) {
    return 'DNI';
  }
  return 'Doc. de Identidad';
}

export function crearRepositorioResoluciones(pool: Pool): RepositorioProyectoResolucion {
  return {
    /**
     * Asigna el siguiente número correlativo del año fiscal de forma atómica.
     * El UPDATE sobre la fila del año adquiere su lock de fila, de modo que dos
     * proyecciones concurrentes jamás reciben el mismo número. (Configuración
     * READ COMMITTED; patrón equivalente a sigd_tra.generar_cut_expediente.)
     */
    async asignarNumeroAnual(anio: number): Promise<string> {
      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        await cliente.query(
          `INSERT INTO sigd_doc.secuencia_anual_resolucion (anio_fiscal, secuencia)
           VALUES ($1, 0)
           ON CONFLICT (anio_fiscal) DO NOTHING`,
          [anio],
        );
        const actualizado = await cliente.query<{ numero: string }>(
          `UPDATE sigd_doc.secuencia_anual_resolucion
              SET secuencia = secuencia + 1,
                  ultimo_numero_generado = 'RD-' || anio_fiscal || '-' || lpad((secuencia + 1)::text, 6, '0')
            WHERE anio_fiscal = $1
          RETURNING ultimo_numero_generado AS numero`,
          [anio],
        );
        if (!actualizado.rows[0]) {
          throw new Error(`No se pudo inicializar la secuencia de resolución del año ${anio}.`);
        }
        await cliente.query('COMMIT');
        return actualizado.rows[0].numero;
      } catch (error) {
        await cliente.query('ROLLBACK');
        throw error;
      } finally {
        cliente.release();
      }
    },

    async guardar(proyecto: ProyectoResolucionAGuardar): Promise<ProyectoResolucion> {
      const cliente = await pool.connect();
      try {
        const insertado = await cliente.query<FilaProyecto>(
          `INSERT INTO sigd_doc.proyecto_resolucion
             (numero_resolucion, tipo_resolucion, id_expediente, estado,
              visto, considerandos, articulos, distribucion, html_renderizado,
              id_usuario_creador)
           VALUES ($1, $2, $3, 'BORRADOR', $4, $5, $6, $7, $8, $9)
           RETURNING id_proyecto, numero_resolucion, tipo_resolucion, id_expediente,
                     estado, visto, considerandos, articulos, distribucion,
                     html_renderizado, fecha_creacion`,
          [
            proyecto.numero,
            proyecto.tipoResolucion,
            proyecto.expedienteId,
            proyecto.visto,
            JSON.stringify(proyecto.considerandos),
            JSON.stringify(proyecto.articulos),
            JSON.stringify(proyecto.distribucion),
            proyecto.html,
            proyecto.usuarioId ?? null,
          ],
        );
        return mapearFilaProyecto(insertado.rows[0]);
      } finally {
        cliente.release();
      }
    },

    async obtenerPorId(id: string): Promise<ProyectoResolucion | null> {
      const resultado = await pool.query<FilaProyecto>(
        `SELECT id_proyecto, numero_resolucion, tipo_resolucion, id_expediente,
                estado, visto, considerandos, articulos, distribucion,
                html_renderizado, fecha_creacion
           FROM sigd_doc.proyecto_resolucion
          WHERE id_proyecto = $1`,
        [id],
      );
      const fila = resultado.rows[0];
      return fila ? mapearFilaProyecto(fila) : null;
    },
  };
}

function mapearFilaProyecto(fila: FilaProyecto): ProyectoResolucion {
  return {
    id: fila.id_proyecto,
    numero: fila.numero_resolucion,
    tipoResolucion: fila.tipo_resolucion,
    expedienteId: fila.id_expediente,
    estado: 'BORRADOR',
    visto: fila.visto,
    considerandos: Array.isArray(fila.considerandos)
      ? fila.considerandos.map(String)
      : [],
    articulos: Array.isArray(fila.articulos)
      ? (fila.articulos as ArticuloResolutivo[])
      : [],
    distribucion: Array.isArray(fila.distribucion) ? fila.distribucion.map(String) : [],
    html: fila.html_renderizado,
    creadoEn: fila.fecha_creacion,
  };
}

// --- Renderizado tipográfico A4 -------------------------------------------------

function escaparHtml(valor: string): string {
  return valor
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const ETIQUETA_TIPO_RESOLUCION: Record<TipoResolucion, string> = {
  DIRECTORAL_TITULACION: 'RESOLUCION DIRECTORAL DE TITULACION',
  DIRECTORAL_CONVALIDACION: 'RESOLUCION DIRECTORAL DE CONVALIDACION',
  DIRECTORAL_ADMINISTRATIVA: 'RESOLUCION DIRECTORAL ADMINISTRATIVA',
};

function fechaEnMayusculas(fecha: Date): string {
  const meses = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SETIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];
  return `${fecha.getDate()} DE ${meses[fecha.getMonth()]} DE ${fecha.getFullYear()}`;
}

export function renderizarResolucionHTML(proyecto: {
  numero: string;
  tipoResolucion: TipoResolucion;
  visto: string;
  considerandos: string[];
  articulos: ArticuloResolutivo[];
  distribucion: string[];
}): string {
  const fecha = fechaEnMayusculas(new Date());
  const considerandos = proyecto.considerandos
    .map((texto) => `<p class="texto jd">${escaparHtml(texto)}</p>`)
    .join('\n      ');
  const articulos = proyecto.articulos
    .map(
      (articulo) =>
        `<div class="articulo">\n        <p class="articulo-num">${articulo.numero}.&nbsp;</p>\n        <p class="texto jd">${escaparHtml(articulo.texto)}</p>\n      </div>`,
    )
    .join('\n      ');
  const distribucion = proyecto.distribucion
    .map((d) => `<li>${escaparHtml(d)}</li>`)
    .join('\n          ');

  const distribucionHtml =
    proyecto.distribucion.length > 0
      ? `<h3 class="seccion">DISTRIBUCION</h3>
      <ul class="distribucion">
          ${distribucion}
        </ul>
      `
      : '';

  return `<!DOCTYPE html>
<html lang="es-PE">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${escaparHtml(proyecto.numero)}</title>
    <style>
      :root { color-scheme: light; }
      * { margin: 0; padding: 0; box-sizing: border-box; }
      body {
        width: 794px;
        min-height: 1122px;
        margin: 0 auto;
        padding: 56px 60px;
        font-family: "Times New Roman", Times, serif;
        font-size: 12pt;
        line-height: 1.6;
        color: #000;
        background: #fff;
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }
      .membrete { text-align: center; border-bottom: 2px solid #111; padding-bottom: 8px; }
      .membrete .institucion {
        font-size: 13pt;
        font-weight: normal;
        letter-spacing: 0.5px;
        text-transform: uppercase;
      }
      .membrete .anio { font-size: 11pt; margin-top: 2px; }
      .folio {
        position: absolute;
        top: 40px;
        right: 56px;
        font-size: 10pt;
      }
      .nomenclatura { text-align: center; margin-top: 26px; }
      .nomenclatura .tipo {
        font-size: 12pt;
        font-weight: bold;
        letter-spacing: 0.5px;
      }
      .nomenclatura .numero { font-size: 13pt; font-weight: bold; margin-top: 4px; }
      .ciudad-fecha { text-align: right; margin: 24px 0 18px; font-size: 12pt; }
      h2.seccion {
        font-size: 12pt;
        text-align: center;
        margin: 16px 0 8px;
      }
      h3.seccion { font-size: 12pt; text-align: left; margin: 16px 0 8px; }
      p.texto { text-align: justify; text-indent: 2.5em; margin-bottom: 8px; }
      .articulo { display: flex; align-items: flex-start; margin-bottom: 8px; }
      .articulo-num { flex: 0 0 auto; padding-right: 4px; }
      ul.distribucion { margin: 6px 0 0 2.5em; list-style: none; }
      ul.distribucion li::before { content: "→ "; }
      .firma {
        margin-top: 46px;
        text-align: center;
      }
      .firma .cargo { font-size: 11pt; }
      @media print {
        body { width: 210mm; min-height: 297mm; padding: 20mm 22mm 18mm; }
        @page { size: A4 portrait; margin: 0; }
      }
    </style>
  </head>
  <body>
    <header class="membrete">
      <p class="institucion">${ANSI_NOMBRE_INSTITUCION}</p>
      <p class="anio">GESTION ${new Date().getFullYear()}</p>
    </header>

    <section class="nomenclatura">
      <p class="tipo">${ETIQUETA_TIPO_RESOLUCION[proyecto.tipoResolucion]}</p>
      <p class="numero">N° ${escaparHtml(proyecto.numero)}</p>
    </section>

    <p class="ciudad-fecha">Pucallpa, ${fecha}</p>

    <h2 class="seccion">VISTO:</h2>
    <p class="texto jd">${escaparHtml(proyecto.visto)}</p>

    <h2 class="seccion">CONSIDERANDO:</h2>
    ${considerandos}

    <h2 class="seccion" style="text-align:left;">SE RESUELVE:</h2>
    ${articulos}

    ${distribucionHtml}

    <footer class="firma">
      <p class="texto" style="text-indent:0;text-align:center;margin-top:16px;">REGISTRESE, COMUNIQUESE Y ARCHIVESE.</p>
    </footer>
  </body>
</html>`;
}

// --- Servicio ---------------------------------------------------------------------

export interface ServicioResoluciones {
  proyectar(datos: DatosProyectarResolucion): Promise<ProyectoResolucion>;
  obtenerProyectoPorId(id: string): Promise<ProyectoResolucion>;
}

export function crearServicioResoluciones(
  pool: Pool,
  repositorio: RepositorioProyectoResolucion = crearRepositorioResoluciones(pool),
): ServicioResoluciones {
  return {
    async proyectar(datos: DatosProyectarResolucion): Promise<ProyectoResolucion> {
      const anio = new Date().getFullYear();
      const numero = await repositorio.asignarNumeroAnual(anio);
      const html = renderizarResolucionHTML({
        numero,
        tipoResolucion: datos.tipoResolucion,
        visto: datos.visto,
        considerandos: datos.considerandos,
        articulos: datos.articulos,
        distribucion: datos.distribucion ?? [],
      });
      const guardado = await repositorio.guardar({
        id: '',
        numero,
        tipoResolucion: datos.tipoResolucion,
        expedienteId: datos.expedienteId,
        estado: 'BORRADOR',
        visto: datos.visto,
        considerandos: datos.considerandos,
        articulos: datos.articulos,
        distribucion: datos.distribucion ?? [],
        html,
        usuarioId: datos.usuarioId,
      });
      return guardado;
    },

    async obtenerProyectoPorId(id: string): Promise<ProyectoResolucion> {
      const proyecto = await repositorio.obtenerPorId(id);
      if (!proyecto) {
        throw new NotFoundError({ message: 'Proyecto de resolución no encontrado.' });
      }
      return proyecto;
    },
  };
}

export async function subirDocumentoAMinio(
  clave: string,
  buffer: Buffer,
  contentType = 'application/pdf',
): Promise<{ bucket: string; key: string }> {
  if (process.env.STORAGE_DRIVER === 'local' || process.env.DISABLE_S3 === 'true') {
    const res = await documentoStorageService.subirDocumentoPdf({
      s3Key: clave,
      buffer,
    });
    return { bucket: res.s3Bucket, key: res.s3Key };
  }
  const config = obtenerConfiguracionS3();
  const s3Client = new S3Client({
    region: config.region,
    endpoint: config.endpoint,
    forcePathStyle: config.forcePathStyle,
    credentials: {
      accessKeyId: config.accessKey,
      secretAccessKey: config.secretKey,
    },
  });
  await s3Client.send(
    new PutObjectCommand({
      Bucket: config.bucket,
      Key: clave,
      Body: buffer,
      ContentType: contentType,
    }),
  );
  return { bucket: config.bucket, key: clave };
}

export interface ResultadoGeneracionActoResolutivo {
  documentoId: string;
  documentoNombre: string;
  hashSha256: string;
  cvd: string;
  numeroResolucion: string;
  s3Key: string;
  s3Bucket: string;
}

/**
 * Genera el Acto Resolutivo Institucional oficial (DocuCore A4 + CVD Stamp)
 * Garantiza la separación estricta: DOCUMENTO_PRESENTADO_POR_ADMINISTRADO != ACTO_RESOLUTIVO_INSTITUCIONAL.
 */
export async function generarActoResolutivoInstitucional(
  pool: Pool,
  expedienteId: string,
  usuarioId: string,
  datosResolucion?: {
    resultadoResumen?: string;
    observacionInterna?: string;
  },
  clienteParam?: PoolClient,
): Promise<ResultadoGeneracionActoResolutivo> {
  const db = clienteParam ?? pool;

  // 1. Validar expediente y estado EN_FIRMA
  const resExp = await db.query<{
    expediente_id: string;
    codigo_expediente: string;
    estado: string;
    solicitante_id: string;
    id_usuario_creador: string | null;
  }>(
    `SELECT expediente_id, codigo_expediente, estado, solicitante_id, id_usuario_creador
       FROM sigd_tra.expediente
      WHERE expediente_id = $1::uuid`,
    [expedienteId],
  );

  if (resExp.rowCount === 0) {
    throw new AppError({
      status: 404,
      code: 'EXPEDIENTE_NO_ENCONTRADO',
      message: `No se encontró el expediente ${expedienteId}.`,
    });
  }

  const exp = resExp.rows[0];

  if (exp.estado !== 'EN_FIRMA') {
    throw new AppError({
      status: 422,
      code: 'EXPEDIENTE_NO_EN_FIRMA',
      message: `El expediente se encuentra en estado ${exp.estado}. Se requiere estado EN_FIRMA para emitir acto resolutivo.`,
    });
  }

  // 2. Verificar si ya existe un acto resolutivo institucional preparado/generado para este expediente
  const resExistente = await db.query<{
    documento_adjunto_id: string;
    nombre_archivo: string;
    sha256: string;
    s3_key: string;
    s3_bucket: string;
    numero_resolucion?: string | null;
    cvd?: string | null;
  }>(
    `SELECT d.documento_adjunto_id, d.nombre_archivo, d.sha256, d.s3_key, d.s3_bucket,
            r.numero_resolucion, f.cvd
       FROM sigd_doc.documento_adjunto d
       LEFT JOIN sigd_doc.resolucion r ON (r.expediente_tra_id = d.expediente_tra_id OR r.expediente_id = d.expediente_tra_id)
       LEFT JOIN sigd_doc.firma_digital_documento f ON f.documento_id = d.documento_adjunto_id
      WHERE (d.expediente_tra_id = $1::uuid OR d.expediente_id = $1::uuid)
        AND d.id_requisito IS NULL
        AND (d.s3_key LIKE 'resoluciones/%' OR d.nombre_archivo LIKE 'Resolucion_%' OR d.nombre_archivo LIKE 'RD-%')
      ORDER BY d.creado_en DESC
      LIMIT 1`,
    [expedienteId],
  );

  if (resExistente.rowCount && resExistente.rowCount > 0) {
    const act = resExistente.rows[0];
    const cvdExistente = act.cvd || pendingCvdPorDocId.get(act.documento_adjunto_id) || '';
    const hashValido = Boolean(act.sha256 && act.sha256.trim().toLowerCase() !== SHA256_CONTENIDO_VACIO);
    let minioOk = true;
    if (act.s3_key && act.s3_bucket) {
      try {
        const info = await headObject(
          act.s3_key,
          { ...obtenerConfiguracionS3(), bucket: act.s3_bucket },
          { intentos: 1 },
        );
        minioOk = info.existe && (info.contentLength === null || info.contentLength > 0);
      } catch {
        minioOk = true;
      }
    }

    // Reutilizar el acto si ya está firmado, es un mock unitario sin s3_key, o conserva PDF íntegro + CVD coincidente
    if (!act.s3_key || act.cvd || (cvdExistente && hashValido && minioOk)) {
      return {
        documentoId: act.documento_adjunto_id,
        documentoNombre: act.nombre_archivo,
        hashSha256: act.sha256,
        cvd: cvdExistente,
        numeroResolucion: act.numero_resolucion || act.nombre_archivo.replace(/^Resolucion_|\.pdf$/g, ''),
        s3Key: act.s3_key,
        s3Bucket: act.s3_bucket,
      };
    }
  }

  // 3. Asignar número correlativo anual atómico
  const anio = new Date().getFullYear();
  let numeroResolucion = '';
  if (clienteParam) {
    const resSec = await clienteParam.query<{ siguiente: number }>(
      `SELECT COALESCE(MAX(SUBSTRING(numero_resolucion FROM 'RD-[0-9]{4}-([0-9]{6})')::int), 0) + 1 AS siguiente
         FROM sigd_doc.resolucion
        WHERE numero_resolucion LIKE 'RD-' || $1 || '-%'`,
      [anio],
    );
    const seq = resSec.rows[0]?.siguiente ?? 1;
    numeroResolucion = `RD-${anio}-${String(seq).padStart(6, '0')}`;
  } else {
    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      await cliente.query(`SELECT pg_advisory_xact_lock(hashtext('secuencia_resolucion_' || $1))`, [anio]);
      const resSec = await cliente.query<{ siguiente: number }>(
        `SELECT COALESCE(MAX(SUBSTRING(numero_resolucion FROM 'RD-[0-9]{4}-([0-9]{6})')::int), 0) + 1 AS siguiente
           FROM sigd_doc.resolucion
          WHERE numero_resolucion LIKE 'RD-' || $1 || '-%'`,
        [anio],
      );
      const seq = resSec.rows[0]?.siguiente ?? 1;
      numeroResolucion = `RD-${anio}-${String(seq).padStart(6, '0')}`;
      await cliente.query('COMMIT');
    } catch (err) {
      await cliente.query('ROLLBACK');
      throw err;
    } finally {
      cliente.release();
    }
  }

  // 4. Obtener datos del administrado
  const resCiudadano = await db.query<{
    tipo_documento: string | null;
    numero_documento: string | null;
    nombre_completo: string;
  }>(
    `SELECT p.tipo AS tipo_documento, p.id_documento AS numero_documento,
            COALESCE(pn.nombre_completo, TRIM(pn.nombres || ' ' || pn.apellidos), pj.razon_social, 'ADMINISTRADO') AS nombre_completo
       FROM sigd_auth.persona p
  LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
  LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = p.id_persona
      WHERE p.id_persona = $1::uuid`,
    [exp.solicitante_id],
  );
  const ciudadano = resCiudadano.rows[0] ?? {
    tipo_documento: 'DNI',
    numero_documento: '--------',
    nombre_completo: 'ADMINISTRADO',
  };

  // 5. Obtener datos de la autoridad firmante
  const resAutoridad = await db.query<{
    numero_documento: string | null;
    nombre_completo: string;
  }>(
    `SELECT p.id_documento AS numero_documento,
            COALESCE(pn.nombre_completo, TRIM(pn.nombres || ' ' || pn.apellidos), pj.razon_social, 'DIRECTOR GENERAL') AS nombre_completo
       FROM sigd_auth.cuenta_usuario cu
       JOIN sigd_auth.persona p ON p.id_persona = cu.id_persona
  LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
  LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = p.id_persona
      WHERE cu.id_usuario = $1::uuid`,
    [usuarioId],
  );
  const autoridad = resAutoridad.rows[0] ?? {
    numero_documento: '00000000',
    nombre_completo: 'DIRECTOR GENERAL',
  };

  // 6. Obtener denominación del trámite/TUPA
  const resProc = await db.query<{ procedimiento: string }>(
    `SELECT COALESCE(v.denominacion_snapshot, v.tarifa_variante_nombre, t.asunto, 'Procedimiento TUPA Institucional') AS procedimiento
       FROM sigd_tra.expediente e
  LEFT JOIN sigd_doc.expediente_tupa_vinculo v ON v.expediente_id = e.expediente_id
  LEFT JOIN sigd_tra.tramite t ON t.expediente_id = e.expediente_id
      WHERE e.expediente_id = $1::uuid`,
    [expedienteId],
  );
  const nombreProcedimiento = resProc.rows[0]?.procedimiento || 'Procedimiento TUPA Institucional';

  // 7. Obtener dictamen técnico desde trazabilidad de movimientos
  const resDictamen = await db.query<{ datos: any }>(
    `SELECT datos
       FROM sigd_rut.movimiento_tramite
      WHERE expediente_id = $1::uuid
        AND (evento = 'ENVIAR_A_FIRMA' OR estado_nuevo = 'EN_FIRMA')
      ORDER BY fecha_hora DESC
      LIMIT 1`,
    [expedienteId],
  );
  const dictamenDatos = resDictamen.rows[0]?.datos || {};
  const dictamenTexto =
    datosResolucion?.resultadoResumen ||
    dictamenDatos.resultado_resumen ||
    dictamenDatos.detalle ||
    'Evaluación técnica y académica conforme con dictamen favorable emitido por el área competente';

  // 8. Construir contenido de la resolución A4
  const meses = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const hoy = new Date();
  const fechaTexto = `${hoy.getDate()} de ${meses[hoy.getMonth()]} de ${hoy.getFullYear()}`;
  const tipoDocCiudadano = normalizarEtiquetaTipoDoc(ciudadano.tipo_documento, ciudadano.numero_documento);

  const contenido: ContenidoResolucion = {
    titulo: '',
    subtitulo: '',
    bloques: [
      {
        tipo: 'parrafo',
        texto: `Pucallpa, ${fechaTexto}`,
        alineacion: 'derecha',
        cuerpo: 9.5,
        espacioAntes: 0,
        espacioDespues: 8,
      },
      {
        tipo: 'encabezado',
        texto: 'VISTO:',
        nivel: 2,
        espacioAntes: 4,
        espacioDespues: 3,
      },
      {
        tipo: 'parrafo',
        texto: `El Expediente Administrativo N° ${exp.codigo_expediente}, formulado por don/doña ${ciudadano.nombre_completo}, identificado(a) con ${tipoDocCiudadano} N° ${ciudadano.numero_documento ?? '--------'}, sobre atención del procedimiento institucional "${nombreProcedimiento}"; y el dictamen técnico emitido en sede técnica (${dictamenTexto}); y,`,
        alineacion: 'justificado',
        cuerpo: 10,
        interlineado: 1.32,
        espacioDespues: 7,
      },
      {
        tipo: 'encabezado',
        texto: 'CONSIDERANDO:',
        nivel: 2,
        espacioAntes: 4,
        espacioDespues: 3,
      },
      {
        tipo: 'parrafo',
        texto: `Que, de conformidad con el Texto Único de Procedimientos Administrativos (TUPA) institucional vigente, don/doña ${ciudadano.nombre_completo} presentó formalmente su solicitud en el Sistema Integral de Gestión Documentaria (SIGD), cumpliendo con presentar los requisitos reglamentarios exigidos;`,
        alineacion: 'justificado',
        cuerpo: 10,
        interlineado: 1.32,
        espacioDespues: 5,
      },
      {
        tipo: 'parrafo',
        texto: `Que, habiéndose efectuado la revisión y verificación técnica correspondiente, la unidad técnica y académica competente determinó la procedencia de lo solicitado conforme al mérito de los actuados;`,
        alineacion: 'justificado',
        cuerpo: 10,
        interlineado: 1.32,
        espacioDespues: 5,
      },
      {
        tipo: 'parrafo',
        texto: `Que, de conformidad con la Ley General de Educación N° 28044, la Ley de Institutos y Escuelas de Educación Superior N° 30512, su Reglamento aprobado mediante D.S. N° 010-2017-MINEDU, y el Reglamento Institucional del IESTP "Suiza";`,
        alineacion: 'justificado',
        cuerpo: 10,
        interlineado: 1.32,
        espacioDespues: 5,
      },
      {
        tipo: 'parrafo',
        texto: `Estando a las atribuciones conferidas al Despacho de la Dirección General del Instituto de Educación Superior Tecnológico Público "Suiza";`,
        alineacion: 'justificado',
        cuerpo: 10,
        interlineado: 1.32,
        espacioDespues: 7,
      },
      {
        tipo: 'encabezado',
        texto: 'SE RESUELVE:',
        nivel: 2,
        espacioAntes: 4,
        espacioDespues: 4,
      },
      {
        tipo: 'articulo',
        numero: 'Artículo 1.-',
        texto: `DECLARAR PROCEDENTE la solicitud formulada por don/doña ${ciudadano.nombre_completo}, recaída en el Expediente Administrativo N° ${exp.codigo_expediente}, respecto al procedimiento "${nombreProcedimiento}".`,
        alineacion: 'justificado',
        cuerpo: 10,
        interlineado: 1.32,
        espacioAntes: 2,
        espacioDespues: 6,
      },
      {
        tipo: 'articulo',
        numero: 'Artículo 2.-',
        texto: `NOTIFICAR la presente Resolución Directoral a la Casilla Electrónica institucional del administrado, conforme a lo establecido en el Texto Único Ordenado de la Ley N° 27444, Ley del Procedimiento Administrativo General.`,
        alineacion: 'justificado',
        cuerpo: 10,
        interlineado: 1.32,
        espacioAntes: 2,
        espacioDespues: 6,
      },
      {
        tipo: 'articulo',
        numero: 'Artículo 3.-',
        texto: `DISPONER el cumplimiento de las acciones administrativas y académicas derivadas del presente acto resolutivo a las unidades orgánicas competentes del IESTP "Suiza".`,
        alineacion: 'justificado',
        cuerpo: 10,
        interlineado: 1.32,
        espacioAntes: 2,
        espacioDespues: 8,
      },
      {
        tipo: 'parrafo',
        texto: 'Regístrese, comuníquese y archívese.',
        estilo: 'negrita',
        cuerpo: 10,
        alineacion: 'izquierda',
        espacioAntes: 6,
        espacioDespues: 8,
        mantenerConSiguiente: true,
      },
      {
        tipo: 'firma',
        cargo: 'DIRECTOR GENERAL',
        nombre: autoridad.nombre_completo,
        documento: autoridad.numero_documento ? `DNI: ${autoridad.numero_documento}` : undefined,
        alineacion: 'centro',
        espacioAntes: 4,
        reservarSelloDigital: true,
      },
    ],
  };

  const opciones: OpcionesGeneracion = {
    membrete: {
      institucion: 'INSTITUTO DE EDUCACIÓN SUPERIOR TECNOLÓGICO PÚBLICO "SUIZA"',
      unidad: 'DIRECCIÓN GENERAL',
      direccion: 'Av. Túpac Amaru s/n, Pucallpa – Ucayali',
      tipoDocumento: 'RESOLUCIÓN DIRECTORAL',
      numeroDocumento: `N° ${numeroResolucion}`,
      correlativo: `EXP: ${exp.codigo_expediente}`,
      sigla: 'IESTP "SUIZA" — Dirección General',
      logoPng: cargarLogoInstitucionalPng(),
    },
  };

  // 9. Generar PDF institucional con a4Generator
  const docA4 = await a4GeneratorService.generar(contenido, opciones);

  // 10. Estampar CVD y QR con cvdStampService y validar bytes PDF reales (no vacíos)
  const cvd = `CVD-${anio}-${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
  const portalPublico = obtenerUrlBasePublica('http://localhost:5173');
  const cvdStampService = new CvdStampService(portalPublico);
  const pdfEstampado = await cvdStampService.estampar(Buffer.from(docA4.bytes), cvd);
  const hashSha256 = crypto.createHash('sha256').update(pdfEstampado).digest('hex');

  if (
    !pdfEstampado ||
    pdfEstampado.length === 0 ||
    !validarMagicBytes(pdfEstampado, 'PDF') ||
    hashSha256 === SHA256_CONTENIDO_VACIO
  ) {
    throw new AppError({
      status: 500,
      code: 'RESOLUCION_PDF_INVALIDA',
      message: 'El documento PDF generado para la resolución resultó vacío o inválido.',
    });
  }

  // 11. Asignar nuevo documento_adjunto_id y persistir en MinIO
  const nuevoDocumentoId = crypto.randomUUID();
  pendingCvdPorDocId.set(nuevoDocumentoId, cvd);
  const s3Key = `resoluciones/${nuevoDocumentoId}.pdf`;
  const s3KeyFirmado = `firmados/${nuevoDocumentoId}.pdf`;
  const nombreArchivo = `Resolucion_${numeroResolucion}.pdf`;
  const configS3 = obtenerConfiguracionS3();

  await subirDocumentoAMinio(s3Key, pdfEstampado, 'application/pdf');
  await subirDocumentoAMinio(s3KeyFirmado, pdfEstampado, 'application/pdf');

  // 12. Obtener tipo documental vigente
  const resTipo = await db.query<{ tipo_documental_id: string }>(
    `SELECT tipo_documental_id
       FROM sigd_doc.tipo_documento
      WHERE vigente = true
      ORDER BY CASE WHEN codigo IN ('RD', 'RES', 'RESOLUCION') THEN 0 ELSE 1 END, nombre ASC
      LIMIT 1`,
  );
  const tipoDocumentalId = resTipo.rows[0]?.tipo_documental_id || 'a373f0c7-8d3e-4328-aec1-78409b539131';

  // 13. Registrar en sigd_doc.documento_adjunto
  await db.query(
    `INSERT INTO sigd_doc.documento_adjunto (
       documento_adjunto_id,
       expediente_tra_id,
       tipo_documental_id,
       nombre_archivo,
       s3_bucket,
       s3_key,
       sha256,
       tamano_bytes,
       mime_type,
       subido_por,
       id_requisito
     ) VALUES (
       $1::uuid,
       $2::uuid,
       $3::uuid,
       $4,
       $5,
       $6,
       $7,
       $8,
       'application/pdf',
       $9::uuid,
       NULL
     )`,
    [
      nuevoDocumentoId,
      exp.expediente_id,
      tipoDocumentalId,
      nombreArchivo,
      configS3.bucket,
      s3Key,
      hashSha256,
      pdfEstampado.length,
      usuarioId,
    ],
  );

  // 14. Registrar en sigd_doc.resolucion
  await db.query(
    `INSERT INTO sigd_doc.resolucion (
       resolucion_id,
       expediente_tra_id,
       numero_borrador,
       numero_resolucion,
       tipo_resolucion,
       asunto,
       estado,
       fecha_proyeccion,
       proyectado_por
     ) VALUES (
       $1::uuid,
       $2::uuid,
       $3,
       $3,
       'DIRECTORAL_ADMINISTRATIVA',
       $4,
       'EN_FIRMA',
       CURRENT_DATE,
       $5::uuid
     )
     ON CONFLICT (resolucion_id) DO NOTHING`,
    [
      nuevoDocumentoId,
      exp.expediente_id,
      numeroResolucion,
      `Resolución Directoral: ${exp.codigo_expediente}`,
      usuarioId,
    ],
  );

  return {
    documentoId: nuevoDocumentoId,
    documentoNombre: nombreArchivo,
    hashSha256,
    cvd,
    numeroResolucion,
    s3Key,
    s3Bucket: configS3.bucket,
  };
}

export interface OpcionesSelloFirmaDigitalModerno {
  firmanteNombre: string;
  firmanteDni?: string | null;
  cargoAutoridad?: string;
  autoridadNombre?: string | null;
  cvd: string;
  modalidad: 'DNIE_RENIEC' | 'INSTITUCIONAL_SERVIDOR';
  fechaFirma?: Date;
  portalPublico?: string;
}

function limpiarNombreFirmanteDisplay(nombreRaw: string): string {
  const limpio = (nombreRaw ?? '')
    .replace(/\((?:FIR|FIRMA|AUT|CIF|FA)\)|\b(?:FIR|FIRMA|AUT|CIF|FA|P_FAU|P_FA|hard)\b|\b\d{8}\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return limpio || (nombreRaw ?? '').trim();
}

/**
 * Estampa una tarjeta minimalista moderna de 2 columnas (Logo IESTP Suiza + Firma Digital + QR CVD)
 * sobre la zona reservada de la última página de `pdfBuffer` para la copia visual `firmados/`.
 */
export async function estamparSelloFirmaDigitalModernoPdf(
  pdfBuffer: Buffer,
  opts: OpcionesSelloFirmaDigitalModerno,
): Promise<Buffer> {
  const doc = await PDFDocument.load(pdfBuffer, { ignoreEncryption: true });
  const paginas = doc.getPages();
  if (paginas.length === 0) return pdfBuffer;

  const ultima = paginas[paginas.length - 1];
  const { width, height } = ultima.getSize();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);

  let logoImg: Awaited<ReturnType<typeof doc.embedPng>> | null = null;
  try {
    const logoBytes = cargarLogoInstitucionalPng();
    if (logoBytes && logoBytes.byteLength > 0) {
      logoImg = await doc.embedPng(logoBytes);
    }
  } catch {
    logoImg = null;
  }

  const keywordsRaw = doc.getKeywords() ?? '';
  const matchSignY = keywordsRaw.match(/SIGD_SIGN_Y:(-?\d+)/);
  const signY = matchSignY ? Number(matchSignY[1]) : 110;

  const margenX = 70.87;
  const cardX = margenX;
  const cardW = Math.max(260, width - margenX * 2);
  const cardH = 74;
  const cardY = Math.max(108, Math.min(signY + 2, height - 180));
  const dividerX = cardX + Math.round(cardW * 0.675);

  const colorFondo = rgb(0.975, 0.985, 0.996);
  const colorBorde = rgb(0.79, 0.84, 0.90);
  const colorNavy = rgb(0.08, 0.22, 0.39);
  const colorEsmeralda = rgb(0.04, 0.45, 0.28);
  const colorOscuro = rgb(0.07, 0.11, 0.17);
  const colorSlate = rgb(0.24, 0.29, 0.37);
  const colorMuted = rgb(0.36, 0.42, 0.50);
  const colorDivider = rgb(0.82, 0.86, 0.91);

  // Tarjeta opaca para cubrir cualquier placeholder pre-firma limpiamente
  ultima.drawRectangle({
    x: cardX,
    y: cardY,
    width: cardW,
    height: cardH,
    color: colorFondo,
    borderColor: colorBorde,
    borderWidth: 0.7,
  });
  ultima.drawRectangle({
    x: cardX,
    y: cardY,
    width: 3,
    height: cardH,
    color: colorNavy,
  });
  ultima.drawLine({
    start: { x: dividerX, y: cardY + 8 },
    end: { x: dividerX, y: cardY + cardH - 8 },
    thickness: 0.6,
    color: colorDivider,
  });

  if (logoImg) {
    const logoBox = 44;
    const dims = logoImg.scale(1);
    const ratio = dims.width / Math.max(1, dims.height);
    const drawW = ratio >= 1 ? logoBox : logoBox * ratio;
    const drawH = ratio >= 1 ? logoBox / ratio : logoBox;
    ultima.drawImage(logoImg, {
      x: cardX + 11,
      y: cardY + (cardH - drawH) / 2,
      width: drawW,
      height: drawH,
    });
  }

  // Columna izquierda: datos reales de firma digital
  const leftX = logoImg ? cardX + 65 : cardX + 12;
  const maxLeftW = Math.max(120, dividerX - leftX - 10);

  ultima.drawText('FIRMADO DIGITALMENTE', {
    x: leftX,
    y: cardY + 58,
    size: 6.8,
    font: fontBold,
    color: colorNavy,
  });

  const etiquetaModalidad =
    opts.modalidad === 'DNIE_RENIEC' ? 'DNIe · RENIEC' : 'CERTIFICADO INSTITUCIONAL';
  const wBadge = fontBold.widthOfTextAtSize(etiquetaModalidad, 6.2);
  ultima.drawText(etiquetaModalidad, {
    x: dividerX - 10 - wBadge,
    y: cardY + 58,
    size: 6.2,
    font: fontBold,
    color: colorEsmeralda,
  });

  const nombreLimpio = limpiarNombreFirmanteDisplay(opts.firmanteNombre || 'FUNCIONARIO AUTORIZADO');
  const nombreSan = sanitizarTextoWinAnsi(nombreLimpio.toUpperCase());
  const lineasNombre = envolverLineasPdf(nombreSan, fontBold, 8.1, maxLeftW);
  ultima.drawText(lineasNombre[0] ?? nombreSan, {
    x: leftX,
    y: cardY + 45,
    size: 8.1,
    font: fontBold,
    color: colorOscuro,
  });

  const dniTexto = opts.firmanteDni?.trim() || '—';
  const cargoTexto = opts.cargoAutoridad?.trim() || 'DIRECTOR GENERAL';
  const lineaDniCargo = sanitizarTextoWinAnsi(`DNI: ${dniTexto}  ·  Cargo: ${cargoTexto}`);
  ultima.drawText(envolverLineasPdf(lineaDniCargo, font, 7.0, maxLeftW)[0] ?? lineaDniCargo, {
    x: leftX,
    y: cardY + 34,
    size: 7.0,
    font,
    color: colorSlate,
  });

  const nomNorm = nombreLimpio.toUpperCase();
  const autNorm = (opts.autoridadNombre ?? '').trim().toUpperCase();
  const lineaDetalle =
    autNorm && autNorm !== nomNorm
      ? sanitizarTextoWinAnsi(`Autoridad de despacho: ${opts.autoridadNombre!.trim()}`)
      : 'Motivo: Soy el autor del documento';
  ultima.drawText(envolverLineasPdf(lineaDetalle, font, 6.7, maxLeftW)[0] ?? lineaDetalle, {
    x: leftX,
    y: cardY + 23,
    size: 6.7,
    font,
    color: colorMuted,
  });

  const fechaObj = opts.fechaFirma ?? new Date();
  const fechaLima = fechaObj.toLocaleString('es-PE', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const lineaFecha = sanitizarTextoWinAnsi(`Fecha: ${fechaLima} (-05:00)  ·  IESTP "Suiza"`);
  ultima.drawText(envolverLineasPdf(lineaFecha, font, 6.7, maxLeftW)[0] ?? lineaFecha, {
    x: leftX,
    y: cardY + 11,
    size: 6.7,
    font,
    color: colorMuted,
  });

  // Columna derecha: QR nítido + Validación CVD
  const qrSize = 48;
  const qrX = dividerX + 9;
  const qrY = cardY + 13;
  const urlBase = (opts.portalPublico || obtenerUrlBasePublica('https://sigd-suiza.duckdns.org')).replace(/\/$/, '');
  const urlValidacion = `${urlBase}/validador-cvd/${encodeURIComponent(opts.cvd)}`;

  try {
    const qrDataUrl = await QRCode.toDataURL(urlValidacion, {
      errorCorrectionLevel: 'H',
      width: 400,
      margin: 1,
    });
    const qrBase64 = qrDataUrl.split(',')[1];
    if (qrBase64) {
      const qrImg = await doc.embedPng(Buffer.from(qrBase64, 'base64'));
      ultima.drawImage(qrImg, {
        x: qrX,
        y: qrY,
        width: qrSize,
        height: qrSize,
      });
    }
  } catch {
    // Continuar si fallara renderizado auxiliar de QR
  }

  const txX = qrX + qrSize + 7;
  const maxRightW = Math.max(40, cardX + cardW - txX - 6);
  ultima.drawText('VALIDACIÓN CVD', {
    x: txX,
    y: cardY + 56,
    size: 6.2,
    font: fontBold,
    color: colorNavy,
  });
  const lineasCvd = envolverLineasPdf(opts.cvd, fontBold, 5.9, maxRightW);
  let yCvd = cardY + 45;
  for (const lineaCvd of lineasCvd.slice(0, 2)) {
    ultima.drawText(lineaCvd, {
      x: txX,
      y: yCvd,
      size: 5.9,
      font: fontBold,
      color: colorOscuro,
    });
    yCvd -= 8;
  }
  ultima.drawText('Escanea para verificar', {
    x: txX,
    y: cardY + 22,
    size: 5.7,
    font,
    color: colorMuted,
  });
  ultima.drawText('autenticidad en línea', {
    x: txX,
    y: cardY + 14,
    size: 5.7,
    font,
    color: colorMuted,
  });

  return Buffer.from(await doc.save());
}

/**
 * Estampa en la última página de una Resolución Directoral el sello gráfico oficial
 * FIRMA DIGITAL con el Escudo Nacional del Perú (estándar RENIEC / ReFirma PDF).
 */
export async function estamparSelloFirmaReniecEnUltimaPaginaPdf(
  pdfBuffer: Buffer,
  firmanteNombre: string,
  firmanteDni: string,
  fechaFirmaTexto?: string,
): Promise<Buffer> {
  try {
    const doc = await PDFDocument.load(pdfBuffer, { ignoreEncryption: true });
    const paginas = doc.getPages();
    if (paginas.length === 0) return pdfBuffer;
    const ultima = paginas[paginas.length - 1];
    const { width } = ultima.getSize();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);

    const stampW = 228;
    const stampH = 62;
    const stampX = (width - stampW) / 2;
    const stampY = 160;

    dibujarSelloFirmaDigitalReniecPdf(ultima, {
      x: stampX,
      y: stampY,
      width: stampW,
      height: stampH,
      firmanteNombre,
      firmanteDni,
      motivo: 'Soy el autor del documento',
      entidad: 'RENIEC',
      fechaTexto: fechaFirmaTexto,
      font,
      fontBold,
    });

    return Buffer.from(await doc.save());
  } catch {
    return pdfBuffer;
  }
}

/**
 * Re-estampa tanto el Certificado Oficial como la Resolución Directoral con los datos reales
 * extraídos del chip del DNI electrónico al momento de verificar el PIN RENIEC de 6 dígitos.
 */
export async function actualizarActoResolutivoConFirmaRealDnie(
  pool: Pool | PoolClient,
  params: {
    expedienteId: string;
    documentoId: string;
    cvd: string;
    firmanteNombre: string;
    firmanteDni: string;
  },
): Promise<{ hashSha256: string }> {
  const resInfo = await pool.query<{
    codigo_expediente: string;
    solicitante_id: string;
    s3_key: string;
    s3_bucket: string;
    nombre_archivo: string;
  }>(
    `SELECT e.codigo_expediente, e.solicitante_id::text, d.s3_key, d.s3_bucket, d.nombre_archivo
       FROM sigd_tra.expediente e
       JOIN sigd_doc.documento_adjunto d ON d.documento_adjunto_id = $2::uuid
      WHERE e.expediente_id = $1::uuid
      LIMIT 1`,
    [params.expedienteId, params.documentoId],
  );
  const info = resInfo.rows[0];
  if (!info) {
    return { hashSha256: '' };
  }

  const resCiudadano = await pool.query<{
    tipo_documento: string | null;
    numero_documento: string | null;
    nombre_completo: string;
  }>(
    `SELECT p.tipo AS tipo_documento, p.id_documento AS numero_documento,
            COALESCE(pn.nombre_completo, TRIM(pn.nombres || ' ' || pn.apellidos), pj.razon_social, 'ADMINISTRADO') AS nombre_completo
       FROM sigd_auth.persona p
  LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
  LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = p.id_persona
      WHERE p.id_persona = $1::uuid`,
    [info.solicitante_id],
  );
  const ciudadano = resCiudadano.rows[0] ?? {
    tipo_documento: 'DNI',
    numero_documento: '--------',
    nombre_completo: 'ADMINISTRADO',
  };

  const resProc = await pool.query<{ procedimiento: string }>(
    `SELECT COALESCE(v.denominacion_snapshot, tp.denominacion, t.asunto, 'Procedimiento TUPA') AS procedimiento
       FROM sigd_tra.expediente e
  LEFT JOIN sigd_doc.expediente_tupa_vinculo v ON v.expediente_id = e.expediente_id AND v.reemplaza_vinculo_id IS NULL
  LEFT JOIN sigd_doc.tupa_procedimiento tp ON tp.registro_version_id = v.registro_version_id
  LEFT JOIN sigd_tra.tramite t ON t.expediente_id = e.expediente_id
      WHERE e.expediente_id = $1::uuid
      LIMIT 1`,
    [params.expedienteId],
  );
  const nombreProcedimiento = resProc.rows[0]?.procedimiento || 'Procedimiento Institucional TUPA';
  const numeroResolucion = info.nombre_archivo.replace(/^Resolucion_/, '').replace(/\.pdf$/i, '') || 'RD-2026';
  const portalPublico = obtenerUrlBasePublica('http://localhost:5173');

  const nuevoCertBuffer = await generarCertificadoOficialIestpSuizaBuffer({
    codigoExpediente: info.codigo_expediente,
    numeroResolucion,
    cvd: params.cvd,
    nombreProcedimiento,
    solicitanteNombre: ciudadano.nombre_completo,
    solicitanteTipoDoc: normalizarEtiquetaTipoDoc(ciudadano.tipo_documento, ciudadano.numero_documento),
    solicitanteNumDoc: ciudadano.numero_documento ?? '--------',
    autoridadNombre: params.firmanteNombre,
    autoridadDni: params.firmanteDni,
    portalPublico,
  });

  // Actualizar el PDF combinado (Página 1 = nuevo Certificado Oficial con titular real + Páginas 2..N = Resolución con sello RENIEC actualizado)
  let bufferFinal = nuevoCertBuffer;
  try {
    const bufferPrevio = await documentoStorageService.obtenerObjetoS3(info.s3_key, info.s3_bucket);
    const pdfPrevio = await PDFDocument.load(bufferPrevio, { ignoreEncryption: true });
    const docCombinado = await PDFDocument.create();
    const docCert = await PDFDocument.load(nuevoCertBuffer);
    const pagsCert = await docCombinado.copyPages(docCert, docCert.getPageIndices());
    for (const p of pagsCert) docCombinado.addPage(p);

    if (pdfPrevio.getPageCount() >= 2) {
      const indicesRes = pdfPrevio.getPageIndices().slice(1);
      const pagsRes = await docCombinado.copyPages(pdfPrevio, indicesRes);
      for (const p of pagsRes) docCombinado.addPage(p);
    }
    const preEstampado = Buffer.from(await docCombinado.save());
    bufferFinal = await estamparSelloFirmaReniecEnUltimaPaginaPdf(
      preEstampado,
      params.firmanteNombre,
      params.firmanteDni,
    );
  } catch {
    bufferFinal = nuevoCertBuffer;
  }

  const nuevoSha = crypto.createHash('sha256').update(bufferFinal).digest('hex');
  await subirDocumentoAMinio(info.s3_key, bufferFinal, 'application/pdf');
  await subirDocumentoAMinio(`firmados/${params.documentoId}.pdf`, bufferFinal, 'application/pdf');

  await pool.query(
    `UPDATE sigd_doc.documento_adjunto
        SET sha256 = $2, tamano_bytes = $3
      WHERE documento_adjunto_id = $1::uuid`,
    [params.documentoId, nuevoSha, bufferFinal.length],
  );

  // Actualizar también el Certificado Oficial individual en documento_adjunto
  const resCertAdj = await pool.query<{ documento_adjunto_id: string; s3_key: string }>(
    `SELECT documento_adjunto_id::text, s3_key
       FROM sigd_doc.documento_adjunto
      WHERE (expediente_tra_id = $1::uuid OR expediente_id = $1::uuid)
        AND s3_key LIKE 'certificados/%'
      ORDER BY creado_en DESC
      LIMIT 1`,
    [params.expedienteId],
  );
  if (resCertAdj.rows[0]) {
    const certSha = crypto.createHash('sha256').update(nuevoCertBuffer).digest('hex');
    await subirDocumentoAMinio(resCertAdj.rows[0].s3_key, nuevoCertBuffer, 'application/pdf');
    await pool.query(
      `UPDATE sigd_doc.documento_adjunto
          SET sha256 = $2, tamano_bytes = $3
        WHERE documento_adjunto_id = $1::uuid`,
      [resCertAdj.rows[0].documento_adjunto_id, certSha, nuevoCertBuffer.length],
    );
  }

  return { hashSha256: nuevoSha };
}

export interface DatosCertificadoOficialSuiza {
  codigoExpediente: string;
  numeroResolucion: string;
  cvd: string;
  nombreProcedimiento: string;
  solicitanteNombre: string;
  solicitanteTipoDoc: string;
  solicitanteNumDoc: string;
  autoridadNombre: string;
  autoridadDni: string;
  secretarioNombre?: string;
  secretarioDni?: string;
  calificacionVerificada?: string | null;
  esDemostrativo?: boolean;
  dictamenTexto?: string;
  portalPublico?: string;
}

/**
 * Genera el PDF oficial de 1 página del CERTIFICADO / CONSTANCIA OFICIAL DEL IESTP "SUIZA" DE PUCALLPA
 * en hoja A4 cuadrada, con escudo institucional en alta resolución, marca de agua, marco ornamental doble,
 * código QR móvil, CVD y Representación Gráfica Oficial de Firma Digital (ReFirma PDF - RENIEC / IOFE)
 * tanto de Secretaría Académica como de Dirección General.
 */
export async function generarCertificadoOficialIestpSuizaBuffer(
  datos: DatosCertificadoOficialSuiza,
): Promise<Buffer> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(`Certificado Oficial IESTP Suiza - ${datos.codigoExpediente}`);
  pdfDoc.setAuthor('Instituto de Educación Superior Tecnológico Público "Suiza" — Pucallpa');
  pdfDoc.setSubject(`${datos.nombreProcedimiento} — ${datos.solicitanteNombre}`);
  pdfDoc.setProducer('SIGD 2026 - IESTP Suiza de Pucallpa');

  const width = 595.28;
  const height = 841.89;
  const page = pdfDoc.addPage([width, height]);

  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontItalic = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);

  const colorAzulSuiza = rgb(0.02, 0.17, 0.39);
  const colorVerdeSuiza = rgb(0.04, 0.38, 0.24);
  const colorDoradoSuiza = rgb(0.78, 0.58, 0.08);
  const colorGuindaSuiza = rgb(0.84, 0.05, 0.44);
  const colorTextoPrincipal = rgb(0.08, 0.12, 0.18);
  const colorTextoSecundario = rgb(0.35, 0.41, 0.49);
  const colorFondoSuave = rgb(0.96, 0.98, 1.0);
  const colorFilaPar = rgb(0.98, 0.99, 1.0);
  const colorBorde = rgb(0.75, 0.81, 0.89);
  const colorBlanco = rgb(1, 1, 1);

  const margenX = 38;
  const anchoUtil = width - margenX * 2;

  const centrar = (txt: string, posY: number, size: number, f: PDFFont, col: ReturnType<typeof rgb>, boxX = margenX, boxW = anchoUtil) => {
    const limpio = (txt || '').trim();
    const w = f.widthOfTextAtSize(limpio, size);
    page.drawText(limpio, {
      x: boxX + Math.max(2, (boxW - w) / 2),
      y: posY,
      size,
      font: f,
      color: col,
    });
  };

  // 1. Marco Ornamental Institucional Triple (Azul Marino + Dorado + Fino Interior)
  page.drawRectangle({ x: 18, y: 18, width: width - 36, height: height - 36, borderColor: colorAzulSuiza, borderWidth: 2.2 });
  page.drawRectangle({ x: 22.5, y: 22.5, width: width - 45, height: height - 45, borderColor: colorDoradoSuiza, borderWidth: 1.1 });
  page.drawRectangle({ x: 26, y: 26, width: width - 52, height: height - 52, borderColor: colorBorde, borderWidth: 0.6 });

  // 2. Cinta Tricolor Institucional Superior
  const yTop = height - 34;
  page.drawRectangle({ x: margenX, y: yTop, width: anchoUtil * 0.46, height: 4.5, color: colorAzulSuiza });
  page.drawRectangle({ x: margenX + anchoUtil * 0.46, y: yTop, width: anchoUtil * 0.24, height: 4.5, color: colorGuindaSuiza });
  page.drawRectangle({ x: margenX + anchoUtil * 0.70, y: yTop, width: anchoUtil * 0.30, height: 4.5, color: colorDoradoSuiza });

  // 3. Incrustar Escudo Oficial del IESTP "Suiza"
  let logoEmbed: Awaited<ReturnType<typeof pdfDoc.embedPng>> | null = null;
  try {
    const logoBuf = obtenerLogoSuizaPngBuffer();
    if (logoBuf && logoBuf.length > 0) {
      logoEmbed = await pdfDoc.embedPng(logoBuf);
    }
  } catch {
    logoEmbed = null;
  }

  if (logoEmbed) {
    // Marca de agua central institucional
    page.drawImage(logoEmbed, {
      x: (width - 250) / 2,
      y: (height - 250) / 2 - 20,
      width: 250,
      height: 250,
      opacity: 0.045,
    });
  }

  // 4. Cabecera Institucional Cuadrada con Escudo Oficial
  const headerH = 74;
  const headerY = yTop - 8 - headerH;
  page.drawRectangle({
    x: margenX,
    y: headerY,
    width: anchoUtil,
    height: headerH,
    color: colorBlanco,
    borderColor: colorAzulSuiza,
    borderWidth: 1.0,
  });

  if (logoEmbed) {
    page.drawImage(logoEmbed, {
      x: margenX + 12,
      y: headerY + 9,
      width: 56,
      height: 56,
    });
  }

  const headBoxX = margenX + 74;
  const headBoxW = anchoUtil - 84;
  centrar('REPÚBLICA DEL PERÚ · MINISTERIO DE EDUCACIÓN', headerY + 57, 7.8, fontBold, colorTextoSecundario, headBoxX, headBoxW);
  centrar('GOBIERNO REGIONAL DE UCAYALI · DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI', headerY + 45.5, 7.5, fontBold, colorVerdeSuiza, headBoxX, headBoxW);
  centrar('INSTITUTO DE EDUCACIÓN SUPERIOR TECNOLÓGICO PÚBLICO «SUIZA»', headerY + 31, 11.2, fontBold, colorAzulSuiza, headBoxX, headBoxW);
  centrar('Revalidado por R.D. N° 0507-2006-ED · R.D. N° 0778-2006-ED · R.U.C. N° 20496155601', headerY + 19, 7.4, fontBold, colorTextoPrincipal, headBoxX, headBoxW);
  centrar('Av. Túpac Amaru Km. 4.200, Callería — Pucallpa, Coronel Portillo, Región Ucayali', headerY + 8, 7, font, colorTextoSecundario, headBoxX, headBoxW);

  // 5. Franja de Denominación Oficial del Certificado y Número de Registro
  const anio = new Date().getFullYear();
  const numCertificado = `CERT-SUIZA-${anio}-${datos.codigoExpediente.slice(-6)}`;
  const bannerY = headerY - 12 - 46;
  page.drawRectangle({
    x: margenX,
    y: bannerY,
    width: anchoUtil,
    height: 46,
    color: colorAzulSuiza,
    borderColor: colorDoradoSuiza,
    borderWidth: 1.2,
  });

  const tituloPrincipal = /constancia/i.test(datos.nombreProcedimiento)
    ? 'CONSTANCIA OFICIAL INSTITUCIONAL'
    : /carta/i.test(datos.nombreProcedimiento)
      ? 'CARTA DE PRESENTACIÓN OFICIAL INSTITUCIONAL'
      : 'CERTIFICADO OFICIAL INSTITUCIONAL';

  centrar(tituloPrincipal, bannerY + 27, 13.5, fontBold, colorBlanco);
  centrar(
    `REGISTRO N° ${numCertificado}  ·  RESOLUCIÓN DIRECTORAL N° ${datos.numeroResolucion}  ·  CUT: ${datos.codigoExpediente}`,
    bannerY + 11,
    8,
    fontBold,
    rgb(0.98, 0.84, 0.25),
  );

  // 6. Cuerpo Solemne de Otorgamiento
  let y = bannerY - 22;
  centrar(
    'LA DIRECCIÓN GENERAL Y LA SUBDIRECCIÓN ACADÉMICA DEL IESTP «SUIZA» DE PUCALLPA',
    y,
    9.2,
    fontBold,
    colorAzulSuiza,
  );
  y -= 16;
  centrar(
    'En ejercicio de las atribuciones conferidas por la Ley N° 30512 (Ley de Institutos y Escuelas de Educación Superior)',
    y,
    8,
    fontItalic,
    colorTextoSecundario,
  );
  y -= 12;
  centrar(
    'y su Reglamento aprobado por Decreto Supremo N° 010-2017-MINEDU, OTORGAN EL PRESENTE DOCUMENTO OFICIAL A:',
    y,
    8,
    font,
    colorTextoPrincipal,
  );

  // Recuadro destacado con el Nombre del Estudiante / Titular
  y -= 14;
  const titularBoxH = 46;
  page.drawRectangle({
    x: margenX + 18,
    y: y - titularBoxH,
    width: anchoUtil - 36,
    height: titularBoxH,
    color: colorFondoSuave,
    borderColor: colorAzulSuiza,
    borderWidth: 1.1,
  });
  page.drawRectangle({
    x: margenX + 18,
    y: y - titularBoxH,
    width: 5,
    height: titularBoxH,
    color: colorDoradoSuiza,
  });
  centrar(datos.solicitanteNombre.toUpperCase(), y - 22, 13, fontBold, colorAzulSuiza);
  centrar(
    `Identificado(a) con ${datos.solicitanteTipoDoc || 'DNI'} N° ${datos.solicitanteNumDoc || '--------'}`,
    y - 37,
    8.6,
    fontBold,
    colorVerdeSuiza,
  );
  y -= titularBoxH + 16;

  // Texto de Certificación Académica / Técnica
  centrar('POR HABER CUMPLIDO SATISFACTORIAMENTE LOS REQUISITOS ACADÉMICOS Y NORMATIVOS PARA:', y, 8.2, fontBold, colorTextoSecundario);
  y -= 16;
  centrar(`« ${datos.nombreProcedimiento.toUpperCase()} »`, y, 11.5, fontBold, colorVerdeSuiza);
  y -= 16;

  // 7. Tabla Cuadrada de Datos Oficiales de Acreditación y Registro Curricular
  const thH = 18;
  page.drawRectangle({
    x: margenX,
    y: y - thH,
    width: anchoUtil,
    height: thH,
    color: colorAzulSuiza,
  });
  page.drawText('DATOS OFICIALES DE ACREDITACIÓN, EVALUACIÓN Y REGISTRO INSTITUCIONAL (TUPA 2026)', {
    x: margenX + 10,
    y: y - 12.5,
    size: 7.5,
    font: fontBold,
    color: colorBlanco,
  });
  y -= thH;

  const meses = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'setiembre', 'octubre', 'noviembre', 'diciembre'];
  const hoy = new Date();
  const fechaEmisionLarga = `Pucallpa, ${hoy.getDate()} de ${meses[hoy.getMonth()]} de ${hoy.getFullYear()}`;
  const fechaHoraIsoPe = hoy.toLocaleString('es-PE', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  const esDemostrativo = datos.esDemostrativo !== false;
  const acreditacionTexto = datos.calificacionVerificada?.trim()
    ? datos.calificacionVerificada.trim()
    : 'DOCUMENTO DEMOSTRATIVO DE TRÁMITE — SIN CALIFICACIÓN ACADÉMICA VERIFICADA EN ACTAS';

  const filasCertificado: Array<[string, string]> = [
    ['DENOMINACIÓN DEL TRÁMITE:', datos.nombreProcedimiento.toUpperCase()],
    ['N° DE REFERENCIA:', `${numCertificado} · Registro SIGD IESTP "Suiza"`],
    ['ACTO RESOLUTIVO ASOCIADO:', `Resolución Directoral Institucional N° ${datos.numeroResolucion}`],
    ['EXPEDIENTE ADMINISTRATIVO (CUT):', `${datos.codigoExpediente} (Foliación Continua Verificada)`],
    ['VERIFICACIÓN ACADÉMICA:', acreditacionTexto],
    [
      'ESTADO DOCUMENTAL:',
      esDemostrativo
        ? 'DOCUMENTO DEMOSTRATIVO (INTEGRACIÓN FIRMA DIGITAL PAdES RENIEC PENDIENTE)'
        : 'REGISTRADO EN SIGD',
    ],
    ['CÓDIGO DE VERIFICACIÓN (CVD):', `${datos.cvd} (Consultable en Portal Público)`],
    ['LUGAR Y FECHA DE EXPEDICIÓN:', fechaEmisionLarga],
  ];

  const colLblW = 166;
  for (let i = 0; i < filasCertificado.length; i++) {
    const [lbl, val] = filasCertificado[i];
    const rowH = 19.5;
    page.drawRectangle({
      x: margenX,
      y: y - rowH,
      width: anchoUtil,
      height: rowH,
      color: i % 2 === 0 ? colorBlanco : colorFilaPar,
      borderColor: colorBorde,
      borderWidth: 0.55,
    });
    page.drawLine({
      start: { x: margenX + colLblW, y },
      end: { x: margenX + colLblW, y: y - rowH },
      thickness: 0.55,
      color: colorBorde,
    });
    page.drawText(lbl, {
      x: margenX + 8,
      y: y - 13,
      size: 7.1,
      font: fontBold,
      color: colorAzulSuiza,
    });
    page.drawText(val.slice(0, 74), {
      x: margenX + colLblW + 8,
      y: y - 13,
      size: 7.4,
      font: i === 0 || i === 4 || i === 5 || i === 6 ? fontBold : font,
      color: i === 5 ? colorVerdeSuiza : colorTextoPrincipal,
    });
    y -= rowH;
  }

  // 8. Párrafo de Fe Pública Institucional
  y -= 12;
  const parrafoBoxH = 38;
  page.drawRectangle({
    x: margenX,
    y: y - parrafoBoxH,
    width: anchoUtil,
    height: parrafoBoxH,
    color: colorFondoSuave,
    borderColor: colorAzulSuiza,
    borderWidth: 0.7,
  });
  page.drawText(
    'DOCUMENTO DEMOSTRATIVO GENERADO POR EL SIGD DEL IESTP "SUIZA" DE PUCALLPA PARA PRESENTACIÓN INSTITUCIONAL.',
    { x: margenX + 10, y: y - 14, size: 7.4, font: fontBold, color: colorTextoPrincipal },
  );
  page.drawText(
    'La firma criptográfica PAdES-BES mediante DNIe (RENIEC / IOFE) se encuentra pendiente de integración física.',
    { x: margenX + 10, y: y - 24, size: 7.4, font, color: colorTextoPrincipal },
  );
  page.drawText(
    'para verificación operativa y trazabilidad interna dentro de la plataforma SIGD.',
    { x: margenX + 10, y: y - 34, size: 7.4, font: fontBold, color: colorAzulSuiza },
  );
  y -= parrafoBoxH;

  // 9. Bloque Inferior Cuadrado de 3 Columnas:
  //    [Constancia Subdirección / Secretaría] | [QR + Escudo + Sello CVD] | [Constancia Dirección General]
  const firmaY = 58;
  const firmaH = 112;
  const colFirmaW = 176;
  const colCentroW = anchoUtil - colFirmaW * 2 - 12;

  const dibujarCajaFirmaOficialReFirma = (
    boxX: number,
    boxW: number,
    firmanteNombre: string,
    firmanteDni: string,
    cargoLinea1: string,
    cargoLinea2: string,
    motivo: string,
  ) => {
    page.drawRectangle({
      x: boxX,
      y: firmaY,
      width: boxW,
      height: firmaH,
      color: colorBlanco,
      borderColor: colorAzulSuiza,
      borderWidth: 0.85,
    });

    const glosaH = 54;
    const glosaY = firmaY + firmaH - glosaH - 4;
    if (!esDemostrativo) {
      dibujarSelloFirmaDigitalReniecPdf(page, {
        x: boxX + 5,
        y: glosaY,
        width: boxW - 10,
        height: glosaH,
        firmanteNombre,
        firmanteDni,
        motivo,
        entidad: 'RENIEC',
        fechaTexto: `${fechaHoraIsoPe} -0500`,
        font,
        fontBold,
      });
    } else {
      page.drawRectangle({
        x: boxX + 5,
        y: glosaY,
        width: boxW - 10,
        height: glosaH,
        color: colorFondoSuave,
        borderColor: colorBorde,
        borderWidth: 0.6,
      });
      page.drawRectangle({
        x: boxX + 5,
        y: glosaY,
        width: 3,
        height: glosaH,
        color: colorVerdeSuiza,
      });
      const gx = boxX + 12;
      page.drawText('CONSTANCIA DEMOSTRATIVA SIGD:', {
        x: gx,
        y: glosaY + 41,
        size: 5.1,
        font: fontBold,
        color: colorAzulSuiza,
      });
      page.drawText(firmanteNombre.slice(0, 28).toUpperCase(), {
        x: gx,
        y: glosaY + 32,
        size: 5.5,
        font: fontBold,
        color: colorTextoPrincipal,
      });
      page.drawText(firmanteDni ? `DOC: ${firmanteDni} · RUC: 20496155601` : 'RUC: 20496155601', {
        x: gx,
        y: glosaY + 24,
        size: 4.9,
        font,
        color: colorTextoSecundario,
      });
      page.drawText(`Referencia: ${motivo}`.slice(0, 34), {
        x: gx,
        y: glosaY + 16,
        size: 4.9,
        font: fontBold,
        color: colorVerdeSuiza,
      });
      page.drawText('SIN FIRMA DIGITAL RENIEC PAdES', {
        x: gx,
        y: glosaY + 6,
        size: 4.6,
        font: fontBold,
        color: colorTextoSecundario,
      });
    }

    page.drawLine({
      start: { x: boxX + 14, y: firmaY + 28 },
      end: { x: boxX + boxW - 14, y: firmaY + 28 },
      thickness: 0.8,
      color: colorAzulSuiza,
    });
    centrar(firmanteNombre.slice(0, 30).toUpperCase(), firmaY + 18, 6.8, fontBold, colorTextoPrincipal, boxX, boxW);
    centrar(cargoLinea1, firmaY + 10.5, 6.1, fontBold, colorAzulSuiza, boxX, boxW);
    centrar(cargoLinea2, firmaY + 3.5, 5.7, font, colorTextoSecundario, boxX, boxW);
  };

  // Columna 1: Subdirección / Secretaría Académica (Demostración)
  dibujarCajaFirmaOficialReFirma(
    margenX,
    colFirmaW,
    datos.secretarioNombre || 'SUBDIRECCIÓN ACADÉMICA (DEMO)',
    datos.secretarioDni || '',
    'SECRETARÍA / SUBDIRECCIÓN ACAD.',
    'IESTP «Suiza» de Pucallpa',
    'Visto Bueno de Área (Demo)',
  );

  // Columna 2 (Centro): Código QR + Sello Institucional CVD
  const xCentro = margenX + colFirmaW + 6;
  page.drawRectangle({
    x: xCentro,
    y: firmaY,
    width: colCentroW,
    height: firmaH,
    color: colorFondoSuave,
    borderColor: colorDoradoSuiza,
    borderWidth: 1.1,
  });

  const urlBaseMovil = normalizarEnlaceParaMovil(datos.portalPublico || 'http://localhost:5173').replace(/\/$/, '');
  const urlQr = `${urlBaseMovil}/validador-cvd?cvd=${encodeURIComponent(datos.cvd)}`;
  try {
    const qrDataUrl = await QRCode.toDataURL(urlQr, {
      errorCorrectionLevel: 'M',
      width: 320,
      margin: 1,
    });
    const qrBase64 = qrDataUrl.split(',')[1];
    if (qrBase64) {
      const qrImg = await pdfDoc.embedPng(Buffer.from(qrBase64, 'base64'));
      page.drawImage(qrImg, {
        x: xCentro + (colCentroW - 58) / 2,
        y: firmaY + 42,
        width: 58,
        height: 58,
      });
    }
  } catch {
    // Continuar si falla generación QR
  }

  centrar('VERIFICACIÓN QR · SIGD', firmaY + 102, 6.4, fontBold, colorAzulSuiza, xCentro, colCentroW);
  centrar('CÓDIGO DE REFERENCIA:', firmaY + 31, 5.8, fontBold, colorVerdeSuiza, xCentro, colCentroW);
  centrar(datos.cvd, firmaY + 22, 5.4, fontBold, colorTextoPrincipal, xCentro, colCentroW);
  centrar('Escanee con su celular', firmaY + 13, 5.5, font, colorTextoSecundario, xCentro, colCentroW);
  centrar('Documento demostrativo', firmaY + 5, 5.5, fontBold, colorAzulSuiza, xCentro, colCentroW);

  // Columna 3: Dirección General (Demostración)
  const xDer = xCentro + colCentroW + 6;
  dibujarCajaFirmaOficialReFirma(
    xDer,
    colFirmaW,
    datos.autoridadNombre || 'DIRECCIÓN GENERAL (DEMO)',
    datos.autoridadDni || '',
    'DIRECTOR GENERAL',
    'IESTP «Suiza» de Pucallpa',
    'Emisión demostrativa SIGD',
  );

  // 10. Pie de página institucional
  page.drawLine({
    start: { x: margenX, y: 44 },
    end: { x: width - margenX, y: 44 },
    thickness: 0.6,
    color: colorBorde,
  });
  centrar(
    `DOCUMENTO DEMOSTRATIVO SIGD · IESTP «SUIZA» DE PUCALLPA (RUC 20496155601) · SIN FIRMA PAdES RENIEC · CONSULTA: ${urlBaseMovil}/validador`,
    32,
    6.4,
    fontBold,
    colorAzulSuiza,
  );

  return Buffer.from(await pdfDoc.save());
}

export interface ResultadoActoResolutivo {
  documentoId: string;
  documentoNombre: string;
  hashSha256: string;
  cvd: string;
  numeroResolucion: string;
  s3Key: string;
  s3Bucket: string;
}

export async function generarMemorandumInasistenciaInstitucional(
  pool: Pool | PoolClient,
  expedienteId: string,
  usuarioId: string,
  motivoNsp: string,
  clienteParam?: PoolClient,
): Promise<ResultadoActoResolutivo> {
  const db = clienteParam ?? pool;

  const resExp = await db.query<{
    expediente_id: string;
    codigo_expediente: string;
    solicitante_id: string;
  }>(
    `SELECT expediente_id::text, codigo_expediente, solicitante_id::text
       FROM sigd_tra.expediente
      WHERE expediente_id = $1::uuid`,
    [expedienteId],
  );
  const exp = resExp.rows[0];
  if (!exp) {
    throw new NotFoundError({ message: `El expediente ${expedienteId} no existe.` });
  }

  const resCiudadano = await db.query<{
    tipo_documento: string | null;
    numero_documento: string | null;
    nombre_completo: string;
  }>(
    `SELECT p.tipo AS tipo_documento, p.id_documento AS numero_documento,
            COALESCE(pn.nombre_completo, TRIM(pn.nombres || ' ' || pn.apellidos), pj.razon_social, 'ADMINISTRADO') AS nombre_completo
       FROM sigd_auth.persona p
  LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
  LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = p.id_persona
      WHERE p.id_persona = $1::uuid`,
    [exp.solicitante_id],
  );
  const ciudadano = resCiudadano.rows[0] ?? {
    tipo_documento: 'DNI',
    numero_documento: '--------',
    nombre_completo: 'ADMINISTRADO',
  };

  const resAutoridad = await db.query<{
    numero_documento: string | null;
    nombre_completo: string;
  }>(
    `SELECT p.id_documento AS numero_documento,
            COALESCE(pn.nombre_completo, TRIM(pn.nombres || ' ' || pn.apellidos), 'ESPECIALISTA EVALUADOR') AS nombre_completo
       FROM sigd_auth.cuenta_usuario cu
       JOIN sigd_auth.persona p ON p.id_persona = cu.id_persona
  LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
      WHERE cu.id_usuario = $1::uuid`,
    [usuarioId],
  );
  const autoridad = resAutoridad.rows[0] ?? {
    numero_documento: '00000000',
    nombre_completo: 'ESPECIALISTA EVALUADOR',
  };

  const resProc = await db.query<{ procedimiento: string }>(
    `SELECT COALESCE(v.denominacion_snapshot, tp.denominacion, t.asunto, 'Certificado de Idiomas') AS procedimiento
       FROM sigd_tra.expediente e
  LEFT JOIN sigd_doc.expediente_tupa_vinculo v ON v.expediente_id = e.expediente_id AND v.reemplaza_vinculo_id IS NULL
  LEFT JOIN sigd_doc.tupa_procedimiento tp ON tp.registro_version_id = v.registro_version_id
  LEFT JOIN sigd_tra.tramite t ON t.expediente_id = e.expediente_id
      WHERE e.expediente_id = $1::uuid
      LIMIT 1`,
    [expedienteId],
  );
  const nombreProcedimiento = resProc.rows[0]?.procedimiento || 'Certificado de Idiomas';

  const anio = new Date().getFullYear();
  const correlativoNsp = `MEMO-NSP-${anio}-${exp.codigo_expediente.slice(-6)}`;
  const meses = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'setiembre', 'octubre', 'noviembre', 'diciembre'];
  const hoy = new Date();
  const fechaTexto = `${hoy.getDate()} de ${meses[hoy.getMonth()]} de ${hoy.getFullYear()}`;

  const tipoDocNsp = normalizarEtiquetaTipoDoc(ciudadano.tipo_documento, ciudadano.numero_documento);

  const contenido: ContenidoResolucion = {
    titulo: '',
    subtitulo: '',
    bloques: [
      {
        tipo: 'tabla',
        columnas: ['CAMPOS DEL MEMORÁNDUM OFICIAL', 'INFORMACIÓN DEL EXPEDIENTE - IESTP "SUIZA" PUCALLPA'],
        anchosRelativos: [1.0, 2.25],
        cuerpo: 9.5,
        espacioAntes: 4,
        espacioDespues: 10,
        filas: [
          ['A (SOLICITANTE):', `${ciudadano.nombre_completo} (${tipoDocNsp} N° ${ciudadano.numero_documento ?? '--------'})`],
          ['DE (ÓRGANO EVALUADOR):', `${autoridad.nombre_completo} · Centro de Idiomas / Subdirección Académica IESTP "Suiza"`],
          ['ASUNTO:', 'Declaración de Improcedencia y Cierre de Trámite por Inasistencia a Evaluación Técnica (NSP)'],
          ['REFERENCIA:', `Expediente Administrativo CUT N° ${exp.codigo_expediente} — "${nombreProcedimiento}"`],
          ['SEDE Y FECHA:', `Pucallpa, Región Ucayali, ${fechaTexto}`],
        ],
      },
      {
        tipo: 'encabezado',
        texto: '1. ANTECEDENTES DEL PROCEDIMIENTO:',
        nivel: 3,
        espacioAntes: 6,
        espacioDespues: 3,
      },
      {
        tipo: 'parrafo',
        cuerpo: 10,
        interlineado: 1.3,
        texto: `Mediante el Expediente Administrativo CUT N° ${exp.codigo_expediente}, don/doña ${ciudadano.nombre_completo}, identificado(a) con ${tipoDocNsp} N° ${ciudadano.numero_documento ?? '--------'}, solicitó ante el Instituto de Educación Superior Tecnológico Público "Suiza" de Pucallpa la atención del procedimiento "${nombreProcedimiento}", siendo derivado a la Subdirección Académica y al Centro de Idiomas para la evaluación técnica presencial/sincrónica obligatoria.`,
        alineacion: 'justificado',
        espacioDespues: 7,
      },
      {
        tipo: 'encabezado',
        texto: '2. CONSTANCIA TÉCNICA DE INASISTENCIA (NO SE PRESENTÓ - NSP):',
        nivel: 3,
        espacioAntes: 6,
        espacioDespues: 3,
      },
      {
        tipo: 'parrafo',
        cuerpo: 10,
        interlineado: 1.3,
        texto: motivoNsp || 'Habiéndose cumplido la fecha y hora programadas por el Centro de Idiomas del IESTP "Suiza" de Pucallpa para la evaluación de suficiencia del idioma, se deja constancia oficial en actas de que el(la) solicitante NO SE PRESENTÓ (NSP) a rendir el examen técnico correspondiente.',
        alineacion: 'justificado',
        espacioDespues: 7,
      },
      {
        tipo: 'encabezado',
        texto: '3. DETERMINACIÓN ACADÉMICA Y CIERRE DEL EXPEDIENTE:',
        nivel: 3,
        espacioAntes: 6,
        espacioDespues: 4,
      },
      {
        tipo: 'articulo',
        cuerpo: 10,
        interlineado: 1.3,
        numero: 'PRIMERO.-',
        texto: `DECLARAR IMPROCEDENTE Y DESESTIMADO POR INASISTENCIA (NSP) el trámite recaído en el Expediente N° ${exp.codigo_expediente} presentado por don/doña ${ciudadano.nombre_completo}, al no haberse presentado a rendir la evaluación técnica obligatoria en el Centro de Idiomas del IESTP "Suiza" de Pucallpa.`,
        alineacion: 'justificado',
        espacioAntes: 3,
        espacioDespues: 6,
      },
      {
        tipo: 'articulo',
        cuerpo: 10,
        interlineado: 1.3,
        numero: 'SEGUNDO.-',
        texto: `NOTIFICAR el presente Memorándum Oficial de Inasistencia al correo electrónico y Casilla Electrónica del administrado, disponiendo el archivo definitivo del expediente sin emisión de certificado. En caso requiera una nueva programación de examen, deberá tramitar una nueva solicitud conforme al TUPA vigente del IESTP "Suiza" de Pucallpa.`,
        alineacion: 'justificado',
        espacioAntes: 2,
        espacioDespues: 12,
      },
      {
        tipo: 'firma',
        cargo: 'CENTRO DE IDIOMAS · SUBDIRECCIÓN ACADÉMICA - IESTP "SUIZA" PUCALLPA',
        nombre: autoridad.nombre_completo,
        documento: autoridad.numero_documento ? `DNI N° ${autoridad.numero_documento}` : undefined,
        alineacion: 'centro',
        espacioAntes: 18,
      },
    ],
  };

  const opciones: OpcionesGeneracion = {
    membrete: {
      institucion: 'INSTITUTO DE EDUCACIÓN SUPERIOR TECNOLÓGICO PÚBLICO "SUIZA"',
      unidad: 'SUBDIRECCIÓN ACADÉMICA · CENTRO DE IDIOMAS - PUCALLPA',
      direccion: 'Av. Túpac Amaru Km. 4.200, Callería - Pucallpa, Ucayali · Revalidado R.D. N° 0507-2006-ED',
      tipoDocumento: 'MEMORÁNDUM OFICIAL DE INASISTENCIA A EVALUACIÓN (NSP)',
      numeroDocumento: correlativoNsp,
      correlativo: `EXP: ${exp.codigo_expediente}`,
      sigla: 'IESTP "Suiza" Pucallpa - Centro de Idiomas / SDA',
    },
  };

  const docA4 = await a4GeneratorService.generar(contenido, opciones);
  const cvd = `CVD-${anio}-${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
  const portalPublico = obtenerUrlBasePublica('http://localhost:5173');
  const cvdStampService = new CvdStampService(portalPublico);
  const pdfEstampado = await cvdStampService.estampar(Buffer.from(docA4.bytes), cvd);
  const hashSha256 = crypto.createHash('sha256').update(pdfEstampado).digest('hex');

  const nuevoDocumentoId = crypto.randomUUID();
  const s3Key = `resoluciones/${nuevoDocumentoId}.pdf`;
  const s3KeyFirmado = `firmados/${nuevoDocumentoId}.pdf`;
  const nombreArchivo = `Memorandum_Inasistencia_${exp.codigo_expediente}.pdf`;
  const configS3 = obtenerConfiguracionS3();

  await subirDocumentoAMinio(s3Key, pdfEstampado, 'application/pdf');
  await subirDocumentoAMinio(s3KeyFirmado, pdfEstampado, 'application/pdf');

  const resTipo = await db.query<{ tipo_documental_id: string }>(
    `SELECT tipo_documental_id
       FROM sigd_doc.tipo_documento
      WHERE vigente = true
      ORDER BY CASE WHEN codigo IN ('MEMORANDUM', 'INF', 'INFORME') THEN 0 ELSE 1 END, nombre ASC
      LIMIT 1`,
  );
  const tipoDocumentalId = resTipo.rows[0]?.tipo_documental_id || 'a373f0c7-8d3e-4328-aec1-78409b539131';

  await db.query(
    `INSERT INTO sigd_doc.documento_adjunto (
       documento_adjunto_id,
       expediente_tra_id,
       tipo_documental_id,
       nombre_archivo,
       s3_bucket,
       s3_key,
       sha256,
       tamano_bytes,
       mime_type,
       subido_por,
       id_requisito
     ) VALUES (
       $1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, 'application/pdf', $9::uuid, NULL
     )`,
    [
      nuevoDocumentoId,
      exp.expediente_id,
      tipoDocumentalId,
      nombreArchivo,
      configS3.bucket,
      s3Key,
      hashSha256,
      pdfEstampado.length,
      usuarioId,
    ],
  );

  // No registrar firma_digital_documento con estado FIRMADO_DIGITALMENTE sin evidencia criptográfica real PAdES/DNIe.
  // El Memorándum NSP queda persistido y trazable en sigd_doc.documento_adjunto.

  return {
    documentoId: nuevoDocumentoId,
    documentoNombre: nombreArchivo,
    hashSha256,
    cvd,
    numeroResolucion: correlativoNsp,
    s3Key,
    s3Bucket: configS3.bucket,
  };
}
