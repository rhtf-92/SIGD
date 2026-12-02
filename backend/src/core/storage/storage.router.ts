import crypto from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express, { Router, type Request } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { obtenerConfiguracionS3, type ConfiguracionS3 } from '../../config/s3.config.js';
import { codificarSegmentoRuta, generarUrlPresigned } from './s3-storage.service.js';
import { cuentaActual } from '../auth/cuenta-actual.js';
import { ValidationError, NotFoundError, ForbiddenError, UnauthorizedError } from '../../shared/domain/errors/index.js';

const hash = z.string().regex(/^[a-f0-9]{64}$/i).transform(v=>v.toLowerCase());
const entrada = z.object({nombreArchivo:z.string().min(3).max(255).regex(/^[^\\/]+\.pdf$/i),
 tamanoBytes:z.number().int().positive().max(20971520), mimeType:z.literal('application/pdf'),sha256Hash:hash});

function obtenerDirectorioLocal(): string {
  return path.resolve(process.env.STORAGE_LOCAL_DIR || path.join(os.tmpdir(), 'sigd-storage-local'));
}

function resolverRutaLocalSegura(bucket: string, key: string): string {
  if (!/^[a-zA-Z0-9._-]+$/.test(bucket)) {
    throw new ValidationError({ invalidParams: [{ name: 'bucket', reason: 'Bucket inválido.' }] });
  }
  const baseBucket = path.resolve(obtenerDirectorioLocal(), bucket);
  const segmentos = key.split('/').filter((s) => s.length > 0);
  if (segmentos.length === 0 || segmentos.some((s) => s === '.' || s === '..' || s.includes('\\'))) {
    throw new ValidationError({ invalidParams: [{ name: 'key', reason: 'Clave de objeto inválida.' }] });
  }
  const destino = path.resolve(baseBucket, ...segmentos);
  if (!destino.startsWith(baseBucket + path.sep)) {
    throw new ValidationError({ invalidParams: [{ name: 'key', reason: 'Ruta de objeto fuera de ámbito.' }] });
  }
  return destino;
}

function secretoFirmaLocal(config: ConfiguracionS3): string {
  return process.env.STORAGE_LOCAL_SIGNING_SECRET ?? process.env.AUTH_JWT_SECRET ?? config.secretKey;
}

function firmarLocal(
  metodo: 'PUT' | 'GET',
  bucket: string,
  key: string,
  expiraUnixMs: number,
  config: ConfiguracionS3,
): string {
  return crypto
    .createHmac('sha256', secretoFirmaLocal(config))
    .update(`${metodo}\n${bucket}\n${key}\n${expiraUnixMs}`)
    .digest('hex');
}

function verificarFirmaLocal(
  metodo: 'PUT' | 'GET',
  bucket: string,
  key: string,
  expiraRaw: unknown,
  firmaRaw: unknown,
  config: ConfiguracionS3,
): void {
  const expira = Number(expiraRaw);
  const firma = typeof firmaRaw === 'string' ? firmaRaw : '';
  if (!Number.isFinite(expira) || expira < Date.now() || !/^[a-f0-9]{64}$/i.test(firma)) {
    throw new UnauthorizedError({ detail: 'URL de almacenamiento local expirada o inválida.' });
  }
  const esperada = firmarLocal(metodo, bucket, key, expira, config);
  const bufRecibida = Buffer.from(firma.toLowerCase(), 'hex');
  const bufEsperada = Buffer.from(esperada, 'hex');
  if (bufRecibida.length !== bufEsperada.length || !crypto.timingSafeEqual(bufRecibida, bufEsperada)) {
    throw new UnauthorizedError({ detail: 'Firma de almacenamiento local inválida.' });
  }
}

function construirUrlLocal(
  req: Request,
  metodo: 'PUT' | 'GET',
  bucket: string,
  key: string,
  config: ConfiguracionS3,
): string {
  const expira = Date.now() + config.presignExpirationSegundos * 1000;
  const firma = firmarLocal(metodo, bucket, key, expira, config);
  const host = req.get('host');
  const base = host ? `${req.protocol}://${host}/api/v1` : '/api/v1';
  const ruta = `${base}/storage/local-object/${encodeURIComponent(bucket)}/${codificarSegmentoRuta(key)}`;
  return `${ruta}?expira=${expira}&firma=${firma}`;
}

export function crearRouterStorage(pool: Pool): Router {
 const router=Router(), config=obtenerConfiguracionS3();
 const configPublica={...config,endpoint:config.publicEndpoint};
 let cacheS3: { disponible: boolean; expiraEn: number } | null = null;

 async function s3Disponible(): Promise<boolean> {
  if (process.env.STORAGE_LOCAL_FALLBACK === 'true') return false;
  if (process.env.NODE_ENV === 'test') return true;
  if (cacheS3 && cacheS3.expiraEn > Date.now()) return cacheS3.disponible;
  let disponible = false;
  try {
    await fetch(config.endpoint, { method: 'HEAD', signal: AbortSignal.timeout(400) });
    disponible = true;
  } catch {
    disponible = false;
  }
  cacheS3 = { disponible, expiraEn: Date.now() + 5_000 };
  return disponible;
 }

 router.put(
  '/storage/local-object/:bucket/*key',
  express.raw({ type: 'application/pdf', limit: '21mb' }),
  (req, res) => {
   const bucket = String(req.params.bucket);
   const key = Array.isArray(req.params.key) ? req.params.key.join('/') : String(req.params.key);
   verificarFirmaLocal('PUT', bucket, key, req.query.expira, req.query.firma, config);
   if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
     throw new ValidationError({ invalidParams: [{ name: 'archivo', reason: 'El cuerpo PDF está vacío.' }] });
   }
   const destino = resolverRutaLocalSegura(bucket, key);
   mkdirSync(path.dirname(destino), { recursive: true });
   writeFileSync(destino, req.body);
   res.status(200).json({ ok: true });
  },
 );

 router.get('/storage/local-object/:bucket/*key', (req, res) => {
  const bucket = String(req.params.bucket);
  const key = Array.isArray(req.params.key) ? req.params.key.join('/') : String(req.params.key);
  verificarFirmaLocal('GET', bucket, key, req.query.expira, req.query.firma, config);
  const origen = resolverRutaLocalSegura(bucket, key);
  if (!existsSync(origen)) throw new NotFoundError({ detail: 'El archivo solicitado no existe.' });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${path.basename(origen)}"`);
  res.send(readFileSync(origen));
 });

 router.get('/expedientes/:id/documentos',async(req,res)=>{
  const cuenta=await cuentaActual(pool,req), id=z.string().uuid().parse(req.params.id);
  const expediente=(await pool.query('SELECT solicitante_id FROM sigd_tra.expediente WHERE expediente_id=$1',[id])).rows[0];
  if(!expediente) throw new NotFoundError();
  if(expediente.solicitante_id!==cuenta.id_persona && !cuenta.permisos.includes('EXPEDIENTE_LEER')) throw new ForbiddenError();
  const {rows}=await pool.query(`SELECT documento_adjunto_id,nombre_archivo,tamano_bytes,sha256,s3_bucket,s3_key
   FROM sigd_doc.documento_adjunto WHERE expediente_id=$1 ORDER BY creado_en`,[id]);
  res.json(rows.map(d=>{
   const rutaLocal = resolverRutaLocalSegura(d.s3_bucket, d.s3_key);
   const downloadUrl = existsSync(rutaLocal)
     ? construirUrlLocal(req, 'GET', d.s3_bucket, d.s3_key, config)
     : generarUrlPresigned(d.s3_key,{...configPublica,bucket:d.s3_bucket},{metodo:'GET'});
   return {id:d.documento_adjunto_id,nombreArchivo:d.nombre_archivo,tamanoBytes:Number(d.tamano_bytes),
    sha256:d.sha256,downloadUrl};
  }));
 });

 router.post('/storage/presigned-url',async(req,res)=>{
  const cuenta=await cuentaActual(pool,req);
  const datos=entrada.parse({...req.body,sha256Hash:req.body.sha256Hash??req.body.checksumSha256});
  const key=`cargas/${cuenta.id_usuario}/${crypto.randomUUID()}.pdf`;
  await pool.query(`INSERT INTO sigd_doc.carga_documento
   (usuario_id,nombre_archivo,tamano_bytes,sha256,s3_bucket,s3_key) VALUES($1,$2,$3,$4,$5,$6)`,
   [cuenta.id_usuario,datos.nombreArchivo,datos.tamanoBytes,datos.sha256Hash,config.bucket,key]);
  const usarS3 = await s3Disponible();
  const uploadUrl = usarS3
    ? generarUrlPresigned(key,configPublica,{metodo:'PUT',contentType:datos.mimeType})
    : construirUrlLocal(req, 'PUT', config.bucket, key, config);
  res.json({uploadUrl,s3Key:key,expiresIn:config.presignExpirationSegundos});
 });

 router.post('/storage/confirmar-carga',async(req,res)=>{
  const cuenta=await cuentaActual(pool,req);
  const datos=z.object({s3Key:z.string().min(3),sha256Hash:hash}).parse(req.body);
  const {rows}=await pool.query(`SELECT * FROM sigd_doc.carga_documento WHERE s3_key=$1 AND usuario_id=$2`,[datos.s3Key,cuenta.id_usuario]);
  const carga=rows[0];
  if(!carga) throw new NotFoundError();
  if(carga.sha256!==datos.sha256Hash || carga.estado!=='PENDIENTE') throw new ValidationError({invalidParams:[]});

  const rutaCargaLocal = resolverRutaLocalSegura(carga.s3_bucket, carga.s3_key);
  let bytes: Buffer;
  const esLocal = existsSync(rutaCargaLocal);

  if (esLocal) {
    bytes = readFileSync(rutaCargaLocal);
  } else {
    const response=await fetch(generarUrlPresigned(carga.s3_key,config,{metodo:'GET'}));
    if(!response.ok) throw new ValidationError({invalidParams:[{name:'documento',reason:'No existe el archivo cargado.'}]});
    if(Number(response.headers.get('content-length'))!==Number(carga.tamano_bytes)) throw new ValidationError({invalidParams:[]});
    bytes=Buffer.from(await response.arrayBuffer());
  }

  if(bytes.length!==Number(carga.tamano_bytes) || bytes.subarray(0,5).toString()!=='%PDF-' ||
   crypto.createHash('sha256').update(bytes).digest('hex')!==carga.sha256) throw new ValidationError({invalidParams:[{name:'documento',reason:'El PDF, tamano o SHA-256 no coincide.'}]});
  const key=`documentos/${carga.carga_id}.pdf`;

  if (esLocal) {
    const rutaFinalLocal = resolverRutaLocalSegura(carga.s3_bucket, key);
    mkdirSync(path.dirname(rutaFinalLocal), { recursive: true });
    writeFileSync(rutaFinalLocal, bytes);
    rmSync(rutaCargaLocal, { force: true });
  } else {
    const saved=await fetch(generarUrlPresigned(key,config,{metodo:'PUT',contentType:'application/pdf'}),
     {method:'PUT',headers:{'Content-Type':'application/pdf'},body:new Uint8Array(bytes)});
    if(!saved.ok) throw new Error('No se pudo guardar el PDF verificado.');
  }

  const updated=await pool.query(`UPDATE sigd_doc.carga_documento SET s3_key=$1,estado='CONFIRMADO'
   WHERE carga_id=$2 AND estado='PENDIENTE' RETURNING carga_id`,[key,carga.carga_id]);
  if(!updated.rowCount) throw new ValidationError({invalidParams:[]});
  res.status(201).json({idDocumentoAdjunto:carga.carga_id,s3Key:key,confirmado:true});
 });

 router.get('/storage/download/:bucket/*key',async(req,res)=>{
  const cuenta=await cuentaActual(pool,req);
  const bucket=String(req.params.bucket);
  const key=Array.isArray(req.params.key) ? req.params.key.join('/') : String(req.params.key);
  const {rows}=await pool.query<{ autorizado: boolean }>(`SELECT true AS autorizado
    FROM sigd_doc.documento_adjunto d
    JOIN sigd_tra.expediente e USING(expediente_id)
   WHERE d.s3_bucket=$1 AND d.s3_key=$2
     AND (e.solicitante_id=$4 OR $5::boolean)
   UNION ALL
   SELECT true AS autorizado
     FROM sigd_auth.notificacion_casilla n
    WHERE n.usuario_id=$3
      AND n.documento_url='s3://' || $1 || '/' || $2
   LIMIT 1`,[bucket,key,cuenta.id_usuario,cuenta.id_persona,cuenta.permisos.includes('EXPEDIENTE_LEER')]);
  if(!rows[0]) throw new NotFoundError();
  const rutaLocal = resolverRutaLocalSegura(bucket, key);
  const downloadUrl = existsSync(rutaLocal)
    ? construirUrlLocal(req, 'GET', bucket, key, config)
    : generarUrlPresigned(key,{...configPublica,bucket},{metodo:'GET'});
  res.json({downloadUrl,expiraEnSegundos:config.presignExpirationSegundos});
 });
 return router;
}
