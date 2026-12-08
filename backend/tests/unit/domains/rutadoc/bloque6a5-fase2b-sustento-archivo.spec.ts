import { describe, expect, it, vi } from 'vitest';
import type { Pool, PoolClient } from 'pg';
import express from 'express';
import request from 'supertest';
import {
  registrarVinculoMovimientoActuacion,
  validarSustentoDocumentalParaActuacion,
} from '../../../../src/domains/docucore/motorDocumental.service.js';
import { ArchivarExpedienteSchema } from '../../../../src/domains/rutadoc/dto/archivarExpediente.dto.js';
import { archivarExpediente } from '../../../../src/domains/rutadoc/derivaciones.service.js';
import { crearRouterDerivaciones } from '../../../../src/domains/rutadoc/derivaciones.controller.js';
import { errorMiddleware } from '../../../../src/middleware/error-middleware.js';
import type { ActorRutaDoc } from '../../../../src/domains/rutadoc/rutadoc.types.js';
import { crearContexto, runWithContext } from '../../../../src/shared/request-context/request-context.js';

const EXP_ID = '22222222-2222-4222-8222-222222222095';
const OTRO_EXP_ID = '22222222-2222-4222-8222-222222222099';
const AREA_DIR = 'a0000000-0000-0000-0000-000000000002';
const AREA_SEC = 'a0000000-0000-4000-8000-000000000012';
const USER_DIR = '11111111-1111-4111-8111-111111111002';
const USER_SEC = '11111111-1111-4111-8111-111111111012';
const PERS_DIR = '20000000-0000-4000-8000-000000000002';
const SOL_ID = '90000000-0000-4000-8000-000000000099';
const USER_CIUD = '11111111-1111-4111-8111-111111111099';
const DOC_PROV_ID = '55555555-5555-4555-8555-555555555801';
const DOC_INF_ID = '55555555-5555-4555-8555-555555555802';
const DOC_MEM_ID = '55555555-5555-4555-8555-555555555803';
const DOC_RES_ID = '55555555-5555-4555-8555-555555555804';
const SHA_VALIDO = 'd'.repeat(64);
const SHA_OTRO = 'f'.repeat(64);

const actorDir: ActorRutaDoc = {
  id: USER_DIR,
  idPersona: PERS_DIR,
  roles: ['DIRECTOR'],
  unidadOrganicaId: AREA_DIR,
  contextoOperacion: 'INSTITUCIONAL',
  puedeVerExpediente: vi.fn().mockResolvedValue(true),
};

interface OpcionesEscenarioArchivo {
  tipo?: string;
  estadoDoc?: string;
  docExpedienteId?: string | null;
  areaEmisoraId?: string;
  shaDoc?: string | null;
  reglaHabilitada?: boolean;
  esOperativo?: boolean;
  admiteExpediente?: boolean;
  estadoRevisionInf?: string;
  versionInf?: number;
  revisadoPorInf?: string | null;
  creadoPorInf?: string;
  notifsCasillaElegibles?: boolean;
  fallarAlVincular?: boolean;
}

function construirDbIntegrada(opts: OpcionesEscenarioArchivo = {}) {
  const escrituras: string[] = [];
  let enTransaccion = false;
  let rollbackEjecutado = false;
  let commitEjecutado = false;

  const tipo = opts.tipo ?? 'PROV';
  const docId =
    tipo === 'INF'
      ? DOC_INF_ID
      : tipo === 'MEM'
        ? DOC_MEM_ID
        : tipo === 'RES'
          ? DOC_RES_ID
          : DOC_PROV_ID;

  const ejecutarQuery = async (sql: string, params?: any[]) => {
    const s = sql.trim();
    if (s === 'BEGIN') {
      enTransaccion = true;
      return { rowCount: 0, rows: [] };
    }
    if (s === 'COMMIT') {
      commitEjecutado = true;
      enTransaccion = false;
      return { rowCount: 0, rows: [] };
    }
    if (s === 'ROLLBACK') {
      rollbackEjecutado = true;
      enTransaccion = false;
      return { rowCount: 0, rows: [] };
    }
    if (s.includes('pg_advisory_xact_lock')) {
      return { rowCount: 1, rows: [{ pg_advisory_xact_lock: '' }] };
    }
    if (s.includes('current_database()')) {
      return {
        rowCount: 1,
        rows: [
          {
            db: 'sigd_lab',
            obs_ciudadana: 'ok',
            req_interno: 'ok',
            resolucion: 'ok',
            firma_digital: 'ok',
            firma_doc_interno: 'ok',
            doc_interno: 'ok',
            tipo_documento: 'ok',
            res_inst_detalle: 'ok',
            vinculo_act: 'ok',
            entrega_config: 'ok',
            notificacion_casilla: 'ok',
            notif_traza: 'ok',
            cuenta_usuario: 'ok',
            sol_vinculacion: 'ok',
            entrega_envio: 'ok',
            ticket_presencial: 'ok',
            outbox: 'ok',
            workflow_inst: 'ok',
          },
        ],
      };
    }
    if (s.includes("to_regclass('sigd_doc.configuracion_tipo_documento')")) {
      return { rows: [{ cfg: 'ok', pol: 'ok', reg: 'ok', vinc: 'ok' }], rowCount: 1 };
    }
    if (s.includes('FROM sigd_org.responsabilidad_temporal')) {
      return { rowCount: 0, rows: [] };
    }
    if (s.includes('FROM sigd_tra.expediente e')) {
      return {
        rowCount: 1,
        rows: [
          {
            expediente_id: EXP_ID,
            codigo_expediente: 'EXP-2026-000095',
            estado_tabla: 'RESUELTO',
            estado_proyeccion: 'RESUELTO',
            estado_actual: 'RESUELTO',
            estado_actual_id: 'RESUELTO',
            area_actual_id: AREA_DIR,
            area_contexto_id: AREA_DIR,
            area_actual_codigo: 'DIR',
            area_actual_nombre: 'Dirección General',
            solicitante_id: SOL_ID,
            id_usuario_creador: USER_CIUD,
            modalidad_entrega: 'CASILLA_CUENTA',
            tupa_codigo: 'p4-fila-06',
          },
        ],
      };
    }
    if (s.includes('FROM sigd_rut.observacion_interna_expediente')) {
      return { rowCount: 1, rows: [{ pendientes: '0' }] };
    }
    if (s.includes('FROM sigd_rut.expediente_observacion')) {
      return { rowCount: 1, rows: [{ pendientes: '0' }] };
    }
    if (s.includes('FROM sigd_doc.requerimiento_interno ri')) {
      return { rowCount: 1, rows: [{ abiertos: '0' }] };
    }
    if (s.includes('FROM sigd_tra.expediente_entrega_configuracion')) {
      return { rowCount: 1, rows: [{ modalidad: 'CASILLA_CUENTA' }] };
    }
    if (s.includes('FROM sigd_doc.resolucion')) {
      return {
        rowCount: 1,
        rows: [
          {
            resolucion_id: 'res-hist-95',
            numero_resolucion: 'RD-095-2026',
            estado: 'NOTIFICADA',
            firmado_en: '2026-11-28T08:00:00Z',
          },
        ],
      };
    }
    if (s.includes('FROM sigd_doc.firma_digital_documento')) {
      return {
        rowCount: 1,
        rows: [
          {
            documento_id: 'adj-95',
            cvd: 'CVD-95',
            sha256_firmado: SHA_VALIDO,
            s3_key: 'resoluciones/rd-095-2026.pdf',
            fecha_sello_tsa: '2026-11-28T08:00:00Z',
          },
        ],
      };
    }
    if (s.includes('FROM sigd_audit.evento_outbox')) {
      return { rowCount: 1, rows: [{ estado: 'PROCESADO', total: '1' }] };
    }
    if (s.includes('FROM sigd_auth.notificacion_casilla')) {
      return opts.notifsCasillaElegibles === false
        ? { rowCount: 0, rows: [] }
        : {
            rowCount: 1,
            rows: [
              {
                id: '88888888-8888-4888-8888-888888888095',
                usuario_id: USER_CIUD,
                persona_id: SOL_ID,
                cut: 'EXP-2026-000095',
                tipo_acto: 'RESOLUCION',
                estado: 'PUESTA_A_DISPOSICION',
                fecha_deposito: '2026-11-28T08:05:00Z',
                fecha_lectura: null,
                fecha_descarga: null,
                id_acuse: null,
              },
            ],
          };
    }
    if (s.includes('FROM sigd_auth.notificacion_trazabilidad_evento')) {
      return opts.notifsCasillaElegibles !== false
        ? {
            rowCount: 1,
            rows: [
              {
                notificacion_id: '88888888-8888-4888-8888-888888888095',
                tipo_evento: 'PUESTA_A_DISPOSICION',
                estado: 'REGISTRADO',
              },
            ],
          }
        : { rowCount: 0, rows: [] };
    }
    if (s.includes('FROM sigd_tra.solicitud_vinculacion_expediente')) {
      return { rowCount: 0, rows: [] };
    }
    if (s.includes('FROM sigd_auth.cuenta_usuario')) {
      return {
        rowCount: 1,
        rows: [
          {
            id_usuario: USER_CIUD,
            id_persona: SOL_ID,
            activo: true,
            estado_cuenta: 'ACTIVA',
            condicion_actor: 'EXTERNO',
          },
        ],
      };
    }
    if (s.includes('FROM sigd_rut.workflow_instancia')) {
      return { rowCount: 0, rows: [] };
    }
    if (s.includes("td.codigo = 'RES'")) {
      return { rowCount: 0, rows: [] };
    }
    if (s.includes('FROM sigd_doc.documento_interno di') && s.includes('FOR UPDATE OF di')) {
      return {
        rowCount: 1,
        rows: [
          {
            documento_interno_id: docId,
            tipo_documental_codigo: tipo,
            area_emisora_id: opts.areaEmisoraId ?? AREA_DIR,
            area_destinataria_id: AREA_SEC,
            expediente_id: opts.docExpedienteId === undefined ? EXP_ID : opts.docExpedienteId,
            estado: opts.estadoDoc ?? 'EMITIDO',
            numero_documento: tipo === 'PROV' ? null : `${tipo}-095-2026`,
            sha256_preliminar: opts.shaDoc === undefined ? SHA_VALIDO : opts.shaDoc,
            sha256_firmado: null,
          },
        ],
      };
    }
    if (s.includes('FROM sigd_doc.configuracion_tipo_documento')) {
      return {
        rowCount: 1,
        rows: [
          {
            tipo_documental_id: '33333333-3333-4333-8333-333333333801',
            codigo: tipo,
            nombre: tipo,
            estado_implementacion: opts.esOperativo === false ? 'EN_DISENO' : 'OPERATIVO',
            es_operativo: opts.esOperativo ?? true,
            vigente: true,
            plantilla_codigo: `${tipo}_A4_V1`,
            campos_requeridos: [],
            firma_requerida: tipo !== 'PROV',
            requiere_numeracion: tipo !== 'PROV',
            flujo_aprobacion: 'NINGUNO',
            admite_autonomo: true,
            requiere_expediente: false,
            admite_expediente: opts.admiteExpediente ?? true,
            entrega_tipo: 'INTERNA',
            estados_permitidos: ['BORRADOR', 'EMITIDO'],
            formato_numeracion: null,
            prefijo_titulo_pdf: tipo,
            subtitulo_pdf: null,
            aprobado_oficial: false,
            observaciones: null,
          },
        ],
      };
    }
    if (s.includes('FROM sigd_doc.regla_actuacion_documental_rutadoc') && s.includes('AS existe')) {
      return { rowCount: 1, rows: [{ existe: true }] };
    }
    if (s.includes('SELECT r.modo_sustento')) {
      if (opts.reglaHabilitada === false || tipo === 'RES' || tipo === 'CART' || tipo === 'ACTA') {
        return { rowCount: 0, rows: [] };
      }
      return { rowCount: 1, rows: [{ modo_sustento: 'OPCIONAL' }] };
    }
    if (s.includes('SELECT infd.estado_revision')) {
      return {
        rowCount: 1,
        rows: [
          {
            estado_revision: opts.estadoRevisionInf ?? 'BORRADOR',
            version_documental: opts.versionInf ?? 1,
            revisado_por: opts.revisadoPorInf === undefined ? null : opts.revisadoPorInf,
            creado_por: opts.creadoPorInf ?? USER_SEC,
          },
        ],
      };
    }
    if (s.includes('SELECT exige_estado_minimo')) {
      return { rowCount: 1, rows: [{ exige_estado_minimo: 'EMITIDO' }] };
    }
    if (s.includes('INSERT INTO sigd_rut.movimiento_tramite')) {
      escrituras.push(`INSERT_MOVIMIENTO:${String(params?.[3] ?? '')}`);
      return {
        rowCount: 1,
        rows: [{ movimiento_id: '77777777-7777-4777-8777-777777777801', fecha_hora: '2026-11-28T10:00:00Z' }],
      };
    }
    if (s.includes('UPDATE sigd_tra.expediente')) {
      escrituras.push('UPDATE_EXPEDIENTE_ARCHIVADO');
      return { rowCount: 1, rows: [] };
    }
    if (s.includes('INSERT INTO sigd_audit.evento_outbox')) {
      escrituras.push('INSERT_OUTBOX');
      return { rowCount: 1, rows: [{ id_evento: '99999999-9999-4999-8999-999999999801' }] };
    }
    if (s.includes('INSERT INTO sigd_doc.documento_interno_actuacion_vinculo')) {
      if (opts.fallarAlVincular) {
        throw new Error('SIMULATED_LINK_FK_FAILURE');
      }
      escrituras.push(`INSERT_VINCULO:${String(params?.[2] ?? '')}:${String(params?.[0] ?? '')}`);
      return { rowCount: 1, rows: [] };
    }
    return { rowCount: 0, rows: [] };
  };

  const cliente = {
    query: vi.fn(ejecutarQuery),
    release: vi.fn(),
  } as unknown as PoolClient;

  const pool = {
    query: vi.fn(ejecutarQuery),
    connect: vi.fn().mockResolvedValue(cliente),
  } as unknown as Pool;

  return {
    pool,
    cliente,
    escrituras,
    estadoTx: () => ({ enTransaccion, rollbackEjecutado, commitEjecutado }),
  };
}

describe('Bloque 6A-5 Fase 2B — Sustento Documental Opcional de Archivamiento', () => {
  it('1..3: valida DTO de archivado con campos opcionales y mantiene compatibilidad sin documento', async () => {
    const sinDoc = ArchivarExpedienteSchema.parse({ estante: 'E-01', balda: 'B-01', caja: 'C-01' });
    expect(sinDoc.documento_interno_id).toBeUndefined();

    const conDoc = ArchivarExpedienteSchema.parse({
      estante: 'E-01',
      balda: 'B-01',
      caja: 'C-01',
      documento_interno_id: DOC_PROV_ID,
      version_documental_esperada: 1,
      sha256_documento_esperado: SHA_VALIDO,
    });
    expect(conDoc.documento_interno_id).toBe(DOC_PROV_ID);

    expect(() =>
      ArchivarExpedienteSchema.parse({
        estante: 'E-01',
        balda: 'B-01',
        caja: 'C-01',
        documento_interno_id: 'no-es-uuid',
      }),
    ).toThrow();

    const db = construirDbIntegrada();
    const resNull = await validarSustentoDocumentalParaActuacion(db.cliente, {
      expedienteId: EXP_ID,
      accionRutaDoc: 'ARCHIVAR',
      areaOrigenId: AREA_DIR,
      documentoInternoId: null,
    });
    expect(resNull).toBeNull();
  });

  it('4..10: acepta PROV EMITIDO, MEM EMITIDO e INF con REVISION_CONFORME SoD; rechaza BORRADOR, PENDIENTE_FIRMA, ANULADO, expediente ajeno, área distinta, tipo no habilitado, versión y SHA', async () => {
    const prevLab = process.env.DATABASE_URL;
    const prevLabMode = process.env.SIGD_LAB_MODE;
    process.env.DATABASE_URL = 'postgresql://postgres@localhost:5432/sigd_lab';
    process.env.SIGD_LAB_MODE = 'true';
    try {
      const okProv = await validarSustentoDocumentalParaActuacion(construirDbIntegrada({ tipo: 'PROV', estadoDoc: 'EMITIDO' }).cliente, {
        expedienteId: EXP_ID,
        accionRutaDoc: 'ARCHIVAR',
        areaOrigenId: AREA_DIR,
        documentoInternoId: DOC_PROV_ID,
        versionDocumentalEsperada: 1,
        sha256DocumentoEsperado: SHA_VALIDO,
      });
      expect(okProv?.tipo_documental_codigo).toBe('PROV');

      const okMem = await validarSustentoDocumentalParaActuacion(construirDbIntegrada({ tipo: 'MEM', estadoDoc: 'EMITIDO' }).cliente, {
        expedienteId: EXP_ID,
        accionRutaDoc: 'ARCHIVAR',
        areaOrigenId: AREA_DIR,
        documentoInternoId: DOC_MEM_ID,
      });
      expect(okMem?.tipo_documental_codigo).toBe('MEM');

      const okInfSod = await validarSustentoDocumentalParaActuacion(
        construirDbIntegrada({
          tipo: 'INF',
          estadoDoc: 'BORRADOR',
          estadoRevisionInf: 'REVISION_CONFORME',
          versionInf: 2,
          creadoPorInf: USER_SEC,
          revisadoPorInf: USER_DIR,
        }).cliente,
        {
          expedienteId: EXP_ID,
          accionRutaDoc: 'ARCHIVAR',
          areaOrigenId: AREA_DIR,
          documentoInternoId: DOC_INF_ID,
          versionDocumentalEsperada: 2,
        },
      );
      expect(okInfSod?.version_documental).toBe(2);

      // BORRADOR puro INF rechazado
      await expect(
        validarSustentoDocumentalParaActuacion(
          construirDbIntegrada({ tipo: 'INF', estadoDoc: 'BORRADOR', estadoRevisionInf: 'BORRADOR' }).cliente,
          { expedienteId: EXP_ID, accionRutaDoc: 'ARCHIVAR', areaOrigenId: AREA_DIR, documentoInternoId: DOC_INF_ID },
        ),
      ).rejects.toMatchObject({ code: 'DOCUMENTO_SUSTENTO_NO_CONSOLIDADO' });

      // MEM PENDIENTE_FIRMA rechazado
      await expect(
        validarSustentoDocumentalParaActuacion(
          construirDbIntegrada({ tipo: 'MEM', estadoDoc: 'PENDIENTE_FIRMA' }).cliente,
          { expedienteId: EXP_ID, accionRutaDoc: 'ARCHIVAR', areaOrigenId: AREA_DIR, documentoInternoId: DOC_MEM_ID },
        ),
      ).rejects.toMatchObject({ code: 'DOCUMENTO_SUSTENTO_NO_CONSOLIDADO' });

      // ANULADO rechazado
      await expect(
        validarSustentoDocumentalParaActuacion(
          construirDbIntegrada({ tipo: 'PROV', estadoDoc: 'ANULADO' }).cliente,
          { expedienteId: EXP_ID, accionRutaDoc: 'ARCHIVAR', areaOrigenId: AREA_DIR, documentoInternoId: DOC_PROV_ID },
        ),
      ).rejects.toMatchObject({ code: 'DOCUMENTO_SUSTENTO_ANULADO' });

      // Expediente ajeno rechazado
      await expect(
        validarSustentoDocumentalParaActuacion(
          construirDbIntegrada({ docExpedienteId: OTRO_EXP_ID }).cliente,
          { expedienteId: EXP_ID, accionRutaDoc: 'ARCHIVAR', areaOrigenId: AREA_DIR, documentoInternoId: DOC_PROV_ID },
        ),
      ).rejects.toMatchObject({ code: 'DOCUMENTO_NO_VINCULADO_AL_EXPEDIENTE' });

      // Unidad emisora incompatible rechazada
      await expect(
        validarSustentoDocumentalParaActuacion(
          construirDbIntegrada({ areaEmisoraId: AREA_SEC }).cliente,
          { expedienteId: EXP_ID, accionRutaDoc: 'ARCHIVAR', areaOrigenId: AREA_DIR, documentoInternoId: DOC_PROV_ID },
        ),
      ).rejects.toMatchObject({ code: 'DOCUMENTO_AREA_EMISORA_INCOMPATIBLE' });

      // Tipo no habilitado (RES) rechazado
      await expect(
        validarSustentoDocumentalParaActuacion(
          construirDbIntegrada({ tipo: 'RES', estadoDoc: 'EMITIDO' }).cliente,
          { expedienteId: EXP_ID, accionRutaDoc: 'ARCHIVAR', areaOrigenId: AREA_DIR, documentoInternoId: DOC_RES_ID },
        ),
      ).rejects.toMatchObject({ code: 'TIPO_DOCUMENTO_NO_HABILITADO_ARCHIVO' });

      // Versión desactualizada rechazada
      await expect(
        validarSustentoDocumentalParaActuacion(
          construirDbIntegrada({ tipo: 'INF', estadoDoc: 'EMITIDO', versionInf: 2 }).cliente,
          {
            expedienteId: EXP_ID,
            accionRutaDoc: 'ARCHIVAR',
            areaOrigenId: AREA_DIR,
            documentoInternoId: DOC_INF_ID,
            versionDocumentalEsperada: 1,
          },
        ),
      ).rejects.toMatchObject({ code: 'CONFLICTO_VERSION_DOCUMENTO_SUSTENTO' });

      // SHA alterado rechazado
      await expect(
        validarSustentoDocumentalParaActuacion(
          construirDbIntegrada({ tipo: 'PROV', estadoDoc: 'EMITIDO', shaDoc: SHA_VALIDO }).cliente,
          {
            expedienteId: EXP_ID,
            accionRutaDoc: 'ARCHIVAR',
            areaOrigenId: AREA_DIR,
            documentoInternoId: DOC_PROV_ID,
            sha256DocumentoEsperado: SHA_OTRO,
          },
        ),
      ).rejects.toMatchObject({ code: 'CONFLICTO_INTEGRIDAD_DOCUMENTO_SUSTENTO' });
    } finally {
      process.env.DATABASE_URL = prevLab;
      if (prevLabMode === undefined) {
        delete process.env.SIGD_LAB_MODE;
      } else {
        process.env.SIGD_LAB_MODE = prevLabMode;
      }
    }
  });

  it('11..14: endpoint POST /archivar permite con o sin sustento, preserva bloqueo de prevalidación y ejecuta ROLLBACK atómico si falla el vínculo', async () => {
    // A) Sin documento -> 200 OK y 0 vínculos
    const withCtx = (app: express.Express) => {
      app.use((_req, _res, next) => {
        runWithContext(crearContexto({ usuario_id: USER_DIR, area_id: AREA_DIR }), () => next());
      });
    };

    const dbSinDoc = construirDbIntegrada();
    const appSinDoc = express();
    appSinDoc.use(express.json());
    withCtx(appSinDoc);
    appSinDoc.use('/api/v1/expedientes', crearRouterDerivaciones(dbSinDoc.pool, { obtenerActor: vi.fn().mockResolvedValue(actorDir) } as any));
    appSinDoc.use(errorMiddleware);

    const resSinDoc = await request(appSinDoc)
      .post(`/api/v1/expedientes/${EXP_ID}/archivar`)
      .send({ estante: 'EST-1', balda: 'B-1', caja: 'CAJ-1' });
    expect(resSinDoc.status).toBe(200);
    expect(resSinDoc.body.nuevoEstado).toBe('ARCHIVADO');
    expect(resSinDoc.body.documento_sustento).toBeNull();
    expect(dbSinDoc.escrituras.some((w) => w.startsWith('INSERT_VINCULO'))).toBe(false);
    expect(dbSinDoc.estadoTx().commitEjecutado).toBe(true);

    // B) Con PROV EMITIDO -> 200 OK y registra vínculo formal ARCHIVAR con movimiento_id + fecha_hora
    const dbConDoc = construirDbIntegrada({ tipo: 'PROV', estadoDoc: 'EMITIDO' });
    const appConDoc = express();
    appConDoc.use(express.json());
    withCtx(appConDoc);
    appConDoc.use('/api/v1/expedientes', crearRouterDerivaciones(dbConDoc.pool, { obtenerActor: vi.fn().mockResolvedValue(actorDir) } as any));
    appConDoc.use(errorMiddleware);

    const resConDoc = await request(appConDoc)
      .post(`/api/v1/expedientes/${EXP_ID}/archivar`)
      .send({
        estante: 'EST-2',
        balda: 'B-2',
        caja: 'CAJ-2',
        documento_interno_id: DOC_PROV_ID,
        version_documental_esperada: 1,
        sha256_documento_esperado: SHA_VALIDO,
      });
    expect(resConDoc.status).toBe(200);
    expect(resConDoc.body.nuevoEstado).toBe('ARCHIVADO');
    expect(resConDoc.body.documento_sustento?.documento_interno_id).toBe(DOC_PROV_ID);
    expect(dbConDoc.escrituras).toContain(`INSERT_VINCULO:ARCHIVAR:${DOC_PROV_ID}`);
    expect(dbConDoc.estadoTx().commitEjecutado).toBe(true);

    // C) Prevalidación bloqueada (NOTIFICACION_NO_VERIFICABLE) NO se salta ni con PROV EMITIDO
    const dbBloqueadoPrev = construirDbIntegrada({ notifsCasillaElegibles: false });
    const appBloq = express();
    appBloq.use(express.json());
    appBloq.use('/api/v1/expedientes', crearRouterDerivaciones(dbBloqueadoPrev.pool, { obtenerActor: vi.fn().mockResolvedValue(actorDir) } as any));
    appBloq.use(errorMiddleware);

    const resBloq = await request(appBloq)
      .post(`/api/v1/expedientes/${EXP_ID}/archivar`)
      .send({
        estante: 'EST-2',
        balda: 'B-2',
        caja: 'CAJ-2',
        documento_interno_id: DOC_PROV_ID,
      });
    expect(resBloq.status).toBe(409);
    expect(resBloq.body.code).toBe('NOTIFICACION_NO_VERIFICABLE');
    expect(dbBloqueadoPrev.escrituras).toHaveLength(0);
    expect(dbBloqueadoPrev.estadoTx().rollbackEjecutado).toBe(true);

    // D) Fallo al insertar vínculo ejecuta ROLLBACK atómico sin commit ni duplicación
    const dbFalloVinc = construirDbIntegrada({ fallarAlVincular: true });
    const appFallo = express();
    appFallo.use(express.json());
    withCtx(appFallo);
    appFallo.use('/api/v1/expedientes', crearRouterDerivaciones(dbFalloVinc.pool, { obtenerActor: vi.fn().mockResolvedValue(actorDir) } as any));
    appFallo.use(errorMiddleware);

    const resFallo = await request(appFallo)
      .post(`/api/v1/expedientes/${EXP_ID}/archivar`)
      .send({
        estante: 'EST-3',
        balda: 'B-3',
        caja: 'CAJ-3',
        documento_interno_id: DOC_PROV_ID,
      });
    expect(resFallo.status).toBe(500);
    expect(dbFalloVinc.estadoTx().rollbackEjecutado).toBe(true);
    expect(dbFalloVinc.estadoTx().commitEjecutado).toBe(false);
  });

  it('15: servicio archivarExpediente guarda instantánea documental y registrarVinculoMovimientoActuacion acepta ARCHIVAR', async () => {
    const db = construirDbIntegrada();
    await runWithContext(crearContexto({ usuario_id: USER_DIR, area_id: AREA_DIR }), async () => {
      const mov = await archivarExpediente(db.cliente, EXP_ID, {
        estante: 'E-04',
        balda: 'B-02',
        caja: 'C-09',
        documento_sustento_meta: {
          documento_interno_id: DOC_PROV_ID,
          tipo_documental_codigo: 'PROV',
          numero_documento: null,
          estado: 'EMITIDO',
          sha256_documento: SHA_VALIDO,
          version_documental: 1,
        },
      });
      expect(mov.movimiento_id).toBe('77777777-7777-4777-8777-777777777801');
      expect(mov.fecha_hora).toBe('2026-11-28T10:00:00Z');
      const movSqlWrite = db.escrituras.find((w) => w.startsWith('INSERT_MOVIMIENTO:'));
      expect(movSqlWrite).toContain(DOC_PROV_ID);
      expect(movSqlWrite).toContain('sha256_documento_sustento');

      await registrarVinculoMovimientoActuacion(db.cliente, {
        documento: {
          documento_interno_id: DOC_PROV_ID,
          tipo_documental_codigo: 'PROV',
          numero_documento: null,
          estado: 'EMITIDO',
          sha256_documento: SHA_VALIDO,
          version_documental: 1,
        },
        expedienteId: EXP_ID,
        accionRutaDoc: 'ARCHIVAR',
        movimientoId: mov.movimiento_id,
        movimientoFechaHora: mov.fecha_hora,
        creadoPor: USER_DIR,
      });
      expect(db.escrituras).toContain(`INSERT_VINCULO:ARCHIVAR:${DOC_PROV_ID}`);
    });
  });
});
