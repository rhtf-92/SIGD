import express from 'express';
import request from 'supertest';
import { PDFDocument } from 'pdf-lib';
import type { Pool, PoolClient } from 'pg';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderizarProveidoDerivacionA4 } from '../../../../src/domains/docucore/proveidoDerivacionPdf.helper.js';
import { renderizarAcuseRecepcionInternaA4 } from '../../../../src/domains/docucore/acuseRecepcionPdf.helper.js';
import { MemorandoStorageService } from '../../../../src/domains/docucore/memorandoStorage.service.js';
import {
  emitirProveidoDerivacionEnTransaccion,
  generarVistaPreviaProveidoPdf,
  obtenerContextoDerivacionInteligente,
  registrarAuditoriaLecturaSiAuditor,
  resolverIdentidadInstitucionalActor,
} from '../../../../src/domains/rutadoc/derivacionInteligente.service.js';
import {
  derivarExpediente,
  recepcionarExpediente,
} from '../../../../src/domains/rutadoc/derivaciones.service.js';
import { crearRouterDerivaciones } from '../../../../src/domains/rutadoc/derivaciones.controller.js';
import { RepositorioPostgresTrazabilidadRutaDoc } from '../../../../src/domains/rutadoc/trazabilidad.repository.js';
import { ServicioTrazabilidadRutaDoc } from '../../../../src/domains/rutadoc/trazabilidad.service.js';
import { ConsultaPublicaService } from '../../../../src/domains/tramicore/consultaPublica.service.js';
import type { ActorRutaDoc } from '../../../../src/domains/rutadoc/rutadoc.types.js';
import { crearContexto, runWithContext } from '../../../../src/shared/request-context/request-context.js';
import { errorMiddleware } from '../../../../src/middleware/error-middleware.js';

const EXP_ID = '22222222-2222-4222-8222-222222222090';
const SOLICITANTE_ID = '99999999-9999-4999-8999-999999999001';
const AREA_MP_ID = 'a0000000-0000-0000-0000-000000000001';
const AREA_SEC_ACAD_ID = 'a0000000-0000-0000-0000-000000000012';
const AREA_AJENA_ID = 'a0000000-0000-0000-0000-000000000015';
const USER_MP_ID = '11111111-1111-4111-8111-111111111010';
const USER_SEC_ID = '11111111-1111-4111-8111-111111111012';
const USER_AUDITOR_ID = '11111111-1111-4111-8111-111111111098';
const USER_ADMIN_TECH_ID = '11111111-1111-4111-8111-111111111099';
const USER_CIUDADANO_ID = '11111111-1111-4111-8111-111111111050';
const USER_AJENO_ID = '11111111-1111-4111-8111-111111111077';

function buildLabMockDb(options?: {
  estadoInicial?: string;
  areaActualInicial?: string;
  fallarAlHacerCommit?: boolean;
}) {
  const state = {
    estado: options?.estadoInicial ?? 'EN_CALIFICACION',
    areaActualId: options?.areaActualInicial ?? AREA_MP_ID,
    correlativoProv: 0,
    correlativoCalls: 0,
    documentosInternos: [] as Array<Record<string, unknown>>,
    entregas: [] as Array<Record<string, unknown>>,
    eventosEntrega: [] as Array<Record<string, unknown>>,
    movimientos: [] as Array<Record<string, unknown>>,
    vinculos: [] as Array<Record<string, unknown>>,
    auditorias: [] as Array<Record<string, unknown>>,
    outbox: [] as Array<Record<string, unknown>>,
    seqCounter: 1,
    rollbacks: 0,
  };

  const queryImpl = async (sqlRaw: string, params: unknown[] = []) => {
    const sql = sqlRaw.replace(/\s+/g, ' ').trim();

    if (
      sql === 'BEGIN' ||
      sql === 'COMMIT' ||
      sql === 'ROLLBACK' ||
      sql.startsWith('SAVEPOINT ') ||
      sql.startsWith('RELEASE SAVEPOINT ') ||
      sql.startsWith('ROLLBACK TO SAVEPOINT ')
    ) {
      if (sql === 'COMMIT' && options?.fallarAlHacerCommit) {
        throw new Error('SIMULATED_COMMIT_FAILURE');
      }
      if (sql === 'ROLLBACK') {
        state.rollbacks += 1;
      }
      return { rows: [], rowCount: 0 };
    }

    if (sql.includes('pg_advisory_xact_lock')) {
      return { rows: [{ pg_advisory_xact_lock: '' }], rowCount: 1 };
    }

    // Identidad institucional del actor (MP, SEC_ACAD, etc.)
    if (sql.includes('FROM sigd_auth.cuenta_usuario cu')) {
      const uid = String(params[0] ?? '');
      if (uid === USER_MP_ID) {
        return {
          rows: [
            {
              usuario: 'mesa_partes_lab',
              nombre_completo: 'Operador Mesa de Partes [LABORATORIO]',
              rol_codigo: 'MESA_PARTES',
              rol_nombre: 'MESA_PARTES',
              cargo_codigo: 'LAB_OP_MPV',
              cargo_nombre: '[LABORATORIO] Operador de Mesa de Partes',
              area_id: AREA_MP_ID,
              area_codigo: 'MP',
              area_nombre: 'Mesa de Partes',
              sigla_documental: 'MP',
            },
          ],
          rowCount: 1,
        };
      }
      if (uid === USER_SEC_ID) {
        return {
          rows: [
            {
              usuario: 'secretario_lab',
              nombre_completo: 'Secretario Académico [LABORATORIO]',
              rol_codigo: 'SECRETARIO',
              rol_nombre: 'SECRETARIO',
              cargo_codigo: 'LAB_SECRETARIO',
              cargo_nombre: '[LABORATORIO] Secretario Académico',
              area_id: AREA_SEC_ACAD_ID,
              area_codigo: 'SEC_ACAD',
              area_nombre: 'Secretaría Académica',
              sigla_documental: 'SEC-ACAD',
            },
          ],
          rowCount: 1,
        };
      }
      return {
        rows: [
          {
            usuario: 'usuario_lab',
            nombre_completo: 'Usuario Lab',
            rol_codigo: 'AUDITOR_INSTITUCIONAL',
            rol_nombre: 'AUDITOR_INSTITUCIONAL',
            cargo_codigo: null,
            cargo_nombre: 'Personal Institucional',
            area_id: AREA_AJENA_ID,
            area_codigo: 'TES',
            area_nombre: 'Tesorería',
            sigla_documental: 'TES',
          },
        ],
        rowCount: 1,
      };
    }

    if (sql.includes('FROM sigd_auth.cuenta_usuario WHERE id_usuario')) {
      return { rows: [{ id_persona: null }], rowCount: 1 };
    }

    // Destinatario de área
    if (sql.includes('AS area_codigo') && sql.includes('FROM sigd_org.area a')) {
      const areaId = String(params[0] ?? '');
      if (areaId === AREA_SEC_ACAD_ID) {
        return {
          rows: [
            {
              area_id: AREA_SEC_ACAD_ID,
              area_codigo: 'SEC_ACAD',
              area_nombre: 'Secretaría Académica',
              destinatario_nombre: 'Secretario Académico [LABORATORIO]',
              destinatario_cargo: '[LABORATORIO] Secretario Académico',
            },
          ],
          rowCount: 1,
        };
      }
      if (areaId === AREA_MP_ID) {
        return {
          rows: [
            {
              area_id: AREA_MP_ID,
              area_codigo: 'MP',
              area_nombre: 'Mesa de Partes',
              destinatario_nombre: 'Operador Mesa de Partes [LABORATORIO]',
              destinatario_cargo: '[LABORATORIO] Operador de Mesa de Partes',
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    }

    // Expediente contexto en derivacionInteligente
    if (sql.includes('e.expediente_id::text') && sql.includes('AS tupa_nombre')) {
      return {
        rows: [
          {
            expediente_id: EXP_ID,
            codigo_expediente: 'EXP-2026-000040',
            asunto: 'Certificado de Estudios Superiores (6 Semestres) - DSI',
            estado_actual: state.estado,
            area_actual_id: state.areaActualId,
            area_actual_codigo: state.areaActualId === AREA_MP_ID ? 'MP' : 'SEC_ACAD',
            area_actual_nombre:
              state.areaActualId === AREA_MP_ID ? 'Mesa de Partes' : 'Secretaría Académica',
            tupa_nombre: 'Certificado de Estudios Superiores (6 Semestres)',
          },
        ],
        rowCount: 1,
      };
    }

    // TupaDestinoService check 1: SELECT expediente_id FROM sigd_tra.expediente
    if (sql.includes('SELECT expediente_id FROM sigd_tra.expediente')) {
      return { rows: [{ expediente_id: EXP_ID }], rowCount: 1 };
    }

    // EnrutabilidadService check
    if (sql.includes('WITH areas_solicitadas AS')) {
      return {
        rows: [
          {
            area_id: AREA_SEC_ACAD_ID,
            codigo: 'SEC_ACAD',
            nombre: 'Secretaría Académica',
            existe: true,
            vigente: true,
            enrutable: true,
            receptores_operativos: 1,
          },
          {
            area_id: AREA_MP_ID,
            codigo: 'MP',
            nombre: 'Mesa de Partes',
            existe: true,
            vigente: true,
            enrutable: true,
            receptores_operativos: 1,
          },
        ],
        rowCount: 2,
      };
    }

    // Expediente contexto en TupaDestinoService / controller
    if (sql.includes('e.solicitante_id::text AS solicitante_id')) {
      return {
        rows: [
          {
            expediente_id: EXP_ID,
            solicitante_id: SOLICITANTE_ID,
            estado_actual_id: state.estado,
            area_contexto_id: state.areaActualId,
          },
        ],
        rowCount: 1,
      };
    }

    if (sql.includes('AS estado_actual_id') && sql.includes('FROM sigd_tra.expediente e')) {
      return {
        rows: [
          {
            estado_actual_id: state.estado,
            area_contexto_id: state.areaActualId,
            codigo_expediente: 'EXP-2026-000040',
            solicitante_id: SOLICITANTE_ID,
          },
        ],
        rowCount: 1,
      };
    }

    // Documentos adjuntos del expediente
    if (sql.includes('FROM sigd_doc.documento_adjunto da')) {
      return {
        rows: [
          {
            documento_adjunto_id: 'adj-001',
            nombre_archivo: 'solicitud-certificado-dsi.pdf',
            tipo_documental: 'Solicitud de Trámite',
            sha256: 'a'.repeat(64),
            creado_en: '2026-12-03T10:00:00Z',
            folio_inicio: 1,
            folio_fin: 2,
          },
          {
            documento_adjunto_id: 'adj-002',
            nombre_archivo: 'voucher-tupa-certificado.pdf',
            tipo_documental: 'Comprobante de Pago',
            sha256: 'b'.repeat(64),
            creado_en: '2026-12-03T10:01:00Z',
            folio_inicio: 3,
            folio_fin: 3,
          },
        ],
        rowCount: 2,
      };
    }

    // TUPA vinculo p4-fila-06
    if (sql.includes('FROM sigd_doc.expediente_tupa_vinculo v')) {
      return {
        rows: [
          {
            codigo_ref: 'p4-fila-06',
            version_tupa: 'TUPA-2026-LAB',
            denominacion: 'Certificado de Estudios Superiores (6 Semestres)',
            unidad_receptora_id: AREA_MP_ID,
            unidad_receptora_codigo: 'MP',
            unidad_receptora_nombre: 'Mesa de Partes',
            unidad_responsable_id: AREA_SEC_ACAD_ID,
            unidad_responsable_codigo: 'SEC_ACAD',
            unidad_responsable_nombre: 'Secretaría Académica',
            unidad_resolutiva_id: AREA_AJENA_ID,
            unidad_resolutiva_codigo: 'DIR',
            unidad_resolutiva_nombre: 'Dirección General',
            unidad_financiera_id: null,
            unidad_financiera_codigo: null,
            unidad_financiera_nombre: null,
            intervencion_financiera: 'VALIDACION_PREVIA_DERIVACION',
            perfil_responsable_id: null,
            perfil_responsable_codigo: null,
            perfil_responsable_nombre: null,
          },
        ],
        rowCount: 1,
      };
    }

    if (sql.includes('FROM sigd_doc.tipo_documento') && sql.includes("UPPER(codigo) = 'PROV'")) {
      return {
        rows: [{ tipo_documental_id: 'a373f0c7-8d3e-4328-aec1-78409b53915a' }],
        rowCount: 1,
      };
    }

    if (sql.includes('sigd_doc.fn_asignar_siguiente_correlativo_documental')) {
      state.correlativoCalls += 1;
      state.correlativoProv += 1;
      return { rows: [{ correlativo: state.correlativoProv }], rowCount: 1 };
    }

    if (sql.includes('AS tupa_nombre') || sql.includes('AS area_origen_codigo')) {
      return {
        rows: [
          {
            codigo_expediente: 'EXP-2026-000040',
            asunto: 'Certificado de Estudios Superiores (6 Semestres) - DSI',
            area_origen_codigo: 'MP',
            area_origen_nombre: 'Mesa de Partes',
            sigla_documental: 'MP',
            tupa_codigo: 'p4-fila-06',
            tupa_nombre: 'Certificado de Estudios Superiores (6 Semestres)',
          },
        ],
        rowCount: 1,
      };
    }

    if (sql.includes('INSERT INTO sigd_doc.documento_interno')) {
      state.documentosInternos.push({
        documento_interno_id: params[0],
        expediente_id: params[4],
        numero_correlativo: params[9],
        numero_documento: params[11],
        clave_idempotencia: params[12],
        sha256_preliminar: params[13],
      });
      return { rows: [], rowCount: 1 };
    }

    if (sql.includes('INSERT INTO sigd_doc.entrega_documento_interno ')) {
      const entregaId = `ent-${state.entregas.length + 1}`;
      state.entregas.push({
        entrega_id: entregaId,
        documento_interno_id: params[0],
        area_emisora_id: params[1],
        area_destinataria_id: params[2],
        estado_entrega: 'PUESTO_A_DISPOSICION',
        enviado_por: params[3],
        clave_idempotencia: params[4],
      });
      return { rows: [{ entrega_id: entregaId }], rowCount: 1 };
    }

    if (sql.includes('FROM sigd_doc.entrega_documento_interno') && sql.includes('FOR UPDATE')) {
      const ent = state.entregas.find((e) => e.documento_interno_id === params[0]);
      return { rows: ent ? [ent] : [], rowCount: ent ? 1 : 0 };
    }

    if (sql.includes('UPDATE sigd_doc.entrega_documento_interno')) {
      const ent = state.entregas.find((e) => e.entrega_id === params[0]);
      if (ent) {
        ent.estado_entrega = 'ACUSADO';
        ent.recibido_por = params[1];
        ent.acuse_por = params[1];
        ent.acuse_en = params[2];
        ent.observacion_recepcion = params[3];
      }
      return { rows: [], rowCount: ent ? 1 : 0 };
    }

    if (sql.includes('INSERT INTO sigd_doc.entrega_documento_interno_evento')) {
      state.eventosEntrega.push({
        entrega_id: params[0],
        documento_interno_id: params[1],
        tipo_evento: params[2],
        actor_usuario_id: params[3],
        area_actor_id: params[4],
        detalle: JSON.parse(String(params[5] ?? '{}')),
      });
      return { rows: [], rowCount: 1 };
    }

    if (sql.includes('INSERT INTO sigd_audit.bitacora_auditoria')) {
      state.auditorias.push({
        correlation_id: params[0],
        usuario_id: params[1],
        tabla: sql.includes('VALUES') ? sql : '',
        datos_despues: params[params.length - 1],
      });
      return { rows: [], rowCount: 1 };
    }

    if (sql.includes('INSERT INTO sigd_audit.evento_outbox')) {
      const evId = `ev-${state.outbox.length + 1}`;
      state.outbox.push({ id_evento: evId, params });
      return { rows: [{ id_evento: evId }], rowCount: 1 };
    }

    if (sql.includes('FROM sigd_rut.movimiento_tramite') && sql.includes('WHERE clave_idempotencia = $1')) {
      const found = state.movimientos.find((m) => m.clave_idempotencia === params[0]);
      return { rows: found ? [found] : [], rowCount: found ? 1 : 0 };
    }

    if (sql.includes('FROM sigd_rut.movimiento_tramite') && sql.includes('clave_idempotencia LIKE')) {
      return { rows: [{ existe: false }], rowCount: 1 };
    }

    if (sql.includes('INSERT INTO sigd_rut.movimiento_tramite')) {
      const isExplicitId = sql.includes('( id_movimiento,') || sql.includes('(id_movimiento,');
      const movId = isExplicitId
        ? String(params[0])
        : `44444444-4444-4444-8444-44444444400${state.seqCounter}`;
      const fechaIso = new Date().toISOString();
      const evento = sql.includes("'RECEPCION'") ? 'RECEPCION' : 'DERIVACION';
      const estadoNuevo = sql.includes("'EN_REVISION'") ? 'EN_REVISION' : 'DERIVADO';
      const datosJson = JSON.parse(String(params[params.length - 1] ?? '{}'));
      const row = {
        id_movimiento: movId,
        expediente_id: EXP_ID,
        secuencia: String(state.seqCounter++),
        evento,
        estado_anterior: evento === 'RECEPCION' ? 'DERIVADO' : state.estado,
        estado_nuevo: estadoNuevo,
        usuario_operador_id: String(isExplicitId ? params[2] : params[evento === 'RECEPCION' ? 1 : 3]),
        clave_idempotencia: isExplicitId ? params[3] : params[4],
        fecha_hora: fechaIso,
        datos: datosJson,
      };
      state.movimientos.push(row);
      return { rows: [{ movimiento_id: movId, fecha_hora: fechaIso }], rowCount: 1 };
    }

    if (sql.includes('FROM sigd_rut.movimiento_tramite') && sql.includes("evento = 'RECEPCION'")) {
      const recs = state.movimientos.filter((m) => m.evento === 'RECEPCION');
      const last = recs[recs.length - 1];
      return { rows: last ? [last] : [], rowCount: last ? 1 : 0 };
    }

    if (sql.includes('FROM sigd_org.area ad')) {
      const deriv = [...state.movimientos].reverse().find((m) => m.evento === 'DERIVACION');
      const derivDatos = (deriv?.datos as Record<string, unknown> | undefined) ?? {};
      const doc = state.documentosInternos.find(
        (d) => d.documento_interno_id === derivDatos.documento_interno_id,
      );
      return {
        rows: [
          {
            deriv_id: deriv?.id_movimiento ?? null,
            deriv_fecha: deriv?.fecha_hora ?? null,
            deriv_datos: deriv?.datos ?? null,
            ao_id: AREA_MP_ID,
            ao_codigo: 'MP',
            ao_nombre: 'Mesa de Partes',
            ad_codigo: 'SEC_ACAD',
            ad_nombre: 'Secretaría Académica',
            doc_id: doc?.documento_interno_id ?? null,
            doc_num: doc?.numero_documento ?? null,
            doc_asunto: 'Certificado de Estudios',
            doc_sha256: doc?.sha256_preliminar ?? null,
          },
        ],
        rowCount: 1,
      };
    }

    if (sql.includes("to_regclass('sigd_doc.configuracion_tipo_documento')")) {
      return { rows: [{ cfg: 'ok', pol: 'ok', reg: 'ok', vinc: 'ok' }], rowCount: 1 };
    }

    if (sql.includes('INSERT INTO sigd_doc.documento_interno_actuacion_vinculo')) {
      state.vinculos.push({ documento_interno_id: params[0], movimiento_id: params[3] });
      return { rows: [], rowCount: 1 };
    }

    if (sql.includes('UPDATE sigd_tra.expediente SET estado =')) {
      if (sql.includes("'DERIVADO'")) {
        state.estado = 'DERIVADO';
        if (params[1]) state.areaActualId = String(params[1]);
      } else if (sql.includes("'EN_REVISION'")) {
        state.estado = 'EN_REVISION';
      }
      return { rows: [], rowCount: 1 };
    }

    if (sql.includes('UPDATE sigd_rut.estado_actual_expediente')) {
      return { rows: [], rowCount: 1 };
    }

    // Controller security & eligibility helpers
    if (sql.includes('FROM sigd_org.area WHERE area_id')) {
      return {
        rows: [{ area_id: params[0], codigo: 'SEC_ACAD', nombre: 'Secretaría Académica', vigente: true }],
        rowCount: 1,
      };
    }

    if (sql.includes('FROM sigd_org.asignacion_personal ap') && sql.includes('COUNT')) {
      return { rows: [{ count: '1' }], rowCount: 1 };
    }

    if (sql.includes('sigd_doc.movimiento_tramite') || sql.includes('FROM sigd_rut.estado_actual_expediente')) {
      return { rows: [], rowCount: 0 };
    }

    return { rows: [], rowCount: 0 };
  };

  const client = {
    query: vi.fn(queryImpl),
    release: vi.fn(),
  } as unknown as PoolClient;

  const pool = {
    query: vi.fn(queryImpl),
    connect: vi.fn(async () => client),
  } as unknown as Pool;

  return { state, client, pool };
}

describe('Fase 1 — Derivación Documental Inteligente (IESTP Suiza)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('1. Generación de Proveído de Derivación A4 con los 14 datos y sin correlativo en vista previa', async () => {
    const { pool } = buildLabMockDb();
    const actorMp: ActorRutaDoc = {
      id: USER_MP_ID,
      roles: ['MESA_PARTES'],
      unidadOrganicaId: AREA_MP_ID,
    };

    const preview = await generarVistaPreviaProveidoPdf(pool, actorMp, EXP_ID, {
      areaDestinoId: AREA_SEC_ACAD_ID,
      asunto: 'Remite EXP-2026-000040 — Certificado de Estudios Superiores (6 Semestres)',
      instruccion: 'Remítase a Secretaría Académica para verificación de actas y atención.',
    });

    expect(preview.borrador.modo).toBe('VISTA_PREVIA');
    expect(preview.borrador.numeroDocumento).toBeNull();
    expect(preview.borrador.estadoRecepcion).toBe('BORRADOR_VISTA_PREVIA');
    expect(preview.borrador.documentosVinculados).toHaveLength(2);
    expect(preview.pdfBuffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');

    const pdfLoaded = await PDFDocument.load(preview.pdfBuffer);
    expect(pdfLoaded.getTitle()).toContain('BORRADOR');

    const emitidoPdf = await renderizarProveidoDerivacionA4({
      ...preview.borrador,
      modo: 'EMITIDO',
      numeroDocumento: 'PROVEÍDO N.º 000001-2026-IESTP-SUIZA/MP',
      codigoVerificacion: 'TRZ-PROV-2026-AABBCCDD',
      fechaEmisionIso: '2026-12-03T15:00:00.000Z',
      estadoRecepcion: 'EN_TRANSITO_PENDIENTE_RECEPCION',
    });
    expect(emitidoPdf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
  });

  it('2. Autocompletado desde identidad autenticada y sugerencia SEC_ACAD para p4-fila-06', async () => {
    const { pool } = buildLabMockDb();
    const actorMp: ActorRutaDoc = {
      id: USER_MP_ID,
      roles: ['MESA_PARTES'],
      unidadOrganicaId: AREA_MP_ID,
    };

    const identidad = await resolverIdentidadInstitucionalActor(
      pool,
      USER_MP_ID,
      ['MESA_PARTES'],
      AREA_MP_ID,
    );
    expect(identidad.nombreCompleto).toBe('Operador Mesa de Partes [LABORATORIO]');
    expect(identidad.cargoNombre).toBe('[LABORATORIO] Operador de Mesa de Partes');
    expect(identidad.rolCodigo).toBe('MESA_PARTES');
    expect(identidad.areaCodigo).toBe('MP');

    const contexto = await obtenerContextoDerivacionInteligente(pool, actorMp, EXP_ID);
    expect(contexto.procedimiento_tupa.codigo).toBe('p4-fila-06');
    expect(contexto.procedimiento_tupa.unidad_responsable_codigo).toBe('SEC_ACAD');
    expect(contexto.destino_sugerido?.areaCodigo).toBe('SEC_ACAD');
    expect(contexto.destino_sugerido?.destinatarioNombre).toBe('Secretario Académico [LABORATORIO]');
    expect(contexto.borrador_proveido.numero_documento).toBeNull();
    expect(contexto.borrador_proveido.estado_correlativo).toBe('SIN_ASIGNAR_EN_BORRADOR');
  });

  it('3. Asignación de correlativo único SOLO al emitir (0 consumo en borrador/vista previa)', async () => {
    const { pool, client, state } = buildLabMockDb();
    const actorMp: ActorRutaDoc = {
      id: USER_MP_ID,
      roles: ['MESA_PARTES'],
      unidadOrganicaId: AREA_MP_ID,
    };
    const storageMock = {
      calcularSha256: () => 'c'.repeat(64),
      calcularSha256Buffer: (b: Buffer) => `${b.byteLength}`.padEnd(64, '0').slice(0, 64),
      guardarPreparadoCongelado: vi.fn(async () => ({
        sha256Pdf: 'd'.repeat(64),
        sha256Contenido: 'c'.repeat(64),
        claveS3Pdf: 'k-pdf',
        claveS3Json: 'k-json',
      })),
      eliminarPreparadoCompensatorio: vi.fn(async () => undefined),
    } as unknown as MemorandoStorageService;

    // 2 vistas previas: ZERO correlativos consumidos
    await generarVistaPreviaProveidoPdf(pool, actorMp, EXP_ID, {
      areaDestinoId: AREA_SEC_ACAD_ID,
      instruccion: 'Vista previa 1',
    });
    await generarVistaPreviaProveidoPdf(pool, actorMp, EXP_ID, {
      areaDestinoId: AREA_SEC_ACAD_ID,
      instruccion: 'Vista previa 2',
    });
    expect(state.correlativoCalls).toBe(0);

    const remitente = await resolverIdentidadInstitucionalActor(client, USER_MP_ID, ['MESA_PARTES'], AREA_MP_ID);
    const areaDestino = {
      areaId: AREA_SEC_ACAD_ID,
      areaCodigo: 'SEC_ACAD',
      areaNombre: 'Secretaría Académica',
      destinatarioNombre: 'Secretario Académico [LABORATORIO]',
      destinatarioCargo: '[LABORATORIO] Secretario Académico',
    };

    const e1 = await emitirProveidoDerivacionEnTransaccion(client, {
      expedienteId: EXP_ID,
      actorId: USER_MP_ID,
      remitente,
      areaOrigenId: AREA_MP_ID,
      areaDestino,
      instruccion: 'Emisión 1',
      correlationId: '99999999-1111-4111-8111-111111111101',
      storage: storageMock,
    });
    const e2 = await emitirProveidoDerivacionEnTransaccion(client, {
      expedienteId: EXP_ID,
      actorId: USER_MP_ID,
      remitente,
      areaOrigenId: AREA_MP_ID,
      areaDestino,
      instruccion: 'Emisión 2',
      correlationId: '99999999-1111-4111-8111-111111111102',
      storage: storageMock,
    });

    expect(state.correlativoCalls).toBe(2);
    expect(e1.proveido.numero_correlativo).toBe(1);
    expect(e2.proveido.numero_correlativo).toBe(2);
    expect(e1.proveido.numero_documento).toBe('PROVEÍDO N.º 000001-2026-IESTP-SUIZA/MP');
    expect(e2.proveido.numero_documento).toBe('PROVEÍDO N.º 000002-2026-IESTP-SUIZA/MP');
  });

  it('4. Derivación autorizada con emisión atómica, entrega interna y compensación segura si falla storage', async () => {
    const { client, state } = buildLabMockDb();
    const storageFalla = {
      calcularSha256: () => 'c'.repeat(64),
      calcularSha256Buffer: () => 'd'.repeat(64),
      guardarPreparadoCongelado: vi.fn(async () => {
        throw new Error('MINIO_STORAGE_UNAVAILABLE');
      }),
      eliminarPreparadoCompensatorio: vi.fn(async () => undefined),
    } as unknown as MemorandoStorageService;

    const remitente = await resolverIdentidadInstitucionalActor(client, USER_MP_ID, ['MESA_PARTES'], AREA_MP_ID);
    const resEmision = await emitirProveidoDerivacionEnTransaccion(client, {
      expedienteId: EXP_ID,
      actorId: USER_MP_ID,
      remitente,
      areaOrigenId: AREA_MP_ID,
      areaDestino: {
        areaId: AREA_SEC_ACAD_ID,
        areaCodigo: 'SEC_ACAD',
        areaNombre: 'Secretaría Académica',
        destinatarioNombre: 'Secretario Académico [LABORATORIO]',
        destinatarioCargo: '[LABORATORIO] Secretario Académico',
      },
      instruccion: 'Remítase a Secretaría Académica.',
      correlationId: '99999999-1111-4111-8111-111111111103',
      storage: storageFalla,
    });

    expect(state.entregas).toHaveLength(1);
    expect(state.entregas[0].estado_entrega).toBe('PUESTO_A_DISPOSICION');
    expect(state.eventosEntrega.map((e) => e.tipo_evento)).toEqual([
      'EMISION_Y_ENVIO',
      'PUESTA_A_DISPOSICION',
    ]);
    await expect(resEmision.persistirStorageSeguro()).rejects.toThrow('MINIO_STORAGE_UNAVAILABLE');
    await resEmision.compensarStorage();
  });

  it('5. Rechazo fail-closed de derivación y vista previa PDF para actores no autorizados (403)', async () => {
    const { pool, state } = buildLabMockDb();
    const rolesBloqueados: ActorRutaDoc[] = [
      { id: USER_ADMIN_TECH_ID, roles: ['ADMINISTRADOR'], esSoloTecnicoSinAccesoExpedientes: true },
      { id: USER_AUDITOR_ID, roles: ['AUDITOR_INSTITUCIONAL'] },
      { id: USER_CIUDADANO_ID, roles: ['CIUDADANO'] },
    ];

    for (const actorNoAuth of rolesBloqueados) {
      const app = express();
      app.use(express.json());
      app.use('/api/v1/expedientes', crearRouterDerivaciones(pool, { obtenerActor: () => actorNoAuth }));
      app.use(errorMiddleware);

      const resPreview = await request(app)
        .post(`/api/v1/expedientes/${EXP_ID}/derivacion-inteligente/vista-previa-pdf`)
        .send({ area_destino_id: AREA_SEC_ACAD_ID, proveido: 'Intento no autorizado' });
      expect(resPreview.status).toBe(403);

      const resDerivar = await request(app)
        .post(`/api/v1/expedientes/${EXP_ID}/derivar`)
        .send({
          destinos: [{ area_destino_id: AREA_SEC_ACAD_ID, es_copia: false }],
          proveido: 'Intento no autorizado',
          generar_proveido_automatico: true,
        });
      expect(resDerivar.status).toBe(403);
    }
    expect(state.correlativoCalls).toBe(0);
  });

  it('6 y 7. Recepción formal por SEC_ACAD registra receptor, cargo/rol, acuse electrónico y mantiene acciones separadas', async () => {
    const { client, state } = buildLabMockDb({
      estadoInicial: 'EN_CALIFICACION',
      areaActualInicial: AREA_MP_ID,
    });

    const ctxMp = crearContexto({
      usuario_id: USER_MP_ID,
      correlation_id: '99999999-1111-4111-8111-111111111104',
      ip_origen: '127.0.0.1',
      user_agent: 'vitest',
    });

    const remitenteMp = await resolverIdentidadInstitucionalActor(client, USER_MP_ID, ['MESA_PARTES'], AREA_MP_ID);

    await runWithContext(ctxMp, async () => {
      await derivarExpediente(client, EXP_ID, {
        destinos: [{ area_destino_id: AREA_SEC_ACAD_ID, es_copia: false }],
        proveido: 'Pase formal para certificado DSI.',
        generar_proveido_automatico: true,
        remitente_snapshot: remitenteMp,
        area_origen_meta: { id: AREA_MP_ID, codigo: 'MP', nombre: 'Mesa de Partes' },
        area_destino_meta: {
          id: AREA_SEC_ACAD_ID,
          codigo: 'SEC_ACAD',
          nombre: 'Secretaría Académica',
        },
        documento_sustento_meta: {
          documento_interno_id: '55555555-5555-4555-8555-555555555901',
          tipo_documental_codigo: 'PROV',
          numero_documento: 'PROVEÍDO N.º 000001-2026-IESTP-SUIZA/MP',
          sha256_documento: 'e'.repeat(64),
          version_documental: 1,
        },
      });
    });

    // Simular actualización FSM tras derivación -> DERIVADO en SEC_ACAD (SIN marcar recepcionado al derivar!)
    state.estado = 'DERIVADO';
    state.areaActualId = AREA_SEC_ACAD_ID;
    state.documentosInternos.push({
      documento_interno_id: '55555555-5555-4555-8555-555555555901',
      numero_documento: 'PROVEÍDO N.º 000001-2026-IESTP-SUIZA/MP',
      sha256_preliminar: 'e'.repeat(64),
    });
    state.entregas.push({
      entrega_id: 'ent-1',
      documento_interno_id: '55555555-5555-4555-8555-555555555901',
      estado_entrega: 'PUESTO_A_DISPOSICION',
    });

    const movDeriv = state.movimientos.find((m) => m.evento === 'DERIVACION');
    expect(movDeriv).toBeDefined();
    expect(state.movimientos.some((m) => m.evento === 'RECEPCION' && m.estado_nuevo === 'EN_REVISION')).toBe(
      false,
    );

    // Ahora recepción formal en SEC_ACAD por secretario_lab
    const receptorSec = await resolverIdentidadInstitucionalActor(
      client,
      USER_SEC_ID,
      ['SECRETARIO'],
      AREA_SEC_ACAD_ID,
    );
    const ctxSec = crearContexto({
      usuario_id: USER_SEC_ID,
      correlation_id: '99999999-1111-4111-8111-111111111105',
      ip_origen: '127.0.0.1',
      user_agent: 'vitest',
    });

    const resRec = await runWithContext(ctxSec, () =>
      recepcionarExpediente(client, EXP_ID, {
        receptorSnapshot: receptorSec,
        observacionRecepcion: 'Recibido conforme con 3 folios.',
        registrarAcuse: true,
      }),
    );

    expect(resRec.idempotente).toBe(false);
    expect(resRec.estadoAnterior).toBe('DERIVADO');
    expect(resRec.estadoNuevo).toBe('EN_REVISION');
    expect(resRec.acuseRecepcion).not.toBeNull();
    expect(resRec.acuseRecepcion?.codigo_acuse).toMatch(/^ACUSE-INT-2026-/);
    expect(resRec.acuseRecepcion?.receptor_nombre).toBe('Secretario Académico [LABORATORIO]');
    expect(resRec.acuseRecepcion?.receptor_cargo).toBe('[LABORATORIO] Secretario Académico');
    expect(resRec.acuseRecepcion?.remitente_nombre).toBe('Operador Mesa de Partes [LABORATORIO]');
    expect(resRec.acuseRecepcion?.proveido_numero).toBe('PROVEÍDO N.º 000001-2026-IESTP-SUIZA/MP');
    expect(state.entregas[0].estado_entrega).toBe('ACUSADO');
    expect(state.eventosEntrega.map((e) => e.tipo_evento)).toContain('ACUSE_RECIBO');

    const acusePdf = await renderizarAcuseRecepcionInternaA4({
      codigoAcuse: resRec.acuseRecepcion!.codigo_acuse,
      expedienteCut: 'EXP-2026-000040',
      procedimientoTupaNombre: 'Certificado de Estudios Superiores (6 Semestres)',
      movimientoRecepcionId: resRec.movimientoId!,
      movimientoDerivacionId: resRec.acuseRecepcion!.movimiento_derivacion_id,
      fechaHoraRecepcionIso: resRec.fechaHora!,
      estadoAnterior: 'DERIVADO',
      estadoNuevo: 'EN_REVISION',
      areaOrigenCodigo: 'MP',
      areaOrigenNombre: 'Mesa de Partes',
      remitenteNombre: resRec.acuseRecepcion!.remitente_nombre,
      remitenteRol: resRec.acuseRecepcion!.remitente_rol,
      remitenteCargo: resRec.acuseRecepcion!.remitente_cargo,
      fechaHoraDerivacionIso: resRec.acuseRecepcion!.fecha_hora_derivacion,
      areaReceptoraCodigo: 'SEC_ACAD',
      areaReceptoraNombre: 'Secretaría Académica',
      receptorUsuarioId: USER_SEC_ID,
      receptorNombre: resRec.acuseRecepcion!.receptor_nombre,
      receptorRol: resRec.acuseRecepcion!.receptor_rol,
      receptorCargo: resRec.acuseRecepcion!.receptor_cargo,
      proveidoNumero: resRec.acuseRecepcion!.proveido_numero,
      proveidoAsunto: 'Remite expediente p4-fila-06',
      proveidoSha256: 'e'.repeat(64),
      observacionRecepcion: 'Recibido conforme con 3 folios.',
      documentosRecibidos: [{ nombreArchivo: 'solicitud.pdf', tipoDocumental: 'Solicitud', folios: 'F. 0001 - F. 0002' }],
    });
    expect(acusePdf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
  });

  it('6b. Rechazo de recepción en área ajena, auditor y administrador técnico (403)', async () => {
    const { pool } = buildLabMockDb({
      estadoInicial: 'DERIVADO',
      areaActualInicial: AREA_SEC_ACAD_ID,
    });
    for (const actorBloqueado of [
      { id: USER_AJENO_ID, roles: ['SECRETARIO'], unidadOrganicaId: AREA_AJENA_ID } as ActorRutaDoc,
      { id: USER_AUDITOR_ID, roles: ['AUDITOR_INSTITUCIONAL'] } as ActorRutaDoc,
      { id: USER_ADMIN_TECH_ID, roles: ['ADMINISTRADOR'] } as ActorRutaDoc,
    ]) {
      const app = express();
      app.use(express.json());
      app.use('/api/v1/expedientes', crearRouterDerivaciones(pool, { obtenerActor: () => actorBloqueado }));
      app.use(errorMiddleware);
      const resRec = await request(app).post(`/api/v1/expedientes/${EXP_ID}/recepcionar`).send({});
      expect(resRec.status).toBe(403);
    }
  });

  it('8. Preservación histórica inmutable: cambios futuros de rol/cargo/área no alteran historial registrado', async () => {
    const mockPool = {
      query: vi.fn(async () => ({
        rows: [
          {
            movimiento_id: '77777777-7777-4777-8777-777777777001',
            codigo_expediente: 'EXP-2026-000040',
            secuencia: '2',
            fecha_hora: new Date('2026-12-03T15:00:00Z'),
            estado_anterior: 'EN_CALIFICACION',
            evento: 'DERIVACION',
            estado_nuevo: 'DERIVADO',
            usuario_operador_id: '10',
            // Valores actuales modificados posteriormente en BD viva:
            usuario_responsable_nombre: 'Usuario Reasignado a Dirección [ACTUAL]',
            area_anterior_id: AREA_MP_ID,
            area_anterior_nombre: 'Área Renombrada Actual',
            area_anterior_codigo: 'OLD_MP',
            area_destino_id: AREA_SEC_ACAD_ID,
            area_destino_nombre: 'Área Destino Actual',
            area_destino_codigo: 'SEC_NEW',
            remitente: null,
            destinatario: null,
            proveido: 'Pase histórico',
            // Snapshot histórico inmutable capturado en movimiento_tramite.datos:
            datos_asociados: {
              remitente_nombre: 'Operador Mesa de Partes [LABORATORIO]',
              remitente_rol: 'MESA_PARTES',
              remitente_cargo: '[LABORATORIO] Operador de Mesa de Partes',
              area_origen_nombre: 'Mesa de Partes',
              area_origen_codigo: 'MP',
              area_destino_nombre: 'Secretaría Académica',
              area_destino_codigo: 'SEC_ACAD',
              codigo_verificacion_proveido: 'TRZ-PROV-2026-12345678',
              proveido: 'Pase histórico',
            },
            tipo_actuacion: 'NORMAL' as const,
            documento_relacionado: '[PROV] PROVEÍDO N.º 000001-2026-IESTP-SUIZA/MP',
            documento_interno_id: '55555555-5555-4555-8555-555555555901',
            documento_interno_tipo: 'PROV',
            documento_interno_numero: 'PROVEÍDO N.º 000001-2026-IESTP-SUIZA/MP',
            documento_interno_asunto: 'Remite EXP-2026-000040',
            documento_interno_estado: 'EMITIDO',
            documento_interno_estado_historico: 'EMITIDO',
            documento_interno_estado_actual: 'EMITIDO',
            documento_interno_version: 1,
            documento_interno_version_actual: 1,
            documento_interno_sha256: 'e'.repeat(64),
            documento_interno_area_codigo: 'MP',
            documento_interno_estado_revision_historico: null,
            documento_interno_estado_revision_actual: null,
            siguiente_evento: null,
          },
        ],
        rowCount: 1,
      })),
    } as unknown as Pool;

    const repo = new RepositorioPostgresTrazabilidadRutaDoc(mockPool);
    const actuaciones = await repo.listar(EXP_ID);

    expect(actuaciones).toHaveLength(1);
    expect(actuaciones[0].usuarioResponsableNombre).toBe('Operador Mesa de Partes [LABORATORIO]');
    expect(actuaciones[0].actorRol).toBe('MESA_PARTES');
    expect(actuaciones[0].actorCargo).toBe('[LABORATORIO] Operador de Mesa de Partes');
    expect(actuaciones[0].areaAnteriorNombre).toBe('Mesa de Partes');
    expect(actuaciones[0].areaDestinoNombre).toBe('Secretaría Académica');
  });

  it('9. Prevención de duplicados por doble clic / reintento idempotente en derivación y recepción', async () => {
    const { client, state } = buildLabMockDb({ estadoInicial: 'EN_REVISION', areaActualInicial: AREA_SEC_ACAD_ID });
    const ctxSec = crearContexto({
      usuario_id: USER_SEC_ID,
      correlation_id: '99999999-1111-4111-8111-111111111106',
      ip_origen: '127.0.0.1',
      user_agent: 'vitest',
    });
    const secSnapshot = await resolverIdentidadInstitucionalActor(
      client,
      USER_SEC_ID,
      ['SECRETARIO'],
      AREA_SEC_ACAD_ID,
    );

    // Simular recepción previa existente cuando ya está en EN_REVISION
    state.movimientos.push({
      id_movimiento: '88888888-8888-4888-8888-888888888001',
      expediente_id: EXP_ID,
      evento: 'RECEPCION',
      estado_anterior: 'DERIVADO',
      estado_nuevo: 'EN_REVISION',
      fecha_hora: '2026-12-03T15:10:00Z',
      datos: {
        acuse_codigo: 'ACUSE-INT-2026-88888888',
        receptor_nombre: 'Secretario Académico [LABORATORIO]',
        receptor_cargo: '[LABORATORIO] Secretario Académico',
      },
    });

    const recRetry = await runWithContext(ctxSec, () =>
      recepcionarExpediente(client, EXP_ID, {
        receptorSnapshot: secSnapshot,
        registrarAcuse: true,
      }),
    );
    expect(recRetry.idempotente).toBe(true);
    expect(recRetry.acuseRecepcion?.codigo_acuse).toBe('ACUSE-INT-2026-88888888');
    expect(state.movimientos).toHaveLength(1);

    // Idempotencia en derivación: simular movimiento DERIVACION ya existente con la misma clave
    state.movimientos.push({
      id_movimiento: '88888888-8888-4888-8888-888888888002',
      expediente_id: EXP_ID,
      evento: 'DERIVACION',
      estado_anterior: 'EN_CALIFICACION',
      estado_nuevo: 'DERIVADO',
      usuario_operador_id: '1',
      clave_idempotencia: 'clave-unica-doble-clic-001',
      fecha_hora: '2026-12-03T15:00:00Z',
      datos: {
        areaId: AREA_SEC_ACAD_ID,
        es_copia: false,
        proveido: 'Pase p4-fila-06',
        generado_proveido_automatico: true,
        documento_interno_id: '55555555-5555-4555-8555-555555555999',
      },
    });
    const ctxMp = crearContexto({
      usuario_id: '1',
      correlation_id: '99999999-1111-4111-8111-111111111107',
      ip_origen: '127.0.0.1',
      user_agent: 'vitest',
    });
    const derivRetry = await runWithContext(ctxMp, () =>
      derivarExpediente(client, EXP_ID, {
        destinos: [{ area_destino_id: AREA_SEC_ACAD_ID, es_copia: false }],
        proveido: 'Pase p4-fila-06',
        generar_proveido_automatico: true,
        clave_idempotencia: 'clave-unica-doble-clic-001',
      }),
    );
    expect(derivRetry.idempotente).toBe(true);
    expect(derivRetry.movimientos).toHaveLength(0);
    expect(derivRetry.movimientoIdExistente).toBe('88888888-8888-4888-8888-888888888002');
  });

  it('10. Protección de datos públicos para ciudadano/estudiante y auditoría obligatoria para AUDITOR_INSTITUCIONAL', async () => {
    const repoTrazabilidadMock = {
      existeExpediente: vi.fn(async () => true),
      listarEventosOrigen: vi.fn(async () => []),
      listar: vi.fn(async () => [
        {
          movimientoId: 'mov-1',
          codigoExpediente: 'EXP-2026-000040',
          secuencia: '1',
          fechaHora: '2026-12-03T15:00:00Z',
          estadoAnterior: 'EN_CALIFICACION' as const,
          evento: 'DERIVACION',
          estadoNuevo: 'DERIVADO' as const,
          usuarioOperadorId: '10',
          usuarioResponsableNombre: 'Nombre Interno Confidencial',
          actorCargo: 'Cargo Interno',
          areaAnteriorId: AREA_MP_ID,
          areaAnteriorNombre: 'Mesa de Partes',
          areaDestinoId: AREA_SEC_ACAD_ID,
          areaDestinoNombre: 'Secretaría Académica',
          motivo: 'TEXTO_PRIVADO_PROVEIDO_SOLO_INTERNO',
          documentoRelacionado: '[PROV] PROVEÍDO N.º 000001-2026-IESTP-SUIZA/MP',
          acuseRecepcionCodigo: 'ACUSE-INT-2026-11223344',
          remitente: 'Nombre Interno Confidencial',
          destinatario: 'Secretaría Académica',
          proveido: 'TEXTO_PRIVADO_PROVEIDO_SOLO_INTERNO',
          datosAsociados: {},
          tipoActuacion: 'NORMAL' as const,
        },
      ]),
    };

    const svcTrazabilidad = new ServicioTrazabilidadRutaDoc(repoTrazabilidadMock);
    const resCiudadano = await svcTrazabilidad.obtener(EXP_ID, {
      id: USER_CIUDADANO_ID,
      roles: ['CIUDADANO'],
      puedeVerExpediente: async () => true,
    });

    expect(resCiudadano.actuaciones).toEqual([]);
    const serialized = JSON.stringify(resCiudadano.eventos ?? []);
    expect(serialized).not.toContain('TEXTO_PRIVADO_PROVEIDO_SOLO_INTERNO');
    expect(serialized).not.toContain('PROVEÍDO N.º 000001');
    expect(serialized).not.toContain('ACUSE-INT-2026-11223344');
    expect(serialized).not.toContain('Nombre Interno Confidencial');
    expect(serialized).toContain('Secretaría Académica');

    // Verificar consulta pública de TramiCore no expone proveídos internos
    const publicPool = {
      connect: vi.fn(async () => ({
        query: vi.fn(async (sql: string) => {
          if (sql.includes('FROM sigd_tra.expediente e')) {
            return {
              rows: [
                {
                  expediente_id: EXP_ID,
                  cut: 'EXP-2026-000040',
                  anio_fiscal: 2026,
                  estado_tramite: 'DERIVADO',
                  tipo_tramite: 'Certificado de Estudios',
                  asunto: 'Certificado DSI',
                  fecha_envio_real: new Date('2026-12-03T14:00:00Z'),
                  fecha_radicacion_legal: new Date('2026-12-03T14:00:00Z'),
                  fuera_de_horario: false,
                  canal_recepcion: 'PORTAL_WEB',
                  total_folios: 3,
                  numero_documento: '44556677',
                  nombres: 'Juan',
                  apellido_paterno: 'Perez',
                  apellido_materno: 'Lopez',
                  area_actual: 'Secretaría Académica',
                  estado_pago: 'PAGADO',
                },
              ],
              rowCount: 1,
            };
          }
          return { rows: [], rowCount: 0 };
        }),
        release: vi.fn(),
      })),
      query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
    } as unknown as Pool;
    const consultaPub = await new ConsultaPublicaService(publicPool).consultarPorCut({
      cut: 'EXP-2026-000040',
    });
    expect(consultaPub.proveidos).toEqual([]);
    expect(consultaPub.documentos).toEqual([]);

    // Verificar registro obligatorio de auditoría cuando AUDITOR_INSTITUCIONAL consulta
    const { pool, state } = buildLabMockDb();
    await registrarAuditoriaLecturaSiAuditor(
      pool,
      { id: USER_AUDITOR_ID, roles: ['AUDITOR_INSTITUCIONAL'] },
      EXP_ID,
      'proveido_derivacion_pdf',
      { numero_documento: 'PROVEÍDO N.º 000001-2026-IESTP-SUIZA/MP' },
    );
    expect(state.auditorias).toHaveLength(1);
    expect(String(state.auditorias[0].datos_despues)).toContain('CONSULTA_AUDITORIA_DERIVACION');
  });
});
