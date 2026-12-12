import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  confirmarRecepcionEntrega,
  listarBandejaEnviados,
  listarBandejaRecibidos,
  obtenerPdfDocumentoComunicacion,
  registrarLecturaEntrega,
} from '../../../../src/domains/docucore/comunicacionRecepcion.service.js';
import type { ActorResueltoEnriquecido } from '../../../../src/domains/docucore/comunicacionEnvio.service.js';
import type { AlmacenAdjuntosS3Adapter } from '../../../../src/domains/docucore/documentoAdjuntos.service.js';

function crearActor(overrides?: Partial<ActorResueltoEnriquecido['actor']> & { nombreCompleto?: string; areaNombre?: string }): ActorResueltoEnriquecido {
  const { nombreCompleto, areaNombre, ...actorPatch } = overrides ?? {};
  return {
    actor: {
      usuarioId: '11111111-1111-4111-8111-111111111111',
      contextoId: 'ctx-1',
      contextoEsPersonal: false,
      contextoRevocado: false,
      requiereSeleccionContexto: false,
      roles: [],
      capacidades: ['GESTOR_APOYO_AREA'],
      permisos: [],
      areaActivaId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      areaActivaCodigo: 'ABAST',
      cargoCodigo: 'SECRETARIA_APOYO',
      cargoNombre: 'Asistente Administrativo de Abastecimiento',
      tieneAsignacionVigenteEnArea: true,
      esTitularArea: false,
      esEncargadoArea: false,
      tieneDelegacionVigente: false,
      esCuentaTemporalFirmaDemo: false,
      ...actorPatch,
    },
    nombreCompleto: nombreCompleto ?? 'Rosa Mendoza',
    areaNombre: areaNombre ?? 'Abastecimiento',
    institucionId: '99999999-9999-4999-8999-999999999999',
  };
}

describe('IMP-05 Etapa 5D — Recepción efectiva, aislamiento y bandejas reales', () => {
  const entregaId = '22222222-2222-4222-8222-222222222222';
  const comunicacionId = '33333333-3333-4333-8333-333333333333';
  const documentoId = '44444444-4444-4444-8444-444444444444';
  const areaEmisoraId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const areaDestinoId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

  it('lista bandeja Recibidos real diferenciando pendiente lectura, leído, pendiente confirmación, recepción confirmada y pendiente de atención', async () => {
    const dbMock = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('COUNT(*) FILTER')) {
          return {
            rows: [{
              total: '2',
              pendiente_lectura: '1',
              leidos_pendiente_confirmar: '0',
              pendiente_confirmacion: '1',
              recepcion_confirmada: '1',
              pendiente_atencion: '1',
              en_copia_informativa: '1',
            }],
          };
        }
        if (sql.includes('COUNT(*)::text AS total')) {
          return { rows: [{ total: '2' }] };
        }
        return {
          rows: [
            {
              entrega_id: entregaId,
              comunicacion_id: comunicacionId,
              documento_id: documentoId,
              version_documento: 1,
              tipo_codigo: 'REQUERIMIENTO_MATERIALES',
              numero_oficial: null,
              asunto_snapshot: 'Requerimiento de bidones y papel A4',
              cut_referencia: null,
              expediente_id: null,
              area_emisora_id: areaEmisoraId,
              area_emisora_codigo: 'COORD_DSI',
              area_emisora_nombre_snapshot: 'Coordinación DSI',
              enviado_por_usuario_id: '77777777-7777-4777-8777-777777777777',
              enviado_por_nombre_snapshot: 'Liz Jacobo',
              enviado_por_cargo_snapshot: 'Coordinadora DSI',
              enviado_en: new Date('2026-11-29T15:00:00Z'),
              area_destino_id: areaDestinoId,
              area_destino_codigo: 'ABAST',
              area_destino_nombre_snapshot: 'Abastecimiento',
              usuario_destino_id: null,
              usuario_destino_nombre_snapshot: null,
              es_envio_nominado: false,
              rol_destinatario: 'PRINCIPAL',
              finalidad: 'PARA_ATENCION',
              estado_destinatario: 'ENTREGADO',
              estado_comunicacion: 'ENVIADA',
              fecha_limite: null,
              leido_en: null,
              leido_por_nombre: null,
              recibido_en: null,
              recibido_por_usuario_id: null,
              recibido_por_nombre_snapshot: null,
              recibido_por_cargo_snapshot: null,
              version_concurrencia: 1,
              cantidad_adjuntos: '1',
              cantidad_items: '3',
              tiene_pdf_disponible: true,
              sha256_documento: 'a'.repeat(64),
              es_demostracion_academica: true,
              emision_oficial: false,
              tipo_respaldo_emision: 'CONFIRMACION_AUTENTICADA',
              observacion_envio: 'Atender a la brevedad',
            },
            {
              entrega_id: '22222222-2222-4222-8222-222222222229',
              comunicacion_id: '33333333-3333-4333-8333-333333333339',
              documento_id: '44444444-4444-4444-8444-444444444449',
              version_documento: 1,
              tipo_codigo: 'MEMORANDUM',
              numero_oficial: 'MEM-2099-DG-0001',
              asunto_snapshot: 'Circular en copia',
              cut_referencia: null,
              expediente_id: null,
              area_emisora_id: areaEmisoraId,
              area_emisora_codigo: 'DG',
              area_emisora_nombre_snapshot: 'Dirección General',
              enviado_por_usuario_id: '77777777-7777-4777-8777-777777777777',
              enviado_por_nombre_snapshot: 'Director General',
              enviado_por_cargo_snapshot: 'Director',
              enviado_en: new Date('2026-11-29T14:00:00Z'),
              area_destino_id: areaDestinoId,
              area_destino_codigo: 'ABAST',
              area_destino_nombre_snapshot: 'Abastecimiento',
              usuario_destino_id: null,
              usuario_destino_nombre_snapshot: null,
              es_envio_nominado: false,
              rol_destinatario: 'COPIA',
              finalidad: 'PARA_CONOCIMIENTO',
              estado_destinatario: 'RECEPCION_CONFIRMADA',
              estado_comunicacion: 'EN_CURSO',
              fecha_limite: null,
              leido_en: new Date('2026-11-29T14:05:00Z'),
              leido_por_nombre: 'Rosa Mendoza',
              recibido_en: new Date('2026-11-29T14:06:00Z'),
              recibido_por_usuario_id: '11111111-1111-4111-8111-111111111111',
              recibido_por_nombre_snapshot: 'Rosa Mendoza',
              recibido_por_cargo_snapshot: 'Asistente Administrativo',
              version_concurrencia: 2,
              cantidad_adjuntos: '0',
              cantidad_items: '0',
              tiene_pdf_disponible: true,
              sha256_documento: 'b'.repeat(64),
              es_demostracion_academica: true,
              emision_oficial: false,
              tipo_respaldo_emision: 'FIRMA_DIGITAL_DNIE_DEMO',
              observacion_envio: null,
            },
          ],
        };
      }),
    };

    const res = await listarBandejaRecibidos(dbMock as never, {}, crearActor());
    expect(res.contadores.pendienteLectura).toBe(1);
    expect(res.contadores.pendienteConfirmacion).toBe(1);
    expect(res.contadores.recepcionConfirmada).toBe(1);
    expect(res.contadores.pendienteAtencion).toBe(1);
    expect(res.recibidos[0].accionesPermitidas.confirmarRecepcion).toBe(true);
    expect(res.recibidos[0].pendienteLectura).toBe(true);
    expect(res.recibidos[1].recepcionConfirmada).toBe(true);
    expect(res.recibidos[1].pendienteAtencion).toBe(false);
    expect(res.recibidos[1].accionesPermitidas.confirmarRecepcion).toBe(false);
  });

  it('lista bandeja Enviados con seguimiento independiente de cada destinatario principal y en copia', async () => {
    const dbMock = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('pendientes_recepcion')) {
          return { rows: [{ total: '1', pendientes_recepcion: '1', en_curso: '1', finalizadas: '0' }] };
        }
        if (sql.includes('COUNT(*)::text AS total')) {
          return { rows: [{ total: '1' }] };
        }
        if (sql.includes('FROM sigd_doc.comunicacion_destinatario')) {
          return {
            rows: [
              {
                comunicacion_id: comunicacionId,
                entrega_id: entregaId,
                area_destino_id: areaDestinoId,
                area_destino_codigo: 'ABAST',
                area_destino_nombre_snapshot: 'Abastecimiento',
                usuario_destino_id: null,
                usuario_destino_nombre_snapshot: null,
                usuario_destino_cargo_snapshot: null,
                es_envio_nominado: false,
                rol_destinatario: 'PRINCIPAL',
                finalidad: 'PARA_ATENCION',
                estado_destinatario: 'RECEPCION_CONFIRMADA',
                fecha_limite: null,
                leido_en: new Date('2026-11-29T15:10:00Z'),
                recibido_en: new Date('2026-11-29T15:11:00Z'),
                recibido_por_nombre_snapshot: 'Rosa Mendoza',
                recibido_por_cargo_snapshot: 'Asistente Administrativo',
                creado_en: new Date('2026-11-29T15:00:00Z'),
              },
              {
                comunicacion_id: comunicacionId,
                entrega_id: '22222222-2222-4222-8222-222222222233',
                area_destino_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
                area_destino_codigo: 'DG',
                area_destino_nombre_snapshot: 'Dirección General',
                usuario_destino_id: null,
                usuario_destino_nombre_snapshot: null,
                usuario_destino_cargo_snapshot: null,
                es_envio_nominado: false,
                rol_destinatario: 'COPIA',
                finalidad: 'PARA_CONOCIMIENTO',
                estado_destinatario: 'ENTREGADO',
                fecha_limite: null,
                leido_en: null,
                recibido_en: null,
                recibido_por_nombre_snapshot: null,
                recibido_por_cargo_snapshot: null,
                creado_en: new Date('2026-11-29T15:00:00Z'),
              },
            ],
          };
        }
        return {
          rows: [{
            comunicacion_id: comunicacionId,
            documento_id: documentoId,
            version_documento: 1,
            tipo_codigo: 'REQUERIMIENTO_MATERIALES',
            numero_oficial: null,
            area_emisora_id: areaEmisoraId,
            area_emisora_codigo: 'COORD_DSI',
            area_emisora_nombre_snapshot: 'Coordinación DSI',
            enviado_por_usuario_id: '77777777-7777-4777-8777-777777777777',
            enviado_por_nombre_snapshot: 'Liz Jacobo',
            enviado_por_cargo_snapshot: 'Coordinadora DSI',
            nivel_actuacion: 'OPERATIVO',
            tipo_respaldo_emision: 'CONFIRMACION_AUTENTICADA',
            expediente_id: null,
            cut_referencia: null,
            asunto_snapshot: 'Requerimiento DSI',
            estado_comunicacion: 'EN_CURSO',
            es_demostracion_academica: true,
            emision_oficial: false,
            observacion_envio: null,
            enviado_en: new Date('2026-11-29T15:00:00Z'),
            cantidad_adjuntos: '1',
            cantidad_items: '3',
            tiene_pdf_disponible: true,
          }],
        };
      }),
    };

    const res = await listarBandejaEnviados(
      dbMock as never,
      {},
      crearActor({ areaActivaId: areaEmisoraId, areaActivaCodigo: 'COORD_DSI', areaNombre: 'Coordinación DSI' }),
    );
    expect(res.enviados).toHaveLength(1);
    expect(res.enviados[0].resumenSeguimiento.recepcionesConfirmadas).toBe(1);
    expect(res.enviados[0].resumenSeguimiento.pendientesLectura).toBe(1);
    expect(res.enviados[0].entregas).toHaveLength(2);
    expect(res.enviados[0].entregas[0].recepcionConfirmada).toBe(true);
    expect(res.enviados[0].entregas[1].pendienteLectura).toBe(true);
  });

  it('permite confirmar recepción a personal operativo autorizado, garantiza idempotencia y rechaza duplicados y usuarios ajenos', async () => {
    const actuacionesInsertadas: Array<Record<string, unknown>> = [];
    let estadoDest: 'ENTREGADO' | 'RECEPCION_CONFIRMADA' = 'ENTREGADO';
    let recibidoEn: Date | null = null;
    let idempotencyGuardado: string | null = null;

    const clientMock = {
      query: vi.fn(async (sql: string, params?: unknown[]) => {
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
        if (sql.includes('FOR UPDATE OF cd, ci')) {
          return {
            rows: [{
              entrega_id: entregaId,
              comunicacion_id: comunicacionId,
              documento_id: documentoId,
              tipo_codigo: 'REQUERIMIENTO_MATERIALES',
              area_emisora_id: areaEmisoraId,
              enviado_por_usuario_id: '77777777-7777-4777-8777-777777777777',
              creado_por: '77777777-7777-4777-8777-777777777777',
              tipo_respaldo_emision: 'CONFIRMACION_AUTENTICADA',
              estado_comunicacion: 'ENVIADA',
              area_destino_id: areaDestinoId,
              area_destino_codigo: 'ABAST',
              area_destino_nombre_snapshot: 'Abastecimiento',
              usuario_destino_id: null,
              es_envio_nominado: false,
              rol_destinatario: 'PRINCIPAL',
              finalidad: 'PARA_ATENCION',
              requiere_respuesta_documental: false,
              requiere_conformidad_remitente: true,
              estado_destinatario: estadoDest,
              recibido_por_usuario_id: recibidoEn ? '11111111-1111-4111-8111-111111111111' : null,
              recibido_por_nombre_snapshot: recibidoEn ? 'Rosa Mendoza' : null,
              recibido_por_cargo_snapshot: recibidoEn ? 'Secretaria de Apoyo' : null,
              recibido_en: recibidoEn,
              version_concurrencia: recibidoEn ? 2 : 1,
            }],
          };
        }
        if (sql.includes("tipo_actuacion = 'RECEPCION_CONFIRMADA'")) {
          return {
            rows: actuacionesInsertadas.length > 0
              ? [{
                  actuacion_id: 'act-1',
                  metadatos: { idempotencyKey: idempotencyGuardado },
                  creado_en: recibidoEn ?? new Date(),
                }]
              : [],
          };
        }
        if (sql.includes('UPDATE sigd_doc.comunicacion_destinatario')) {
          estadoDest = 'RECEPCION_CONFIRMADA';
          recibidoEn = new Date('2026-11-29T16:00:00Z');
          return { rows: [{ recibido_en: recibidoEn, version_concurrencia: 2 }] };
        }
        if (sql.includes('INSERT INTO sigd_doc.comunicacion_actuacion')) {
          idempotencyGuardado = JSON.parse(String(params?.[9] ?? '{}')).idempotencyKey;
          actuacionesInsertadas.push({ sql, params });
          return { rows: [{ actuacion_id: 'act-1' }] };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    const poolMock = { connect: vi.fn(async () => clientMock) };

    // 1. Usuario de otra área con EXPEDIENTE_LEER global debe ser RECHAZADO (403)
    const actorAjeno = crearActor({
      usuarioId: '88888888-8888-4888-8888-888888888888',
      areaActivaId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      areaActivaCodigo: 'TES',
      permisos: [{ codigo: 'EXPEDIENTE_LEER', ambito: 'GLOBAL', areaId: null }],
    });
    await expect(confirmarRecepcionEntrega(poolMock as never, entregaId, {}, actorAjeno)).rejects.toThrow(/dependencia destinataria/i);

    // 2. Secretaria/Asistente del área destino confirma sin requerir autoridad superior
    const operativaDestino = crearActor({
      cargoCodigo: 'SECRETARIA_APOYO',
      cargoNombre: 'Secretaria de Apoyo',
      esTitularArea: false,
    });
    const ok1 = await confirmarRecepcionEntrega(
      poolMock as never,
      entregaId,
      { idempotencyKey: 'clave-idem-rec-001', observacion: 'Recibido en almacén' },
      operativaDestino,
    );
    expect(ok1.estadoDestinatario).toBe('RECEPCION_CONFIRMADA');
    expect(ok1.estadoComunicacion).toBe('EN_CURSO');
    expect(ok1.actuacionRegistrada).toBe(true);
    expect(actuacionesInsertadas).toHaveLength(1);

    // 3. Reintento con la misma idempotencyKey retorna resultado sin duplicar actuación
    const okRetry = await confirmarRecepcionEntrega(
      poolMock as never,
      entregaId,
      { idempotencyKey: 'clave-idem-rec-001' },
      operativaDestino,
    );
    expect(okRetry.reutilizadoPorIdempotencia).toBe(true);
    expect(okRetry.actuacionRegistrada).toBe(false);
    expect(actuacionesInsertadas).toHaveLength(1);

    // 4. Segundo intento distinto lanza ConflictError (409) y conserva 1 sola actuación WORM
    await expect(
      confirmarRecepcionEntrega(
        poolMock as never,
        entregaId,
        { idempotencyKey: 'otra-clave-distinta' },
        operativaDestino,
      ),
    ).rejects.toThrow(/ya fue confirmada previamente/i);
    expect(actuacionesInsertadas).toHaveLength(1);
  });

  it('registra lectura idempotente y autoriza descarga de PDF solo al remitente/destinatario real', async () => {
    const pdfBytes = Buffer.from('%PDF-1.4\nprueba-5d\n%%EOF', 'utf8');
    const shaPdf = createHash('sha256').update(pdfBytes).digest('hex');

    const almacen: AlmacenAdjuntosS3Adapter = {
      subir: vi.fn(),
      descargar: vi.fn(async () => pdfBytes),
      eliminar: vi.fn(),
    };

    const poolMock = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_doc.comunicacion_destinatario cd')) {
          return {
            rows: [{
              area_destino_id: areaDestinoId,
              usuario_destino_id: null,
              es_envio_nominado: false,
              rol_destinatario: 'PRINCIPAL',
              estado_destinatario: 'RECEPCION_CONFIRMADA',
            }],
          };
        }
        return {
          rows: [{
            documento_id: documentoId,
            tipo_codigo: 'REQUERIMIENTO_MATERIALES',
            creado_por: '77777777-7777-4777-8777-777777777777',
            version: 1,
            numero_oficial: 'REQ-5D-0001',
            area_emisora_id: areaEmisoraId,
            preparacion_json: null,
            s3_bucket: 'sigd-sandbox-e2e',
            s3_key: 'docucore/confirmados/test.pdf',
            sha256_pdf: shaPdf,
            firmado_detalle: null,
          }],
        };
      }),
      connect: vi.fn(async () => ({
        query: vi.fn(async (sql: string) => {
          if (sql.includes('FOR UPDATE OF cd')) {
            return {
              rows: [{
                entrega_id: entregaId,
                comunicacion_id: comunicacionId,
                documento_id: documentoId,
                tipo_codigo: 'REQUERIMIENTO_MATERIALES',
                area_emisora_id: areaEmisoraId,
                enviado_por_usuario_id: '77777777-7777-4777-8777-777777777777',
                creado_por: '77777777-7777-4777-8777-777777777777',
                tipo_respaldo_emision: 'CONFIRMACION_AUTENTICADA',
                estado_comunicacion: 'ENVIADA',
                area_destino_id: areaDestinoId,
                area_destino_nombre_snapshot: 'Abastecimiento',
                usuario_destino_id: null,
                es_envio_nominado: false,
                rol_destinatario: 'PRINCIPAL',
                finalidad: 'PARA_ATENCION',
                requiere_respuesta_documental: false,
                requiere_conformidad_remitente: true,
                estado_destinatario: 'ENTREGADO',
                leido_en: null,
              }],
            };
          }
          if (sql.includes('RETURNING leido_en')) {
            return { rows: [{ leido_en: new Date('2026-11-29T15:30:00Z') }] };
          }
          return { rows: [] };
        }),
        release: vi.fn(),
      })),
    };

    const lectura = await registrarLecturaEntrega(poolMock as never, entregaId, crearActor());
    expect(lectura.estadoDestinatario).toBe('LEIDO');
    expect(lectura.actuacionRegistrada).toBe(true);

    const pdf = await obtenerPdfDocumentoComunicacion(poolMock as never, documentoId, crearActor(), almacen);
    expect(pdf.sha256).toBe(shaPdf);
    expect(pdf.bytes.equals(pdfBytes)).toBe(true);

    const actorAjeno = crearActor({
      usuarioId: '88888888-8888-4888-8888-888888888888',
      areaActivaId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      areaActivaCodigo: 'AC',
      permisos: [{ codigo: 'EXPEDIENTE_LEER', ambito: 'GLOBAL', areaId: null }],
    });
    await expect(
      obtenerPdfDocumentoComunicacion(poolMock as never, documentoId, actorAjeno, almacen),
    ).rejects.toThrow(/autorización/i);
  });
});
