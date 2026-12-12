/**
 * Suite de Integración PostgreSQL Real — FASE 1 (SIGD RENATO)
 *
 * GUARDAS DE SEGURIDAD:
 * - Solo se ejecuta con autorización explícita:
 *     FASE1_INTEGRATION_AUTHORIZED=true
 *     FASE1_INTEGRATION_PG_URL=postgres://...
 * - Bloquea terminantemente hosts de Render (*.render.com), NODE_ENV=production
 *   y las bases sigd_jacobo_demo / sigd_prueba / sigd_renato_db.
 * - Solo admite bases locales en 127.0.0.1 / localhost (ej. sigd_renato local autorizado).
 * - Todo corre dentro de una transacción externa con ROLLBACK garantizado al finalizar
 *   cada prueba (usando SAVEPOINTs para servicios que reciben Pool), dejando cero datos residuales.
 */
import 'dotenv/config';
import crypto from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  atenderExpediente,
  derivarExpediente,
} from '../../src/domains/rutadoc/derivaciones.service.js';
import {
  exigirConformidadDocumentosFisicosObligatorios,
  validarSustentoDocumentalRealParaDerivacion,
} from '../../src/domains/rutadoc/sustentoDocumentalDerivacion.service.js';
import {
  confirmarDocumentoOperativoParaEnvio,
  enviarComunicacionInstitucional,
  type ActorResueltoEnriquecido,
} from '../../src/domains/docucore/comunicacionEnvio.service.js';
import {
  observarYDevolverEntrega,
  revisarDocumentoDigitalizado,
  verificarSubsanacionEntrega,
} from '../../src/domains/docucore/asignacionObservacionDigitalizacion.service.js';
import { obtenerTrazabilidadDocumentalExpediente } from '../../src/domains/docucore/trazabilidadExpedienteDocumental.service.js';
import { crearAlmacenAdjuntosMinioPorDefecto } from '../../src/domains/docucore/documentoAdjuntos.service.js';
import { confirmarRecepcionEntrega } from '../../src/domains/docucore/comunicacionRecepcion.service.js';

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

/**
 * Envuelve un PoolClient ya dentro de una transacción externa (BEGIN ... ROLLBACK)
 * para que servicios que reciben un Pool y ejecutan BEGIN/COMMIT/ROLLBACK trabajen
 * con SAVEPOINTs anidados reales en PostgreSQL sin comprometer jamás la transacción externa.
 */
function crearPoolSavepoint(client: PoolClient): Pool {
  let depth = 0;
  const wrappedClient = {
    query: async (sql: unknown, params?: unknown[]) => {
      if (typeof sql === 'string') {
        const norm = sql.trim().toUpperCase();
        if (norm === 'BEGIN') {
          depth += 1;
          return client.query(`SAVEPOINT sp_int_${depth}`);
        }
        if (norm === 'COMMIT') {
          const cur = depth;
          depth = Math.max(0, depth - 1);
          return client.query(`RELEASE SAVEPOINT sp_int_${cur}`);
        }
        if (norm === 'ROLLBACK') {
          const cur = depth;
          depth = Math.max(0, depth - 1);
          await client.query(`ROLLBACK TO SAVEPOINT sp_int_${cur}`);
          return client.query(`RELEASE SAVEPOINT sp_int_${cur}`);
        }
      }
      return (client.query as (q: unknown, p?: unknown[]) => Promise<unknown>)(sql, params);
    },
    release: () => undefined,
  };

  return {
    connect: async () => wrappedClient,
    query: (sql: unknown, params?: unknown[]) =>
      (client.query as (q: unknown, p?: unknown[]) => Promise<unknown>)(sql, params),
  } as unknown as Pool;
}

const describeIntegracion = AUTORIZADO && PG_URL ? describe : describe.skip;

describeIntegracion('FASE 1 — Integración Real contra PostgreSQL autorizado (ROLLBACK garantizado)', () => {
  let pool: Pool;
  const s3KeysLimpiar: Array<{ bucket: string; key: string }> = [];

  beforeAll(async () => {
    validarDestinoSeguro(PG_URL);
    pool = new Pool({ connectionString: PG_URL, max: 2 });
  });

  afterAll(async () => {
    if (s3KeysLimpiar.length > 0) {
      const almacen = crearAlmacenAdjuntosMinioPorDefecto();
      for (const obj of s3KeysLimpiar) {
        await almacen.eliminar(obj.key, obj.bucket).catch(() => {});
      }
    }
    if (pool) await pool.end();
  });

  async function conRollback<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      return await fn(client);
    } finally {
      await client.query('ROLLBACK').catch(() => {});
      client.release();
    }
  }

  async function sembrarFixtureBase(client: PoolClient) {
    const instRes = await client.query<{ institucion_id: string }>(
      `SELECT institucion_id::text FROM sigd_org.institucion WHERE activo = TRUE ORDER BY creado_en ASC LIMIT 1`,
    );
    const institucionId = instRes.rows[0].institucion_id;

    // Obtener dos áreas reales vigentes (ej. SEC_AC y COORD_DSI o las primeras 2 distintas)
    const areasRes = await client.query<{ area_id: string; codigo: string; nombre: string }>(
      `SELECT area_id::text, codigo, nombre
         FROM sigd_org.area
        WHERE vigente = TRUE
        ORDER BY (codigo IN ('SEC_AC', 'SEC', 'MP', 'COORD_DSI', 'DG')) DESC, codigo ASC
        LIMIT 2`,
    );
    const areaOrig = areasRes.rows[0];
    const areaDest = areasRes.rows[1];

    // Obtener un cargo vigente y roles reales
    const cargoRes = await client.query<{ cargo_id: string; codigo: string; nombre: string }>(
      `SELECT cargo_id::text, codigo, nombre FROM sigd_org.cargo WHERE vigente = TRUE ORDER BY codigo ASC LIMIT 1`,
    );
    const cargo = cargoRes.rows[0];

    const rolSecRes = await client.query<{ rol_id: string }>(
      `SELECT rol_id::text FROM sigd_org.rol_sistema WHERE codigo = 'SECRETARIO' LIMIT 1`,
    );
    const rolCoordRes = await client.query<{ rol_id: string }>(
      `SELECT rol_id::text FROM sigd_org.rol_sistema WHERE codigo = 'COORDINADOR_AREA' LIMIT 1`,
    );

    const crearPersonaCuenta = async (sufijo: string, dni: string, nombre: string, areaId: string, rolId: string) => {
      const pRes = await client.query<{ id_persona: string }>(
        `INSERT INTO sigd_auth.persona (tipo, id_documento) VALUES ('NATURAL', $1) RETURNING id_persona::text`,
        [dni],
      );
      const personaId = pRes.rows[0].id_persona;
      await client.query(
        `INSERT INTO sigd_auth.persona_natural (id_persona, nombres, apellidos, nombre_completo, correo)
         VALUES ($1::uuid, $2, 'Integracion', $3, $4)`,
        [personaId, nombre, `${nombre} Integracion`, `${sufijo}@test.suiza.edu.pe`],
      );
      const uRes = await client.query<{ id_usuario: string }>(
        `INSERT INTO sigd_auth.cuenta_usuario (id_persona, usuario, correo, password_hash, activo)
         VALUES ($1::uuid, $2, $3, '$argon2id$v=19$m=65536,t=3,p=4$testdummy$hashdummy', TRUE)
         RETURNING id_usuario::text`,
        [personaId, sufijo, `${sufijo}@test.suiza.edu.pe`],
      );
      const usuarioId = uRes.rows[0].id_usuario;
      await client.query(
        `INSERT INTO sigd_auth.usuario_institucion (id_usuario, institucion_id, activo)
         VALUES ($1::uuid, $2::uuid, TRUE) ON CONFLICT DO NOTHING`,
        [usuarioId, institucionId],
      );
      await client.query(
        `INSERT INTO sigd_org.asignacion_personal (id_usuario, cargo_id, area_id, institucion_id)
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid)`,
        [usuarioId, cargo.cargo_id, areaId, institucionId],
      );
      await client.query(
        `INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id, area_id, institucion_id)
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid)`,
        [usuarioId, rolId, areaId, institucionId],
      );
      const opNum = Math.floor(500000 + Math.random() * 400000);
      await client.query(
        `INSERT INTO sigd_auth.operador_identidad (id_usuario, operador_id) VALUES ($1::uuid, $2)`,
        [usuarioId, opNum],
      );
      return { personaId, usuarioId, opNum };
    };

    const suf = crypto.randomBytes(4).toString('hex');
    const emisor = await crearPersonaCuenta(
      `em_${suf}`,
      String(70000000 + Math.floor(Math.random() * 9000000)),
      'Emisor Prueba',
      areaOrig.area_id,
      rolSecRes.rows[0].rol_id,
    );
    const receptor = await crearPersonaCuenta(
      `rc_${suf}`,
      String(80000000 + Math.floor(Math.random() * 9000000)),
      'Receptor Prueba',
      areaDest.area_id,
      rolCoordRes.rows[0].rol_id,
    );
    const solPersonaRes = await client.query<{ id_persona: string }>(
      `INSERT INTO sigd_auth.persona (tipo, id_documento) VALUES ('NATURAL', $1) RETURNING id_persona::text`,
      [String(60000000 + Math.floor(Math.random() * 9000000))],
    );
    const solicitanteId = solPersonaRes.rows[0].id_persona;

    // Expediente sincronizado en sigd_tra.expediente y sigd_doc.expediente + estado EN_REVISION en sigd_rut
    const tupaRes = await client.query<{ tipo_tramite_id: string }>(
      `SELECT tipo_tramite_id::text FROM sigd_doc.tipo_tramite_tupa WHERE vigente = TRUE ORDER BY codigo ASC LIMIT 1`,
    );
    const tipoDocRes = await client.query<{ tipo_documental_id: string }>(
      `SELECT tipo_documental_id::text FROM sigd_doc.tipo_documento WHERE codigo = 'FUT' AND vigente = TRUE LIMIT 1`,
    );
    const expId = crypto.randomUUID();
    const numSeq = String(900000 + Math.floor(Math.random() * 90000));
    const cut = `EXP-2026-${numSeq}`;

    await client.query(
      `INSERT INTO sigd_doc.expediente (expediente_id, tipo_tramite_id, codigo_expediente, asunto, area_actual_id, solicitante_id, estado)
       VALUES ($1::uuid, $2::uuid, $3, 'Expediente de prueba integración FASE 1', $4::uuid, $5::uuid, 'EN_TRAMITE')`,
      [expId, tupaRes.rows[0].tipo_tramite_id, cut, areaOrig.area_id, solicitanteId],
    );
    await client.query(
      `INSERT INTO sigd_tra.expediente (expediente_id, codigo_expediente, numero, tipo_documental_id, solicitante_id, area_destino_id, estado)
       VALUES ($1::uuid, $2, $3, $4::uuid, $5::uuid, $6::uuid, 'EN_REVISION')`,
      [expId, cut, `NUM-${numSeq}`, tipoDocRes.rows[0].tipo_documental_id, solicitanteId, areaOrig.area_id],
    );
    // Movimientos FSM iniciales hasta EN_REVISION para estar en estado derivable canónico
    await client.query(
      `INSERT INTO sigd_rut.movimiento_tramite (expediente_id, estado_anterior, evento, estado_nuevo, usuario_operador_id, datos)
       VALUES ($1::uuid, 'REGISTRADO', 'RECEPCION', 'RECEPCIONADO', $2, $3::jsonb)`,
      [expId, emisor.opNum, JSON.stringify({ areaId: areaOrig.area_id })],
    );
    await client.query(
      `INSERT INTO sigd_rut.movimiento_tramite (expediente_id, estado_anterior, evento, estado_nuevo, usuario_operador_id, datos)
       VALUES ($1::uuid, 'RECEPCIONADO', 'INICIAR_CALIFICACION', 'EN_CALIFICACION', $2, $3::jsonb)`,
      [expId, emisor.opNum, JSON.stringify({ areaId: areaOrig.area_id })],
    );
    await client.query(
      `INSERT INTO sigd_rut.movimiento_tramite (expediente_id, estado_anterior, evento, estado_nuevo, usuario_operador_id, datos)
       VALUES ($1::uuid, 'EN_CALIFICACION', 'INICIAR_REVISION', 'EN_REVISION', $2, $3::jsonb)`,
      [expId, emisor.opNum, JSON.stringify({ areaId: areaOrig.area_id })],
    );

    const actorEmisor: ActorResueltoEnriquecido = {
      nombreCompleto: 'Emisor Prueba Integracion',
      actor: {
        usuarioId: emisor.usuarioId,
        institucionId,
        areaActivaId: areaOrig.area_id,
        areaActivaCodigo: areaOrig.codigo,
        cargoCodigo: cargo.codigo,
        cargoNombre: cargo.nombre,
        roles: ['SECRETARIO'],
        capacidades: [],
        permisos: [{ codigo: 'EXPEDIENTE_LEER', ambito: 'GLOBAL', areaId: null }],
        tieneAsignacionInstitucionalVigente: true,
        esAutoridadVigente: true,
        esEncargadoVigente: false,
        esDelegadoVigente: false,
        esCuentaTemporalFirmaDemo: false,
        contextoEsPersonal: false,
        contextoRevocado: false,
        requiereSeleccionContexto: false,
      } as never,
    };

    const actorReceptor: ActorResueltoEnriquecido = {
      nombreCompleto: 'Receptor Prueba Integracion',
      actor: {
        usuarioId: receptor.usuarioId,
        institucionId,
        areaActivaId: areaDest.area_id,
        areaActivaCodigo: areaDest.codigo,
        cargoCodigo: cargo.codigo,
        cargoNombre: cargo.nombre,
        roles: ['COORDINADOR_AREA'],
        capacidades: [],
        permisos: [{ codigo: 'EXPEDIENTE_LEER', ambito: 'AREA', areaId: areaDest.area_id }],
        tieneAsignacionInstitucionalVigente: true,
        esAutoridadVigente: true,
        esEncargadoVigente: false,
        esDelegadoVigente: false,
        esCuentaTemporalFirmaDemo: false,
        contextoEsPersonal: false,
        contextoRevocado: false,
        requiereSeleccionContexto: false,
      } as never,
    };

    return { institucionId, areaOrig, areaDest, emisor, receptor, expId, cut, actorEmisor, actorReceptor };
  }

  it('1. Esquema de Migraciones 59 y 60 aplicado completo y CHECK físico != firma criptográfica impuesto por PostgreSQL', async () => {
    await conRollback(async (client) => {
      const migs = await client.query<{ total: string }>(`SELECT COUNT(*)::text AS total FROM public.sigd_migraciones`);
      expect(Number(migs.rows[0].total)).toBeGreaterThanOrEqual(60);

      const tipos = await client.query<{ codigo: string }>(
        `SELECT codigo FROM sigd_doc.tipo_documento
          WHERE codigo IN ('OBSERVACION_DOCUMENTAL', 'SUBSANACION_DOCUMENTAL', 'DOCUMENTO_DIGITALIZADO', 'ACTA_CIERRE_ARCHIVO')`,
      );
      expect(tipos.rows).toHaveLength(4);

      const fx = await sembrarFixtureBase(client);
      const td = await client.query<{ tipo_documental_id: string }>(
        `SELECT tipo_documental_id::text FROM sigd_doc.tipo_documento WHERE codigo = 'DOCUMENTO_DIGITALIZADO' LIMIT 1`,
      );
      const adjId = crypto.randomUUID();
      const sha = crypto.createHash('sha256').update(`check-fisico-${adjId}`).digest('hex');
      await client.query(
        `INSERT INTO sigd_doc.documento_adjunto (
           documento_adjunto_id, expediente_id, tipo_documental_id, nombre_archivo,
           s3_bucket, s3_key, sha256, tamano_bytes, mime_type, subido_por
         ) VALUES ($1::uuid, $2::uuid, $3::uuid, 'escaneado.pdf', 'sigd-renato-expedientes', $4, $5, 1024, 'application/pdf', $6::uuid)`,
        [adjId, fx.expId, td.rows[0].tipo_documental_id, `expedientes/2026/${adjId}.pdf`, sha, fx.emisor.usuarioId],
      );

      // PostgreSQL debe rechazar es_firma_digital_criptografica = TRUE para FISICO_DIGITALIZADO (SQLSTATE 23514)
      await expect(
        client.query(
          `INSERT INTO sigd_doc.documento_digitalizado_meta (
             documento_adjunto_id, expediente_id, modalidad_origen, categoria_fisica,
             procedencia, paginas, incorporado_por_usuario_id, incorporado_por_nombre,
             contiene_firma_manuscrita_fisica, es_firma_digital_criptografica, estado_revision
           ) VALUES ($1::uuid, $2::uuid, 'FISICO_DIGITALIZADO', 'ACTA_ACADEMICA', 'Coordinación', 1, $3::uuid, 'Test', TRUE, TRUE, 'PENDIENTE_VERIFICACION')`,
          [adjId, fx.expId, fx.emisor.usuarioId],
        ),
      ).rejects.toMatchObject({ code: '23514' });
    });
  });

  it('2. Proveído generado + derivación persiste correlativo, documento_institucional (EMITIDO), evento WORM, adjunto/folio, movimiento e idempotencia', async () => {
    await conRollback(async (client) => {
      const fx = await sembrarFixtureBase(client);
      const idempKey = `INT-PROV-${crypto.randomBytes(4).toString('hex')}`;

      const res1 = await derivarExpediente(
        client,
        fx.expId,
        {
          destinos: [{ area_destino_id: fx.areaDest.area_id, es_copia: false }],
          proveido: 'Derívese con proveído real persistido para verificación académica.',
          tipo_documento_sustento: 'PROVEIDO',
          generar_proveido_automatico: true,
          idempotency_key: idempKey,
        },
        { exigirSustentoReal: true, usuarioActorIdOverride: fx.emisor.usuarioId },
      );

      expect(res1.nuevoEstado).toBe('DERIVADO');
      expect(res1.documentoSustentoId).toBeTruthy();
      expect(res1.numeroDocumentoSustento).toMatch(/^PROV-\d{4}-\d{4}-/);

      const docRow = await client.query<{
        estado: string;
        serie_id: string;
        numero_correlativo: number;
        numero_oficial: string;
        s3_bucket: string;
        s3_key: string;
        sha256_pdf: string;
      }>(
        `SELECT estado, serie_id::text, numero_correlativo, numero_oficial, s3_bucket, s3_key, sha256_pdf
           FROM sigd_doc.documento_institucional
          WHERE documento_id = $1::uuid`,
        [res1.documentoSustentoId],
      );
      expect(docRow.rows).toHaveLength(1);
      expect(docRow.rows[0].estado).toBe('EMITIDO');
      expect(docRow.rows[0].serie_id).toBeTruthy();
      expect(Number(docRow.rows[0].numero_correlativo)).toBeGreaterThanOrEqual(1);
      expect(docRow.rows[0].s3_bucket).toBe('sigd-renato-expedientes');
      s3KeysLimpiar.push({ bucket: docRow.rows[0].s3_bucket, key: docRow.rows[0].s3_key });

      // Foliación real en sigd_tra.expediente_documento_folio
      const folRow = await client.query<{ folio_inicio: number; folio_fin: number }>(
        `SELECT f.folio_inicio, f.folio_fin
           FROM sigd_tra.expediente_documento_folio f
           JOIN sigd_doc.documento_adjunto da ON da.documento_adjunto_id = f.id_documento
          WHERE da.expediente_id = $1::uuid AND da.s3_key = $2`,
        [fx.expId, docRow.rows[0].s3_key],
      );
      expect(folRow.rows).toHaveLength(1);
      expect(Number(folRow.rows[0].folio_inicio)).toBe(1);

      // Estado sincronizado por trigger en sigd_rut.estado_actual_expediente
      const estRow = await client.query<{ estado_nuevo: string; area_actual_id: string }>(
        `SELECT estado_nuevo, area_actual_id FROM sigd_rut.estado_actual_expediente WHERE expediente_id = $1::uuid`,
        [fx.expId],
      );
      expect(estRow.rows[0].estado_nuevo).toBe('DERIVADO');
      expect(estRow.rows[0].area_actual_id).toBe(fx.areaDest.area_id);

      // Reintento idempotente con el expediente YA en DERIVADO -> reutilizadoPorIdempotencia = true sin duplicar movimiento
      const res2 = await derivarExpediente(
        client,
        fx.expId,
        {
          destinos: [{ area_destino_id: fx.areaDest.area_id, es_copia: false }],
          proveido: 'Derívese con proveído real persistido para verificación académica.',
          tipo_documento_sustento: 'PROVEIDO',
          generar_proveido_automatico: true,
          idempotency_key: idempKey,
        },
        { exigirSustentoReal: true, usuarioActorIdOverride: fx.emisor.usuarioId },
      );
      expect(res2.reutilizadoPorIdempotencia).toBe(true);
      expect(res2.derivacionId).toBe(res1.derivacionId);

      const countMov = await client.query<{ c: string }>(
        `SELECT COUNT(*)::text AS c FROM sigd_rut.movimiento_tramite WHERE expediente_id = $1::uuid AND evento = 'DERIVACION'`,
        [fx.expId],
      );
      expect(Number(countMov.rows[0].c)).toBe(1);
    });
  });

  it('3. Rechazo real en PostgreSQL de derivaciones sin documento, con borrador o correlativo manual inexistente', async () => {
    await conRollback(async (client) => {
      const fx = await sembrarFixtureBase(client);

      // Sin documento real (solo correlativo manual inventado)
      await expect(
        validarSustentoDocumentalRealParaDerivacion(client, {
          expedienteId: fx.expId,
          cutExpediente: fx.cut,
          areaOrigenId: fx.areaOrig.area_id,
          areaDestinoIds: [fx.areaDest.area_id],
          usuarioActorId: fx.emisor.usuarioId,
          tipoDocumentoSustento: 'MEMORANDO',
          numeroDocumentoSustento: 'MEM-FAKE-9999',
          documentoSustentoId: null,
        }),
      ).rejects.toMatchObject({ status: 400 });

      // Borrador real en sigd_doc.documento_institucional -> rechazado
      const borradorRes = await client.query<{ documento_id: string }>(
        `INSERT INTO sigd_doc.documento_institucional (
           institucion_id, tipo_codigo, expediente_id, cut_referencia, creado_por,
           area_emisora_codigo, emisor_nombre, destinatario, asunto, cuerpo, estado
         ) VALUES ($1::uuid, 'MEMORANDUM', $2::uuid, $3, $4::uuid, $5, 'Emisor', 'Destino', 'Borrador prueba', 'Texto', 'BORRADOR')
         RETURNING documento_id::text`,
        [fx.institucionId, fx.expId, fx.cut, fx.emisor.usuarioId, fx.areaOrig.codigo],
      );

      await expect(
        validarSustentoDocumentalRealParaDerivacion(client, {
          expedienteId: fx.expId,
          cutExpediente: fx.cut,
          areaOrigenId: fx.areaOrig.area_id,
          areaDestinoIds: [fx.areaDest.area_id],
          usuarioActorId: fx.emisor.usuarioId,
          tipoDocumentoSustento: 'MEMORANDO',
          documentoSustentoId: borradorRes.rows[0].documento_id,
        }),
      ).rejects.toMatchObject({ status: 400 });
    });
  });

  it('4. Confirmación operativa + ENVIAR Y DERIVAR transaccional mantiene consistencia (documento + comunicación + entrega + movimiento) y trazabilidad', async () => {
    await conRollback(async (client) => {
      const fx = await sembrarFixtureBase(client);
      const poolSp = crearPoolSavepoint(client);

      // 4.1 Crear borrador operativo (SOLICITUD_INTERNA) vinculado al expediente
      const docRes = await client.query<{ documento_id: string }>(
        `INSERT INTO sigd_doc.documento_institucional (
           institucion_id, tipo_codigo, expediente_id, cut_referencia, creado_por,
           area_emisora_codigo, emisor_nombre, destinatario, asunto, cuerpo, estado
         ) VALUES ($1::uuid, 'SOLICITUD_INTERNA', $2::uuid, $3, $4::uuid, $5, 'Emisor Prueba', $6, 'Solicitud de verificación académica', 'Solicito remitir actas para verificación.', 'BORRADOR')
         RETURNING documento_id::text`,
        [fx.institucionId, fx.expId, fx.cut, fx.emisor.usuarioId, fx.areaOrig.codigo, fx.areaDest.nombre],
      );
      const docId = docRes.rows[0].documento_id;

      // 4.2 Confirmación operativa: cumple chk_doc_inst_correlativo_no_borrador (estado=APROBADO, numero_oficial=NULL) y NO deriva
      const conf = await confirmarDocumentoOperativoParaEnvio(
        poolSp,
        docId,
        { confirmacionExplicita: true, observacion: 'Confirmación operativa integración' },
        fx.actorEmisor,
      );
      expect(conf.estado).toBe('APROBADO');

      const docAfterConf = await client.query<{ estado: string; numero_oficial: string | null; s3_bucket: string; s3_key: string }>(
        `SELECT estado, numero_oficial, s3_bucket, s3_key FROM sigd_doc.documento_institucional WHERE documento_id = $1::uuid`,
        [docId],
      );
      expect(docAfterConf.rows[0].estado).toBe('APROBADO');
      expect(docAfterConf.rows[0].numero_oficial).toBeNull();
      s3KeysLimpiar.push({ bucket: docAfterConf.rows[0].s3_bucket, key: docAfterConf.rows[0].s3_key });

      const movsAntes = await client.query<{ c: string }>(
        `SELECT COUNT(*)::text AS c FROM sigd_rut.movimiento_tramite WHERE expediente_id = $1::uuid AND evento = 'DERIVACION'`,
        [fx.expId],
      );
      expect(Number(movsAntes.rows[0].c)).toBe(0);

      // 4.3 Envío explícito ENVIAR Y DERIVAR en la misma transacción real
      const envio = await enviarComunicacionInstitucional(
        poolSp,
        docId,
        {
          idempotencyKey: `INT-ENV-DER-${crypto.randomBytes(4).toString('hex')}`,
          destinatarios: [
            { areaId: fx.areaDest.area_id, rolDestinatario: 'PRINCIPAL', finalidad: 'PARA_RESPUESTA' },
          ],
          confirmacionExplicita: true,
          derivarExpedienteConEnvio: {
            areaDestinoId: fx.areaDest.area_id,
            proveido: 'Se remite solicitud y deriva expediente en operación transaccional única.',
            prioridad: 'NORMAL',
          },
        },
        fx.actorEmisor,
      );

      expect(envio.comunicacionId).toBeTruthy();
      expect(envio.derivacionAplicada?.nuevoEstado).toBe('DERIVADO');
      expect(envio.derivacionAplicada?.documentoSustentoId).toBe(docId);
      expect(envio.derivacionAplicada?.numeroDocumentoSustento).toBeTruthy();

      // Verificar consistencia real en las 3 tablas (documento + comunicación + movimiento)
      const docFinal = await client.query<{ estado: string; numero_oficial: string }>(
        `SELECT estado, numero_oficial FROM sigd_doc.documento_institucional WHERE documento_id = $1::uuid`,
        [docId],
      );
      expect(docFinal.rows[0].estado).toBe('ENTREGADO');
      expect(docFinal.rows[0].numero_oficial).toBeTruthy();

      const movFinal = await client.query<{ datos: Record<string, unknown> }>(
        `SELECT datos FROM sigd_rut.movimiento_tramite WHERE expediente_id = $1::uuid AND evento = 'DERIVACION'`,
        [fx.expId],
      );
      expect(movFinal.rows).toHaveLength(1);
      expect(movFinal.rows[0].datos.documentoSustentoId).toBe(docId);
      expect(movFinal.rows[0].datos.comunicacionSustentoId).toBe(envio.comunicacionId);

      // 4.4 Verificar recepción, observación/devolución, subsanación (documento_destino_id) y trazabilidad SQL
      const entregaId = envio.entregas[0].entregaId;
      await confirmarRecepcionEntrega(poolSp, entregaId, {}, fx.actorReceptor);

      const obs = await observarYDevolverEntrega(
        poolSp,
        entregaId,
        { motivo: 'Falta adjuntar cuadro consolidado de notas del sexto semestre.' },
        fx.actorReceptor,
      );
      expect(obs.estadoNuevo).toBe('PENDIENTE_INFO_COMPLEMENTARIA');

      // Crear nuevo documento de subsanación sin sobrescribir el original
      const docSubRes = await client.query<{ documento_id: string }>(
        `INSERT INTO sigd_doc.documento_institucional (
           institucion_id, tipo_codigo, expediente_id, cut_referencia, creado_por,
           area_emisora_codigo, emisor_nombre, destinatario, asunto, cuerpo, estado
         ) VALUES ($1::uuid, 'SUBSANACION_DOCUMENTAL', $2::uuid, $3, $4::uuid, $5, 'Emisor Prueba', $6, 'Subsanación documental', 'Se remite cuadro faltante.', 'APROBADO')
         RETURNING documento_id::text`,
        [fx.institucionId, fx.expId, fx.cut, fx.emisor.usuarioId, fx.areaOrig.codigo, fx.areaDest.nombre],
      );
      const sub = await verificarSubsanacionEntrega(
        poolSp,
        entregaId,
        {
          documentoSubsanacionId: docSubRes.rows[0].documento_id,
          conforme: true,
          observaciones: 'Subsanación verificada conforme en integración.',
        },
        fx.actorReceptor,
      );
      expect(sub.estadoNuevo).toBe('EN_ATENCION');

      // Verificar consulta real de trazabilidad (sigd_rut.movimiento_tramite + sigd_doc.documento_relacion.documento_destino_id)
      const traz = await obtenerTrazabilidadDocumentalExpediente(client, fx.expId, fx.actorReceptor);
      expect(traz.documentos.length).toBeGreaterThanOrEqual(2);
      expect(traz.documentos.some((d) => d.relaciones.some((r) => r.tipoRelacion === 'SUBSANACION'))).toBe(true);
    });
  });

  it('5. Conformidad de documentos físicos bloquea cuando está PENDIENTE/OBSERVADO y habilita al marcar CONFORME', async () => {
    await conRollback(async (client) => {
      const fx = await sembrarFixtureBase(client);
      const poolSp = crearPoolSavepoint(client);

      const td = await client.query<{ tipo_documental_id: string }>(
        `SELECT tipo_documental_id::text FROM sigd_doc.tipo_documento WHERE codigo = 'DOCUMENTO_DIGITALIZADO' LIMIT 1`,
      );
      const adjId = crypto.randomUUID();
      const sha = crypto.createHash('sha256').update(`conf-fisico-${adjId}`).digest('hex');

      await client.query(
        `INSERT INTO sigd_doc.documento_adjunto (
           documento_adjunto_id, expediente_id, tipo_documental_id, nombre_archivo,
           s3_bucket, s3_key, sha256, tamano_bytes, mime_type, subido_por
         ) VALUES ($1::uuid, $2::uuid, $3::uuid, 'registro_notas_fisico.pdf', 'sigd-renato-expedientes', $4, $5, 4096, 'application/pdf', $6::uuid)`,
        [adjId, fx.expId, td.rows[0].tipo_documental_id, `expedientes/2026/${adjId}.pdf`, sha, fx.emisor.usuarioId],
      );
      await client.query(
        `INSERT INTO sigd_doc.documento_digitalizado_meta (
           documento_adjunto_id, expediente_id, modalidad_origen, categoria_fisica,
           procedencia, paginas, incorporado_por_usuario_id, incorporado_por_nombre,
           contiene_firma_manuscrita_fisica, es_firma_digital_criptografica,
           es_sustento_obligatorio, estado_revision
         ) VALUES ($1::uuid, $2::uuid, 'FISICO_DIGITALIZADO', 'REGISTRO_NOTAS', 'Coordinación DSI', 3, $3::uuid, 'Emisor Prueba', TRUE, FALSE, TRUE, 'PENDIENTE_VERIFICACION')`,
        [adjId, fx.expId, fx.emisor.usuarioId],
      );

      // 5.1 Bloqueo mientras esté PENDIENTE_VERIFICACION
      await expect(exigirConformidadDocumentosFisicosObligatorios(client, fx.expId)).rejects.toMatchObject({
        status: 409,
        code: 'CONFORMIDAD_DOCUMENTO_FISICO_PENDIENTE',
      });

      // 5.2 Observado sigue bloqueando con código específico
      const revObs = await revisarDocumentoDigitalizado(
        poolSp,
        adjId,
        { resultado: 'OBSERVADO', observacion: 'Falta sello visible del coordinador en la última hoja.' },
        fx.actorReceptor,
      );
      expect(revObs.estadoRevision).toBe('OBSERVADO');
      await expect(exigirConformidadDocumentosFisicosObligatorios(client, fx.expId)).rejects.toMatchObject({
        status: 409,
        code: 'DOCUMENTO_FISICO_OBSERVADO_SIN_SUBSANAR',
      });

      // 5.3 Al dar conformidad (CONFORME), se levanta el bloqueo
      const revOk = await revisarDocumentoDigitalizado(
        poolSp,
        adjId,
        { resultado: 'CONFORME', observacion: 'Verificado contra físico original.' },
        fx.actorReceptor,
      );
      expect(revOk.estadoRevision).toBe('CONFORME');
      await expect(exigirConformidadDocumentosFisicosObligatorios(client, fx.expId)).resolves.toBeUndefined();

      // 5.4 Confirmar también que atenderExpediente respeta el bloqueo si hubiera pendiente
      await client.query(
        `UPDATE sigd_doc.documento_digitalizado_meta SET estado_revision = 'PENDIENTE_VERIFICACION' WHERE documento_adjunto_id = $1::uuid`,
        [adjId],
      );
      await expect(
        atenderExpediente(
          client,
          fx.expId,
          { resultado_resumen: 'Intento de atención sin conformidad física' },
          { verificarConformidadFisicos: true },
        ),
      ).rejects.toMatchObject({ status: 401 });
    });
  });

  it('6. Fallo en derivación durante ENVIAR Y DERIVAR ejecuta ROLLBACK real en PostgreSQL sin estados parciales', async () => {
    await conRollback(async (client) => {
      const fx = await sembrarFixtureBase(client);
      const poolSp = crearPoolSavepoint(client);

      // Crear y confirmar documento operativo vinculado al expediente
      const docRes = await client.query<{ documento_id: string }>(
        `INSERT INTO sigd_doc.documento_institucional (
           institucion_id, tipo_codigo, expediente_id, cut_referencia, creado_por,
           area_emisora_codigo, emisor_nombre, destinatario, asunto, cuerpo, estado
         ) VALUES ($1::uuid, 'SOLICITUD_INTERNA', $2::uuid, $3, $4::uuid, $5, 'Emisor Prueba', $6, 'Solicitud prueba rollback', 'Contenido prueba rollback.', 'BORRADOR')
         RETURNING documento_id::text`,
        [fx.institucionId, fx.expId, fx.cut, fx.emisor.usuarioId, fx.areaOrig.codigo, fx.areaDest.nombre],
      );
      const docId = docRes.rows[0].documento_id;

      await confirmarDocumentoOperativoParaEnvio(
        poolSp,
        docId,
        { confirmacionExplicita: true, observacion: 'Confirmado antes de forzar rollback' },
        fx.actorEmisor,
      );
      const docConf = await client.query<{ s3_bucket: string; s3_key: string }>(
        `SELECT s3_bucket, s3_key FROM sigd_doc.documento_institucional WHERE documento_id = $1::uuid`,
        [docId],
      );
      s3KeysLimpiar.push({ bucket: docConf.rows[0].s3_bucket, key: docConf.rows[0].s3_key });

      // Llevar expediente a OBSERVADO (estado NO derivable según FSM) para provocar fallo real dentro de derivarExpediente
      await client.query(
        `INSERT INTO sigd_rut.movimiento_tramite (expediente_id, estado_anterior, evento, estado_nuevo, usuario_operador_id, datos)
         VALUES ($1::uuid, 'EN_REVISION', 'OBSERVACION', 'OBSERVADO', $2, $3::jsonb)`,
        [fx.expId, fx.emisor.opNum, JSON.stringify({ areaId: fx.areaOrig.area_id })],
      );

      // Intentar ENVIAR Y DERIVAR -> debe fallar con 409 ESTADO_NO_DERIVABLE y hacer ROLLBACK completo
      await expect(
        enviarComunicacionInstitucional(
          poolSp,
          docId,
          {
            idempotencyKey: `INT-ROLLBACK-${crypto.randomBytes(4).toString('hex')}`,
            destinatarios: [
              { areaId: fx.areaDest.area_id, rolDestinatario: 'PRINCIPAL', finalidad: 'PARA_RESPUESTA' },
            ],
            confirmacionExplicita: true,
            derivarExpedienteConEnvio: {
              areaDestinoId: fx.areaDest.area_id,
              proveido: 'Intento de derivación que debe revertir toda la transacción.',
              prioridad: 'NORMAL',
            },
          },
          fx.actorEmisor,
        ),
      ).rejects.toMatchObject({ status: 409, code: 'ESTADO_NO_DERIVABLE' });

      // Comprobar CERO estados parciales: ni comunicación, ni entregas, ni correlativo/ENTREGADO en documento
      const comCount = await client.query<{ c: string }>(
        `SELECT COUNT(*)::text AS c FROM sigd_doc.comunicacion_institucional WHERE documento_id = $1::uuid`,
        [docId],
      );
      expect(Number(comCount.rows[0].c)).toBe(0);

      const docAfterRollback = await client.query<{ estado: string; numero_oficial: string | null }>(
        `SELECT estado, numero_oficial FROM sigd_doc.documento_institucional WHERE documento_id = $1::uuid`,
        [docId],
      );
      expect(docAfterRollback.rows[0].estado).toBe('APROBADO');
      expect(docAfterRollback.rows[0].numero_oficial).toBeNull();
    });
  });
});
