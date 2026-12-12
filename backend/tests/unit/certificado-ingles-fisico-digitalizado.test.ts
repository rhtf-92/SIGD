import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { Pool, PoolClient } from 'pg';
import { detectarComandosTransaccionalesNivelSuperior, normalizarContenidoSql } from '../../src/db/migrate.js';
import {
  entregarYConcluirCertificadoIngles,
  proyectarCertificadoIngles,
  registrarVerificacionAcademicaIngles,
  reservarCorrelativoOficialCertificadoInglesParaFirma,
  vincularCertificadoInglesDigitalizado,
} from '../../src/domains/docucore/certificadoIngles.service.js';
import { consultarCertificadoDigitalizadoPorCvd } from '../../src/domains/docucore/cvdVerificacion.service.js';
import { evaluarEntregaDocumentoCiudadano } from '../../src/core/storage/documentoEntrega.policy.js';
import { inicializarCuentasDemoSeguras, inicializarEstructuraInstitucional } from '../../src/db/seed-demo-seguro.js';
import { RepositorioPostgresRutaDoc } from '../../src/domains/rutadoc/rutadoc.repository.js';

describe('SUZ26-006 Certificado de Inglés Físico Digitalizado + Bootstrap separado', () => {
  const expId = '11111111-1111-4111-8111-111111111111';
  const otroExpId = '22222222-2222-4222-8222-222222222222';
  const userSecId = '33333333-3333-4333-8333-333333333333';
  const userCiId = '44444444-4444-4444-8444-444444444444';
  const adjuntoId = '55555555-5555-4555-8555-555555555555';
  const shaOk = 'a'.repeat(64);

  it('bloquea generación interna de notas, proyección PDF y firma DNIe en modalidad FISICO_DIGITALIZADO', async () => {
    const clienteMock = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('sigd_tra.expediente') && sql.includes('modalidad_certificado')) {
          return { rows: [{ modalidad_certificado: 'FISICO_DIGITALIZADO' }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
    } as unknown as PoolClient;

    await expect(
      registrarVerificacionAcademicaIngles(clienteMock, expId, userSecId, ['SECRETARIO'], {
        resultado: 'FAVORABLE',
        observacionesAcademicas: 'Intento de verificación interna académica.',
      }),
    ).rejects.toMatchObject({ code: 'CERTIFICADO_INGLES_MODALIDAD_FISICO_DIGITALIZADO' });

    await expect(
      proyectarCertificadoIngles(clienteMock, expId, userSecId, ['SECRETARIO']),
    ).rejects.toMatchObject({ code: 'CERTIFICADO_INGLES_MODALIDAD_FISICO_DIGITALIZADO' });

    await expect(
      reservarCorrelativoOficialCertificadoInglesParaFirma(clienteMock, expId, userSecId),
    ).rejects.toMatchObject({ code: 'CERTIFICADO_INGLES_NO_REQUIERE_FIRMA_DIGITAL' });
  });

  it('rechaza vincular PDF perteneciente a otro expediente y valida custodia CI/SEC', async () => {
    const clienteMock = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('AS cuenta_valida') && sql.includes('AS es_propio')) {
          return { rows: [{ cuenta_valida: true, expediente_existe: true, es_propio: false }], rowCount: 1 };
        }
        if (sql.includes('sigd_tra.expediente') && sql.includes('modalidad_certificado')) {
          return { rows: [{ modalidad_certificado: 'FISICO_DIGITALIZADO' }], rowCount: 1 };
        }
        if (sql.includes('FROM sigd_doc.expediente e') && sql.includes('FOR UPDATE OF e')) {
          return {
            rows: [
              {
                expediente_id: expId,
                cut: 'EXP-2026-000102',
                estado_actual: 'EN_REVISION',
                area_actual_id: 'area-ci-id',
                area_codigo: 'CI',
                solicitante_id: 'sol-1',
                solicitante_nombre: 'Andrés Mauricio Torres Salazar',
                solicitante_documento: '74128956',
              },
            ],
            rowCount: 1,
          };
        }
        if (sql.includes('FROM sigd_org.usuario_rol')) {
          return { rows: [{ ok: true }], rowCount: 1 };
        }
        if (sql.includes('FROM sigd_doc.documento_adjunto da') && sql.includes('documento_digitalizado_meta')) {
          return {
            rows: [
              {
                documento_adjunto_id: adjuntoId,
                expediente_id: otroExpId,
                nombre_archivo: 'cert_otro.pdf',
                mime_type: 'application/pdf',
                sha256: shaOk,
                modalidad_origen: 'FISICO_DIGITALIZADO',
                es_firma_digital_criptografica: false,
                estado_revision: 'PENDIENTE_VERIFICACION',
              },
            ],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 0 };
      }),
    } as unknown as PoolClient;

    await expect(
      vincularCertificadoInglesDigitalizado(clienteMock, expId, userCiId, ['COORDINADOR_AREA'], {
        documentoAdjuntoId: adjuntoId,
        referenciaCertificadoFisico: 'CI-CERT-2026-0001',
      }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('impide entrega antes de conformidad SEC y permite entrega completa sin EN_FIRMA ni DG cuando está CONFORME y pagado', async () => {
    let estadoRevision = 'PENDIENTE_VERIFICACION';
    let estadoCert = 'DIGITALIZADO_CONFORME';
    let pagoVerificado = true;

    const clienteMock = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('AS cuenta_valida') && sql.includes('AS es_propio')) {
          return { rows: [{ cuenta_valida: true, expediente_existe: true, es_propio: false }], rowCount: 1 };
        }
        if (sql.includes('FROM sigd_doc.certificado_ingles') && sql.includes('FOR UPDATE')) {
          return {
            rows: [
              {
                certificado_id: 'cert-ing-1',
                expediente_id: expId,
                numero_certificado: 'IDI-DIG-2026-0001',
                numero_borrador: 'IDI-DIG-2026-0001',
                cvd: 'CVD-2026-INGLES1234',
                estado: estadoCert,
                modalidad_documento: 'FISICO_DIGITALIZADO',
                referencia_certificado_fisico: 'CI-CERT-2026-0001',
                documento_adjunto_id: adjuntoId,
              },
            ],
            rowCount: 1,
          };
        }
        if (sql.includes('FROM sigd_tes.aplicacion_pago')) {
          return {
            rows: pagoVerificado
              ? [{ pago_estado: 'VERIFICADO', devolucion_activa: false, importe: '100.00', moneda: 'PEN' }]
              : [],
            rowCount: pagoVerificado ? 1 : 0,
          };
        }
        if (sql.includes('AS area_codigo') && sql.includes('estado_actual_expediente')) {
          return { rows: [{ area_codigo: 'SEC' }], rowCount: 1 };
        }
        if (sql.includes('sigd_rut.expediente_observacion')) {
          return { rows: [{ total: '0' }], rowCount: 1 };
        }
        if (sql.includes('sigd_doc.requisito')) {
          return { rows: [{ pendientes: 0 }], rowCount: 1 };
        }
        if (sql.includes('FROM sigd_doc.documento_adjunto da') && sql.includes('documento_digitalizado_meta')) {
          return {
            rows: [
              {
                expediente_id: expId,
                nombre_archivo: 'cert_ingles.pdf',
                s3_bucket: 'sigd-local',
                s3_key: 'digitalizados/cert_ingles.pdf',
                sha256: shaOk,
                mime_type: 'application/pdf',
                es_firma_digital_criptografica: false,
                estado_revision: estadoRevision,
              },
            ],
            rowCount: 1,
          };
        }
        if (sql.includes('FROM sigd_doc.expediente e') && sql.includes('cu.correo')) {
          return {
            rows: [{ usuario_id: 'u-sol', cut: 'EXP-2026-000102', correo: 'correo@ejemplo.pe' }],
            rowCount: 1,
          };
        }
        if (sql.includes('sigd_tra.expediente e') && sql.includes('FOR UPDATE OF e')) {
          return { rows: [{ estado_actual: 'EN_REVISION', area_actual_id: 'area-sec-id' }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
    } as unknown as PoolClient;

    await expect(
      entregarYConcluirCertificadoIngles(clienteMock, expId, userSecId, ['SECRETARIO']),
    ).rejects.toMatchObject({ code: 'CONFORMIDAD_DOCUMENTO_FISICO_PENDIENTE' });

    estadoRevision = 'CONFORME';
    pagoVerificado = false;
    await expect(
      entregarYConcluirCertificadoIngles(clienteMock, expId, userSecId, ['SECRETARIO']),
    ).rejects.toMatchObject({ code: 'PAGO_TESORERIA_REQUERIDO' });

    pagoVerificado = true;
    const entrega = await entregarYConcluirCertificadoIngles(clienteMock, expId, userSecId, ['SECRETARIO']);
    expect(entrega.estadoCertificado).toBe('NOTIFICADO');
    expect(entrega.estadoExpediente).toBe('RESUELTO');
    expect(entrega.notificacionEncolada).toBe(true);

    // Política de descarga ciudadana: bloqueada antes de NOTIFICADO, permitida después
    expect(
      evaluarEntregaDocumentoCiudadano({
        s3Key: 'digitalizados/cert_ingles.pdf',
        nombreArchivo: 'cert_ingles.pdf',
        certificadoEstado: 'DIGITALIZADO_CONFORME',
        metadatos: {
          modalidadCertificadoEstudios: 'FISICO_DIGITALIZADO',
          estadoRevisionDigitalizado: 'CONFORME',
          esFirmaDigitalCriptografica: false,
        },
      }).entregableCiudadano,
    ).toBe(false);
    expect(
      evaluarEntregaDocumentoCiudadano({
        s3Key: 'digitalizados/cert_ingles.pdf',
        nombreArchivo: 'cert_ingles.pdf',
        certificadoEstado: 'NOTIFICADO',
        metadatos: {
          modalidadCertificadoEstudios: 'FISICO_DIGITALIZADO',
          estadoRevisionDigitalizado: 'CONFORME',
          esFirmaDigitalCriptografica: false,
        },
      }).entregableCiudadano,
    ).toBe(true);
  });

  it('CVD verifica integridad en custodia para SUZ26-006 digitalizado sin afirmar firma criptográfica PAdES', async () => {
    const pdfBuf = Buffer.from('%PDF-1.4\n%certificado-ingles-custodia-sigd-demo\n%%EOF\n');
    const shaPdf = await import('node:crypto').then((c) => c.createHash('sha256').update(pdfBuf).digest('hex'));
    const poolMock = {
      query: vi.fn(async () => ({
        rows: [
          {
            tipo_origen: 'INGLES',
            certificado_id: 'cert-ing-1',
            numero_certificado: 'IDI-DIG-2026-0001',
            numero_borrador: 'IDI-DIG-2026-0001',
            referencia_certificado_fisico: 'CI-CERT-2026-0001',
            fecha_proyeccion: '2026-12-09',
            fecha_emision_fisica: '2026-12-09',
            estado: 'NOTIFICADO',
            modalidad_documento: 'FISICO_DIGITALIZADO',
            creado_en: '2026-12-09T10:00:00Z',
            s3_bucket: 'sigd-local',
            s3_key: 'digitalizados/cert_ingles.pdf',
            sha256: shaPdf,
            estado_revision: 'CONFORME',
            es_firma_digital_criptografica: false,
          },
        ],
      })),
    } as unknown as Pool;

    const verif = await consultarCertificadoDigitalizadoPorCvd(poolMock, 'CVD-2026-INGLES1234', async () => pdfBuf);
    expect(verif).not.toBeNull();
    expect(verif?.origen).toBe('FISICO_DIGITALIZADO');
    expect(verif?.valido).toBe(true);
    expect(verif?.validacionCriptografica).toBe(false);
    expect(verif?.documento.tipoDocumento).toContain('Idioma Inglés');
  });

  it('separa bootstrap estructural (UFC/CI/tarifas) de semillas ficticias e historiales sintéticos', async () => {
    const queriesEjecutadas: string[] = [];
    const poolMock = {
      connect: async () => ({
        query: async (sql: string) => {
          queriesEjecutadas.push(sql);
          return { rows: [] };
        },
        release: () => undefined,
      }),
      query: vi.fn(async (sql: string) => {
        queriesEjecutadas.push(sql);
        if (sql.includes('sigd_org.institucion')) return { rows: [{ institucion_id: 'inst-1' }] };
        if (sql.includes('sigd_org.area')) return { rows: [] };
        if (sql.includes('sigd_doc.tipo_tramite_tupa')) return { rows: [] };
        return { rows: [] };
      }),
    } as unknown as Pool;

    const est = await inicializarEstructuraInstitucional(poolMock);
    expect(est.areasAseguradas).toBe(true);
    expect(queriesEjecutadas.some((q) => q.includes('registro_estudios_superiores'))).toBe(false);

    const resSeed = await inicializarCuentasDemoSeguras(poolMock, {
      SIGD_ENTORNO_OFICIAL: 'false',
      SIGD_DEMO_HISTORIAL_AUTO: 'false',
      SIGD_SEED_DEMO_OPERATIVO: 'false',
    });
    expect(resSeed.registrosAcademicosCreados).toBe(0);
    expect(queriesEjecutadas.some((q) => q.includes('registro_estudios_superiores'))).toBe(false);
  });

  it('limita la exclusión de históricos de limpieza exclusivamente a la modalidad académica', async () => {
    const prevEnv = process.env.SIGD_ENTORNO_OFICIAL;
    const queries: string[] = [];
    const poolMock = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql);
        return { rows: [{ elementos: [], contadores: {} }], rowCount: 1 };
      }),
    } as unknown as Pool;

    try {
      process.env.SIGD_ENTORNO_OFICIAL = 'false';
      await new RepositorioPostgresRutaDoc(poolMock).listar(
        { pestana: 'PENDIENTES', limite: 20 },
        ['REGISTRADO'],
        null,
        { solicitanteId: userSecId, accesoGlobal: true },
      );
      expect(queries[0]).toContain("motivo_anulacion = 'TEST_CLEANUP'");

      queries.length = 0;
      process.env.SIGD_ENTORNO_OFICIAL = 'true';
      await new RepositorioPostgresRutaDoc(poolMock).listar(
        { pestana: 'PENDIENTES', limite: 20 },
        ['REGISTRADO'],
        null,
        { solicitanteId: userSecId, accesoGlobal: true },
      );
      expect(queries[0]).not.toContain('TEST_CLEANUP');
    } finally {
      if (prevEnv === undefined) delete process.env.SIGD_ENTORNO_OFICIAL;
      else process.env.SIGD_ENTORNO_OFICIAL = prevEnv;
    }
  });

  it('valida sintaxis, idempotencia y restricciones SQL de Migración 71 frente al migrador seguro', () => {
    const sql71 = normalizarContenidoSql(
      readFileSync(join(process.cwd(), 'migraciones', '71_sigd_doc_suz26_006_ingles_fisico_digitalizado.sql'), 'utf8'),
    );
    expect(detectarComandosTransaccionalesNivelSuperior(sql71)).toEqual([]);
    expect(sql71).toContain('uq_certificado_ingles_cvd');
    expect(sql71).toContain('chk_certificado_ingles_modalidad');
    expect(sql71).toContain('chk_certificado_ingles_estado');
    expect(sql71).toContain('chk_certificado_ingles_firma_o_digitalizado');
    expect(sql71).toContain('chk_certificado_ingles_metricas_opcionales');
    const sqlSinComentarios = sql71.replace(/--.*$/gm, '');
    expect(sqlSinComentarios).toContain("codigo = 'SUZ26-006'");
    expect(sqlSinComentarios).not.toContain('SUZ26-009');
  });
});
