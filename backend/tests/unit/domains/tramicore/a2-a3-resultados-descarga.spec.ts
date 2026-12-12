import { describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import express from 'express';
import request from 'supertest';
import {
  evaluarEntregaDocumentoCiudadano,
  verificarEntregableParaCiudadanoEnStorage,
} from '../../../../src/core/storage/documentoEntrega.policy.js';
import { clasificarBandejaExpediente } from '../../../../src/domains/tramicore/tramites.controller.js';
import { ConsultaPublicaService } from '../../../../src/domains/tramicore/consultaPublica.service.js';
import { crearRouterStorage } from '../../../../src/core/storage/storage.router.js';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';

function testErrorHandler(err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) {
  res.status(err?.status ?? 500).json({ code: err?.code ?? 'INTERNAL_ERROR', detail: err?.detail ?? err?.message });
}

describe('A2/A3 — Entrega segura de resultados y protección de borradores', () => {
  describe('Política evaluarEntregaDocumentoCiudadano y clasificación de bandeja', () => {
    it('autoriza resolución con estado FIRMADA bajo denominación real Resolución Directoral', () => {
      const ev = evaluarEntregaDocumentoCiudadano({
        s3Key: 'resoluciones/RD-2026-000012.pdf',
        nombreArchivo: 'RD-2026-000012.pdf',
        resolucion: { estado: 'FIRMADA', hash_pades: '947d090a' },
      });
      expect(ev.entregableCiudadano).toBe(true);
      expect(ev.categoria).toBe('RESULTADO_TRAMITE');
      expect(ev.tipoDocumental).toBe('Resolución Directoral');
      expect(ev.estadoFirmaRegistrado).toBe('FIRMADO_REGISTRADO');
    });

    it('bloquea resolución en BORRADOR_PENDIENTE_FIRMA (ej. RD-2026-000010.pdf)', () => {
      const ev = evaluarEntregaDocumentoCiudadano({
        s3Key: 'resoluciones/RD-2026-000010.pdf',
        nombreArchivo: 'RD-2026-000010.pdf',
        resolucion: { estado: 'BORRADOR_PENDIENTE_FIRMA', hash_pades: null },
      });
      expect(ev.entregableCiudadano).toBe(false);
      expect(ev.motivoBloqueo).toBe('PENDIENTE_FIRMA_OBLIGATORIA');
      expect(ev.estadoFirmaRegistrado).toBe('PENDIENTE_FIRMA');
    });

    it('bloquea claves internas o borradores por prefijo o nombre', () => {
      expect(
        evaluarEntregaDocumentoCiudadano({
          s3Key: 'borradores/oficio_01.pdf',
          nombreArchivo: 'oficio_01.pdf',
        }).entregableCiudadano,
      ).toBe(false);
      expect(
        evaluarEntregaDocumentoCiudadano({
          s3Key: 'internos/memorando.pdf',
          nombreArchivo: 'memorando.pdf',
        }).entregableCiudadano,
      ).toBe(false);
    });

    it('no exime automáticamente de firma a constancias/comunicaciones sin configuración documental explícita', () => {
      const anexo = evaluarEntregaDocumentoCiudadano({
        s3Key: 'expedientes/EXP-2026-000018/anexo.pdf',
        nombreArchivo: 'anexo.pdf',
      });
      expect(anexo.entregableCiudadano).toBe(true);
      expect(anexo.categoria).toBe('COMPLEMENTARIO');
      expect(anexo.estadoFirmaRegistrado).toBe('NO_REQUIERE_FIRMA');

      // Sin configuración exigeFirmaTipoDoc=false ni firma registrada -> fail-closed
      const constanciaSinConfig = evaluarEntregaDocumentoCiudadano({
        s3Key: 'constancias/CONST-2026-01.pdf',
        nombreArchivo: 'CONST-2026-01.pdf',
      });
      expect(constanciaSinConfig.entregableCiudadano).toBe(false);
      expect(constanciaSinConfig.motivoBloqueo).toBe('CONFIGURACION_FIRMA_NO_ACREDITADA');

      // Con exigeFirmaTipoDoc=true sin firma digital -> bloqueada
      const constanciaExigeFirma = evaluarEntregaDocumentoCiudadano({
        s3Key: 'constancias/CONST-2026-02.pdf',
        nombreArchivo: 'CONST-2026-02.pdf',
        metadatos: { exigeFirmaTipoDoc: true, tipoDocCodigo: 'CONSTANCIA', tipoDocNombre: 'Constancia Oficial' },
      });
      expect(constanciaExigeFirma.entregableCiudadano).toBe(false);
      expect(constanciaExigeFirma.motivoBloqueo).toBe('PENDIENTE_FIRMA_OBLIGATORIA');

      // Con configuración documental explícita exigeFirmaTipoDoc=false -> permitida
      const constanciaSinFirmaConfig = evaluarEntregaDocumentoCiudadano({
        s3Key: 'constancias/CONST-2026-03.pdf',
        nombreArchivo: 'CONST-2026-03.pdf',
        metadatos: { exigeFirmaTipoDoc: false, tipoDocCodigo: 'CONSTANCIA_SIMPLE', tipoDocNombre: 'Constancia' },
      });
      expect(constanciaSinFirmaConfig.entregableCiudadano).toBe(true);
      expect(constanciaSinFirmaConfig.categoria).toBe('RESULTADO_TRAMITE');
      expect(constanciaSinFirmaConfig.estadoFirmaRegistrado).toBe('NO_REQUIERE_FIRMA');
    });

    it('bloquea documentos firmados no autorizados para entrega (desglosado, interno/reservado o versión previa sin firma)', () => {
      expect(
        evaluarEntregaDocumentoCiudadano({
          s3Key: 'internos/oficio_firmado.pdf',
          nombreArchivo: 'oficio_firmado.pdf',
          metadatos: { firmaDigitalEstado: 'FIRMADO_DIGITALMENTE' },
        }).entregableCiudadano,
      ).toBe(false);
      expect(
        evaluarEntregaDocumentoCiudadano({
          s3Key: 'resoluciones/RD-2026-000012.pdf',
          nombreArchivo: 'RD-2026-000012.pdf',
          resolucion: { estado: 'FIRMADA', hash_pades: '947d090a' },
          metadatos: { desglosado: true, firmaDigitalEstado: 'FIRMADO_DIGITALMENTE' },
        }).entregableCiudadano,
      ).toBe(false);
      expect(
        evaluarEntregaDocumentoCiudadano({
          s3Key: 'resoluciones/RD-2026-000011.pdf',
          nombreArchivo: 'RD-2026-000011.pdf',
          resolucion: { estado: 'FIRMADA', hash_pades: '6e79ce92' },
          metadatos: { esOriginalConVersionFirmada: true },
        }).entregableCiudadano,
      ).toBe(false);

      // SUZ26-006 digitalizado conforme y notificado, y entregables operativos confirmados (PAPELETA_ENTREGA / AUTORIZACION_ALQUILER)
      const certInglesEntregable = evaluarEntregaDocumentoCiudadano({
        s3Key: 'digitalizados/cert_ingles.pdf',
        nombreArchivo: 'cert_ingles.pdf',
        certificadoEstado: 'NOTIFICADO',
        metadatos: {
          modalidadCertificadoEstudios: 'FISICO_DIGITALIZADO',
          estadoRevisionDigitalizado: 'CONFORME',
          esFirmaDigitalCriptografica: false,
          codigoTramite: 'SUZ26-006',
        },
      });
      expect(certInglesEntregable.entregableCiudadano).toBe(true);
      expect(certInglesEntregable.tipoDocumental).toContain('Inglés');

      const papeleta = evaluarEntregaDocumentoCiudadano({
        s3Key: 'docucore/confirmados/doc-1/v1_abc.pdf',
        nombreArchivo: 'PAP-ENT-2026-MFOR-0001.pdf',
        metadatos: {
          tipoDocCodigo: 'PAPELETA_ENTREGA',
          tipoDocNombre: 'Papeleta de entrega / salida',
          exigeFirmaTipoDoc: false,
        },
      });
      expect(papeleta).toMatchObject({ categoria: 'RESULTADO_TRAMITE', entregableCiudadano: true });

      const autAlquiler = evaluarEntregaDocumentoCiudadano({
        s3Key: 'docucore/confirmados/doc-2/v1_def.pdf',
        nombreArchivo: 'AUT-ALQ-2026-ADM-0001.pdf',
        metadatos: {
          tipoDocCodigo: 'AUTORIZACION_ALQUILER',
          tipoDocNombre: 'Autorización de alquiler',
          exigeFirmaTipoDoc: true,
        },
      });
      expect(autAlquiler).toMatchObject({ categoria: 'RESULTADO_TRAMITE', entregableCiudadano: true });
    });

    it('no determina FAVORABLE solo por resolución firmada: exige decisión documentada y usa SIN_CONFIRMAR si falta evidencia', () => {
      expect(clasificarBandejaExpediente('ARCHIVADO', null)).toEqual({
        categoriaBandeja: 'FINALIZADO',
        resultadoTipo: 'SIN_CONFIRMAR',
      });
      expect(clasificarBandejaExpediente('CERRADO', null)).toEqual({
        categoriaBandeja: 'FINALIZADO',
        resultadoTipo: 'SIN_CONFIRMAR',
      });
      expect(clasificarBandejaExpediente('FINALIZADO', null)).toEqual({
        categoriaBandeja: 'FINALIZADO',
        resultadoTipo: 'SIN_CONFIRMAR',
      });
      expect(clasificarBandejaExpediente('ARCHIVADO', 'PROCEDENTE')).toEqual({
        categoriaBandeja: 'FINALIZADO',
        resultadoTipo: 'FAVORABLE',
      });
      expect(clasificarBandejaExpediente('ARCHIVADO', 'IMPROCEDENTE')).toEqual({
        categoriaBandeja: 'FINALIZADO',
        resultadoTipo: 'DESFAVORABLE',
      });
      expect(clasificarBandejaExpediente('DENEGADO', null)).toEqual({
        categoriaBandeja: 'FINALIZADO',
        resultadoTipo: 'DESFAVORABLE',
      });
      expect(clasificarBandejaExpediente('EN_PROCESO', null)).toEqual({
        categoriaBandeja: 'EN_PROCESO',
        resultadoTipo: 'EN_TRAMITE',
      });
    });

    it('verificarEntregableParaCiudadanoEnStorage aplica fail-closed si la resolución no existe o no está firmada', async () => {
      const dbMock = {
        query: vi
          .fn()
          .mockResolvedValueOnce({ rows: [{ estado: 'FIRMADA', hash_pades: 'abc' }] })
          .mockResolvedValueOnce({ rows: [{ estado: 'BORRADOR_PENDIENTE_FIRMA', hash_pades: null }] })
          .mockResolvedValueOnce({ rows: [] }),
      } as unknown as Pool;

      const ok = await verificarEntregableParaCiudadanoEnStorage(
        dbMock,
        '11111111-1111-4111-8111-111111111111',
        'resoluciones/RD-2026-000012.pdf',
        'RD-2026-000012.pdf',
      );
      expect(ok.entregableCiudadano).toBe(true);

      const borrador = await verificarEntregableParaCiudadanoEnStorage(
        dbMock,
        '11111111-1111-4111-8111-111111111111',
        'resoluciones/RD-2026-000010.pdf',
        'RD-2026-000010.pdf',
      );
      expect(borrador.entregableCiudadano).toBe(false);

      const sinRegistro = await verificarEntregableParaCiudadanoEnStorage(
        dbMock,
        '11111111-1111-4111-8111-111111111111',
        'resoluciones/RD-2026-000099.pdf',
        'RD-2026-000099.pdf',
      );
      expect(sinRegistro.entregableCiudadano).toBe(false);
    });
  });

  describe('ConsultaPublicaService — Exposición controlada de resultados y omisión de borradores', () => {
    function crearPoolConsulta(docRows: Record<string, unknown>[]) {
      const query = vi.fn(async (sql: string) => {
        const s = sql.replace(/\s+/g, ' ');
        if (s.includes('FROM sigd_tra.expediente te')) {
          return {
            rows: [
              {
                expediente_id: '22222222-2222-4222-8222-222222222222',
                cut: 'EXP-2026-000018',
                codigo_unico_tramite: 'EXP-2026-000018',
                anio_fiscal: 2026,
                estado_tramite: 'ARCHIVADO',
                estado: 'ARCHIVADO',
                asunto: 'Solicitud de Certificado de Estudios',
                canal_recepcion: 'MESA_VIRTUAL',
                total_folios: 2,
                fecha_envio_real: new Date('2026-10-28T10:00:00Z'),
                fecha_radicacion_legal: new Date('2026-10-28T10:00:00Z'),
                fuera_de_horario: false,
                codigo_procedimiento: 'SUZ26-035',
                nombre_procedimiento: 'Certificado de Estudios',
                tipo_tramite: 'SUZ26-035',
                tipo_documento: 'DNI',
                numero_documento: '41234789',
                nombres: 'Ciudadano',
                apellido_paterno: 'Demo',
                apellido_materno: null,
                requiere_pago: false,
                condicion_economica: 'GRATUITO',
              },
            ],
          };
        }
        if (s.includes('FROM sigd_doc.documento_adjunto')) {
          return { rows: docRows };
        }
        if (s.includes('FROM sigd_doc.resolucion')) {
          return {
            rows: [
              {
                numero_borrador: 'RD-2026-000012',
                numero_resolucion: 'RD-2026-000012',
                tipo_resolucion: 'DIRECTORAL',
                estado: 'FIRMADA',
                hash_pades: '947d090a',
                firmado_en: new Date('2026-10-28T11:00:00Z'),
              },
              {
                numero_borrador: 'RD-2026-000010',
                numero_resolucion: null,
                tipo_resolucion: 'DIRECTORAL',
                estado: 'BORRADOR_PENDIENTE_FIRMA',
                hash_pades: null,
                firmado_en: null,
              },
            ],
          };
        }
        return { rows: [] };
      });
      return {
        query,
        connect: vi.fn(async () => ({ query, release: vi.fn() })),
      } as unknown as Pool;
    }

    it('expone documentoId y descargable=true al titular para resolución firmada y omite borradores pendientes de firma', async () => {
      const pool = crearPoolConsulta([
        {
          documento_adjunto_id: 'b2714ae6-2faa-414e-adeb-44eac88d2c3f',
          s3_key: 'resoluciones/RD-2026-000012.pdf',
          nombre_archivo: 'RD-2026-000012.pdf',
          content_type: 'application/pdf',
          sha256: '947d090a',
          resolucion_estado: 'FIRMADA',
          resolucion_numero_borrador: 'RD-2026-000012',
          resolucion_numero_resolucion: 'RD-2026-000012',
          resolucion_tipo: 'DIRECTORAL',
          resolucion_hash_pades: '947d090a',
          resolucion_firmado_en: new Date('2026-10-28T11:00:00Z'),
        },
        {
          documento_adjunto_id: 'f93d5036-9c38-467a-852c-5d44ebec84c1',
          s3_key: 'resoluciones/RD-2026-000010.pdf',
          nombre_archivo: 'RD-2026-000010.pdf',
          content_type: 'application/pdf',
          sha256: 'deadbeef',
          resolucion_estado: 'BORRADOR_PENDIENTE_FIRMA',
          resolucion_numero_borrador: 'RD-2026-000010',
          resolucion_numero_resolucion: null,
          resolucion_tipo: 'DIRECTORAL',
          resolucion_hash_pades: null,
          resolucion_firmado_en: null,
        },
      ]);

      const svc = new ConsultaPublicaService(pool);
      const dto = await svc.consultarPorCut(
        { cut: 'EXP-2026-000018' },
        { esTitular: true, esFuncionario: false },
      );

      expect(dto.documentos).toHaveLength(1);
      expect(dto.documentos[0]).toMatchObject({
        documentoId: 'b2714ae6-2faa-414e-adeb-44eac88d2c3f',
        nombreArchivo: 'RD-2026-000012.pdf',
        categoria: 'RESULTADO_TRAMITE',
        tipoDocumental: 'Resolución Directoral',
        estadoFirmaRegistrado: 'FIRMADO_REGISTRADO',
        descargable: true,
      });
    });

    it('Canal 4 anónimo (soloResumenPublico) no expone documentos ni documentoId', async () => {
      const pool = crearPoolConsulta([
        {
          documento_adjunto_id: 'b2714ae6-2faa-414e-adeb-44eac88d2c3f',
          s3_key: 'resoluciones/RD-2026-000012.pdf',
          nombre_archivo: 'RD-2026-000012.pdf',
          content_type: 'application/pdf',
          sha256: '947d090a',
          resolucion_estado: 'FIRMADA',
        },
      ]);

      const svc = new ConsultaPublicaService(pool);
      const dto = await svc.consultarPorCut(
        { cut: 'EXP-2026-000018' },
        { soloResumenPublico: true },
      );
      expect(dto.documentos).toEqual([]);
    });
  });

  describe('storage.router — Bloqueo de descarga directa/prefirmada de borradores', () => {
    const CIUDADANO_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const OTRO_CIUDADANO_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const DIRECTOR_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    const DOC_BORRADOR_ID = 'f93d5036-9c38-467a-852c-5d44ebec84c1';
    const DOC_FIRMADO_ID = 'b2714ae6-2faa-414e-adeb-44eac88d2c3f';

    const SESION_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

    function crearAppStorage() {
      const pool = {
        query: vi.fn(async (sql: string, params?: unknown[]) => {
          const s = sql.replace(/\s+/g, ' ');
          if (s.includes('FROM sigd_auth.sesion_usuario')) {
            return { rows: [{ revocado_en: null, expira_en: new Date(Date.now() + 3600_000) }] };
          }
          if (s.includes('FROM sigd_auth.cuenta_usuario')) {
            const uid = String(params?.[0] ?? '');
            return {
              rows: [
                {
                  id_usuario: uid,
                  id_persona: uid,
                  token_version: '1',
                  contexto_revocado: false,
                  requiere_seleccion_contexto: false,
                },
              ],
            };
          }
          if (s.includes('FROM sigd_doc.documento_adjunto a')) {
            const uid = String(params?.[2] ?? '');
            if (uid === OTRO_CIUDADANO_ID) return { rows: [] };
            const docId = String(params?.[4] ?? '');
            const key = String(params?.[1] ?? '');
            const isBorrador = docId === DOC_BORRADOR_ID || key.includes('RD-2026-000010');
            return {
              rows: [
                {
                  documento_adjunto_id: isBorrador ? DOC_BORRADOR_ID : DOC_FIRMADO_ID,
                  expediente_id: '22222222-2222-4222-8222-222222222222',
                  nombre_archivo: isBorrador ? 'RD-2026-000010.pdf' : 'RD-2026-000012.pdf',
                  sha256: isBorrador ? 'deadbeef' : '947d090a',
                  s3_bucket: 'sigd-sandbox-e2e',
                  s3_key: isBorrador ? 'resoluciones/RD-2026-000010.pdf' : 'resoluciones/RD-2026-000012.pdf',
                  es_operador: uid === DIRECTOR_ID,
                },
              ],
            };
          }
          if (s.includes('FROM sigd_doc.resolucion')) {
            const s3Key = String(params?.[1] ?? '');
            if (s3Key.includes('RD-2026-000010')) {
              return { rows: [{ estado: 'BORRADOR_PENDIENTE_FIRMA', hash_pades: null }] };
            }
            return { rows: [{ estado: 'FIRMADA', hash_pades: '947d090a' }] };
          }
          if (s.includes('FROM sigd_auth.sesion_usuario')) {
            return { rows: [{ revocada: false }] };
          }
          return { rows: [] };
        }),
      } as unknown as Pool;

      const app = express();
      app.use('/api/v1', crearRouterStorage(pool));
      app.use(testErrorHandler);
      return app;
    }

    it('bloquea con 403 DOCUMENTO_NO_AUTORIZADO_ENTREGA al ciudadano en /documentos/:id/download y /download/:bucket/:key para borrador sin firma', async () => {
      const app = crearAppStorage();
      const tokenCiud = firmarTokenAcceso({ sub: CIUDADANO_ID, roles: ['CIUDADANO'], sid: SESION_ID, tv: 1 });

      const r1 = await request(app)
        .get(`/api/v1/storage/documentos/${DOC_BORRADOR_ID}/download`)
        .set('Authorization', `Bearer ${tokenCiud}`);
      expect(r1.status).toBe(403);
      expect(r1.body.code).toBe('DOCUMENTO_NO_AUTORIZADO_ENTREGA');

      const r2 = await request(app)
        .get(`/api/v1/storage/download/sigd-sandbox-e2e/${encodeURIComponent('resoluciones/RD-2026-000010.pdf')}`)
        .set('Authorization', `Bearer ${tokenCiud}`);
      expect(r2.status).toBe(403);
      expect(r2.body.code).toBe('DOCUMENTO_NO_AUTORIZADO_ENTREGA');
    });

    it('permite al ciudadano descargar resolución FIRMADA propia y bloquea a terceros ajenos', async () => {
      const app = crearAppStorage();
      const tokenCiud = firmarTokenAcceso({ sub: CIUDADANO_ID, roles: ['CIUDADANO'], sid: SESION_ID, tv: 1 });
      const tokenAjeno = firmarTokenAcceso({ sub: OTRO_CIUDADANO_ID, roles: ['CIUDADANO'], sid: SESION_ID, tv: 1 });

      const ok = await request(app)
        .get(`/api/v1/storage/documentos/${DOC_FIRMADO_ID}/download`)
        .set('Authorization', `Bearer ${tokenCiud}`);
      expect(ok.status).toBe(200);
      expect(ok.body.downloadUrl || ok.body.url).toContain('RD-2026-000012.pdf');

      const ajeno = await request(app)
        .get(`/api/v1/storage/documentos/${DOC_FIRMADO_ID}/download`)
        .set('Authorization', `Bearer ${tokenAjeno}`);
      expect(ajeno.status).toBe(403);
    });

    it('conserva revisión interna del borrador para funcionario autorizado', async () => {
      const app = crearAppStorage();
      const tokenDir = firmarTokenAcceso({ sub: DIRECTOR_ID, roles: ['DIRECTOR'], sid: SESION_ID, tv: 1 });

      const rDir = await request(app)
        .get(`/api/v1/storage/documentos/${DOC_BORRADOR_ID}/download`)
        .set('Authorization', `Bearer ${tokenDir}`);
      expect(rDir.status).toBe(200);
      expect(rDir.body.downloadUrl || rDir.body.url).toContain('RD-2026-000010.pdf');
    });
  });
});
