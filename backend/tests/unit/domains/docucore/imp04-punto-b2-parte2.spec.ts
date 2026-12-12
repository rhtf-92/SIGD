import { describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import {
  activarVersionTecnicaPlantilla,
  crearPropuestaVersionPlantilla,
  editarVersionBorradorPlantilla,
  extraerSobreVersiones,
} from '../../../../src/domains/docucore/plantillasAdmin.service.js';
import {
  aprobarDocumentoInstitucional,
  calcularHashContenidoDocumento,
  observarDocumentoInstitucional,
  prepararDocumentoParaFirma,
} from '../../../../src/domains/docucore/flujoDocumental.service.js';
import {
  actualizarBorradorDocumento,
  transicionarEstadoDocumento,
} from '../../../../src/domains/docucore/documentosEditor.service.js';
import { obtenerPlantillaDocumental } from '../../../../src/domains/docucore/plantillasCatalogo.js';

const USER_REDACTOR = '11111111-1111-4111-8111-111111111111';
const USER_REVISOR = '22222222-2222-4222-8222-222222222222';
const USER_DIRECTOR = '33333333-3333-4333-8333-333333333333';
const DOC_ID = '44444444-4444-4444-8444-444444444444';
const INST_ID = '018f9805-51aa-7000-8111-2b00c3f00001';
const SERIE_ID = '55555555-5555-4555-8555-555555555555';

describe('IMP-04 Punto B Parte 2 — B4 Revisión/Aprobación, B6 Bandeja, B7 Versionado Plantillas, B8 Preparación Firma', () => {
  it('B4: rechaza observación sin facultad o con motivo insuficiente, y rechaza autoridad cesada/inactiva', async () => {
    const queryCesada = vi.fn(async (sql: string) => {
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 };
      if (sql.includes('to_regclass')) return { rows: [{ tabla_plantilla: 'ok', tabla_correlativo: 'ok', tabla_documento: 'ok' }], rowCount: 1 };
      if (sql.includes('FROM sigd_doc.documento_institucional')) {
        return { rows: [{ documento_id: DOC_ID, estado: 'EN_REVISION', tipo_codigo: 'MEMORANDUM', area_emisora_codigo: 'SEC', version: 1, expediente_id: null }], rowCount: 1 };
      }
      if (sql.includes('FROM sigd_auth.cuenta_usuario u')) {
        return { rows: [{ activo: false, nombre: 'Autoridad Cesada', cargo: null, area_codigo: 'SEC', roles: [], es_encargado_dg: false, es_autoridad_area: false }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });
    const pool = { query: queryCesada, connect: vi.fn(async () => ({ query: queryCesada, release: vi.fn() })) } as unknown as Pool;

    // Motivo corto -> Zod error
    await expect(observarDocumentoInstitucional(pool, DOC_ID, { motivo: 'corto' }, USER_REVISOR)).rejects.toThrow();

    // Autoridad cesada -> 403 AUTORIDAD_NO_VIGENTE
    await expect(
      observarDocumentoInstitucional(pool, DOC_ID, { motivo: 'Falta sustento normativo en el análisis.' }, USER_REVISOR),
    ).rejects.toMatchObject({ status: 403, code: 'AUTORIDAD_NO_VIGENTE' });
  });

  it('B4: protege versión APROBADA contra edición silenciosa (409) e invalida aprobación solo con confirmación explícita', async () => {
    const clientQuery = vi.fn(async (sql: string) => {
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 };
      if (sql.includes('SELECT estado, creado_por::text')) {
        return { rows: [{ estado: 'APROBADO', creado_por: USER_REDACTOR, institucion_id: INST_ID, expediente_id: null, version: 2 }], rowCount: 1 };
      }
      if (sql.includes('UPDATE sigd_doc.documento_institucional')) {
        return {
          rows: [{
            documento_id: DOC_ID,
            tipo_codigo: 'MEMORANDUM',
            estado: 'BORRADOR',
            area_emisora_codigo: 'SEC',
            emisor_nombre: 'Redactor',
            destinatario: 'Dirección General',
            destinatarios_multiples: [],
            asunto: 'Asunto modificado',
            cuerpo: '<p>Modificado</p>',
            fecha_documento: '2026-11-28',
            version: 3,
            actualizado_en: '2026-11-28T17:00:00Z',
          }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 1 };
    });
    const pool = {
      query: vi.fn(async (sql: string) =>
        sql.includes('to_regclass')
          ? { rows: [{ tabla_plantilla: 'ok', tabla_correlativo: 'ok', tabla_documento: 'ok' }], rowCount: 1 }
          : { rows: [], rowCount: 0 },
      ),
      connect: vi.fn(async () => ({ query: clientQuery, release: vi.fn() })),
    } as unknown as Pool;

    // Sin invalidarAprobacion -> 409 VERSION_APROBADA_PROTEGIDA
    await expect(
      actualizarBorradorDocumento(
        pool,
        DOC_ID,
        { tipoCodigo: 'MEMORANDUM', destinatario: 'DG', asunto: 'Cambio silencioso', cuerpo: '<p>Alterado</p>' },
        USER_REDACTOR,
      ),
    ).rejects.toMatchObject({ status: 409, code: 'VERSION_APROBADA_PROTEGIDA' });

    // Con invalidarAprobacion: true -> vuelve a BORRADOR v3 y registra evento APROBACION_INVALIDADA
    const res = await actualizarBorradorDocumento(
      pool,
      DOC_ID,
      { tipoCodigo: 'MEMORANDUM', destinatario: 'DG', asunto: 'Cambio justificado', cuerpo: '<p>Ajuste</p>', invalidarAprobacion: true, versionEsperada: 2 },
      USER_REDACTOR,
    );
    expect(res.estado).toBe('BORRADOR');
    expect(res.version).toBe(3);
    expect(clientQuery).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO sigd_doc.documento_institucional_evento'),
      expect.arrayContaining(['APROBACION_INVALIDADA']),
    );
  });

  it('B4: bloquea aprobación de RESOLUCION_DIRECTORAL por usuario sin rol DIRECTOR y bloquea concurrencia en aprobación (409)', async () => {
    const queryNoDir = vi.fn(async (sql: string) => {
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 };
      if (sql.includes('to_regclass')) return { rows: [{ tabla_plantilla: 'ok', tabla_correlativo: 'ok', tabla_documento: 'ok' }], rowCount: 1 };
      if (sql.includes('FROM sigd_doc.documento_institucional')) {
        return { rows: [{ documento_id: DOC_ID, estado: 'EN_REVISION', tipo_codigo: 'RESOLUCION_DIRECTORAL', area_emisora_codigo: 'DG', version: 2, expediente_id: null, estructura_json: null }], rowCount: 1 };
      }
      if (sql.includes('FROM sigd_auth.cuenta_usuario u')) {
        return { rows: [{ activo: true, nombre: 'Secretario SEC', cargo: 'Secretario', area_codigo: 'SEC', roles: ['SECRETARIO'], es_encargado_dg: false, es_autoridad_area: true }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });
    const pool = { query: queryNoDir, connect: vi.fn(async () => ({ query: queryNoDir, release: vi.fn() })) } as unknown as Pool;

    await expect(aprobarDocumentoInstitucional(pool, DOC_ID, { versionEsperada: 1 }, USER_REVISOR)).rejects.toMatchObject({
      status: 409,
      code: 'CONFLICTO_CONCURRENCIA_APROBACION',
    });

    await expect(aprobarDocumentoInstitucional(pool, DOC_ID, { versionEsperada: 2 }, USER_REVISOR)).rejects.toMatchObject({
      status: 403,
    });
  });

  it('B7: preserva definiciones persistidas sin sobrescribirlas, bloquea edición de versión histórica (409) y mantiene es_oficial=false', async () => {
    const memoCat = obtenerPlantillaDocumental('MEMORANDUM')!;
    const sobrePersistido = extraerSobreVersiones(memoCat, {
      campos_schema: {
        versionVigente: 2,
        versiones: [
          { version: 1, estado: 'HISTORICA', oficial: false, estadoAprobacion: 'BORRADOR_TECNICO_PENDIENTE_APROBACION', nombre: 'Memorándum v1', descripcion: 'Desc 1', patronNomenclatura: 'MEM-{ANIO}-{AREA}-{CORRELATIVO}', prefijoSerie: 'MEM', encabezadoPrincipal: 'MEMORÁNDUM', subtitulo: 'Sub 1', pieNota: 'Pie', campos: [], motivoCambio: 'Inicial', creadoPor: null, creadoEn: '2026-11-28T00:00:00Z', activadoEn: '2026-11-28T00:00:00Z' },
          { version: 2, estado: 'VIGENTE_TECNICA_DEMO', oficial: false, estadoAprobacion: 'BORRADOR_TECNICO_PENDIENTE_APROBACION', nombre: 'Memorándum Personalizado BD', descripcion: 'Desc 2', patronNomenclatura: 'MEM-{ANIO}-{AREA}-{CORRELATIVO}', prefijoSerie: 'MEM', encabezadoPrincipal: 'MEMORÁNDUM', subtitulo: 'Sub 2', pieNota: 'Pie', campos: [], motivoCambio: 'Ajuste BD', creadoPor: USER_DIRECTOR, creadoEn: '2026-11-28T01:00:00Z', activadoEn: '2026-11-28T01:00:00Z' },
        ],
      },
    });
    expect(sobrePersistido.versionVigente).toBe(2);
    expect(sobrePersistido.versiones[1].nombre).toBe('Memorándum Personalizado BD');

    let camposSchemaDb: unknown = sobrePersistido;
    const clientQuery = vi.fn(async (sql: string, params?: unknown[]) => {
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 };
      if (sql.includes('SELECT * FROM sigd_doc.plantilla_documento')) {
        return { rows: [{ codigo: 'MEMORANDUM', nombre: 'Memorándum', categoria: 'COMUNICACION_INTERNA', clase_documental: 'COMUNICACION_OFICIAL', es_oficial: false, patron_nomenclatura: 'MEM-{ANIO}-{AREA}-{CORRELATIVO}', prefijo_serie: 'MEM', campos_schema: camposSchemaDb }], rowCount: 1 };
      }
      if (sql.includes('UPDATE sigd_doc.plantilla_documento')) {
        const jsonArg = params?.find((p) => typeof p === 'string' && p.includes('versionVigente')) as string;
        if (jsonArg) camposSchemaDb = JSON.parse(jsonArg);
        return { rows: [{ codigo: 'MEMORANDUM', nombre: 'Memorándum', categoria: 'COMUNICACION_INTERNA', clase_documental: 'COMUNICACION_OFICIAL', es_oficial: false, patron_nomenclatura: 'MEM-{ANIO}-{AREA}-{CORRELATIVO}', prefijo_serie: 'MEM', campos_schema: camposSchemaDb }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });
    const pool = {
      query: vi.fn(async (sql: string) =>
        sql.includes('to_regclass')
          ? { rows: [{ tabla_plantilla: 'ok', tabla_correlativo: 'ok', tabla_documento: 'ok' }], rowCount: 1 }
          : { rows: [], rowCount: 0 },
      ),
      connect: vi.fn(async () => ({ query: clientQuery, release: vi.fn() })),
    } as unknown as Pool;

    // Intentar editar v1 HISTORICA -> 409 VERSION_PLANTILLA_INMUTABLE
    await expect(
      editarVersionBorradorPlantilla(pool, 'MEMORANDUM', 1, { motivoCambio: 'Intento alterar histórica' }),
    ).rejects.toMatchObject({ status: 409, code: 'VERSION_PLANTILLA_INMUTABLE' });

    // Crear propuesta v3 -> BORRADOR_PROPUESTA, editar v3, activar técnica -> esOficial sigue FALSE y v2 pasa a HISTORICA
    const creada = await crearPropuestaVersionPlantilla(pool, 'MEMORANDUM', { motivoCambio: 'Propuesta v3 de prueba' }, USER_DIRECTOR);
    expect(creada.versionCreada.version).toBe(3);
    expect(creada.versionCreada.estado).toBe('BORRADOR_PROPUESTA');
    const activada = await activarVersionTecnicaPlantilla(pool, 'MEMORANDUM', 3);
    expect(activada.plantilla.esOficial).toBe(false);
    expect(activada.plantilla.versionVigente).toBe(3);
    expect(activada.plantilla.versiones.find((v) => v.version === 2)?.estado).toBe('HISTORICA');
  });

  it('B8: bloquea emisión oficial con plantilla no ratificada, exige aprobación intacta y garantiza idempotencia sin doble correlativo', async () => {
    const docBase = {
      documento_id: DOC_ID,
      institucion_id: INST_ID,
      tipo_codigo: 'MEMORANDUM',
      area_emisora_codigo: 'SEC',
      creado_por: USER_REDACTOR,
      aprobado_por: USER_DIRECTOR,
      destinatario: 'Dirección General',
      cargo_destinatario: 'Director General',
      destinatarios_multiples: [],
      asunto: 'Asunto aprobado',
      referencia: null,
      cut_referencia: null,
      cuerpo: '<p>Cuerpo aprobado</p>',
      antecedentes: null,
      conclusiones: null,
      fecha_documento: '2026-11-28',
      estado: 'APROBADO',
      version: 2,
      numero_oficial: null as string | null,
      numero_correlativo: null as number | null,
      sha256_pdf: null as string | null,
      s3_bucket: null as string | null,
      s3_key: null as string | null,
      expediente_id: null,
    };
    const hashAprobado = calcularHashContenidoDocumento(docBase, { plantillaVersion: 1 });
    let contadorSerie = 0;

    const clientQuery = vi.fn(async (sql: string) => {
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 };
      if (sql.includes('FROM sigd_doc.documento_institucional')) {
        return {
          rows: [{
            ...docBase,
            estructura_json: JSON.stringify({ plantillaVersion: 1 }),
            aprobacion_json: JSON.stringify({ versionAprobada: 2, sha256Contenido: hashAprobado }),
            preparacion_json: docBase.numero_oficial
              ? JSON.stringify({
                  versionAprobada: 2,
                  serieAnio: 2099,
                  prefijoSerie: 'MEM_TEST',
                  esPruebaSintetica: true,
                  emisionInstitucionalValida: false,
                  plantillaOficial: false,
                  plantillaVersion: 1,
                  firmantes: [{ orden: 1, rolEsperado: 'Secretario Académico', usuarioId: USER_REVISOR, nombre: 'Sec', cargo: 'Secretario', areaCodigo: 'SEC', obligatorio: true, estadoFirma: 'PENDIENTE', tipoAutoridad: 'OPERATIVO_COMPETENTE' }],
                })
              : null,
          }],
          rowCount: 1,
        };
      }
      if (sql.includes('FROM sigd_doc.plantilla_documento')) {
        return { rows: [{ es_oficial: false, patron_nomenclatura: '{PREFIJO}-{ANIO}-{AREA}-{CORRELATIVO}', prefijo_serie: 'MEM' }], rowCount: 1 };
      }
      if (sql.includes('FROM sigd_org.area a')) {
        return { rows: [{ id_usuario: USER_REVISOR, nombre: 'Secretario SEC', cargo: 'Secretario Académico', area_codigo: 'SEC', tipo_autoridad: 'OPERATIVO_COMPETENTE' }], rowCount: 1 };
      }
      if (sql.includes('FROM sigd_org.institucion')) {
        return { rows: [{ institucion_id: INST_ID, nombre: 'IESTP Suiza', abreviatura: 'IESTP SUIZA', ruc: '20493237123' }], rowCount: 1 };
      }
      if (sql.includes('FROM sigd_auth.cuenta_usuario cu')) {
        return { rows: [{ usuario: 'secretario.sec', correo: 'sec@iestpsuiza.edu.pe', cargo: 'Secretario Académico', area: 'Secretaría Académica', rol: 'SECRETARIO' }], rowCount: 1 };
      }
      if (sql.includes('FROM sigd_auth.cuenta_usuario u')) {
        return { rows: [{ nombre: 'Secretario SEC', cargo: 'Secretario Académico', area_codigo: 'SEC', area_nombre: 'Secretaría Académica' }], rowCount: 1 };
      }
      if (sql.includes('INSERT INTO sigd_doc.correlativo_serie')) {
        contadorSerie += 1;
        return { rows: [{ serie_id: SERIE_ID, ultimo_correlativo: contadorSerie, patron_nomenclatura: '{PREFIJO}-{ANIO}-{AREA}-{CORRELATIVO}', prefijo_serie: 'MEM_TEST' }], rowCount: 1 };
      }
      if (sql.includes('UPDATE sigd_doc.documento_institucional')) {
        docBase.estado = 'RESERVADO_PARA_FIRMA';
        docBase.numero_correlativo = contadorSerie;
        docBase.numero_oficial = `MEM_TEST-2099-SEC-000${contadorSerie}`;
        docBase.sha256_pdf = 'a'.repeat(64);
        docBase.s3_bucket = 'sigd-docucore-prefirma';
        docBase.s3_key = `docucore/prefirma/2099/memorandum/${DOC_ID}_v2.pdf`;
        return { rows: [docBase], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    });
    const pool = {
      query: vi.fn(async (sql: string) =>
        sql.includes('to_regclass')
          ? { rows: [{ tabla_plantilla: 'ok', tabla_correlativo: 'ok', tabla_documento: 'ok' }], rowCount: 1 }
          : { rows: [], rowCount: 0 },
      ),
      connect: vi.fn(async () => ({ query: clientQuery, release: vi.fn() })),
    } as unknown as Pool;

    // 1. Sin modoPruebaSintetica con plantilla no oficial -> 409 PLANTILLA_NO_RATIFICADA_PARA_EMISION_OFICIAL
    await expect(
      prepararDocumentoParaFirma(pool, DOC_ID, { anio: 2026 }, USER_DIRECTOR, { accesoGlobal: true }),
    ).rejects.toMatchObject({ status: 409, code: 'PLANTILLA_NO_RATIFICADA_PARA_EMISION_OFICIAL' });

    // 2. Preparación sintética controlada -> reserva correlativo 1 y calcula SHA-256 real
    const prep1 = await prepararDocumentoParaFirma(
      pool,
      DOC_ID,
      { modoPruebaSintetica: true, anio: 2099 },
      USER_DIRECTOR,
      { accesoGlobal: true },
    );
    expect(prep1.numeroOficial).toBe('MEM_TEST-2099-SEC-0001');
    expect(prep1.emisionInstitucionalValida).toBe(false);
    expect(prep1.reintentoIdempotente).toBe(false);
    expect(prep1.firmantes).toHaveLength(1);
    expect(contadorSerie).toBe(1);

    // 3. Reintento idempotente -> devuelve mismo correlativo sin consumir contadorSerie
    const prep2 = await prepararDocumentoParaFirma(
      pool,
      DOC_ID,
      { modoPruebaSintetica: true, anio: 2099 },
      USER_DIRECTOR,
      { accesoGlobal: true },
    );
    expect(prep2.reintentoIdempotente).toBe(true);
    expect(prep2.numeroOficial).toBe('MEM_TEST-2099-SEC-0001');
    expect(contadorSerie).toBe(1);

    // 4. Emisión directa sin firma obligatoria sigue bloqueada (409)
    await expect(
      transicionarEstadoDocumento(pool, DOC_ID, { estadoDestino: 'EMITIDO' }, USER_DIRECTOR, { accesoGlobal: true }),
    ).rejects.toMatchObject({ status: 409 });
  });
});
