import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import type { Pool } from 'pg';
import type { S3Client } from '@aws-sdk/client-s3';
import { construirApp } from '../../../../src/app.js';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';

describe('Entrega segura del resultado y consulta pública verificada (Casos A–G)', () => {
  const secret = 'entrega-segura-secret-32-characters!';
  const anteriorSecret = process.env.AUTH_JWT_SECRET;
  const anteriorSmtp = process.env.SMTP_HOST;

  const personaTitular = '10101010-1010-4101-8101-101010101010';
  const usuarioTitular = '20202020-2020-4202-8202-202020202020';
  const usuarioTercero = '30303030-3030-4303-8303-303030303030';
  const personaTercero = '40404040-4040-4404-8404-404040404040';

  const expPendienteId = 'aaaa1111-1111-4111-8111-111111111111';
  const expResueltoConPdfId = 'bbbb2222-2222-4222-8222-222222222222';
  const expResueltoSinMinioId = 'cccc3333-3333-4333-8333-333333333333';
  const expSinCuentaId = 'dddd4444-4444-4444-8444-444444444444';

  const notifConPdfId = 'eeee5555-5555-4555-8555-555555555555';
  const notifSinMinioId = 'ffff6666-6666-4666-8666-666666666666';

  const cutPendiente = 'EXP-2026-880001';
  const cutResueltoConPdf = 'EXP-2026-880002';
  const cutResueltoSinMinio = 'EXP-2026-880003';
  const cutSinCuenta = 'EXP-2026-880004';
  const dniTitular = '44556677';

  beforeAll(() => {
    process.env.AUTH_JWT_SECRET = secret;
    delete process.env.SMTP_HOST;
  });

  afterAll(() => {
    if (anteriorSecret === undefined) delete process.env.AUTH_JWT_SECRET;
    else process.env.AUTH_JWT_SECRET = anteriorSecret;
    if (anteriorSmtp === undefined) delete process.env.SMTP_HOST;
    else process.env.SMTP_HOST = anteriorSmtp;
  });

  function crearAppPrueba(minioExistePorKey: Record<string, boolean>) {
    const s3Mock = {
      send: vi.fn(async (cmd: any) => {
        const key = cmd?.input?.Key as string;
        if (minioExistePorKey[key]) {
          return { ContentLength: 143093 };
        }
        const err: any = new Error('NotFound');
        err.name = 'NotFound';
        err.$metadata = { httpStatusCode: 404 };
        throw err;
      }),
    } as unknown as S3Client;

    let fechaDescargaNotif: Date | null = null;
    let trazaEnlace = 0;
    let trazaDescarga = 0;

    const queryMock = vi.fn(async (sql: string, params: unknown[] = []) => {
        // Identidad persona por usuario
        if (sql.includes('FROM sigd_auth.cuenta_usuario') && sql.includes('id_persona')) {
          const uid = params[0];
          if (uid === usuarioTercero) {
            return {
              rows: [
                {
                  id_persona: personaTercero,
                  activo: true,
                  nombre_completo: 'TERCERO AJENO',
                  correo: 'tercero@test.pe',
                  id_documento: '99887766',
                  tipo: 'NATURAL',
                },
              ],
              rowCount: 1,
            };
          }
          return {
            rows: [
              {
                id_persona: personaTitular,
                activo: true,
                nombre_completo: 'TITULAR PRUEBA',
                correo: 'titular@test.pe',
                id_documento: dniTitular,
                tipo: 'NATURAL',
              },
            ],
            rowCount: 1,
          };
        }

        // Consulta pública principal
        if (sql.includes('FROM sigd_tra.expediente e') && sql.includes('e.codigo_expediente = $1')) {
          const cut = params[0];
          const map: Record<string, any> = {
            [cutPendiente]: {
              expediente_id: expPendienteId,
              cut: cutPendiente,
              anio_fiscal: 2026,
              estado_tramite: 'PENDIENTE_PAGO',
              tipo_tramite: 'Certificado de Inglés',
              asunto: 'Certificado de Inglés pendiente',
              fecha_envio_real: new Date('2026-11-18T10:00:00Z'),
              fecha_radicacion_legal: new Date('2026-11-18T10:00:00Z'),
              fuera_de_horario: false,
              canal_recepcion: 'MESA_DIGITAL',
              total_folios: 2,
              numero_documento: dniTitular,
              tiene_cuenta_vinculada: true,
              estado_pago: 'PENDIENTE',
            },
            [cutResueltoConPdf]: {
              expediente_id: expResueltoConPdfId,
              cut: cutResueltoConPdf,
              anio_fiscal: 2026,
              estado_tramite: 'RESUELTO',
              tipo_tramite: 'Certificado de Inglés',
              asunto: 'Certificado de Inglés resuelto',
              fecha_envio_real: new Date('2026-11-18T10:00:00Z'),
              fecha_radicacion_legal: new Date('2026-11-18T10:00:00Z'),
              fuera_de_horario: false,
              canal_recepcion: 'MESA_DIGITAL',
              total_folios: 3,
              numero_documento: dniTitular,
              tiene_cuenta_vinculada: true,
              estado_pago: 'CONFIRMADO',
            },
            [cutResueltoSinMinio]: {
              expediente_id: expResueltoSinMinioId,
              cut: cutResueltoSinMinio,
              anio_fiscal: 2026,
              estado_tramite: 'RESUELTO',
              tipo_tramite: 'Certificado de Inglés',
              asunto: 'Resolución sin PDF en MinIO',
              fecha_envio_real: new Date('2026-11-18T10:00:00Z'),
              fecha_radicacion_legal: new Date('2026-11-18T10:00:00Z'),
              fuera_de_horario: false,
              canal_recepcion: 'MESA_DIGITAL',
              total_folios: 3,
              numero_documento: dniTitular,
              tiene_cuenta_vinculada: true,
              estado_pago: 'CONFIRMADO',
            },
            [cutSinCuenta]: {
              expediente_id: expSinCuentaId,
              cut: cutSinCuenta,
              anio_fiscal: 2026,
              estado_tramite: 'RESUELTO',
              tipo_tramite: 'Certificado de Inglés',
              asunto: 'Solicitud sin cuenta',
              fecha_envio_real: new Date('2026-11-18T10:00:00Z'),
              fecha_radicacion_legal: new Date('2026-11-18T10:00:00Z'),
              fuera_de_horario: false,
              canal_recepcion: 'MESA_DIGITAL',
              total_folios: 3,
              numero_documento: dniTitular,
              tiene_cuenta_vinculada: false,
              estado_pago: 'CONFIRMADO',
            },
          };
          const row = map[String(cut)];
          return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
        }

        // Evaluación resolución pública en ConsultaPublicaService
        if (sql.includes('FROM sigd_doc.resolucion r') && sql.includes('LEFT JOIN sigd_doc.firma_digital_documento')) {
          const eid = params[0];
          if (eid === expPendienteId) return { rows: [], rowCount: 0 };
          if (eid === expResueltoConPdfId || eid === expSinCuentaId) {
            return {
              rows: [
                {
                  resolucion_id: 'res-pdf-ok',
                  numero_resolucion: 'RD-2026-990001',
                  estado: 'NOTIFICADA',
                  resolucion_estado: 'NOTIFICADA',
                  firma_estado: 'FIRMADO_DIGITALMENTE',
                  cvd: 'CVD-2026-AABBCCDDEEFF0011',
                  sha256_firmado: 'a'.repeat(64),
                  s3_bucket: 'sigd-expedientes',
                  s3_key: 'firmados/res-pdf-ok.pdf',
                },
              ],
              rowCount: 1,
            };
          }
          if (eid === expResueltoSinMinioId) {
            return {
              rows: [
                {
                  resolucion_id: 'res-pdf-missing',
                  numero_resolucion: 'RD-2026-990002',
                  estado: 'NOTIFICADA',
                  resolucion_estado: 'NOTIFICADA',
                  firma_estado: 'FIRMADO_DIGITALMENTE',
                  cvd: 'CVD-2026-MISSING000000002',
                  sha256_firmado: 'b'.repeat(64),
                  s3_bucket: 'sigd-expedientes',
                  s3_key: 'firmados/no-existe.pdf',
                },
              ],
              rowCount: 1,
            };
          }
        }

        // Notificación asociada para evaluación pública
        if (sql.includes('FROM sigd_auth.notificacion_casilla') && sql.includes('WHERE cut = $1')) {
          const cut = params[0];
          if (cut === cutPendiente) return { rows: [], rowCount: 0 };
          return {
            rows: [
              {
                id: notifConPdfId,
                estado: 'PUESTA_A_DISPOSICION',
                fecha_lectura: null,
                fecha_descarga: fechaDescargaNotif,
                id_acuse: null,
                usuario_id: cut === cutSinCuenta ? null : usuarioTitular,
              },
            ],
            rowCount: 1,
          };
        }

        // Vinculación aprobada (solo cuando es consulta directa de vinculación, no subconsulta dentro de UPDATE casilla)
        if (!sql.includes('UPDATE sigd_auth.notificacion_casilla') && sql.includes('FROM sigd_tra.solicitud_vinculacion_expediente')) {
          return { rows: [], rowCount: 0 };
        }

        // Autorizar acceso a expediente
        if (sql.includes('SELECT expediente_id, solicitante_id, id_usuario_creador, codigo_expediente')) {
          const eid = params[0];
          if (eid === expResueltoConPdfId) {
            return {
              rows: [
                {
                  expediente_id: expResueltoConPdfId,
                  solicitante_id: personaTitular,
                  id_usuario_creador: usuarioTitular,
                  codigo_expediente: cutResueltoConPdf,
                },
              ],
              rowCount: 1,
            };
          }
          if (eid === expResueltoSinMinioId) {
            return {
              rows: [
                {
                  expediente_id: expResueltoSinMinioId,
                  solicitante_id: personaTitular,
                  id_usuario_creador: usuarioTitular,
                  codigo_expediente: cutResueltoSinMinio,
                },
              ],
              rowCount: 1,
            };
          }
          return { rows: [], rowCount: 0 };
        }

        // Consulta resolución en endpoint /resolucion/descargar
        if (sql.includes('FROM sigd_doc.resolucion r') && sql.includes('expediente_tra_id = $1::uuid')) {
          const eid = params[0];
          if (eid === expResueltoConPdfId) {
            return {
              rows: [
                {
                  resolucion_id: 'res-pdf-ok',
                  numero_resolucion: 'RD-2026-990001',
                  resolucion_estado: 'NOTIFICADA',
                  firma_estado: 'FIRMADO_DIGITALMENTE',
                  cvd: 'CVD-2026-AABBCCDDEEFF0011',
                  sha256_firmado: 'a'.repeat(64),
                  s3_bucket: 'sigd-expedientes',
                  s3_key: 'firmados/res-pdf-ok.pdf',
                },
              ],
              rowCount: 1,
            };
          }
          if (eid === expResueltoSinMinioId) {
            return {
              rows: [
                {
                  resolucion_id: 'res-pdf-missing',
                  numero_resolucion: 'RD-2026-990002',
                  resolucion_estado: 'NOTIFICADA',
                  firma_estado: 'FIRMADO_DIGITALMENTE',
                  cvd: 'CVD-2026-MISSING000000002',
                  sha256_firmado: 'b'.repeat(64),
                  s3_bucket: 'sigd-expedientes',
                  s3_key: 'firmados/no-existe.pdf',
                },
              ],
              rowCount: 1,
            };
          }
          return { rows: [], rowCount: 0 };
        }

        // Notificación ID en descarga desde Mis Expedientes
        if (sql.includes('FROM sigd_auth.notificacion_casilla') && sql.includes('WHERE cut = $1') && sql.includes('ORDER BY fecha_deposito DESC LIMIT 1')) {
          return { rows: [{ id: notifConPdfId }], rowCount: 1 };
        }

        // Confirmar descarga POST /casilla/notificaciones/:id/descarga
        if (sql.includes('UPDATE sigd_auth.notificacion_casilla') && sql.includes('fecha_descarga = COALESCE')) {
          fechaDescargaNotif = new Date('2026-11-18T12:00:00Z');
          return {
            rows: [
              {
                id: notifConPdfId,
                usuario_id: usuarioTitular,
                correo_destinatario: 'titular@test.pe',
                cut: cutResueltoConPdf,
                asunto: 'Resolución Cert. Inglés',
                tipo_acto: 'RESOLUCION',
                numero_documento: 'RD-2026-990001',
                cuerpo: {},
                referencia: cutResueltoConPdf,
                estado: 'LEIDO',
                fecha_deposito: new Date('2026-11-18T11:00:00Z'),
                fecha_lectura: new Date('2026-11-18T11:30:00Z'),
                fecha_descarga: fechaDescargaNotif,
                hash_sha256: 'a'.repeat(64),
                cvd: 'CVD-2026-AABBCCDDEEFF0011',
                id_acuse: null,
                acuse_hash_sha256: null,
                acuse_sellado_tiempo: null,
                documento_url: 'firmados/res-pdf-ok.pdf',
                creado_en: new Date('2026-11-18T11:00:00Z'),
              },
            ],
            rowCount: 1,
          };
        }

        // Casilla descarga documento por notificación
        if (sql.includes('SELECT documento_url, cut, tipo_acto, asunto, cvd, cuerpo')) {
          const nid = params[0];
          const uid = params[1];
          if (uid !== usuarioTitular) return { rows: [], rowCount: 0 };
          return {
            rows: [
              {
                documento_url: nid === notifSinMinioId ? 'firmados/no-existe.pdf' : 'firmados/res-pdf-ok.pdf',
                cut: nid === notifSinMinioId ? cutResueltoSinMinio : cutResueltoConPdf,
                tipo_acto: 'RESOLUCION',
                asunto: 'Resolución Cert. Inglés',
                cvd: null,
                cuerpo: {},
              },
            ],
            rowCount: 1,
          };
        }

        if (sql.includes('INSERT INTO sigd_auth.notificacion_trazabilidad_evento')) {
          const paramsStr = JSON.stringify(params);
          if (paramsStr.includes('descargaConfirmada')) {
            trazaDescarga++;
          } else if (sql.includes('ENLACE_DE_DESCARGA_GENERADO')) {
            trazaEnlace++;
          }
          return { rows: [{ id: 'traza-1' }], rowCount: 1 };
        }

        return { rows: [], rowCount: 0 };
      });

    const poolMock = {
      query: queryMock,
      connect: vi.fn(async () => ({ query: queryMock, release: vi.fn() })),
    } as unknown as Pool;

    const app = construirApp(poolMock, { s3Client: s3Mock });
    return {
      app,
      getTraza: () => ({ fechaDescargaNotif, trazaEnlace, trazaDescarga }),
    };
  }

  const tokenTitular = () => firmarTokenAcceso({ sub: usuarioTitular, roles: ['CIUDADANO'], secreto: secret });
  const tokenTercero = () => firmarTokenAcceso({ sub: usuarioTercero, roles: ['CIUDADANO'], secreto: secret });

  it('Caso A y G: expediente pendiente via POST no expone documento en URL ni afirma resultado disponible', async () => {
    const { app } = crearAppPrueba({ 'firmados/res-pdf-ok.pdf': true });
    const res = await request(app)
      .post('/api/v1/tramites/consulta-publica')
      .send({ cut: cutPendiente, documento: dniTitular });

    expect(res.status).toBe(200);
    expect(res.body.estadoPago).toBe('PENDIENTE');
    expect(res.body.resultadoPublico.resolucionEmitida).toBe(false);
    expect(res.body.resultadoPublico.archivoDisponible).toBe(false);
    expect(res.body.resultadoPublico.estadoNotificacion).toBe('NO_EMITIDA');
    expect(res.body.areaActual).toBeUndefined();
    expect(res.body.administrado).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toContain(dniTitular);
    expect(JSON.stringify(res.body)).not.toContain('firmados/');
  });

  it('Caso B y F: expediente resuelto con PDF real permite descarga autenticada y diferencia enlace generado vs DESCARGADA', async () => {
    const { app, getTraza } = crearAppPrueba({ 'firmados/res-pdf-ok.pdf': true });

    const resPublica = await request(app)
      .post('/api/v1/tramites/consulta-publica')
      .send({ cut: cutResueltoConPdf, documento: dniTitular });

    expect(resPublica.status).toBe(200);
    expect(resPublica.body.estadoPago).toBe('CONFIRMADO');
    expect(resPublica.body.resultadoPublico.resolucionEmitida).toBe(true);
    expect(resPublica.body.resultadoPublico.archivoDisponible).toBe(true);
    expect(resPublica.body.resultadoPublico.canalEntregaDisponible).toBe('CASILLA_VINCULADA');
    expect(resPublica.body.resultadoPublico.estadoNotificacion).toBe('PUESTA_A_DISPOSICION');

    const resDescarga = await request(app)
      .get(`/api/v1/tramites/expedientes/${expResueltoConPdfId}/resolucion/descargar`)
      .set('Authorization', `Bearer ${tokenTitular()}`);

    expect(resDescarga.status).toBe(200);
    expect(resDescarga.body.downloadUrl).toContain('res-pdf-ok.pdf');
    expect(resDescarga.body.tamanoBytes).toBe(143093);
    expect(resDescarga.body.cvd).toBe('CVD-2026-AABBCCDDEEFF0011');
    expect(getTraza().fechaDescargaNotif).toBeNull();
    expect(getTraza().trazaEnlace).toBe(1);

    const resConfirm = await request(app)
      .post(`/api/v1/casilla/notificaciones/${notifConPdfId}/descarga`)
      .set('Authorization', `Bearer ${tokenTitular()}`);

    expect(resConfirm.status).toBe(200);
    expect(resConfirm.body.estadoDetallado).toBe('DESCARGADA');
    expect(getTraza().fechaDescargaNotif).not.toBeNull();
    expect(getTraza().trazaDescarga).toBe(1);
  });

  it('Caso C: si resolución existe en PostgreSQL pero falta archivo PDF en MinIO, consulta pública reporta archivoDisponible=false y descarga falla con 404', async () => {
    const { app } = crearAppPrueba({ 'firmados/res-pdf-ok.pdf': true });

    const resPub = await request(app)
      .post('/api/v1/tramites/consulta-publica')
      .send({ cut: cutResueltoSinMinio, documento: dniTitular });

    expect(resPub.status).toBe(200);
    expect(resPub.body.resultadoPublico.resolucionEmitida).toBe(true);
    expect(resPub.body.resultadoPublico.archivoDisponible).toBe(false);

    const resDescExp = await request(app)
      .get(`/api/v1/tramites/expedientes/${expResueltoSinMinioId}/resolucion/descargar`)
      .set('Authorization', `Bearer ${tokenTitular()}`);
    expect(resDescExp.status).toBe(404);

    const resDescCas = await request(app)
      .get(`/api/v1/casilla/notificaciones/${notifSinMinioId}/documento/descargar`)
      .set('Authorization', `Bearer ${tokenTitular()}`);
    expect(resDescCas.status).toBe(404);
  });

  it('Caso D: usuario ajeno recibe 403 al intentar descargar resolución de otro ciudadano (Anti-BOLA)', async () => {
    const { app } = crearAppPrueba({ 'firmados/res-pdf-ok.pdf': true });
    const res = await request(app)
      .get(`/api/v1/tramites/expedientes/${expResueltoConPdfId}/resolucion/descargar`)
      .set('Authorization', `Bearer ${tokenTercero()}`);

    expect(res.status).toBe(403);
  });

  it('Caso E: expediente radicado sin cuenta y sin SMTP no simula envío de correo y orienta vinculación o recojo presencial', async () => {
    const { app } = crearAppPrueba({ 'firmados/res-pdf-ok.pdf': true });
    const res = await request(app)
      .post('/api/v1/tramites/consulta-publica')
      .send({ cut: cutSinCuenta, documento: dniTitular });

    expect(res.status).toBe(200);
    expect(res.body.resultadoPublico.canalCorreoVerificable).toBe(false);
    expect(res.body.resultadoPublico.canalEntregaDisponible).toBe('VINCULACION_O_VENTANILLA');
    expect(res.body.resultadoPublico.estadoNotificacion).toBe('PUESTA_A_DISPOSICION');
    expect(res.body.resultadoPublico.requiereIdentificacionAdicionalParaDescarga).toBe(true);
    expect(res.body.downloadUrl).toBeUndefined();
  });
});
