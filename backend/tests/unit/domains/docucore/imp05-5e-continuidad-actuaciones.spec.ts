import { describe, expect, it, vi } from 'vitest';
import {
  aplicarContinuidadAlEnviar,
  consultarRelacionesComunicacionSeguras,
  derivarComunicacionInstitucional,
  obtenerContextoContinuidadParaEditor,
  responderInformacionComplementaria,
  solicitarInformacionComplementaria,
} from '../../../../src/domains/docucore/comunicacionContinuidad.service.js';
import type { ActorResueltoEnriquecido } from '../../../../src/domains/docucore/comunicacionEnvio.service.js';
import type { AlmacenAdjuntosS3Adapter } from '../../../../src/domains/docucore/documentoAdjuntos.service.js';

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

describe('IMP-05 Etapa 5E — Respuestas, información complementaria, derivaciones y relaciones', () => {
  const institucionId = '99999999-9999-4999-8999-999999999999';
  const comunicacionId = '33333333-3333-4333-8333-333333333333';
  const documentoOrigId = '44444444-4444-4444-8444-444444444444';
  const documentoRespId = '55555555-5555-4555-8555-555555555555';
  const comunicacionRespId = '66666666-6666-4666-8666-666666666666';
  const entregaId = '22222222-2222-4222-8222-222222222222';
  const areaEmisoraId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const areaAbastId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const areaAdmId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const areaTiId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

  it('prellena contexto de respuesta para destinatario PRINCIPAL y rechaza destinatario en COPIA', async () => {
    const dbMock = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_doc.comunicacion_institucional ci')) {
          return {
            rows: [{
              comunicacion_id: comunicacionId,
              documento_id: documentoOrigId,
              tipo_codigo: 'REQUERIMIENTO_MATERIALES',
              numero_oficial: null,
              asunto_snapshot: 'Requerimiento de papel A4 y tóner',
              area_emisora_id: areaEmisoraId,
              area_emisora_codigo: 'COORD_DSI',
              area_emisora_nombre_snapshot: 'Coordinación DSI',
              enviado_por_usuario_id: '77777777-7777-4777-8777-777777777777',
              enviado_por_nombre_snapshot: 'DEMO Secretaria DSI',
              enviado_por_cargo_snapshot: 'Secretaria de Apoyo',
              creado_por: '77777777-7777-4777-8777-777777777777',
              estado_comunicacion: 'EN_CURSO',
              tipo_respaldo_emision: 'CONFIRMACION_AUTENTICADA',
              expediente_id: null,
              cut_referencia: null,
              enviado_en: new Date('2026-11-30T10:00:00Z'),
            }],
          };
        }
        return {
          rows: [{
            entrega_id: entregaId,
            area_destino_id: areaAbastId,
            area_destino_codigo: 'ABAST',
            area_destino_nombre_snapshot: 'Abastecimiento',
            usuario_destino_id: null,
            usuario_destino_nombre_snapshot: null,
            usuario_destino_cargo_snapshot: null,
            es_envio_nominado: false,
            rol_destinatario: 'PRINCIPAL',
            finalidad: 'PARA_ATENCION',
            estado_destinatario: 'RECEPCION_CONFIRMADA',
          }],
        };
      }),
    };

    const ctx = await obtenerContextoContinuidadParaEditor(
      dbMock as never,
      comunicacionId,
      { tipoRelacion: 'RESPUESTA', entregaId },
      crearActor(),
    );
    expect(ctx.continuidadOrigen.tipoRelacion).toBe('RESPUESTA');
    expect(ctx.asuntoSugerido).toContain('Respuesta:');
    expect(ctx.destinatarioSugerido?.areaCodigo).toBe('COORD_DSI');
    expect(ctx.tiposCompatibles).toContain('SOLICITUD_INTERNA');

    const dbCopia = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_doc.comunicacion_institucional ci')) {
          return dbMock.query(sql);
        }
        return {
          rows: [{
            entrega_id: entregaId,
            area_destino_id: areaAbastId,
            area_destino_codigo: 'ABAST',
            area_destino_nombre_snapshot: 'Abastecimiento',
            usuario_destino_id: null,
            usuario_destino_nombre_snapshot: null,
            usuario_destino_cargo_snapshot: null,
            es_envio_nominado: false,
            rol_destinatario: 'COPIA',
            finalidad: 'PARA_CONOCIMIENTO',
            estado_destinatario: 'RECEPCION_CONFIRMADA',
          }],
        };
      }),
    };

    await expect(
      obtenerContextoContinuidadParaEditor(dbCopia as never, comunicacionId, { tipoRelacion: 'RESPUESTA' }, crearActor()),
    ).rejects.toThrow(/copia/i);
  });

  it('vincula respuesta al enviar sin cerrar automáticamente la comunicación original y bloquea ciclos', async () => {
    const clientMock = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_doc.comunicacion_institucional ci')) {
          return {
            rows: [{
              comunicacion_id: comunicacionId,
              institucion_id: institucionId,
              documento_id: documentoOrigId,
              tipo_codigo: 'REQUERIMIENTO_MATERIALES',
              creado_por: '77777777-7777-4777-8777-777777777777',
              area_emisora_id: areaEmisoraId,
              area_emisora_codigo: 'COORD_DSI',
              enviado_por_usuario_id: '77777777-7777-4777-8777-777777777777',
              estado_comunicacion: 'EN_CURSO',
              tipo_respaldo_emision: 'CONFIRMACION_AUTENTICADA',
            }],
          };
        }
        if (sql.includes('FROM sigd_doc.comunicacion_destinatario') && sql.includes('FOR UPDATE')) {
          return {
            rows: [{
              entrega_id: entregaId,
              area_destino_id: areaAbastId,
              area_destino_codigo: 'ABAST',
              area_destino_nombre_snapshot: 'Abastecimiento',
              usuario_destino_id: null,
              es_envio_nominado: false,
              rol_destinatario: 'PRINCIPAL',
              finalidad: 'PARA_ATENCION',
              requiere_respuesta_documental: false,
              requiere_conformidad_remitente: true,
              estado_destinatario: 'RECEPCION_CONFIRMADA',
              recibido_en: new Date('2026-11-30T10:05:00Z'),
            }],
          };
        }
        if (sql.includes('FROM sigd_doc.documento_relacion')) {
          return { rows: [] };
        }
        if (sql.includes('INSERT INTO sigd_doc.documento_relacion')) {
          return { rows: [{ relacion_id: 'rel-1' }] };
        }
        if (sql.includes('SELECT rol_destinatario, estado_destinatario')) {
          return {
            rows: [{
              rol_destinatario: 'PRINCIPAL',
              estado_destinatario: 'RESPONDIDO',
              resultado_atencion: 'PARCIAL',
            }],
          };
        }
        return { rows: [] };
      }),
    };

    const res = await aplicarContinuidadAlEnviar(clientMock as never, {
      institucionId,
      documentoNuevoId: documentoRespId,
      comunicacionNuevaId: comunicacionRespId,
      destinatariosNuevos: [{ areaId: areaEmisoraId, areaCodigo: 'COORD_DSI', areaNombre: 'Coordinación DSI', usuarioDestinoId: null }],
      continuidad: {
        comunicacionOrigenId: comunicacionId,
        entregaOrigenId: entregaId,
        documentoOrigenId: documentoOrigId,
        tipoRelacion: 'RESPUESTA',
      },
      actorResuelto: crearActor(),
    });

    expect(res.estadoEntregaOrigenNuevo).toBe('RESPONDIDO');
    expect(res.estadoComunicacionOrigenNuevo).toBe('ATENDIDA_PARCIALMENTE');
    expect(res.estadoComunicacionOrigenNuevo).not.toBe('FINALIZADA');

    // Ciclo: intentar enlazar documentoRespId -> documentoOrigId cuando ya existe documentoOrigId -> documentoRespId
    const clientCiclo = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_doc.documento_relacion') && sql.includes('es_continuidad_formal = TRUE')) {
          return {
            rows: [{
              documento_origen_id: documentoOrigId,
              documento_destino_id: documentoRespId,
              es_continuidad_formal: true,
            }],
          };
        }
        return clientMock.query(sql);
      }),
    };

    await expect(
      aplicarContinuidadAlEnviar(clientCiclo as never, {
        institucionId,
        documentoNuevoId: documentoOrigId,
        comunicacionNuevaId: comunicacionId,
        destinatariosNuevos: [{ areaId: areaAbastId, areaCodigo: 'ABAST', areaNombre: 'Abastecimiento', usuarioDestinoId: null }],
        continuidad: {
          comunicacionOrigenId: comunicacionId,
          entregaOrigenId: entregaId,
          documentoOrigenId: documentoRespId,
          tipoRelacion: 'RESPUESTA',
        },
        actorResuelto: crearActor(),
      }),
    ).rejects.toThrow();
  });

  it('permite solicitar y responder información complementaria con idempotencia y rechazo a terceros', async () => {
    let estadoAct: string = 'EN_ATENCION';
    const actuacionesPrev: Array<{ actuacion_id: string }> = [];
    const clientMock = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_doc.comunicacion_destinatario cd') && sql.includes('FOR UPDATE')) {
          return {
            rows: [{
              entrega_id: entregaId,
              comunicacion_id: comunicacionId,
              documento_id: documentoOrigId,
              institucion_id: institucionId,
              tipo_codigo: 'REQUERIMIENTO_MATERIALES',
              area_emisora_id: areaEmisoraId,
              enviado_por_usuario_id: '77777777-7777-4777-8777-777777777777',
              creado_por: '77777777-7777-4777-8777-777777777777',
              tipo_respaldo_emision: 'CONFIRMACION_AUTENTICADA',
              estado_comunicacion: 'EN_CURSO',
              area_destino_id: areaAbastId,
              area_destino_nombre_snapshot: 'Abastecimiento',
              usuario_destino_id: null,
              es_envio_nominado: false,
              rol_destinatario: 'PRINCIPAL',
              finalidad: 'PARA_ATENCION',
              requiere_respuesta_documental: false,
              requiere_conformidad_remitente: true,
              estado_destinatario: estadoAct,
              version_concurrencia: 2,
            }],
          };
        }
        if (sql.includes("tipo_actuacion = 'SOLICITUD_INFO_COMPLEMENTARIA'") && sql.includes('metadatos->>')) {
          return { rows: actuacionesPrev };
        }
        if (sql.includes("tipo_actuacion = 'SUBSANACION_RECIBIDA'") && sql.includes('metadatos->>')) {
          return { rows: [] };
        }
        if (sql.includes('UPDATE sigd_doc.comunicacion_destinatario')) {
          estadoAct = sql.includes("'PENDIENTE_INFO_COMPLEMENTARIA'") ? 'PENDIENTE_INFO_COMPLEMENTARIA' : 'EN_ATENCION';
          return { rows: [{ version_concurrencia: 3 }] };
        }
        if (sql.includes('INSERT INTO sigd_doc.comunicacion_actuacion')) {
          actuacionesPrev.push({ actuacion_id: 'act-info-1' });
          return { rows: [{ actuacion_id: 'act-info-1' }] };
        }
        if (sql.includes('SELECT rol_destinatario, estado_destinatario')) {
          return {
            rows: [{ rol_destinatario: 'PRINCIPAL', estado_destinatario: estadoAct, resultado_atencion: 'PENDIENTE' }],
          };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    const poolMock = { connect: vi.fn(async () => clientMock) };

    const sol1 = await solicitarInformacionComplementaria(
      poolMock as never,
      entregaId,
      { idempotencyKey: 'info-req-1', detalleSolicitud: 'Precisar código patrimonial o marca compatible de tóner.' },
      crearActor(),
    );
    expect(sol1.estadoDestinatario).toBe('PENDIENTE_INFO_COMPLEMENTARIA');
    expect(sol1.reutilizadoPorIdempotencia).toBe(false);

    const solDup = await solicitarInformacionComplementaria(
      poolMock as never,
      entregaId,
      { idempotencyKey: 'info-req-1', detalleSolicitud: 'Precisar código patrimonial o marca compatible de tóner.' },
      crearActor(),
    );
    expect(solDup.reutilizadoPorIdempotencia).toBe(true);

    // Usuario ajeno (TI) NO puede responder la información complementaria del remitente
    await expect(
      responderInformacionComplementaria(
        poolMock as never,
        entregaId,
        { idempotencyKey: 'sub-fail-ti', detalleRespuesta: 'Intento ajeno desde TI.' },
        crearActor({ areaActivaId: areaTiId, areaActivaCodigo: 'TI', usuarioId: '88888888-8888-4888-8888-888888888888' }),
      ),
    ).rejects.toThrow(/remitente original/i);

    // Remitente original (COORD_DSI) sí puede responder
    const respInfo = await responderInformacionComplementaria(
      poolMock as never,
      entregaId,
      { idempotencyKey: 'sub-ok-1', detalleRespuesta: 'Se precisa tóner modelo 85A compatible con impresora del laboratorio.' },
      crearActor({
        usuarioId: '77777777-7777-4777-8777-777777777777',
        areaActivaId: areaEmisoraId,
        areaActivaCodigo: 'COORD_DSI',
        nombreCompleto: 'DEMO Secretaria DSI',
      }),
    );
    expect(respInfo.estadoDestinatario).toBe('EN_ATENCION');
  });

  it('impide derivación cíclica o a misma área y ejecuta derivación horizontal trazable sin mutar el documento original', async () => {
    const almacenStub: AlmacenAdjuntosS3Adapter = {
      subir: vi.fn(async (s3Key: string) => ({ bucket: 'sigd-test', s3Key })),
      descargar: vi.fn(async () => null),
      eliminar: vi.fn(async () => {}),
    };

    const clientMock = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_doc.comunicacion_destinatario cd') && sql.includes('FOR UPDATE')) {
          return {
            rows: [{
              entrega_id: entregaId,
              comunicacion_id: comunicacionId,
              institucion_id: institucionId,
              documento_id: documentoOrigId,
              tipo_codigo: 'REQUERIMIENTO_MATERIALES',
              numero_oficial: null,
              asunto_snapshot: 'Solicitud de insumos',
              cut_referencia: null,
              expediente_id: null,
              area_emisora_id: areaEmisoraId,
              area_emisora_codigo: 'COORD_DSI',
              area_emisora_nombre_snapshot: 'Coordinación DSI',
              enviado_por_usuario_id: '77777777-7777-4777-8777-777777777777',
              enviado_por_nombre_snapshot: 'DEMO Secretaria DSI',
              enviado_por_cargo_snapshot: 'Secretaria de Apoyo',
              enviado_en: new Date('2026-11-30T10:00:00Z'),
              creado_por: '77777777-7777-4777-8777-777777777777',
              tipo_respaldo_emision: 'CONFIRMACION_AUTENTICADA',
              estado_comunicacion: 'EN_CURSO',
              area_destino_id: areaAbastId,
              area_destino_codigo: 'ABAST',
              area_destino_nombre_snapshot: 'Abastecimiento',
              usuario_destino_id: null,
              es_envio_nominado: false,
              rol_destinatario: 'PRINCIPAL',
              finalidad: 'PARA_ATENCION',
              requiere_respuesta_documental: false,
              requiere_conformidad_remitente: true,
              estado_destinatario: 'RECEPCION_CONFIRMADA',
              recibido_en: new Date('2026-11-30T10:05:00Z'),
              version_concurrencia: 2,
            }],
          };
        }
        if (sql.includes('FROM sigd_org.institucion')) {
          return {
            rows: [{
              institucion_id: institucionId,
              nombre: 'IESTP Suiza',
              abreviatura: 'IESTP SUIZA',
              ruc: '20123456789',
              direccion: 'Av. Perú s/n',
            }],
          };
        }
        if (sql.includes('FROM sigd_org.area a')) {
          return {
            rows: [
              { area_id: areaEmisoraId, codigo: 'COORD_DSI', nombre: 'Coordinación DSI', nivel: 3, area_padre_id: null, area_padre_codigo: null, area_padre_nombre: null, path: '/UA/COORD_DSI', programa_codigo: 'DSI', programa_nombre: 'DSI', responsable_usuario_id: null, responsable_nombre: null, responsable_cargo: null, responsable_tipo: null, personal_activo_count: '2' },
              { area_id: areaAbastId, codigo: 'ABAST', nombre: 'Abastecimiento', nivel: 3, area_padre_id: areaAdmId, area_padre_codigo: 'ADM', area_padre_nombre: 'Unidad Administrativa', path: '/ADM/ABAST', programa_codigo: null, programa_nombre: null, responsable_usuario_id: null, responsable_nombre: null, responsable_cargo: null, responsable_tipo: null, personal_activo_count: '1' },
              { area_id: areaAdmId, codigo: 'ADM', nombre: 'Unidad Administrativa', nivel: 2, area_padre_id: null, area_padre_codigo: null, area_padre_nombre: null, path: '/ADM', programa_codigo: null, programa_nombre: null, responsable_usuario_id: '99991111-1111-4111-8111-111111111111', responsable_nombre: 'DEMO Jefe ADM', responsable_cargo: 'Jefe ADM', responsable_tipo: 'TITULAR', personal_activo_count: '1' },
            ],
          };
        }
        if (sql.includes('FROM sigd_auth.cuenta_usuario u') && sql.includes('GROUP BY')) {
          return { rows: [] };
        }
        if (sql.includes('FROM sigd_org.asignacion_personal ap')) {
          return { rows: [] };
        }
        if (sql.includes('FROM sigd_org.programa_estudio')) {
          return { rows: [] };
        }
        if (sql.includes('WITH RECURSIVE cadena')) {
          return { rows: [{ area_emisora_id: areaEmisoraId }] };
        }
        if (sql.includes('INSERT INTO sigd_doc.documento_institucional (')) {
          return { rows: [{ documento_id: '77770000-0000-4000-8000-000000000001' }] };
        }
        if (sql.includes('INSERT INTO sigd_doc.comunicacion_institucional (')) {
          return { rows: [{ comunicacion_id: '77770000-0000-4000-8000-000000000002' }] };
        }
        if (sql.includes('INSERT INTO sigd_doc.comunicacion_destinatario (')) {
          return { rows: [{ entrega_id: '77770000-0000-4000-8000-000000000003' }] };
        }
        if (sql.includes('INSERT INTO sigd_doc.documento_relacion')) {
          return { rows: [{ relacion_id: '77770000-0000-4000-8000-000000000004' }] };
        }
        if (sql.includes('SELECT rol_destinatario, estado_destinatario')) {
          return {
            rows: [{ rol_destinatario: 'PRINCIPAL', estado_destinatario: 'EN_ATENCION', resultado_atencion: 'PENDIENTE' }],
          };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    const poolMock = { connect: vi.fn(async () => clientMock) };

    // Ciclo: derivar a COORD_DSI (remitente previo en cadena)
    await expect(
      derivarComunicacionInstitucional(
        poolMock as never,
        entregaId,
        {
          idempotencyKey: 'drv-cycle-1',
          areaDestinoId: areaEmisoraId,
          motivo: 'Intento de derivar de vuelta al área que ya emitió en la cadena.',
        },
        crearActor(),
        almacenStub,
      ),
    ).rejects.toThrow(/ciclo|forma parte/i);

    // Derivación válida a ADM (Unidad Administrativa)
    const okDrv = await derivarComunicacionInstitucional(
      poolMock as never,
      entregaId,
      {
        idempotencyKey: 'drv-adm-ok-1',
        areaDestinoId: areaAdmId,
        finalidad: 'PARA_ATENCION',
        motivo: 'Requiere autorización presupuestal de Unidad Administrativa para adquisición.',
      },
      crearActor(),
      almacenStub,
    );
    expect(okDrv.areaDestinoCodigo).toBe('ADM');
    expect(okDrv.estadoEntregaOrigen).toBe('EN_ATENCION');
    expect(okDrv.documentoProveidoId).toBe('77770000-0000-4000-8000-000000000001');
  });

  it('evalúa autorización de descarga por cada documento relacionado sin conceder acceso indiscriminado', async () => {
    const dbMock = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_doc.documento_relacion r')) {
          return {
            rows: [{
              relacion_id: 'rel-99',
              documento_origen_id: documentoOrigId,
              documento_destino_id: documentoRespId,
              comunicacion_origen_id: comunicacionId,
              entrega_origen_id: entregaId,
              tipo_relacion: 'DERIVACION_SUSTENTADA',
              es_continuidad_formal: true,
              observacion: 'Derivado por competencia',
              creado_en: new Date('2026-11-30T11:00:00Z'),
              direccion: 'ANTECEDENTE',
              rel_doc_id: documentoOrigId,
              rel_tipo_codigo: 'REQUERIMIENTO_MATERIALES',
              rel_numero_oficial: null,
              rel_asunto: 'Documento original de COORD_DSI a ABAST',
              rel_estado: 'APROBADO',
              rel_area_emisora_codigo: 'COORD_DSI',
              rel_area_emisora_id: areaEmisoraId,
              rel_emisor_nombre: 'DEMO Secretaria DSI',
              rel_emisor_cargo: 'Secretaria de Apoyo',
              rel_creado_por: '77777777-7777-4777-8777-777777777777',
              rel_fecha_documento: '2026-11-30',
              rel_com_id: comunicacionId,
              rel_estado_com: 'EN_CURSO',
              rel_tipo_respaldo: 'CONFIRMACION_AUTENTICADA',
            }],
          };
        }
        // ADM NO fue destinatario ni remitente del documento original (solo recibió el proveído derivado)
        return { rows: [] };
      }),
    };

    const resAdm = await consultarRelacionesComunicacionSeguras(
      dbMock as never,
      documentoRespId,
      crearActor({ areaActivaId: areaAdmId, areaActivaCodigo: 'ADM', usuarioId: '99991111-1111-4111-8111-111111111111' }),
    );
    expect(resAdm.relacionesDocumentales).toHaveLength(1);
    expect(resAdm.relacionesDocumentales[0].documentoRelacionado.puedeDescargarPdf).toBe(false);
  });
});
