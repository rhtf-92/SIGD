import { createHash } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import {
  anularDocumentoInstitucional,
  esCuentaTemporalFirmaDemo,
  esDocumentoSinteticoDemo,
  listarDocumentosElaborados,
} from '../../../../src/domains/docucore/documentosEditor.service.js';
import { consultarBandejaDocumental } from '../../../../src/domains/docucore/flujoDocumental.service.js';
import crearFirmaRouter, { invalidarSesionesActivasPorDocumento } from '../../../../src/domains/docucore/firma.controller.js';
import { ServicioFirmaService } from '../../../../src/domains/docucore/firma.service.js';
import { InMemoryFirmaSessionStore } from '../../../../src/domains/docucore/firmaSession.store.js';
import { InMemoryAlmacenDocumentosFirmables } from '../../../../src/domains/docucore/documentoFirmable.store.js';
import { RefirmaGatewayService } from '../../../../src/domains/docucore/refirmaGateway.service.js';

const DOC_ID = '55555555-5555-4555-8555-555555555555';
const INST_ID = '018f9805-51aa-7000-8111-2b00c3f00001';
const USER_COORD = '00000000-0000-0000-0000-000000000031';
const USER_DIR = '00000000-0000-0000-0000-000000000032';
const USER_OTRA_AREA = '00000000-0000-0000-0000-000000000033';

function crearMockPoolAnulacion(estadoInicial: string, opts?: { firmasRecibidas?: number; firmadoEn?: string | null; emitidoEn?: string | null }) {
  const estado = { actual: estadoInicial };
  const eventos: Array<{ tipo: string; estadoAnterior: string | null; estadoNuevo: string | null; detalle: string; actorId: string }> = [];
  const docRow = {
    documento_id: DOC_ID,
    institucion_id: INST_ID,
    tipo_codigo: 'MEMORANDUM',
    area_emisora_codigo: 'COORD_DSI',
    autoridad_emisora_id: USER_COORD,
    creado_por: USER_COORD,
    revisado_por: USER_COORD,
    aprobado_por: USER_COORD,
    firmado_por: null,
    emisor_nombre: 'Coordinador DSI Demo',
    emisor_cargo: 'Coordinador',
    destinatario: 'Dirección General',
    cargo_destinatario: 'Director General',
    destinatarios_multiples: [],
    asunto: 'Memorándum de prueba técnica',
    referencia: null,
    cut_referencia: null,
    expediente_id: null,
    cuerpo: 'Contenido de prueba',
    antecedentes: null,
    conclusiones: null,
    numero_oficial: 'MEM-2099-COORD_DSI-0001',
    numero_correlativo: 1,
    fecha_documento: '2026-11-29',
    version: 1,
    sha256_pdf: 'a'.repeat(64),
    s3_key: 'docucore/prefirma/2099/memorandum/doc.pdf',
    firmado_en: opts?.firmadoEn ?? null,
    emitido_en: opts?.emitidoEn ?? null,
    anulado_en: null as string | null,
    motivo_anulacion: null as string | null,
    actualizado_en: '2026-11-29T00:00:00.000Z',
    creador_nombre: 'Coordinador DSI Demo',
    estructura_json: JSON.stringify({ tipoDestinatario: 'INTERNO', firmanteId: USER_COORD }),
    preparacion_json: JSON.stringify({
      versionAprobada: 1,
      numeroOficial: 'MEM-2099-COORD_DSI-0001',
      firmantes: [
        { orden: 1, rolEsperado: 'COORDINADOR_AREA', usuarioId: USER_COORD, nombre: 'Coordinador DSI', cargo: 'Coordinador', areaCodigo: 'COORD_DSI', obligatorio: true, estadoFirma: 'PENDIENTE', tipoAutoridad: 'TITULAR' },
      ],
    }),
    firmas_eventos_json: opts?.firmasRecibidas
      ? [{ tipoEvento: 'PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION', detalle: JSON.stringify({ firmanteUsuarioId: USER_COORD }), actorId: USER_COORD }]
      : [],
  };

  const ejecutarQuery = async (sql: string, params?: unknown[]) => {
    if (sql.includes('to_regclass')) {
      return { rows: [{ tabla_plantilla: 'ok', tabla_correlativo: 'ok', tabla_documento: 'ok' }], rowCount: 1 };
    }
    if (sql.includes('BEGIN') || sql.includes('COMMIT') || sql.includes('ROLLBACK')) {
      return { rows: [], rowCount: 0 };
    }
    if (sql.includes('FOR UPDATE OF d')) {
      return {
        rows: [{
          estado: estado.actual,
          tipo_codigo: docRow.tipo_codigo,
          creado_por: docRow.creado_por,
          aprobado_por: docRow.aprobado_por,
          institucion_id: docRow.institucion_id,
          area_emisora_codigo: docRow.area_emisora_codigo,
          expediente_id: docRow.expediente_id,
          numero_oficial: docRow.numero_oficial,
          firmado_en: docRow.firmado_en,
          emitido_en: docRow.emitido_en,
          firmas_recibidas: String(opts?.firmasRecibidas ?? 0),
        }],
        rowCount: 1,
      };
    }
    if (sql.includes('UPDATE sigd_doc.documento_institucional') && sql.includes("estado = 'ANULADO'")) {
      estado.actual = 'ANULADO';
      docRow.anulado_en = '2026-11-29T01:00:00.000Z';
      docRow.motivo_anulacion = String(params?.[1] ?? '');
      return { rows: [{ ...docRow, estado: estado.actual }], rowCount: 1 };
    }
    if (sql.includes('INSERT INTO sigd_doc.documento_institucional_evento')) {
      const mTipo = sql.match(/'([A-Z0-9_]+)'/);
      eventos.push({
        tipo: mTipo ? mTipo[1] : 'ANULADO',
        estadoAnterior: params && params.length >= 4 ? String(params[1]) : null,
        estadoNuevo: 'ANULADO',
        detalle: String(params?.[params.length - 2] ?? ''),
        actorId: String(params?.[params.length - 1] ?? ''),
      });
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('COUNT(*) FILTER')) {
      const esAnulado = estado.actual === 'ANULADO';
      return {
        rows: [{
          activos: esAnulado ? '0' : '1',
          todos: '1',
          recibidos: '0',
          enviados: '0',
          mis_borradores: '0',
          pendientes_revision: '0',
          observados: '0',
          aprobados: '0',
          pendientes_firma: estado.actual === 'RESERVADO_PARA_FIRMA' ? '1' : '0',
          firmas_incidencias: '0',
          emitidos: '0',
          anulados_descartados: esAnulado ? '1' : '0',
        }],
        rowCount: 1,
      };
    }
    if (sql.includes('SELECT COUNT(*)::text AS total')) {
      return { rows: [{ total: '1' }], rowCount: 1 };
    }
    if (sql.includes('FROM sigd_doc.documento_institucional d')) {
      return { rows: [{ ...docRow, estado: estado.actual }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  };

  const client = { query: vi.fn(ejecutarQuery), release: vi.fn() };
  const pool = {
    query: vi.fn(ejecutarQuery),
    connect: vi.fn(async () => client),
  } as unknown as Pool;

  return { pool, estado, eventos, docRow };
}

describe('IMP-04 — Anulación Documental y Coherencia de Acciones', () => {
  it('visibilidad de acciones: oculta Preparar para firma en RESERVADO_PARA_FIRMA, muestra Firmar con DNIe solo al firmante en turno y Anular al autorizado', async () => {
    const { pool } = crearMockPoolAnulacion('RESERVADO_PARA_FIRMA');

    // Coordinador propietario/firmante en turno con facultad de anulación
    const bCoord = await consultarBandejaDocumental(pool, { categoria: 'ACTIVOS' }, USER_COORD, {
      accesoGlobal: false,
      areaCodigo: 'COORD_DSI',
      roles: ['COORDINADOR_AREA'],
      permisos: ['EXPEDIENTE_RESOLVER', 'FIRMA_FIRMAR'],
      puedeRevisar: true,
      puedeAprobar: true,
      puedePrepararFirma: true,
      puedeFirmar: true,
      puedeAnular: true,
      accesoGlobalAnulacion: false,
    });
    expect(bCoord.documentos).toHaveLength(1);
    const accCoord = bCoord.documentos[0].accionesPermitidas;
    expect(accCoord.prepararFirma).toBe(false);
    expect(accCoord.firmarConDnie).toBe(true);
    expect(accCoord.anularDocumento).toBe(true);

    // Director: puede anular, no muestra Preparar para firma
    const bDir = await consultarBandejaDocumental(pool, { categoria: 'ACTIVOS' }, USER_DIR, {
      accesoGlobal: true,
      areaCodigo: 'DG',
      roles: ['DIRECTOR'],
      permisos: ['DOCUMENTO_ANULAR', 'FIRMA_FIRMAR'],
      puedeRevisar: true,
      puedeAprobar: true,
      puedePrepararFirma: true,
      puedeFirmar: true,
      puedeAnular: true,
      accesoGlobalAnulacion: true,
    });
    expect(bDir.documentos[0].accionesPermitidas.prepararFirma).toBe(false);
    expect(bDir.documentos[0].accionesPermitidas.anularDocumento).toBe(true);

    // Operador de otra área sin facultad de anulación ni turno de firma
    const bOtro = await consultarBandejaDocumental(pool, { categoria: 'ACTIVOS' }, USER_OTRA_AREA, {
      accesoGlobal: false,
      areaCodigo: 'OTRA_AREA',
      roles: ['SECRETARIO'],
      permisos: ['DOCUMENTO_EDITAR'],
      puedeRevisar: false,
      puedeAprobar: false,
      puedePrepararFirma: false,
      puedeFirmar: false,
      puedeAnular: false,
      accesoGlobalAnulacion: false,
    });
    expect(bOtro.documentos[0].accionesPermitidas.anularDocumento).toBe(false);
    expect(bOtro.documentos[0].accionesPermitidas.firmarConDnie).toBe(false);
  });

  it('exige motivo obligatorio (>=10 chars), rechaza anulación no autorizada (403), bloquea anulación ordinaria de documento firmado/emitido (409) y preserva correlativo/WORM al anular', async () => {
    const { pool, estado, eventos } = crearMockPoolAnulacion('RESERVADO_PARA_FIRMA');

    // Motivo corto -> rechazado
    await expect(
      anularDocumentoInstitucional(pool, DOC_ID, 'corto', USER_COORD, { accesoGlobal: false, areaCodigo: 'COORD_DSI' }),
    ).rejects.toThrow();

    // Operador de otra unidad sin acceso global -> 403
    await expect(
      anularDocumentoInstitucional(pool, DOC_ID, 'Motivo válido de prueba de rechazo', USER_OTRA_AREA, {
        accesoGlobal: false,
        areaCodigo: 'OTRA_AREA',
      }),
    ).rejects.toMatchObject({ status: 403 });

    // Anulación autorizada por coordinador del área -> conserva correlativo y registra evento WORM
    const anulado = await anularDocumentoInstitucional(
      pool,
      DOC_ID,
      'Reemplazo técnico por corrección de formato PDF PAdES',
      USER_COORD,
      { accesoGlobal: false, areaCodigo: 'COORD_DSI' },
    );
    expect(estado.actual).toBe('ANULADO');
    expect(anulado.estado).toBe('ANULADO');
    expect(anulado.numeroOficial).toBe('MEM-2099-COORD_DSI-0001');
    expect(eventos.some((e) => e.tipo === 'ANULADO' && e.detalle.includes('MEM-2099-COORD_DSI-0001'))).toBe(true);

    // En bandeja tras anulación: 0 firmas pendientes, sin anularDocumento ni firmarConDnie
    const bPost = await consultarBandejaDocumental(pool, { categoria: 'ANULADOS_DESCARTADOS' }, USER_COORD, {
      accesoGlobal: false,
      areaCodigo: 'COORD_DSI',
      roles: ['COORDINADOR_AREA'],
      permisos: ['EXPEDIENTE_RESOLVER'],
      puedeRevisar: true,
      puedeAprobar: true,
      puedePrepararFirma: true,
      puedeFirmar: true,
      puedeAnular: true,
    });
    expect(bPost.contadores.activos).toBe(0);
    expect(bPost.contadores.anuladosDescartados).toBe(1);
    expect(bPost.documentos[0].firmantesPendientes).toBe(0);
    expect(bPost.documentos[0].accionesPermitidas.anularDocumento).toBe(false);
    expect(bPost.documentos[0].accionesPermitidas.firmarConDnie).toBe(false);

    // Documento ya firmado / emitido -> anulación ordinaria rechazada con 409
    const { pool: poolFirmado } = crearMockPoolAnulacion('RESERVADO_PARA_FIRMA', { firmasRecibidas: 1 });
    await expect(
      anularDocumentoInstitucional(poolFirmado, DOC_ID, 'Intento indebido de anular documento firmado', USER_DIR, {
        accesoGlobal: true,
        areaCodigo: 'DG',
      }),
    ).rejects.toMatchObject({ status: 409, code: 'ANULACION_ORDINARIA_NO_PERMITIDA_FIRMADO_O_EMITIDO' });
  });

  it('invalida sesiones activas al anular y rechaza recepciones tardías de PDF firmado tras la anulación (409)', async () => {
    const pdfDoc = await PDFDocument.create();
    const page = pdfDoc.addPage([595.28, 841.89]);
    const font = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    page.drawText('MEM-2099-COORD_DSI-0001', { x: 40, y: 760, size: 12, font });
    const pdfBytes = Buffer.from(await pdfDoc.save({ useObjectStreams: false }));
    const shaPdf = createHash('sha256').update(pdfBytes).digest('hex');

    const sesiones = new InMemoryFirmaSessionStore();
    const almacen = new InMemoryAlmacenDocumentosFirmables(sesiones);
    const pasarela = new RefirmaGatewayService({ hostsPermitidos: ['127.0.0.1', 'localhost'], exigirHttps: false });
    const firmaService = new ServicioFirmaService({ sesiones, pasarela, almacen });

    await firmaService.registrarDocumentoFirmable({
      id: DOC_ID,
      nombreArchivo: 'MEM-2099-COORD_DSI-0001.pdf',
      mimeType: 'application/pdf',
      bytes: pdfBytes,
      sha256: shaPdf,
    });

    const eventosFirma: string[] = [];
    const mockPool = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('INSERT INTO sigd_doc.documento_institucional_evento')) {
          const m = sql.match(/'([A-Z0-9_]+)'/);
          if (m) eventosFirma.push(m[1]);
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('FROM sigd_doc.documento_institucional')) {
          return {
            rows: [{
              documento_id: DOC_ID,
              estado: 'ANULADO',
              version: 1,
              numero_oficial: 'MEM-2099-COORD_DSI-0001',
              preparacion_json: JSON.stringify({ firmantes: [] }),
            }],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 0 };
      }),
    } as unknown as Pool;

    const app = express();
    app.use(express.json({ limit: '20mb' }));
    app.use('/api/v1/firma', crearFirmaRouter(firmaService, mockPool, undefined as never));
    app.use((err: { status?: number; statusCode?: number; code?: string; detail?: string; message?: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      res.status(err.status ?? err.statusCode ?? 500).json({ code: err.code, detail: err.detail, message: err.message });
    });

    // Sesión emitida antes de la anulación
    const inv = await firmaService.invocarRefirma({
      documentoId: DOC_ID,
      firmante: { id: USER_COORD, nombre: 'Coordinador DSI', documento: '12345678' },
      hostPublico: 'http://127.0.0.1:3008',
      versionAprobada: 1,
      numeroOficial: 'MEM-2099-COORD_DSI-0001',
      origenDocumento: 'DOCUMENTO_INSTITUCIONAL',
    });

    // Consultar sesion-activa con documento ya ANULADO -> 409
    const resMeta = await request(app)
      .get(`/api/v1/firma/docucore/${DOC_ID}/sesion-activa`)
      .query({ token: inv.token });
    expect(resMeta.status).toBe(409);
    expect(resMeta.body.code).toBe('DOCUMENTO_ANULADO_FIRMA_RECHAZADA');

    // Recepción tardía de PDF firmado sobre documento ANULADO -> 409 + evento WORM
    const resTardio = await request(app)
      .post(`/api/v1/firma/docucore/${DOC_ID}/recibir-pdf-firmado`)
      .query({ token: inv.token })
      .send({ pdfBase64: pdfBytes.toString('base64') });
    expect(resTardio.status).toBe(409);
    expect(resTardio.body.code).toBe('DOCUMENTO_ANULADO_FIRMA_RECHAZADA');
    expect(eventosFirma).toContain('FIRMA_RECHAZADA_POR_DOCUMENTO_ANULADO');

    // invalidarSesionesActivasPorDocumento no falla sin sesiones remanentes
    expect(await invalidarSesionesActivasPorDocumento(DOC_ID, 'Anulado de prueba')).toBe(0);
  });

  it('cierre coherente de firma completada y firmas múltiples: 0 pendientes, oculta Firmar con DNIe, habilita verPdfFirmado y turno exclusivo al 2do firmante', async () => {
    // 1. Documento con 1 firmante que ya completó su firma
    const { pool: poolComp } = crearMockPoolAnulacion('RESERVADO_PARA_FIRMA', { firmasRecibidas: 1 });
    const bComp = await consultarBandejaDocumental(poolComp, { categoria: 'ACTIVOS' }, USER_COORD, {
      accesoGlobal: false,
      areaCodigo: 'COORD_DSI',
      roles: ['COORDINADOR_AREA'],
      permisos: ['EXPEDIENTE_RESOLVER', 'FIRMA_FIRMAR'],
      puedeRevisar: true,
      puedeAprobar: true,
      puedePrepararFirma: true,
      puedeFirmar: true,
      puedeAnular: true,
    });
    expect(bComp.documentos[0].firmaTecnicaCompletada).toBe(true);
    expect(bComp.documentos[0].firmantesPendientes).toBe(0);
    expect(bComp.documentos[0].accionesPermitidas.firmarConDnie).toBe(false);
    expect(bComp.documentos[0].accionesPermitidas.anularDocumento).toBe(false);
    expect(bComp.documentos[0].accionesPermitidas.verPdfFirmado).toBe(true);

    // 2. Documento con 2 firmantes (orden 1 ya firmó -> solo orden 2 tiene firmarConDnie=true)
    const mockMulti = crearMockPoolAnulacion('RESERVADO_PARA_FIRMA', { firmasRecibidas: 1 });
    mockMulti.docRow.preparacion_json = JSON.stringify({
      versionAprobada: 1,
      numeroOficial: 'MEM-2099-COORD_DSI-0002',
      firmantes: [
        { orden: 1, rolEsperado: 'COORDINADOR_AREA', usuarioId: USER_COORD, nombre: 'Coordinador DSI', cargo: 'Coordinador', areaCodigo: 'COORD_DSI', obligatorio: true, estadoFirma: 'PENDIENTE', tipoAutoridad: 'TITULAR' },
        { orden: 2, rolEsperado: 'DIRECTOR', usuarioId: USER_DIR, nombre: 'Director General', cargo: 'Director', areaCodigo: 'DG', obligatorio: true, estadoFirma: 'PENDIENTE', tipoAutoridad: 'DIRECTOR' },
      ],
    });
    const bF1 = await consultarBandejaDocumental(mockMulti.pool, { categoria: 'ACTIVOS' }, USER_COORD, {
      accesoGlobal: false,
      areaCodigo: 'COORD_DSI',
      roles: ['COORDINADOR_AREA'],
      permisos: ['FIRMA_FIRMAR'],
      puedeRevisar: true,
      puedeAprobar: true,
      puedePrepararFirma: true,
      puedeFirmar: true,
    });
    expect(bF1.documentos[0].firmaTecnicaCompletada).toBe(false);
    expect(bF1.documentos[0].firmantesPendientes).toBe(1);
    expect(bF1.documentos[0].siguienteFirmanteNombre).toBe('Director General');
    expect(bF1.documentos[0].accionesPermitidas.firmarConDnie).toBe(false);

    const bF2 = await consultarBandejaDocumental(mockMulti.pool, { categoria: 'ACTIVOS' }, USER_DIR, {
      accesoGlobal: true,
      areaCodigo: 'DG',
      roles: ['DIRECTOR'],
      permisos: ['FIRMA_FIRMAR'],
      puedeRevisar: true,
      puedeAprobar: true,
      puedePrepararFirma: true,
      puedeFirmar: true,
    });
    expect(bF2.documentos[0].accionesPermitidas.firmarConDnie).toBe(true);
    expect(bF2.documentos[0].accionesPermitidas.verPdfFirmado).toBe(true);
  });

  it('aislamiento de bandeja lateral por área y restricción estricta de cuentas temporales de firma DEMO a documentos sintéticos asignados', async () => {
    // 1. Detección exacta de cuentas temporales DEMO (no afecta cuentas institucionales normales)
    expect(esCuentaTemporalFirmaDemo('geric.firma.demo')).toBe(true);
    expect(esCuentaTemporalFirmaDemo('firmante.dnie.demo')).toBe(true);
    expect(esCuentaTemporalFirmaDemo('director.demo')).toBe(false);
    expect(esCuentaTemporalFirmaDemo('operador.demo')).toBe(false);
    expect(esCuentaTemporalFirmaDemo('especialista.demo')).toBe(false);

    expect(esDocumentoSinteticoDemo('MEM-2099-COORD_DSI-0002', null)).toBe(true);
    expect(esDocumentoSinteticoDemo('MEM-2026-DG-0001', null)).toBe(false);
    expect(esDocumentoSinteticoDemo('MEM-2026-DG-0001', '{"esPruebaSintetica":true}')).toBe(true);

    // 2. listarDocumentosElaborados para coordinador no-Director: pasa accesoGlobalEfectivo=false y areaCodigo='COORD_DSI'
    const capturedQueries: Array<{ sql: string; params: unknown[] }> = [];
    const mockPool = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        capturedQueries.push({ sql, params });
        if (sql.includes('to_regclass')) {
          return { rows: [{ tabla_plantilla: 'ok', tabla_correlativo: 'ok', tabla_documento: 'ok', tabla_resolucion: 'ok' }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
    } as unknown as Pool;

    await listarDocumentosElaborados(mockPool, USER_COORD, true, {
      areaCodigo: 'COORD_DSI',
      esDirector: false,
      soloSinteticosDemo: false,
    });
    const qDocCoord = capturedQueries.find((q) => q.sql.includes('FROM sigd_doc.documento_institucional'));
    expect(qDocCoord?.params[0]).toBe(false); // NO acceso global aunque tenga permiso de lectura amplio
    expect(qDocCoord?.params[2]).toBe('COORD_DSI');
    expect(qDocCoord?.params[3]).toBe(false);
    const qResCoord = capturedQueries.find((q) => q.sql.includes('FROM sigd_doc.resolucion'));
    expect(qResCoord?.params[0]).toBe(false); // NO ve resoluciones de Dirección General / otras áreas

    // 3. listarDocumentosElaborados para cuenta temporal de firma DEMO: solo sintéticos asignados y CERO consultas a sigd_doc.resolucion
    capturedQueries.length = 0;
    await listarDocumentosElaborados(mockPool, USER_COORD, true, {
      areaCodigo: 'COORD_DSI',
      esDirector: false,
      soloSinteticosDemo: true,
    });
    const qDocDemo = capturedQueries.find((q) => q.sql.includes('FROM sigd_doc.documento_institucional'));
    expect(qDocDemo?.params[0]).toBe(false);
    expect(qDocDemo?.params[3]).toBe(true);
    expect(capturedQueries.some((q) => q.sql.includes('FROM sigd_doc.resolucion'))).toBe(false);
  });
});
