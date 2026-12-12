import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Router, raw, type Request, type Response, type NextFunction } from 'express';
import type { Pool } from 'pg';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFObject, PDFRawStream, PDFString } from 'pdf-lib';
import { z } from 'zod';
import { obtenerConfiguracionS3 } from '../../config/s3.config.js';
import { resolverIpCliente } from '../../core/http/clientIp.js';
import { generarUrlPresigned } from '../../core/storage/s3-storage.service.js';
import { origenPermitido } from '../../middleware/cors.middleware.js';
import { AppError, ForbiddenError, NotFoundError, ValidationError } from '../../shared/domain/errors/index.js';
import { PasarelaPagoService, iniciarPasarelaSchema, procesarPagoPasarelaSchema } from '../tesoreria/pasarelaPago.service.js';
import { setUsuarioId } from '../../shared/request-context/request-context.js';
import { admisibilidadPublica } from './admisibilidadPublica.js';
import { omitirPagoDemo } from './demoPago.js';
import { consultarCondicionFinanciera } from '../tesoreria/tesoreria.radicacion.js';
import { TesoreriaPublica,ordenPublicaSchema,ordenesPublicasInstaladas } from '../tesoreria/tesoreria.publica.js';
import { TesoreriaRepository } from '../tesoreria/tesoreria.repository.js';
import { radicacionPublicaSchema } from './radicacionPublica.schemas.js';
import { RadicacionVirtualService, type ResultadoRadicacion } from './radicacionVirtual.service.js';
import { RedisPublicSubmissionStore, type PublicSubmissionStore } from './publicSubmission.store.js';
import { generarOrdenPosterior, intentarOrdenPosterior } from '../tesoreria/ordenPosterior.service.js';
import { analizarPdfBuffer } from './pdfFoliacion.js';
import { exigirAutorizacionDescargaDocumento, tieneCredencialDescargaPresente } from './autorizacionDescarga.helper.js';
import { obtenerDatosComprobantePago, generarBytesComprobantePagoPdf } from '../tesoreria/comprobantePagoPdf.service.js';
import { obtenerDeclaracionVeracidadVigente } from './declaracionVeracidad.js';
import { resolverCamposParticularesTupa } from './futCamposProcedimiento.js';
import { esProcedimientoTarifaVariable, obtenerClasificacionProcedimiento } from './clasificacionCatalogoTupa.js';
import {
  descargarBytesFutPersistido,
  enviarCorreoFutExpediente,
  obtenerFutYEnviosPorExpedienteOCut,
} from './futAutomatico.service.js';
import {
  descargarBytesCargoRecepcionPersistido,
  enviarCorreoCargoRecepcion,
  obtenerCargoRecepcionPorExpedienteOCut,
} from './cargoRecepcion.service.js';

const TTL = 24 * 3600;
export const publicHash = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex');
interface ArchivoPublico { s3Key: string; sha256: string; bytes: number; nombre: string; procedimiento: string; paginas?: number }
export function presentarRadicacion(r: ResultadoRadicacion) {
  return {
    expedienteId: r.expedienteId,
    cut: r.cut,
    numeroExpediente: r.numeroExpediente ?? r.cut,
    anioFiscal: r.anio,
    fechaEnvioReal: r.fechaEnvioReal,
    fechaRadicacionLegal: r.fechaRadicacionLegal,
    diferidoPorCorte: r.fueraDeHorario,
    totalFolios: r.totalFolios,
    qrSeguimientoUrl: r.cargoDigital.qrContenido,
    cargoDigital: r.cargoDigital,
    mensajeLegal: r.mensajeLegal,
    ...(r.fut ? { fut: r.fut } : {}),
    ...(r.notificacionCorreo ? { notificacionCorreo: r.notificacionCorreo } : {}),
    ...(r.categoriaProcedimiento ? { categoriaProcedimiento: r.categoriaProcedimiento } : {}),
    ...(r.areaDestinatariaNombre ? { areaDestinatariaNombre: r.areaDestinatariaNombre } : {}),
    ...(r.areaActualNombre ? { areaActualNombre: r.areaActualNombre } : {}),
    ...(r.etapaActual ? { etapaActual: r.etapaActual } : {}),
    ...(r.estadoExpediente ? { estadoExpediente: r.estadoExpediente } : {}),
    ...(r.proximaAccion ? { proximaAccion: r.proximaAccion } : {}),
    esUsuarioExterno: r.esUsuarioExterno ?? true,
    ...(r.recursoSolicitado ? { recursoSolicitado: r.recursoSolicitado } : {}),
    ...(r.fechaSolicitada ? { fechaSolicitada: r.fechaSolicitada } : {}),
    ...(r.horarioSolicitado ? { horarioSolicitado: r.horarioSolicitado } : {}),
    tokenSeguimiento: r.tokenSeguimiento,
    enlaceSeguro: r.enlaceSeguro,
  };
}

function esFilespecC2paBenigno(pdf: PDFDocument, filespecObj: PDFObject | undefined): boolean {
  const filespec = filespecObj ? pdf.context.lookup(filespecObj) : undefined;
  if (!(filespec instanceof PDFDict)) return false;

  // Bloquea cualquier clave activa dentro del Filespec
  for (const k of ['JS', 'JavaScript', 'AA', 'OpenAction', 'XFA']) {
    if (filespec.has(PDFName.of(k))) return false;
  }

  const afRel = pdf.context.lookup(filespec.get(PDFName.of('AFRelationship')));
  const esRelacionC2pa = afRel instanceof PDFName && afRel.decodeText() === 'C2PA_Manifest';

  const subtypeDirecto = pdf.context.lookup(filespec.get(PDFName.of('Subtype')));
  const esSubtypeDirectoC2pa =
    (subtypeDirecto instanceof PDFString && subtypeDirecto.decodeText().toLowerCase() === 'application/c2pa') ||
    (subtypeDirecto instanceof PDFName && subtypeDirecto.decodeText().toLowerCase() === 'application/c2pa');

  let esStreamC2pa = false;
  const efDict = pdf.context.lookup(filespec.get(PDFName.of('EF')));
  if (efDict instanceof PDFDict) {
    const streamObj = pdf.context.lookup(efDict.get(PDFName.of('F')) ?? efDict.get(PDFName.of('UF')));
    if (streamObj instanceof PDFRawStream) {
      const st = streamObj.dict.get(PDFName.of('Subtype'));
      if (st instanceof PDFName && st.decodeText().toLowerCase() === 'application/c2pa') {
        esStreamC2pa = true;
      }
    }
  }

  return esRelacionC2pa && (esSubtypeDirectoC2pa || esStreamC2pa);
}

function esEmbeddedFilesPermitido(pdf: PDFDocument, nodeObj: PDFObject | undefined, seen = new Set<PDFObject>(), depth = 0): boolean {
  if (depth > 30) return false;
  const node = nodeObj ? pdf.context.lookup(nodeObj) : undefined;
  if (!(node instanceof PDFDict)) return false;
  if (seen.has(node)) return true;
  seen.add(node);

  const names = pdf.context.lookup(node.get(PDFName.of('Names')));
  if (names !== undefined) {
    if (!(names instanceof PDFArray) || names.size() % 2 !== 0) return false;
    for (let i = 1; i < names.size(); i += 2) {
      if (!esFilespecC2paBenigno(pdf, names.get(i))) return false;
    }
  }

  const kids = pdf.context.lookup(node.get(PDFName.of('Kids')));
  if (kids !== undefined) {
    if (!(kids instanceof PDFArray)) return false;
    for (let i = 0; i < kids.size(); i++) {
      if (!esEmbeddedFilesPermitido(pdf, kids.get(i), seen, depth + 1)) return false;
    }
  }

  return true;
}

function esOpenActionBenigno(pdf: PDFDocument, openActionObj: PDFObject | undefined): boolean {
  const openAction = openActionObj ? pdf.context.lookup(openActionObj) : undefined;
  // Destino de vista explícito [pageRef /Fit | /XYZ ...] (Word, Chrome, Adobe, LibreOffice)
  if (openAction instanceof PDFArray) return true;
  // Acción interna /GoTo pura (sin scripts, sin encadenamiento /Next, sin URL externa)
  if (openAction instanceof PDFDict) {
    const s = pdf.context.lookup(openAction.get(PDFName.of('S')));
    const esGoTo = s instanceof PDFName && s.decodeText() === 'GoTo';
    const tieneClavesPeligrosas = ['JS', 'JavaScript', 'Next', 'F', 'URI', 'AA'].some((k) => openAction.has(PDFName.of(k)));
    return esGoTo && !tieneClavesPeligrosas;
  }
  return false;
}

export async function validarPdfPublico(bytes: Buffer): Promise<number> {
  const analisis = await analizarPdfBuffer(bytes);
  try {
    const pdf = await PDFDocument.load(bytes, { ignoreEncryption: false });
    const visited = new Set<PDFObject>();
    const inspect = (object: PDFObject, depth = 0): void => {
      if (depth > 100) throw new Error('PDF_DEPTH');
      if (visited.has(object)) return;
      visited.add(object);
      if (object instanceof PDFArray) { for (let i = 0; i < object.size(); i++) inspect(object.get(i), depth + 1); return; }
      if (!(object instanceof PDFDict)) return;
      for (const key of ['JS', 'JavaScript', 'AA', 'XFA']) {
        if (object.has(PDFName.of(key))) throw new Error('PDF_ACTIVE_CONTENT');
      }
      if (object.has(PDFName.of('EmbeddedFiles'))) {
        // Permite exclusivamente árboles vacíos o manifiestos de procedencia C2PA Content Credentials
        // (application/c2pa, no ejecutables) incrustados automáticamente por Adobe/Canva/cámaras modernas.
        // Cualquier otro adjunto incrustado sigue rechazado.
        if (!esEmbeddedFilesPermitido(pdf, object.get(PDFName.of('EmbeddedFiles')))) {
          throw new Error('PDF_ACTIVE_CONTENT');
        }
      }
      if (object.has(PDFName.of('OpenAction'))) {
        if (!esOpenActionBenigno(pdf, object.get(PDFName.of('OpenAction')))) {
          throw new Error('PDF_ACTIVE_CONTENT');
        }
      }
      const action = object.get(PDFName.of('S'));
      if (action instanceof PDFName && ['JavaScript', 'Launch', 'SubmitForm', 'ImportData', 'GoToR', 'GoToE', 'RichMediaExecute'].includes(action.decodeText())) {
        throw new Error('PDF_ACTIVE_CONTENT');
      }
      for (const [, value] of object.entries()) inspect(value, depth + 1);
    };
    for (const [, object] of pdf.context.enumerateIndirectObjects()) inspect(object);
  } catch (e) {
    if (e instanceof ValidationError) throw e;
    throw new ValidationError({ invalidParams: [{ name: 'archivo', reason: 'El PDF contiene acciones activas, scripts o adjuntos no admitidos.' }] });
  }
  return analisis.paginas;
}

export function crearRouterRadicacionPublica(pool: Pool, store: PublicSubmissionStore = new RedisPublicSubmissionStore(),
  service = new RadicacionVirtualService(pool)): Router {
  const router = Router();
  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // No cookies/ambient identity: the random capability is required in a custom
    // header. Reject browser cross-origin writes, including simple HTML forms.
    const origin = req.get('origin');
    // A configured frontend can be cross-site (localhost -> 127.0.0.1).
    // Trust the explicit CORS origin policy, never Sec-Fetch-Site alone. Without
    // Origin, cross-site browser writes remain forbidden. No cookies are used.
    if (req.method !== 'GET' && (!origenPermitido(origin) || (!origin && req.get('sec-fetch-site') === 'cross-site'))) {
      throw new ForbiddenError({ detail: 'El origen del formulario no está autorizado para la carga pública.' });
    }
    if (req.method === 'POST' && req.path !== '/carga' && !req.is('application/json')) throw new AppError({ status: 415, code: 'PUBLIC_JSON_REQUIRED', message: 'Se requiere JSON.' });
    setUsuarioId(null);
    next();
  });
  const ipHash = (req: Request) => publicHash(resolverIpCliente(req));
  async function limitar(req: Request, scope: string, max: number, ttl: number) {
    if (!await store.cuota(`${scope}:${ipHash(req)}`, max, ttl)) throw new AppError({ status: 429, code: 'PUBLIC_RATE_LIMIT', message: 'Se alcanzó el límite temporal de solicitudes. Espere antes de volver a intentarlo.' });
  }
  function tokenHash(req: Request) {
    const token = req.get('X-SIGD-Public-Session');
    if (!token || !/^[0-9a-f]{64}$/.test(token)) throw new ForbiddenError({ detail: 'La sesión del formulario no es válida. Inicie una nueva solicitud.' });
    return publicHash(token);
  }
  async function sesion(req: Request, res: Response) {
    const hash = tokenHash(req);
    const value = await store.leer(`session:${hash}`);
    if (!value || JSON.parse(value).ip !== ipHash(req)) throw new AppError({ status: 410, code: 'PUBLIC_SESSION_EXPIRED', message: 'El formulario ha vencido. Inicie una nueva solicitud y vuelva a adjuntar sus documentos.' });
    res.locals.publicHash = hash;
    return hash;
  }
  router.post('/reto', async (req, res) => {
    await limitar(req, 'challenge', 30, 3600);
    const id = randomUUID(), challenge = randomBytes(24).toString('hex');
    await store.guardar(`challenge:${id}`, JSON.stringify({ challenge, ip: ipHash(req) }), 120);
    res.json({ id, challenge, prefix: '000', expiresIn: 120 });
  });
  router.post('/sesion', async (req, res) => {
    await limitar(req, 'session', 30, 3600);
    const data = z.object({ id: z.string().uuid(), nonce: z.number().int().nonnegative().max(10_000_000) }).strict().parse(req.body);
    const challenge = await store.leer(`challenge:${data.id}`);
    if (!challenge) throw new ForbiddenError();
    const parsed = JSON.parse(challenge) as { challenge: string; ip: string };
    if (parsed.ip !== ipHash(req) || !publicHash(`${parsed.challenge}:${data.nonce}`).startsWith('000') || !await store.consumir(`challenge:${data.id}`)) throw new ForbiddenError();
    const token = randomBytes(32).toString('hex');
    await store.guardar(`session:${publicHash(token)}`, JSON.stringify({ ip: ipHash(req) }), TTL);
    res.status(201).json({ token, expiresIn: TTL });
  });
  router.get('/procedimientos', async (req, res) => {
    await limitar(req, 'catalog', 60, 60);
    const tipos = await pool.query<{ id: string; codigo: string; denominacion: string; descripcion: string | null }>(
      'SELECT tipo_tramite_id AS id,codigo,denominacion,descripcion FROM sigd_doc.tipo_tramite_tupa WHERE vigente=TRUE ORDER BY codigo');
    const demo = await omitirPagoDemo(pool);
    const publica=await ordenesPublicasInstaladas(pool);
    res.json(await Promise.all(tipos.rows.map(async t => {
      const condicionRaw = await consultarCondicionFinanciera(pool, t.id);
      const clasif = obtenerClasificacionProcedimiento(t.codigo);
      const condicion =
        condicionRaw === 'PENDIENTE_VALIDACION' && clasif?.esTarifaVariable
          ? 'TARIFA_VARIABLE' as const
          : condicionRaw;
      const adm = admisibilidadPublica(t.descripcion, demo, demo ? undefined : condicion);
      const motivoFinal = clasif?.requiereDisponibilidad && !demo
        ? 'Registre su solicitud; el área responsable verificará disponibilidad antes de habilitar el pago.'
        : adm.motivo;
      return {
        ...t,
        ...adm,
        motivo: motivoFinal,
        condicionFinanciera: condicion,
        ...(publica
          ? {
              ordenPublicaDisponible: true,
              condicionFinanciera: condicion,
              ...(condicion === 'SUJETO_PAGO' && !clasif?.requiereDisponibilidad
                ? { habilitado: true, motivo: 'Registre su solicitud; la orden para caja se genera después del CUT.' }
                : {}),
              ...(condicion === 'TARIFA_VARIABLE'
                ? { habilitado: true, motivo: clasif?.notaTarifaVariable ?? adm.motivo }
                : {}),
            }
          : {}),
      };
    })));
  });
  router.get('/programas-estudio', async (req, res) => {
    await limitar(req, 'catalog', 60, 60);
    const rows = (await pool.query<{
      programa_id: string;
      codigo: string;
      nombre: string;
      area_coordinacion_id: string | null;
      area_coordinacion_codigo: string | null;
      area_coordinacion_nombre: string | null;
      codigo_historico: string | null;
    }>(`
      SELECT p.programa_id, p.codigo, p.nombre, 
             a.area_id as area_coordinacion_id, a.codigo as area_coordinacion_codigo, a.nombre as area_coordinacion_nombre,
             h.codigo_historico
      FROM sigd_org.programa_estudio p
      LEFT JOIN sigd_org.area a ON a.programa_id = p.programa_id AND a.vigente = TRUE
      LEFT JOIN sigd_org.programa_denominacion_historica h ON h.programa_id = p.programa_id AND h.vigente = TRUE
      WHERE p.vigente = TRUE
      ORDER BY p.codigo
    `)).rows;

    res.json(rows.map(r => ({
      programaId: r.programa_id,
      codigo: r.codigo === 'GAD' ? 'ADE' : r.codigo,
      codigoOficial: r.codigo,
      codigoHistorico: r.codigo_historico,
      nombre: r.nombre,
      areaCoordinacionId: r.area_coordinacion_id,
      areaCoordinacionCodigo: r.area_coordinacion_codigo,
      areaCoordinacionNombre: r.area_coordinacion_nombre,
    })));
  });

  const tesoreriaPublica=new TesoreriaPublica(new TesoreriaRepository(pool));
  router.post('/ordenes',async(req,res)=>{
    await limitar(req,'public-order',20,3600);const hash=await sesion(req,res);
    const d=ordenPublicaSchema.parse(req.body);
    if(!await store.cuota('public-order-session:'+hash,20,TTL))throw new AppError({status:429,code:'PUBLIC_RATE_LIMIT',message:'Límite de órdenes del formulario alcanzado.'});
    res.status(201).json(await tesoreriaPublica.crear(hash,d));
  });
  router.get('/ordenes/:id',async(req,res)=>{
    await limitar(req,'public-order-read',60,60);const hash=await sesion(req,res);
    res.json(await tesoreriaPublica.consultar(z.string().uuid().parse(req.params.id),hash));
  });
  router.get('/ordenes/:id/recibo',async(req,res)=>{
    await limitar(req,'public-receipt',30,60);const hash=await sesion(req,res),id=z.string().uuid().parse(req.params.id);
    await tesoreriaPublica.consultar(id,hash);
    const d=(await pool.query(`SELECT d.* FROM sigd_tes.documento d JOIN sigd_tes.pago p ON p.documento_id=d.id
      WHERE p.orden_id=$1 AND p.estado='VERIFICADO' ORDER BY p.numero_recibo DESC NULLS LAST,p.creado_en DESC,p.id DESC LIMIT 1`,[id])).rows[0];
    if(!d)throw new AppError({status:404,code:'PUBLIC_RECEIPT_NOT_FOUND',message:'Todavía no existe un recibo de caja verificado.'});
    res.json({url:generarUrlPresigned(d.clave,{...obtenerConfiguracionS3(),bucket:d.bucket},{metodo:'GET',expiraSegundos:60}),sha256:d.sha256,nombre:d.nombre});
  });
  router.get('/ordenes/:id/recibos',async(req,res)=>{
    await limitar(req,'public-receipts',30,60);const hash=await sesion(req,res),id=z.string().uuid().parse(req.params.id);
    await tesoreriaPublica.consultar(id,hash);
    const rows=(await pool.query(`SELECT p.id,p.numero_recibo,p.referencia,p.fecha_operacion,p.importe_aplicado::text importe,
      d.clave,d.bucket,d.sha256,d.nombre FROM sigd_tes.pago p JOIN sigd_tes.documento d ON d.id=p.documento_id
      WHERE p.orden_id=$1 AND p.estado='VERIFICADO' ORDER BY p.numero_recibo,p.creado_en,p.id`,[id])).rows;
    res.json({items:rows.map(d=>({id:d.id,numeroRecibo:d.numero_recibo,referencia:d.referencia,fechaOperacion:d.fecha_operacion,
      importe:d.importe,nombre:d.nombre,sha256:d.sha256,url:generarUrlPresigned(d.clave,{...obtenerConfiguracionS3(),bucket:d.bucket},{metodo:'GET',expiraSegundos:60})}))});
  });
  router.post('/carga', async (req, res, next) => {
    await limitar(req, 'upload', 30, 3600);
    await sesion(req, res);
    const procedimiento = z.string().uuid().parse(req.get('X-SIGD-Tupa'));
    const catalogo = await pool.query<{ descripcion: string | null; codigo?: string | null }>(
      'SELECT descripcion, codigo FROM sigd_doc.tipo_tramite_tupa WHERE tipo_tramite_id=$1::uuid AND vigente=TRUE', [procedimiento]);
    const demo = await omitirPagoDemo(pool);
    const condRaw = await consultarCondicionFinanciera(pool, procedimiento);
    const condEfectiva =
      condRaw === 'PENDIENTE_VALIDACION' && catalogo.rows[0]?.codigo && esProcedimientoTarifaVariable(catalogo.rows[0].codigo)
        ? 'TARIFA_VARIABLE' as const
        : condRaw;
    const policy = admisibilidadPublica(catalogo.rows[0]?.descripcion ?? null, demo, demo ? undefined : condEfectiva);
    const aceptaOrden = await ordenesPublicasInstaladas(pool) && condEfectiva === 'SUJETO_PAGO';
    if (!catalogo.rows[0] || (!policy.habilitado && !aceptaOrden)) throw new AppError({ status: 422, code: 'PUBLIC_PAYMENT_UNAVAILABLE', message: policy.motivo });
    res.locals.publicProcedure = procedimiento;
    const completed = await pool.query('SELECT 1 FROM sigd_tra.radicacion_publica WHERE sesion_hash=$1 AND respuesta IS NOT NULL', [res.locals.publicHash]);
    if (completed.rows.length) throw new AppError({ status: 409, code: 'PUBLIC_FORM_COMPLETED', message: 'Tu solicitud ya fue registrada. Inicia una nueva solicitud si deseas presentar otro trámite.' });
    const contentTypeRecibido = (req.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    const mimesPublicosPermitidos = new Set(['application/pdf', 'image/jpeg', 'image/png']);
    if (!mimesPublicosPermitidos.has(contentTypeRecibido)) {
      throw new AppError({ status: 415, code: 'PUBLIC_FORMAT_UNSUPPORTED', message: 'El archivo seleccionado no tiene un formato permitido. Usa PDF, JPG, JPEG o PNG.' });
    }
    res.locals.publicContentType = contentTypeRecibido;
    next();
  }, raw({ type: ['application/pdf', 'image/jpeg', 'image/png'], limit: 20 * 1024 * 1024 }), async (req, res) => {
    const bytes = req.body as Buffer;
    if (!Buffer.isBuffer(bytes) || bytes.length === 0) throw new ValidationError({ invalidParams: [{ name: 'archivo', reason: 'El archivo seleccionado está vacío.' }] });
    const hash = res.locals.publicHash as string;
    const contentType = (res.locals.publicContentType as string) || 'application/pdf';
    let decoded: string;
    try { decoded = decodeURIComponent(req.get('X-SIGD-File-Name') ?? ''); }
    catch { throw new ValidationError({ invalidParams: [{ name: 'archivo', reason: 'El nombre del archivo no es válido.' }] }); }
    const nombre = z.string().min(5).max(255).regex(/^[^\\/]+\.(pdf|jpe?g|png)$/i).refine(n => !n.includes('..')).parse(decoded);
    const ext = nombre.split('.').pop()!.toLowerCase();
    const mimeCoincideExt =
      (contentType === 'application/pdf' && ext === 'pdf') ||
      (contentType === 'image/jpeg' && (ext === 'jpg' || ext === 'jpeg')) ||
      (contentType === 'image/png' && ext === 'png');
    if (!mimeCoincideExt) {
      throw new ValidationError({ invalidParams: [{ name: 'archivo', reason: 'La extensión del archivo no coincide con su tipo real. Usa PDF, JPG, JPEG o PNG.' }] });
    }
    if (!await store.cuota(`files:${hash}`, 8, TTL) || !await store.cuota(`bytes:${hash}`, 50 * 1024 * 1024, TTL, bytes.length)) {
      throw new AppError({ status: 413, code: 'PUBLIC_UPLOAD_LIMIT', message: 'Se superó el máximo de 8 archivos o 50 MB por solicitud. Elimina un archivo o inicia una nueva solicitud.' });
    }
    let paginas = 1;
    if (contentType === 'application/pdf') {
      paginas = await validarPdfPublico(bytes);
    } else if (contentType === 'image/jpeg') {
      if (bytes.length < 3 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
        throw new ValidationError({ invalidParams: [{ name: 'archivo', reason: 'El archivo JPG/JPEG está dañado o no es una imagen válida.' }] });
      }
    } else if (contentType === 'image/png') {
      if (
        bytes.length < 8 ||
        bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47 ||
        bytes[4] !== 0x0d || bytes[5] !== 0x0a || bytes[6] !== 0x1a || bytes[7] !== 0x0a
      ) {
        throw new ValidationError({ invalidParams: [{ name: 'archivo', reason: 'El archivo PNG está dañado o no es una imagen válida.' }] });
      }
    }
    const config = obtenerConfiguracionS3();
    const key = `expedientes/${new Date().getFullYear()}/${randomUUID()}.${ext}`;
    const url = generarUrlPresigned(key, config, { metodo: 'PUT', contentType, expiraSegundos: 60 });
    const put = await fetch(url, { method: 'PUT', headers: { 'Content-Type': contentType }, body: new Uint8Array(bytes), signal: AbortSignal.timeout(20000) });
    await put.body?.cancel();
    if (!put.ok) throw new AppError({ status: 503, code: 'PUBLIC_STORAGE_UNAVAILABLE', message: 'No se pudo almacenar el documento en este momento. Intenta nuevamente.' });
    const archivo: ArchivoPublico = { s3Key: key, sha256: publicHash(bytes), bytes: bytes.length, nombre, procedimiento: res.locals.publicProcedure as string, paginas };
    await store.guardar(`file:${hash}:${publicHash(key)}`, JSON.stringify(archivo), TTL);
    res.status(201).json({ s3Key: key, sha256: archivo.sha256, tamanoBytes: bytes.length, paginas });
  });
  router.post('/radicar', async (req, res) => {
    await limitar(req, 'submit', 30, 3600);
    const hash = await sesion(req, res);
    const datos = radicacionPublicaSchema.parse(req.body);
    if (!await store.cuota(`identity:${publicHash(datos.tipoDocumento + ':' + datos.numeroDocumento)}`, 20, 86400)) throw new AppError({ status: 429, code: 'PUBLIC_RATE_LIMIT', message: 'Se alcanzó el límite temporal de envíos. Consulte con Mesa de Partes.' });
    for (const doc of datos.documentos) {
      const raw = await store.leer(`file:${hash}:${publicHash(doc.storagePath ?? '')}`);
      const issued = raw ? JSON.parse(raw) as ArchivoPublico : null;
      if (!issued || issued.procedimiento !== datos.idTipoTramiteTupa || issued.s3Key !== doc.storagePath || issued.sha256 !== doc.hashSha256.toLowerCase() || issued.bytes !== doc.tamanoBytes || issued.nombre !== doc.nombreArchivo) throw new ForbiddenError({ detail: 'Los documentos no corresponden a este formulario y procedimiento. Vuelva a cargarlos.' });
    }
    const radicacion=await service.radicarPublico(datos, hash);
    res.status(201).json({...presentarRadicacion(radicacion),tesoreria:radicacion.tesoreria??(await intentarOrdenPosterior(pool,radicacion.expedienteId,{sesionHash:hash}))});
  });
  router.post('/expedientes/:id/orden-pago',async(req,res)=>{
    await limitar(req,'post-cut-order',20,3600);const hash=await sesion(req,res);
    const id=z.string().uuid().parse(req.params.id);
    const datos=z.object({cantidad:z.number().int().min(1).max(10000).optional()}).strict().parse(req.body);
    res.json(await generarOrdenPosterior(pool,id,{sesionHash:hash},datos.cantidad));
  });
  router.get('/expedientes/:id/orden-pago/pdf', async (req: Request, res: Response) => {
    if (!tieneCredencialDescargaPresente(req)) {
      throw new ForbiddenError({
        message: 'Se requiere el token seguro de seguimiento, la sesión de radicación o una cuenta autorizada para acceder a este documento privado.',
      });
    }
    const rawId = String(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id).trim();
    const orden = (await pool.query(
      `SELECT o.*, persona.id_documento documento_solicitante,
              COALESCE(pn.nombre_completo, pj.razon_social) nombre_solicitante,
              t.codigo procedimiento_codigo, t.denominacion procedimiento_nombre,
              COALESCE(e.codigo_expediente, te.codigo_expediente) cut,
              COALESCE(e.expediente_id, te.expediente_id) expediente_id,
              COALESCE(te.solicitante_id, e.solicitante_id) exp_solicitante_id,
              h.fecha_vencimiento_pago
       FROM sigd_tes.orden_pago o
       LEFT JOIN sigd_tes.aplicacion_pago a ON a.orden_id = o.id
       LEFT JOIN sigd_auth.persona persona ON persona.id_persona = o.persona_id
       LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = o.persona_id
       LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = o.persona_id
       LEFT JOIN sigd_doc.expediente e ON (e.expediente_id = a.expediente_id OR e.expediente_id = o.clave_solicitud)
       LEFT JOIN sigd_tra.expediente te ON (te.expediente_id = a.expediente_id OR te.expediente_id = o.clave_solicitud)
       LEFT JOIN sigd_tra.expediente_habilitacion h ON h.expediente_id = COALESCE(e.expediente_id, te.expediente_id)
       JOIN sigd_doc.tipo_tramite_tupa t ON t.tipo_tramite_id = o.tipo_tramite_id
       WHERE a.expediente_id::text = $1 OR o.clave_solicitud::text = $1 OR o.id::text = $1 OR o.codigo = $1
          OR e.codigo_expediente = $1 OR te.codigo_expediente = $1
       ORDER BY o.creado_en DESC, o.id DESC
       LIMIT 1`,
      [rawId]
    )).rows[0];

    if (!orden) {
      const cutCand = /^EXP-\d{4}-\d{6}$/i.test(rawId) ? rawId.toUpperCase() : '';
      const expCand = z.string().uuid().safeParse(rawId).success ? rawId : undefined;
      await exigirAutorizacionDescargaDocumento(req, pool, cutCand, expCand);
      throw new NotFoundError({ detail: 'No se encontró la orden de pago para este expediente.' });
    }

    if (orden.exp_solicitante_id && orden.persona_id && orden.exp_solicitante_id !== orden.persona_id) {
      throw new ForbiddenError({ detail: 'La orden de pago no corresponde al solicitante del expediente.' });
    }

    // Protección de seguridad estricta: verificar autorización y correspondencia
    await exigirAutorizacionDescargaDocumento(req, pool, orden.cut ?? '', orden.expediente_id ?? undefined, {
      ordenId: orden.id,
      ordenPersonaId: orden.persona_id,
      ordenCiudadanoId: orden.ciudadano_id,
      sesionPublicaHash: orden.sesion_publica_hash,
    });

    const { generarBytesOrdenPagoPdf, normalizarCodigoOrdenPag } = await import('../tesoreria/ordenPagoPdf.service.js');
    const nombrePdf = `${normalizarCodigoOrdenPag(orden.codigo, orden.cut)}.pdf`;
    const bytesUint8 = await generarBytesOrdenPagoPdf({
      ordenId: orden.id,
      codigoOrden: orden.codigo,
      cut: orden.cut ?? 'EXP-PENDIENTE',
      concepto: orden.concepto,
      procedimiento: `${orden.procedimiento_codigo} · ${orden.procedimiento_nombre}`,
      solicitanteNombre: orden.nombre_solicitante ?? 'Ciudadano Administrado',
      solicitanteDocumento: orden.documento_solicitante ?? '',
      importe: String(orden.importe),
      moneda: orden.moneda ?? 'PEN',
      fechaEmision: orden.creado_en,
      fechaVencimiento: orden.fecha_vencimiento_pago ?? new Date(new Date(orden.creado_en).getTime() + 15 * 24 * 3600 * 1000),
      estado: 'PENDIENTE',
    });

    const bytes = Buffer.from(bytesUint8);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${nombrePdf}"`);
    res.setHeader('Content-Length', bytes.length);
    res.end(bytes);
  });
  const pasarelaService = new PasarelaPagoService(pool);
  router.post('/pasarela/iniciar', async (req: Request, res: Response) => {
    pasarelaService.exigirPasarelaHabilitada();
    await limitar(req, 'pasarela-init', 30, 3600);
    const datos = iniciarPasarelaSchema.parse(req.body);
    res.json(await pasarelaService.iniciar(datos));
  });
  router.post('/pasarela/procesar', async (req: Request, res: Response) => {
    pasarelaService.exigirPasarelaHabilitada();
    await limitar(req, 'pasarela-pay', 15, 3600);
    const datos = procesarPagoPasarelaSchema.parse(req.body);
    res.json(await pasarelaService.procesar(datos));
  });
  router.get('/expedientes/:cut/comprobante/pdf', async (req: Request, res: Response) => {
    const cutParam = Array.isArray(req.params.cut) ? req.params.cut[0] : req.params.cut;
    const cut = String(cutParam ?? '').trim().toUpperCase();

    // Protección de seguridad estricta: verificar autorización para descargar comprobante privado
    await exigirAutorizacionDescargaDocumento(req, pool, cut);

    const datosComprobante = await obtenerDatosComprobantePago(pool, cut);
    if (!datosComprobante) {
      throw new NotFoundError({ detail: 'No se encontró un comprobante de pago oficial verificado para este expediente.' });
    }

    let bytes: Buffer;
    try {
      const bytesUint8 = await generarBytesComprobantePagoPdf(datosComprobante);
      bytes = Buffer.from(bytesUint8);
    } catch (errPdf) {
      console.warn('[RadicacionPublica] Advertencia al generar comprobante PDF, usando repositorio:', errPdf);
      if (datosComprobante.claveS3 && datosComprobante.bucketS3) {
        const configS3 = obtenerConfiguracionS3();
        const urlPresigned = generarUrlPresigned(datosComprobante.claveS3, { ...configS3, bucket: datosComprobante.bucketS3 }, { metodo: 'GET', expiraSegundos: 120 });
        const s3Resp = await fetch(urlPresigned);
        if (!s3Resp.ok) {
          throw new AppError({ status: 503, code: 'STORAGE_UNAVAILABLE', message: 'No se pudo obtener el PDF del comprobante desde el repositorio.' });
        }
        bytes = Buffer.from(await s3Resp.arrayBuffer());
      } else {
        throw new AppError({ status: 500, code: 'PDF_GENERATION_FAILED', message: 'No se pudo generar el comprobante de pago oficial en PDF.' });
      }
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="Recibo_Oficial_${cut}.pdf"`);
    res.setHeader('Content-Length', bytes.length);
    res.end(bytes);
  });
  router.get('/declaracion-veracidad', async (req, res) => {
    await limitar(req, 'catalog', 120, 60);
    res.json(obtenerDeclaracionVeracidadVigente());
  });

  router.post('/verificar-identidad', async (req, res) => {
    await limitar(req, 'identity-check', 30, 3600);
    const hash = await sesion(req, res);
    if (!await store.cuota(`idcheck:${hash}`, 25, TTL)) {
      throw new AppError({
        status: 429,
        code: 'PUBLIC_RATE_LIMIT',
        message: 'Se alcanzó el límite temporal de verificaciones. Inténtalo más tarde.',
      });
    }
    const schema = z.object({
      tipoDocumento: z.enum(['DNI', 'CE']),
      numeroDocumento: z.string().trim().min(6).max(12),
      nombres: z.string().trim().min(2).max(120),
      apellidos: z.string().trim().min(2).max(120),
    }).strict();
    const datos = schema.parse(req.body);
    const numeroValido = datos.tipoDocumento === 'DNI'
      ? /^\d{8}$/.test(datos.numeroDocumento)
      : /^[A-Za-z0-9]{6,12}$/.test(datos.numeroDocumento);
    if (!numeroValido) {
      throw new ValidationError({
        invalidParams: [{ name: 'numeroDocumento', reason: 'Documento de identidad inválido.' }],
      });
    }
    const nombreSolicitante = `${datos.nombres} ${datos.apellidos}`.trim().replace(/\s+/g, ' ');
    const resultado = await service.verificarIdentidadDeclarada({
      tipoDocumento: datos.tipoDocumento,
      numeroDocumento: datos.numeroDocumento,
      nombres: datos.nombres,
      apellidos: datos.apellidos,
      nombreSolicitante,
    });
    res.json({
      requiereVerificacion: resultado.requiereVerificacion,
      ...(resultado.requiereVerificacion
        ? {
            code: 'VERIFICACION_IDENTIDAD_REQUERIDA',
            message: resultado.message,
            detail: resultado.detail,
          }
        : {}),
    });
  });

  // Atención de incidencias de identidad y recuperación de acceso (sin crear cuenta duplicada ni TUPA pagado)
  router.post('/incidencia-identidad', async (req, res) => {
    await limitar(req, 'identity-incident', 10, 3600);
    const schema = z.object({
      tipoIncidencia: z.enum([
        'IDENTIDAD_NO_RECONOCIDA',
        'RECUPERACION_ACCESO',
        'DATOS_DESACTUALIZADOS',
        'CONFLICTO_CONTACTO',
      ]),
      tipoDocumento: z.enum(['DNI', 'CE', 'RUC']).default('DNI'),
      numeroDocumento: z.string().trim().min(6).max(20),
      nombresDeclarados: z.string().trim().min(3).max(160),
      correoContacto: z.string().trim().toLowerCase().email().max(160),
      telefonoContacto: z.string().trim().max(30).optional().nullable(),
      descripcion: z.string().trim().min(10, 'Describe brevemente tu dificultad para poder ayudarte.').max(1500),
    }).strict();

    const datos = schema.parse(req.body);
    const tabla = await pool.query<{ existe: string | null }>(
      `SELECT to_regclass('sigd_auth.incidencia_identidad')::text AS existe`,
    );
    const sufijo = randomBytes(3).toString('hex').toUpperCase();
    const codigoIncidencia = `INC-${new Date().getFullYear()}-${sufijo}`;

    if (tabla.rows[0]?.existe) {
      await pool.query(
        `INSERT INTO sigd_auth.incidencia_identidad
           (codigo_incidencia, tipo_incidencia, tipo_documento, numero_documento,
            nombres_declarados, correo_contacto, telefono_contacto, descripcion, ip_hash)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          codigoIncidencia,
          datos.tipoIncidencia,
          datos.tipoDocumento,
          datos.numeroDocumento,
          datos.nombresDeclarados,
          datos.correoContacto,
          datos.telefonoContacto?.trim() || null,
          datos.descripcion,
          ipHash(req),
        ],
      );
    }

    res.status(201).json({
      codigoIncidencia,
      estado: 'PENDIENTE',
      mensaje:
        'Registramos tu solicitud de verificación y atención de identidad. Nuestro equipo institucional revisará tu caso y se comunicará contigo por el correo o teléfono indicado (sin generar costo ni trámites adicionales).',
    });
  });

  router.get('/procedimientos/:id/campos-fut', async (req, res) => {
    await limitar(req, 'catalog', 120, 60);
    const id = z.string().uuid().parse(req.params.id);
    const fila = await pool.query<{
      codigo: string;
      denominacion: string;
      tupa_fuente: Record<string, unknown> | null;
    }>(
      `SELECT codigo, denominacion, tupa_fuente
         FROM sigd_doc.tipo_tramite_tupa
        WHERE tipo_tramite_id = $1::uuid AND vigente = TRUE
        LIMIT 1`,
      [id],
    );
    if (!fila.rows[0]) {
      throw new NotFoundError({ detail: 'No se encontró el procedimiento TUPA solicitado.' });
    }
    const t = fila.rows[0];
    const rubro = t.tupa_fuente && typeof t.tupa_fuente.rubro === 'string' ? t.tupa_fuente.rubro : null;
    const def = resolverCamposParticularesTupa(t.codigo, t.denominacion, rubro ?? undefined);
    res.json({
      procedimientoId: id,
      codigo: def.codigo,
      denominacion: def.nombre,
      rubro: def.rubro,
      campos: def.camposParticulares,
    });
  });

  router.get('/expedientes/:id/fut', async (req: Request, res: Response) => {
    if (!tieneCredencialDescargaPresente(req)) {
      throw new ForbiddenError({
        message: 'Se requiere el token seguro de seguimiento, la sesión de radicación o una cuenta autorizada para consultar el FUT.',
      });
    }
    const rawId = String(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id).trim();
    const registro = await obtenerFutYEnviosPorExpedienteOCut(pool, rawId);
    if (!registro) {
      const cutCand = /^EXP-\d{4}-\d{6}$/i.test(rawId) ? rawId.toUpperCase() : '';
      const expCand = z.string().uuid().safeParse(rawId).success ? rawId : undefined;
      await exigirAutorizacionDescargaDocumento(req, pool, cutCand, expCand);
      throw new NotFoundError({ detail: 'No se encontró el FUT automático generado para este expediente.' });
    }
    await exigirAutorizacionDescargaDocumento(req, pool, registro.fut.cut, registro.fut.expedienteId);
    res.json(registro);
  });

  router.get('/expedientes/:id/fut/pdf', async (req: Request, res: Response) => {
    if (!tieneCredencialDescargaPresente(req)) {
      throw new ForbiddenError({
        message: 'Se requiere el token seguro de seguimiento, la sesión de radicación o una cuenta autorizada para descargar el FUT.',
      });
    }
    const rawId = String(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id).trim();
    const registro = await obtenerFutYEnviosPorExpedienteOCut(pool, rawId);
    if (!registro) {
      const cutCand = /^EXP-\d{4}-\d{6}$/i.test(rawId) ? rawId.toUpperCase() : '';
      const expCand = z.string().uuid().safeParse(rawId).success ? rawId : undefined;
      await exigirAutorizacionDescargaDocumento(req, pool, cutCand, expCand);
      throw new NotFoundError({ detail: 'No se encontró el FUT automático generado para este expediente.' });
    }
    await exigirAutorizacionDescargaDocumento(req, pool, registro.fut.cut, registro.fut.expedienteId);
    const pdf = await descargarBytesFutPersistido(pool, registro.fut.expedienteId);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${pdf.nombreArchivo}"`);
    res.setHeader('X-SIGD-FUT-SHA256', pdf.sha256Pdf);
    res.setHeader('Content-Length', pdf.bytes.length);
    res.end(pdf.bytes);
  });

  router.post('/expedientes/:id/fut/reenviar-correo', async (req: Request, res: Response) => {
    await limitar(req, 'fut-email-retry', 15, 3600);
    if (!tieneCredencialDescargaPresente(req)) {
      throw new ForbiddenError({
        message: 'Se requiere el token seguro de seguimiento, la sesión de radicación o una cuenta autorizada para reintentar el envío del FUT.',
      });
    }
    const rawId = String(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id).trim();
    const registro = await obtenerFutYEnviosPorExpedienteOCut(pool, rawId);
    if (!registro) {
      const cutCand = /^EXP-\d{4}-\d{6}$/i.test(rawId) ? rawId.toUpperCase() : '';
      const expCand = z.string().uuid().safeParse(rawId).success ? rawId : undefined;
      await exigirAutorizacionDescargaDocumento(req, pool, cutCand, expCand);
      throw new NotFoundError({ detail: 'No se encontró el FUT automático generado para este expediente.' });
    }
    const auth = await exigirAutorizacionDescargaDocumento(req, pool, registro.fut.cut, registro.fut.expedienteId);
    const envio = await enviarCorreoFutExpediente(pool, {
      expedienteId: registro.fut.expedienteId,
      solicitadoPorUsuarioId: auth.usuarioId ?? null,
    });
    res.status(200).json(envio);
  });

  // FASE 2 — Cargo de Recepción independiente (consulta, descarga PDF y reintento de correo)
  router.get('/expedientes/:id/cargo-recepcion', async (req: Request, res: Response) => {
    if (!tieneCredencialDescargaPresente(req)) {
      throw new ForbiddenError({
        message: 'Se requiere el token seguro de seguimiento, la sesión de radicación o una cuenta autorizada para consultar el Cargo de Recepción.',
      });
    }
    const rawId = String(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id).trim();
    const registro = await obtenerCargoRecepcionPorExpedienteOCut(pool, rawId);
    if (!registro) {
      const cutCand = /^EXP-\d{4}-\d{6}$/i.test(rawId) ? rawId.toUpperCase() : '';
      const expCand = z.string().uuid().safeParse(rawId).success ? rawId : undefined;
      await exigirAutorizacionDescargaDocumento(req, pool, cutCand, expCand);
      throw new NotFoundError({ detail: 'Este expediente aún no cuenta con un Cargo de Recepción formal de Mesa de Partes.' });
    }
    await exigirAutorizacionDescargaDocumento(req, pool, registro.cargo.cut, registro.cargo.expedienteId);
    res.json(registro);
  });

  router.get('/expedientes/:id/cargo-recepcion/pdf', async (req: Request, res: Response) => {
    if (!tieneCredencialDescargaPresente(req)) {
      throw new ForbiddenError({
        message: 'Se requiere el token seguro de seguimiento, la sesión de radicación o una cuenta autorizada para descargar el Cargo de Recepción.',
      });
    }
    const rawId = String(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id).trim();
    const registro = await obtenerCargoRecepcionPorExpedienteOCut(pool, rawId);
    if (!registro) {
      const cutCand = /^EXP-\d{4}-\d{6}$/i.test(rawId) ? rawId.toUpperCase() : '';
      const expCand = z.string().uuid().safeParse(rawId).success ? rawId : undefined;
      await exigirAutorizacionDescargaDocumento(req, pool, cutCand, expCand);
      throw new NotFoundError({ detail: 'Este expediente aún no cuenta con un Cargo de Recepción formal de Mesa de Partes.' });
    }
    await exigirAutorizacionDescargaDocumento(req, pool, registro.cargo.cut, registro.cargo.expedienteId);
    const pdf = await descargarBytesCargoRecepcionPersistido(pool, registro.cargo.expedienteId);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${pdf.nombreArchivo}"`);
    res.setHeader('X-SIGD-CARGO-SHA256', pdf.sha256Pdf);
    res.setHeader('Content-Length', pdf.bytes.length);
    res.end(pdf.bytes);
  });

  router.post('/expedientes/:id/cargo-recepcion/reenviar-correo', async (req: Request, res: Response) => {
    await limitar(req, 'cargo-email-retry', 15, 3600);
    if (!tieneCredencialDescargaPresente(req)) {
      throw new ForbiddenError({
        message: 'Se requiere el token seguro de seguimiento, la sesión de radicación o una cuenta autorizada.',
      });
    }
    const rawId = String(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id).trim();
    const registro = await obtenerCargoRecepcionPorExpedienteOCut(pool, rawId);
    if (!registro) {
      const cutCand = /^EXP-\d{4}-\d{6}$/i.test(rawId) ? rawId.toUpperCase() : '';
      const expCand = z.string().uuid().safeParse(rawId).success ? rawId : undefined;
      await exigirAutorizacionDescargaDocumento(req, pool, cutCand, expCand);
      throw new NotFoundError({ detail: 'Este expediente aún no cuenta con un Cargo de Recepción formal de Mesa de Partes.' });
    }
    const auth = await exigirAutorizacionDescargaDocumento(req, pool, registro.cargo.cut, registro.cargo.expedienteId);
    const envio = await enviarCorreoCargoRecepcion(pool, {
      expedienteId: registro.cargo.expedienteId,
      solicitadoPorUsuarioId: auth.usuarioId ?? null,
      esReintentoAutorizado: true,
    });
    res.status(200).json(envio ?? { enviado: false, estado: 'NO_CONFIGURADO', mensaje: 'El expediente no registra correo electrónico de solicitante.' });
  });

  router.get('/cargo', async (req, res) => {
    await limitar(req, 'receipt', 60, 3600);
    const result = await pool.query<{ respuesta: ResultadoRadicacion }>(
      'SELECT respuesta FROM sigd_tra.radicacion_publica WHERE sesion_hash=$1 AND respuesta IS NOT NULL', [tokenHash(req)]);
    if (!result.rows[0]) throw new AppError({ status: 404, code: 'PUBLIC_RECEIPT_NOT_FOUND', message: 'No se encontró un cargo para este formulario.' });
    const base = result.rows[0].respuesta;
    try {
      const futActual = await obtenerFutYEnviosPorExpedienteOCut(pool, base.expedienteId);
      if (futActual) {
        base.fut = base.fut ?? futActual.fut;
        if (futActual.enviosCorreo[0]) {
          base.notificacionCorreo = futActual.enviosCorreo[0];
        }
      }
    } catch {
      // No bloquear recuperación del cargo si la tabla FUT no está disponible en mocks
    }
    res.json(presentarRadicacion(base));
  });
  router.use((error: unknown, _req: Request, _res: Response, next: NextFunction) => {
    if (typeof error === 'object' && error !== null && 'type' in error && error.type === 'entity.too.large') {
      return next(new AppError({ status: 413, code: 'PUBLIC_FILE_TOO_LARGE', message: 'El PDF supera el máximo de 20 MiB.' }));
    }
    next(error);
  });
  return router;
}
