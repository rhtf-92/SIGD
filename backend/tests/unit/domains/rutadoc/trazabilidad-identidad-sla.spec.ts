import { describe, expect, it, vi } from 'vitest';
import { RepositorioPostgresTrazabilidadRutaDoc } from '../../../../src/domains/rutadoc/trazabilidad.repository.js';
import { ServicioSlaRutaDoc } from '../../../../src/domains/rutadoc/sla.service.js';
import {
  RepositorioPostgresRutaDoc,
  SQL_LISTAR_RUTADOC,
} from '../../../../src/domains/rutadoc/rutadoc.repository.js';
import {
  generarDescripcionHito,
  mapearEtapaPublica,
} from '../../../../src/domains/tramicore/consultaPublica.service.js';

describe('Bloque 3 — Trazabilidad, identidad del operador, fechas y SLA', () => {
  it('resuelve operador e historial sin fabricar roles pasados y desempata secuencia FSM', async () => {
    let sqlCapturado = '';
    const mockPool = {
      query: vi.fn(async (sql: string) => {
        sqlCapturado = sql;
        return {
          rows: [
            {
              movimiento_id: 'm2',
              secuencia: '1',
              fecha_hora: new Date('2026-11-24T22:39:09.560Z'),
              estado_anterior: 'RECEPCIONADO',
              evento: 'INICIAR_CALIFICACION',
              estado_nuevo: 'EN_CALIFICACION',
              usuario_operador_id: '990000004',
              usuario_operador_nombre: 'Téc. Operador Ventanilla Demo',
              area_anterior_id: null,
              area_destino_id: 'a1a3a496-ff7f-45d8-b63c-3e54fcf79de1',
              remitente: null,
              destinatario: 'Mesa de Partes',
              proveido: null,
              datos_asociados: {},
              tipo_actuacion: 'NORMAL',
              origen: 'RUTADOC',
              unidad_organica: 'Mesa de Partes',
              rol: null,
            },
            {
              movimiento_id: 'm1',
              secuencia: '2',
              fecha_hora: new Date('2026-11-24T22:39:09.560Z'),
              estado_anterior: 'EN_CALIFICACION',
              evento: 'DERIVACION',
              estado_nuevo: 'DERIVADO',
              usuario_operador_id: '990000004',
              usuario_operador_nombre: 'Téc. Operador Ventanilla Demo',
              area_anterior_id: 'a1a3a496-ff7f-45d8-b63c-3e54fcf79de1',
              area_destino_id: '05f2ee8f-c90f-4239-898c-3ac113afc424',
              remitente: 'Mesa de Partes',
              destinatario: 'Dirección General',
              proveido: 'Pendiente a firma',
              datos_asociados: {},
              tipo_actuacion: 'NORMAL',
              origen: 'RUTADOC',
              unidad_organica: 'Dirección General',
              rol: null,
            },
          ],
        };
      }),
    };

    const actuaciones = await new RepositorioPostgresTrazabilidadRutaDoc(mockPool as never).listar('exp-239');
    expect(sqlCapturado).toContain('COALESCE(seq_fsm, 0) ASC');
    expect(sqlCapturado).toContain('COALESCE(p_hab.fecha_operacion, eh.fecha_confirmacion_pago');
    expect(sqlCapturado).not.toContain("'Operador Administrativo'");
    expect(sqlCapturado).toContain("Operador histórico #");
    expect(actuaciones.map((a) => a.evento)).toEqual(['INICIAR_CALIFICACION', 'DERIVACION']);
    expect(actuaciones[0].usuarioOperadorNombre).toBe('Téc. Operador Ventanilla Demo');
    expect(actuaciones[0].rol).toBeNull();
  });

  it('SQL_LISTAR_RUTADOC incluye nombres legibles, folios y plazo TUPA', () => {
    expect(SQL_LISTAR_RUTADOC).toContain('area_actual_nombre');
    expect(SQL_LISTAR_RUTADOC).toContain('solicitante_nombre');
    expect(SQL_LISTAR_RUTADOC).toContain('total_folios');
    expect(SQL_LISTAR_RUTADOC).toContain('tipo_tramite_plazo_dias');
  });

  it('ServicioSlaRutaDoc no falla si la fecha legal de inicio corresponde al siguiente día hábil', async () => {
    const repo = {
      obtenerFechaInicio: vi.fn().mockResolvedValue('2026-11-25'),
      obtenerIntervalosSuspension: vi.fn().mockResolvedValue([]),
    };
    const calendario = { obtenerDiasNoLaborables: vi.fn().mockResolvedValue([]) };
    const servicio = new ServicioSlaRutaDoc(repo as never, calendario, () => '2026-11-24');

    const sla = await servicio.obtener('exp-239');
    expect(sla.fechaInicio).toBe('2026-11-25');
    expect(sla.diasHabilesConsumidos).toBe(0);
    expect(sla.diasHabilesRestantes).toBe(30);
    expect(sla.estado).toBe('VERDE');
  });

  it('RepositorioPostgresRutaDoc.obtener proyecta tipoTramitePlazoDias, nombres y SLA sin lanzar error', async () => {
    const mockPool = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('sigd_tra.expediente e')) {
          return {
            rowCount: 1,
            rows: [{
              id_expediente: 'exp-1',
              cut: 'EXP-2026-000239',
              asunto: 'Certificado',
              fecha_radicacion: new Date('2026-11-25T13:00:00.000Z'),
              fecha_ingreso: new Date('2026-11-24T21:55:07.000Z'),
              estado_actual: 'OBSERVADO',
              area_actual_id: '2b147b0d-7c8f-434f-b75a-598a1ccb855b',
              area_actual_nombre: 'Secretaría Académica',
              solicitante_id: 'per-1',
              solicitante_nombre: 'Isai Huaman Salas',
              solicitante_documento: '78945111',
              id_movimiento: 'mov-1',
              evento: 'OBSERVACION',
              fecha_hora: new Date('2026-11-24T23:07:38.000Z'),
              usuario_operador_id: '990000003',
              usuario_operador_nombre: 'Lic. Operador Académico Demo',
              habilitado: true,
              estado_pago: 'PAGADO',
              requiere_pago: true,
              fecha_habilitacion: '2026-11-24',
              fecha_inicio_computo: '2026-11-26',
              fecha_confirmacion_pago: '2026-11-24T22:30:31.000Z',
              dias_habiles_restantes: 15,
              hab_actualizado_en: '2026-11-24T22:30:31.000Z',
            }],
          };
        }
        if (sql.includes('to_regclass')) {
          if (sql.includes('tipo_tramite_tupa') || sql.includes('expediente_observacion')) {
            return { rows: [{ existe: 'ok' }] };
          }
          return { rows: [{ existe: null }] };
        }
        if (sql.includes('FROM sigd_doc.expediente doc_exp')) {
          return { rows: [{ codigo: 'SUZ26-006', denominacion: 'Certificado de Inglés', plazo_dias: null }] };
        }
        return { rows: [] };
      }),
    };

    const det = await new RepositorioPostgresRutaDoc(mockPool as never).obtener('exp-1');
    expect(det?.solicitanteNombre).toBe('Isai Huaman Salas');
    expect(det?.areaActualNombre).toBe('Secretaría Académica');
    expect(det?.ultimoMovimiento?.usuarioOperadorNombre).toBe('Lic. Operador Académico Demo');
    expect(det?.sla?.plazoFuente).toBe('REFERENCIAL_LPAG');
    expect(det?.sla?.diasHabilesLimite).toBe(30);
  });

  it('ConsultaPublica mapea INICIAR_CALIFICACION sin confundirlo con radicación inicial', () => {
    expect(mapearEtapaPublica('INICIAR_CALIFICACION', 'EN_CALIFICACION')).toBe('CALIFICACION_ADMINISTRATIVA');
    expect(generarDescripcionHito('INICIAR_CALIFICACION', 'EN_CALIFICACION', {})).toContain('Calificación administrativa');
  });
});
