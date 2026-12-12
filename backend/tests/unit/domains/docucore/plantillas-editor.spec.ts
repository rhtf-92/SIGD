import fs from 'node:fs';
import path from 'node:path';
import { inflateSync } from 'node:zlib';
import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { PDFDocument } from 'pdf-lib';
import {
  detectarComandosTransaccionalesNivelSuperior,
  validarEstructuraTransaccional,
} from '../../../../src/db/migrate.js';
import {
  listarPlantillasDocumentales,
  registrarPlantillaDocumental,
} from '../../../../src/domains/docucore/plantillasCatalogo.js';
import {
  actualizarBorradorDocumento,
  crearBorradorDocumento,
  generarVistaPreviaDocumentoPdf,
  obtenerPoliticaCicloDocumental,
  reservarCorrelativoParaEmision,
  transicionarEstadoDocumento,
  validarTransicionCicloDocumental,
} from '../../../../src/domains/docucore/documentosEditor.service.js';
import { crearRouterDocuCore } from '../../../../src/domains/docucore/docucore.router.js';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { errorMiddleware } from '../../../../src/middleware/error-middleware.js';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const DOC_ID = '22222222-2222-4222-8222-222222222222';
const INST_ID = '018f9805-51aa-7000-8111-2b00c3f00001';
const SERIE_ID = '33333333-3333-4333-8333-333333333333';

function decodificarHexOperadores(texto: string): string {
  return texto.replace(/<([0-9a-fA-F]{4,})>/g, (_m, hex: string) => {
    try {
      return Buffer.from(hex, 'hex').toString('latin1');
    } catch {
      return '';
    }
  });
}

function extraerTextoPdf(bytes: Uint8Array): string {
  const raw = Buffer.from(bytes).toString('latin1');
  const partes = [raw, decodificarHexOperadores(raw)];
  const re = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    try {
      const inf = inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1');
      partes.push(inf, decodificarHexOperadores(inf));
    } catch {
      // ignore non-deflate
    }
  }
  return partes.join('\n');
}

describe('Bloque C — Plantillas extensibles, editor, vista previa PDF borrador y M42 candidata', () => {
  it('incluye al menos las 14 plantillas en estado borrador técnico y admite superar 18 tipos dinámicamente', () => {
    const base = listarPlantillasDocumentales();
    expect(base.length).toBeGreaterThanOrEqual(14);
    expect(base.every((p) => p.oficial === false && p.estadoAprobacion === 'BORRADOR_TECNICO_PENDIENTE_APROBACION')).toBe(true);

    // Verificar ausencia de tope artificial en 18: registrar hasta superar 18 tipos
    for (let i = 1; i <= 6; i++) {
      registrarPlantillaDocumental({
        codigo: `TIPO_EXTENSIBLE_${i}`,
        nombre: `Plantilla Extensible ${i}`,
        categoria: 'ADMINISTRATIVO',
        estadoAprobacion: 'BORRADOR_TECNICO_PENDIENTE_APROBACION',
        oficial: false,
        nomenclaturaSerie: `EXT${i}-{ANIO}-{AREA}-{CORRELATIVO}`,
        nomenclaturaConfigurable: true,
        prefijoSugerido: `EXT${i}`,
        descripcion: 'Tipo extensible adicional',
        seccionesPorDefecto: {
          encabezadoPrincipal: `DOCUMENTO EXTENSIBLE ${i}`,
          subtitulo: 'Borrador técnico extensible',
          pieNota: 'No oficial',
        },
        campos: [
          { clave: 'destinatario', etiqueta: 'Destinatario', obligatorio: true, tipo: 'texto' },
          { clave: 'asunto', etiqueta: 'Asunto', obligatorio: true, tipo: 'texto' },
          { clave: 'cuerpo', etiqueta: 'Cuerpo', obligatorio: true, tipo: 'textarea' },
        ],
      });
    }
    expect(listarPlantillasDocumentales().length).toBeGreaterThan(18);
  });

  it('genera PDF A4 real de Memorándum con marca BORRADOR SIN VALIDEZ OFICIAL y sin asignar correlativo oficial', async () => {
    const pool = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_org.institucion')) {
          return {
            rows: [{
              institucion_id: INST_ID,
              nombre: 'Instituto de Educación Superior Tecnológico Público «Suiza»',
              abreviatura: 'IESTP SUIZA',
              ruc: '20493237123',
              direccion: 'Av. Túpac Amaru Km. 4.5, Manantay - Pucallpa',
            }],
            rowCount: 1,
          };
        }
        if (sql.includes('FROM sigd_auth.cuenta_usuario u')) {
          return {
            rows: [{
              nombre: 'Ana María Quispe Vela',
              cargo: 'Secretaria Académica',
              area_codigo: 'SEC',
              area_nombre: 'Secretaría Académica',
            }],
            rowCount: 1,
          };
        }
        if (sql.includes('FROM sigd_tra.expediente')) {
          return {
            rows: [{
              expediente_id: '44444444-4444-4444-8444-444444444444',
              cut: 'EXP-2026-000239',
              procedimiento: 'SUZ26-006 - Certificado de Inglés',
              solicitante: 'Estudiante Demo',
            }],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 0 };
      }),
    } as unknown as Pool;

    const generado = await generarVistaPreviaDocumentoPdf(
      pool,
      {
        tipoCodigo: 'MEMORANDUM',
        destinatario: 'Coordinación Académica',
        cargoDestinatario: 'Coordinador Académico',
        asunto: 'Remisión de informe académico sobre EXP-2026-000239',
        cutReferencia: 'EXP-2026-000239',
        cuerpo: 'Por medio del presente se solicita revisar las observaciones documentarias del expediente de referencia.\n\nAtentamente.',
      },
      USER_ID,
      { esBorrador: true },
    );

    const pdf = await PDFDocument.load(generado.bytes);
    expect(pdf.getPageCount()).toBeGreaterThanOrEqual(1);
    const texto = extraerTextoPdf(generado.bytes);
    expect(texto).toContain('BORRADOR SIN VALIDEZ OFICIAL');
    expect(texto).toContain('BORRADOR SIN NUMERACION OFICIAL');
    expect(texto).toContain('EXP-2026-000239');
  });

  it('valida campos obligatorios y bloquea creación persistente con 503 MIGRACION_42_PENDIENTE si M42 no está aplicada', async () => {
    const pool = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('AS permisos')) {
          return {
            rows: [{
              roles: ['SECRETARIO'],
              permisos: [{ codigo: 'EXPEDIENTE_RESOLVER', ambito: 'AREA', areaId: 'a1' }],
              unidad_organica_id: 'a1',
              contexto_activo_id: null,
            }],
            rowCount: 1,
          };
        }
        if (sql.includes('to_regclass')) {
          return { rows: [{ tabla_plantilla: null, tabla_correlativo: null, tabla_documento: null }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
    } as unknown as Pool;

    const app = express();
    app.use(express.json());
    app.use('/api', crearRouterDocuCore(pool));
    app.use(errorMiddleware);

    const token = firmarTokenAcceso({ sub: USER_ID, roles: ['SECRETARIO'] });

    // Falta destinatario y cuerpo -> 400 (ValidationError RFC 7807)
    const resVal = await request(app)
      .post('/api/v1/docucore/documentos/vista-previa')
      .set('Authorization', `Bearer ${token}`)
      .send({ tipoCodigo: 'MEMORANDUM', asunto: 'Asunto incompleto' });
    expect(resVal.status).toBe(400);

    // Intentar guardar borrador en BD sin M42 -> 503 MIGRACION_42_PENDIENTE (honesto, nunca finge persistencia)
    await expect(
      crearBorradorDocumento(
        pool,
        {
          tipoCodigo: 'MEMORANDUM',
          destinatario: 'Dirección General',
          asunto: 'Solicitud de revisión',
          cuerpo: 'Contenido de prueba completo.',
        },
        USER_ID,
      ),
    ).rejects.toMatchObject({ status: 503, code: 'MIGRACION_42_PENDIENTE' });
  });

  it('cuando M42 está disponible, reserva correlativo atómico sin MAX+1 y bloquea edición tras firma', async () => {
    let contadorSerie = 0;
    let estadoDoc = 'BORRADOR';
    let numeroAsignado: string | null = null;
    let correlativoAsignado: number | null = null;

    const clientQuery = vi.fn(async (sql: string) => {
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 };
      if (sql.includes('SELECT *') && sql.includes('FROM sigd_doc.documento_institucional') && sql.includes('FOR UPDATE')) {
        return {
          rows: [{
            documento_id: DOC_ID,
            institucion_id: INST_ID,
            tipo_codigo: 'MEMORANDUM',
            area_emisora_codigo: 'SEC',
            emisor_nombre: 'Ana Quispe',
            emisor_cargo: 'Secretaria Académica',
            destinatario: 'Dirección General',
            cargo_destinatario: null,
            destinatarios_multiples: [],
            asunto: 'Asunto test',
            referencia: null,
            cut_referencia: 'EXP-2026-000239',
            expediente_id: null,
            cuerpo: 'Cuerpo test',
            antecedentes: null,
            conclusiones: null,
            estado: estadoDoc,
            numero_correlativo: correlativoAsignado,
            numero_oficial: numeroAsignado,
            fecha_documento: '2026-11-25',
            ultimo_fallo_firma: null,
            version: 1,
            actualizado_en: '2026-11-25T16:00:00Z',
          }],
          rowCount: 1,
        };
      }
      if (sql.includes('INSERT INTO sigd_doc.correlativo_serie')) {
        contadorSerie += 1;
        return {
          rows: [{
            serie_id: SERIE_ID,
            ultimo_correlativo: contadorSerie,
            patron_nomenclatura: '{PREFIJO}-{ANIO}-{AREA}-{CORRELATIVO}',
            prefijo_serie: 'MEM',
          }],
          rowCount: 1,
        };
      }
      if (sql.includes('UPDATE sigd_doc.documento_institucional') && sql.includes('RESERVADO_PARA_FIRMA')) {
        estadoDoc = 'RESERVADO_PARA_FIRMA';
        correlativoAsignado = contadorSerie;
        numeroAsignado = `MEM-2026-SEC-${String(contadorSerie).padStart(4, '0')}`;
        return {
          rows: [{
            documento_id: DOC_ID,
            institucion_id: INST_ID,
            tipo_codigo: 'MEMORANDUM',
            area_emisora_codigo: 'SEC',
            emisor_nombre: 'Ana Quispe',
            emisor_cargo: 'Secretaria Académica',
            destinatario: 'Dirección General',
            cargo_destinatario: null,
            destinatarios_multiples: [],
            asunto: 'Asunto test',
            referencia: null,
            cut_referencia: 'EXP-2026-000239',
            expediente_id: null,
            cuerpo: 'Cuerpo test',
            antecedentes: null,
            conclusiones: null,
            estado: estadoDoc,
            numero_correlativo: correlativoAsignado,
            numero_oficial: numeroAsignado,
            fecha_documento: '2026-11-25',
            ultimo_fallo_firma: null,
            version: 1,
            actualizado_en: '2026-11-25T16:00:00Z',
          }],
          rowCount: 1,
        };
      }
      if (sql.includes('SELECT estado, creado_por::text') && sql.includes('FOR UPDATE')) {
        return { rows: [{ estado: estadoDoc, creado_por: USER_ID }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    });

    const pool = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('to_regclass')) {
          return {
            rows: [{
              tabla_plantilla: 'sigd_doc.plantilla_documento',
              tabla_correlativo: 'sigd_doc.correlativo_serie',
              tabla_documento: 'sigd_doc.documento_institucional',
            }],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 0 };
      }),
      connect: vi.fn(async () => ({ query: clientQuery, release: vi.fn() })),
    } as unknown as Pool;

    const emitido = await reservarCorrelativoParaEmision(pool, DOC_ID, { anio: 2026 }, USER_ID);
    expect(emitido.numeroOficial).toBe('MEM-2026-SEC-0001');
    expect(emitido.numeroCorrelativo).toBe(1);

    // Segunda reserva sobre mismo documento es idempotente y no consume otro número
    const emitidoRep = await reservarCorrelativoParaEmision(pool, DOC_ID, { anio: 2026 }, USER_ID);
    expect(emitidoRep.numeroOficial).toBe('MEM-2026-SEC-0001');
    expect(contadorSerie).toBe(1);

    // Edición silenciosa posterior queda bloqueada tras reserva/firma
    estadoDoc = 'FIRMADO';
    await expect(
      actualizarBorradorDocumento(
        pool,
        DOC_ID,
        { tipoCodigo: 'MEMORANDUM', destinatario: 'Otro', asunto: 'Cambio silencioso', cuerpo: 'Texto alterado' },
        USER_ID,
      ),
    ).rejects.toMatchObject({ status: 409, code: 'DOCUMENTO_INMUTABLE' });
  });

  it('la migración 42 y su reversión cumplen reglas DDL > 21, evitan MAX+1 y protegen inmutabilidad', () => {
    const mig42 = fs.readFileSync(
      path.resolve(process.cwd(), 'migraciones/42_sigd_doc_plantillas_editor_correlativos.sql'),
      'utf8',
    );
    const rev42 = fs.readFileSync(
      path.resolve(process.cwd(), 'migraciones_reversion/reversion_42_sigd_doc_plantillas_editor_correlativos.sql'),
      'utf8',
    );

    expect(() => validarEstructuraTransaccional(mig42, '42_sigd_doc_plantillas_editor_correlativos.sql')).not.toThrow();
    expect(detectarComandosTransaccionalesNivelSuperior(mig42)).toEqual([]);
    expect(detectarComandosTransaccionalesNivelSuperior(rev42)).toEqual([]);
    expect(mig42).toContain('chk_doc_inst_correlativo_no_borrador');
    expect(mig42).toContain('chk_doc_inst_no_autosustitucion');
    expect(mig42).toContain('uq_doc_inst_correlativo_serie_numero');
    expect(mig42).toContain('proteger_inmutabilidad_documento_emitido');
    expect(mig42).toContain('RESOLUCION_DIRECTORAL');
    expect(mig42).toContain('CERTIFICADO_ESTUDIOS');
    expect(mig42).toContain('CERTIFICADO_IDIOMAS');
    expect(mig42).toContain('PAPELETA_ENTREGA');
    expect(mig42).toContain('ACUSE_RECEPCION');
    expect(rev42).toContain('$rev42_guardia$');
    expect(rev42).not.toMatch(/DROP\s+TABLE[^\n;]*CASCADE/i);
  });

  it('propaga errores SQL reales sin silenciarlos como ausencia de registros y mantiene modo pre-M42', async () => {
    const token = firmarTokenAcceso({ sub: USER_ID, roles: ['SECRETARIO'] });
    const hacerPool = (comportamiento: 'pre_m42_vacio' | 'error_sql_resolucion' | 'error_sql_contexto' | 'error_conexion_to_regclass') =>
      ({
        query: vi.fn(async (sql: string) => {
          if (sql.includes('AS permisos')) {
            return {
              rows: [{
                roles: ['SECRETARIO'],
                permisos: [{ codigo: 'EXPEDIENTE_RESOLVER', ambito: 'AREA', areaId: 'a1' }],
                unidad_organica_id: 'a1',
              }],
              rowCount: 1,
            };
          }
          if (sql.includes("to_regclass('sigd_doc.resolucion')")) {
            if (comportamiento === 'error_conexion_to_regclass') {
              throw Object.assign(new Error('connection terminated unexpectedly'), { code: '57P01' });
            }
            return {
              rows: [{ tabla_resolucion: comportamiento === 'pre_m42_vacio' ? null : 'sigd_doc.resolucion' }],
              rowCount: 1,
            };
          }
          if (sql.includes('to_regclass')) {
            if (comportamiento === 'error_conexion_to_regclass') {
              throw Object.assign(new Error('connection terminated unexpectedly'), { code: '57P01' });
            }
            return { rows: [{ tabla_plantilla: null, tabla_correlativo: null, tabla_documento: null }], rowCount: 1 };
          }
          if (sql.includes('FROM sigd_doc.resolucion')) {
            if (comportamiento === 'error_sql_resolucion') {
              throw Object.assign(new Error('column r.inexistente does not exist'), { code: '42703' });
            }
            return { rows: [], rowCount: 0 };
          }
          if (sql.includes('FROM sigd_tra.expediente')) {
            if (comportamiento === 'error_sql_contexto') {
              throw Object.assign(new Error('invalid input syntax for type uuid'), { code: '22P02' });
            }
            return { rows: [], rowCount: 0 };
          }
          return { rows: [], rowCount: 0 };
        }),
      }) as unknown as Pool;

    const montarApp = (pool: Pool) => {
      const app = express();
      app.use(express.json());
      app.use('/api', crearRouterDocuCore(pool));
      app.use(errorMiddleware);
      return app;
    };

    // 1. Consulta legítima pre-M42 sin sigd_doc.resolucion ni M42 -> 200 con lista vacía
    const resPre = await request(montarApp(hacerPool('pre_m42_vacio')))
      .get('/api/v1/docucore/documentos')
      .set('Authorization', `Bearer ${token}`);
    expect(resPre.status).toBe(200);
    expect(resPre.body.esquemaM42Disponible).toBe(false);
    expect(resPre.body.documentos).toEqual([]);

    // 2. Error SQL real al consultar sigd_doc.resolucion NO se convierte en [] -> 500 RFC 7807 sin filtrar detalle interno
    const resErrRes = await request(montarApp(hacerPool('error_sql_resolucion')))
      .get('/api/v1/docucore/documentos')
      .set('Authorization', `Bearer ${token}`);
    expect(resErrRes.status).toBe(500);
    expect(resErrRes.body.code).toBe('INTERNAL_ERROR');

    // 3. Error SQL real en contexto de vista previa NO devuelve PDF vacío -> 500
    const resErrCtx = await request(montarApp(hacerPool('error_sql_contexto')))
      .post('/api/v1/docucore/documentos/vista-previa')
      .set('Authorization', `Bearer ${token}`)
      .send({
        tipoCodigo: 'MEMORANDUM',
        destinatario: 'Dirección General',
        asunto: 'Asunto completo',
        cutReferencia: 'EXP-2026-000239',
        cuerpo: 'Contenido completo para vista previa.',
      });
    expect(resErrCtx.status).toBe(500);
    expect(resErrCtx.body.code).toBe('INTERNAL_ERROR');

    // 4. Error de conexión/consulta en to_regclass NO se disfraza como M42 pendiente en /plantillas -> 500
    const resErrM42 = await request(montarApp(hacerPool('error_conexion_to_regclass')))
      .get('/api/v1/docucore/plantillas')
      .set('Authorization', `Bearer ${token}`);
    expect(resErrM42.status).toBe(500);
    expect(resErrM42.body.code).toBe('INTERNAL_ERROR');
  });

  it('IMP-04 Punto A: cubre los tipos documentales A1, diferencia el ciclo A2 y corrige A3/A1 (sin emitir al reservar ni usar UUID COMPROBANTE_PAGO)', () => {
    const codigos = new Set(listarPlantillasDocumentales().map((p) => p.codigo));
    for (const requerido of [
      'MEMORANDUM', 'MEMORANDUM_MULTIPLE', 'OFICIO', 'OFICIO_MULTIPLE',
      'INFORME', 'DICTAMEN', 'PROVEIDO_DERIVACION', 'ACTA', 'CONSTANCIA',
      'RESOLUCION_DIRECTORAL', 'CERTIFICADO_ESTUDIOS', 'CERTIFICADO_IDIOMAS',
      'CONSTANCIA_EXPEDITO', 'AUTORIZACION_ALQUILER', 'PAPELETA_ENTREGA', 'ACUSE_RECEPCION',
    ]) {
      expect(codigos.has(requerido)).toBe(true);
    }

    // A2: ACTO_RESOLUTIVO y ACADEMICO exigen aprobación y firma antes de emitir
    expect(obtenerPoliticaCicloDocumental('ACTO_RESOLUTIVO')).toMatchObject({
      requiereAprobacionPrevia: true,
      requiereFirmaDigital: true,
    });
    let errEmitido: unknown;
    try { validarTransicionCicloDocumental('RESOLUCION_DIRECTORAL', 'BORRADOR', 'EMITIDO'); } catch (e) { errEmitido = e; }
    expect(errEmitido).toMatchObject({ status: 409, code: 'TRANSICION_CICLO_DOCUMENTAL_INVALIDA' });
    let errReserva: unknown;
    try { validarTransicionCicloDocumental('RESOLUCION_DIRECTORAL', 'BORRADOR', 'RESERVADO_PARA_FIRMA'); } catch (e) { errReserva = e; }
    expect(errReserva).toMatchObject({ status: 409, code: 'TRANSICION_CICLO_DOCUMENTAL_INVALIDA' });
    expect(() => validarTransicionCicloDocumental('RESOLUCION_DIRECTORAL', 'BORRADOR', 'EN_REVISION')).not.toThrow();
    expect(() => validarTransicionCicloDocumental('RESOLUCION_DIRECTORAL', 'EN_REVISION', 'OBSERVADO')).not.toThrow();
    expect(() => validarTransicionCicloDocumental('RESOLUCION_DIRECTORAL', 'OBSERVADO', 'CORREGIDO')).not.toThrow();
    expect(() => validarTransicionCicloDocumental('RESOLUCION_DIRECTORAL', 'CORREGIDO', 'APROBADO')).not.toThrow();
    expect(() => validarTransicionCicloDocumental('RESOLUCION_DIRECTORAL', 'APROBADO', 'RESERVADO_PARA_FIRMA')).not.toThrow();
    expect(() => validarTransicionCicloDocumental('RESOLUCION_DIRECTORAL', 'RESERVADO_PARA_FIRMA', 'FIRMADO')).not.toThrow();
    expect(() => validarTransicionCicloDocumental('RESOLUCION_DIRECTORAL', 'FIRMADO', 'EMITIDO')).not.toThrow();
    expect(() => validarTransicionCicloDocumental('PAPELETA_ENTREGA', 'APROBADO', 'EMITIDO')).not.toThrow();
    expect(() => validarTransicionCicloDocumental('ACUSE_RECEPCION', 'BORRADOR', 'EMITIDO')).not.toThrow();
    // ACTA (aunque categoría ADMINISTRATIVO) exige firma digital y NO admite emisión operativa sin firma:
    let errActa: unknown;
    try { validarTransicionCicloDocumental('ACTA', 'APROBADO', 'EMITIDO'); } catch (e) { errActa = e; }
    expect(errActa).toMatchObject({ status: 409, code: 'TRANSICION_CICLO_DOCUMENTAL_INVALIDA' });
    // MEMORANDUM exige firma antes de EMITIDO:
    let errMemo: unknown;
    try { validarTransicionCicloDocumental('MEMORANDUM', 'BORRADOR', 'EMITIDO'); } catch (e) { errMemo = e; }
    expect(errMemo).toMatchObject({ status: 409, code: 'TRANSICION_CICLO_DOCUMENTAL_INVALIDA' });
    // Política ADMINISTRATIVO en abstracto NO exime de firma:
    expect(obtenerPoliticaCicloDocumental('ADMINISTRATIVO').requiereFirmaDigital).toBe(true);

    // A1/A3: Verificar en código productivo ausencia de UUID COMPROBANTE_PAGO y de respaldo ANEXO en resoluciones, y emitido_en en reserva
    const resSvcSrc = fs.readFileSync(path.resolve('src/domains/docucore/resoluciones.service.ts'), 'utf8');
    expect(resSvcSrc).not.toContain('b7f37bde-ec45-49d0-b28e-fc2ad4341b60');
    expect(resSvcSrc).not.toContain("codigo = 'ANEXO'");
    expect(resSvcSrc).toContain("($1::uuid, $2, NULL, $3, $4, 'BORRADOR_PENDIENTE_FIRMA'");

    const edSvcSrc = fs.readFileSync(path.resolve('src/domains/docucore/documentosEditor.service.ts'), 'utf8');
    const bloqueReserva = edSvcSrc.slice(
      edSvcSrc.indexOf('export async function reservarCorrelativoParaEmision'),
      edSvcSrc.indexOf('export async function registrarFalloFirmaDocumento'),
    );
    expect(bloqueReserva).not.toContain('emitido_en =');
    expect(edSvcSrc).toContain("validarTransicionCicloDocumental(tipoCodigo, estadoActual, 'RESERVADO_PARA_FIRMA')");
    expect(edSvcSrc).not.toContain('actorCtx?.accesoGlobal ? (datos.emisorNombre');

    const firmaCtrlSrc = fs.readFileSync(path.resolve('src/domains/docucore/firma.controller.ts'), 'utf8');
    expect(firmaCtrlSrc).toContain("documento.s3_key.startsWith('certificados-estudios/')");
  });

  it('IMP-04 §5: transicionarEstadoDocumento rechaza FIRMADO por API directa, rechaza EMITIDO sin firma y exige ámbito de unidad orgánica', async () => {
    const query = vi.fn(async (sql: string) => {
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 };
      if (sql.includes('to_regclass')) {
        return { rows: [{ tabla_plantilla: 'ok', tabla_correlativo: 'ok', tabla_documento: 'ok' }], rowCount: 1 };
      }
      if (sql.includes('FROM sigd_doc.documento_institucional')) {
        return {
          rows: [{
            estado: 'RESERVADO_PARA_FIRMA',
            tipo_codigo: 'MEMORANDUM',
            creado_por: USER_ID,
            institucion_id: INST_ID,
            area_emisora_codigo: 'SEC',
            expediente_id: null,
            firmado_en: null,
          }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 1 };
    });
    const pool = { query, connect: vi.fn(async () => ({ query, release: vi.fn() })) } as unknown as Pool;

    // 1. No se puede alcanzar FIRMADO por POST /transicion (rechazado por esquema Zod)
    await expect(
      transicionarEstadoDocumento(pool, DOC_ID, { estadoDestino: 'FIRMADO' }, USER_ID, { accesoGlobal: false, areaCodigo: 'SEC' }),
    ).rejects.toThrow();

    // 2. No se puede alcanzar EMITIDO sin firma digital previa
    await expect(
      transicionarEstadoDocumento(pool, DOC_ID, { estadoDestino: 'EMITIDO' }, USER_ID, { accesoGlobal: false, areaCodigo: 'SEC' }),
    ).rejects.toMatchObject({ status: 409 });

    // 3. No se permite transicionar documento de otra unidad orgánica
    await expect(
      transicionarEstadoDocumento(pool, DOC_ID, { estadoDestino: 'EN_REVISION' }, USER_ID, { accesoGlobal: false, areaCodigo: 'ADM' }),
    ).rejects.toMatchObject({ status: 403 });
  });
});
