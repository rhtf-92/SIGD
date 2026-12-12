import { describe, expect, it, vi } from 'vitest';
import {
  cerrarConocimientoEntrega,
  cerrarComunicacionInstitucional,
  consultarItemsConAtencion,
  registrarAtencionEntrega,
  registrarConformidadSolicitante,
} from '../../../../src/domains/docucore/comunicacionAtencionCierre.service.js';
import type { ActorResueltoEnriquecido } from '../../../../src/domains/docucore/comunicacionEnvio.service.js';

function crearActor(
  overrides?: Partial<ActorResueltoEnriquecido['actor']> & { nombreCompleto?: string; areaNombre?: string },
): ActorResueltoEnriquecido {
  const { nombreCompleto, areaNombre, ...actorPatch } = overrides ?? {};
  return {
    actor: {
      usuarioId: '11111111-1111-4111-8111-111111111111',
      contextoId: 'ctx-1',
      contextoEsPersonal: false,
      contextoRevocado: false,
      requiereSeleccionContexto: false,
      roles: ['SECRETARIO'],
      capacidades: [],
      permisos: [],
      areaActivaId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      areaActivaCodigo: 'ABAST',
      cargoCodigo: 'RESP_ABAST',
      cargoNombre: 'Responsable de Abastecimiento',
      tieneAsignacionVigenteEnArea: true,
      esTitularArea: false,
      esEncargadoArea: false,
      tieneDelegacionVigente: false,
      esCuentaTemporalFirmaDemo: false,
      ...actorPatch,
    },
    nombreCompleto: nombreCompleto ?? 'DEMO Responsable Abastecimiento',
    areaNombre: areaNombre ?? 'Abastecimiento',
    institucionId: '99999999-9999-4999-8999-999999999999',
  };
}

describe('IMP-05 Etapa 5F — Atención de solicitudes, control de cantidades, conformidad y cierre', () => {
  const comunicacionId = '33333333-3333-4333-8333-333333333333';
  const entregaId = '22222222-2222-4222-8222-222222222222';
  const documentoId = '44444444-4444-4444-8444-444444444444';
  const itemIdBidon = '55555555-5555-4555-8555-555555555555';
  const areaAbastId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const areaDsiId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const areaTiId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const usuarioDsiId = '77777777-7777-4777-8777-777777777777';
  const usuarioAbastId = '11111111-1111-4111-8111-111111111111';

  // --------------------------------------------------------------------------
  // 1. ATENCIÓN Y CONTROL DE CANTIDADES (ABASTECIMIENTO)
  // --------------------------------------------------------------------------

  it('rechaza atención si el actor pertenece a otra dependencia (aislamiento institucional)', async () => {
    const actorTi = crearActor({
      usuarioId: '88888888-8888-4888-8888-888888888888',
      areaActivaId: areaTiId,
      areaActivaCodigo: 'TI',
    });

    const poolMock = {
      connect: vi.fn(async () => ({
        query: vi.fn(async (sql: string) => {
          if (sql === 'BEGIN' || sql === 'ROLLBACK') return {};
          if (sql.includes('FROM sigd_doc.comunicacion_destinatario cd')) {
            return {
              rows: [{
                entrega_id: entregaId,
                comunicacion_id: comunicacionId,
                area_destino_id: areaAbastId,
                area_destino_codigo: 'ABAST',
                usuario_destino_id: null,
                es_envio_nominado: false,
                rol_destinatario: 'PRINCIPAL',
                finalidad: 'PARA_ATENCION',
                requiere_respuesta_documental: false,
                requiere_conformidad_remitente: true,
                estado_destinatario: 'RECEPCION_CONFIRMADA',
                resultado_atencion: 'PENDIENTE',
                version_concurrencia: 1,
                documento_id: documentoId,
                version_documento: 1,
                area_emisora_id: areaDsiId,
                tipo_respaldo_emision: 'CONFIRMACION_AUTENTICADA',
                estado_comunicacion: 'EN_CURSO',
                tipo_codigo: 'REQUERIMIENTO_MATERIALES',
              }],
            };
          }
          return { rows: [] };
        }),
        release: vi.fn(),
      })),
    };

    await expect(
      registrarAtencionEntrega(
        poolMock as any,
        entregaId,
        { detalle: 'Intento de atención desde TI', items: [] },
        actorTi,
      ),
    ).rejects.toThrow('No tiene facultades para registrar la atención de una comunicación dirigida a otra dependencia.');
  });

  it('rechaza atención sobre entrega en rol COPIA', async () => {
    const actorAbast = crearActor();

    const poolMock = {
      connect: vi.fn(async () => ({
        query: vi.fn(async (sql: string) => {
          if (sql === 'BEGIN' || sql === 'ROLLBACK') return {};
          if (sql.includes('FROM sigd_doc.comunicacion_destinatario cd')) {
            return {
              rows: [{
                entrega_id: entregaId,
                comunicacion_id: comunicacionId,
                area_destino_id: areaAbastId,
                area_destino_codigo: 'ABAST',
                usuario_destino_id: null,
                es_envio_nominado: false,
                rol_destinatario: 'COPIA',
                finalidad: 'PARA_CONOCIMIENTO',
                requiere_respuesta_documental: false,
                requiere_conformidad_remitente: false,
                estado_destinatario: 'RECEPCION_CONFIRMADA',
                resultado_atencion: 'NO_APLICA',
                version_concurrencia: 1,
                documento_id: documentoId,
                version_documento: 1,
                area_emisora_id: areaDsiId,
                tipo_respaldo_emision: 'CONFIRMACION_AUTENTICADA',
                estado_comunicacion: 'EN_CURSO',
                tipo_codigo: 'REQUERIMIENTO_MATERIALES',
              }],
            };
          }
          return { rows: [] };
        }),
        release: vi.fn(),
      })),
    };

    await expect(
      registrarAtencionEntrega(
        poolMock as any,
        entregaId,
        { detalle: 'Intento de atención en copia', items: [] },
        actorAbast,
      ),
    ).rejects.toThrow('Los destinatarios en copia no pueden realizar actuaciones materiales de atención ni entregas.');
  });

  it('rechaza sobreentrega sin justificación formal extraordinaria (solicitados: 2, atendidos: 3)', async () => {
    const actorAbast = crearActor();

    const poolMock = {
      connect: vi.fn(async () => ({
        query: vi.fn(async (sql: string) => {
          if (sql === 'BEGIN' || sql === 'ROLLBACK') return {};
          if (sql.includes('FROM sigd_doc.comunicacion_destinatario cd')) {
            return {
              rows: [{
                entrega_id: entregaId,
                comunicacion_id: comunicacionId,
                area_destino_id: areaAbastId,
                area_destino_codigo: 'ABAST',
                usuario_destino_id: null,
                es_envio_nominado: false,
                rol_destinatario: 'PRINCIPAL',
                finalidad: 'PARA_ATENCION',
                requiere_respuesta_documental: false,
                requiere_conformidad_remitente: true,
                estado_destinatario: 'RECEPCION_CONFIRMADA',
                resultado_atencion: 'PENDIENTE',
                version_concurrencia: 1,
                documento_id: documentoId,
                version_documento: 1,
                area_emisora_id: areaDsiId,
                tipo_respaldo_emision: 'CONFIRMACION_AUTENTICADA',
                estado_comunicacion: 'EN_CURSO',
                tipo_codigo: 'REQUERIMIENTO_MATERIALES',
              }],
            };
          }
          if (sql.includes('FROM sigd_doc.documento_item_solicitud')) {
            return {
              rows: [{
                item_id: itemIdBidon,
                numero_item: 1,
                descripcion: 'Bidón de agua de mesa de 20 litros',
                unidad_medida: 'Unidad',
                cantidad_solicitada: '2.000',
              }],
            };
          }
          if (sql.includes('FROM sigd_doc.comunicacion_item_atencion')) {
            return { rows: [{ acumulado: '0' }] };
          }
          return { rows: [] };
        }),
        release: vi.fn(),
      })),
    };

    await expect(
      registrarAtencionEntrega(
        poolMock as any,
        entregaId,
        {
          detalle: 'Entrega en almacén central',
          items: [{ itemId: itemIdBidon, cantidadAtendida: 3 }],
        },
        actorAbast,
      ),
    ).rejects.toThrow('La cantidad atendida acumulada supera la cantidad solicitada en el pedido original.');
  });

  it('registra entrega parcial (1 de 2 bidones) -> ATENCION_PARCIAL con saldo pendiente 1', async () => {
    const actorAbast = crearActor();

    const poolMock = {
      connect: vi.fn(async () => ({
        query: vi.fn(async (sql: string, params?: any[]) => {
          if (sql === 'BEGIN' || sql === 'COMMIT') return {};
          if (sql.includes('FROM sigd_doc.comunicacion_destinatario cd')) {
            return {
              rows: [{
                entrega_id: entregaId,
                comunicacion_id: comunicacionId,
                area_destino_id: areaAbastId,
                area_destino_codigo: 'ABAST',
                usuario_destino_id: null,
                es_envio_nominado: false,
                rol_destinatario: 'PRINCIPAL',
                finalidad: 'PARA_ATENCION',
                requiere_respuesta_documental: false,
                requiere_conformidad_remitente: true,
                estado_destinatario: 'RECEPCION_CONFIRMADA',
                resultado_atencion: 'PENDIENTE',
                version_concurrencia: 1,
                documento_id: documentoId,
                version_documento: 1,
                area_emisora_id: areaDsiId,
                tipo_respaldo_emision: 'CONFIRMACION_AUTENTICADA',
                estado_comunicacion: 'EN_CURSO',
                tipo_codigo: 'REQUERIMIENTO_MATERIALES',
              }],
            };
          }
          if (sql.includes('FROM sigd_doc.documento_item_solicitud')) {
            return {
              rows: [{
                item_id: itemIdBidon,
                numero_item: 1,
                descripcion: 'Bidón de agua de mesa de 20 litros',
                unidad_medida: 'Unidad',
                cantidad_solicitada: '2.000',
              }],
            };
          }
          if (sql.includes('FROM sigd_doc.comunicacion_item_atencion')) {
            return { rows: [{ acumulado: '0' }] };
          }
          if (sql.includes('INSERT INTO sigd_doc.comunicacion_actuacion')) {
            return { rows: [{ actuacion_id: 'act-1', creado_en: new Date() }] };
          }
          if (sql.includes('SELECT rol_destinatario, estado_destinatario')) {
            return {
              rows: [{
                rol_destinatario: 'PRINCIPAL',
                estado_destinatario: 'ATENCION_PARCIAL',
                resultado_atencion: 'PARCIAL',
              }],
            };
          }
          return { rows: [] };
        }),
        release: vi.fn(),
      })),
    };

    const res = await registrarAtencionEntrega(
      poolMock as any,
      entregaId,
      {
        detalle: 'Primera entrega de un bidón en almacén central',
        items: [{ itemId: itemIdBidon, cantidadAtendida: 1 }],
      },
      actorAbast,
    );

    expect(res.estadoDestinatario).toBe('ATENCION_PARCIAL');
    expect(res.resultadoAtencion).toBe('PARCIAL');
    expect(res.itemsAtendidos[0].cantidadAtendida).toBe(1);
    expect(res.itemsAtendidos[0].cantidadPendiente).toBe(1);
    expect(res.itemsAtendidos[0].resultadoItem).toBe('ATENDIDO_PARCIAL');
  });

  it('registra segunda entrega (segundo bidón) -> RESPONDIDO (pendiente de conformidad del solicitante)', async () => {
    const actorAbast = crearActor();

    const poolMock = {
      connect: vi.fn(async () => ({
        query: vi.fn(async (sql: string, params?: any[]) => {
          if (sql === 'BEGIN' || sql === 'COMMIT') return {};
          if (sql.includes('FROM sigd_doc.comunicacion_destinatario cd')) {
            return {
              rows: [{
                entrega_id: entregaId,
                comunicacion_id: comunicacionId,
                area_destino_id: areaAbastId,
                area_destino_codigo: 'ABAST',
                usuario_destino_id: null,
                es_envio_nominado: false,
                rol_destinatario: 'PRINCIPAL',
                finalidad: 'PARA_ATENCION',
                requiere_respuesta_documental: false,
                requiere_conformidad_remitente: true,
                estado_destinatario: 'ATENCION_PARCIAL',
                resultado_atencion: 'PARCIAL',
                version_concurrencia: 2,
                documento_id: documentoId,
                version_documento: 1,
                area_emisora_id: areaDsiId,
                tipo_respaldo_emision: 'CONFIRMACION_AUTENTICADA',
                estado_comunicacion: 'ATENDIDA_PARCIALMENTE',
                tipo_codigo: 'REQUERIMIENTO_MATERIALES',
              }],
            };
          }
          if (sql.includes('FROM sigd_doc.documento_item_solicitud')) {
            return {
              rows: [{
                item_id: itemIdBidon,
                numero_item: 1,
                descripcion: 'Bidón de agua de mesa de 20 litros',
                unidad_medida: 'Unidad',
                cantidad_solicitada: '2.000',
              }],
            };
          }
          if (sql.includes('FROM sigd_doc.comunicacion_item_atencion')) {
            // Ya se entregó 1 previamente
            return { rows: [{ acumulado: '1.000' }] };
          }
          if (sql.includes('INSERT INTO sigd_doc.comunicacion_actuacion')) {
            return { rows: [{ actuacion_id: 'act-2', creado_en: new Date() }] };
          }
          if (sql.includes('SELECT rol_destinatario, estado_destinatario')) {
            return {
              rows: [{
                rol_destinatario: 'PRINCIPAL',
                estado_destinatario: 'RESPONDIDO',
                resultado_atencion: 'FAVORABLE',
              }],
            };
          }
          return { rows: [] };
        }),
        release: vi.fn(),
      })),
    };

    const res = await registrarAtencionEntrega(
      poolMock as any,
      entregaId,
      {
        detalle: 'Segunda entrega de un bidón. Atención completa de los dos bidones.',
        items: [{ itemId: itemIdBidon, cantidadAtendida: 1 }],
      },
      actorAbast,
    );

    expect(res.estadoDestinatario).toBe('RESPONDIDO');
    expect(res.resultadoAtencion).toBe('FAVORABLE');
    expect(res.itemsAtendidos[0].cantidadAtendida).toBe(1);
    expect(res.itemsAtendidos[0].cantidadPendiente).toBe(0);
    expect(res.itemsAtendidos[0].resultadoItem).toBe('ATENDIDO_TOTAL');
  });

  // --------------------------------------------------------------------------
  // 2. CONFORMIDAD DEL SOLICITANTE (DSI CONFIRMA; ABASTECIMIENTO BLOQUEADO)
  // --------------------------------------------------------------------------

  it('bloquea a Abastecimiento si intenta confirmar conformidad en nombre de DSI (403 Forbidden)', async () => {
    const actorAbast = crearActor(); // Área activa ABAST

    const poolMock = {
      connect: vi.fn(async () => ({
        query: vi.fn(async (sql: string) => {
          if (sql === 'BEGIN' || sql === 'ROLLBACK') return {};
          if (sql.includes('FROM sigd_doc.comunicacion_destinatario cd')) {
            return {
              rows: [{
                entrega_id: entregaId,
                comunicacion_id: comunicacionId,
                estado_destinatario: 'RESPONDIDO',
                resultado_atencion: 'FAVORABLE',
                version_concurrencia: 3,
                area_destino_id: areaAbastId,
                area_emisora_id: areaDsiId,
                enviado_por_usuario_id: usuarioDsiId,
                creado_por: usuarioDsiId,
                estado_comunicacion: 'ATENDIDA_PARCIALMENTE',
              }],
            };
          }
          return { rows: [] };
        }),
        release: vi.fn(),
      })),
    };

    await expect(
      registrarConformidadSolicitante(
        poolMock as any,
        entregaId,
        { tipoConformidad: 'CONFORME' },
        actorAbast,
      ),
    ).rejects.toThrow('Solo la dependencia solicitante o emisora original puede otorgar conformidad a la atención recibida.');
  });

  it('permite a DSI confirmar conformidad -> ATENDIDO_CONFORME y estado comunicación ATENDIDA', async () => {
    const actorDsi = crearActor({
      usuarioId: usuarioDsiId,
      areaActivaId: areaDsiId,
      areaActivaCodigo: 'COORD_DSI',
      cargoCodigo: 'SECRETARIO',
      cargoNombre: 'Secretaria de Apoyo',
    });

    const poolMock = {
      connect: vi.fn(async () => ({
        query: vi.fn(async (sql: string) => {
          if (sql === 'BEGIN' || sql === 'COMMIT') return {};
          if (sql.includes('FROM sigd_doc.comunicacion_destinatario cd')) {
            return {
              rows: [{
                entrega_id: entregaId,
                comunicacion_id: comunicacionId,
                estado_destinatario: 'RESPONDIDO',
                resultado_atencion: 'FAVORABLE',
                version_concurrencia: 3,
                area_destino_id: areaAbastId,
                area_emisora_id: areaDsiId,
                enviado_por_usuario_id: usuarioDsiId,
                creado_por: usuarioDsiId,
                estado_comunicacion: 'ATENDIDA_PARCIALMENTE',
              }],
            };
          }
          if (sql.includes('INSERT INTO sigd_doc.comunicacion_actuacion')) {
            return { rows: [{ actuacion_id: 'act-conf-1', creado_en: new Date() }] };
          }
          if (sql.includes('SELECT rol_destinatario, estado_destinatario')) {
            return {
              rows: [{
                rol_destinatario: 'PRINCIPAL',
                estado_destinatario: 'ATENDIDO_CONFORME',
                resultado_atencion: 'FAVORABLE',
              }],
            };
          }
          return { rows: [] };
        }),
        release: vi.fn(),
      })),
    };

    const res = await registrarConformidadSolicitante(
      poolMock as any,
      entregaId,
      { tipoConformidad: 'CONFORME', observaciones: 'Recepción conforme de los 2 bidones' },
      actorDsi,
    );

    expect(res.estadoDestinatario).toBe('ATENDIDO_CONFORME');
    expect(res.resultadoAtencion).toBe('FAVORABLE');
    expect(res.conformidad).toBe('CONFORME');
  });

  it('permite a DSI registrar no conformidad con observaciones -> regresa a EN_ATENCION', async () => {
    const actorDsi = crearActor({
      usuarioId: usuarioDsiId,
      areaActivaId: areaDsiId,
      areaActivaCodigo: 'COORD_DSI',
    });

    const poolMock = {
      connect: vi.fn(async () => ({
        query: vi.fn(async (sql: string) => {
          if (sql === 'BEGIN' || sql === 'COMMIT') return {};
          if (sql.includes('FROM sigd_doc.comunicacion_destinatario cd')) {
            return {
              rows: [{
                entrega_id: entregaId,
                comunicacion_id: comunicacionId,
                estado_destinatario: 'RESPONDIDO',
                resultado_atencion: 'FAVORABLE',
                version_concurrencia: 3,
                area_destino_id: areaAbastId,
                area_emisora_id: areaDsiId,
                enviado_por_usuario_id: usuarioDsiId,
                creado_por: usuarioDsiId,
                estado_comunicacion: 'ATENDIDA_PARCIALMENTE',
              }],
            };
          }
          if (sql.includes('INSERT INTO sigd_doc.comunicacion_actuacion')) {
            return { rows: [{ actuacion_id: 'act-noconf-1', creado_en: new Date() }] };
          }
          if (sql.includes('SELECT rol_destinatario, estado_destinatario')) {
            return {
              rows: [{
                rol_destinatario: 'PRINCIPAL',
                estado_destinatario: 'EN_ATENCION',
                resultado_atencion: 'PARCIAL',
              }],
            };
          }
          return { rows: [] };
        }),
        release: vi.fn(),
      })),
    };

    const res = await registrarConformidadSolicitante(
      poolMock as any,
      entregaId,
      { tipoConformidad: 'NO_CONFORME', observaciones: 'El precinto del segundo bidón se encuentra roto. Requiere cambio.' },
      actorDsi,
    );

    expect(res.estadoDestinatario).toBe('EN_ATENCION');
    expect(res.conformidad).toBe('NO_CONFORME');
  });

  // --------------------------------------------------------------------------
  // 3. CIERRE FORMAL Y RECHAZO DE CIERRE PREMATURO
  // --------------------------------------------------------------------------

  it('bloquea cierre prematuro cuando existen entregas principales en trámite', async () => {
    const actorDsi = crearActor({
      usuarioId: usuarioDsiId,
      areaActivaId: areaDsiId,
      areaActivaCodigo: 'COORD_DSI',
    });

    const poolMock = {
      connect: vi.fn(async () => ({
        query: vi.fn(async (sql: string) => {
          if (sql === 'BEGIN' || sql === 'ROLLBACK') return {};
          if (sql.includes('FROM sigd_doc.comunicacion_institucional ci')) {
            return {
              rows: [{
                comunicacion_id: comunicacionId,
                estado_comunicacion: 'EN_CURSO',
                area_emisora_id: areaDsiId,
                enviado_por_usuario_id: usuarioDsiId,
                creado_por: usuarioDsiId,
                documento_id: documentoId,
                version_documento: 1,
              }],
            };
          }
          if (sql.includes('FROM sigd_doc.comunicacion_destinatario')) {
            return {
              rows: [{
                entrega_id: entregaId,
                rol_destinatario: 'PRINCIPAL',
                estado_destinatario: 'ATENCION_PARCIAL', // Aún no concluido
                area_destino_codigo: 'ABAST',
                requiere_conformidad_remitente: true,
              }],
            };
          }
          return { rows: [] };
        }),
        release: vi.fn(),
      })),
    };

    await expect(
      cerrarComunicacionInstitucional(
        poolMock as any,
        comunicacionId,
        { motivo: 'Intento de cierre prematuro' },
        actorDsi,
      ),
    ).rejects.toThrow('No es posible finalizar la comunicación institucional mientras existan entregas principales en trámite o pendientes de conformidad.');
  });

  it('permite a DSI finalizar formalmente la comunicación cuando las entregas concluyeron', async () => {
    const actorDsi = crearActor({
      usuarioId: usuarioDsiId,
      areaActivaId: areaDsiId,
      areaActivaCodigo: 'COORD_DSI',
    });

    const poolMock = {
      connect: vi.fn(async () => ({
        query: vi.fn(async (sql: string) => {
          if (sql === 'BEGIN' || sql === 'COMMIT') return {};
          if (sql.includes('FROM sigd_doc.comunicacion_institucional ci')) {
            return {
              rows: [{
                comunicacion_id: comunicacionId,
                estado_comunicacion: 'ATENDIDA',
                area_emisora_id: areaDsiId,
                enviado_por_usuario_id: usuarioDsiId,
                creado_por: usuarioDsiId,
                documento_id: documentoId,
                version_documento: 1,
              }],
            };
          }
          if (sql.includes('FROM sigd_doc.comunicacion_destinatario')) {
            return {
              rows: [{
                entrega_id: entregaId,
                rol_destinatario: 'PRINCIPAL',
                estado_destinatario: 'ATENDIDO_CONFORME', // Concluido
                area_destino_codigo: 'ABAST',
                requiere_conformidad_remitente: true,
              }],
            };
          }
          if (sql.includes('FROM sigd_doc.documento_item_solicitud')) {
            // Cero ítems pendientes
            return { rows: [] };
          }
          if (sql.includes('INSERT INTO sigd_doc.comunicacion_actuacion')) {
            return { rows: [{ actuacion_id: 'act-fin-1', creado_en: new Date() }] };
          }
          return { rows: [] };
        }),
        release: vi.fn(),
      })),
    };

    const res = await cerrarComunicacionInstitucional(
      poolMock as any,
      comunicacionId,
      { motivo: 'Atención material y conformidad completas' },
      actorDsi,
    );

    expect(res.estadoComunicacion).toBe('FINALIZADA');
    expect(res.actuacionId).toBe('act-fin-1');
  });

  it('permite a entrega en COPIA cerrar conocimiento independientemente de la entrega principal', async () => {
    const entregaCopiaId = '99999999-8888-4444-8888-111111111111';
    const actorAdm = crearActor({
      areaActivaId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      areaActivaCodigo: 'ADM',
      cargoCodigo: 'JEFE_ADM',
    });

    const poolMock = {
      connect: vi.fn(async () => ({
        query: vi.fn(async (sql: string) => {
          if (sql === 'BEGIN' || sql === 'COMMIT') return {};
          if (sql.includes('FROM sigd_doc.comunicacion_destinatario cd')) {
            return {
              rows: [{
                entrega_id: entregaCopiaId,
                comunicacion_id: comunicacionId,
                area_destino_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
                usuario_destino_id: null,
                es_envio_nominado: false,
                rol_destinatario: 'COPIA',
                finalidad: 'PARA_CONOCIMIENTO',
                estado_destinatario: 'RECEPCION_CONFIRMADA',
                version_concurrencia: 1,
              }],
            };
          }
          if (sql.includes('INSERT INTO sigd_doc.comunicacion_actuacion')) {
            return { rows: [{ actuacion_id: 'act-conoc-1' }] };
          }
          return { rows: [] };
        }),
        release: vi.fn(),
      })),
    };

    const res = await cerrarConocimientoEntrega(
      poolMock as any,
      entregaCopiaId,
      { observacion: 'Toma de conocimiento institucional por Unidad de Administración' },
      actorAdm,
    );

    expect(res.estadoDestinatario).toBe('CERRADO_CONOCIMIENTO');
    expect(res.actuacionId).toBe('act-conoc-1');
  });
});
