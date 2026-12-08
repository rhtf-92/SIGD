import crypto from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { ResolucionesInstitucionalesService } from '../../../../src/domains/docucore/resolucionesInstitucionales.service.js';
import type { ActorDocuCore } from '../../../../src/domains/docucore/docucore.auth.js';

const AREA_SEC_ACAD = 'a0000000-0000-0000-0000-000000000004';
const AREA_DIR = 'a0000000-0000-0000-0000-000000000002';
const DOC_ID = '66666666-6666-4666-8666-666666666666';
const EXP_ID = '77777777-7777-4777-8777-777777777777';
const SHA_DOC = crypto.createHash('sha256').update('borrador-res-v2').digest('hex');

const ACTOR_SEC: ActorDocuCore = {
  idUsuario: '10000000-0000-4000-8000-000000000003',
  idPersona: null,
  numeroDocumento: '90000003',
  nombreCompleto: 'Secretario Académico [LAB]',
  roles: ['SECRETARIO'],
  areasActivas: new Set([AREA_SEC_ACAD]),
  contexto: 'INSTITUCIONAL',
  esMockUnitarioSinBd: false,
};

function crearDbMockPrevalidacion(opts: {
  firmaLabSimulada?: boolean;
  resolucionesHeredadas?: number;
}) {
  const query = vi.fn(async (sql: string, params?: unknown[]) => {
    const s = sql.replace(/\s+/g, ' ').trim();
    if (s.includes("to_regclass('sigd_doc.resolucion_institucional_detalle')")) {
      return {
        rows: [
          {
            det: 'sigd_doc.resolucion_institucional_detalle',
            hist: 'sigd_doc.resolucion_institucional_historial',
          },
        ],
        rowCount: 1,
      };
    }
    if (s.includes("to_regclass('sigd_doc.configuracion_tipo_documento')")) {
      return {
        rows: [
          {
            cfg: 'sigd_doc.configuracion_tipo_documento',
            vinc: 'sigd_doc.documento_interno_actuacion_vinculo',
          },
        ],
        rowCount: 1,
      };
    }
    if (s.includes('FROM sigd_doc.documento_interno di') && s.includes('JOIN sigd_doc.resolucion_institucional_detalle d')) {
      return {
        rows: [
          {
            documento_interno_id: DOC_ID,
            tipo_codigo: 'RES',
            area_emisora_id: AREA_SEC_ACAD,
            area_emisora_codigo: 'SEC_ACAD',
            area_emisora_nombre: 'Secretaría Académica',
            expediente_id: EXP_ID,
            asunto: 'Proyecto resolutivo con firma simulada rechazada',
            estado: 'BORRADOR',
            numero_documento: null,
            numero_correlativo: null,
            cvd: null,
            sha256_preliminar: SHA_DOC,
            sha256_firmado: null,
            plantilla_doc: 'RESOLUCION_A4_V1',
            creado_por: ACTOR_SEC.idUsuario,
            codigo_trazabilidad: 'RES-TRZ-2026-66666666',
            tipo_resolucion: 'DIRECTORAL_ACADEMICA',
            unidad_proyectista_area_id: AREA_SEC_ACAD,
            unidad_revision_area_id: AREA_DIR,
            area_rev_codigo: 'DIR',
            area_rev_nombre: 'Dirección General',
            estado_resolucion: 'REVISION_CONFORME',
            version_documental: 2,
            expediente_custodia_area_id: AREA_SEC_ACAD,
            expediente_custodia_estado: 'EN_REVISION',
            ultima_observacion: null,
            es_solo_laboratorio: true,
            autoridad_confirmada_oficial: false,
            revisado_por: '99999999-9999-4999-8999-999999999999',
            revisado_en: '2026-11-27T14:00:00Z',
            tipo_aprobado_oficial: false,
            cfg_plantilla_codigo: 'RESOLUCION_A4_V1',
            plantilla_aprobada_oficial: false,
          },
        ],
        rowCount: 1,
      };
    }
    if (s.includes('FROM sigd_doc.documento_interno di') && s.includes('td.codigo AS tipo_documental_codigo')) {
      return {
        rows: [
          {
            documento_interno_id: DOC_ID,
            tipo_documental_codigo: 'RES',
            area_emisora_id: AREA_SEC_ACAD,
            unidad_revision_area_id: AREA_DIR,
            estado_resolucion: 'REVISION_CONFORME',
            creado_por: ACTOR_SEC.idUsuario,
          },
        ],
        rowCount: 1,
      };
    }
    if (s.includes('FROM sigd_doc.configuracion_tipo_documento')) {
      return {
        rows: [
          {
            tipo_documental_id: 'd0000000-0000-4000-8000-000000000003',
            codigo: 'RES',
            nombre: 'Resolución Directoral / Institucional',
            estado_implementacion: 'OPERATIVO',
            es_operativo: true,
            vigente: true,
            plantilla_codigo: 'RESOLUCION_A4_V1',
            campos_requeridos: ['area_emisora_id', 'asunto', 'datos_resolucion'],
            firma_requerida: true,
            requiere_numeracion: true,
            flujo_aprobacion: 'DIRECCION_GENERAL',
            admite_autonomo: true,
            requiere_expediente: false,
            admite_expediente: true,
            entrega_tipo: 'EXTERNA_O_INTERNA',
            estados_permitidos: ['BORRADOR', 'ANULADO'],
            formato_numeracion: 'RD-{ANIO}-{CORRELATIVO}',
            prefijo_titulo_pdf: 'RESOLUCIÓN INSTITUCIONAL',
            subtitulo_pdf: 'BORRADOR PROVISIONAL',
            aprobado_oficial: false,
            observaciones: null,
          },
        ],
        rowCount: 1,
      };
    }
    if (s.includes('FROM sigd_org.area WHERE area_id')) {
      return {
        rows: [
          {
            area_id: AREA_SEC_ACAD,
            codigo: 'SEC_ACAD',
            nombre: 'Secretaría Académica',
            tipo_unidad: 'UNIDAD_ACADEMICA',
            path_ltree: 'dir.sec_acad',
          },
        ],
        rowCount: 1,
      };
    }
    if (s.includes('SELECT DISTINCT area_id::text')) {
      return { rows: [{ area_id: AREA_SEC_ACAD }], rowCount: 1 };
    }
    if (s.includes('SELECT fuente FROM (')) {
      return { rows: [{ fuente: 'ASIGNACION_PERSONAL' }], rowCount: 1 };
    }
    if (s.includes('FROM sigd_org.permiso_sistema') || s.includes('p.codigo')) {
      return {
        rows: [{ codigo: 'DOCUMENTO_REDACTAR' }, { codigo: 'DOCUMENTO_VER' }],
        rowCount: 2,
      };
    }
    if (s.includes('FROM sigd_doc.politica_documental_unidad')) {
      const accionFiltro = Array.isArray(params) && params.length >= 3 ? String(params[2]) : '';
      if (accionFiltro === 'REDACTAR') {
        return {
          rows: [
            {
              politica_id: 'pol-1',
              area_id: AREA_SEC_ACAD,
              area_codigo: 'SEC_ACAD',
              area_nombre: 'Secretaría Académica',
              aplica_subarbol: false,
              accion: 'REDACTAR',
              roles_permitidos: ['SECRETARIO'],
              requiere_jefatura: false,
              activo: true,
              observaciones: null,
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    }
    if (s.includes('FROM sigd_doc.resolucion_institucional_historial')) {
      return {
        rows: [
          {
            version_documental: 2,
            tipo_evento: 'REVISION_CONFORME_LAB',
            estado_posterior: 'REVISION_CONFORME',
            sha256_pdf: SHA_DOC,
            creado_en: '2026-11-27T14:00:00Z',
          },
          {
            version_documental: 1,
            tipo_evento: 'CREACION',
            estado_posterior: 'BORRADOR',
            sha256_pdf: SHA_DOC,
            creado_en: '2026-11-27T13:00:00Z',
          },
        ],
        rowCount: 2,
      };
    }
    if (s.includes('FROM sigd_tra.expediente e')) {
      return {
        rows: [
          {
            expediente_id: EXP_ID,
            codigo_expediente: 'EXP-2026-000002',
            estado_actual: 'EN_REVISION',
            area_actual_id: AREA_SEC_ACAD,
            area_actual_codigo: 'SEC_ACAD',
            area_actual_nombre: 'Secretaría Académica',
            solicitante_id: null,
            unidad_responsable_id: AREA_SEC_ACAD,
            unidad_resolutiva_id: AREA_DIR,
          },
        ],
        rowCount: 1,
      };
    }
    if (s.includes('FROM sigd_doc.documento_interno_actuacion_vinculo')) {
      return {
        rows: [
          {
            vinculo_actuacion_id: 'vinc-1',
            accion_rutadoc: 'VINCULACION_BORRADOR',
            estado_documento_al_vincular: 'BORRADOR',
            sha256_documento: SHA_DOC,
            movimiento_id: null,
            creado_en: '2026-11-27T13:30:00Z',
          },
        ],
        rowCount: 1,
      };
    }
    if (s.includes('FROM sigd_doc.resolucion')) {
      return { rows: [{ c: String(opts.resolucionesHeredadas ?? 0) }], rowCount: 1 };
    }
    if (s.includes('FROM sigd_doc.documento_interno di2')) {
      return { rows: [{ c: '0' }], rowCount: 1 };
    }
    if (s.includes('FROM sigd_rut.movimiento_tramite mt')) {
      return { rows: [{ completo: true }], rowCount: 1 };
    }
    if (s.includes('FROM sigd_org.area a')) {
      return {
        rows: [
          {
            area_id: AREA_DIR,
            codigo: 'DIR',
            nombre: 'Dirección General',
            sigla_aprobada: false,
            responsable_nombre: 'Director General [LABORATORIO]',
            responsable_cargo: 'Director General',
          },
        ],
        rowCount: 1,
      };
    }
    if (s.includes('FROM sigd_doc.firma_documento_interno')) {
      if (opts.firmaLabSimulada) {
        return {
          rows: [
            {
              nivel_confianza: 'SOLO_LABORATORIO',
              estado_verificacion: 'VERIFICADO',
              sha256_firmado: SHA_DOC,
              cvd: 'CVD-LAB-FAKE-0001',
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    }
    if (s.includes('FROM sigd_doc.firma_digital_documento')) {
      return { rows: [], rowCount: 0 };
    }
    return { rows: [], rowCount: 0 };
  });

  return { query } as any;
}

describe('Bloque 5B-3 Fase 2B-1 — Unitarias Prevalidación Firma RES y Rechazo de Firma LAB', () => {
  it('1. Firma SOLO_LABORATORIO y PDF provisional con SHA-256 íntegro NO acreditan firma oficial ni devuelven apto_para_firma=true', async () => {
    const svc = new ResolucionesInstitucionalesService();
    const db = crearDbMockPrevalidacion({ firmaLabSimulada: true });
    const storageMock = {
      obtenerContenido: vi.fn().mockResolvedValue({ documento_interno_id: DOC_ID }),
    } as any;

    const prev = await svc.evaluarPrevalidacionFirmaResolucion(db, ACTOR_SEC, DOC_ID, storageMock);

    expect(prev.es_solo_consulta).toBe(true);
    expect(prev.preparacion_documental_completa).toBe(true);
    expect(prev.estado_resumen).toBe('PREPARACION_DOCUMENTAL_COMPLETA');
    expect(prev.firma_oficial_habilitada).toBe(false);
    expect(prev.apto_para_firma).toBe(false);
    expect(prev.identificacion_acto.evidencia_documental.es_pdf_provisional).toBe(true);
    expect(prev.identificacion_acto.evidencia_documental.nivel_confianza_firma).toBe('SOLO_LABORATORIO');
    const condInfra = prev.condiciones.find((c) => c.codigo === 'CONFIGURACION_INSTITUCIONAL_FIRMA');
    expect(condInfra?.cumplida).toBe(false);
    expect(condInfra?.detalle).toContain('SOLO_LABORATORIO');
  });

  it('2. Detecta duplicidad si existe una fila en el circuito heredado sigd_doc.resolucion para el expediente', async () => {
    const svc = new ResolucionesInstitucionalesService();
    const db = crearDbMockPrevalidacion({ resolucionesHeredadas: 1 });
    const storageMock = {
      obtenerContenido: vi.fn().mockResolvedValue({ documento_interno_id: DOC_ID }),
    } as any;

    const prev = await svc.evaluarPrevalidacionFirmaResolucion(db, ACTOR_SEC, DOC_ID, storageMock);

    expect(prev.preparacion_documental_completa).toBe(false);
    expect(prev.estado_resumen).toBe('BLOQUEADA');
    expect(prev.identificacion_acto.unicidad_acto.sin_duplicidad_heredada).toBe(false);
    expect(prev.identificacion_acto.unicidad_acto.resoluciones_heredadas_expediente).toBe(1);
    const condCustodia = prev.condiciones.find((c) => c.codigo === 'CUSTODIA_LEGITIMA_RUTADOC');
    expect(condCustodia?.cumplida).toBe(false);
  });
});
