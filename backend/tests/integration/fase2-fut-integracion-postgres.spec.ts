/**
 * Suite de Integración PostgreSQL Real + MinIO — FASE 2 (SIGD RENATO)
 * Cubre los 15 escenarios obligatorios de FUT Automático, Declaración de Veracidad y Correo.
 *
 * GUARDAS DE SEGURIDAD:
 * - Solo se ejecuta contra 127.0.0.1 / localhost con autorización explícita:
 *     FASE1_INTEGRATION_AUTHORIZED=true
 *     FASE1_INTEGRATION_PG_URL=postgres://...
 * - Bloquea terminantemente Render, NODE_ENV=production y sigd_jacobo_demo / sigd_prueba / sigd_renato_db.
 * - Todo corre dentro de BEGIN ... ROLLBACK con SAVEPOINTs reales y limpieza explícita en MinIO,
 *   dejando cero datos residuales en sigd_renato y en el bucket sigd-renato-expedientes.
 */
import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import express from 'express';
import request from 'supertest';
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { RadicacionVirtualService } from '../../src/domains/tramicore/radicacionVirtual.service.js';
import { obtenerDocumentacionTramite } from '../../src/domains/tramicore/documentacionTramite.service.js';
import { radicacionPublicaSchema } from '../../src/domains/tramicore/radicacionPublica.schemas.js';
import { radicacionVirtualSchema } from '../../src/domains/tramicore/tramites.schemas.js';
import { crearRouterRadicacionPublica } from '../../src/domains/tramicore/radicacionPublica.router.js';
import { crearRouterTramites } from '../../src/domains/tramicore/tramites.controller.js';
import {
  descargarBytesFutPersistido,
  enviarCorreoFutExpediente,
  generarYPersistirFutAutomatico,
  obtenerFutYEnviosPorExpedienteOCut,
} from '../../src/domains/tramicore/futAutomatico.service.js';
import {
  descargarBytesCargoRecepcionPersistido,
  enviarCorreoCargoRecepcion,
  obtenerCargoRecepcionPorExpedienteOCut,
} from '../../src/domains/tramicore/cargoRecepcion.service.js';
import { ConsultaPublicaService } from '../../src/domains/tramicore/consultaPublica.service.js';
import { recepcionarExpediente } from '../../src/domains/rutadoc/derivaciones.service.js';
import {
  DECLARACION_VERACIDAD_TEXTO_SHA256,
  DECLARACION_VERACIDAD_VERSION,
} from '../../src/domains/tramicore/declaracionVeracidad.js';
import { crearAlmacenAdjuntosMinioPorDefecto } from '../../src/domains/docucore/documentoAdjuntos.service.js';
import { crearContexto, runWithContext } from '../../src/shared/request-context/request-context.js';
import { contextMiddleware } from '../../src/middleware/context-middleware.js';
import { errorMiddleware } from '../../src/middleware/error-middleware.js';
import { firmarTokenAcceso } from '../../src/core/auth/jwt.service.js';
import type { PublicSubmissionStore } from '../../src/domains/tramicore/publicSubmission.store.js';
import type { EmailService } from '../../src/domains/identicore/email.service.js';

const PG_URL = (process.env.FASE1_INTEGRATION_PG_URL || process.env.DATABASE_URL || '').trim();
const AUTORIZADO = process.env.FASE1_INTEGRATION_AUTHORIZED === 'true';

function validarDestinoSeguro(urlStr: string): void {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Prohibido ejecutar pruebas de integración con NODE_ENV=production.');
  }
  const parsed = new URL(urlStr);
  const host = parsed.hostname.toLowerCase();
  const dbName = parsed.pathname.replace(/^\//, '').toLowerCase();
  if (!['127.0.0.1', 'localhost'].includes(host)) {
    throw new Error(`Solo se permiten hosts locales (127.0.0.1/localhost). Host rechazado: ${host}`);
  }
  if (['sigd_jacobo_demo', 'sigd_prueba', 'sigd_renato_db'].includes(dbName)) {
    throw new Error(`Base de datos '${dbName}' protegida y bloqueada para esta suite.`);
  }
}

function crearPoolSavepoint(client: PoolClient): Pool {
  let depth = 0;
  const wrappedClient = {
    query: async (sql: unknown, params?: unknown[]) => {
      if (typeof sql === 'string') {
        const norm = sql.trim().toUpperCase();
        if (norm === 'BEGIN') {
          depth += 1;
          return client.query(`SAVEPOINT sp_f2_${depth}`);
        }
        if (norm === 'COMMIT') {
          const cur = depth;
          depth = Math.max(0, depth - 1);
          return client.query(`RELEASE SAVEPOINT sp_f2_${cur}`);
        }
        if (norm === 'ROLLBACK') {
          const cur = depth;
          depth = Math.max(0, depth - 1);
          await client.query(`ROLLBACK TO SAVEPOINT sp_f2_${cur}`);
          return client.query(`RELEASE SAVEPOINT sp_f2_${cur}`);
        }
      }
      return (client.query as (q: unknown, p?: unknown[]) => Promise<unknown>)(sql, params);
    },
    release: () => undefined,
  };

  return {
    query: (sql: unknown, params?: unknown[]) =>
      (client.query as (q: unknown, p?: unknown[]) => Promise<unknown>)(sql, params),
    connect: async () => wrappedClient,
  } as unknown as Pool;
}

class MemoryPublicStore implements PublicSubmissionStore {
  values = new Map<string, string>();
  async leer(k: string) { return this.values.get(k) ?? null; }
  async guardar(k: string, v: string) { this.values.set(k, v); }
  async consumir(k: string) { const v = this.values.get(k) ?? null; this.values.delete(k); return v; }
  async cuota() { return true; }
}

async function extraerTextoPdf(bytes: Buffer): Promise<string> {
  const pdf = await PDFDocument.load(bytes);
  const fragmentos: string[] = [];
  for (const [, obj] of pdf.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream) {
      const subtype = obj.dict.get(PDFName.of('Subtype'));
      if (subtype instanceof PDFName && subtype.decodeText() === 'Image') continue;
      let raw = Buffer.from(obj.contents);
      const filter = obj.dict.get(PDFName.of('Filter'));
      if (filter instanceof PDFName && filter.decodeText() === 'FlateDecode') {
        try { raw = zlib.inflateSync(raw); } catch { continue; }
      }
      const txt = raw.toString('latin1');
      for (const m of txt.matchAll(/\(([^()]*)\)/g)) fragmentos.push(m[1].replace(/\\([()\\])/g, '$1'));
      for (const m of txt.matchAll(/<([0-9A-Fa-f]{4,})>/g)) {
        try { fragmentos.push(Buffer.from(m[1], 'hex').toString('latin1')); } catch { /* ignore */ }
      }
    }
  }
  return fragmentos.join(' ');
}

async function contarImagenesPdf(bytes: Buffer): Promise<number> {
  const pdf = await PDFDocument.load(bytes);
  let count = 0;
  for (const [, obj] of pdf.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream) {
      const subtype = obj.dict.get(PDFName.of('Subtype'));
      if (subtype instanceof PDFName && subtype.decodeText() === 'Image') count += 1;
    }
  }
  return count;
}

const describeIntegracion = AUTORIZADO && PG_URL ? describe : describe.skip;

describeIntegracion('FASE 2 — Integración PostgreSQL Real (sigd_renato) + MinIO (sigd-renato-expedientes)', () => {
  let pool: Pool;
  const s3Cleanup: Array<{ bucket: string; key: string }> = [];

  beforeAll(async () => {
    validarDestinoSeguro(PG_URL);
    pool = new Pool({ connectionString: PG_URL });
    const mig = await pool.query<{ total: string; fut: string | null; envios: string | null; cargo: string | null; notif: string | null }>(
      `SELECT (SELECT COUNT(*) FROM public.sigd_migraciones)::text AS total,
              to_regclass('sigd_tra.fut_expediente')::text AS fut,
              to_regclass('sigd_tra.fut_envio_correo')::text AS envios,
              to_regclass('sigd_tra.cargo_recepcion_expediente')::text AS cargo,
              to_regclass('sigd_tra.notificacion_correo_evento')::text AS notif`,
    );
    expect(Number(mig.rows[0]?.total ?? 0)).toBeGreaterThanOrEqual(62);
    expect(mig.rows[0]?.fut).toBe('sigd_tra.fut_expediente');
    expect(mig.rows[0]?.envios).toBe('sigd_tra.fut_envio_correo');
    expect(mig.rows[0]?.cargo).toBe('sigd_tra.cargo_recepcion_expediente');
    expect(mig.rows[0]?.notif).toBe('sigd_tra.notificacion_correo_evento');
  });

  afterAll(async () => {
    const almacen = crearAlmacenAdjuntosMinioPorDefecto();
    for (const obj of s3Cleanup) {
      await almacen.eliminar(obj.key, obj.bucket).catch(() => undefined);
    }
    if (pool) await pool.end();
  });

  async function conRollback<T>(fn: (client: PoolClient, spPool: Pool) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    await client.query('BEGIN');
    const spPool = crearPoolSavepoint(client);
    try {
      return await fn(client, spPool);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  }

  async function asegurarTarifaValidadaEnTx(
    client: PoolClient,
    tipoTramiteId: string,
    importe: string,
    concepto: string,
  ): Promise<void> {
    const existe = await client.query<{ id: string }>(
      `SELECT id::text FROM sigd_tes.tarifa WHERE tipo_tramite_id = $1::uuid AND estado = 'VALIDADA' LIMIT 1`,
      [tipoTramiteId],
    );
    if (existe.rows.length === 0) {
      await client.query(
        `INSERT INTO sigd_tes.tarifa (tipo_tramite_id, importe, moneda, concepto, fuente, vigente_desde, estado, validada_en, origen_catalogo_sha256)
         VALUES ($1::uuid, $2::numeric, 'PEN', $3, 'TUPA_2026_TEST_ROLLBACK', '2026-01-01', 'VALIDADA', now(), $4)`,
        [tipoTramiteId, importe, concepto, 'a'.repeat(64)],
      );
    }
  }

  it('Escenarios 1, 3, 4, 7, 8, 9, 10, 11, 13, 14, 15: radicación externa sin cuenta genera FUT PDF con insignia, persiste veracidad, foliación, SHA-256, trazabilidad, idempotencia y descarga protegida', async () => {
    await conRollback(async (client, spPool) => {
      const tupa = await client.query<{ tipo_tramite_id: string; codigo: string; denominacion: string }>(
        `SELECT tipo_tramite_id::text, codigo, denominacion
           FROM sigd_doc.tipo_tramite_tupa
          WHERE codigo = 'SUZ26-035' AND vigente = TRUE
          LIMIT 1`,
      );
      expect(tupa.rows).toHaveLength(1);
      await asegurarTarifaValidadaEnTx(client, tupa.rows[0].tipo_tramite_id, '25.00', tupa.rows[0].denominacion);
      const prog = await client.query<{ programa_id: string; nombre: string }>(
        `SELECT programa_id::text, nombre FROM sigd_org.programa_estudio WHERE vigente = TRUE ORDER BY codigo LIMIT 1`,
      );
      expect(prog.rows).toHaveLength(1);

      const service = new RadicacionVirtualService(spPool, async () => []);
      const sesionToken = crypto.randomBytes(32).toString('hex');
      const sesionHash = crypto.createHash('sha256').update(sesionToken).digest('hex');

      // Adjuntar requisitos obligatorios reales de SUZ26-035 (sin inventar requisitos ni omitir TUPA)
      const docTupa = await obtenerDocumentacionTramite(client, tupa.rows[0].tipo_tramite_id);
      const reqsObligatorios = [...docTupa.requisitos, ...docTupa.anexos].filter((r) => r.obligatorio);
      const almacen = crearAlmacenAdjuntosMinioPorDefecto();
      const docsAdjuntos: Array<{
        nombreArchivo: string;
        contentType: 'application/pdf';
        tamanoBytes: number;
        hashSha256: string;
        storagePath: string;
        clasificacion: 'EXPEDIENTE' | 'ANEXO';
        requisitoId: string;
      }> = [];
      for (let i = 0; i < reqsObligatorios.length; i++) {
        const pdfDoc = await PDFDocument.create();
        const page = pdfDoc.addPage();
        page.drawText(`Requisito TUPA ${i + 1}`, { x: 50, y: 700, size: 12 });
        const pdfBuf = Buffer.from(await pdfDoc.save());
        const sha = crypto.createHash('sha256').update(pdfBuf).digest('hex');
        const key = `expedientes/2026/${crypto.randomUUID()}.pdf`;
        const up = await almacen.subir(key, pdfBuf, 'application/pdf');
        s3Cleanup.push({ bucket: up.bucket, key: up.s3Key });
        docsAdjuntos.push({
          nombreArchivo: `requisito_tupa_${i + 1}.pdf`,
          contentType: 'application/pdf',
          tamanoBytes: pdfBuf.byteLength,
          hashSha256: sha,
          storagePath: up.s3Key,
          clasificacion: reqsObligatorios[i].clasificacion === 'ANEXO' ? 'ANEXO' : 'EXPEDIENTE',
          requisitoId: reqsObligatorios[i].id,
        });
      }

      const payload = radicacionPublicaSchema.parse({
        asunto: 'Solicito Certificado de Estudios Superiores completos para trámite laboral',
        idTipoTramiteTupa: tupa.rows[0].tipo_tramite_id,
        tipoDocumento: 'DNI',
        numeroDocumento: '71998877',
        nombres: 'Valeria Sofía',
        apellidos: 'Rengifo Panduro',
        nombreSolicitante: 'Valeria Sofía Rengifo Panduro',
        correo: 'valeria.rengifo.test@example.invalid',
        telefono: '961887766',
        domicilio: 'Av. Centenario 450, Callería, Coronel Portillo, Ucayali',
        descripcionSolicitud: 'Solicito certificado oficial correspondiente a los ciclos I al VI aprobados.',
        datosProcedimiento: {
          semestreOCiclo: '2022-I a 2024-II',
          codigoEstudiante: '20220489',
        },
        programaId: prog.rows[0].programa_id,
        totalFolios: docsAdjuntos.length,
        declaracionVeracidad: true,
        versionDeclaracionVeracidad: DECLARACION_VERACIDAD_VERSION,
        aceptaTerminos: true,
        documentos: docsAdjuntos,
      });

      const ipCliente = '190.119.44.77';
      const expectedIpHash = crypto.createHash('sha256').update(ipCliente).digest('hex');

      // 1. Radicación externa sin cuenta
      const resultado = await runWithContext(crearContexto({ ip_origen: ipCliente }), () =>
        service.radicarPublico(payload, sesionHash),
      );

      expect(resultado.cut).toMatch(/^EXP-\d{4}-\d{6}$/);
      expect(resultado.numeroExpediente).toBe(resultado.cut);
      expect(resultado.tokenSeguimiento).toMatch(/^[0-9a-f]{64}$/i);
      expect(resultado.fut).toBeDefined();
      expect(resultado.fut!.paginas).toBeGreaterThanOrEqual(1);
      expect(resultado.totalFolios).toBe(docsAdjuntos.length + resultado.fut!.paginas);

      // 7, 8, 9. Verificar persistencia completa en PostgreSQL
      const futRow = await client.query<{
        fut_id: string;
        expediente_id: string;
        cut: string;
        documento_adjunto_id: string;
        s3_bucket: string;
        s3_key: string;
        sha256_pdf: string;
        veracidad_aceptada: boolean;
        veracidad_version: string;
        veracidad_texto_sha256: string;
        veracidad_ip_hash: string | null;
        folio_inicio: number;
        folio_fin: number;
      }>(
        `SELECT fut_id::text, expediente_id::text, cut, documento_adjunto_id::text,
                s3_bucket, s3_key, sha256_pdf, veracidad_aceptada, veracidad_version,
                veracidad_texto_sha256, veracidad_ip_hash, folio_inicio, folio_fin
           FROM sigd_tra.fut_expediente
          WHERE expediente_id = $1::uuid`,
        [resultado.expedienteId],
      );
      expect(futRow.rows).toHaveLength(1);
      const f = futRow.rows[0];
      s3Cleanup.push({ bucket: f.s3_bucket, key: f.s3_key });

      expect(f.cut).toBe(resultado.cut);
      expect(f.s3_bucket).toBe('sigd-renato-expedientes');
      expect(f.veracidad_aceptada).toBe(true);
      expect(f.veracidad_version).toBe(DECLARACION_VERACIDAD_VERSION);
      expect(f.veracidad_texto_sha256).toBe(DECLARACION_VERACIDAD_TEXTO_SHA256);
      expect(f.veracidad_ip_hash).toBe(expectedIpHash);
      // Orden estricto de foliación: 1. FUT (folio 1..p) -> 2. Anexos presentados (p+1..p+k)
      expect(f.folio_inicio).toBe(1);
      expect(f.folio_fin).toBe(resultado.fut!.paginas);

      const adjRow = await client.query<{ sha256: string; codigo_tipo: string; s3_bucket: string }>(
        `SELECT da.sha256, td.codigo AS codigo_tipo, da.s3_bucket
           FROM sigd_doc.documento_adjunto da
           JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = da.tipo_documental_id
          WHERE da.documento_adjunto_id = $1::uuid`,
        [f.documento_adjunto_id],
      );
      expect(adjRow.rows).toHaveLength(1);
      expect(adjRow.rows[0].codigo_tipo).toBe('FUT');
      expect(adjRow.rows[0].sha256).toBe(f.sha256_pdf);
      expect(adjRow.rows[0].s3_bucket).toBe('sigd-renato-expedientes');

      const folioRow = await client.query<{ folio_inicio: number; folio_fin: number }>(
        `SELECT folio_inicio, folio_fin FROM sigd_tra.expediente_documento_folio
          WHERE expediente_id = $1::uuid AND id_documento = $2::uuid`,
        [resultado.expedienteId, f.documento_adjunto_id],
      );
      expect(folioRow.rows).toEqual([{ folio_inicio: 1, folio_fin: resultado.fut!.paginas }]);

      // 15. Verificar trazabilidad en bitácora WORM
      const auditRow = await client.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total FROM sigd_audit.bitacora_auditoria
          WHERE esquema = 'sigd_tra' AND tabla = 'fut_expediente'
            AND datos_despues->>'expediente_id' = $1`,
        [resultado.expedienteId],
      );
      expect(Number(auditRow.rows[0].total)).toBe(1);

      // 3, 4, 10. Descargar PDF real desde MinIO, verificar SHA-256, insignia y texto
      const descargado = await descargarBytesFutPersistido(spPool, resultado.expedienteId);
      const shaReal = crypto.createHash('sha256').update(descargado.bytes).digest('hex');
      expect(shaReal).toBe(f.sha256_pdf);
      expect(descargado.bytes.subarray(0, 5).toString('ascii')).toBe('%PDF-');
      expect(await contarImagenesPdf(descargado.bytes)).toBeGreaterThanOrEqual(1);

      const textoPdf = await extraerTextoPdf(descargado.bytes);
      expect(textoPdf).toContain(resultado.cut);
      expect(textoPdf).toContain('SUZ26-035');
      expect(textoPdf).toContain('Valeria');
      expect(textoPdf).toContain('71998877');
      expect(textoPdf).toContain('2022-I a 2024-II');
      expect(textoPdf).toContain('20220489');
      expect(textoPdf).toContain(DECLARACION_VERACIDAD_VERSION);

      // 11. Sin proveedor SMTP/Gmail configurado en .env local, debe reportar NO_CONFIGURADO (jamás simular enviado)
      expect(resultado.notificacionCorreo).toBeDefined();
      expect(resultado.notificacionCorreo!.enviado).toBe(false);
      expect(resultado.notificacionCorreo!.estado).toBe('NO_CONFIGURADO');
      expect(resultado.notificacionCorreo!.proveedor).toBe('NINGUNO');

      // 13. Prevención de duplicados en reintento idempotente
      const reintento = await service.radicarPublico(payload, sesionHash);
      expect(reintento.expedienteId).toBe(resultado.expedienteId);
      expect(reintento.cut).toBe(resultado.cut);
      expect(reintento.fut?.futId).toBe(resultado.fut?.futId);

      // Reintento directo del generador FUT también es 100% idempotente
      const futIdempotente = await generarYPersistirFutAutomatico(client, {
        expedienteId: resultado.expedienteId,
        cut: resultado.cut,
        numeroExpediente: resultado.cut,
        anio: resultado.anio,
        tipoTramiteId: tupa.rows[0].tipo_tramite_id,
        canalRadicacion: 'MESA_VIRTUAL_PUBLICA',
        fechaPresentacionEfectiva: new Date(),
        fechaRadicacionLegal: new Date(),
        diferidoPorCorte: false,
        solicitanteTipoDoc: 'DNI',
        solicitanteNumeroDoc: '71998877',
        solicitanteNombre: 'Valeria Sofía Rengifo Panduro',
        solicitanteCorreo: 'valeria.rengifo.test@example.invalid',
        asunto: payload.asunto,
        anexosPresentados: [],
        usuarioActorId: null,
      });
      expect(futIdempotente.resumen.reutilizado).toBe(true);
      expect(futIdempotente.resumen.futId).toBe(f.fut_id);

      const countFut = await client.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total FROM sigd_tra.fut_expediente WHERE expediente_id = $1::uuid`,
        [resultado.expedienteId],
      );
      expect(Number(countFut.rows[0].total)).toBe(1);

      // 14. Descarga HTTP del FUT persistido: 403 sin credenciales, 200 con tokenSeguimiento y con sesión pública
      const app = express();
      app.use(express.json());
      app.use(contextMiddleware);
      app.use('/api/v1/tramites/publico', crearRouterRadicacionPublica(spPool, new MemoryPublicStore(), service));
      app.use(errorMiddleware);

      const sinCred = await request(app).get(`/api/v1/tramites/publico/expedientes/${resultado.expedienteId}/fut/pdf`);
      expect(sinCred.status).toBe(403);

      const conToken = await request(app)
        .get(`/api/v1/tramites/publico/expedientes/${resultado.expedienteId}/fut/pdf`)
        .set('X-SIGD-Public-Tracking-Token', resultado.tokenSeguimiento!)
        .buffer(true)
        .parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on('data', (c) => chunks.push(Buffer.from(c)));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        });
      expect(conToken.status).toBe(200);
      expect(conToken.headers['content-type']).toContain('application/pdf');
      expect(conToken.headers['x-sigd-fut-sha256']).toBe(f.sha256_pdf);
      expect(crypto.createHash('sha256').update(conToken.body as Buffer).digest('hex')).toBe(f.sha256_pdf);

      const conSesion = await request(app)
        .get(`/api/v1/tramites/publico/expedientes/${resultado.cut}/fut`)
        .set('X-SIGD-Public-Session', sesionToken);
      expect(conSesion.status).toBe(200);
      expect(conSesion.body.fut.sha256Pdf).toBe(f.sha256_pdf);
      expect(conSesion.body.enviosCorreo).toHaveLength(1);
    });
  });

  it('Escenarios 2, 5, 6, 11, 12, 14: usuario interno autenticado, múltiples procedimientos TUPA, bloqueo sin veracidad, fallo y reintento de correo sin duplicar FUT', async () => {
    await conRollback(async (client, spPool) => {
      // Crear persona + cuenta interna temporal dentro del ROLLBACK
      const personaRes = await client.query<{ id_persona: string }>(
        `INSERT INTO sigd_auth.persona (tipo, id_documento) VALUES ('NATURAL', '72884411') RETURNING id_persona::text`,
      );
      const idPersona = personaRes.rows[0].id_persona;
      await client.query(
        `INSERT INTO sigd_auth.persona_natural (id_persona, nombres, apellidos, nombre_completo, correo, telefono)
         VALUES ($1::uuid, 'Mateo', 'Paredes Lozano', 'Mateo Paredes Lozano', 'mateo.paredes.test@example.invalid', '961334455')`,
        [idPersona],
      );
      const cuentaRes = await client.query<{ id_usuario: string }>(
        `INSERT INTO sigd_auth.cuenta_usuario (id_persona, usuario, correo, password_hash, activo)
         VALUES ($1::uuid, 'mateo.paredes.test', 'mateo.paredes.test@example.invalid', '$argon2id$v=19$m=65536,t=3,p=4$dGVzdHNhbHQ$dGVzdGhhc2g', TRUE)
         RETURNING id_usuario::text`,
        [idPersona],
      );
      const idUsuario = cuentaRes.rows[0].id_usuario;

      // Buscar dos procedimientos TUPA distintos (ej. uno de idiomas y otro de venta/alquiler/constancia sin anexos obligatorios)
      const procs = await client.query<{ tipo_tramite_id: string; codigo: string; denominacion: string }>(
        `SELECT tipo_tramite_id::text, codigo, denominacion
           FROM sigd_doc.tipo_tramite_tupa
          WHERE vigente = TRUE AND codigo IN ('SUZ26-006', 'SUZ26-019')
          ORDER BY codigo`,
      );
      expect(procs.rows.length).toBe(2);
      const [procIdioma, procVenta] = procs.rows;
      await asegurarTarifaValidadaEnTx(client, procIdioma.tipo_tramite_id, '0.00', procIdioma.denominacion);
      await asegurarTarifaValidadaEnTx(client, procVenta.tipo_tramite_id, '0.00', procVenta.denominacion);

      const service = new RadicacionVirtualService(spPool, async () => []);

      // 6. Bloqueo HTTP sin declaración de veracidad para usuario interno
      const app = express();
      app.use(express.json());
      app.use(contextMiddleware);
      app.use('/api/v1', crearRouterTramites(spPool, async () => []));
      app.use(errorMiddleware);

      const jwt = firmarTokenAcceso({ sub: idUsuario });
      const rechazoSinVeracidad = await request(app)
        .post('/api/v1/tramites/radicacion-virtual')
        .set('Authorization', `Bearer ${jwt}`)
        .send({
          asunto: 'Solicitud de certificado de idioma ingles nivel basico',
          idTipoTramiteTupa: procIdioma.tipo_tramite_id,
          tipoDocumento: 'DNI',
          numeroDocumento: '72884411',
          nombreSolicitante: 'Mateo Paredes Lozano',
          correo: 'mateo.paredes.test@example.invalid',
          totalFolios: 0,
          declaracionVeracidad: false,
          documentos: [],
        });
      expect(rechazoSinVeracidad.status).toBe(400);

      // 5. Verificar campos dinámicos distintos por procedimiento vía HTTP
      const campos1 = await request(app).get(`/api/v1/tramites/procedimientos/${procIdioma.tipo_tramite_id}/campos-fut`);
      const campos2 = await request(app).get(`/api/v1/tramites/procedimientos/${procVenta.tipo_tramite_id}/campos-fut`);
      expect(campos1.status).toBe(200);
      expect(campos2.status).toBe(200);
      expect(campos1.body.campos.map((c: { clave: string }) => c.clave)).not.toEqual(
        campos2.body.campos.map((c: { clave: string }) => c.clave),
      );

      // 2. Radicación interna autenticada #1 (Idioma)
      const rad1 = await service.radicar(
        radicacionVirtualSchema.parse({
          asunto: 'Solicito constancia de culminacion de ingles basico',
          idTipoTramiteTupa: procIdioma.tipo_tramite_id,
          tipoDocumento: 'DNI',
          numeroDocumento: '72884411',
          nombreSolicitante: 'Mateo Paredes Lozano',
          correo: 'mateo.paredes.test@example.invalid',
          telefono: '961334455',
          datosProcedimiento: { idioma: 'Inglés', nivelAcademico: 'Básico', periodoEvaluacion: '2026-I' },
          totalFolios: 0,
          declaracionVeracidad: true,
          documentos: [],
        }),
        idUsuario,
      );
      expect(rad1.fut).toBeDefined();

      // Radicación interna autenticada #2 (Venta de producto institucional)
      const rad2 = await service.radicar(
        radicacionVirtualSchema.parse({
          asunto: 'Solicito adquisicion de producto agricola institucional',
          idTipoTramiteTupa: procVenta.tipo_tramite_id,
          tipoDocumento: 'DNI',
          numeroDocumento: '72884411',
          nombreSolicitante: 'Mateo Paredes Lozano',
          correo: 'mateo.paredes.test@example.invalid',
          datosProcedimiento: { cantidadSolicitada: '25', fechaEntregaEstimada: '2026-06-15' },
          totalFolios: 0,
          declaracionVeracidad: true,
          documentos: [],
        }),
        idUsuario,
      );
      expect(rad2.fut).toBeDefined();

      const fut1Meta = await obtenerFutYEnviosPorExpedienteOCut(spPool, rad1.expedienteId);
      const fut2Meta = await obtenerFutYEnviosPorExpedienteOCut(spPool, rad2.expedienteId);
      expect(fut1Meta).not.toBeNull();
      expect(fut2Meta).not.toBeNull();
      s3Cleanup.push({ bucket: fut1Meta!.fut.s3Bucket, key: fut1Meta!.fut.s3Key });
      s3Cleanup.push({ bucket: fut2Meta!.fut.s3Bucket, key: fut2Meta!.fut.s3Key });

      // Verificar que ambos PDFs reflejan sus propios datos y campos particulares
      const pdf1 = await descargarBytesFutPersistido(spPool, rad1.expedienteId);
      const pdf2 = await descargarBytesFutPersistido(spPool, rad2.expedienteId);
      expect(await extraerTextoPdf(pdf1.bytes)).toContain('2026-I');
      expect(await extraerTextoPdf(pdf2.bytes)).toContain('2026-06-15');

      // 12. Fallo real de correo + reintento exitoso en PostgreSQL real SIN duplicar FUT ni expediente
      const falloProvider = {
        estaConfiguradoGmailApi: () => false,
        estaConfiguradoSmtp: () => true,
        enviar: vi.fn(async () => {
          throw new Error('ECONNREFUSED smtp.gmail.com:465');
        }),
      } as unknown as EmailService;

      const intentoFallido = await enviarCorreoFutExpediente(spPool, {
        expedienteId: rad1.expedienteId,
        emailServiceOverride: falloProvider,
        solicitadoPorUsuarioId: idUsuario,
      });
      expect(intentoFallido.enviado).toBe(false);
      expect(intentoFallido.estado).toBe('FALLIDO');
      expect(intentoFallido.intentoNumero).toBe(2); // #1 fue NO_CONFIGURADO en radicar()

      // Reintento #3 con proveedor real verificado y adjunto PDF íntegro
      let shaAdjuntoEnviado = '';
      const okProvider = {
        estaConfiguradoGmailApi: () => true,
        estaConfiguradoSmtp: () => false,
        enviar: vi.fn(async (opts: { attachments?: Array<{ filename: string; content: Buffer | string }> }) => {
          const att = opts.attachments?.[0];
          expect(att?.filename).toBe(`FUT_${rad1.cut}.pdf`);
          shaAdjuntoEnviado = crypto.createHash('sha256').update(Buffer.from(att!.content)).digest('hex');
          return {
            messageId: 'gmail-int-real-999111',
            response: '250 2.0.0 Gmail API OK',
            accepted: ['mateo.paredes.test@example.invalid'],
            modoEnvio: 'GMAIL_API' as const,
            idempotencyKey: 'int-k3',
            destinatarioFinal: 'mateo.paredes.test@example.invalid',
            destinatarioOriginal: 'mateo.paredes.test@example.invalid',
          };
        }),
      } as unknown as EmailService;

      const intentoExitoso = await enviarCorreoFutExpediente(spPool, {
        expedienteId: rad1.expedienteId,
        emailServiceOverride: okProvider,
        solicitadoPorUsuarioId: idUsuario,
      });
      expect(intentoExitoso.enviado).toBe(true);
      expect(intentoExitoso.estado).toBe('ACEPTADO_GMAIL');
      expect(intentoExitoso.confirmacionLecturaDisponible).toBe(false);
      expect(intentoExitoso.intentoNumero).toBe(3);
      expect(intentoExitoso.messageId).toBe('gmail-int-real-999111');
      expect(shaAdjuntoEnviado).toBe(rad1.fut!.sha256Pdf);

      // Protección contra envíos duplicados: repetir el envío de un evento ya ACEPTADO_GMAIL NO dispara otro correo
      const intentoDuplicado = await enviarCorreoFutExpediente(spPool, {
        expedienteId: rad1.expedienteId,
        emailServiceOverride: okProvider,
        solicitadoPorUsuarioId: idUsuario,
      });
      expect(intentoDuplicado.omitidoPorDuplicado).toBe(true);
      expect(intentoDuplicado.estado).toBe('ACEPTADO_GMAIL');
      expect(vi.mocked(okProvider.enviar)).toHaveBeenCalledTimes(1);

      // Verificar historial completo de 3 intentos y EXACTAMENTE 1 FUT + 1 expediente
      const historial = await obtenerFutYEnviosPorExpedienteOCut(spPool, rad1.expedienteId);
      expect(historial!.enviosCorreo.map((e) => [e.intentoNumero, e.estado])).toEqual([
        [3, 'ENVIADO'],
        [2, 'FALLIDO'],
        [1, 'NO_CONFIGURADO'],
      ]);
      const countExp = await client.query<{ futs: string; exps: string }>(
        `SELECT (SELECT COUNT(*) FROM sigd_tra.fut_expediente WHERE expediente_id = $1::uuid)::text AS futs,
                (SELECT COUNT(*) FROM sigd_tra.expediente WHERE expediente_id = $1::uuid)::text AS exps`,
        [rad1.expedienteId],
      );
      expect(countExp.rows[0]).toEqual({ futs: '1', exps: '1' });

      // 14. Descarga HTTP autenticada con JWT del titular devuelve mismo SHA-256 sin regenerar
      const dlAuth = await request(app)
        .get(`/api/v1/tramites/expedientes/${rad1.expedienteId}/fut/pdf`)
        .set('Authorization', `Bearer ${jwt}`)
        .buffer(true)
        .parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on('data', (c) => chunks.push(Buffer.from(c)));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        });
      expect(dlAuth.status).toBe(200);
      expect(crypto.createHash('sha256').update(dlAuth.body as Buffer).digest('hex')).toBe(rad1.fut!.sha256Pdf);
    });
  });

  it('Cargo de Recepción PDF independiente, 2.° correo idempotente, Consulta Pública y compatibilidad con expedientes históricos anteriores', async () => {
    await conRollback(async (client, spPool) => {
      // Crear operador real de Mesa de Partes dentro del ROLLBACK
      const opPers = await client.query<{ id_persona: string }>(
        `INSERT INTO sigd_auth.persona (tipo, id_documento) VALUES ('NATURAL', '40112233') RETURNING id_persona::text`,
      );
      await client.query(
        `INSERT INTO sigd_auth.persona_natural (id_persona, nombres, apellidos, nombre_completo, correo, telefono)
         VALUES ($1::uuid, 'Lucía Fernanda', 'Tuesta Vela', 'Lucía Fernanda Tuesta Vela', 'lucia.mp.test@example.invalid', '961112233')`,
        [opPers.rows[0].id_persona],
      );
      const opCuenta = await client.query<{ id_usuario: string }>(
        `INSERT INTO sigd_auth.cuenta_usuario (id_persona, usuario, correo, password_hash, activo)
         VALUES ($1::uuid, 'lucia.mp.test', 'lucia.mp.test@example.invalid', '$argon2id$v=19$m=65536,t=3,p=4$dGVzdHNhbHQ$dGVzdGhhc2g', TRUE)
         RETURNING id_usuario::text`,
        [opPers.rows[0].id_persona],
      );
      const idOperadorMp = opCuenta.rows[0].id_usuario;

      const rolMp = await client.query<{ rol_id: string }>(`SELECT rol_id::text FROM sigd_org.rol_sistema WHERE codigo = 'MESA_PARTES' LIMIT 1`);
      const areaMp = await client.query<{ area_id: string; institucion_id: string }>(`SELECT area_id::text, institucion_id::text FROM sigd_org.area WHERE codigo = 'MP' LIMIT 1`);
      const cargoMp = await client.query<{ cargo_id: string }>(
        `SELECT cargo_id::text FROM sigd_org.cargo WHERE vigente = TRUE ORDER BY (codigo ILIKE '%MESA%' OR nombre ILIKE '%Mesa%' OR nombre ILIKE '%Trámite%') DESC, codigo ASC LIMIT 1`,
      );
      if (rolMp.rows[0] && areaMp.rows[0]) {
        await client.query(
          `INSERT INTO sigd_auth.usuario_institucion (id_usuario, institucion_id, activo) VALUES ($1::uuid, $2::uuid, TRUE) ON CONFLICT DO NOTHING`,
          [idOperadorMp, areaMp.rows[0].institucion_id],
        );
        if (cargoMp.rows[0]) {
          await client.query(
            `INSERT INTO sigd_org.asignacion_personal (id_usuario, cargo_id, area_id, institucion_id) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid)`,
            [idOperadorMp, cargoMp.rows[0].cargo_id, areaMp.rows[0].area_id, areaMp.rows[0].institucion_id],
          );
        }
        await client.query(
          `INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id, area_id, institucion_id, vigente_desde) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, now() - interval '1 day')`,
          [idOperadorMp, rolMp.rows[0].rol_id, areaMp.rows[0].area_id, areaMp.rows[0].institucion_id],
        );
        await client.query(
          `INSERT INTO sigd_auth.operador_identidad (id_usuario, operador_id) VALUES ($1::uuid, $2) ON CONFLICT DO NOTHING`,
          [idOperadorMp, Math.floor(600000 + Math.random() * 200000)],
        );
      }

      // 1. Expediente HISTÓRICO anterior (sin fut_expediente ni declaración de veracidad)
      const histPers = await client.query<{ id_persona: string }>(
        `INSERT INTO sigd_auth.persona (tipo, id_documento) VALUES ('NATURAL', '40998811') RETURNING id_persona::text`,
      );
      await client.query(
        `INSERT INTO sigd_auth.persona_natural (id_persona, nombres, apellidos, nombre_completo, correo)
         VALUES ($1::uuid, 'Jorge', 'Salas Hist', 'Jorge Salas Hist', 'jorge.hist@example.invalid')`,
        [histPers.rows[0].id_persona],
      );
      const tupaHist = await client.query<{ tipo_tramite_id: string }>(
        `SELECT tipo_tramite_id::text FROM sigd_doc.tipo_tramite_tupa WHERE codigo = 'SUZ26-006' LIMIT 1`,
      );
      const tipoFut = await client.query<{ tipo_documental_id: string }>(
        `SELECT tipo_documental_id::text FROM sigd_doc.tipo_documento WHERE codigo = 'FUT' LIMIT 1`,
      );
      const cutHist = 'EXP-2025-990001';
      const expDocHist = await client.query<{ expediente_id: string }>(
        `INSERT INTO sigd_doc.expediente (tipo_tramite_id, codigo_expediente, asunto, solicitante_id, fecha_registro, area_actual_id)
         VALUES ($1::uuid, $2, 'Expediente histórico previo a FASE 2', $3::uuid, now() - interval '30 days', $4::uuid)
         RETURNING expediente_id::text`,
        [tupaHist.rows[0].tipo_tramite_id, cutHist, histPers.rows[0].id_persona, areaMp.rows[0]?.area_id ?? null],
      );
      const expHistId = expDocHist.rows[0].expediente_id;
      await client.query(
        `INSERT INTO sigd_tra.expediente (expediente_id, codigo_expediente, numero, dni_solicitante, tipo_documental_id, solicitante_id, area_destino_id, fecha_radicacion)
         VALUES ($1::uuid, $2, $2, '40998811', $3::uuid, $4::uuid, $5::uuid, now() - interval '30 days')`,
        [expHistId, cutHist, tipoFut.rows[0].tipo_documental_id, histPers.rows[0].id_persona, areaMp.rows[0]?.area_id ?? null],
      );
      await client.query(
        `INSERT INTO sigd_tra.asiento_registro (expediente_id, fecha_ingreso, canal_ingreso, asunto, remitente_id)
         VALUES ($1::uuid, now() - interval '30 days', 'MESA_VIRTUAL', 'Expediente histórico previo a FASE 2', $2::uuid)`,
        [expHistId, histPers.rows[0].id_persona],
      );

      // Consultar expediente histórico: funciona sin FUT y no crea FUT retroactivo
      const consultaSvc = new ConsultaPublicaService(spPool);
      const consultaHist = await consultaSvc.consultarPorCut({ cut: cutHist }, { esFuncionario: true });
      expect(consultaHist.cut).toBe(cutHist);
      expect(consultaHist.futResumen).toBeUndefined();

      // Recepcionar expediente histórico en Mesa de Partes: emite Cargo de Recepción PDF con identidad real del operador
      const recHist = await runWithContext(
        crearContexto({ usuario_id: idOperadorMp, unidad_organica_id: areaMp.rows[0]?.area_id ?? null }),
        () => recepcionarExpediente(client, expHistId, { canalRecepcion: 'MESA_VIRTUAL', generarCargo: true }),
      );
      expect(recHist.nuevoEstado).toBe('RECEPCIONADO');
      expect(recHist.cargoRecepcion).toBeDefined();
      expect(recHist.cargoRecepcion!.operadorNombreCompleto).toBe('Lucía Fernanda Tuesta Vela');
      expect(recHist.cargoRecepcion!.areaAtencionNombre).toMatch(/Mesa de Partes/i);
      if (recHist.cargoS3Subido) {
        s3Cleanup.push({ bucket: recHist.cargoS3Subido.bucket, key: recHist.cargoS3Subido.s3Key });
      }

      // Verificar que NO se creó FUT retroactivo ni declaración de veracidad al expediente histórico
      const futHistCount = await client.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total FROM sigd_tra.fut_expediente WHERE expediente_id = $1::uuid`,
        [expHistId],
      );
      expect(Number(futHistCount.rows[0].total)).toBe(0);

      // Verificar Cargo PDF almacenado en MinIO y texto del operador real
      const pdfCargo = await descargarBytesCargoRecepcionPersistido(spPool, expHistId);
      expect(crypto.createHash('sha256').update(pdfCargo.bytes).digest('hex')).toBe(recHist.cargoRecepcion!.sha256Pdf);
      const textoCargo = await extraerTextoPdf(pdfCargo.bytes);
      expect(textoCargo).toContain(cutHist);
      expect(textoCargo).toContain('Tuesta Vela');

      // Verificar 2.° correo independiente (RECEPCION_CARGO) con mismo PDF adjunto y protección anti-duplicado
      let shaCargoCorreo = '';
      const okGmail = {
        estaConfiguradoGmailApi: () => true,
        estaConfiguradoSmtp: () => false,
        enviar: vi.fn(async (opts: { attachments?: Array<{ filename: string; content: Buffer | string }> }) => {
          expect(opts.attachments?.[0]?.filename).toBe(`Cargo_Recepcion_${cutHist}.pdf`);
          shaCargoCorreo = crypto.createHash('sha256').update(Buffer.from(opts.attachments![0].content)).digest('hex');
          return {
            messageId: 'gmail-cargo-001',
            response: '250 2.0.0 Gmail API OK',
            accepted: ['jorge.hist@example.invalid'],
            modoEnvio: 'GMAIL_API' as const,
            idempotencyKey: 'cargo-k1',
            destinatarioFinal: 'jorge.hist@example.invalid',
            destinatarioOriginal: 'jorge.hist@example.invalid',
          };
        }),
      } as unknown as EmailService;

      const envCargo1 = await enviarCorreoCargoRecepcion(spPool, {
        expedienteId: expHistId,
        emailServiceOverride: okGmail,
        solicitadoPorUsuarioId: idOperadorMp,
      });
      expect(envCargo1?.estado).toBe('ACEPTADO_GMAIL');
      expect(envCargo1?.confirmacionLecturaDisponible).toBe(false);
      expect(shaCargoCorreo).toBe(recHist.cargoRecepcion!.sha256Pdf);

      const envCargo2 = await enviarCorreoCargoRecepcion(spPool, {
        expedienteId: expHistId,
        emailServiceOverride: okGmail,
        solicitadoPorUsuarioId: idOperadorMp,
      });
      expect(envCargo2?.omitidoPorDuplicado).toBe(true);
      expect(vi.mocked(okGmail.enviar)).toHaveBeenCalledTimes(1);

      // Verificar Consulta Pública incluye cargoRecepcion con operador y permite descarga protegida
      const consultaTrasRec = await consultaSvc.consultarPorCut({ cut: cutHist }, { esFuncionario: true });
      expect(consultaTrasRec.cargoRecepcion?.operadorNombreCompleto).toBe('Lucía Fernanda Tuesta Vela');
      expect(consultaTrasRec.cargoRecepcion?.descargable).toBe(true);
    });
  });

  it('4 Casos DEMO reales (Certificado Estudios, Certificado Inglés, Venta Productos, Alquiler Ambientes): FUT + Cargo de Recepción + foliación + consulta pública + evidencia PDF real', async () => {
    const prevDemoMarca = process.env.SIGD_DEMO_MARCA_PDF;
    process.env.SIGD_DEMO_MARCA_PDF = 'true';
    const dirEvidencia = 'C:\\Users\\Liz\\.gemini\\antigravity\\brain\\7371768d-779f-4ac9-a5fd-77e897fda9ff\\evidencia_demo_fase2';
    fs.mkdirSync(dirEvidencia, { recursive: true });

    try {
      await conRollback(async (client, spPool) => {
        // Operador Mesa de Partes real para los 4 casos DEMO
        const opPers = await client.query<{ id_persona: string }>(
          `INSERT INTO sigd_auth.persona (tipo, id_documento) VALUES ('NATURAL', '41223344') RETURNING id_persona::text`,
        );
        await client.query(
          `INSERT INTO sigd_auth.persona_natural (id_persona, nombres, apellidos, nombre_completo, correo)
           VALUES ($1::uuid, 'Andrea Milagros', 'Rojas Pinedo', 'Andrea Milagros Rojas Pinedo', 'andrea.mp.demo@example.invalid')`,
          [opPers.rows[0].id_persona],
        );
        const opCuenta = await client.query<{ id_usuario: string }>(
          `INSERT INTO sigd_auth.cuenta_usuario (id_persona, usuario, correo, password_hash, activo)
           VALUES ($1::uuid, 'andrea.mp.demo', 'andrea.mp.demo@example.invalid', '$argon2id$v=19$m=65536,t=3,p=4$dGVzdHNhbHQ$dGVzdGhhc2g', TRUE)
           RETURNING id_usuario::text`,
          [opPers.rows[0].id_persona],
        );
        const idOpMp = opCuenta.rows[0].id_usuario;
        const rolMp = await client.query<{ rol_id: string }>(`SELECT rol_id::text FROM sigd_org.rol_sistema WHERE codigo = 'MESA_PARTES' LIMIT 1`);
        const areaMp = await client.query<{ area_id: string; institucion_id: string }>(`SELECT area_id::text, institucion_id::text FROM sigd_org.area WHERE codigo = 'MP' LIMIT 1`);
        const cargoMp = await client.query<{ cargo_id: string }>(
          `SELECT cargo_id::text FROM sigd_org.cargo WHERE vigente = TRUE ORDER BY (codigo ILIKE '%MESA%' OR nombre ILIKE '%Mesa%' OR nombre ILIKE '%Trámite%') DESC, codigo ASC LIMIT 1`,
        );
        if (rolMp.rows[0] && areaMp.rows[0]) {
          await client.query(
            `INSERT INTO sigd_auth.usuario_institucion (id_usuario, institucion_id, activo) VALUES ($1::uuid, $2::uuid, TRUE) ON CONFLICT DO NOTHING`,
            [idOpMp, areaMp.rows[0].institucion_id],
          );
          if (cargoMp.rows[0]) {
            await client.query(
              `INSERT INTO sigd_org.asignacion_personal (id_usuario, cargo_id, area_id, institucion_id) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid)`,
              [idOpMp, cargoMp.rows[0].cargo_id, areaMp.rows[0].area_id, areaMp.rows[0].institucion_id],
            );
          }
          await client.query(
            `INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id, area_id, institucion_id, vigente_desde) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, now() - interval '1 day')`,
            [idOpMp, rolMp.rows[0].rol_id, areaMp.rows[0].area_id, areaMp.rows[0].institucion_id],
          );
          await client.query(
            `INSERT INTO sigd_auth.operador_identidad (id_usuario, operador_id) VALUES ($1::uuid, $2) ON CONFLICT DO NOTHING`,
            [idOpMp, Math.floor(700000 + Math.random() * 200000)],
          );
        }

        const prog = await client.query<{ programa_id: string }>(
          `SELECT programa_id::text FROM sigd_org.programa_estudio WHERE vigente = TRUE ORDER BY codigo LIMIT 1`,
        );
        const almacen = crearAlmacenAdjuntosMinioPorDefecto();
        const radService = new RadicacionVirtualService(spPool, async () => []);
        const consultaSvc = new ConsultaPublicaService(spPool);

        const casos = [
          {
            slug: '01_certificado_estudios_SUZ26-035',
            codigo: 'SUZ26-035',
            tarifa: '0.00',
            dni: '75000001',
            nombres: 'Carlos',
            apellidos: 'Mendoza Vela',
            asunto: 'DEMO: Solicito Certificado de Estudios Superiores completos',
            descripcion: 'Solicito la emisión de mi certificado oficial de estudios correspondientes a los seis semestres aprobados.',
            datosProcedimiento: { codigoEstudiante: '20220145', anioIngreso: '2022', semestreOCiclo: 'I al VI semestre', turno: 'Mañana' },
            programaId: prog.rows[0].programa_id,
          },
          {
            slug: '02_certificado_ingles_SUZ26-006',
            codigo: 'SUZ26-006',
            tarifa: '0.00',
            dni: '75000002',
            nombres: 'Sofía',
            apellidos: 'Paredes Ríos',
            asunto: 'DEMO: Solicito Certificado de Inglés nivel intermedio',
            descripcion: 'Solicito el certificado oficial por haber aprobado el nivel intermedio en el Centro de Idiomas.',
            datosProcedimiento: { idioma: 'Inglés', nivelAcademico: 'Intermedio', periodoEvaluacion: '2026-I' },
          },
          {
            slug: '03_venta_productos_SUZ26-019',
            codigo: 'SUZ26-019',
            tarifa: '0.00',
            dni: '75000003',
            nombres: 'Raúl',
            apellidos: 'Shupingahua Torres',
            asunto: 'DEMO: Solicito adquisición de mangos de producción institucional',
            descripcion: 'Solicito confirmar disponibilidad de stock para la compra de 15 kilogramos de mango.',
            datosProcedimiento: { detalleProductoServicio: 'Mango criollo cosecha institucional', cantidadSolicitada: '15 kg', fechaEntregaEstimada: '2026-06-20' },
          },
          {
            slug: '04_alquiler_ambientes_SUZ26-016',
            codigo: 'SUZ26-016',
            tarifa: '0.00',
            dni: '75000004',
            nombres: 'Elena',
            apellidos: 'Lozano Campos',
            asunto: 'DEMO: Solicito alquiler del Auditorio institucional para seminario técnico',
            descripcion: 'Solicito autorización de uso del auditorio para jornada académica de capacitación tecnológica.',
            datosProcedimiento: { fechaSolicitada: '2026-07-10', horarioSolicitado: '08:30 a 13:00', actividadEvento: 'Seminario de Innovación Tecnológica', cantidadUnidadesHoras: '1 jornada' },
          },
        ] as const;

        for (const caso of casos) {
          const tupaRes = await client.query<{ tipo_tramite_id: string; denominacion: string }>(
            `SELECT tipo_tramite_id::text, denominacion FROM sigd_doc.tipo_tramite_tupa WHERE codigo = $1 AND vigente = TRUE LIMIT 1`,
            [caso.codigo],
          );
          expect(tupaRes.rows).toHaveLength(1);
          const tipoTramiteId = tupaRes.rows[0].tipo_tramite_id;
          await asegurarTarifaValidadaEnTx(client, tipoTramiteId, caso.tarifa, tupaRes.rows[0].denominacion);

          // Verificar configuración diferenciada de Requerimientos vs Anexos propia del procedimiento
          const docCfg = await obtenerDocumentacionTramite(spPool, tipoTramiteId);
          expect(docCfg.requerimientosProcedimiento.length).toBeGreaterThanOrEqual(1);
          expect(docCfg.anexosProcedimiento.some((a) => a.codigo === 'FUT' || a.codigo === 'COMPROBANTE_PAGO')).toBe(false);

          // Adjuntar únicamente los anexos obligatorios reales del procedimiento TUPA (si tiene)
          const oblig = [...docCfg.requisitos, ...docCfg.anexos].filter((r) => r.obligatorio);
          const docsAdj: Array<{
            nombreArchivo: string;
            contentType: 'application/pdf';
            tamanoBytes: number;
            hashSha256: string;
            storagePath: string;
            clasificacion: 'EXPEDIENTE' | 'ANEXO';
            requisitoId: string;
          }> = [];
          for (let i = 0; i < oblig.length; i++) {
            const d = await PDFDocument.create();
            d.addPage().drawText(`Anexo DEMO ${caso.codigo} - ${oblig[i].nombre}`, { x: 40, y: 720, size: 11 });
            const b = Buffer.from(await d.save());
            const up = await almacen.subir(`expedientes/2026/${crypto.randomUUID()}.pdf`, b, 'application/pdf');
            s3Cleanup.push({ bucket: up.bucket, key: up.s3Key });
            docsAdj.push({
              nombreArchivo: `anexo_${caso.codigo.toLowerCase()}_${i + 1}.pdf`,
              contentType: 'application/pdf',
              tamanoBytes: b.byteLength,
              hashSha256: crypto.createHash('sha256').update(b).digest('hex'),
              storagePath: up.s3Key,
              clasificacion: oblig[i].clasificacion === 'ANEXO' ? 'ANEXO' : 'EXPEDIENTE',
              requisitoId: oblig[i].id,
            });
          }

          const sesionHash = crypto.createHash('sha256').update(crypto.randomBytes(32).toString('hex')).digest('hex');
          const rad = await radService.radicarPublico(
            radicacionPublicaSchema.parse({
              asunto: caso.asunto,
              idTipoTramiteTupa: tipoTramiteId,
              tipoDocumento: 'DNI',
              numeroDocumento: caso.dni,
              nombres: caso.nombres,
              apellidos: caso.apellidos,
              nombreSolicitante: `${caso.nombres} ${caso.apellidos}`,
              correo: `${caso.slug}@example.invalid`,
              telefono: '961555444',
              domicilio: 'Jr. Ucayali 123, Callería, Pucallpa',
              descripcionSolicitud: caso.descripcion,
              datosProcedimiento: { ...caso.datosProcedimiento },
              ...('programaId' in caso ? { programaId: caso.programaId } : {}),
              totalFolios: docsAdj.length,
              declaracionVeracidad: true,
              aceptaTerminos: true,
              documentos: docsAdj,
            }),
            sesionHash,
          );

          expect(rad.fut).toBeDefined();
          expect(rad.fut!.folioInicio).toBe(1);
          const futMeta = await obtenerFutYEnviosPorExpedienteOCut(spPool, rad.expedienteId);
          s3Cleanup.push({ bucket: futMeta!.fut.s3Bucket, key: futMeta!.fut.s3Key });

          const futBytes = await descargarBytesFutPersistido(spPool, rad.expedienteId);
          const txtFut = await extraerTextoPdf(futBytes.bytes);
          expect(txtFut).toContain('DEMOSTRACION');
          expect(txtFut).toContain(rad.cut);
          expect(txtFut).toContain(caso.codigo);

          // Recepción formal en Mesa de Partes -> Cargo de Recepción PDF independiente
          const rec = await runWithContext(
            crearContexto({ usuario_id: idOpMp, unidad_organica_id: areaMp.rows[0]?.area_id ?? null }),
            () => recepcionarExpediente(client, rad.expedienteId, { canalRecepcion: 'MESA_VIRTUAL', generarCargo: true, observaciones: `Recepción DEMO ${caso.codigo}` }),
          );
          expect(rec.nuevoEstado).toBe('RECEPCIONADO');
          expect(rec.cargoRecepcion).toBeDefined();
          expect(rec.cargoRecepcion!.operadorNombreCompleto).toBe('Andrea Milagros Rojas Pinedo');
          expect(rec.cargoRecepcion!.folioInicio).toBe(rad.fut!.paginas + docsAdj.length + 1);
          if (rec.cargoS3Subido) {
            s3Cleanup.push({ bucket: rec.cargoS3Subido.bucket, key: rec.cargoS3Subido.s3Key });
          }

          const cargoMeta = await obtenerCargoRecepcionPorExpedienteOCut(spPool, rad.expedienteId);
          expect(cargoMeta).not.toBeNull();
          const cargoBytes = await descargarBytesCargoRecepcionPersistido(spPool, rad.expedienteId);
          const txtCargo = await extraerTextoPdf(cargoBytes.bytes);
          expect(txtCargo).toContain('DEMOSTRACION');
          expect(txtCargo).toContain('Andrea Milagros Rojas Pinedo');

          // Consulta Pública devuelve ambos documentos descargables
          const cons = await consultaSvc.consultarPorCut({ cut: rad.cut }, { esTitular: true });
          expect(cons.futResumen?.descargable).toBe(true);
          expect(cons.cargoRecepcion?.descargable).toBe(true);
          expect(cons.cargoRecepcion?.operadorNombreCompleto).toBe('Andrea Milagros Rojas Pinedo');

          // Guardar evidencia PDF real generada por el sistema (FUT + Cargo de Recepción)
          fs.writeFileSync(path.join(dirEvidencia, `DEMO_${caso.slug}_FUT.pdf`), futBytes.bytes);
          fs.writeFileSync(path.join(dirEvidencia, `DEMO_${caso.slug}_CARGO_RECEPCION.pdf`), cargoBytes.bytes);
        }
      });
    } finally {
      if (prevDemoMarca === undefined) delete process.env.SIGD_DEMO_MARCA_PDF;
      else process.env.SIGD_DEMO_MARCA_PDF = prevDemoMarca;
    }
  });
});
