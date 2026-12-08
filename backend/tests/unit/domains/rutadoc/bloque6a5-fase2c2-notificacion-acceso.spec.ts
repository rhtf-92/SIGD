import { describe, expect, it, vi } from 'vitest';
import type { Pool, PoolClient } from 'pg';
import express from 'express';
import request from 'supertest';
import { prevalidacionArchivo } from '../../../../src/domains/rutadoc/prevalidacionArchivo.service.js';
import { evaluarCapacidadesExpediente } from '../../../../src/domains/rutadoc/derivaciones.service.js';
import { crearRouterDerivaciones } from '../../../../src/domains/rutadoc/derivaciones.controller.js';
import { errorMiddleware } from '../../../../src/middleware/error-middleware.js';
import type { ActorRutaDoc } from '../../../../src/domains/rutadoc/rutadoc.types.js';

const EXP_ID = '22222222-2222-4222-8222-222222222018';
const OTRO_EXP_ID = '22222222-2222-4222-8222-222222222099';
const AREA_DIR = 'a0000000-0000-0000-0000-000000000002';
const USER_DIR = '11111111-1111-4111-8111-111111111002';
const PERS_DIR = '20000000-0000-4000-8000-000000000002';
const SOL_ID = '2364f868-f17a-4099-9626-4ca730476259';
const OTRA_PERSONA_ID = '99999999-9999-4999-8999-999999999001';
const USER_CIUD = '11111111-1111-4111-8111-111111111077';
const USER_OTRO = '11111111-1111-4111-8111-111111111088';
const NOTIF_ID = '8b4908a5-8f4a-4d90-9054-0c80c6c130f0';
const SHA_OK = 'e'.repeat(64);

const actorDir: ActorRutaDoc = {
  id: USER_DIR,
  idPersona: PERS_DIR,
  roles: ['DIRECTOR'],
  unidadOrganicaId: AREA_DIR,
  contextoOperacion: 'INSTITUCIONAL',
  puedeVerExpediente: vi.fn().mockResolvedValue(true),
};

interface ConfigNotifEscenario {
  cut?: string;
  idUsuarioCreador?: string | null;
  modalidad?: string | null;
  outboxEstados?: Array<{ estado: string; total: string }>;
  notifsCasilla?: Array<{
    id: string;
    usuario_id: string | null;
    persona_id: string | null;
    cut: string | null;
    tipo_acto: string;
    estado: string;
    fecha_deposito: string | null;
    fecha_lectura: string | null;
    fecha_descarga: string | null;
    id_acuse: string | null;
  }>;
  trazas?: Array<{ notificacion_id: string; tipo_evento: string; canal?: string; estado: string }>;
  vinculos?: Array<{ id_usuario: string; persona_id: string | null; expediente_id: string; estado: string }>;
  cuentas?: Array<{
    id_usuario: string;
    id_persona: string | null;
    activo: boolean;
    estado_cuenta: string;
    condicion_actor: string;
  }>;
  smtpAceptado?: boolean;
  presencialEntregado?: boolean;
  fallarEnSql?: string;
}

function construirDb(cfg: ConfigNotifEscenario = {}) {
  const escrituras: string[] = [];
  const cut = cfg.cut ?? 'EXP-2026-000018';
  const base = {
    cut,
    idUsuarioCreador: cfg.idUsuarioCreador === undefined ? null : cfg.idUsuarioCreador,
    modalidad: cfg.modalidad === undefined ? null : cfg.modalidad,
    outboxEstados: cfg.outboxEstados ?? [{ estado: 'PROCESADO', total: '1' }],
    notifsCasilla: cfg.notifsCasilla ?? [],
    trazas: cfg.trazas ?? [],
    vinculos: cfg.vinculos ?? [],
    cuentas: cfg.cuentas ?? [],
    smtpAceptado: cfg.smtpAceptado ?? false,
    presencialEntregado: cfg.presencialEntregado ?? false,
  };

  const queryFn = vi.fn(async (sql: string) => {
    const s = String(sql);
    if (cfg.fallarEnSql && s.includes(cfg.fallarEnSql)) {
      throw Object.assign(new Error(`Fallo simulado PG en ${cfg.fallarEnSql}`), { code: '57014' });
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
            codigo_expediente: base.cut,
            estado_tabla: 'RESUELTO',
            estado_proyeccion: 'RESUELTO',
            estado_actual: 'RESUELTO',
            estado_actual_id: 'RESUELTO',
            area_actual_id: AREA_DIR,
            area_contexto_id: AREA_DIR,
            solicitante_id: SOL_ID,
            id_usuario_creador: base.idUsuarioCreador,
          },
        ],
      };
    }
    if (s.includes('FROM sigd_doc.expediente_tupa_vinculo')) return { rowCount: 0, rows: [] };
    if (s.includes('FROM sigd_rut.workflow_instancia')) return { rowCount: 0, rows: [] };
    if (s.includes('FROM sigd_rut.observacion_interna_expediente')) return { rowCount: 1, rows: [{ pendientes: '0' }] };
    if (s.includes('FROM sigd_rut.expediente_observacion')) return { rowCount: 1, rows: [{ pendientes: '0' }] };
    if (s.includes('FROM sigd_doc.requerimiento_interno ri')) return { rowCount: 1, rows: [{ abiertos: '0' }] };
    if (s.includes('FROM sigd_doc.resolucion')) {
      return {
        rowCount: 1,
        rows: [{ resolucion_id: 'res-18', numero_resolucion: 'RD-2026-000002', estado: 'NOTIFICADA', firmado_en: '2026-11-28T05:26:28Z' }],
      };
    }
    if (s.includes('FROM sigd_doc.firma_digital_documento f')) {
      return {
        rowCount: 1,
        rows: [{ documento_id: 'res-18', cvd: 'CVD-2026-002', sha256_firmado: SHA_OK, s3_key: 'resoluciones/rd-002.pdf', fecha_sello_tsa: '2026-11-28T05:26:28Z' }],
      };
    }
    if (s.includes('FROM sigd_doc.documento_interno di')) return { rowCount: 0, rows: [] };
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
      const trazasValidas = base.trazas.filter((t) => {
        if (t.tipo_evento === 'PUESTA_A_DISPOSICION') {
          return (t.canal ?? 'CASILLA') === 'CASILLA' && (t.estado === 'REGISTRADO' || t.estado === 'EXITOSO');
        }
        return ['VISUALIZADA', 'ACUSE_GENERADO', 'ENLACE_DE_DESCARGA_GENERADO'].includes(t.tipo_evento) && t.estado === 'EXITOSO';
      });
      return { rowCount: trazasValidas.length, rows: trazasValidas };
    }
    if (s.includes('FROM sigd_tra.solicitud_vinculacion_expediente')) {
      return { rowCount: base.vinculos.length, rows: base.vinculos };
    }
    if (s.includes('FROM sigd_auth.cuenta_usuario')) {
      return { rowCount: base.cuentas.length, rows: base.cuentas };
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
  return { pool, escrituras };
}

describe('Bloque 6A-5 Fase 2C-2 — Contrato de Notificación y Accesibilidad al Destinatario', () => {
  it('1..5: reconoce PUESTA_A_DISPOSICION/REGISTRADO cuando hay cuenta ciudadana vinculada; bloquea NULL, otra persona, otro expediente y vinculación pendiente/rechazada', async () => {
    // 1. PUESTA_A_DISPOSICION / REGISTRADO con cuenta ciudadana EXTERNO activa y vinculada por creador
    const rOkCreador = await prevalidacionArchivo(
      construirDb({
        idUsuarioCreador: USER_CIUD,
        notifsCasilla: [
          {
            id: NOTIF_ID,
            usuario_id: USER_CIUD,
            persona_id: SOL_ID,
            cut: 'EXP-2026-000018',
            tipo_acto: 'RESOLUCION',
            estado: 'PUESTA_A_DISPOSICION',
            fecha_deposito: '2026-11-28T05:26:44Z',
            fecha_lectura: null,
            fecha_descarga: null,
            id_acuse: null,
          },
        ],
        trazas: [{ notificacion_id: NOTIF_ID, tipo_evento: 'PUESTA_A_DISPOSICION', canal: 'CASILLA', estado: 'REGISTRADO' }],
        cuentas: [{ id_usuario: USER_CIUD, id_persona: SOL_ID, activo: true, estado_cuenta: 'ACTIVA', condicion_actor: 'EXTERNO' }],
      }).pool,
      { expedienteId: EXP_ID, actor: actorDir, contextoOperacion: 'INSTITUCIONAL' },
    );
    expect(rOkCreador.condiciones).toHaveLength(13);
    expect(rOkCreador.elegible).toBe(true);

    // 1b. PUESTA_A_DISPOSICION / REGISTRADO con usuario_id = NULL pero vinculación APROBADA accesible por Casilla
    const rOkVinculada = await prevalidacionArchivo(
      construirDb({
        notifsCasilla: [
          {
            id: NOTIF_ID,
            usuario_id: null,
            persona_id: SOL_ID,
            cut: 'EXP-2026-000018',
            tipo_acto: 'RESOLUCION',
            estado: 'PUESTA_A_DISPOSICION',
            fecha_deposito: '2026-11-28T05:26:44Z',
            fecha_lectura: null,
            fecha_descarga: null,
            id_acuse: null,
          },
        ],
        trazas: [{ notificacion_id: NOTIF_ID, tipo_evento: 'PUESTA_A_DISPOSICION', canal: 'CASILLA', estado: 'REGISTRADO' }],
        vinculos: [{ id_usuario: USER_CIUD, persona_id: SOL_ID, expediente_id: EXP_ID, estado: 'APROBADA' }],
        cuentas: [{ id_usuario: USER_CIUD, id_persona: SOL_ID, activo: true, estado_cuenta: 'ACTIVA', condicion_actor: 'EXTERNO' }],
      }).pool,
      { expedienteId: EXP_ID, actor: actorDir, contextoOperacion: 'INSTITUCIONAL' },
    );
    expect(rOkVinculada.elegible).toBe(true);

    // 2. REGISTRADO con usuario_id = NULL y sin vinculación (escenario exacto EXP-2026-000018) -> BLOQUEADO
    const rPiloto = await prevalidacionArchivo(
      construirDb({
        notifsCasilla: [
          {
            id: NOTIF_ID,
            usuario_id: null,
            persona_id: SOL_ID,
            cut: 'EXP-2026-000018',
            tipo_acto: 'RESOLUCION',
            estado: 'PUESTA_A_DISPOSICION',
            fecha_deposito: '2026-11-28T05:26:44Z',
            fecha_lectura: null,
            fecha_descarga: null,
            id_acuse: null,
          },
        ],
        trazas: [{ notificacion_id: NOTIF_ID, tipo_evento: 'PUESTA_A_DISPOSICION', canal: 'CASILLA', estado: 'REGISTRADO' }],
      }).pool,
      { expedienteId: EXP_ID, actor: actorDir, contextoOperacion: 'INSTITUCIONAL' },
    );
    expect(rPiloto.elegible).toBe(false);
    expect(rPiloto.codigoBloqueoPrincipal).toBe('NOTIFICACION_NO_VERIFICABLE');
    expect(rPiloto.condiciones).toHaveLength(13);

    // 3. Cuenta vinculada a persona diferente -> BLOQUEADO
    const rOtraPersona = await prevalidacionArchivo(
      construirDb({
        idUsuarioCreador: USER_OTRO,
        notifsCasilla: [
          {
            id: NOTIF_ID,
            usuario_id: USER_OTRO,
            persona_id: SOL_ID,
            cut: 'EXP-2026-000018',
            tipo_acto: 'RESOLUCION',
            estado: 'PUESTA_A_DISPOSICION',
            fecha_deposito: '2026-11-28T05:26:44Z',
            fecha_lectura: null,
            fecha_descarga: null,
            id_acuse: null,
          },
        ],
        trazas: [{ notificacion_id: NOTIF_ID, tipo_evento: 'PUESTA_A_DISPOSICION', canal: 'CASILLA', estado: 'REGISTRADO' }],
        cuentas: [{ id_usuario: USER_OTRO, id_persona: OTRA_PERSONA_ID, activo: true, estado_cuenta: 'ACTIVA', condicion_actor: 'EXTERNO' }],
      }).pool,
      { expedienteId: EXP_ID, actor: actorDir, contextoOperacion: 'INSTITUCIONAL' },
    );
    expect(rOtraPersona.elegible).toBe(false);
    expect(rOtraPersona.codigoBloqueoPrincipal).toBe('NOTIFICACION_NO_VERIFICABLE');

    // 4. Vinculación aprobada de OTRO expediente -> BLOQUEADO
    const rOtroExpVinc = await prevalidacionArchivo(
      construirDb({
        notifsCasilla: [
          {
            id: NOTIF_ID,
            usuario_id: null,
            persona_id: SOL_ID,
            cut: 'EXP-2026-000018',
            tipo_acto: 'RESOLUCION',
            estado: 'PUESTA_A_DISPOSICION',
            fecha_deposito: '2026-11-28T05:26:44Z',
            fecha_lectura: null,
            fecha_descarga: null,
            id_acuse: null,
          },
        ],
        trazas: [{ notificacion_id: NOTIF_ID, tipo_evento: 'PUESTA_A_DISPOSICION', canal: 'CASILLA', estado: 'REGISTRADO' }],
        vinculos: [{ id_usuario: USER_CIUD, persona_id: SOL_ID, expediente_id: OTRO_EXP_ID, estado: 'APROBADA' }],
        cuentas: [{ id_usuario: USER_CIUD, id_persona: SOL_ID, activo: true, estado_cuenta: 'ACTIVA', condicion_actor: 'EXTERNO' }],
      }).pool,
      { expedienteId: EXP_ID, actor: actorDir, contextoOperacion: 'INSTITUCIONAL' },
    );
    expect(rOtroExpVinc.elegible).toBe(false);

    // 5. Vinculación PENDIENTE o RECHAZADA -> BLOQUEADO
    for (const est of ['PENDIENTE', 'RECHAZADA']) {
      const rPend = await prevalidacionArchivo(
        construirDb({
          notifsCasilla: [
            {
              id: NOTIF_ID,
              usuario_id: null,
              persona_id: SOL_ID,
              cut: 'EXP-2026-000018',
              tipo_acto: 'RESOLUCION',
              estado: 'PUESTA_A_DISPOSICION',
              fecha_deposito: '2026-11-28T05:26:44Z',
              fecha_lectura: null,
              fecha_descarga: null,
              id_acuse: null,
            },
          ],
          trazas: [{ notificacion_id: NOTIF_ID, tipo_evento: 'PUESTA_A_DISPOSICION', canal: 'CASILLA', estado: 'REGISTRADO' }],
          vinculos: [{ id_usuario: USER_CIUD, persona_id: SOL_ID, expediente_id: EXP_ID, estado: est }],
          cuentas: [{ id_usuario: USER_CIUD, id_persona: SOL_ID, activo: true, estado_cuenta: 'ACTIVA', condicion_actor: 'EXTERNO' }],
        }).pool,
        { expedienteId: EXP_ID, actor: actorDir, contextoOperacion: 'INSTITUCIONAL' },
      );
      expect(rPend.elegible).toBe(false);
      expect(rPend.motivoBloqueoPrincipal).toContain(est);
    }
  });

  it('6..10: bloquea notificación de otro expediente, interna, cuenta institucional, evento sin estado válido y error PG fail-closed', async () => {
    // 6. Notificación con CUT de otro expediente -> BLOQUEADO
    const rOtroExpNotif = await prevalidacionArchivo(
      construirDb({
        idUsuarioCreador: USER_CIUD,
        notifsCasilla: [
          {
            id: NOTIF_ID,
            usuario_id: USER_CIUD,
            persona_id: SOL_ID,
            cut: 'EXP-2026-999999',
            tipo_acto: 'RESOLUCION',
            estado: 'PUESTA_A_DISPOSICION',
            fecha_deposito: '2026-11-28T05:26:44Z',
            fecha_lectura: null,
            fecha_descarga: null,
            id_acuse: null,
          },
        ],
        trazas: [{ notificacion_id: NOTIF_ID, tipo_evento: 'PUESTA_A_DISPOSICION', canal: 'CASILLA', estado: 'REGISTRADO' }],
        cuentas: [{ id_usuario: USER_CIUD, id_persona: SOL_ID, activo: true, estado_cuenta: 'ACTIVA', condicion_actor: 'EXTERNO' }],
      }).pool,
      { expedienteId: EXP_ID, actor: actorDir, contextoOperacion: 'INSTITUCIONAL' },
    );
    expect(rOtroExpNotif.elegible).toBe(false);

    // 7. Notificación interna (OBSERVACION_INTERNA_EXPEDIENTE) jamás acredita notificación ciudadana
    const rInterna = await prevalidacionArchivo(
      construirDb({
        idUsuarioCreador: USER_CIUD,
        notifsCasilla: [
          {
            id: NOTIF_ID,
            usuario_id: USER_CIUD,
            persona_id: SOL_ID,
            cut: 'EXP-2026-000018',
            tipo_acto: 'OBSERVACION_INTERNA_EXPEDIENTE',
            estado: 'LEIDO',
            fecha_deposito: '2026-11-28T05:26:44Z',
            fecha_lectura: '2026-11-28T05:27:00Z',
            fecha_descarga: null,
            id_acuse: null,
          },
        ],
        cuentas: [{ id_usuario: USER_CIUD, id_persona: SOL_ID, activo: true, estado_cuenta: 'ACTIVA', condicion_actor: 'EXTERNO' }],
      }).pool,
      { expedienteId: EXP_ID, actor: actorDir, contextoOperacion: 'INSTITUCIONAL' },
    );
    expect(rInterna.elegible).toBe(false);

    // 7b. Cuenta institucional (condicion_actor = 'INTERNO') no sustituye cuenta ciudadana habilitada
    const rCuentaInterna = await prevalidacionArchivo(
      construirDb({
        idUsuarioCreador: USER_CIUD,
        notifsCasilla: [
          {
            id: NOTIF_ID,
            usuario_id: USER_CIUD,
            persona_id: SOL_ID,
            cut: 'EXP-2026-000018',
            tipo_acto: 'RESOLUCION',
            estado: 'PUESTA_A_DISPOSICION',
            fecha_deposito: '2026-11-28T05:26:44Z',
            fecha_lectura: null,
            fecha_descarga: null,
            id_acuse: null,
          },
        ],
        trazas: [{ notificacion_id: NOTIF_ID, tipo_evento: 'PUESTA_A_DISPOSICION', canal: 'CASILLA', estado: 'REGISTRADO' }],
        cuentas: [{ id_usuario: USER_CIUD, id_persona: SOL_ID, activo: true, estado_cuenta: 'ACTIVA', condicion_actor: 'INTERNO' }],
      }).pool,
      { expedienteId: EXP_ID, actor: actorDir, contextoOperacion: 'INSTITUCIONAL' },
    );
    expect(rCuentaInterna.elegible).toBe(false);
    expect(rCuentaInterna.motivoBloqueoPrincipal).toContain('cuenta institucional');

    // 8. VISUALIZADA con estado != EXITOSO (sin confirmación) + evento inexistente -> BLOQUEADO
    const rVisualizadaNoExito = await prevalidacionArchivo(
      construirDb({
        idUsuarioCreador: USER_CIUD,
        notifsCasilla: [
          {
            id: NOTIF_ID,
            usuario_id: USER_CIUD,
            persona_id: SOL_ID,
            cut: 'EXP-2026-000018',
            tipo_acto: 'RESOLUCION',
            estado: 'PUESTA_A_DISPOSICION',
            fecha_deposito: '2026-11-28T05:26:44Z',
            fecha_lectura: null,
            fecha_descarga: null,
            id_acuse: null,
          },
        ],
        trazas: [{ notificacion_id: NOTIF_ID, tipo_evento: 'VISUALIZADA', canal: 'CASILLA', estado: 'REGISTRADO' }],
        cuentas: [{ id_usuario: USER_CIUD, id_persona: SOL_ID, activo: true, estado_cuenta: 'ACTIVA', condicion_actor: 'EXTERNO' }],
      }).pool,
      { expedienteId: EXP_ID, actor: actorDir, contextoOperacion: 'INSTITUCIONAL' },
    );
    expect(rVisualizadaNoExito.elegible).toBe(false);

    // 9. Error PostgreSQL en cuenta_usuario / notificacion_trazabilidad_evento falla cerrado
    const rErrPg = await prevalidacionArchivo(
      construirDb({
        notifsCasilla: [
          {
            id: NOTIF_ID,
            usuario_id: USER_CIUD,
            persona_id: SOL_ID,
            cut: 'EXP-2026-000018',
            tipo_acto: 'RESOLUCION',
            estado: 'PUESTA_A_DISPOSICION',
            fecha_deposito: '2026-11-28T05:26:44Z',
            fecha_lectura: null,
            fecha_descarga: null,
            id_acuse: null,
          },
        ],
        fallarEnSql: 'FROM sigd_auth.cuenta_usuario',
      }).pool,
      { expedienteId: EXP_ID, actor: actorDir, contextoOperacion: 'INSTITUCIONAL' },
    );
    expect(rErrPg.elegible).toBe(false);
    expect(rErrPg.codigoBloqueoPrincipal).toBe('NOTIFICACION_NO_VERIFICABLE');

    // 10. Outbox procesado sin canal accesible -> BLOQUEADO
    const rOutboxSinCanal = await prevalidacionArchivo(
      construirDb({ outboxEstados: [{ estado: 'PROCESADO', total: '1' }] }).pool,
      { expedienteId: EXP_ID, actor: actorDir, contextoOperacion: 'INSTITUCIONAL' },
    );
    expect(rOutboxSinCanal.elegible).toBe(false);
    expect(rOutboxSinCanal.codigoBloqueoPrincipal).toBe('NOTIFICACION_NO_VERIFICABLE');
  });

  it('11..20: reconoce DIGITAL_EMAIL ACEPTADO_SMTP y RECOJO_PRESENCIAL ENTREGADO sin cuenta ciudadana; bloquea sin canal y mantiene coherencia en /archivar con cero escrituras', async () => {
    // 11 & 13. Solicitud sin cuenta pero con DIGITAL_EMAIL ACEPTADO_SMTP -> CUMPLIDA
    const rSmtp = await prevalidacionArchivo(
      construirDb({
        idUsuarioCreador: null,
        modalidad: 'DIGITAL_EMAIL',
        smtpAceptado: true,
      }).pool,
      { expedienteId: EXP_ID, actor: actorDir, contextoOperacion: 'INSTITUCIONAL' },
    );
    expect(rSmtp.elegible).toBe(true);
    expect(rSmtp.condiciones.find((c) => c.codigo === 'EVIDENCIA_NOTIFICACION_CANAL')?.evidencia).toContain('ACEPTADO_SMTP');

    // 12 & 13. Solicitud sin cuenta pero con RECOJO_PRESENCIAL ENTREGADO -> CUMPLIDA
    const rPres = await prevalidacionArchivo(
      construirDb({
        idUsuarioCreador: null,
        modalidad: 'RECOJO_PRESENCIAL',
        presencialEntregado: true,
      }).pool,
      { expedienteId: EXP_ID, actor: actorDir, contextoOperacion: 'INSTITUCIONAL' },
    );
    expect(rPres.elegible).toBe(true);
    expect(rPres.condiciones.find((c) => c.codigo === 'EVIDENCIA_NOTIFICACION_CANAL')?.evidencia).toContain('Entrega presencial');

    // 14..20. Sin canal acreditado -> backend capacidades, prevalidacion y POST /archivar coinciden bloqueando con 0 escrituras
    const dbBloqueado = construirDb({
      notifsCasilla: [
        {
          id: NOTIF_ID,
          usuario_id: null,
          persona_id: SOL_ID,
          cut: 'EXP-2026-000018',
          tipo_acto: 'RESOLUCION',
          estado: 'PUESTA_A_DISPOSICION',
          fecha_deposito: '2026-11-28T05:26:44Z',
          fecha_lectura: null,
          fecha_descarga: null,
          id_acuse: null,
        },
      ],
      trazas: [{ notificacion_id: NOTIF_ID, tipo_evento: 'PUESTA_A_DISPOSICION', canal: 'CASILLA', estado: 'REGISTRADO' }],
    });

    const caps = await evaluarCapacidadesExpediente(dbBloqueado.pool, EXP_ID, actorDir, 'INSTITUCIONAL', {
      estadoActual: 'RESUELTO',
      areaActualId: AREA_DIR,
      solicitanteId: SOL_ID,
    });
    expect(caps.archivar.habilitado).toBe(false);
    expect(caps.archivar.codigo).toBe('NOTIFICACION_NO_VERIFICABLE');
    expect(caps.archivar.prevalidacion?.condiciones).toHaveLength(13);

    const app = express();
    app.use(express.json());
    app.use('/api/v1/expedientes', crearRouterDerivaciones(dbBloqueado.pool, { obtenerActor: vi.fn().mockResolvedValue(actorDir) } as any));
    app.use(errorMiddleware);

    const resPost = await request(app)
      .post(`/api/v1/expedientes/${EXP_ID}/archivar`)
      .send({ estante: 'EST-1', balda: 'B-1', caja: 'C-1' });
    expect(resPost.status).toBe(409);
    expect(resPost.body.code).toBe('NOTIFICACION_NO_VERIFICABLE');
    expect(dbBloqueado.escrituras).toHaveLength(0);
  });
});
