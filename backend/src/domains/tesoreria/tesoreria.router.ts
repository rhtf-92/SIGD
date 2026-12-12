import { TesoreriaEfectivo,aperturaCajaSchema,cierreCajaSchema,cobroEfectivoSchema } from './tesoreria.efectivo.js';
import { Router, raw } from 'express';
import { createHash, randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { z } from 'zod';
import { obtenerAutorizacionCuenta, tienePermisoGlobal } from '../../core/auth/auth.guard.js';
import { extraerTokenBearer, verificarTokenAcceso } from '../../core/auth/jwt.service.js';
import { setUsuarioId } from '../../shared/request-context/request-context.js';
import { obtenerConfiguracionS3 } from '../../config/s3.config.js';
import { generarUrlPresigned } from '../../core/storage/s3-storage.service.js';
import { analizarPdfBuffer } from '../tramicore/pdfFoliacion.js';
import { TesoreriaRepository } from './tesoreria.repository.js';
import { TesoreriaService, exigir, type ActorTesoreria } from './tesoreria.service.js';
import { PagoAdicionalService } from './pagoAdicional.service.js';
import { generarConstanciaRegistro } from './tesoreria.constancia.js';
import { generarBytesOrdenPagoPdf, normalizarCodigoOrdenPag } from './ordenPagoPdf.service.js';
import { obtenerDatosComprobantePago, generarBytesComprobantePagoPdf } from './comprobantePagoPdf.service.js';
import { PasarelaPagoService, iniciarPasarelaSchema, procesarPagoPasarelaSchema } from './pasarelaPago.service.js';
import { fallo, permisosM10ParaRoles,anexoHistorial } from './tesoreria.rules.js';
import { exigirAutorizacionDescargaDocumento } from '../tramicore/autorizacionDescarga.helper.js';
import {
  listarCatalogoPagosDirectosCaja,
  listarPagosDirectosRecientes,
  registrarEntregaPagoDirecto,
  registrarOrdenPagoDirectoCaja,
} from './pagosDirectosCaja.service.js';
import { tarifaSchema, ordenSchema, pagoSchema, revisionPagoSchema, devolucionSchema, revisionDevolucionSchema, busquedaSchema, periodoSchema,subsanacionSchema } from './tesoreria.schemas.js';

export function crearRouterTesoreria(pool:Pool):Router{
 const router=Router(),repo=new TesoreriaRepository(pool),service=new TesoreriaService(repo),pagoAdicional=new PagoAdicionalService(repo);
 const pasarelaService = new PasarelaPagoService(pool);

 // Endpoints de Pasarela de Pago Online (Bloqueados por política institucional salvo test opt-in)
 router.post('/pasarela/iniciar', async (req, res) => {
   pasarelaService.exigirPasarelaHabilitada();
   const datos = iniciarPasarelaSchema.parse(req.body);
   res.json(await pasarelaService.iniciar(datos));
 });
 router.post('/pasarela/procesar', async (req, res) => {
   pasarelaService.exigirPasarelaHabilitada();
   const token = extraerTokenBearer(req.get('authorization'));
   let usuarioId: string | undefined;
   if (token) {
     try { usuarioId = z.string().uuid().parse(verificarTokenAcceso(token).sub); } catch {}
   }
   const datos = procesarPagoPasarelaSchema.parse(req.body);
   res.json(await pasarelaService.procesar(datos, usuarioId));
 });
  async function responderComprobantePdf(
    req: import('express').Request,
    res: import('express').Response,
    datosComprobante: NonNullable<Awaited<ReturnType<typeof obtenerDatosComprobantePago>>>,
    nombreEtiqueta: string,
  ): Promise<void> {
    const formato = String(req.query.formato ?? '80mm').toLowerCase() === 'original' ? 'original' : '80mm';
    const descargar = req.query.descargar === '1' || req.query.descargar === 'true';
    const reimpresion = req.query.reimpresion === '1' || req.query.reimpresion === 'true';

    let bytes: Buffer | null = null;
    let formatoEntregado: '80mm' | 'original' = formato;

    if (formato === 'original' && datosComprobante.claveS3 && datosComprobante.bucketS3) {
      try {
        const configS3 = obtenerConfiguracionS3();
        const urlPresigned = generarUrlPresigned(
          datosComprobante.claveS3,
          { ...configS3, bucket: datosComprobante.bucketS3 },
          { metodo: 'GET', expiraSegundos: 120 },
        );
        const s3Resp = await fetch(urlPresigned, { signal: AbortSignal.timeout(10000) });
        if (s3Resp.ok) {
          bytes = Buffer.from(await s3Resp.arrayBuffer());
        }
      } catch {
        // Recuperación segura: regenerar 80 mm sin crear nuevo pago ni alterar correlativo
      }
    }

    if (!bytes) {
      formatoEntregado = '80mm';
      try {
        const bytesUint8 = await generarBytesComprobantePagoPdf({
          ...datosComprobante,
          reimpresion,
        });
        bytes = Buffer.from(bytesUint8);
      } catch {
        if (datosComprobante.claveS3 && datosComprobante.bucketS3) {
          const configS3 = obtenerConfiguracionS3();
          const urlPresigned = generarUrlPresigned(
            datosComprobante.claveS3,
            { ...configS3, bucket: datosComprobante.bucketS3 },
            { metodo: 'GET', expiraSegundos: 120 },
          );
          const s3Resp = await fetch(urlPresigned, { signal: AbortSignal.timeout(10000) });
          if (!s3Resp.ok) {
            if (s3Resp.status === 404) {
              fallo('DOCUMENTO_NO_DISPONIBLE_EN_STORAGE', 'El comprobante de pago no se encuentra disponible en el almacenamiento institucional.', 404);
            }
            fallo('STORAGE_NO_DISPONIBLE', 'No se pudo obtener el PDF del comprobante.', 503);
          }
          bytes = Buffer.from(await s3Resp.arrayBuffer());
          formatoEntregado = 'original';
        } else {
          fallo('PDF_GENERATION_FAILED', 'No se pudo generar el comprobante de pago.', 500);
        }
      }
    }

    const etiquetaSegura = nombreEtiqueta.replace(/[^A-Za-z0-9._-]/g, '_');
    const disposicion = descargar ? 'attachment' : 'inline';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${disposicion}; filename="Comprobante_${etiquetaSegura}.pdf"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-SIGD-Comprobante-Formato', formatoEntregado);
    res.setHeader('X-SIGD-Comprobante-Recibo', datosComprobante.numeroRecibo || datosComprobante.referencia);
    res.setHeader('X-SIGD-Comprobante-Reimpresion', reimpresion ? 'true' : 'false');
    res.setHeader('Content-Length', bytes.length);
    res.end(bytes);
  }

  router.get('/pasarela/expedientes/:cut/comprobante/pdf', async (req, res) => {
    const cutParam = Array.isArray(req.params.cut) ? req.params.cut[0] : req.params.cut;
    const cut = String(cutParam ?? '').trim().toUpperCase();
    await exigirAutorizacionDescargaDocumento(req, pool, cut);
    const datosComprobante = await obtenerDatosComprobantePago(pool, cut);
    if (!datosComprobante) {
      fallo('NO_ENCONTRADO', 'No se encontró un comprobante de pago verificado para este expediente.', 404);
    }
    await responderComprobantePdf(req, res, datosComprobante, cut);
  });
 router.use(async(req,res,next)=>{
  const token = extraerTokenBearer(req.get('authorization')) ||
    (typeof req.query.token === 'string' ? req.query.token : undefined) ||
    (typeof req.query.auth === 'string' ? req.query.auth : undefined);
  if(!token)fallo('UNAUTHORIZED','Inicie sesión para acceder a sus operaciones financieras.',401);
  const claims=verificarTokenAcceso(token);
  const id=z.string().uuid().parse(claims.sub);
  const auth=await obtenerAutorizacionCuenta(pool,id,claims.ctx,claims.sid,claims.tv);if(!auth)fallo('UNAUTHORIZED','La cuenta no está activa.',401);
  if(claims.ctx && auth.contextoRevocado)fallo('CONTEXT_REVOKED','El contexto activo ha sido revocado. Seleccione un contexto vigente.',403);
  const cuenta=(await pool.query('SELECT id_persona FROM sigd_auth.cuenta_usuario WHERE id_usuario=$1 AND activo',[id])).rows[0];
  if(!cuenta?.id_persona)fallo('IDENTIDAD_REQUERIDA','La cuenta no tiene identidad vinculada.',403);
  const permisosVigentes=auth.permisos.filter(p=>p.codigo.startsWith('TESORERIA_')&&(tienePermisoGlobal(auth.permisos,p.codigo)||(p.ambito==='AREA'&&p.areaId===auth.unidadOrganicaId))).map(p=>p.codigo);
  const esAdministradorGlobal=tienePermisoGlobal(auth.permisos,'ADMIN_USUARIOS');
  const actor:ActorTesoreria={usuario:id,persona:cuenta.id_persona,ciudadano:auth.roles.includes('CIUDADANO'),permisos:permisosM10ParaRoles(auth.roles,permisosVigentes,esAdministradorGlobal)};
  if(!actor.ciudadano&&!actor.permisos.length)fallo('TESORERIA_NO_AUTORIZADO','No tiene acceso a Tesorería.',403);
  setUsuarioId(id);res.locals.actor=actor;res.setHeader('Cache-Control','no-store');await repo.disponible();next();
 });
 router.get('/capacidades',(_req,res)=>res.json({ciudadano:res.locals.actor.ciudadano,permisos:res.locals.actor.permisos,funcionalidades:{subsanacionesVersionadas:true,condicionFinanciera:true,constanciaRegistro:true,efectivoCaja:true}}));
 router.get('/catalogo',async(_req,res)=>res.json(await service.catalogo()));
 router.get('/tarifas',async(_req,res)=>{exigir(res.locals.actor,'TESORERIA_LEER');res.json((await pool.query('SELECT f.*,t.codigo FROM sigd_tes.tarifa f JOIN sigd_doc.tipo_tramite_tupa t USING(tipo_tramite_id) ORDER BY f.creado_en DESC LIMIT 200')).rows);});
 router.post('/tarifas',async(req,res)=>res.status(201).json(await service.proponerTarifa(res.locals.actor,tarifaSchema.parse(req.body))));
 router.post('/tarifas/:id/validar',async(req,res)=>res.json(await service.validarTarifa(res.locals.actor,z.string().uuid().parse(req.params.id),z.object({aprobar:z.boolean()}).strict().parse(req.body).aprobar)));
 router.get('/ordenes',async(req,res)=>{const b=busquedaSchema.parse(req.query);const rows=await service.listar(res.locals.actor,b);res.json({items:rows.slice(0,50),hayMas:rows.length>50,pagina:b.pagina});});
 router.post('/ordenes',async(req,res)=>res.status(201).json(await service.crearOrden(res.locals.actor,ordenSchema.parse(req.body))));
 router.get('/ordenes/:id',async(req,res)=>res.json(await service.detalle(res.locals.actor,z.string().uuid().parse(req.params.id))));
 router.get('/ordenes/:id/pdf',async(req,res)=>{
  const id=z.string().uuid().parse(req.params.id);
  const a:ActorTesoreria=res.locals.actor;
  const orden=(await pool.query(
    `SELECT o.*, persona.id_documento documento_solicitante,
            COALESCE(pn.nombre_completo, pj.razon_social) nombre_solicitante,
            t.codigo procedimiento_codigo, t.denominacion procedimiento_nombre,
            e.codigo_expediente cut,
            h.fecha_vencimiento_pago
     FROM sigd_tes.orden_pago o
     JOIN sigd_auth.persona persona ON persona.id_persona = o.persona_id
     LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = o.persona_id
     LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = o.persona_id
     LEFT JOIN sigd_tes.aplicacion_pago a ON a.orden_id = o.id
     LEFT JOIN sigd_doc.expediente e ON (e.expediente_id = a.expediente_id OR e.expediente_id = o.clave_solicitud)
     LEFT JOIN sigd_tra.expediente_habilitacion h ON h.expediente_id = e.expediente_id
     JOIN sigd_doc.tipo_tramite_tupa t ON t.tipo_tramite_id = o.tipo_tramite_id
     WHERE o.id = $1`,
    [id]
  )).rows[0];
  if(!orden||(!a.permisos.includes('TESORERIA_LEER')&&orden.ciudadano_id!==a.usuario)){
    fallo('NO_ENCONTRADO','No se encontró la orden de pago o no tiene autorización.',404);
  }
  const bytesUint8=await generarBytesOrdenPagoPdf({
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
  const nombreArchivo = `${normalizarCodigoOrdenPag(orden.codigo, orden.cut)}.pdf`;
  const bytes=Buffer.from(bytesUint8);
  res.setHeader('Content-Type','application/pdf');
  res.setHeader('Content-Disposition',`inline; filename="${nombreArchivo}"`);
  res.setHeader('Content-Length',bytes.length);
  res.end(bytes);
 });
  router.get('/ordenes/:id/comprobante/pdf', async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const a: ActorTesoreria = res.locals.actor;
    const orden = (await pool.query<{ id: string; codigo: string; ciudadano_id: string }>(
      `SELECT id, codigo, ciudadano_id FROM sigd_tes.orden_pago WHERE id = $1 LIMIT 1`,
      [id],
    )).rows[0];
    if (!orden || (!a.permisos.includes('TESORERIA_LEER') && orden.ciudadano_id !== a.usuario)) {
      fallo('NO_ENCONTRADO', 'No se encontró la orden de pago o no tiene autorización para consultar su comprobante.', 404);
    }
    const datosComprobante = await obtenerDatosComprobantePago(pool, orden.id);
    if (!datosComprobante) {
      fallo('NO_ENCONTRADO', 'La orden todavía no cuenta con un pago verificado para emitir o recuperar comprobante.', 404);
    }
    await responderComprobantePdf(req, res, datosComprobante, datosComprobante.cut !== 'EXP-PENDIENTE' ? datosComprobante.cut : orden.codigo);
  });
  router.get('/pagos/:id/comprobante/pdf', async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const a: ActorTesoreria = res.locals.actor;
    const pago = (await pool.query<{ id: string; referencia: string; ciudadano_id: string }>(
      `SELECT p.id, p.referencia, o.ciudadano_id
         FROM sigd_tes.pago p
         JOIN sigd_tes.orden_pago o ON o.id = p.orden_id
        WHERE p.id = $1 LIMIT 1`,
      [id],
    )).rows[0];
    if (!pago || (!a.permisos.includes('TESORERIA_LEER') && pago.ciudadano_id !== a.usuario)) {
      fallo('NO_ENCONTRADO', 'No se encontró el pago o no tiene autorización para consultar su comprobante.', 404);
    }
    const datosComprobante = await obtenerDatosComprobantePago(pool, pago.id);
    if (!datosComprobante) {
      fallo('NO_ENCONTRADO', 'El pago indicado no está verificado o no cuenta con comprobante recuperable.', 404);
    }
    await responderComprobantePdf(req, res, datosComprobante, pago.referencia || datosComprobante.cut);
  });
  router.post('/ordenes/:id/pagos-adicionales/advertencia',async(req,res)=>res.json(await pagoAdicional.detectar(res.locals.actor,z.string().uuid().parse(req.params.id))));
 router.post('/ordenes/:id/pagos-adicionales/confirmar',async(req,res)=>res.json(await pagoAdicional.confirmar(res.locals.actor,z.string().uuid().parse(req.params.id),z.object({token:z.string().min(32).max(128)}).strict().parse(req.body).token)));
 router.post('/ordenes/:id/subsanaciones',async(req,res)=>res.status(201).json(await service.subsanar(res.locals.actor,z.string().uuid().parse(req.params.id),subsanacionSchema.parse(req.body))));
 const efectivo=new TesoreriaEfectivo(repo);
 router.get('/caja',async(_req,res)=>res.json(await efectivo.consultar(res.locals.actor)));
 router.post('/caja',async(req,res)=>res.status(201).json(await efectivo.abrir(res.locals.actor,aperturaCajaSchema.parse(req.body))));
 router.post('/caja/:id/cierre',async(req,res)=>res.json(await efectivo.cerrar(res.locals.actor,z.string().uuid().parse(req.params.id),cierreCajaSchema.parse(req.body))));
 router.post('/pagos/efectivo',async(req,res)=>res.status(201).json(await efectivo.cobrar(res.locals.actor,cobroEfectivoSchema.parse(req.body))));
 router.post('/pagos',async(req,res)=>res.status(201).json(await service.registrarPago(res.locals.actor,pagoSchema.parse(req.body))));
 router.post('/pagos/:id/revision',async(req,res)=>res.json(await service.revisarPago(res.locals.actor,z.string().uuid().parse(req.params.id),revisionPagoSchema.parse(req.body))));
 router.post('/devoluciones',async(req,res)=>res.status(201).json(await service.solicitarDevolucion(res.locals.actor,devolucionSchema.parse(req.body))));
 router.get('/devoluciones/:id/constancia',async(req,res)=>{
  const r=await service.registroDevolucion(res.locals.actor,z.string().uuid().parse(req.params.id));
  const bytes=Buffer.from(await generarConstanciaRegistro(r));res.setHeader('Content-Disposition','attachment; filename="'+r.codigo+'.pdf"');res.setHeader('X-Content-SHA256',createHash('sha256').update(bytes).digest('hex'));res.type('application/pdf').send(bytes);
 });
 router.post('/devoluciones/:id/revision',async(req,res)=>res.json(await service.revisarDevolucion(res.locals.actor,z.string().uuid().parse(req.params.id),revisionDevolucionSchema.parse(req.body))));
 router.get('/movimientos',async(req,res)=>{
  const b=busquedaSchema.parse(req.query),a:ActorTesoreria=res.locals.actor;
  const rows=(await pool.query(`SELECT h.*,o.codigo,o.importe,o.moneda FROM sigd_tes.historial h JOIN sigd_tes.orden_pago o ON o.id=h.orden_id
   WHERE ($1::boolean OR o.ciudadano_id=$2) ORDER BY h.creado_en DESC,h.id LIMIT 100 OFFSET $3`,[a.permisos.includes('TESORERIA_LEER'),a.usuario,(b.pagina-1)*100])).rows;
  res.json(rows.map(h=>({...h,motivo:anexoHistorial(h.accion,h.motivo)?.texto??h.motivo})));
 });
 router.get('/reportes',async(req,res)=>{
  exigir(res.locals.actor,'TESORERIA_REPORTES');const p=periodoSchema.parse(req.query);
  const pagos=(await pool.query(`SELECT t.codigo,p.estado,count(*)::int operaciones,sum(o.importe)::numeric(18,2)::text importe FROM sigd_tes.pago p JOIN sigd_tes.orden_pago o ON o.id=p.orden_id JOIN sigd_doc.tipo_tramite_tupa t USING(tipo_tramite_id)
   WHERE p.fecha_operacion>=($1::date::timestamp AT TIME ZONE 'America/Lima') AND p.fecha_operacion<(($2::date+1)::timestamp AT TIME ZONE 'America/Lima') GROUP BY t.codigo,p.estado ORDER BY t.codigo,p.estado`,[p.desde,p.hasta])).rows;
  const devoluciones=(await pool.query(`SELECT estado,count(*)::int solicitudes,sum(importe)::numeric(18,2)::text importe FROM sigd_tes.devolucion
   WHERE creada_en>=($1::date::timestamp AT TIME ZONE 'America/Lima') AND creada_en<(($2::date+1)::timestamp AT TIME ZONE 'America/Lima') GROUP BY estado`,[p.desde,p.hasta])).rows;
  res.json({periodo:p,zonaHoraria:'America/Lima',pagos,devoluciones,nota:'Importes por estado. VERIFICADO registra recepción; DEVUELTA/CERRADA registra entrega en efectivo. Las operaciones DEMO no representan dinero real.'});
 });
 router.post('/documentos',raw({type:'application/pdf',limit:20*1024*1024}),async(req,res)=>{
  const bytes=req.body as Buffer;if(!Buffer.isBuffer(bytes)||!bytes.length)fallo('PDF_REQUERIDO','Adjunte un PDF válido.');
  let nombre:string;try{nombre=decodeURIComponent(req.get('X-SIGD-File-Name')??'');}catch{fallo('NOMBRE_INVALIDO','Nombre de archivo inválido.');}
  z.string().min(5).max(255).regex(/^[^\\/]+\.pdf$/i).refine(v=>!v.includes('..')).parse(nombre);
  const analisisPdf=await analizarPdfBuffer(bytes);const config=obtenerConfiguracionS3(),key=`tesoreria/${new Date().getUTCFullYear()}/${randomUUID()}.pdf`;
  const a:ActorTesoreria=res.locals.actor;
  const doc=await repo.transaccion(async c=>{
   await c.query('SELECT id_usuario FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1 FOR UPDATE',[a.usuario]);
   const cuota=(await c.query("SELECT count(*)::int n,COALESCE(sum(bytes),0)::text bytes FROM sigd_tes.documento WHERE propietario_id=$1 AND creado_en>now()-interval '1 hour'",[a.usuario])).rows[0];
   if(cuota.n>=30||BigInt(cuota.bytes)+BigInt(bytes.length)>50n*1024n*1024n)fallo('LIMITE_CARGAS','Máximo 30 documentos y 50 MB por hora.',429);
  const put=await fetch(generarUrlPresigned(key,config,{metodo:'PUT',contentType:'application/pdf',expiraSegundos:60}),{method:'PUT',headers:{'Content-Type':'application/pdf'},body:new Uint8Array(bytes),signal:AbortSignal.timeout(20000)});
  await put.body?.cancel();if(!put.ok)fallo('STORAGE_NO_DISPONIBLE','No se pudo almacenar el documento.',503);
  const sha=createHash('sha256').update(bytes).digest('hex');
  // Read-after-write integrity check; never mark a failed upload successful.
  const get=await fetch(generarUrlPresigned(key,config,{metodo:'GET',expiraSegundos:60}),{signal:AbortSignal.timeout(10000)});
  if(!get.ok)fallo('STORAGE_NO_DISPONIBLE','No se pudo verificar el documento almacenado.',503);
  const stored=Buffer.from(await get.arrayBuffer());if(stored.length!==bytes.length||createHash('sha256').update(stored).digest('hex')!==sha)fallo('STORAGE_INTEGRIDAD','Falló la comprobación del archivo.',503);
   const r=await c.query('INSERT INTO sigd_tes.documento(propietario_id,nombre,bucket,clave,sha256,bytes,paginas) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id,nombre,sha256,bytes,paginas',[a.usuario,nombre,config.bucket,key,sha,bytes.length,analisisPdf.paginas]);
   await repo.hecho(c,'documento',r.rows[0].id,a.usuario,'DOCUMENTO_CARGADO',`Integridad PDF, SHA-256 y ${analisisPdf.paginas} páginas comprobados`);return r.rows[0];
  });res.status(201).json(doc);
 });
 router.get('/documentos/:id',async(req,res)=>{
  const id=z.string().uuid().parse(req.params.id),a:ActorTesoreria=res.locals.actor;
  const doc=(await pool.query(`SELECT d.* FROM sigd_tes.documento d WHERE d.id=$1 AND (d.propietario_id=$2 OR $3::boolean OR
    EXISTS(SELECT 1 FROM sigd_tes.pago p JOIN sigd_tes.orden_pago o ON o.id=p.orden_id WHERE p.documento_id=d.id AND o.ciudadano_id=$2) OR
    EXISTS(SELECT 1 FROM sigd_tes.devolucion v LEFT JOIN sigd_tes.ejecucion_devolucion e ON e.devolucion_id=v.id WHERE v.ciudadano_id=$2 AND (v.documento_id=d.id OR e.documento_id=d.id)))`,[id,a.usuario,a.permisos.includes('TESORERIA_LEER')])).rows[0];
  if(!doc)fallo('NO_ENCONTRADO','No se encontró el documento.',404);
  const s3Cfg={...obtenerConfiguracionS3(),bucket:doc.bucket};
  let headResp:Response;
  try{
   headResp=await fetch(generarUrlPresigned(doc.clave,s3Cfg,{metodo:'HEAD',expiraSegundos:60}),{method:'HEAD',signal:AbortSignal.timeout(5000)});
  }catch{
   fallo('STORAGE_NO_DISPONIBLE','El almacenamiento institucional no se encuentra disponible temporalmente.',503);
  }
  if(headResp.status===404){
   fallo('DOCUMENTO_NO_DISPONIBLE_EN_STORAGE','El documento está registrado en Tesorería, pero su archivo físico no se encuentra disponible en el almacenamiento institucional.',404);
  }
  if(!headResp.ok){
   fallo('STORAGE_NO_DISPONIBLE','El almacenamiento institucional no pudo verificar el archivo solicitado.',503);
  }
  res.json({url:generarUrlPresigned(doc.clave,s3Cfg,{metodo:'GET',expiraSegundos:60}),nombre:doc.nombre,sha256:doc.sha256});
 });
 router.get('/pagos-directos/catalogo', (_req, res) => {
  res.json({ conceptos: listarCatalogoPagosDirectosCaja() });
 });
 router.get('/pagos-directos', async (req, res) => {
  const a: ActorTesoreria = res.locals.actor;
  exigir(a, 'TESORERIA_LEER');
  const limite = Number(req.query.limite ?? 50);
  const buscar = typeof req.query.buscar === 'string' ? req.query.buscar : undefined;
  res.json({ pagosDirectos: await listarPagosDirectosRecientes(pool, Number.isFinite(limite) ? limite : 50, buscar) });
 });
 router.post('/pagos-directos', async (req, res) => {
  const a: ActorTesoreria = res.locals.actor;
  const body = z.object({
    codigoProcedimiento: z.string().trim().min(5).max(20),
    solicitanteDocumento: z.string().trim().min(8).max(20),
    solicitanteNombre: z.string().trim().min(3).max(240),
    cantidad: z.coerce.number().int().min(1).max(100).optional(),
    diasRetrasoVerificados: z.coerce.number().int().min(1).max(365).optional(),
    sustentoBiblioteca: z.string().trim().max(500).optional(),
    expedienteVinculadoId: z.string().uuid().nullable().optional(),
    expedienteVinculadoCut: z.string().trim().max(60).nullable().optional(),
    esPruebaControlada: z.boolean().optional(),
  }).strict().parse(req.body);
  res.status(201).json(await registrarOrdenPagoDirectoCaja(pool, a, body));
 });
 router.post('/pagos-directos/:id/entrega', async (req, res) => {
  const a: ActorTesoreria = res.locals.actor;
  const id = z.string().uuid().parse(req.params.id);
  const body = z.object({
    observacion: z.string().trim().max(500).optional(),
  }).strict().parse(req.body ?? {});
  res.status(200).json(await registrarEntregaPagoDirecto(pool, a, id, body.observacion));
 });
 return router;
}
