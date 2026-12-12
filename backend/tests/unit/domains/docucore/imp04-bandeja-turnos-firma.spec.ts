import { describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import {
  consultarBandejaDocumental,
  esPendienteDeFirmaDelActor,
  reconstruirPlanFirmasDesdeEventos,
  type ActorFlujoDocumental,
  type FirmantePlanDTO,
} from '../../../../src/domains/docucore/flujoDocumental.service.js';

const DOC_CERT = '11111111-1111-4111-8111-111111111111';
const DOC_MEMO_MFOR = '22222222-2222-4222-8222-222222222222';
const USER_COORD_DSI = '00000000-0000-0000-0000-000000000101';
const USER_COORD_DSI_ACT = '00000000-0000-0000-0000-000000000102';
const USER_DG = '00000000-0000-0000-0000-000000000201';
const USER_DG_ACT = '00000000-0000-0000-0000-000000000202';
const USER_SEC = '00000000-0000-0000-0000-000000000301';
const USER_COORD_MFOR = '00000000-0000-0000-0000-000000000401';

const ACTOR_COORD_DSI: ActorFlujoDocumental = {
  accesoGlobal: false,
  areaCodigo: 'COORD_DSI',
  roles: ['COORDINADOR_AREA'],
  permisos: ['FIRMA_FIRMAR'],
  puedeRevisar: true,
  puedeAprobar: true,
  puedePrepararFirma: true,
  puedeFirmar: true,
};

const ACTOR_DG: ActorFlujoDocumental = {
  accesoGlobal: true,
  areaCodigo: 'DG',
  roles: ['DIRECTOR'],
  permisos: ['FIRMA_FIRMAR'],
  puedeRevisar: true,
  puedeAprobar: true,
  puedePrepararFirma: true,
  puedeFirmar: true,
};

const ACTOR_SEC: ActorFlujoDocumental = {
  accesoGlobal: false,
  areaCodigo: 'SEC',
  roles: ['SECRETARIO'],
  permisos: ['FIRMA_FIRMAR'],
  puedeRevisar: true,
  puedeAprobar: true,
  puedePrepararFirma: true,
  puedeFirmar: true,
};

const ACTOR_MFOR: ActorFlujoDocumental = {
  accesoGlobal: false,
  areaCodigo: 'COORD_MFOR',
  roles: ['COORDINADOR_AREA'],
  permisos: ['FIRMA_FIRMAR'],
  puedeRevisar: true,
  puedeAprobar: true,
  puedePrepararFirma: true,
  puedeFirmar: true,
};

const PLAN_CERT_2_FIRMANTES: FirmantePlanDTO[] = [
  {
    orden: 1,
    rolEsperado: 'Coordinador(a) del Programa de Estudios — Desarrollo de Sistemas de Información',
    usuarioId: USER_COORD_DSI,
    nombre: 'Coordinador DSI Demo Institucional',
    cargo: 'Coordinador Académico',
    areaCodigo: 'COORD_DSI',
    obligatorio: true,
    estadoFirma: 'PENDIENTE',
    tipoAutoridad: 'OPERATIVO_COMPETENTE',
    motivo: 'Conformidad académica',
  },
  {
    orden: 2,
    rolEsperado: 'Director General',
    usuarioId: USER_DG,
    nombre: 'Director General Demo Institucional',
    cargo: 'Director General',
    areaCodigo: 'DG',
    obligatorio: true,
    estadoFirma: 'PENDIENTE',
    tipoAutoridad: 'DIRECTOR',
    motivo: 'Aprobación del certificado académico',
  },
];

function crearPoolBandeja(rows: Array<Record<string, unknown>>): Pool {
  const ejecutar = async (sql: string, params?: unknown[]) => {
    if (sql.includes('to_regclass')) {
      return { rows: [{ tabla_plantilla: 'ok', tabla_correlativo: 'ok', tabla_documento: 'ok' }], rowCount: 1 };
    }
    if (sql.includes('COUNT(*) FILTER')) {
      const activos = rows.filter((r) => !['ANULADO', 'SUSTITUIDO'].includes(String(r.estado))).length;
      const emitidos = rows.filter((r) => ['FIRMADO', 'EMITIDO', 'ENTREGADO', 'ARCHIVADO'].includes(String(r.estado))).length;
      return {
        rows: [{
          activos: String(activos),
          todos: String(rows.length),
          recibidos: '0',
          enviados: '0',
          mis_borradores: '0',
          pendientes_revision: '0',
          observados: '0',
          aprobados: '0',
          pendientes_firma: String(rows.filter((r) => r.estado === 'RESERVADO_PARA_FIRMA').length),
          firmas_incidencias: '0',
          emitidos: String(emitidos),
          anulados_descartados: '0',
        }],
        rowCount: 1,
      };
    }
    if (sql.includes('sigd_doc.comunicacion_destinatario')) {
      return { rows: [{ rec: '0', env: '0' }], rowCount: 1 };
    }
    if (sql.includes('sigd_org.area')) {
      return { rows: [], rowCount: 0 };
    }
    // Consulta ligera de candidatos RESERVADO_PARA_FIRMA
    if (sql.includes("d.estado = 'RESERVADO_PARA_FIRMA'") && sql.includes('ev_prep_alc.preparacion_detalle AS preparacion_json')) {
      return {
        rows: rows.filter((r) => r.estado === 'RESERVADO_PARA_FIRMA'),
        rowCount: rows.filter((r) => r.estado === 'RESERVADO_PARA_FIRMA').length,
      };
    }
    // Filtrado real según cláusula WHERE generada (FALSE o ANY($4::uuid[]) o ACTIVOS/EMITIDOS)
    let filtradas = [...rows];
    if (sql.includes(' AND FALSE')) {
      filtradas = [];
    } else if (sql.includes('d.documento_id = ANY(') && Array.isArray(params)) {
      const idArr = params.find((p) => Array.isArray(p)) as string[] | undefined;
      filtradas = idArr ? filtradas.filter((r) => idArr.includes(String(r.documento_id))) : [];
    } else if (sql.includes("d.estado IN ('FIRMADO', 'EMITIDO', 'ENTREGADO', 'ARCHIVADO')")) {
      filtradas = filtradas.filter((r) => ['FIRMADO', 'EMITIDO', 'ENTREGADO', 'ARCHIVADO'].includes(String(r.estado)));
    } else if (sql.includes("d.estado NOT IN ('ANULADO', 'SUSTITUIDO')")) {
      filtradas = filtradas.filter((r) => !['ANULADO', 'SUSTITUIDO'].includes(String(r.estado)));
    }

    if (sql.includes('SELECT COUNT(*)::text AS total')) {
      return { rows: [{ total: String(filtradas.length) }], rowCount: 1 };
    }
    return { rows: filtradas, rowCount: filtradas.length };
  };

  return { query: vi.fn(ejecutar) } as unknown as Pool;
}

function crearFilaDoc(opts: {
  documentoId: string;
  tipoCodigo: string;
  numeroOficial: string;
  estado: string;
  firmantes: FirmantePlanDTO[];
  eventosFirma: Array<{ tipoEvento: string; detalle: string; actorId?: string | null }>;
}): Record<string, unknown> {
  return {
    documento_id: opts.documentoId,
    tipo_codigo: opts.tipoCodigo,
    estado: opts.estado,
    area_emisora_codigo: 'SEC',
    creado_por: USER_SEC,
    revisado_por: USER_SEC,
    aprobado_por: USER_SEC,
    firmado_por: null,
    emisor_nombre: 'Secretaría Académica',
    emisor_cargo: 'Secretario Académico',
    destinatario: 'Estudiante Demo',
    cargo_destinatario: 'DSI',
    destinatarios_multiples: [],
    asunto: 'Certificado de Estudios Superiores — DSI',
    referencia: null,
    cut_referencia: null,
    expediente_id: null,
    cuerpo: 'Contenido',
    antecedentes: null,
    conclusiones: null,
    numero_oficial: opts.numeroOficial,
    numero_correlativo: 4,
    fecha_documento: '2026-12-08',
    version: 1,
    sha256_pdf: 'a'.repeat(64),
    s3_key: 'docucore/prefirma/test.pdf',
    actualizado_en: '2026-12-08T16:55:00.000Z',
    creador_nombre: 'Secretaría Académica',
    estructura_json: JSON.stringify({ tipoDestinatario: 'INTERNO', plantillaVersion: 1 }),
    preparacion_json: JSON.stringify({
      versionAprobada: 1,
      numeroOficial: opts.numeroOficial,
      esPruebaSintetica: true,
      emisionInstitucionalValida: false,
      plantillaOficial: false,
      firmantes: opts.firmantes,
    }),
    firmas_eventos_json: opts.eventosFirma,
  };
}

describe('Bandeja documental — contador y filtro individual por turno de firma', () => {
  it('antes de la primera firma (0/2): solo cuenta en Pendientes de mi firma para el Coordinador en turno, no para DG ni SEC', async () => {
    const row = crearFilaDoc({
      documentoId: DOC_CERT,
      tipoCodigo: 'CERTIFICADO_ESTUDIOS',
      numeroOficial: 'CEST-2099-SEC-0004',
      estado: 'RESERVADO_PARA_FIRMA',
      firmantes: PLAN_CERT_2_FIRMANTES,
      eventosFirma: [],
    });
    const pool = crearPoolBandeja([row]);

    const bCoord = await consultarBandejaDocumental(pool, { categoria: 'PENDIENTES_FIRMA' }, USER_COORD_DSI_ACT, ACTOR_COORD_DSI);
    expect(bCoord.contadores.pendientesFirma).toBe(1);
    expect(bCoord.contadores.enFirmaOtros).toBe(0);
    expect(bCoord.documentos).toHaveLength(1);
    expect(bCoord.documentos[0].pendienteDeMiFirma).toBe(true);
    expect(bCoord.documentos[0].accionesPermitidas.firmarConDnie).toBe(true);

    const bDg = await consultarBandejaDocumental(pool, { categoria: 'PENDIENTES_FIRMA' }, USER_DG_ACT, ACTOR_DG);
    expect(bDg.contadores.pendientesFirma).toBe(0);
    expect(bDg.contadores.enFirmaOtros).toBe(1);
    expect(bDg.documentos).toHaveLength(0);

    const bSec = await consultarBandejaDocumental(pool, { categoria: 'PENDIENTES_FIRMA' }, USER_SEC, ACTOR_SEC);
    expect(bSec.contadores.pendientesFirma).toBe(0);
    expect(bSec.contadores.enFirmaOtros).toBe(1);
    expect(bSec.documentos).toHaveLength(0);
  });

  it('después de firmar Orden 1 (1/2 FIRMA_PARCIAL): sale de Pendientes de mi firma del Coordinador (0), entra en el del Director General (1) y sigue consultable por el Coordinador en Activos y En firma de otros', async () => {
    const rowParcial = crearFilaDoc({
      documentoId: DOC_CERT,
      tipoCodigo: 'CERTIFICADO_ESTUDIOS',
      numeroOficial: 'CEST-2099-SEC-0004',
      estado: 'RESERVADO_PARA_FIRMA',
      firmantes: PLAN_CERT_2_FIRMANTES,
      eventosFirma: [
        {
          tipoEvento: 'PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION',
          detalle: JSON.stringify({ firmanteUsuarioId: USER_COORD_DSI_ACT, firmanteOrden: 1 }),
          actorId: USER_COORD_DSI_ACT,
        },
      ],
    });
    const pool = crearPoolBandeja([rowParcial]);

    // Coordinador que ya firmó: Pendientes de mi firma = 0, En firma de otros = 1
    const bCoordPend = await consultarBandejaDocumental(pool, { categoria: 'PENDIENTES_FIRMA' }, USER_COORD_DSI_ACT, ACTOR_COORD_DSI);
    expect(bCoordPend.contadores.pendientesFirma).toBe(0);
    expect(bCoordPend.contadores.enFirmaOtros).toBe(1);
    expect(bCoordPend.documentos).toHaveLength(0);

    // Coordinador sigue consultando su documento y viendo progreso 1/2 en En firma de otros / Activos
    const bCoordSeguimiento = await consultarBandejaDocumental(pool, { categoria: 'EN_FIRMA_OTROS' }, USER_COORD_DSI_ACT, ACTOR_COORD_DSI);
    expect(bCoordSeguimiento.documentos).toHaveLength(1);
    expect(bCoordSeguimiento.documentos[0].estadoFirmaResumen).toBe('FIRMA_PARCIAL');
    expect(bCoordSeguimiento.documentos[0].firmasCompletadas).toBe(1);
    expect(bCoordSeguimiento.documentos[0].firmantesPendientes).toBe(1);
    expect(bCoordSeguimiento.documentos[0].siguienteFirmanteCargo).toBe('Director General');
    expect(bCoordSeguimiento.documentos[0].yaFirmeDocumento).toBe(true);
    expect(bCoordSeguimiento.documentos[0].pendienteDeMiFirma).toBe(false);
    expect(bCoordSeguimiento.documentos[0].accionesPermitidas.firmarConDnie).toBe(false);

    // Director General: ahora ES su turno -> Pendientes de mi firma = 1
    const bDgPend = await consultarBandejaDocumental(pool, { categoria: 'PENDIENTES_FIRMA' }, USER_DG_ACT, ACTOR_DG);
    expect(bDgPend.contadores.pendientesFirma).toBe(1);
    expect(bDgPend.contadores.enFirmaOtros).toBe(0);
    expect(bDgPend.documentos).toHaveLength(1);
    expect(bDgPend.documentos[0].pendienteDeMiFirma).toBe(true);
    expect(bDgPend.documentos[0].accionesPermitidas.firmarConDnie).toBe(true);
    expect(bDgPend.documentos[0].siguienteFirmanteCargo).toBe('Director General');
  });

  it('criterio general para otros documentos y áreas: un documento de 1 firma para COORD_MFOR no se cuenta como pendiente de DG', () => {
    const planMfor: FirmantePlanDTO[] = [
      {
        orden: 1,
        rolEsperado: 'Coordinador de Manejo Forestal',
        usuarioId: USER_COORD_MFOR,
        nombre: 'Coordinador Manejo Forestal',
        cargo: 'Coordinador Académico',
        areaCodigo: 'COORD_MFOR',
        obligatorio: true,
        estadoFirma: 'PENDIENTE',
        tipoAutoridad: 'OPERATIVO_COMPETENTE',
      },
    ];
    const planVivo = reconstruirPlanFirmasDesdeEventos(planMfor, []);
    const row = { documento_id: DOC_MEMO_MFOR, estado: 'RESERVADO_PARA_FIRMA', numero_oficial: 'INF-2099-MFOR-0001' };

    expect(esPendienteDeFirmaDelActor(row, USER_COORD_MFOR, ACTOR_MFOR, planVivo)).toBe(true);
    expect(esPendienteDeFirmaDelActor(row, USER_DG_ACT, ACTOR_DG, planVivo)).toBe(false);
    expect(esPendienteDeFirmaDelActor(row, USER_COORD_DSI_ACT, ACTOR_COORD_DSI, planVivo)).toBe(false);
  });

  it('cuando se completan todas las firmas (2/2 FIRMADO): pasa a Firmados / Emitidos y ambos contadores de firma en curso quedan en 0', async () => {
    const rowFirmado = crearFilaDoc({
      documentoId: DOC_CERT,
      tipoCodigo: 'CERTIFICADO_ESTUDIOS',
      numeroOficial: 'CEST-2099-SEC-0004',
      estado: 'FIRMADO',
      firmantes: PLAN_CERT_2_FIRMANTES,
      eventosFirma: [
        {
          tipoEvento: 'PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION',
          detalle: JSON.stringify({ firmanteUsuarioId: USER_COORD_DSI_ACT, firmanteOrden: 1 }),
          actorId: USER_COORD_DSI_ACT,
        },
        {
          tipoEvento: 'PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION',
          detalle: JSON.stringify({ firmanteUsuarioId: USER_DG_ACT, firmanteOrden: 2 }),
          actorId: USER_DG_ACT,
        },
        {
          tipoEvento: 'FIRMA_TECNICA_DEMO_COMPLETADA',
          detalle: JSON.stringify({ firmasCompletadas: 2, firmasRequeridas: 2 }),
          actorId: USER_DG_ACT,
        },
      ],
    });
    const pool = crearPoolBandeja([rowFirmado]);

    for (const [uid, actor] of [
      [USER_COORD_DSI_ACT, ACTOR_COORD_DSI],
      [USER_DG_ACT, ACTOR_DG],
    ] as const) {
      const bEmit = await consultarBandejaDocumental(pool, { categoria: 'EMITIDOS' }, uid, actor);
      expect(bEmit.contadores.pendientesFirma).toBe(0);
      expect(bEmit.contadores.enFirmaOtros).toBe(0);
      expect(bEmit.contadores.emitidos).toBe(1);
      expect(bEmit.documentos).toHaveLength(1);
      expect(bEmit.documentos[0].estado).toBe('FIRMADO');
      expect(bEmit.documentos[0].estadoFirmaResumen).toBe('FIRMADO');
      expect(bEmit.documentos[0].firmasCompletadas).toBe(2);
      expect(bEmit.documentos[0].firmantesPendientes).toBe(0);
    }
  });
});
