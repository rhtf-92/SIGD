import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { detectarComandosTransaccionalesNivelSuperior } from '../../../../src/db/migrate.js';
import {
  listarPlantillasDocumentales,
  obtenerPlantillaDocumental,
} from '../../../../src/domains/docucore/plantillasCatalogo.js';
import { obtenerPoliticaComunicacionDocumental } from '../../../../src/domains/docucore/politicasComunicacion.service.js';
import {
  FILTROS_ESTADO_RECIBIDOS,
  enviadosQuerySchema,
  recibidosQuerySchema,
} from '../../../../src/domains/docucore/comunicacionRecepcion.service.js';
import {
  incorporarDocumentoComunicacionAlExpediente,
  obtenerTrazabilidadDocumentalExpediente,
} from '../../../../src/domains/docucore/trazabilidadExpedienteDocumental.service.js';
import {
  asignarEntregaInterna,
  observarYDevolverEntrega,
  revisarDocumentoDigitalizado,
  verificarSubsanacionEntrega,
} from '../../../../src/domains/docucore/asignacionObservacionDigitalizacion.service.js';
import { DerivarExpedienteSchema } from '../../../../src/domains/rutadoc/dto/derivarExpediente.dto.js';
import { adjuntarDocumentoSchema } from '../../../../src/domains/rutadoc/digitalizacion.schemas.js';
import type { ActorResueltoEnriquecido } from '../../../../src/domains/docucore/comunicacionEnvio.service.js';

const EXP_ID = '11111111-1111-4111-8111-111111111111';
const AREA_SEC_ID = '22222222-2222-4222-8222-222222222222';
const AREA_DSI_ID = '33333333-3333-4333-8333-333333333333';
const USER_DSI_ID = '44444444-4444-4444-8444-444444444444';
const DOC_MEM_ID = '55555555-5555-4555-8555-555555555555';
const DOC_INF_ID = '66666666-6666-4666-8666-666666666666';
const COM_MEM_ID = '77777777-7777-4777-8777-777777777777';
const COM_INF_ID = '88888888-8888-4888-8888-888888888888';
const ENT_MEM_ID = '99999999-9999-4999-8999-999999999999';

function crearActor(overrides: Partial<ActorResueltoEnriquecido['actor']> = {}): ActorResueltoEnriquecido {
  return {
    actor: {
      usuarioId: USER_DSI_ID,
      contextoId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      contextoEsPersonal: false,
      contextoRevocado: false,
      requiereSeleccionContexto: false,
      roles: ['COORDINADOR_AREA'],
      capacidades: ['TITULAR_AREA'],
      permisos: [{ codigo: 'EXPEDIENTE_LEER', ambito: 'AREA', areaId: AREA_DSI_ID }],
      areaActivaId: AREA_DSI_ID,
      areaActivaCodigo: 'COORD_DSI',
      cargoCodigo: 'COORD_DSI',
      cargoNombre: 'Coordinador de DSI',
      esTitularAreaActiva: true,
      esEncargadoAreaActiva: false,
      tieneDelegacionAreaActiva: false,
      esCuentaTemporalFirmaDemo: false,
      ...overrides,
    },
    nombreCompleto: 'Coordinador DSI Demo',
    areaNombre: 'Coordinación de Desarrollo de Sistemas de Información',
    institucionId: '018f9805-51aa-7000-8111-2b00c3f00001',
  };
}

describe('FASE 1 / Bloque 1 — Trazabilidad documentaria institucional entre áreas', () => {
  it('migración 59 cumple DDL > 21 (sin BEGIN/COMMIT) y registra tipos complementarios', () => {
    const rutaMig59 = path.resolve(
      process.cwd(),
      'migraciones/59_sigd_doc_tipos_trazabilidad_institucional.sql',
    );
    const sql = fs.readFileSync(rutaMig59, 'utf8');
    expect(detectarComandosTransaccionalesNivelSuperior(sql)).toEqual([]);
    expect(sql).toContain('OBSERVACION_DOCUMENTAL');
    expect(sql).toContain('SUBSANACION_DOCUMENTAL');
    expect(sql).toContain('DOCUMENTO_DIGITALIZADO');
    expect(sql).toContain('ACTA_CIERRE_ARCHIVO');
  });

  it('catálogo cubre memorandos, informes, proveídos, dictámenes, observaciones, subsanaciones y cierre/archivo', () => {
    const todas = listarPlantillasDocumentales();
    expect(todas).toHaveLength(24);
    expect(todas.every((p) => p.oficial === false)).toBe(true);

    for (const codigo of [
      'MEMORANDUM',
      'INFORME',
      'PROVEIDO_DERIVACION',
      'DICTAMEN',
      'OBSERVACION_DOCUMENTAL',
      'SUBSANACION_DOCUMENTAL',
      'CONSTANCIA',
      'CERTIFICADO_ESTUDIOS',
      'RESOLUCION_DIRECTORAL',
      'AUTORIZACION_ALQUILER',
      'ACTA',
      'ACUSE_RECEPCION',
      'ACTA_CIERRE_ARCHIVO',
    ]) {
      expect(obtenerPlantillaDocumental(codigo)).toBeDefined();
    }

    expect(obtenerPoliticaComunicacionDocumental('OBSERVACION_DOCUMENTAL').permiteConfirmacionAutenticadaOperativa).toBe(true);
    expect(obtenerPoliticaComunicacionDocumental('SUBSANACION_DOCUMENTAL').permiteConfirmacionAutenticadaOperativa).toBe(true);
    expect(obtenerPoliticaComunicacionDocumental('ACTA_CIERRE_ARCHIVO').exigeAutoridadParaEnvio).toBe(true);
  });

  it('bandejas de recibidos y enviados soportan Pendientes de atención, Pendientes de respuesta, Atendidos, Archivados y filtro por expedienteId', () => {
    expect(FILTROS_ESTADO_RECIBIDOS).toContain('PENDIENTE_ATENCION');
    expect(FILTROS_ESTADO_RECIBIDOS).toContain('PENDIENTE_RESPUESTA');
    expect(FILTROS_ESTADO_RECIBIDOS).toContain('ATENDIDOS');
    expect(FILTROS_ESTADO_RECIBIDOS).toContain('ARCHIVADOS');

    expect(
      recibidosQuerySchema.parse({ estadoDestinatario: 'PENDIENTE_RESPUESTA', expedienteId: EXP_ID }),
    ).toMatchObject({ estadoDestinatario: 'PENDIENTE_RESPUESTA', expedienteId: EXP_ID });

    expect(
      enviadosQuerySchema.parse({ estadoComunicacion: 'ARCHIVADA', expedienteId: EXP_ID }),
    ).toMatchObject({ estadoComunicacion: 'ARCHIVADA', expedienteId: EXP_ID });
  });

  it('obtenerTrazabilidadDocumentalExpediente bloquea contexto PERSONAL (403)', async () => {
    const dbMock = { query: vi.fn() };
    await expect(
      obtenerTrazabilidadDocumentalExpediente(
        dbMock as never,
        EXP_ID,
        crearActor({ contextoEsPersonal: true }),
      ),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('obtenerTrazabilidadDocumentalExpediente reconstruye cadena Memorando -> Informe de respuesta con permisos y línea de tiempo', async () => {
    const ahora = new Date('2026-12-03T18:00:00Z');
    const despues = new Date('2026-12-03T19:00:00Z');

    const dbMock = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_doc.expediente e')) {
          return {
            rows: [
              {
                expediente_id: EXP_ID,
                cut: 'EXP-2026-000020',
                asunto: 'Certificado de Estudios Superiores',
                estado_actual: 'EN_REVISION',
                area_actual_id: AREA_DSI_ID,
                area_actual_codigo: 'COORD_DSI',
                area_actual_nombre: 'Coordinación DSI',
              },
            ],
          };
        }
        if (sql.includes('FROM sigd_doc.documento_institucional d')) {
          return {
            rows: [
              {
                documento_id: DOC_MEM_ID,
                comunicacion_id: COM_MEM_ID,
                tipo_codigo: 'MEMORANDUM',
                numero_oficial: 'MEM-2026-SEC-0001',
                cut_referencia: 'EXP-2026-000020',
                area_emisora_id: AREA_SEC_ID,
                area_emisora_codigo: 'SEC',
                area_emisora_nombre: 'Secretaría Académica',
                creado_por: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
                emisor_nombre: 'Secretario Académico',
                emisor_cargo: 'Secretario Académico',
                asunto: 'Solicitud de verificación de notas de 6 semestres',
                referencia: 'EXP-2026-000020',
                fecha_documento: '2026-12-03',
                creado_en: ahora,
                enviado_en: ahora,
                estado_documento: 'EMITIDO_FIRMADO',
                estado_comunicacion: 'EN_CURSO',
                version: 1,
                sha256_pdf: 'a'.repeat(64),
                sha256_com: 'a'.repeat(64),
                s3_key: 'docucore/mem-0001.pdf',
                tipo_respaldo_emision: 'FIRMA_DIGITAL_DNIE_DEMO',
                folio_inicio: 2,
                folio_fin: 2,
                cantidad_adjuntos: '0',
              },
              {
                documento_id: DOC_INF_ID,
                comunicacion_id: COM_INF_ID,
                tipo_codigo: 'INFORME',
                numero_oficial: 'INF-2026-COORD_DSI-0001',
                cut_referencia: 'EXP-2026-000020',
                area_emisora_id: AREA_DSI_ID,
                area_emisora_codigo: 'COORD_DSI',
                area_emisora_nombre: 'Coordinación DSI',
                creado_por: USER_DSI_ID,
                emisor_nombre: 'Coordinador DSI Demo',
                emisor_cargo: 'Coordinador de DSI',
                asunto: 'Informe Técnico en respuesta a MEM-2026-SEC-0001',
                referencia: 'MEM-2026-SEC-0001',
                fecha_documento: '2026-12-03',
                creado_en: despues,
                enviado_en: despues,
                estado_documento: 'EMITIDO_FIRMADO',
                estado_comunicacion: 'ENVIADA',
                version: 1,
                sha256_pdf: 'b'.repeat(64),
                sha256_com: 'b'.repeat(64),
                s3_key: 'docucore/inf-0001.pdf',
                tipo_respaldo_emision: 'FIRMA_DIGITAL_DNIE_DEMO',
                folio_inicio: 3,
                folio_fin: 4,
                cantidad_adjuntos: '1',
              },
            ],
          };
        }
        if (sql.includes('FROM sigd_doc.comunicacion_destinatario')) {
          return {
            rows: [
              {
                comunicacion_id: COM_MEM_ID,
                entrega_id: ENT_MEM_ID,
                area_destino_id: AREA_DSI_ID,
                area_destino_codigo: 'COORD_DSI',
                area_destino_nombre_snapshot: 'Coordinación DSI',
                usuario_destino_id: null,
                usuario_destino_nombre_snapshot: null,
                es_envio_nominado: false,
                rol_destinatario: 'PRINCIPAL',
                finalidad: 'PARA_RESPUESTA',
                estado_destinatario: 'RECEPCION_CONFIRMADA',
                recibido_en: ahora,
                recibido_por_nombre_snapshot: 'Coordinador DSI Demo',
                version_concurrencia: 2,
                requiere_respuesta_documental: true,
              },
            ],
          };
        }
        if (sql.includes('FROM sigd_doc.documento_relacion')) {
          return {
            rows: [
              {
                relacion_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
                documento_origen_id: DOC_MEM_ID,
                documento_relacionado_id: DOC_INF_ID,
                tipo_relacion: 'RESPUESTA',
                observacion: 'Respuesta técnica consolidada',
                orig_tipo: 'MEMORANDUM',
                orig_num: 'MEM-2026-SEC-0001',
                orig_asunto: 'Solicitud de verificación de notas de 6 semestres',
                orig_area: 'SEC',
                orig_com_id: COM_MEM_ID,
                rel_tipo: 'INFORME',
                rel_num: 'INF-2026-COORD_DSI-0001',
                rel_asunto: 'Informe Técnico en respuesta a MEM-2026-SEC-0001',
                rel_area: 'COORD_DSI',
                rel_com_id: COM_INF_ID,
              },
            ],
          };
        }
        if (sql.includes('FROM sigd_doc.comunicacion_actuacion')) {
          return {
            rows: [
              {
                actuacion_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
                comunicacion_id: COM_MEM_ID,
                documento_id: DOC_MEM_ID,
                tipo_actuacion: 'ENVIO_REGISTRADO',
                detalle: 'Memorando enviado a Coordinación DSI',
                actor_nombre_snapshot: 'Secretario Académico',
                actor_cargo_snapshot: 'Secretario Académico',
                area_codigo: 'SEC',
                creado_en: ahora,
              },
              {
                actuacion_id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
                comunicacion_id: COM_MEM_ID,
                documento_id: DOC_INF_ID,
                tipo_actuacion: 'RESPUESTA_DOCUMENTAL_VINCULADA',
                detalle: 'Informe técnico INF-2026-COORD_DSI-0001 vinculado como respuesta.',
                actor_nombre_snapshot: 'Coordinador DSI Demo',
                actor_cargo_snapshot: 'Coordinador de DSI',
                area_codigo: 'COORD_DSI',
                creado_en: despues,
              },
            ],
          };
        }
        return { rows: [] };
      }),
    };

    const res = await obtenerTrazabilidadDocumentalExpediente(dbMock as never, EXP_ID, crearActor());
    expect(res.expediente.cut).toBe('EXP-2026-000020');
    expect(res.resumen.totalDocumentos).toBe(2);
    expect(res.resumen.emitidosOEnviados).toBe(2);
    expect(res.resumen.pendientesRespuestaArea).toBe(1);

    const [mem, inf] = res.documentos;
    expect(mem.numeroOficial).toBe('MEM-2026-SEC-0001');
    expect(mem.folioInicio).toBe(2);
    expect(mem.accionesPermitidas.responderDocumento).toBe(true);
    expect(mem.accionesPermitidas.descargarPdf).toBe(true);
    expect(mem.relaciones).toHaveLength(1);
    expect(mem.relaciones[0]).toMatchObject({
      direccion: 'RESPUESTA',
      numeroOficial: 'INF-2026-COORD_DSI-0001',
    });

    expect(inf.numeroOficial).toBe('INF-2026-COORD_DSI-0001');
    expect(inf.folioInicio).toBe(3);
    expect(inf.folioFin).toBe(4);
    expect(inf.relaciones[0]).toMatchObject({
      direccion: 'PADRE',
      numeroOficial: 'MEM-2026-SEC-0001',
    });

    expect(res.lineaTiempo).toHaveLength(2);
    expect(res.lineaTiempo[0].numeroOficial).toBe('MEM-2026-SEC-0001');
    expect(res.lineaTiempo[1].numeroOficial).toBe('INF-2026-COORD_DSI-0001');
  });

  it('incorporarDocumentoComunicacionAlExpediente incorpora y folia de forma idempotente', async () => {
    let yaExiste = false;
    const queries: string[] = [];
    const clientMock = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql);
        if (sql.includes('FROM sigd_doc.expediente')) return { rows: [{ existe: true }] };
        if (sql.includes('FROM sigd_doc.documento_adjunto')) {
          return { rows: yaExiste ? [{ documento_adjunto_id: 'adj-1' }] : [] };
        }
        if (sql.includes('FROM sigd_doc.tipo_documento')) {
          return { rows: [{ tipo_documental_id: 'tipo-mem' }] };
        }
        if (sql.includes('INSERT INTO sigd_doc.documento_adjunto')) {
          yaExiste = true;
          return { rows: [{ documento_adjunto_id: 'adj-1' }] };
        }
        if (sql.includes('FROM sigd_tra.expediente_documento_folio')) {
          return { rows: [{ folio_inicio: 5 }] };
        }
        return { rows: [] };
      }),
    };

    const r1 = await incorporarDocumentoComunicacionAlExpediente(clientMock as never, {
      expedienteId: EXP_ID,
      documentoId: DOC_MEM_ID,
      tipoCodigo: 'MEMORANDUM',
      numeroOficial: 'MEM-2026-SEC-0001',
      asunto: 'Solicitud de verificación',
      s3Bucket: 'sigd-docs',
      s3Key: 'docucore/mem-0001.pdf',
      sha256: 'c'.repeat(64),
      usuarioId: USER_DSI_ID,
      paginas: 2,
    });
    expect(r1).toEqual({
      incorporado: true,
      documentoAdjuntoId: 'adj-1',
      folioInicio: 5,
      folioFin: 6,
    });

    const r2 = await incorporarDocumentoComunicacionAlExpediente(clientMock as never, {
      expedienteId: EXP_ID,
      documentoId: DOC_MEM_ID,
      tipoCodigo: 'MEMORANDUM',
      numeroOficial: 'MEM-2026-SEC-0001',
      asunto: 'Solicitud de verificación',
      s3Bucket: 'sigd-docs',
      s3Key: 'docucore/mem-0001.pdf',
      sha256: 'c'.repeat(64),
      usuarioId: USER_DSI_ID,
      paginas: 2,
    });
    expect(r2).toEqual({ incorporado: false, documentoAdjuntoId: 'adj-1' });
  });

  it('migración 60 cumple DDL > 21 y crea estructuras para asignaciones, observaciones y digitalización verificable', () => {
    const rutaMig60 = path.resolve(
      process.cwd(),
      'migraciones/60_sigd_doc_asignaciones_observaciones_digitalizacion.sql',
    );
    const sql = fs.readFileSync(rutaMig60, 'utf8');
    expect(detectarComandosTransaccionalesNivelSuperior(sql)).toEqual([]);
    expect(sql).toContain('comunicacion_asignacion_interna');
    expect(sql).toContain('documento_digitalizado_meta');
    expect(sql).toContain('es_firma_digital_criptografica');
    expect(sql).toContain('asignado_a_usuario_id');
    expect(sql).toContain('observado_motivo');
  });

  it('bandejas soportan las 11 vistas incluyendo ASIGNADOS, OBSERVADOS y SUBSANADOS', () => {
    expect(FILTROS_ESTADO_RECIBIDOS).toContain('ASIGNADOS');
    expect(FILTROS_ESTADO_RECIBIDOS).toContain('OBSERVADOS');
    expect(FILTROS_ESTADO_RECIBIDOS).toContain('SUBSANADOS');
    expect(recibidosQuerySchema.parse({ estadoDestinatario: 'ASIGNADOS' }).estadoDestinatario).toBe('ASIGNADOS');
    expect(recibidosQuerySchema.parse({ estadoDestinatario: 'OBSERVADOS' }).estadoDestinatario).toBe('OBSERVADOS');
    expect(recibidosQuerySchema.parse({ estadoDestinatario: 'SUBSANADOS' }).estadoDestinatario).toBe('SUBSANADOS');
  });

  it('DerivarExpedienteSchema exige proveído motivado y admite vincular documento_sustento_id e idempotency_key', () => {
    expect(() =>
      DerivarExpedienteSchema.parse({
        destinos: [{ area_destino_id: AREA_DSI_ID }],
        proveido: 'ok',
      }),
    ).toThrow();

    const parsed = DerivarExpedienteSchema.parse({
      destinos: [{ area_destino_id: AREA_DSI_ID, es_copia: false }],
      proveido: 'Derivar con Memorando de solicitud de antecedentes académicos',
      tipo_documento_sustento: 'MEMORANDO',
      documento_sustento_id: DOC_MEM_ID,
      idempotency_key: 'idem-deriv-001',
    });
    expect(parsed.tipo_documento_sustento).toBe('MEMORANDO');
    expect(parsed.documento_sustento_id).toBe(DOC_MEM_ID);
    expect(parsed.idempotency_key).toBe('idem-deriv-001');
  });

  it('asignarEntregaInterna bloquea delegar actuación indelegable (DICTAMEN) a personal de apoyo sin competencia', async () => {
    const clientMock = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_doc.comunicacion_destinatario cd')) {
          return {
            rows: [
              {
                entrega_id: ENT_MEM_ID,
                comunicacion_id: COM_MEM_ID,
                area_destino_id: AREA_DSI_ID,
                area_destino_codigo: 'COORD_DSI',
                es_envio_nominado: false,
                usuario_destino_id: null,
                rol_destinatario: 'PRINCIPAL',
                finalidad: 'PARA_APROBACION',
                estado_destinatario: 'RECEPCION_CONFIRMADA',
                version_concurrencia: 1,
                tipo_codigo: 'DICTAMEN',
                documento_id: DOC_MEM_ID,
              },
            ],
          };
        }
        if (sql.includes('FROM sigd_auth.cuenta_usuario u')) {
          return {
            rows: [
              {
                id_usuario: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
                nombre: 'Secretaria Apoyo DSI',
                cargo_nombre: 'Secretaria de Apoyo',
                roles: ['GESTOR_APOYO_AREA'],
                pertenece: true,
              },
            ],
          };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    const poolMock = { connect: vi.fn(async () => clientMock) };

    await expect(
      asignarEntregaInterna(
        poolMock as never,
        ENT_MEM_ID,
        {
          asignadoAUsuarioId: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
          motivo: 'Intento indebido de delegar dictamen a apoyo',
        },
        crearActor(),
      ),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('observarYDevolverEntrega y verificarSubsanacionEntrega impiden sobrescribir el documento original y registran trazabilidad', async () => {
    const ahora = new Date('2026-12-04T06:00:00Z');
    const clientMock = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_doc.comunicacion_destinatario cd')) {
          return {
            rows: [
              {
                entrega_id: ENT_MEM_ID,
                comunicacion_id: COM_MEM_ID,
                area_destino_id: AREA_DSI_ID,
                usuario_destino_id: null,
                es_envio_nominado: false,
                rol_destinatario: 'PRINCIPAL',
                estado_destinatario: 'RECEPCION_CONFIRMADA',
                version_concurrencia: 1,
                documento_id: DOC_MEM_ID,
                tipo_codigo: 'MEMORANDUM',
                area_emisora_id: AREA_SEC_ID,
                enviado_por_usuario_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
                estado_comunicacion: 'EN_CURSO',
                institucion_id: '018f9805-51aa-7000-8111-2b00c3f00001',
              },
            ],
          };
        }
        if (sql.includes('RETURNING observado_en')) return { rows: [{ observado_en: ahora }] };
        if (sql.includes('RETURNING actualizado_en')) return { rows: [{ actualizado_en: ahora }] };
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    const poolMock = { connect: vi.fn(async () => clientMock) };

    const obs = await observarYDevolverEntrega(
      poolMock as never,
      ENT_MEM_ID,
      { motivo: 'El cuadro de notas adjunto omite el sexto semestre del solicitante.' },
      crearActor(),
    );
    expect(obs.estadoNuevo).toBe('PENDIENTE_INFO_COMPLEMENTARIA');

    // No permitir usar el mismo documento original como subsanación
    await expect(
      verificarSubsanacionEntrega(
        poolMock as never,
        ENT_MEM_ID,
        { documentoSubsanacionId: DOC_MEM_ID, conforme: true, observaciones: 'Mismo documento' },
        crearActor(),
      ),
    ).rejects.toMatchObject({ status: 400 });

    const sub = await verificarSubsanacionEntrega(
      poolMock as never,
      ENT_MEM_ID,
      {
        documentoSubsanacionId: DOC_INF_ID,
        conforme: true,
        observaciones: 'Nuevo informe subsanado completo y verificado.',
      },
      crearActor(),
    );
    expect(sub.conforme).toBe(true);
    expect(sub.estadoNuevo).toBe('EN_ATENCION');
  });

  it('digitalización física valida metadatos y revisión del receptor exige motivo al observar', async () => {
    const valid = adjuntarDocumentoSchema.parse({
      nombreArchivo: 'registro_notas_firmado.pdf',
      tamanoBytes: 12345,
      mimeType: 'application/pdf',
      sha256Hash: 'a'.repeat(64),
      storagePath: 'expedientes/2026/11111111-1111-4111-8111-111111111111.pdf',
      folios: 3,
      categoriaFisica: 'REGISTRO_NOTAS',
      procedencia: 'Coordinación DSI - Acta física',
      contieneFirmaManuscritaFisica: true,
      esSustentoObligatorio: true,
    });
    expect(valid.modalidadOrigen).toBe('FISICO_DIGITALIZADO');
    expect(valid.categoriaFisica).toBe('REGISTRO_NOTAS');

    const clientMock = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_doc.documento_digitalizado_meta')) {
          return {
            rows: [{ documento_adjunto_id: DOC_MEM_ID, incorporado_por_usuario_id: USER_DSI_ID, estado_revision: 'PENDIENTE_VERIFICACION' }],
          };
        }
        if (sql.includes('RETURNING revisado_en')) {
          return { rows: [{ revisado_en: new Date('2026-12-04T06:00:00Z') }] };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    const poolMock = { connect: vi.fn(async () => clientMock) };

    await expect(
      revisarDocumentoDigitalizado(poolMock as never, DOC_MEM_ID, { resultado: 'OBSERVADO', observacion: 'mal' }, crearActor()),
    ).rejects.toThrow();

    const okConf = await revisarDocumentoDigitalizado(
      poolMock as never,
      DOC_MEM_ID,
      { resultado: 'CONFORME', observacion: 'Registro físico legible con sellos originales.' },
      crearActor(),
    );
    expect(okConf.estadoRevision).toBe('CONFORME');
  });
});
