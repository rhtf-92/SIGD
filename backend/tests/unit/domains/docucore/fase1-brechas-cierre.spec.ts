import { describe, expect, it, vi, beforeEach } from 'vitest';

vi.mock('../../../../src/domains/tramicore/demoPago.js', () => ({
  exigirSinPagoDemoPendiente: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../../../src/domains/tramicore/computoPlazo15Dias.service.js', () => ({
  exigirExpedienteHabilitadoParaRecepcion: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../../../src/audit/evento-outbox.repository.js', () => ({
  insertarEvento: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../../../src/domains/docucore/documentoAdjuntos.service.js', async (importOriginal) => {
  const orig = await importOriginal<typeof import('../../../../src/domains/docucore/documentoAdjuntos.service.js')>();
  return {
    ...orig,
    crearAlmacenAdjuntosMinioPorDefecto: vi.fn(() => ({
      subir: vi.fn(async (key: string) => ({ bucket: 'sigd-expedientes', s3Key: key })),
      eliminar: vi.fn(async () => undefined),
      descargar: vi.fn(async () => Buffer.from('%PDF-1.4\n%%EOF\n')),
    })),
    congelarAdjuntosVersionDocumental: vi.fn(async () => ({ adjuntos: [], manifiestoSha256: null })),
  };
});

import type { PoolClient } from 'pg';
import {
  validarSustentoDocumentalRealParaDerivacion,
  exigirConformidadDocumentosFisicosObligatorios,
  generarYPersistirProveidoDerivacionReal,
} from '../../../../src/domains/rutadoc/sustentoDocumentalDerivacion.service.js';
import { derivarExpediente, atenderExpediente } from '../../../../src/domains/rutadoc/derivaciones.service.js';
import {
  asignarEntregaInterna,
  observarYDevolverEntrega,
  verificarSubsanacionEntrega,
} from '../../../../src/domains/docucore/asignacionObservacionDigitalizacion.service.js';
import {
  enviarComunicacionInstitucional,
  type ActorResueltoEnriquecido,
} from '../../../../src/domains/docucore/comunicacionEnvio.service.js';
import * as docEditor from '../../../../src/domains/docucore/documentosEditor.service.js';
import { getRequestContext } from '../../../../src/shared/request-context/request-context.js';

vi.mock('../../../../src/shared/request-context/request-context.js', () => ({
  getRequestContext: vi.fn(),
}));

const EXP_1 = '11111111-1111-4111-8111-111111111111';
const EXP_OTRO = '11111111-1111-4111-8111-999999999999';
const AREA_SEC = '22222222-2222-4222-8222-222222222222';
const AREA_DSI = '33333333-3333-4333-8333-333333333333';
const AREA_ADM = '33333333-3333-4333-8333-444444444444';
const USER_SEC = '44444444-4444-4444-8444-444444444444';
const USER_DSI = '44444444-4444-4444-8444-555555555555';
const USER_APOYO = '44444444-4444-4444-8444-666666666666';
const DOC_MEM = '55555555-5555-4555-8555-555555555555';
const DOC_SUB = '66666666-6666-4666-8666-666666666666';
const DOC_FIS = '77777777-7777-4777-8777-777777777777';
const COM_1 = '88888888-8888-4888-8888-888888888888';
const ENT_1 = '99999999-9999-4999-8999-999999999999';
const INST_ID = '018f9805-51aa-7000-8111-2b00c3f00001';
const SHA_OK = 'a'.repeat(64);

function crearActor(overrides: Partial<ActorResueltoEnriquecido['actor']> = {}): ActorResueltoEnriquecido {
  return {
    actor: {
      usuarioId: USER_SEC,
      contextoId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      contextoEsPersonal: false,
      contextoRevocado: false,
      requiereSeleccionContexto: false,
      roles: ['SECRETARIO'],
      capacidades: ['TITULAR_AREA'],
      permisos: [
        { codigo: 'EXPEDIENTE_DERIVAR', ambito: 'AREA', areaId: AREA_SEC },
        { codigo: 'EXPEDIENTE_LEER', ambito: 'GLOBAL', areaId: null },
      ],
      areaActivaId: AREA_SEC,
      areaActivaCodigo: 'SEC',
      cargoCodigo: 'SEC_ACAD',
      cargoNombre: 'Secretario Académico',
      tieneAsignacionVigenteEnArea: true,
      esTitularArea: true,
      esEncargadoArea: false,
      tieneDelegacionVigente: false,
      esCuentaTemporalFirmaDemo: false,
      ...overrides,
    },
    nombreCompleto: 'Secretario Académico Demo',
    areaNombre: 'Secretaría Académica',
    institucionId: INST_ID,
  };
}

function mockDocInstClient(docRow: Record<string, unknown> | null, areaOrigenCodigo = 'SEC', areaDestCodigo = 'COORD_DSI'): PoolClient {
  return {
    query: vi.fn(async (sql: string) => {
      if (sql.includes('SELECT codigo FROM sigd_org.area WHERE area_id = $1::uuid')) {
        return { rows: [{ codigo: areaOrigenCodigo }] };
      }
      if (sql.includes('SELECT codigo FROM sigd_org.area WHERE area_id = ANY')) {
        return { rows: [{ codigo: areaDestCodigo }] };
      }
      if (sql.includes('FROM sigd_doc.documento_institucional d')) {
        return { rows: docRow ? [docRow] : [] };
      }
      if (sql.includes('FROM sigd_doc.documento_adjunto da')) {
        return { rows: [] };
      }
      return { rows: [] };
    }),
  } as unknown as PoolClient;
}

describe('FASE 1 — Cierre de brechas (16 pruebas obligatorias)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getRequestContext).mockReturnValue({
      usuario_id: USER_SEC,
      correlation_id: 'c0000000-0000-4000-8000-000000000001',
      ip_origen: '127.0.0.1',
      user_agent: 'Vitest',
    });
  });

  it('1. Rechazo de derivación sin documento real', async () => {
    const client = mockDocInstClient(null);
    await expect(
      validarSustentoDocumentalRealParaDerivacion(client, {
        expedienteId: EXP_1,
        cutExpediente: 'EXP-2026-000020',
        areaOrigenId: AREA_SEC,
        areaDestinoIds: [AREA_DSI],
        usuarioActorId: USER_SEC,
        tipoDocumentoSustento: 'MEMORANDO',
        documentoSustentoId: null,
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('2. Rechazo de correlativo manual inexistente', async () => {
    // 2a: solo correlativo escrito a mano sin documento real
    const clientA = mockDocInstClient(null);
    await expect(
      validarSustentoDocumentalRealParaDerivacion(clientA, {
        expedienteId: EXP_1,
        cutExpediente: 'EXP-2026-000020',
        areaOrigenId: AREA_SEC,
        areaDestinoIds: [AREA_DSI],
        usuarioActorId: USER_SEC,
        tipoDocumentoSustento: 'MEMORANDO',
        numeroDocumentoSustento: 'MEM-9999-2026-FALSO',
        documentoSustentoId: null,
      }),
    ).rejects.toMatchObject({ status: 400 });

    // 2b: documento existente pero correlativo ingresado distinto al real
    const clientB = mockDocInstClient({
      documento_id: DOC_MEM,
      tipo_codigo: 'MEMORANDUM',
      numero_oficial: 'MEM-0001-2026-SEC',
      estado: 'EMITIDO_FIRMADO',
      expediente_id: EXP_1,
      cut_referencia: 'EXP-2026-000020',
      area_emisora_codigo: 'SEC',
      creado_por: USER_SEC,
      s3_key: 'docucore/mem.pdf',
      sha256_pdf: SHA_OK,
      estructura_json: JSON.stringify({ destinatarioAreaCodigo: 'COORD_DSI' }),
      tiene_firma_demo: true,
      tiene_confirmacion_op: false,
    });
    await expect(
      validarSustentoDocumentalRealParaDerivacion(clientB, {
        expedienteId: EXP_1,
        cutExpediente: 'EXP-2026-000020',
        areaOrigenId: AREA_SEC,
        areaDestinoIds: [AREA_DSI],
        usuarioActorId: USER_SEC,
        tipoDocumentoSustento: 'MEMORANDO',
        numeroDocumentoSustento: 'MEM-9999-2026-INVENTADO',
        documentoSustentoId: DOC_MEM,
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('3. Rechazo de documento perteneciente a otro expediente', async () => {
    const client = mockDocInstClient({
      documento_id: DOC_MEM,
      tipo_codigo: 'MEMORANDUM',
      numero_oficial: 'MEM-0001-2026-SEC',
      estado: 'EMITIDO_FIRMADO',
      expediente_id: EXP_OTRO,
      cut_referencia: 'EXP-2026-999999',
      area_emisora_codigo: 'SEC',
      creado_por: USER_SEC,
      s3_key: 'docucore/mem.pdf',
      sha256_pdf: SHA_OK,
      estructura_json: null,
      tiene_firma_demo: true,
      tiene_confirmacion_op: false,
    });

    await expect(
      validarSustentoDocumentalRealParaDerivacion(client, {
        expedienteId: EXP_1,
        cutExpediente: 'EXP-2026-000020',
        areaOrigenId: AREA_SEC,
        areaDestinoIds: [AREA_DSI],
        usuarioActorId: USER_SEC,
        tipoDocumentoSustento: 'MEMORANDO',
        documentoSustentoId: DOC_MEM,
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('4. Rechazo de documento anulado', async () => {
    const client = mockDocInstClient({
      documento_id: DOC_MEM,
      tipo_codigo: 'MEMORANDUM',
      numero_oficial: 'MEM-0001-2026-SEC',
      estado: 'ANULADO',
      expediente_id: EXP_1,
      cut_referencia: 'EXP-2026-000020',
      area_emisora_codigo: 'SEC',
      creado_por: USER_SEC,
      s3_key: 'docucore/mem.pdf',
      sha256_pdf: SHA_OK,
      estructura_json: null,
      tiene_firma_demo: true,
      tiene_confirmacion_op: false,
    });

    await expect(
      validarSustentoDocumentalRealParaDerivacion(client, {
        expedienteId: EXP_1,
        cutExpediente: 'EXP-2026-000020',
        areaOrigenId: AREA_SEC,
        areaDestinoIds: [AREA_DSI],
        usuarioActorId: USER_SEC,
        documentoSustentoId: DOC_MEM,
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('5. Rechazo de borradores', async () => {
    const client = mockDocInstClient({
      documento_id: DOC_MEM,
      tipo_codigo: 'MEMORANDUM',
      numero_oficial: null,
      estado: 'BORRADOR',
      expediente_id: EXP_1,
      cut_referencia: 'EXP-2026-000020',
      area_emisora_codigo: 'SEC',
      creado_por: USER_SEC,
      s3_key: null,
      sha256_pdf: null,
      estructura_json: null,
      tiene_firma_demo: false,
      tiene_confirmacion_op: false,
    });

    await expect(
      validarSustentoDocumentalRealParaDerivacion(client, {
        expedienteId: EXP_1,
        cutExpediente: 'EXP-2026-000020',
        areaOrigenId: AREA_SEC,
        areaDestinoIds: [AREA_DSI],
        usuarioActorId: USER_SEC,
        documentoSustentoId: DOC_MEM,
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('6. Rechazo de documento no pertinente para la actuación', async () => {
    const client = mockDocInstClient({
      documento_id: DOC_MEM,
      tipo_codigo: 'REQUERIMIENTO_MATERIALES',
      numero_oficial: 'REQ-MAT-0001-2026-SEC',
      estado: 'APROBADO',
      expediente_id: EXP_1,
      cut_referencia: 'EXP-2026-000020',
      area_emisora_codigo: 'SEC',
      creado_por: USER_SEC,
      s3_key: 'docucore/req.pdf',
      sha256_pdf: SHA_OK,
      estructura_json: null,
      tiene_firma_demo: false,
      tiene_confirmacion_op: true,
    });

    await expect(
      validarSustentoDocumentalRealParaDerivacion(client, {
        expedienteId: EXP_1,
        cutExpediente: 'EXP-2026-000020',
        areaOrigenId: AREA_SEC,
        areaDestinoIds: [AREA_DSI],
        usuarioActorId: USER_SEC,
        documentoSustentoId: DOC_MEM,
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('7. Derivación válida mediante memorando real emitido y firmado', async () => {
    const client = mockDocInstClient({
      documento_id: DOC_MEM,
      tipo_codigo: 'MEMORANDUM',
      numero_oficial: 'MEM-0001-2026-SEC',
      estado: 'EMITIDO_FIRMADO',
      expediente_id: EXP_1,
      cut_referencia: 'EXP-2026-000020',
      area_emisora_codigo: 'SEC',
      creado_por: USER_SEC,
      s3_key: 'docucore/mem-0001.pdf',
      sha256_pdf: SHA_OK,
      estructura_json: JSON.stringify({ destinatarioAreaCodigo: 'COORD_DSI' }),
      tiene_firma_demo: true,
      tiene_confirmacion_op: false,
    });

    const verif = await validarSustentoDocumentalRealParaDerivacion(client, {
      expedienteId: EXP_1,
      cutExpediente: 'EXP-2026-000020',
      areaOrigenId: AREA_SEC,
      areaDestinoIds: [AREA_DSI],
      usuarioActorId: USER_SEC,
      tipoDocumentoSustento: 'MEMORANDO',
      documentoSustentoId: DOC_MEM,
    });

    expect(verif).toMatchObject({
      origen: 'DOCUMENTO_INSTITUCIONAL',
      documentoId: DOC_MEM,
      tipoCodigo: 'MEMORANDUM',
      numeroOficial: 'MEM-0001-2026-SEC',
      modalidadFirma: 'FIRMA_DIGITAL',
    });
  });

  it('8. Derivación válida mediante proveído generado y persistido (correlativo + PDF A4 + SHA-256)', async () => {
    const sqlLog: string[] = [];
    const client = {
      query: vi.fn(async (sql: string) => {
        sqlLog.push(sql);
        if (sql.includes('FROM sigd_org.institucion')) return { rows: [{ institucion_id: INST_ID }] };
        if (sql.includes('FROM sigd_auth.cuenta_usuario u')) {
          return { rows: [{ nombre: 'Secretario Académico', cargo: 'Secretario Académico' }] };
        }
        if (sql.includes('FROM sigd_org.area WHERE area_id = $1::uuid')) {
          return { rows: [{ codigo: 'SEC', nombre: 'Secretaría Académica' }] };
        }
        if (sql.includes('INSERT INTO sigd_doc.correlativo_serie')) {
          return { rows: [{ ultimo_correlativo: 7 }] };
        }
        if (sql.includes('SELECT EXISTS (SELECT 1 FROM sigd_doc.expediente')) {
          return { rows: [{ existe: true }] };
        }
        if (sql.includes('FROM sigd_doc.documento_adjunto')) return { rows: [] };
        if (sql.includes('FROM sigd_doc.tipo_documento')) return { rows: [{ tipo_documental_id: 'tipo-prov' }] };
        if (sql.includes('INSERT INTO sigd_doc.documento_adjunto')) return { rows: [{ documento_adjunto_id: 'adj-prov-1' }] };
        if (sql.includes('FROM sigd_tra.expediente_documento_folio')) return { rows: [{ folio_inicio: 2 }] };
        return { rows: [] };
      }),
    } as unknown as PoolClient;

    const prov = await generarYPersistirProveidoDerivacionReal(client, {
      expedienteId: EXP_1,
      cutExpediente: 'EXP-2026-000020',
      areaOrigenId: AREA_SEC,
      areaDestinoId: AREA_DSI,
      usuarioActorId: USER_SEC,
      proveido: 'Derivar a Coordinación DSI para consolidación académica de 6 semestres.',
    });

    expect(prov.origen).toBe('PROVEIDO_GENERADO');
    expect(prov.tipoCodigo).toBe('PROVEIDO_DERIVACION');
    expect(prov.numeroOficial).toMatch(/^PROV-0007-\d{4}-SEC$/);
    expect(prov.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(sqlLog.some((s) => s.includes('INSERT INTO sigd_doc.documento_institucional'))).toBe(true);
    expect(sqlLog.some((s) => s.includes('INSERT INTO sigd_doc.correlativo_serie'))).toBe(true);
    expect(sqlLog.some((s) => s.includes('INSERT INTO sigd_tra.expediente_documento_folio'))).toBe(true);
  });

  it('9. Envío de documento físico digitalizado para revisión (sin marcarlo como aprobado)', async () => {
    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('SELECT codigo FROM sigd_org.area WHERE area_id = $1::uuid')) return { rows: [{ codigo: 'COORD_DSI' }] };
        if (sql.includes('SELECT codigo FROM sigd_org.area WHERE area_id = ANY')) return { rows: [{ codigo: 'SEC' }] };
        if (sql.includes('FROM sigd_doc.documento_institucional d')) return { rows: [] };
        if (sql.includes('FROM sigd_doc.documento_adjunto da')) {
          return {
            rows: [
              {
                documento_adjunto_id: DOC_FIS,
                expediente_id: EXP_1,
                nombre_archivo: 'registro_notas_firmado_dsi.pdf',
                s3_key: 'expedientes/2026/fisico.pdf',
                sha256: SHA_OK,
                tipo_codigo: 'DOCUMENTO_DIGITALIZADO',
                modalidad_origen: 'FISICO_DIGITALIZADO',
                categoria_fisica: 'REGISTRO_NOTAS',
                estado_revision: 'PENDIENTE_VERIFICACION',
                es_sustento_obligatorio: true,
              },
            ],
          };
        }
        return { rows: [] };
      }),
    } as unknown as PoolClient;

    const verif = await validarSustentoDocumentalRealParaDerivacion(client, {
      expedienteId: EXP_1,
      cutExpediente: 'EXP-2026-000020',
      areaOrigenId: AREA_DSI,
      areaDestinoIds: [AREA_SEC],
      usuarioActorId: USER_DSI,
      tipoDocumentoSustento: 'DOCUMENTO_DIGITALIZADO',
      documentoSustentoId: DOC_FIS,
      requiereConformidadSustentoFisico: false,
    });

    expect(verif.origen).toBe('DOCUMENTO_FISICO_DIGITALIZADO');
    expect(verif.modalidadFirma).toBe('FISICO_DIGITALIZADO_PARA_REVISION');
    expect(verif.estadoRevisionFisico).toBe('PENDIENTE_VERIFICACION');
  });

  it('10. Bloqueo de actuación que requiere conformidad todavía pendiente sobre documento físico obligatorio', async () => {
    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_tra.expediente e')) {
          return {
            rowCount: 1,
            rows: [{ expediente_id: EXP_1, estado_actual: 'EN_REVISION', area_actual_id: AREA_SEC, es_propio_actor: false }],
          };
        }
        if (sql.includes('FROM sigd_doc.documento_digitalizado_meta dm')) {
          return {
            rows: [
              {
                documento_adjunto_id: DOC_FIS,
                nombre_archivo: 'registro_notas_firmado_dsi.pdf',
                estado_revision: 'PENDIENTE_VERIFICACION',
                categoria_fisica: 'REGISTRO_NOTAS',
              },
            ],
          };
        }
        return { rows: [] };
      }),
    } as unknown as PoolClient;

    await expect(exigirConformidadDocumentosFisicosObligatorios(client, EXP_1)).rejects.toMatchObject({
      status: 409,
      code: 'CONFORMIDAD_DOCUMENTO_FISICO_PENDIENTE',
    });

    await expect(
      atenderExpediente(
        client,
        EXP_1,
        { resultado_resumen: 'Intento de cierre con físico sin conformidad' },
        { verificarConformidadFisicos: true },
      ),
    ).rejects.toMatchObject({
      status: 409,
      code: 'CONFORMIDAD_DOCUMENTO_FISICO_PENDIENTE',
    });
  });

  it('11. Observación, devolución y subsanación conservando intacto el documento original', async () => {
    const ahora = new Date('2026-12-04T12:00:00Z');
    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_doc.comunicacion_destinatario cd')) {
          return {
            rows: [
              {
                entrega_id: ENT_1,
                comunicacion_id: COM_1,
                area_destino_id: AREA_DSI,
                usuario_destino_id: null,
                es_envio_nominado: false,
                rol_destinatario: 'PRINCIPAL',
                estado_destinatario: 'RECEPCION_CONFIRMADA',
                version_concurrencia: 1,
                documento_id: DOC_MEM,
                tipo_codigo: 'MEMORANDUM',
                area_emisora_id: AREA_SEC,
                enviado_por_usuario_id: USER_SEC,
                estado_comunicacion: 'EN_CURSO',
                institucion_id: INST_ID,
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
    const pool = { connect: vi.fn(async () => client) };
    const actorDsi = crearActor({
      usuarioId: USER_DSI,
      roles: ['COORDINADOR_AREA'],
      areaActivaId: AREA_DSI,
      areaActivaCodigo: 'COORD_DSI',
    });

    const obs = await observarYDevolverEntrega(
      pool as never,
      ENT_1,
      { motivo: 'Falta incluir el código de matrícula y periodo de ingreso del solicitante.' },
      actorDsi,
    );
    expect(obs.estadoNuevo).toBe('PENDIENTE_INFO_COMPLEMENTARIA');

    // Intento de sobrescribir/reutilizar el mismo documento original rechazado
    await expect(
      verificarSubsanacionEntrega(
        pool as never,
        ENT_1,
        { documentoSubsanacionId: DOC_MEM, conforme: true, observaciones: 'Mismo documento' },
        actorDsi,
      ),
    ).rejects.toMatchObject({ status: 400 });

    // Subsanación con documento nuevo conservando el original
    const sub = await verificarSubsanacionEntrega(
      pool as never,
      ENT_1,
      { documentoSubsanacionId: DOC_SUB, conforme: true, observaciones: 'Subsanación verificada con nuevo documento.' },
      actorDsi,
    );
    expect(sub.conforme).toBe(true);
    expect(sub.estadoNuevo).toBe('EN_ATENCION');
    expect(sub.documentoSubsanacionId).toBe(DOC_SUB);
  });

  it('12. Firma / confirmación operativa NO deriva automáticamente el expediente', async () => {
    // confirmarDocumentoOperativoParaEnvio nunca inserta en sigd_rut.movimiento_tramite ni genera ExpedienteDerivado
    const sqls: string[] = [];
    const client = {
      query: vi.fn(async (sql: string) => {
        sqls.push(sql);
        if (sql.includes('FROM sigd_doc.documento_institucional d')) {
          return {
            rows: [
              {
                documento_id: DOC_MEM,
                institucion_id: INST_ID,
                tipo_codigo: 'PROVEIDO_DERIVACION',
                estado: 'BORRADOR',
                version: 1,
                creado_por: USER_SEC,
                area_emisora_codigo: 'SEC',
                area_emisora_id: AREA_SEC,
                destinatario: 'Coordinación DSI',
                cargo_destinatario: null,
                destinatarios_multiples: [],
                asunto: 'Proveído de pase',
                referencia: 'EXP-2026-000020',
                cut_referencia: 'EXP-2026-000020',
                expediente_id: EXP_1,
                cuerpo: 'Se remite para verificación académica.',
                antecedentes: null,
                conclusiones: null,
                fecha_documento: '2026-12-04',
                numero_oficial: 'PROV-0001-2026-SEC',
                estructura_json: '{}',
              },
            ],
          };
        }
        if (sql.includes('FROM sigd_doc.documento_item_solicitud')) return { rows: [] };
        if (sql.includes('FROM sigd_org.institucion')) {
          return { rows: [{ institucion_id: INST_ID, nombre: 'IESTP Suiza', abreviatura: 'SUIZA', ruc: '20123456789' }] };
        }
        if (sql.includes('FROM sigd_auth.cuenta_usuario')) {
          return { rows: [{ nombre: 'Secretario', cargo: 'Secretario', area_codigo: 'SEC', area_nombre: 'SEC' }] };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    const pool = { connect: vi.fn(async () => client) };
    const { confirmarDocumentoOperativoParaEnvio } = await import(
      '../../../../src/domains/docucore/comunicacionEnvio.service.js'
    );
    const conf = await confirmarDocumentoOperativoParaEnvio(
      pool as never,
      DOC_MEM,
      { confirmacionExplicita: true, versionEsperada: 1 },
      crearActor(),
    );
    expect(conf.estado).toBe('APROBADO');
    expect(sqls.some((s) => s.includes('sigd_rut.movimiento_tramite'))).toBe(false);
  });

  it('13. Envío explícito ENVIAR Y DERIVAR ejecuta envío y derivación en la misma transacción consistente', async () => {
    vi.spyOn(docEditor, 'obtenerDirectorioOrganicoreDocumental').mockResolvedValue({
      areas: [
        { areaId: AREA_SEC, codigo: 'SEC', nombre: 'Secretaría Académica', areaPadreId: null, areaPadreCodigo: null, nivel: 2, path: 'a.DG.a.SEC', personalActivoCount: 2, tieneTitularOEncargado: true } as never,
        { areaId: AREA_DSI, codigo: 'COORD_DSI', nombre: 'Coordinación DSI', areaPadreId: AREA_SEC, areaPadreCodigo: 'SEC', nivel: 3, path: 'a.DG.a.SEC.a.COORD_DSI', personalActivoCount: 2, tieneTitularOEncargado: true } as never,
      ],
      autoridades: [],
      programasEstudio: [],
      redactorActual: { usuarioId: USER_SEC, nombre: 'Secretario', cargo: 'Secretario', areaCodigo: 'SEC', areaNombre: 'SEC' },
      politicaAutoridad: 'demo',
    });

    const txEvents: string[] = [];
    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
          txEvents.push(sql);
          return { rows: [] };
        }
        if (sql.includes('FROM sigd_doc.documento_institucional d')) {
          return {
            rows: [
              {
                documento_id: DOC_MEM,
                institucion_id: INST_ID,
                tipo_codigo: 'MEMORANDUM',
                estado: 'EMITIDO_FIRMADO',
                version: 1,
                creado_por: USER_SEC,
                area_emisora_codigo: 'SEC',
                area_emisora_id: AREA_SEC,
                area_emisora_nombre: 'Secretaría Académica',
                asunto: 'Solicitud de antecedentes 6 semestres',
                expediente_id: EXP_1,
                cut_referencia: 'EXP-2026-000020',
                numero_oficial: 'MEM-0001-2026-SEC',
                s3_bucket: 'sigd-expedientes',
                s3_key: 'docucore/mem-0001.pdf',
                sha256_pdf: SHA_OK,
                estructura_json: JSON.stringify({ destinatarioAreaCodigo: 'COORD_DSI' }),
                preparacion_json: JSON.stringify({ firmantes: [] }),
                firma_demo_json: JSON.stringify({ sha256PdfFirmado: SHA_OK }),
                pdf_firmado_json: JSON.stringify({ sha256PdfFirmado: SHA_OK, s3KeyFirmado: 'docucore/mem-0001.pdf', s3BucketFirmado: 'sigd-expedientes' }),
                confirmacion_op_json: null,
              },
            ],
          };
        }
        if (sql.includes('FROM sigd_doc.comunicacion_institucional') && sql.includes('idempotency_key')) return { rows: [] };
        if (sql.includes('FROM sigd_doc.documento_institucional_evento')) return { rows: [] };
        if (sql.includes('FROM sigd_doc.comunicacion_institucional') && sql.includes('idempotency_payload_sha256')) return { rows: [] };
        if (sql.includes('INSERT INTO sigd_doc.comunicacion_institucional')) {
          txEvents.push('INSERT_COM');
          return { rows: [{ comunicacion_id: COM_1, enviado_en: new Date('2026-12-04T12:00:00Z') }] };
        }
        if (sql.includes('INSERT INTO sigd_doc.comunicacion_destinatario')) {
          return { rows: [{ entrega_id: ENT_1 }] };
        }
        if (sql.includes('FROM sigd_tra.expediente e')) {
          return {
            rowCount: 1,
            rows: [{ expediente_id: EXP_1, codigo_expediente: 'EXP-2026-000020', estado_actual: 'EN_REVISION', area_actual_id: AREA_SEC, secuencia: '3', es_propio_actor: false }],
          };
        }
        if (sql.includes('FROM sigd_org.area') && sql.includes('WHERE area_id = $1::uuid')) {
          return { rowCount: 1, rows: [{ area_id: AREA_DSI, vigente: true, nombre: 'Coordinación DSI' }] };
        }
        if (sql.includes('FROM information_schema.columns')) {
          return { rows: [{ data_type: 'uuid' }] };
        }
        if (sql.includes('INSERT INTO sigd_rut.movimiento_tramite')) {
          txEvents.push('INSERT_MOV');
          return { rows: [{ id_movimiento: 'mov-001', secuencia: '4' }] };
        }
        if (sql.includes('FROM sigd_doc.comunicacion_institucional ci') && sql.includes('WHERE ci.comunicacion_id = $1::uuid')) {
          return {
            rows: [
              {
                comunicacion_id: COM_1,
                documento_id: DOC_MEM,
                version_documento: 1,
                area_emisora_id: AREA_SEC,
                area_emisora_codigo: 'SEC',
                area_emisora_nombre_snapshot: 'Secretaría Académica',
                enviado_por_usuario_id: USER_SEC,
                enviado_por_nombre_snapshot: 'Secretario Académico Demo',
                enviado_por_cargo_snapshot: 'Secretario Académico',
                nivel_actuacion: 'TECNICO',
                tipo_respaldo_emision: 'FIRMA_DIGITAL_DNIE_DEMO',
                expediente_id: EXP_1,
                cut_referencia: 'EXP-2026-000020',
                asunto_snapshot: 'Solicitud de antecedentes 6 semestres',
                estado_comunicacion: 'ENVIADA',
                es_demostracion_academica: true,
                emision_oficial: false,
                observacion_envio: null,
                enviado_en: new Date('2026-12-04T12:00:00Z'),
                cantidad_adjuntos: '0',
              },
            ],
          };
        }
        if (sql.includes('FROM sigd_doc.comunicacion_destinatario') && sql.includes('WHERE comunicacion_id = $1::uuid')) {
          return {
            rows: [
              {
                entrega_id: ENT_1,
                area_destino_id: AREA_DSI,
                area_destino_codigo: 'COORD_DSI',
                area_destino_nombre_snapshot: 'Coordinación DSI',
                usuario_destino_id: null,
                usuario_destino_nombre_snapshot: null,
                usuario_destino_cargo_snapshot: null,
                es_envio_nominado: false,
                rol_destinatario: 'PRINCIPAL',
                finalidad: 'PARA_RESPUESTA',
                estado_destinatario: 'ENTREGADO',
                fecha_limite: null,
                creado_en: new Date('2026-12-04T12:00:00Z'),
              },
            ],
          };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    const pool = { connect: vi.fn(async () => client) };

    const dist = await enviarComunicacionInstitucional(
      pool as never,
      DOC_MEM,
      {
        idempotencyKey: 'envio-derivar-001',
        destinatarios: [{ areaId: AREA_DSI, rolDestinatario: 'PRINCIPAL', finalidad: 'PARA_RESPUESTA' }],
        derivarExpedienteConEnvio: {
          areaDestinoId: AREA_DSI,
          proveido: 'Remitir con Memorando MEM-0001-2026-SEC para consolidar notas de 6 semestres',
        },
      },
      crearActor(),
    );

    expect(dist.comunicacionId).toBe(COM_1);
    expect(dist.derivacionAplicada).toMatchObject({
      derivacionId: 'mov-001',
      nuevoEstado: 'DERIVADO',
      areaDestinoId: AREA_DSI,
      documentoSustentoId: DOC_MEM,
    });
    expect(txEvents).toEqual(['BEGIN', 'INSERT_COM', 'INSERT_MOV', 'COMMIT']);
  });

  it('14. Fallo durante el envío/derivación hace ROLLBACK completo sin estados parciales inconsistentes', async () => {
    vi.spyOn(docEditor, 'obtenerDirectorioOrganicoreDocumental').mockResolvedValue({
      areas: [
        { areaId: AREA_SEC, codigo: 'SEC', nombre: 'Secretaría Académica', areaPadreId: null, areaPadreCodigo: null, nivel: 2, path: 'a.DG.a.SEC', personalActivoCount: 2, tieneTitularOEncargado: true } as never,
        { areaId: AREA_DSI, codigo: 'COORD_DSI', nombre: 'Coordinación DSI', areaPadreId: AREA_SEC, areaPadreCodigo: 'SEC', nivel: 3, path: 'a.DG.a.SEC.a.COORD_DSI', personalActivoCount: 2, tieneTitularOEncargado: true } as never,
      ],
      autoridades: [],
      programasEstudio: [],
      redactorActual: { usuarioId: USER_SEC, nombre: 'Secretario', cargo: 'Secretario', areaCodigo: 'SEC', areaNombre: 'SEC' },
      politicaAutoridad: 'demo',
    });

    const txEvents: string[] = [];
    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
          txEvents.push(sql);
          return { rows: [] };
        }
        if (sql.includes('FROM sigd_doc.documento_institucional d')) {
          return {
            rows: [
              {
                documento_id: DOC_MEM,
                institucion_id: INST_ID,
                tipo_codigo: 'MEMORANDUM',
                estado: 'EMITIDO_FIRMADO',
                version: 1,
                creado_por: USER_SEC,
                area_emisora_codigo: 'SEC',
                area_emisora_id: AREA_SEC,
                area_emisora_nombre: 'Secretaría Académica',
                asunto: 'Solicitud de antecedentes',
                expediente_id: EXP_1,
                cut_referencia: 'EXP-2026-000020',
                numero_oficial: 'MEM-0001-2026-SEC',
                s3_bucket: 'sigd-expedientes',
                s3_key: 'docucore/mem-0001.pdf',
                sha256_pdf: SHA_OK,
                estructura_json: JSON.stringify({ destinatarioAreaCodigo: 'COORD_DSI' }),
                preparacion_json: JSON.stringify({ firmantes: [] }),
                firma_demo_json: JSON.stringify({ sha256PdfFirmado: SHA_OK }),
                pdf_firmado_json: JSON.stringify({ sha256PdfFirmado: SHA_OK, s3KeyFirmado: 'docucore/mem-0001.pdf', s3BucketFirmado: 'sigd-expedientes' }),
                confirmacion_op_json: null,
              },
            ],
          };
        }
        if (sql.includes('INSERT INTO sigd_doc.comunicacion_institucional')) {
          txEvents.push('INSERT_COM');
          return { rows: [{ comunicacion_id: COM_1, enviado_en: new Date() }] };
        }
        if (sql.includes('INSERT INTO sigd_doc.comunicacion_destinatario')) return { rows: [{ entrega_id: ENT_1 }] };
        if (sql.includes('FROM sigd_tra.expediente e')) {
          // Simular fallo durante el paso de derivación (p. ej. expediente bloqueado o estado inválido)
          throw new Error('FALLO_TRANSACCIONAL_SIMULADO_DERIVACION');
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    const pool = { connect: vi.fn(async () => client) };

    await expect(
      enviarComunicacionInstitucional(
        pool as never,
        DOC_MEM,
        {
          idempotencyKey: 'envio-fallo-001',
          destinatarios: [{ areaId: AREA_DSI, rolDestinatario: 'PRINCIPAL', finalidad: 'PARA_RESPUESTA' }],
          derivarExpedienteConEnvio: {
            areaDestinoId: AREA_DSI,
            proveido: 'Derivar con fallo simulado para comprobar rollback atómico',
          },
        },
        crearActor(),
      ),
    ).rejects.toThrow('FALLO_TRANSACCIONAL_SIMULADO_DERIVACION');

    expect(txEvents).toEqual(['BEGIN', 'INSERT_COM', 'ROLLBACK']);
  });

  it('15. Prevención de duplicados por idempotency_key en derivaciones concurrentes o reintentos', async () => {
    const inserts: string[] = [];
    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_tra.expediente e')) {
          return {
            rowCount: 1,
            rows: [{ expediente_id: EXP_1, codigo_expediente: 'EXP-2026-000020', estado_actual: 'EN_REVISION', area_actual_id: AREA_SEC, secuencia: '3', es_propio_actor: false }],
          };
        }
        if (sql.includes('FROM sigd_org.area') && sql.includes('WHERE area_id = $1::uuid')) {
          return { rowCount: 1, rows: [{ area_id: AREA_DSI, vigente: true, nombre: 'Coordinación DSI' }] };
        }
        if (sql.includes('FROM information_schema.columns')) return { rows: [{ data_type: 'uuid' }] };
        if (sql.includes('FROM sigd_rut.movimiento_tramite') && sql.includes('clave_idempotencia')) {
          return { rows: [{ id_movimiento: 'mov-existente-123' }] };
        }
        if (sql.includes('INSERT INTO sigd_rut.movimiento_tramite')) {
          inserts.push(sql);
          return { rows: [{ id_movimiento: 'mov-duplicado', secuencia: '4' }] };
        }
        return { rows: [] };
      }),
    } as unknown as PoolClient;

    const r = await derivarExpediente(
      client,
      EXP_1,
      {
        destinos: [{ area_destino_id: AREA_DSI, es_copia: false }],
        proveido: 'Reintento de derivación con misma clave de idempotencia',
        documento_sustento_id: DOC_MEM,
        idempotency_key: 'idem-reintento-777',
      },
      { exigirSustentoReal: true },
    );

    expect(r.reutilizadoPorIdempotencia).toBe(true);
    expect(r.derivacionId).toBe('mov-existente-123');
    expect(inserts).toHaveLength(0);
  });

  it('16. Protección dinámica de competencias por procedimiento en asignaciones internas (bloquea apoyo en SUZ26-035 y permite apoyo en trámite administrativo)', async () => {
    // 16a: En SUZ26-035 dentro de COORD_DSI (exige Coordinador), aunque el documento sea un MEMORANDUM, NO se permite delegar a personal de apoyo sin competencia
    const clientBloqueo = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_doc.comunicacion_destinatario cd')) {
          return {
            rows: [
              {
                entrega_id: ENT_1,
                comunicacion_id: COM_1,
                area_destino_id: AREA_DSI,
                area_destino_codigo: 'COORD_DSI',
                es_envio_nominado: false,
                usuario_destino_id: null,
                rol_destinatario: 'PRINCIPAL',
                finalidad: 'PARA_RESPUESTA',
                estado_destinatario: 'RECEPCION_CONFIRMADA',
                version_concurrencia: 1,
                tipo_codigo: 'PROVEIDO_DERIVACION', // incluso con un tipo operativo, el procedimiento SUZ26-035 en COORD_DSI exige Coordinador!
                documento_id: DOC_MEM,
                expediente_id: EXP_1,
              },
            ],
          };
        }
        if (sql.includes('FROM sigd_auth.cuenta_usuario u')) {
          return {
            rows: [
              {
                id_usuario: USER_APOYO,
                nombre: 'Secretaria Apoyo DSI',
                cargo_nombre: 'Secretaria de Apoyo',
                roles: ['GESTOR_APOYO_AREA'],
                pertenece: true,
              },
            ],
          };
        }
        if (sql.includes('FROM sigd_doc.expediente e')) {
          return {
            rows: [
              {
                procedimiento_codigo: 'SUZ26-035',
                procedimiento_nombre: 'Certificado de Estudios Superiores (6 semestres)',
                tiene_evaluador_activo: false,
              },
            ],
          };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    const poolBloqueo = { connect: vi.fn(async () => clientBloqueo) };
    const actorCoord = crearActor({
      usuarioId: USER_DSI,
      roles: ['COORDINADOR_AREA'],
      areaActivaId: AREA_DSI,
      areaActivaCodigo: 'COORD_DSI',
    });

    await expect(
      asignarEntregaInterna(
        poolBloqueo as never,
        ENT_1,
        { asignadoAUsuarioId: USER_APOYO, motivo: 'Delegación indebida en SUZ26-035' },
        actorCoord,
      ),
    ).rejects.toMatchObject({ status: 403 });

    // 16b: En un trámite/comunicación administrativa operativa que SÍ permite apoyo, se autoriza y registra auditoría completa
    const clientPermite = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_doc.comunicacion_destinatario cd')) {
          return {
            rows: [
              {
                entrega_id: ENT_1,
                comunicacion_id: COM_1,
                area_destino_id: AREA_ADM,
                area_destino_codigo: 'ADM',
                es_envio_nominado: false,
                usuario_destino_id: null,
                rol_destinatario: 'PRINCIPAL',
                finalidad: 'PARA_ATENCION',
                estado_destinatario: 'RECEPCION_CONFIRMADA',
                version_concurrencia: 1,
                tipo_codigo: 'SOLICITUD_INTERNA',
                documento_id: DOC_MEM,
                expediente_id: null,
              },
            ],
          };
        }
        if (sql.includes('FROM sigd_auth.cuenta_usuario u')) {
          return {
            rows: [
              {
                id_usuario: USER_APOYO,
                nombre: 'Asistente Administrativo ADM',
                cargo_nombre: 'Personal Administrativo',
                roles: ['GESTOR_APOYO_AREA'],
                pertenece: true,
              },
            ],
          };
        }
        if (sql.includes('INSERT INTO sigd_doc.comunicacion_asignacion_interna')) {
          return { rows: [{ asignacion_id: 'asig-001', creado_en: new Date('2026-12-04T12:00:00Z') }] };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    const poolPermite = { connect: vi.fn(async () => clientPermite) };
    const actorAdm = crearActor({
      usuarioId: USER_SEC,
      roles: ['JEFE_TRAMITE'],
      areaActivaId: AREA_ADM,
      areaActivaCodigo: 'ADM',
    });

    const asig = await asignarEntregaInterna(
      poolPermite as never,
      ENT_1,
      { asignadoAUsuarioId: USER_APOYO, motivo: 'Atención administrativa operativa de solicitud de insumos' },
      actorAdm,
    );
    expect(asig.asignacionId).toBe('asig-001');
    expect(asig.asignadoAUsuarioId).toBe(USER_APOYO);
    expect(asig.estado).toBe('ACTIVA');
  });
});
