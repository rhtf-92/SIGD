import { describe, expect, it, vi } from 'vitest';
import type { PoolClient } from 'pg';
import { validarSustentoDocumentalParaActuacion } from '../../../../src/domains/docucore/motorDocumental.service.js';
import { DerivarExpedienteSchema } from '../../../../src/domains/rutadoc/dto/derivarExpediente.dto.js';
import {
  derivarExpediente,
  resolverOperadorBigInt,
} from '../../../../src/domains/rutadoc/derivaciones.service.js';
import { crearContexto, runWithContext } from '../../../../src/shared/request-context/request-context.js';

const EXP_ID = '22222222-2222-4222-8222-222222222010';
const OTRO_EXP_ID = '22222222-2222-4222-8222-222222222099';
const AREA_MP = 'a0000000-0000-4000-8000-000000000010';
const AREA_SEC_ACAD = 'a0000000-0000-4000-8000-000000000012';
const DOC_PROV_ID = '55555555-5555-4555-8555-555555555701';
const DOC_INF_ID = '55555555-5555-4555-8555-555555555702';
const USER_MP = '11111111-1111-4111-8111-111111111010';
const USER_DIR = '11111111-1111-4111-8111-111111111002';
const SHA_VALIDO = 'e'.repeat(64);
const SHA_OTRO = 'f'.repeat(64);

function buildSustentoClient(opts: {
  tipo?: string;
  estado?: string;
  expedienteId?: string | null;
  areaEmisoraId?: string;
  sha?: string | null;
  habilitadoDerivar?: boolean;
  esOperativo?: boolean;
  estadoRevisionInf?: string;
  versionInf?: number;
  revisadoPorInf?: string | null;
}) {
  const tipo = opts.tipo ?? 'PROV';
  return {
    query: vi.fn(async (sql: string) => {
      if (sql.includes("to_regclass('sigd_doc.configuracion_tipo_documento')")) {
        return { rows: [{ cfg: 'ok', pol: 'ok', reg: 'ok', vinc: 'ok' }], rowCount: 1 };
      }
      if (sql.includes('FROM sigd_doc.documento_interno di')) {
        return {
          rows: [
            {
              documento_interno_id: tipo === 'INF' ? DOC_INF_ID : DOC_PROV_ID,
              tipo_documental_codigo: tipo,
              area_emisora_id: opts.areaEmisoraId ?? AREA_MP,
              area_destinataria_id: AREA_SEC_ACAD,
              expediente_id: opts.expedienteId === undefined ? EXP_ID : opts.expedienteId,
              estado: opts.estado ?? 'EMITIDO',
              numero_documento: tipo === 'PROV' ? null : 'INF-001-2026',
              sha256_preliminar: opts.sha === undefined ? SHA_VALIDO : opts.sha,
              sha256_firmado: null,
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes('FROM sigd_doc.configuracion_tipo_documento')) {
        return {
          rows: [
            {
              tipo_documental_id: '33333333-3333-4333-8333-333333333701',
              codigo: tipo,
              nombre: tipo,
              estado_implementacion: 'OPERATIVO',
              es_operativo: opts.esOperativo ?? true,
              vigente: true,
              plantilla_codigo: `${tipo}_A4_V1`,
              campos_requeridos: [],
              firma_requerida: tipo !== 'PROV',
              requiere_numeracion: tipo !== 'PROV',
              flujo_aprobacion: 'NINGUNO',
              admite_autonomo: true,
              requiere_expediente: false,
              admite_expediente: true,
              entrega_tipo: 'INTERNA',
              estados_permitidos: ['BORRADOR', 'EMITIDO'],
              formato_numeracion: null,
              prefijo_titulo_pdf: tipo,
              subtitulo_pdf: null,
              aprobado_oficial: false,
              observaciones: null,
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes('FROM sigd_doc.regla_actuacion_documental_rutadoc') && sql.includes('AS existe')) {
        return { rows: [{ existe: true }], rowCount: 1 };
      }
      if (sql.includes('SELECT r.modo_sustento')) {
        if (opts.habilitadoDerivar === false) {
          return { rows: [], rowCount: 0 };
        }
        return { rows: [{ modo_sustento: 'OPCIONAL' }], rowCount: 1 };
      }
      if (sql.includes('FROM sigd_doc.informe_tecnico_detalle')) {
        return {
          rows: [
            {
              estado_revision: opts.estadoRevisionInf ?? 'BORRADOR',
              version_documental: opts.versionInf ?? 1,
              revisado_por: opts.revisadoPorInf ?? null,
              creado_por: USER_MP,
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes('SELECT exige_estado_minimo')) {
        return { rows: [{ exige_estado_minimo: 'EMITIDO' }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }),
  } as unknown as PoolClient;
}

describe('Bloque 6A-2 — Derivaciones con Sustento Documental (Unitarias)', () => {
  it('DTO DerivarExpedienteSchema valida version_documental_esperada y sha256_documento_esperado', () => {
    const ok = DerivarExpedienteSchema.safeParse({
      destinos: [{ area_destino_id: AREA_SEC_ACAD, es_copia: false }],
      proveido: 'Derivar con proveído consolidado.',
      documento_interno_id: DOC_PROV_ID,
      version_documental_esperada: 2,
      sha256_documento_esperado: SHA_VALIDO,
    });
    expect(ok.success).toBe(true);

    const badSha = DerivarExpedienteSchema.safeParse({
      destinos: [{ area_destino_id: AREA_SEC_ACAD, es_copia: false }],
      proveido: 'Derivar con hash inválido.',
      documento_interno_id: DOC_PROV_ID,
      sha256_documento_esperado: 'hash-corto',
    });
    expect(badSha.success).toBe(false);
  });

  it('validarSustentoDocumentalParaActuacion (DERIVAR) rechaza expediente ajeno, área distinta, tipo no habilitado, borrador, versión y hash obsoletos', async () => {
    await expect(
      validarSustentoDocumentalParaActuacion(buildSustentoClient({ expedienteId: OTRO_EXP_ID }), {
        expedienteId: EXP_ID,
        accionRutaDoc: 'DERIVAR',
        areaOrigenId: AREA_MP,
        documentoInternoId: DOC_PROV_ID,
      }),
    ).rejects.toMatchObject({ code: 'DOCUMENTO_NO_VINCULADO_AL_EXPEDIENTE' });

    await expect(
      validarSustentoDocumentalParaActuacion(buildSustentoClient({ areaEmisoraId: AREA_SEC_ACAD }), {
        expedienteId: EXP_ID,
        accionRutaDoc: 'DERIVAR',
        areaOrigenId: AREA_MP,
        documentoInternoId: DOC_PROV_ID,
      }),
    ).rejects.toMatchObject({ code: 'DOCUMENTO_AREA_EMISORA_INCOMPATIBLE' });

    await expect(
      validarSustentoDocumentalParaActuacion(buildSustentoClient({ tipo: 'CONST', habilitadoDerivar: false }), {
        expedienteId: EXP_ID,
        accionRutaDoc: 'DERIVAR',
        areaOrigenId: AREA_MP,
        documentoInternoId: DOC_PROV_ID,
      }),
    ).rejects.toMatchObject({ code: 'TIPO_DOCUMENTO_NO_HABILITADO_DERIVACION' });

    await expect(
      validarSustentoDocumentalParaActuacion(buildSustentoClient({ estado: 'BORRADOR' }), {
        expedienteId: EXP_ID,
        accionRutaDoc: 'DERIVAR',
        areaOrigenId: AREA_MP,
        documentoInternoId: DOC_PROV_ID,
      }),
    ).rejects.toMatchObject({ code: 'DOCUMENTO_SUSTENTO_NO_CONSOLIDADO' });

    await expect(
      validarSustentoDocumentalParaActuacion(
        buildSustentoClient({ tipo: 'INF', estado: 'BORRADOR', estadoRevisionInf: 'REVISION_CONFORME', revisadoPorInf: USER_DIR, versionInf: 3 }),
        {
          expedienteId: EXP_ID,
          accionRutaDoc: 'DERIVAR',
          areaOrigenId: AREA_MP,
          documentoInternoId: DOC_INF_ID,
          versionDocumentalEsperada: 2,
        },
      ),
    ).rejects.toMatchObject({ code: 'CONFLICTO_VERSION_DOCUMENTO_SUSTENTO' });

    await expect(
      validarSustentoDocumentalParaActuacion(buildSustentoClient({ estado: 'EMITIDO', sha: SHA_VALIDO }), {
        expedienteId: EXP_ID,
        accionRutaDoc: 'DERIVAR',
        areaOrigenId: AREA_MP,
        documentoInternoId: DOC_PROV_ID,
        sha256DocumentoEsperado: SHA_OTRO,
      }),
    ).rejects.toMatchObject({ code: 'CONFLICTO_INTEGRIDAD_DOCUMENTO_SUSTENTO' });
  });

  it('validarSustentoDocumentalParaActuacion (DERIVAR) acepta PROV emitido e INF REVISION_CONFORME en sigd_lab con versión exacta', async () => {
    const provOk = await validarSustentoDocumentalParaActuacion(buildSustentoClient({ tipo: 'PROV', estado: 'EMITIDO' }), {
      expedienteId: EXP_ID,
      accionRutaDoc: 'DERIVAR',
      areaOrigenId: AREA_MP,
      documentoInternoId: DOC_PROV_ID,
      versionDocumentalEsperada: 1,
      sha256DocumentoEsperado: SHA_VALIDO,
    });
    expect(provOk?.documento_interno_id).toBe(DOC_PROV_ID);
    expect(provOk?.version_documental).toBe(1);

    const prevLab = process.env.SIGD_LAB_MODE;
    process.env.SIGD_LAB_MODE = 'true';
    try {
      const infOk = await validarSustentoDocumentalParaActuacion(
        buildSustentoClient({
          tipo: 'INF',
          estado: 'BORRADOR',
          estadoRevisionInf: 'REVISION_CONFORME',
          revisadoPorInf: USER_DIR,
          versionInf: 3,
        }),
        {
          expedienteId: EXP_ID,
          accionRutaDoc: 'DERIVAR',
          areaOrigenId: AREA_MP,
          documentoInternoId: DOC_INF_ID,
          versionDocumentalEsperada: 3,
          sha256DocumentoEsperado: SHA_VALIDO,
        },
      );
      expect(infOk?.documento_interno_id).toBe(DOC_INF_ID);
      expect(infOk?.version_documental).toBe(3);
      expect(infOk?.estado_revision).toBe('REVISION_CONFORME');
    } finally {
      process.env.SIGD_LAB_MODE = prevLab;
    }
  });

  it('derivarExpediente garantiza idempotencia verificando documento_interno_id y versión sin duplicar movimientos', async () => {
    const movIdExistente = '99999999-9999-4999-8999-999999999901';
    const buildIdemClient = () =>
      ({
        query: vi.fn(async (sql: string) => {
          if (sql.includes('WHERE clave_idempotencia = $1')) {
            return {
              rowCount: 1,
              rows: [
                {
                  id_movimiento: movIdExistente,
                  expediente_id: EXP_ID,
                  usuario_operador_id: resolverOperadorBigInt(USER_MP),
                  datos: {
                    areaId: AREA_SEC_ACAD,
                    proveido: 'Pase formal a SEC_ACAD',
                    documento_interno_id: DOC_PROV_ID,
                    version_documental_sustento: 1,
                  },
                },
              ],
            };
          }
          return { rows: [], rowCount: 0 };
        }),
      }) as unknown as PoolClient;

    await runWithContext(
      crearContexto({ correlation_id: 'cid-6a2', usuario_id: USER_MP, unidad_organica_id: AREA_MP }),
      async () => {
        const resMismo = await derivarExpediente(buildIdemClient(), EXP_ID, {
          destinos: [{ area_destino_id: AREA_SEC_ACAD, es_copia: false }],
          proveido: 'Pase formal a SEC_ACAD',
          clave_idempotencia: 'idem-6a2-001',
          documento_interno_id: DOC_PROV_ID,
          version_documental_esperada: 1,
        });
        expect(resMismo.idempotente).toBe(true);
        expect(resMismo.movimientos).toHaveLength(0);
        expect(resMismo.movimientoIdExistente).toBe(movIdExistente);

        await expect(
          derivarExpediente(buildIdemClient(), EXP_ID, {
            destinos: [{ area_destino_id: AREA_SEC_ACAD, es_copia: false }],
            proveido: 'Pase formal a SEC_ACAD',
            clave_idempotencia: 'idem-6a2-001',
            documento_interno_id: DOC_INF_ID,
            version_documental_esperada: 1,
          }),
        ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
      },
    );
  });
});
