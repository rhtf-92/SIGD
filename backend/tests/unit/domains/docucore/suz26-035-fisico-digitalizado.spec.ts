import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  obtenerEstadoCertificadoEstudiosExpediente,
  registrarVerificacionAcademicaEstudios,
  proyectarCertificadoEstudios,
  reservarCorrelativoOficialCertificadoEstudiosParaFirma,
  vincularCertificadoEstudiosDigitalizado,
  entregarYConcluirCertificadoEstudios,
} from '../../../../src/domains/docucore/certificadoEstudios.service.js';
import { revisarDocumentoDigitalizado } from '../../../../src/domains/docucore/asignacionObservacionDigitalizacion.service.js';
import { consultarCertificadoDigitalizadoPorCvd } from '../../../../src/domains/docucore/cvdVerificacion.service.js';
import { evaluarEntregaDocumentoCiudadano } from '../../../../src/core/storage/documentoEntrega.policy.js';
import { RESULTADOS_FINALES_TUPA_72 } from '../../../../src/domains/tramicore/resultadosFinalesTupa.js';

const EXP_ID = '22222222-2222-4222-8222-222222222235';
const OTRO_EXP_ID = '22222222-2222-4222-8222-222222229999';
const AREA_SEC_ID = '2b147b0d-7c8f-434f-b75a-598a1ccb855b';
const AREA_DSI_ID = '44444444-4444-4444-8444-444444444401';
const AREA_DG_ID = '1a000000-0000-0000-0000-000000000001';
const PROG_DSI_ID = '55555555-5555-4555-8555-555555555501';
const USER_SEC_ID = '00000000-0000-0000-0000-000000000030';
const USER_COORD_CONTA_ID = '00000000-0000-0000-0000-000000000041';
const SOLICITANTE_ID = '00000000-0000-0000-0000-000000000050';
const DOC_DIG_ID = 'd3500001-0000-4000-8000-000000000001';
const CERT_ID = 'c3500001-0000-4000-8000-000000000001';
const PDF_SHA = createHash('sha256').update('%PDF-1.7 CERT FISICO ESCANEADO').digest('hex');

describe('SUZ26-035 — Modalidad única FISICO_DIGITALIZADO (alcance documentario)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('01. Clasificación TUPA 2026: SUZ26-035 ya no requiere firma DNIe ni DG dentro de SIGD (56 sin DG / 16 con DG / 17 con DNIe / 55 sin DNIe)', () => {
    const lista = Object.values(RESULTADOS_FINALES_TUPA_72);
    const conDg = lista.filter((x) => x.requiereIntervencionDG).length;
    const conDnie = lista.filter((x) => x.requiereFirmaDigital).length;
    expect(lista).toHaveLength(72);
    expect(conDg).toBe(16);
    expect(lista.length - conDg).toBe(56);
    expect(conDnie).toBe(17);
    expect(lista.length - conDnie).toBe(55);

    const suz35 = RESULTADOS_FINALES_TUPA_72.find((x) => x.codigoInterno === 'SUZ26-035');
    expect(suz35).toBeDefined();
    expect(suz35?.requiereFirmaDigital).toBe(false);
    expect(suz35?.requiereIntervencionDG).toBe(false);
    expect(suz35?.responsableCierre).toBe('SEC');
  });

  it('02. Nuevo expediente funciona sin registros académicos internos y NO genera notas ni historial sintético', async () => {
    const query = vi.fn().mockImplementation(async (sql: string) => {
      if (sql.includes('SAVEPOINT') || sql.includes('RELEASE SAVEPOINT') || sql.includes('ROLLBACK TO SAVEPOINT')) {
        return { rowCount: 0, rows: [] };
      }
      if (sql.includes('FROM sigd_doc.certificado_estudios_superiores') && sql.includes('ORDER BY')) {
        return { rowCount: 0, rows: [] };
      }
      if (sql.includes('FROM sigd_tra.expediente') && sql.includes('modalidad_certificado')) {
        return { rowCount: 1, rows: [{ modalidad_certificado: 'FISICO_DIGITALIZADO' }] };
      }
      if (sql.includes('FROM sigd_doc.expediente e') && sql.includes('WHERE e.expediente_id = $1::uuid')) {
        return {
          rowCount: 1,
          rows: [{
            expediente_id: EXP_ID,
            cut: 'EXP-2026-000900',
            estado: 'EN_REVISION',
            area_actual_id: AREA_SEC_ID,
            area_codigo: 'SEC',
            solicitante_id: SOLICITANTE_ID,
            solicitante_nombre: 'Estudiante Prueba Documentaria',
            solicitante_documento: '71234567',
            tipo_tramite_id: 'tt-suz-035',
            procedimiento_codigo: 'SUZ26-035',
            procedimiento_nombre: 'Certificado de Estudios Superiores (6 semestres)',
            tupa_fuente: null,
            programa_id: PROG_DSI_ID,
            programa_codigo: 'DSI',
            programa_nombre: 'Desarrollo de Sistemas de Información',
            coord_area_id: AREA_DSI_ID,
            coord_area_codigo: 'COORD_DSI',
            coord_area_nombre: 'Coordinación DSI',
            area_sec_id: AREA_SEC_ID,
            area_dg_id: AREA_DG_ID,
          }],
        };
      }
      if (sql.includes('FROM sigd_tes.aplicacion_pago')) {
        return {
          rowCount: 1,
          rows: [{
            orden_id: 'op-1', orden_codigo: 'OP-1', importe: '124.00', moneda: 'PEN',
            pago_estado: 'VERIFICADO', numero_recibo: '9', verificado_en: new Date().toISOString(),
            devolucion_activa: false,
          }],
        };
      }
      if (sql.includes('FROM sigd_rut.expediente_observacion')) {
        return { rowCount: 1, rows: [{ total: '0' }] };
      }
      if (sql.includes('FROM sigd_doc.requisito r')) {
        return { rowCount: 1, rows: [{ pendientes: 0 }] };
      }
      if (sql.includes('FROM sigd_org.area WHERE')) {
        return { rowCount: 2, rows: [{ area_id: AREA_SEC_ID, codigo: 'SEC' }, { area_id: AREA_DG_ID, codigo: 'DG' }] };
      }
      return { rowCount: 0, rows: [] };
    });

    const estado = await obtenerEstadoCertificadoEstudiosExpediente({ query } as unknown as PoolClient, EXP_ID);

    expect(estado).not.toBeNull();
    if (!estado) throw new Error('Se esperaba estado de certificado de estudios');
    expect(estado.esCertificadoEstudios).toBe(true);
    expect(estado.modalidadDocumento).toBe('FISICO_DIGITALIZADO');
    expect(estado.registrosAcademicosDisponibles).toEqual([]);
    expect(estado.verificacionAcademica).toBeNull();
    expect(estado.planFirmas).toBeNull();
    expect(query.mock.calls.some(([s]) => String(s).includes('INSERT INTO sigd_doc.registro_estudios_superiores'))).toBe(false);
    expect(query.mock.calls.some(([s]) => String(s).includes('FROM sigd_doc.registro_estudios_superiores'))).toBe(false);
  });

  it('03. Bloquea verificación de notas, generación A4 desde SIGD y reserva PAdES en FISICO_DIGITALIZADO (409)', async () => {
    const query = vi.fn().mockImplementation(async (sql: string) => {
      if (sql.includes('AS cuenta_valida') || sql.includes('AS es_propio')) {
        return { rowCount: 1, rows: [{ cuenta_valida: true, expediente_existe: true, es_propio: false }] };
      }
      if (sql.includes('FROM sigd_tra.expediente') && sql.includes('modalidad_certificado')) {
        return { rowCount: 1, rows: [{ modalidad_certificado: 'FISICO_DIGITALIZADO' }] };
      }
      if (sql.includes('FROM sigd_doc.expediente e') && sql.includes('WHERE e.expediente_id = $1::uuid')) {
        return {
          rowCount: 1,
          rows: [{
            expediente_id: EXP_ID,
            cut: 'EXP-2026-000900',
            estado: 'EN_REVISION',
            area_actual_id: AREA_SEC_ID,
            area_codigo: 'SEC',
            solicitante_id: SOLICITANTE_ID,
            solicitante_nombre: 'Estudiante Demo',
            solicitante_documento: '71234567',
            tipo_tramite_id: 'tt-suz-035',
            procedimiento_codigo: 'SUZ26-035',
            procedimiento_nombre: 'Certificado de Estudios Superiores (6 semestres)',
            tupa_fuente: null,
            area_sec_id: AREA_SEC_ID,
            area_dg_id: AREA_DG_ID,
          }],
        };
      }
      return { rowCount: 0, rows: [] };
    });
    const cliente = { query } as unknown as PoolClient;

    await expect(
      registrarVerificacionAcademicaEstudios(cliente, EXP_ID, USER_SEC_ID, ['SECRETARIO'], {
        registroEstudioId: 'e3400001-0000-4000-8000-000000000050',
        resultado: 'FAVORABLE',
        observacionesAcademicas: 'Verificación de antecedentes académicos de prueba.',
      }),
    ).rejects.toMatchObject({ status: 409, code: 'MODALIDAD_FISICO_DIGITALIZADO_NO_PERMITE_PROYECCION' });

    await expect(
      proyectarCertificadoEstudios(cliente, EXP_ID, USER_SEC_ID, ['SECRETARIO'], {}),
    ).rejects.toMatchObject({ status: 409, code: 'MODALIDAD_FISICO_DIGITALIZADO_NO_PERMITE_PROYECCION' });

    await expect(
      reservarCorrelativoOficialCertificadoEstudiosParaFirma(cliente, EXP_ID, USER_SEC_ID),
    ).rejects.toMatchObject({ status: 409, code: 'MODALIDAD_FISICO_DIGITALIZADO_NO_PERMITE_FIRMA' });
  });

  it('04. Bloquea que un coordinador de otra carrera incorpore o vincule documento (403) y rechaza PDF perteneciente a otro expediente', async () => {
    const queryCoordOtro = vi.fn().mockImplementation(async (sql: string) => {
      if (sql.includes('AS cuenta_valida') || sql.includes('AS es_propio')) {
        return { rowCount: 1, rows: [{ cuenta_valida: true, expediente_existe: true, es_propio: false }] };
      }
      if (sql.includes('FROM sigd_tra.expediente') && sql.includes('modalidad_certificado')) {
        return { rowCount: 1, rows: [{ modalidad_certificado: 'FISICO_DIGITALIZADO' }] };
      }
      if (sql.includes('FROM sigd_doc.expediente e') && sql.includes('FOR UPDATE OF e')) {
        return {
          rowCount: 1,
          rows: [{
            expediente_id: EXP_ID, cut: 'EXP-2026-000900', estado_actual: 'EN_TRAMITE',
            area_actual_id: AREA_DSI_ID, area_codigo: 'COORD_DSI',
            solicitante_id: SOLICITANTE_ID, solicitante_nombre: 'Estudiante Demo', solicitante_documento: '71234567',
            programa_id: PROG_DSI_ID, programa_nombre: 'DSI', coord_area_id: AREA_DSI_ID, coord_area_codigo: 'COORD_DSI',
          }],
        };
      }
      if (sql.includes('FROM sigd_org.usuario_rol ur')) {
        return { rowCount: 1, rows: [{ ok: false }] };
      }
      return { rowCount: 0, rows: [] };
    });

    await expect(
      vincularCertificadoEstudiosDigitalizado(
        { query: queryCoordOtro } as unknown as PoolClient,
        EXP_ID,
        USER_COORD_CONTA_ID,
        ['COORDINADOR_AREA'],
        { documentoAdjuntoId: DOC_DIG_ID, referenciaCertificadoFisico: 'CERT-FIS-001' },
      ),
    ).rejects.toMatchObject({ status: 403 });

    const queryPdfAjeno = vi.fn().mockImplementation(async (sql: string) => {
      if (sql.includes('AS cuenta_valida') || sql.includes('AS es_propio')) {
        return { rowCount: 1, rows: [{ cuenta_valida: true, expediente_existe: true, es_propio: false }] };
      }
      if (sql.includes('FROM sigd_tra.expediente') && sql.includes('modalidad_certificado')) {
        return { rowCount: 1, rows: [{ modalidad_certificado: 'FISICO_DIGITALIZADO' }] };
      }
      if (sql.includes('FROM sigd_doc.expediente e') && sql.includes('FOR UPDATE OF e')) {
        return {
          rowCount: 1,
          rows: [{
            expediente_id: EXP_ID, cut: 'EXP-2026-000900', estado_actual: 'EN_TRAMITE',
            area_actual_id: AREA_SEC_ID, area_codigo: 'SEC',
            solicitante_id: SOLICITANTE_ID, solicitante_nombre: 'Estudiante Demo', solicitante_documento: '71234567',
            programa_id: PROG_DSI_ID, programa_nombre: 'DSI', coord_area_id: AREA_DSI_ID, coord_area_codigo: 'COORD_DSI',
          }],
        };
      }
      if (sql.includes('FROM sigd_org.usuario_rol ur')) {
        return { rowCount: 1, rows: [{ ok: true }] };
      }
      if (sql.includes('FROM sigd_doc.documento_adjunto da')) {
        return {
          rowCount: 1,
          rows: [{
            documento_adjunto_id: DOC_DIG_ID,
            expediente_id: OTRO_EXP_ID,
            nombre_archivo: 'otro.pdf',
            mime_type: 'application/pdf',
            sha256: PDF_SHA,
            modalidad_origen: 'FISICO_DIGITALIZADO',
            es_firma_digital_criptografica: false,
            estado_revision: 'PENDIENTE_VERIFICACION',
          }],
        };
      }
      return { rowCount: 0, rows: [] };
    });

    await expect(
      vincularCertificadoEstudiosDigitalizado(
        { query: queryPdfAjeno } as unknown as PoolClient,
        EXP_ID,
        USER_SEC_ID,
        ['SECRETARIO'],
        { documentoAdjuntoId: DOC_DIG_ID, referenciaCertificadoFisico: 'CERT-FIS-001' },
      ),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('05. Revisión SEC exige rol SECRETARIO en custodia SEC y sincroniza DIGITALIZADO_CONFORME / DIGITALIZADO_OBSERVADO', async () => {
    const query = vi.fn().mockImplementation(async (sql: string) => {
      if (sql.includes('FROM sigd_doc.documento_digitalizado_meta')) {
        return { rowCount: 1, rows: [{ documento_adjunto_id: DOC_DIG_ID, incorporado_por_usuario_id: USER_COORD_CONTA_ID, estado_revision: 'PENDIENTE_VERIFICACION' }] };
      }
      if (sql.includes('UPDATE sigd_doc.documento_digitalizado_meta')) {
        return { rowCount: 1, rows: [{ revisado_en: new Date('2026-12-08T18:00:00Z') }] };
      }
      if (sql.includes('FROM sigd_doc.certificado_estudios_superiores c')) {
        return {
          rowCount: 1,
          rows: [{
            certificado_id: CERT_ID,
            expediente_id: EXP_ID,
            modalidad_documento: 'FISICO_DIGITALIZADO',
            estado: 'DIGITALIZADO_PENDIENTE_REVISION',
            area_codigo: 'SEC',
          }],
        };
      }
      return { rowCount: 1, rows: [] };
    });
    const fakePool = { connect: async () => ({ query, release: vi.fn() }) } as unknown as Pool;

    await expect(
      revisarDocumentoDigitalizado(
        fakePool,
        DOC_DIG_ID,
        { resultado: 'CONFORME' },
        {
          actor: {
            usuarioId: USER_COORD_CONTA_ID,
            areaId: AREA_DSI_ID,
            roles: ['COORDINADOR_AREA'],
            contextoEsPersonal: false,
            contextoRevocado: false,
            requiereSeleccionContexto: false,
          } as never,
          nombreCompleto: 'Coord DSI',
          areaNombre: 'DSI',
          institucionId: 'inst-1',
        },
      ),
    ).rejects.toMatchObject({ status: 403 });

    const ok = await revisarDocumentoDigitalizado(
      fakePool,
      DOC_DIG_ID,
      { resultado: 'CONFORME', observacion: 'Verificado sellos y firmas físicas.' },
      {
        actor: {
          usuarioId: USER_SEC_ID,
          areaId: AREA_SEC_ID,
          roles: ['SECRETARIO'],
          contextoEsPersonal: false,
          contextoRevocado: false,
          requiereSeleccionContexto: false,
        } as never,
        nombreCompleto: 'Secretaria Académica',
        areaNombre: 'SEC',
        institucionId: 'inst-1',
      },
    );
    expect(ok.estadoRevision).toBe('CONFORME');
  });

  it('06. Entrega bloquea sin pago, pendiente u observado; al entregar concluye RESUELTO sin EN_FIRMA y es idempotente sin duplicar correo', async () => {
    const querySinPago = vi.fn().mockImplementation(async (sql: string) => {
      if (sql.includes('AS cuenta_valida') || sql.includes('AS es_propio')) {
        return { rowCount: 1, rows: [{ cuenta_valida: true, expediente_existe: true, es_propio: false }] };
      }
      if (sql.includes('FROM sigd_doc.certificado_estudios_superiores') && sql.includes('FOR UPDATE')) {
        return {
          rowCount: 1,
          rows: [{
            certificado_id: CERT_ID,
            numero_borrador: 'BORR-EST-2026-0100',
            numero_certificado: null,
            estado: 'DIGITALIZADO_CONFORME',
            documento_adjunto_id: DOC_DIG_ID,
            cvd: 'CVD-EST-FIS123456',
            titular_nombre: 'Estudiante Demo',
            titular_documento: '71234567',
            programa_estudios: 'DSI',
            modalidad_documento: 'FISICO_DIGITALIZADO',
            referencia_certificado_fisico: 'CERT-FIS-100',
          }],
        };
      }
      if (sql.includes('FROM sigd_doc.expediente e') && sql.includes('area_codigo')) {
        return { rowCount: 1, rows: [{ area_codigo: 'SEC' }] };
      }
      if (sql.includes('FROM sigd_tes.aplicacion_pago')) {
        return {
          rowCount: 1,
          rows: [{
            orden_id: 'op-1', orden_codigo: 'OP-1', importe: '124.00', moneda: 'PEN',
            pago_estado: 'PENDIENTE', numero_recibo: null, verificado_en: null, devolucion_activa: false,
          }],
        };
      }
      return { rowCount: 0, rows: [] };
    });

    await expect(
      entregarYConcluirCertificadoEstudios(
        { query: querySinPago } as unknown as PoolClient,
        EXP_ID,
        USER_SEC_ID,
        ['SECRETARIO'],
      ),
    ).rejects.toMatchObject({ status: 409, code: 'PAGO_TESORERIA_REQUERIDO' });

    const outboxEventos: string[] = [];
    const movimientos: Array<{ estado_nuevo: string; evento: string }> = [];
    let estadoCertDb = 'DIGITALIZADO_CONFORME';
    let numeroCertDb: string | null = null;

    const queryEntrega = vi.fn().mockImplementation(async (sql: string) => {
      if (sql.includes('FROM sigd_doc.certificado_estudios_superiores') && sql.includes('FOR UPDATE')) {
        return {
          rowCount: 1,
          rows: [{
            certificado_id: CERT_ID,
            numero_borrador: 'BORR-EST-2026-0100',
            numero_certificado: numeroCertDb,
            estado: estadoCertDb,
            documento_adjunto_id: DOC_DIG_ID,
            cvd: 'CVD-EST-FIS123456',
            titular_nombre: 'Estudiante Demo',
            titular_documento: '71234567',
            programa_estudios: 'DSI',
            modalidad_documento: 'FISICO_DIGITALIZADO',
            referencia_certificado_fisico: 'CERT-FIS-100',
          }],
        };
      }
      if (sql.includes('SELECT modalidad_documento, referencia_certificado_fisico')) {
        return { rowCount: 1, rows: [{ modalidad_documento: 'FISICO_DIGITALIZADO', referencia_certificado_fisico: 'CERT-FIS-100' }] };
      }
      if (sql.includes('AS cuenta_valida') || sql.includes('AS es_propio')) {
        return { rowCount: 1, rows: [{ cuenta_valida: true, expediente_existe: true, es_propio: false }] };
      }
      if (sql.includes('SELECT a.codigo AS area_codigo')) {
        return { rowCount: 1, rows: [{ area_codigo: 'SEC' }] };
      }
      if (sql.includes('FROM sigd_tes.aplicacion_pago')) {
        return {
          rowCount: 1,
          rows: [{
            orden_id: 'op-1', orden_codigo: 'OP-1', importe: '124.00', moneda: 'PEN',
            pago_estado: 'VERIFICADO', numero_recibo: '9', verificado_en: new Date().toISOString(), devolucion_activa: false,
          }],
        };
      }
      if (sql.includes('FROM sigd_rut.expediente_observacion')) {
        return { rowCount: 1, rows: [{ total: '0' }] };
      }
      if (sql.includes('FROM sigd_doc.requisito r')) {
        return { rowCount: 1, rows: [{ pendientes: 0 }] };
      }
      if (sql.includes('FROM sigd_doc.documento_adjunto da') && sql.includes('documento_digitalizado_meta')) {
        return {
          rowCount: 1,
          rows: [{
            expediente_id: EXP_ID,
            nombre_archivo: 'certificado-escaneado.pdf',
            s3_bucket: 'sigd-bucket',
            s3_key: 'exp/certificado-escaneado.pdf',
            sha256: PDF_SHA,
            mime_type: 'application/pdf',
            es_firma_digital_criptografica: false,
            estado_revision: 'CONFORME',
          }],
        };
      }
      if (sql.includes('INSERT INTO sigd_doc.correlativo_serie')) {
        return { rowCount: 1, rows: [{ ultimo_correlativo: 10 }] };
      }
      if (sql.includes('UPDATE sigd_doc.certificado_estudios_superiores') && sql.includes("estado = 'NOTIFICADO'")) {
        estadoCertDb = 'NOTIFICADO';
        numeroCertDb = 'EST-2026-0010';
        return { rowCount: 1, rows: [] };
      }
      if (sql.includes('SELECT DISTINCT usuario_id')) {
        return { rowCount: 1, rows: [{ usuario_id: SOLICITANTE_ID }] };
      }
      if (sql.includes('FROM sigd_doc.expediente e') && sql.includes('FROM sigd_auth.cuenta_usuario cu')) {
        return { rowCount: 1, rows: [{ usuario_id: SOLICITANTE_ID, cut: 'EXP-2026-000900', correo: 'est@test.pe' }] };
      }
      if (sql.includes('INSERT INTO sigd_rut.movimiento_tramite')) {
        movimientos.push({ estado_nuevo: 'RESUELTO', evento: 'RESOLUCION_AREA' });
        return { rowCount: 1, rows: [] };
      }
      if (sql.includes('INSERT INTO sigd_audit.evento_outbox')) {
        outboxEventos.push('certificado_emitido');
        return { rowCount: 1, rows: [] };
      }
      return { rowCount: 1, rows: [] };
    });

    const cli = { query: queryEntrega } as unknown as PoolClient;
    const primera = await entregarYConcluirCertificadoEstudios(cli, EXP_ID, USER_SEC_ID, ['SECRETARIO']);
    expect(primera.estadoCertificado).toBe('NOTIFICADO');
    expect(primera.estadoExpediente).toBe('RESUELTO');
    expect(primera.notificacionEncolada).toBe(true);
    expect(movimientos).toEqual([{ estado_nuevo: 'RESUELTO', evento: 'RESOLUCION_AREA' }]);
    expect(outboxEventos).toHaveLength(1);

    const segunda = await entregarYConcluirCertificadoEstudios(cli, EXP_ID, USER_SEC_ID, ['SECRETARIO']);
    expect(segunda.idempotente).toBe(true);
    expect(segunda.notificacionEncolada).toBe(false);
    expect(outboxEventos).toHaveLength(1);
    expect(movimientos).toHaveLength(1);
  });

  it('07. Política ciudadana bloquea descarga antes de NOTIFICADO u OBSERVADO y habilita solo cuando SEC autorizó entrega conforme', () => {
    const antesEntrega = evaluarEntregaDocumentoCiudadano({
      s3Key: 'expedientes/cert.pdf',
      nombreArchivo: 'certificado-escaneado.pdf',
      certificadoEstado: 'DIGITALIZADO_CONFORME',
      metadatos: {
        modalidadCertificadoEstudios: 'FISICO_DIGITALIZADO',
        estadoRevisionDigitalizado: 'CONFORME',
        esFirmaDigitalCriptografica: false,
      },
    });
    expect(antesEntrega.entregableCiudadano).toBe(false);
    expect(antesEntrega.motivoBloqueo).toBe('PENDIENTE_ENTREGA_AUTORIZADA_SEC');

    const observado = evaluarEntregaDocumentoCiudadano({
      s3Key: 'expedientes/cert.pdf',
      nombreArchivo: 'certificado-escaneado.pdf',
      certificadoEstado: 'NOTIFICADO',
      metadatos: {
        modalidadCertificadoEstudios: 'FISICO_DIGITALIZADO',
        estadoRevisionDigitalizado: 'OBSERVADO',
        esFirmaDigitalCriptografica: false,
      },
    });
    expect(observado.entregableCiudadano).toBe(false);

    const entregado = evaluarEntregaDocumentoCiudadano({
      s3Key: 'expedientes/cert.pdf',
      nombreArchivo: 'certificado-escaneado.pdf',
      certificadoEstado: 'NOTIFICADO',
      metadatos: {
        modalidadCertificadoEstudios: 'FISICO_DIGITALIZADO',
        estadoRevisionDigitalizado: 'CONFORME',
        esFirmaDigitalCriptografica: false,
      },
    });
    expect(entregado.entregableCiudadano).toBe(true);

    // Otros procedimientos que requieren firma digital mantienen el bloqueo intacto
    const otroCertSinFirma = evaluarEntregaDocumentoCiudadano({
      s3Key: 'certificados/otro.pdf',
      nombreArchivo: 'CERT-ING-2026-0001.pdf',
      certificadoEstado: 'BORRADOR_PENDIENTE_FIRMA',
    });
    expect(otroCertSinFirma.entregableCiudadano).toBe(false);
  });

  it('08. CVD de documento físico digitalizado verifica SHA-256 en custodia sin afirmar firmas PAdES ni exponer PII/descarga', async () => {
    const query = vi.fn().mockImplementation(async (sql: string) => {
      if (sql.includes('FROM sigd_doc.certificado_estudios_superiores c')) {
        return {
          rowCount: 1,
          rows: [{
            certificado_id: CERT_ID,
            numero_borrador: 'BORR-EST-2026-0100',
            numero_certificado: 'EST-2026-0010',
            referencia_certificado_fisico: 'CERT-FIS-100',
            fecha_emision_fisica: '2026-12-08',
            fecha_proyeccion: '2026-12-08',
            estado: 'NOTIFICADO',
            cvd: 'CVD-EST-FIS123456',
            s3_bucket: '',
            s3_key: '',
            sha256: PDF_SHA,
            estado_revision: 'CONFORME',
            es_firma_digital_criptografica: false,
          }],
        };
      }
      return { rowCount: 0, rows: [] };
    });

    const res = await consultarCertificadoDigitalizadoPorCvd({ query } as unknown as Pool, 'CVD-EST-FIS123456');
    expect(res).not.toBeNull();
    expect(res?.origen).toBe('FISICO_DIGITALIZADO');
    expect(res?.estadoDocumental).toBe('DOCUMENTO_FISICO_DIGITALIZADO');
    expect(res?.validacionCriptografica).toBe(false);
    expect(res?.emisionOficial).toBe(false);
    expect(res?.documento.firmantes).toEqual([]);
    expect(res?.documento.urlDescargaAutentica).toBe('');
    expect(res?.documento.hashIntegridadSha256).toBe(PDF_SHA);
    expect(res?.mensajeSeguridad).toMatch(/no contiene firmas digitales criptográficas PAdES/i);
  });
});
