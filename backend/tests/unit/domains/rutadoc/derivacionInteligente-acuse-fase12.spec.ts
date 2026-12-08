import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { obtenerDerivacionEntranteResumen } from '../../../../src/domains/rutadoc/derivacionInteligente.service.js';
import { ServicioTrazabilidadRutaDoc } from '../../../../src/domains/rutadoc/trazabilidad.service.js';
import type { RepositorioTrazabilidadRutaDoc } from '../../../../src/domains/rutadoc/trazabilidad.types.js';

const EXP_ID = 'fb4f6f72-b80f-4fc1-b970-ce3a51024975';
const MOV_DERIV_ID = '20f07c17-27fb-4fb9-ad8a-71d469bdf6cb';
const MOV_REC_DESTINO_ID = '4cc7b2b3-fd0d-41ce-9d47-70785fee11e1';
const DOC_PROV_ID = 'c01a988e-b616-423b-ac1c-2b3f65203caa';

describe('Fase 1.2 — Selección exacta de acuse de recepción formal vs recepción automática inicial', () => {
  it('obtenerDerivacionEntranteResumen filtra RECEPCION por estado_nuevo = EN_REVISION y devuelve ACUSE-INT-2026-4CC7B2B3', async () => {
    const queries: string[] = [];
    const pool = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql);
        if (sql.includes("mt.evento = 'DERIVACION'")) {
          return {
            rowCount: 1,
            rows: [
              {
                id_movimiento: MOV_DERIV_ID,
                secuencia: '4',
                fecha_hora: new Date('2026-12-03T22:21:34.168Z'),
                estado_nuevo: 'DERIVADO',
                datos: {
                  areaId: 'a0000000-0000-0000-0000-000000000012',
                  areaOrigenId: 'a0000000-0000-0000-0000-000000000010',
                  area_origen_codigo: 'MP',
                  area_origen_nombre: 'Mesa de Partes',
                  area_destino_codigo: 'SEC_ACAD',
                  area_destino_nombre: 'Secretaría Académica',
                  motivo: 'Remite para atención',
                  remitente_nombre: 'Operador MP',
                  remitente_rol: 'Mesa de Partes',
                  remitente_cargo: 'Operador Mesa de Partes',
                  codigo_verificacion_proveido: 'TRZ-PROV-2026-C01A988E',
                },
                area_origen_nombre: 'Mesa de Partes',
                area_origen_codigo: 'MP',
                area_destino_nombre: 'Secretaría Académica',
                area_destino_codigo: 'SEC_ACAD',
                operador_nombre: 'Operador MP',
                doc_id: DOC_PROV_ID,
                doc_num: 'PROVEÍDO N.º 000001-2026-IESTP-SUIZA/MP',
                doc_asunto: 'Remite expediente EXP-2026-000036',
                doc_sha256: '11f24174b7df',
                doc_estado: 'EMITIDO',
                doc_anio: 2026,
                estado_entrega: 'RECEPCIONADO',
              },
            ],
          };
        }
        if (sql.includes("mt.evento = 'RECEPCION'")) {
          expect(sql).toContain("mt.estado_nuevo = 'EN_REVISION'");
          return {
            rowCount: 1,
            rows: [
              {
                id_movimiento: MOV_REC_DESTINO_ID,
                secuencia: '5',
                fecha_hora: new Date('2026-12-03T22:22:57.280Z'),
                estado_anterior: 'DERIVADO',
                estado_nuevo: 'EN_REVISION',
                datos: {
                  acuse_codigo: 'ACUSE-INT-2026-4CC7B2B3',
                  movimiento_derivacion_id: MOV_DERIV_ID,
                  area_recepcion_id: 'a0000000-0000-0000-0000-000000000012',
                  area_recepcion_codigo: 'SEC_ACAD',
                  area_recepcion_nombre: 'Secretaría Académica',
                  receptor_nombre: 'Secretario Académico [LABORATORIO]',
                  receptor_cargo: '[LABORATORIO] Secretario Académico',
                  receptor_rol: 'Secretario Académico',
                },
                area_codigo: 'SEC_ACAD',
                area_nombre: 'Secretaría Académica',
              },
            ],
          };
        }
        if (sql.includes('FROM sigd_doc.documento_adjunto')) {
          return { rows: [] };
        }
        return { rows: [] };
      }),
    } as unknown as Pool;

    const resumen = await obtenerDerivacionEntranteResumen(pool, EXP_ID);
    expect(resumen).not.toBeNull();
    expect(resumen!.movimiento_derivacion_id).toBe(MOV_DERIV_ID);
    expect(resumen!.acuse_recepcion?.codigo_acuse).toBe('ACUSE-INT-2026-4CC7B2B3');
    expect(resumen!.acuse_recepcion?.movimiento_recepcion_id).toBe(MOV_REC_DESTINO_ID);
    expect(resumen!.proveido?.numero_documento).toBe('PROVEÍDO N.º 000001-2026-IESTP-SUIZA/MP');
  });

  it('ServicioTrazabilidadRutaDoc distingue recepción automática inicial vs recepción formal en área destinataria', async () => {
    const repo: RepositorioTrazabilidadRutaDoc = {
      existeExpediente: async () => true,
      listarEventosOrigen: async () => [],
      listar: async () => [
        {
          movimientoId: '78c7b668-b97d-4a3f-b1ff-f9c87d4498b9',
          secuencia: '2',
          fechaHora: '2026-12-03T22:21:34.168Z',
          estadoAnterior: 'REGISTRADO',
          evento: 'RECEPCION',
          estadoNuevo: 'RECEPCIONADO',
          usuarioOperadorId: '1',
          areaAnteriorId: null,
          areaDestinoId: null,
          areaDestinoNombre: 'Mesa de Partes',
          remitente: null,
          destinatario: null,
          proveido: null,
          datosAsociados: {},
          tipoActuacion: 'NORMAL',
          estadoRecepcion: 'RECIBIDO',
        },
        {
          movimientoId: MOV_REC_DESTINO_ID,
          secuencia: '5',
          fechaHora: '2026-12-03T22:22:57.280Z',
          estadoAnterior: 'DERIVADO',
          evento: 'RECEPCION',
          estadoNuevo: 'EN_REVISION',
          usuarioOperadorId: '2',
          areaAnteriorId: 'a0000000-0000-0000-0000-000000000010',
          areaDestinoId: 'a0000000-0000-0000-0000-000000000012',
          areaDestinoNombre: 'Secretaría Académica',
          acuseRecepcionCodigo: 'ACUSE-INT-2026-4CC7B2B3',
          remitente: null,
          destinatario: null,
          proveido: null,
          datosAsociados: {},
          tipoActuacion: 'NORMAL',
          estadoRecepcion: 'RECIBIDO',
        },
      ],
    };

    const traz = await new ServicioTrazabilidadRutaDoc(repo).obtener(EXP_ID, {
      id: 'efb49a5d-d0c2-4550-8029-7d3e9513fd9d',
      roles: ['SECRETARIO'],
      puedeVerExpediente: async () => true,
    });

    expect(traz.eventos?.[0].titulo).toBe('Recepción inicial en Mesa de Partes');
    expect(traz.eventos?.[0].detalle).toContain('Recepción automática inicial');
    expect(traz.eventos?.[1].titulo).toBe('Recepción formal en Secretaría Académica');
    expect(traz.eventos?.[1].detalle).toContain('ACUSE-INT-2026-4CC7B2B3');
  });
});
