import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { registrarVerificacionAcademicaEstudios } from '../../../../src/domains/docucore/certificadoEstudios.service.js';
import { registrarVerificacionAcademicaIngles } from '../../../../src/domains/docucore/certificadoIngles.service.js';

const EXP_ID = '22222222-2222-4222-8222-222222222222';
const SOLICITANTE_ID = '00000000-0000-0000-0000-000000000050';
const SEC_AREA_ID = '2b147b0d-7c8f-434f-b75a-598a1ccb855b';
const USUARIO_SEC_ID = '00000000-0000-0000-0000-000000000030';
const REG_ID = 'e3400001-0000-4000-8000-000000000050';

describe('Bloque 4 — Garantías backend en evaluación académica (Estudios e Inglés)', () => {
  it('certificadoEstudios exige informe académico mínimo de 10 caracteres válidos en el servicio', async () => {
    const cliente = { query: vi.fn() } as unknown as PoolClient;
    await expect(
      registrarVerificacionAcademicaEstudios(cliente, EXP_ID, USUARIO_SEC_ID, ['SECRETARIO'], {
        registroEstudioId: null,
        resultado: 'OBSERVADO',
        observacionesAcademicas: '   corto   ',
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('certificadoEstudios bloquea expediente con FOR UPDATE OF e y rechaza confirmación duplicada idéntica', async () => {
    const queries: string[] = [];
    const query = vi.fn().mockImplementation(async (sql: string) => {
      queries.push(sql);
      if (sql.includes('AS cuenta_valida') || sql.includes('AS es_propio')) {
        return { rowCount: 1, rows: [{ cuenta_valida: true, expediente_existe: true, es_propio: false }] };
      }
      if (sql.includes('FROM sigd_doc.expediente e') && sql.includes('WHERE e.expediente_id = $1::uuid')) {
        return {
          rowCount: 1,
          rows: [{
            expediente_id: EXP_ID,
            codigo_expediente: 'EXP-2026-000341',
            area_id: SEC_AREA_ID,
            area_codigo: 'SEC',
            solicitante_id: SOLICITANTE_ID,
            solicitante_nombre: 'Alumno Demo',
            solicitante_documento: '00000050',
          }],
        };
      }
      if (sql.includes('FROM sigd_doc.verificacion_academica_estudios')) {
        return {
          rowCount: 1,
          rows: [{
            verificacion_id: randomUUID(),
            expediente_id: EXP_ID,
            registro_estudio_id: REG_ID,
            dni_verificado: '00000050',
            semestres_verificados: 6,
            culminado_verificado: true,
            aprobado_verificado: true,
            pago_tesoreria_verificado: true,
            numero_recibo_tesoreria: '32',
            numero_acta_referencia: 'ACT-1',
            programa_acreditado: 'DSI',
            horas_academicas: 2880,
            creditos_totales: '130.00',
            promedio_final: '16.50',
            detalle_semestres_verificados: [],
            resultado: 'OBSERVADO',
            observaciones_academicas: 'Falta precisar acta consolidada del semestre.',
            verificado_por: USUARIO_SEC_ID,
            verificado_en: new Date(),
            vigente: true,
          }],
        };
      }
      if (sql.includes('FROM sigd_doc.registro_estudios_superiores')) {
        return {
          rowCount: 1,
          rows: [{
            registro_estudio_id: REG_ID,
            tipo_documento_identidad: 'DNI',
            numero_documento_identidad: '00000050',
            persona_id: SOLICITANTE_ID,
            apellidos_nombres: 'Alumno Demo',
            codigo_matricula: 'MAT-1',
            programa_estudios: 'DSI',
            plan_estudios: 'Plan 2020',
            periodo_ingreso: '2021-I',
            periodo_egreso: '2023-II',
            total_semestres: 6,
            semestres_aprobados: [],
            horas_academicas_totales: 2880,
            creditos_totales: '130.00',
            promedio_final: '16.50',
            nota_minima_aprobatoria: '13.00',
            fecha_inicio: '2021-03-01',
            fecha_termino: '2023-12-01',
            culminado: true,
            aprobado: true,
            numero_acta_final: 'ACT-1',
            estado_academico: 'CULMINADO_APROBADO',
            observaciones: null,
          }],
        };
      }
      return { rowCount: 0, rows: [] };
    });

    await expect(
      registrarVerificacionAcademicaEstudios({ query } as unknown as PoolClient, EXP_ID, USUARIO_SEC_ID, ['SECRETARIO'], {
        registroEstudioId: REG_ID,
        resultado: 'OBSERVADO',
        observacionesAcademicas: 'Falta precisar acta consolidada del semestre.',
      }),
    ).rejects.toMatchObject({ status: 409, code: 'VERIFICACION_ACADEMICA_DUPLICADA' });

    expect(queries.some((q) => q.includes('FOR UPDATE OF e'))).toBe(true);
  });

  it('certificadoEstudios rechaza FAVORABLE si existen observaciones pendientes', async () => {
    const query = vi.fn().mockImplementation(async (sql: string) => {
      if (sql.includes('AS cuenta_valida') || sql.includes('AS es_propio')) {
        return { rowCount: 1, rows: [{ cuenta_valida: true, expediente_existe: true, es_propio: false }] };
      }
      if (sql.includes('FROM sigd_doc.expediente e') && sql.includes('WHERE e.expediente_id = $1::uuid')) {
        return {
          rowCount: 1,
          rows: [{
            expediente_id: EXP_ID,
            codigo_expediente: 'EXP-2026-000341',
            area_id: SEC_AREA_ID,
            area_codigo: 'SEC',
            solicitante_id: SOLICITANTE_ID,
            solicitante_nombre: 'Alumno Demo',
            solicitante_documento: '00000050',
          }],
        };
      }
      if (sql.includes('FROM sigd_rut.expediente_observacion')) {
        return { rowCount: 1, rows: [{ activas: 1 }] };
      }
      return { rowCount: 0, rows: [] };
    });

    await expect(
      registrarVerificacionAcademicaEstudios({ query } as unknown as PoolClient, EXP_ID, USUARIO_SEC_ID, ['SECRETARIO'], {
        registroEstudioId: null,
        resultado: 'FAVORABLE',
        observacionesAcademicas: 'Intento de emitir favorable con observación activa.',
      }),
    ).rejects.toMatchObject({ status: 409, code: 'OBSERVACIONES_PENDIENTES' });
  });

  it('certificadoIngles rechaza confirmación duplicada idéntica bajo bloqueo transaccional', async () => {
    const query = vi.fn().mockImplementation(async (sql: string) => {
      if (sql.includes('AS cuenta_valida') || sql.includes('AS es_propio')) {
        return { rowCount: 1, rows: [{ cuenta_valida: true, expediente_existe: true, es_propio: false }] };
      }
      if (sql.includes('FOR UPDATE OF e')) {
        return {
          rowCount: 1,
          rows: [{
            expediente_id: EXP_ID,
            cut: 'EXP-2026-000239',
            estado_actual: 'EN_REVISION',
            area_actual_id: SEC_AREA_ID,
            area_actual_codigo: 'SEC',
            solicitante_id: SOLICITANTE_ID,
            solicitante_dni: '78945111',
            codigo_tramite: 'SUZ26-006',
          }],
        };
      }
      if (sql.includes('FROM sigd_org.usuario_rol')) return { rowCount: 1, rows: [{ autorizado: true }] };
      if (sql.includes('FROM sigd_doc.certificado_ingles')) return { rowCount: 0, rows: [] };
      if (sql.includes('FROM sigd_doc.verificacion_academica_ingles')) {
        return {
          rowCount: 1,
          rows: [{
            registro_estudio_id: null,
            resultado: 'OBSERVADO',
            observaciones_academicas: 'No se acreditan estudios culminados en el IESTP Suiza.',
          }],
        };
      }
      return { rowCount: 0, rows: [] };
    });

    await expect(
      registrarVerificacionAcademicaIngles({ query } as unknown as PoolClient, EXP_ID, USUARIO_SEC_ID, ['SECRETARIO'], {
        registroEstudioId: null,
        resultado: 'OBSERVADO',
        observacionesAcademicas: 'No se acreditan estudios culminados en el IESTP Suiza.',
      }),
    ).rejects.toMatchObject({ status: 409, code: 'VERIFICACION_ACADEMICA_DUPLICADA' });
  });
});
