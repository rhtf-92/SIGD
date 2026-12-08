import { describe, expect, it, vi } from 'vitest';
import type { Pool, PoolClient } from 'pg';
import express from 'express';
import request from 'supertest';
import { prevalidacionArchivo } from '../../../../src/domains/rutadoc/prevalidacionArchivo.service.js';
import { evaluarCapacidadesExpediente } from '../../../../src/domains/rutadoc/derivaciones.service.js';
import { crearRouterDerivaciones } from '../../../../src/domains/rutadoc/derivaciones.controller.js';
import { errorMiddleware } from '../../../../src/middleware/error-middleware.js';
import type { ActorRutaDoc } from '../../../../src/domains/rutadoc/rutadoc.types.js';

const EXP_ID = '22222222-2222-4222-8222-222222222090';
const AREA_DIR = 'a0000000-0000-0000-0000-000000000002';
const AREA_SEC = 'a0000000-0000-4000-8000-000000000012';
const USER_DIR = '11111111-1111-4111-8111-111111111002';
const PERS_DIR = '20000000-0000-4000-8000-000000000002';
const SOL_ID = '90000000-0000-4000-8000-000000000099';
const USER_CIUD = '11111111-1111-4111-8111-111111111099';
const SHA_OK = 'c'.repeat(64);

const actorDir: ActorRutaDoc = {
  id: USER_DIR,
  idPersona: PERS_DIR,
  roles: ['DIRECTOR'],
  unidadOrganicaId: AREA_DIR,
  contextoOperacion: 'INSTITUCIONAL',
};

interface EscenarioMock {
  estado?: string;
  areaActualId?: string;
  obsInternas?: number;
  obsCiudadanas?: number;
  reqInternosAbiertos?: number;
  resoluciones?: Array<{ resolucion_id: string; numero_resolucion: string | null; estado: string; firmado_en: string | null }>;
  firmasDigitales?: Array<{ documento_id: string; cvd: string | null; sha256_firmado: string | null; s3_key: string | null; fecha_sello_tsa: string | null }>;
  docsResDocucore?: Array<{ documento_interno_id: string; codigo_trazabilidad: string; estado: string; estado_resolucion: string | null; estado_firma: string | null; nivel_confianza: string | null }>;
  modalidad?: string | null;
  outboxEstados?: Array<{ estado: string; total: string }>;
  notifsCasilla?: Array<{
    id: string;
    tipo_acto: string;
    estado: string;
    fecha_deposito: string | null;
    fecha_lectura: string | null;
    fecha_descarga: string | null;
    id_acuse: string | null;
  }>;
  tieneTrazaCasilla?: boolean;
  smtpAceptado?: boolean;
  presencialEntregado?: boolean;
  fallarEnSql?: string;
}

function construirDbEscenario(esc: EscenarioMock = {}) {
  const escrituras: string[] = [];
  const base = {
    estado: 'RESUELTO',
    areaActualId: AREA_DIR,
    obsInternas: 0,
    obsCiudadanas: 0,
    reqInternosAbiertos: 0,
    resoluciones: [
      {
        resolucion_id: 'res-hist-1',
        numero_resolucion: 'RD-015-2026',
        estado: 'NOTIFICADA',
        firmado_en: '2026-11-28T08:00:00Z',
      },
    ],
    firmasDigitales: [
      {
        documento_id: 'adj-res-1',
        cvd: 'CVD-2026-001',
        sha256_firmado: SHA_OK,
        s3_key: 'resoluciones/rd-015-2026.pdf',
        fecha_sello_tsa: '2026-11-28T08:00:00Z',
      },
    ],
    docsResDocucore: [],
    modalidad: 'CASILLA_CUENTA',
    outboxEstados: [{ estado: 'PROCESADO', total: '1' }],
    notifsCasilla: [
      {
        id: '88888888-8888-4888-8888-888888888001',
        usuario_id: USER_CIUD,
        persona_id: SOL_ID,
        cut: 'EXP-2026-000090',
        tipo_acto: 'RESOLUCION',
        estado: 'PUESTA_A_DISPOSICION',
        fecha_deposito: '2026-11-28T08:01:00Z',
        fecha_lectura: null,
        fecha_descarga: null,
        id_acuse: null,
      },
    ],
    tieneTrazaCasilla: true,
    smtpAceptado: false,
    presencialEntregado: false,
    ...esc,
  };

  const queryFn = vi.fn(async (sql: string) => {
    const s = String(sql);
    if (base.fallarEnSql && s.includes(base.fallarEnSql)) {
      throw Object.assign(new Error(`Fallo simulado PG en ${base.fallarEnSql}`), { code: '57014' });
    }
    if (/^\s*(INSERT|UPDATE|DELETE)\b/i.test(s)) {
      escrituras.push(s);
    }
    if (s.includes("to_regclass('sigd_rut.expediente_observacion')")) {
      return {
        rowCount: 1,
        rows: [
          {
            db: 'sigd_lab',
            obs_ciudadana: 'sigd_rut.expediente_observacion',
            req_interno: 'sigd_doc.requerimiento_interno',
            resolucion: 'sigd_doc.resolucion',
            firma_digital: 'sigd_doc.firma_digital_documento',
            firma_doc_interno: 'sigd_doc.firma_documento_interno',
            doc_interno: 'sigd_doc.documento_interno',
            tipo_documento: 'sigd_doc.tipo_documento',
            res_inst_detalle: 'sigd_doc.resolucion_institucional_detalle',
            vinculo_act: 'sigd_doc.documento_interno_actuacion_vinculo',
            entrega_config: 'sigd_tra.expediente_entrega_configuracion',
            notificacion_casilla: 'sigd_auth.notificacion_casilla',
            notif_traza: 'sigd_auth.notificacion_trazabilidad_evento',
            cuenta_usuario: 'sigd_auth.cuenta_usuario',
            sol_vinculacion: 'sigd_tra.solicitud_vinculacion_expediente',
            entrega_envio: 'sigd_tra.entrega_registro_envio',
            ticket_presencial: 'sigd_tra.ticket_recojo_presencial',
            outbox: 'sigd_audit.evento_outbox',
            workflow_inst: 'sigd_rut.workflow_instancia',
          },
        ],
      };
    }
    if (s.includes('FROM sigd_tra.expediente e')) {
      return {
        rowCount: 1,
        rows: [
          {
            expediente_id: EXP_ID,
            codigo_expediente: 'EXP-2026-000090',
            estado_tabla: base.estado,
            estado_proyeccion: base.estado,
            estado_actual: base.estado,
            estado_actual_id: base.estado,
            area_actual_id: base.areaActualId,
            area_contexto_id: base.areaActualId,
            solicitante_id: SOL_ID,
            id_usuario_creador: USER_CIUD,
          },
        ],
      };
    }
    if (s.includes('FROM sigd_doc.expediente_tupa_vinculo')) {
      return { rowCount: 0, rows: [] };
    }
    if (s.includes('FROM sigd_rut.workflow_instancia')) {
      return { rowCount: 0, rows: [] };
    }
    if (s.includes('FROM sigd_rut.observacion_interna_expediente')) {
      return { rowCount: 1, rows: [{ pendientes: String(base.obsInternas) }] };
    }
    if (s.includes('FROM sigd_rut.expediente_observacion')) {
      return { rowCount: 1, rows: [{ pendientes: String(base.obsCiudadanas) }] };
    }
    if (s.includes('FROM sigd_doc.requerimiento_interno ri')) {
      return { rowCount: 1, rows: [{ abiertos: String(base.reqInternosAbiertos) }] };
    }
    if (s.includes('FROM sigd_doc.resolucion')) {
      return { rowCount: base.resoluciones.length, rows: base.resoluciones };
    }
    if (s.includes('FROM sigd_doc.firma_digital_documento f')) {
      return { rowCount: base.firmasDigitales.length, rows: base.firmasDigitales };
    }
    if (s.includes('FROM sigd_doc.documento_interno di')) {
      return { rowCount: base.docsResDocucore.length, rows: base.docsResDocucore };
    }
    if (s.includes('FROM sigd_tra.expediente_entrega_configuracion')) {
      return base.modalidad ? { rowCount: 1, rows: [{ modalidad: base.modalidad }] } : { rowCount: 0, rows: [] };
    }
    if (s.includes('FROM sigd_audit.evento_outbox')) {
      return { rowCount: base.outboxEstados.length, rows: base.outboxEstados };
    }
    if (s.includes('FROM sigd_auth.notificacion_casilla')) {
      const filtradas = base.notifsCasilla.filter((n) =>
        ['RESOLUCION', 'ACTA', 'RESULTADO', 'NOTIFICACION_RESOLUCION', 'ENTREGA_RESULTADO', 'CONSTANCIA'].includes(
          n.tipo_acto,
        ),
      );
      return { rowCount: filtradas.length, rows: filtradas };
    }
    if (s.includes('FROM sigd_auth.notificacion_trazabilidad_evento')) {
      return base.tieneTrazaCasilla
        ? {
            rowCount: 1,
            rows: [
              {
                notificacion_id: '88888888-8888-4888-8888-888888888001',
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
    if (s.includes('FROM sigd_tra.entrega_registro_envio')) {
      return { rowCount: 1, rows: [{ existe: base.smtpAceptado }] };
    }
    if (s.includes('FROM sigd_tra.ticket_recojo_presencial')) {
      return { rowCount: 1, rows: [{ existe: base.presencialEntregado }] };
    }
    return { rowCount: 0, rows: [] };
  });

  const client = { query: queryFn, release: vi.fn() } as unknown as PoolClient;
  const pool = { query: queryFn, connect: vi.fn(async () => client) } as unknown as Pool;
  return { pool, queryFn, escrituras };
}

describe('Bloque 6A-5 Fase 2A — Prevalidación Segura de Archivamiento', () => {
  it('casos 1..6: bloquea estado != RESUELTO, sin custodia, sin facultad, obs interna, obs ciudadana y requerimiento abierto sin crear CIERRE/ARCHIVADO', async () => {
    const rEstado = await prevalidacionArchivo(construirDbEscenario({ estado: 'EN_REVISION' }).pool, {
      expedienteId: EXP_ID,
      actor: actorDir,
      contextoOperacion: 'INSTITUCIONAL',
    });
    expect(rEstado.elegible).toBe(false);
    expect(rEstado.codigoBloqueoPrincipal).toBe('ESTADO_INVALIDO');

    const rCust = await prevalidacionArchivo(construirDbEscenario({ areaActualId: AREA_SEC }).pool, {
      expedienteId: EXP_ID,
      actor: actorDir,
      contextoOperacion: 'INSTITUCIONAL',
    });
    expect(rCust.elegible).toBe(false);
    expect(rCust.codigoBloqueoPrincipal).toBe('BOLA_VIOLATION_CUSTODIA_AJENA');

    const rFac = await prevalidacionArchivo(construirDbEscenario().pool, {
      expedienteId: EXP_ID,
      actor: { ...actorDir, roles: ['ESPECIALISTA'] },
      contextoOperacion: 'INSTITUCIONAL',
    });
    expect(rFac.elegible).toBe(false);
    expect(rFac.codigoBloqueoPrincipal).toBe('SIN_FACULTAD_ARCHIVO');

    const rObsInt = await prevalidacionArchivo(construirDbEscenario({ obsInternas: 1 }).pool, {
      expedienteId: EXP_ID,
      actor: actorDir,
      contextoOperacion: 'INSTITUCIONAL',
    });
    expect(rObsInt.elegible).toBe(false);
    expect(rObsInt.codigoBloqueoPrincipal).toBe('OBSERVACION_INTERNA_PENDIENTE');

    const rObsCiud = await prevalidacionArchivo(construirDbEscenario({ obsCiudadanas: 1 }).pool, {
      expedienteId: EXP_ID,
      actor: actorDir,
      contextoOperacion: 'INSTITUCIONAL',
    });
    expect(rObsCiud.elegible).toBe(false);
    expect(rObsCiud.codigoBloqueoPrincipal).toBe('OBSERVACION_CIUDADANA_PENDIENTE');

    const dbReq = construirDbEscenario({ reqInternosAbiertos: 2 });
    const rReq = await prevalidacionArchivo(dbReq.pool, {
      expedienteId: EXP_ID,
      actor: actorDir,
      contextoOperacion: 'INSTITUCIONAL',
    });
    expect(rReq.elegible).toBe(false);
    expect(rReq.codigoBloqueoPrincipal).toBe('REQUERIMIENTO_INTERNO_PENDIENTE');
    expect(dbReq.escrituras).toHaveLength(0);
  });

  it('casos 7..11: falla cerrado ante error PG, evidencia resolutiva ausente, firma sintética/no verificable, outbox pendiente y notificación solo interna', async () => {
    const rErrPg = await prevalidacionArchivo(
      construirDbEscenario({ fallarEnSql: 'FROM sigd_rut.expediente_observacion' }).pool,
      { expedienteId: EXP_ID, actor: actorDir, contextoOperacion: 'INSTITUCIONAL' },
    );
    expect(rErrPg.elegible).toBe(false);
    expect(rErrPg.codigoBloqueoPrincipal).toBe('OBSERVACION_CIUDADANA_NO_VERIFICABLE');

    const rSinRes = await prevalidacionArchivo(
      construirDbEscenario({ resoluciones: [], firmasDigitales: [], docsResDocucore: [] }).pool,
      { expedienteId: EXP_ID, actor: actorDir, contextoOperacion: 'INSTITUCIONAL' },
    );
    expect(rSinRes.elegible).toBe(false);
    expect(rSinRes.codigoBloqueoPrincipal).toBe('EVIDENCIA_RESOLUTIVA_AUSENTE');

    const rFirmaNoVerif = await prevalidacionArchivo(
      construirDbEscenario({
        resoluciones: [],
        firmasDigitales: [],
        docsResDocucore: [
          {
            documento_interno_id: 'doc-res-1',
            codigo_trazabilidad: 'DOC-RES-001',
            estado: 'BORRADOR',
            estado_resolucion: 'REVISION_CONFORME',
            estado_firma: null,
            nivel_confianza: 'SINTETICO',
          },
        ],
      }).pool,
      { expedienteId: EXP_ID, actor: actorDir, contextoOperacion: 'INSTITUCIONAL' },
    );
    expect(rFirmaNoVerif.elegible).toBe(false);
    expect(rFirmaNoVerif.codigoBloqueoPrincipal).toBe('EVIDENCIA_FIRMA_NO_VERIFICABLE');

    const rOutboxPend = await prevalidacionArchivo(
      construirDbEscenario({
        outboxEstados: [{ estado: 'PENDIENTE', total: '1' }],
        notifsCasilla: [],
        tieneTrazaCasilla: false,
      }).pool,
      { expedienteId: EXP_ID, actor: actorDir, contextoOperacion: 'INSTITUCIONAL' },
    );
    expect(rOutboxPend.elegible).toBe(false);
    expect(rOutboxPend.codigoBloqueoPrincipal).toBe('NOTIFICACION_OUTBOX_PENDIENTE');

    // Aviso interno en notificacion_casilla jamás acredita entrega al ciudadano
    const rSoloInterna = await prevalidacionArchivo(
      construirDbEscenario({
        outboxEstados: [{ estado: 'PROCESADO', total: '1' }],
        notifsCasilla: [
          {
            id: '88888888-8888-4888-8888-888888888099',
            tipo_acto: 'OBSERVACION_INTERNA_EXPEDIENTE',
            estado: 'LEIDO',
            fecha_deposito: '2026-11-28T08:05:00Z',
            fecha_lectura: '2026-11-28T08:06:00Z',
            fecha_descarga: null,
            id_acuse: null,
          },
        ],
        tieneTrazaCasilla: true,
      }).pool,
      { expedienteId: EXP_ID, actor: actorDir, contextoOperacion: 'INSTITUCIONAL' },
    );
    expect(rSoloInterna.elegible).toBe(false);
    expect(rSoloInterna.codigoBloqueoPrincipal).toBe('NOTIFICACION_NO_VERIFICABLE');
  });

  it('casos 12..15: reconoce documento histórico + notificación verificable y mantiene coherencia exacta entre capacidades, GET /prevalidacion-archivo y bloqueo en POST /archivar', async () => {
    const dbOk = construirDbEscenario();
    const resOk = await prevalidacionArchivo(dbOk.pool, {
      expedienteId: EXP_ID,
      actor: actorDir,
      contextoOperacion: 'INSTITUCIONAL',
    });
    expect(resOk.elegible).toBe(true);
    expect(resOk.fuenteVerificacion).toBe('CIRCUITO_HEREDADO');
    expect(dbOk.escrituras).toHaveLength(0);

    // Coherencia capacidades vs POST /archivar cuando falta notificación verificable
    const dbBloqueado = construirDbEscenario({ notifsCasilla: [], tieneTrazaCasilla: false });
    const caps = await evaluarCapacidadesExpediente(dbBloqueado.pool, EXP_ID, actorDir, 'INSTITUCIONAL', {
      estadoActual: 'RESUELTO',
      areaActualId: AREA_DIR,
      solicitanteId: SOL_ID,
    });
    expect(caps.archivar.visible).toBe(true);
    expect(caps.archivar.habilitado).toBe(false);
    expect(caps.archivar.codigo).toBe('NOTIFICACION_NO_VERIFICABLE');
    expect(caps.archivar.prevalidacion?.elegible).toBe(false);

    const app = express();
    app.use(express.json());
    app.use(
      '/api/v1/expedientes',
      crearRouterDerivaciones(dbBloqueado.pool, { obtenerActor: vi.fn().mockResolvedValue(actorDir) } as any),
    );
    app.use(errorMiddleware);

    const getPrev = await request(app).get(`/api/v1/expedientes/${EXP_ID}/prevalidacion-archivo`);
    expect(getPrev.status).toBe(200);
    expect(getPrev.body.elegible).toBe(false);
    expect(getPrev.body.codigoBloqueoPrincipal).toBe('NOTIFICACION_NO_VERIFICABLE');

    const postArch = await request(app)
      .post(`/api/v1/expedientes/${EXP_ID}/archivar`)
      .send({ estante: 'E-1', balda: 'B-1', caja: 'C-1' });
    expect(postArch.status).toBe(409);
    expect(postArch.body.code).toBe('NOTIFICACION_NO_VERIFICABLE');
    expect(dbBloqueado.escrituras).toHaveLength(0);
  });
});
