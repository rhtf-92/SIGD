import { describe, it, expect, vi, beforeEach } from 'vitest';
import crypto from 'node:crypto';
import type { Pool } from 'pg';
import {
  evaluarJerarquiaDocumentalEntreAreas,
  validarDocumentoSegunJerarquia,
} from '../../../../src/domains/docucore/jerarquiaDocumental.util.js';
import { EntregaExternaService } from '../../../../src/domains/tramicore/entregaExterna.service.js';
import { TupaRequisitosService } from '../../../../src/domains/tramicore/tupaRequisitos.service.js';
import { DestinoEmail } from '../../../../src/audit/despachador-notificaciones.js';
import { decodificarValidarPdfEscaneadoB64 } from '../../../../src/shared/utils/pdfEscaneado.util.js';
import { VisarFirmarDireccionSchema } from '../../../../src/domains/rutadoc/flujoCertificado.schemas.js';
import { FlujoCertificadoService } from '../../../../src/domains/rutadoc/flujoCertificado.service.js';
import { MemorandosFirmaService } from '../../../../src/domains/docucore/memorandosFirma.service.js';

describe('Mejoras de flujo documental, certificados, FUT/Cargo y jerarquía', () => {
  describe('Jerarquía documental entre áreas M54', () => {
    it('asigna MEM descendente (DIR/SDA -> COORD_*), INF/REQ_INT ascendente y rechaza MEM ascendente', () => {
      const desc = evaluarJerarquiaDocumentalEntreAreas({
        areaOrigenCodigo: 'SDA',
        areaDestinoCodigo: 'CI',
        contexto: 'PEDIDO_INTERNO',
      });
      expect(desc.relacion).toBe('DESCENDENTE');
      expect(desc.tipo_documental_sugerido).toBe('MEM');

      const asc = evaluarJerarquiaDocumentalEntreAreas({
        areaOrigenCodigo: 'COORD_PAGR',
        areaDestinoCodigo: 'SDA',
        contexto: 'PEDIDO_INTERNO',
      });
      expect(asc.relacion).toBe('ASCENDENTE');
      expect(asc.tipo_documental_sugerido).toBe('REQ_INT');

      const invalido = validarDocumentoSegunJerarquia({
        tipoDocumentalCodigo: 'MEM',
        areaOrigenCodigo: 'COORD_DSI',
        areaDestinoCodigo: 'DIR',
      });
      expect(invalido.valido).toBe(false);
      expect(invalido.codigo).toBe('MEMORANDO_ASCENDENTE_NO_CORRESPONDE');

      const mp = evaluarJerarquiaDocumentalEntreAreas({
        areaOrigenCodigo: 'MP',
        areaDestinoCodigo: 'COORD_PAGR',
        contexto: 'DERIVACION_EXPEDIENTE',
      });
      expect(mp.tipo_documental_sugerido).toBe('PROV');
    });
  });

  describe('EntregaExternaService — Certificado de Idiomas', () => {
    let mockQuery: ReturnType<typeof vi.fn>;
    let mockPool: Pool;
    let mockSmtp: { enviarCorreo: ReturnType<typeof vi.fn> };
    let mockS3: { send: ReturnType<typeof vi.fn> };
    const pdfDemoBytes = Buffer.from('%PDF-1.4\n%certificado demo\n');
    const pdfDemoSha256 = crypto.createHash('sha256').update(pdfDemoBytes).digest('hex');

    beforeEach(() => {
      vi.clearAllMocks();
      process.env.SMTP_HOST = '127.0.0.1';
      process.env.SMTP_PORT = '1025';
      process.env.SMTP_FROM = 'sigd@iestp-suiza.edu.pe';
      mockQuery = vi.fn();
      mockPool = { query: mockQuery } as unknown as Pool;
      mockSmtp = {
        enviarCorreo: vi.fn().mockResolvedValue({ status: 'ACEPTADO_SMTP', messageId: '<cert-ok@sigd.local>' }),
      };
      mockS3 = {
        send: vi.fn().mockImplementation(async (cmd: any) => {
          if (cmd?.constructor?.name === 'HeadObjectCommand') {
            return { ContentLength: pdfDemoBytes.length };
          }
          return { Body: { transformToByteArray: async () => new Uint8Array(pdfDemoBytes) } };
        }),
      };
    });

    it('envía correo verificado DIGITAL_EMAIL con certificado PDF adjunto y enlace temporal sin fila en resolucion', async () => {
      mockQuery.mockImplementation(async (sql: string) => {
        if (sql.includes('FROM sigd_doc.resolucion')) return { rows: [] };
        if (sql.includes('FROM sigd_rut.expediente_flujo_certificado')) {
          return {
            rows: [
              {
                codigo_certificado: 'CERT-CI-2026-0001',
                nombre_tramite: 'Certificado de Inglés',
                documento_valido: true,
                firma_digital_documento_id: 'd0000000-0000-4000-8000-000000000010',
                firma_digital_cvd: 'CVD-2026-CERT1234',
                firma_digital_sha256: pdfDemoSha256,
                firma_digital_s3_key: 'certificados/2026/cert1.pdf',
                firma_estado: 'FIRMADO_DIGITALMENTE',
                cvd: 'CVD-2026-CERT1234',
                sha256_firmado: pdfDemoSha256,
                s3_bucket: 'sigd-expedientes',
                s3_key: 'certificados/2026/cert1.pdf',
              },
            ],
          };
        }
        if (sql.includes('FROM sigd_tra.expediente_entrega_configuracion')) {
          return {
            rows: [
              {
                modalidad: 'DIGITAL_EMAIL',
                correo_destino: 'externo.ingles@example.com',
                correo_verificado: true,
              },
            ],
          };
        }
        if (sql.includes('SELECT estado_envio FROM sigd_tra.entrega_registro_envio')) {
          return { rows: [{ estado_envio: 'PENDIENTE' }] };
        }
        return { rows: [] };
      });

      const service = new EntregaExternaService(mockPool, mockSmtp as any, mockS3 as any);
      await service.procesarResultadoFinalParaEntrega({
        idEvento: 'ev-cert-1',
        expedienteId: 'e0000000-0000-4000-8000-000000000010',
        cut: 'EXP-2026-000777',
        asunto: 'Certificado de Inglés',
      });

      expect(mockSmtp.enviarCorreo).toHaveBeenCalledTimes(1);
      const envio = mockSmtp.enviarCorreo.mock.calls[0][0];
      expect(envio.to).toBe('externo.ingles@example.com');
      expect(envio.subject).toContain('Certificado emitido');
      expect(envio.text).toContain('CVD-2026-CERT1234');
      expect(envio.text).toContain('/entrega-segura/');
      expect(envio.attachments?.[0]?.filename).toBe('Certificado_EXP-2026-000777.pdf');
    });

    it('genera ticket presencial cuando certificado está en modalidad RECOJO_PRESENCIAL', async () => {
      mockQuery.mockImplementation(async (sql: string) => {
        if (sql.includes('FROM sigd_doc.resolucion')) return { rows: [] };
        if (sql.includes('FROM sigd_rut.expediente_flujo_certificado')) {
          return {
            rows: [
              {
                codigo_certificado: 'CERT-CI-2026-0002',
                nombre_tramite: 'Certificado de Inglés',
                documento_valido: true,
                firma_digital_documento_id: 'd0000000-0000-4000-8000-000000000011',
                firma_digital_cvd: 'CVD-2026-CERT5678',
                firma_digital_sha256: pdfDemoSha256,
                firma_digital_s3_key: 'certificados/2026/cert2.pdf',
                firma_estado: 'FIRMADO_DIGITALMENTE',
                cvd: 'CVD-2026-CERT5678',
                sha256_firmado: pdfDemoSha256,
                s3_bucket: 'sigd-expedientes',
                s3_key: 'certificados/2026/cert2.pdf',
              },
            ],
          };
        }
        if (sql.includes('FROM sigd_tra.expediente_entrega_configuracion')) {
          return {
            rows: [
              {
                modalidad: 'RECOJO_PRESENCIAL',
                correo_destino: 'aviso.presencial@example.com',
                correo_verificado: false,
              },
            ],
          };
        }
        if (sql.includes('SELECT codigo_expediente FROM sigd_tra.expediente')) {
          return { rows: [{ codigo_expediente: 'EXP-2026-000778' }] };
        }
        if (sql.includes('FROM sigd_tra.ticket_recojo_presencial')) {
          return { rows: [] };
        }
        if (sql.includes('INSERT INTO sigd_tra.ticket_recojo_presencial')) {
          return {
            rows: [
              {
                ticket_id: 't-1',
                expediente_id: 'e0000000-0000-4000-8000-000000000011',
                codigo_recojo: 'REC-LAB-7788',
                tipo_documento: 'Certificado CERT-CI-2026-0002',
                unidad_responsable: 'Secretaría Académica / Mesa de Partes — IESTP «Suiza»',
                fecha_disponibilidad: new Date(),
                instrucciones: 'Acudir con DNI.',
                estado: 'DISPONIBLE_RECOJO',
                creado_en: new Date(),
              },
            ],
          };
        }
        if (sql.includes('SELECT estado_envio FROM sigd_tra.entrega_registro_envio')) {
          return { rows: [{ estado_envio: 'PENDIENTE' }] };
        }
        return { rows: [] };
      });

      const service = new EntregaExternaService(mockPool, mockSmtp as any, mockS3 as any);
      await service.procesarResultadoFinalParaEntrega({
        idEvento: 'ev-cert-2',
        expedienteId: 'e0000000-0000-4000-8000-000000000011',
        cut: 'EXP-2026-000778',
      });

      expect(mockSmtp.enviarCorreo).toHaveBeenCalledTimes(1);
      const envio = mockSmtp.enviarCorreo.mock.calls[0][0];
      expect(envio.subject).toContain('Certificado listo para recojo presencial');
      expect(envio.text).toContain('REC-LAB-7788');
    });
  });

  describe('DestinoEmail — Cargo y Orden de Cargo en radicación', () => {
    it('notifica Orden de Cargo al administrado y a los operadores del área receptora en ExpedienteRadicado', async () => {
      process.env.SMTP_HOST = '127.0.0.1';
      process.env.SMTP_PORT = '1025';
      process.env.SMTP_FROM = 'sigd@iestp-suiza.edu.pe';

      const mockQuery = vi.fn(async (sql: string) => {
        if (sql.includes('SELECT estado_envio FROM sigd_tra.entrega_registro_envio')) {
          return { rows: [{ estado_envio: 'PENDIENTE' }] };
        }
        return { rows: [] };
      });
      const mockPool = { query: mockQuery } as unknown as Pool;
      const mockSmtp = {
        enviarCorreo: vi.fn().mockResolvedValue({ status: 'ACEPTADO_SMTP', messageId: '<cargo@sigd.local>' }),
      };

      const destinoEmail = new DestinoEmail(mockPool, mockSmtp as any);
      await destinoEmail.despachar({
        id_evento: 'ev-rad-1',
        correlation_id: 'corr-1',
        agregado: 'Expediente',
        tipo_evento: 'ExpedienteRadicado',
        intentos: 0,
        payload: {
          expediente_id: 'e0000000-0000-4000-8000-000000000022',
          cut: 'EXP-2026-000999',
          codigo_cargo: 'CARGO-A1B2C3D4',
          correo_destinatario: 'ciudadano.cargo@example.com',
          solicitante_nombre: 'Juan Pérez',
          asunto: 'Solicitud de Certificado de Inglés',
          procedimiento_tupa: 'Certificado de Inglés',
          area_destino_nombre: 'Mesa de Partes y Trámite Documentario',
          correos_area_receptora: ['mesa.partes@iestp-suiza.edu.pe'],
        },
      });

      expect(mockSmtp.enviarCorreo).toHaveBeenCalledTimes(2);
      expect(mockSmtp.enviarCorreo.mock.calls[0][0].to).toBe('ciudadano.cargo@example.com');
      expect(mockSmtp.enviarCorreo.mock.calls[0][0].text).toContain('CARGO-A1B2C3D4');
      expect(mockSmtp.enviarCorreo.mock.calls[1][0].to).toBe('mesa.partes@iestp-suiza.edu.pe');
      expect(mockSmtp.enviarCorreo.mock.calls[1][0].subject).toContain('Orden de Cargo');
    });
  });

  describe('TupaRequisitosService — diferencia anexos de requisitos', () => {
    it('no exige carga de archivo PDF cuando DOCUMENTAL homologado tiene es_anexo_digital = false', async () => {
      const procId = '11111111-1111-4111-8111-111111111111';
      const reqId = '22222222-2222-4222-8222-222222222222';
      const mockQuery = vi
        .fn()
        .mockResolvedValueOnce({
          rows: [
            {
              id_procedimiento: procId,
              codigo_ref: 'p1-fila-06',
              denominacion: 'Certificado de Idiomas',
              genera_expediente: true,
              registro_version_id: null,
            },
          ],
        })
        .mockResolvedValueOnce({
          rows: [
            {
              id_requisito: reqId,
              id_procedimiento: procId,
              registro_version_id: null,
              nombre: 'Solicitud FUT / Verificación previa de matrícula',
              descripcion: 'Requisito no adjuntable como anexo',
              tipo_requisito: 'DOCUMENTAL',
              es_anexo_digital: false,
              obligatorio: true,
              orden: 1,
              formatos_permitidos: 'PDF',
              activo: true,
              fuente_original: 'TUPA 2026',
              estado_homologacion: 'HOMOLOGADO',
            },
          ],
        });

      const svc = new TupaRequisitosService({ query: mockQuery } as unknown as Pool);
      const res = await svc.validarRequisitosObligatorios(procId, []);
      expect(res.valido).toBe(true);
      expect(res.estadoHomologacionCatalogo).toBe('HOMOLOGADO_SIN_ADJUNTOS');
    });
  });

  describe('Contingencia sin lector HID/Bit4id — PDF físico escaneado con firma/sello', () => {
    const pdfRealBuffer = Buffer.from(`%PDF-1.4\n%Firmado y sellado fisicamente\n${'A'.repeat(220)}\n%%EOF`);
    const pdfRealB64 = pdfRealBuffer.toString('base64');
    const shaEsperado = crypto.createHash('sha256').update(pdfRealBuffer).digest('hex');

    it('decodifica y valida %PDF- real, soporta prefijo data URI y rechaza falsos PDFs', () => {
      const ok = decodificarValidarPdfEscaneadoB64(`data:application/pdf;base64,${pdfRealB64}`);
      expect(ok.sha256).toBe(shaEsperado);
      expect(ok.tamanoBytes).toBe(pdfRealBuffer.length);

      const falsoPdfB64 = Buffer.from(`NOESPDF_${'X'.repeat(240)}`).toString('base64');
      expect(() => decodificarValidarPdfEscaneadoB64(falsoPdfB64)).toThrow(/%PDF-/);

      const pequenoB64 = Buffer.from('%PDF-1.4\ncorto').toString('base64');
      expect(() => decodificarValidarPdfEscaneadoB64(pequenoB64)).toThrow(/al menos 200 bytes/);
    });

    it('VisarFirmarDireccionSchema y FlujoCertificadoService aceptan PDF escaneado y registran FIRMA_FISICA_ESCANEADA', async () => {
      const parseOk = VisarFirmarDireccionSchema.safeParse({
        visto_bueno: true,
        canal_entrega: 'DIGITAL',
        pdf_escaneado_b64: pdfRealB64,
        nombre_archivo: 'Certificado_Ingles_Firmado_Fisico.pdf',
        motivo_contingencia_firma: 'Sin lector HID 4510 activo en estación de Dirección.',
      });
      expect(parseOk.success).toBe(true);

      const calls: Array<{ sql: string; params: unknown[] }> = [];
      const mockClient = {
        query: vi.fn(async (sql: string, params: unknown[] = []) => {
          calls.push({ sql, params });
          if (sql.includes('FROM sigd_doc.tipo_documento')) {
            return { rows: [{ tipo_documental_id: '33333333-3333-4333-8333-333333333333' }] };
          }
          return { rows: [] };
        }),
      };
      const mockStorage = {
        subirDocumentoPdf: vi.fn().mockResolvedValue({
          s3Bucket: 'sigd-expedientes',
          s3Key: 'resoluciones/certificados-escaneados/exp-1/cert-1.pdf',
          tamanoBytes: pdfRealBuffer.length,
          sha256: shaEsperado,
          magicBytes: '25504446',
          mimeType: 'application/pdf',
        }),
      };

      const svc = new FlujoCertificadoService({ query: vi.fn() } as unknown as Pool, mockStorage as any);
      const res = await (svc as any).resolverEvidenciaFirmaDigital(mockClient, {
        expedienteId: '11111111-1111-4111-8111-111111111111',
        datos: parseOk.success ? parseOk.data : {},
        flujo: {
          certificadoDocumentoId: '44444444-4444-4444-8444-444444444444',
          codigoCertificado: 'CERT-CI-2026-088',
          nombreTramite: 'Certificado de Inglés',
          notaEvaluacion: 90,
          nivelMcer: 'B2',
          resultadoEvaluacion: 'APROBADO',
        },
        actorId: '22222222-2222-4222-8222-222222222222',
      });

      expect(res.proveedorFirma).toBe('FIRMA_FISICA_ESCANEADA');
      expect(res.sha256).toBe(shaEsperado);
      expect(mockStorage.subirDocumentoPdf).toHaveBeenCalledTimes(1);
      const insertFirma = calls.find((c) => c.sql.includes('INSERT INTO sigd_doc.firma_digital_documento'));
      expect(insertFirma?.sql).toContain("'ESCANEO_FISICO_PDF'");
      expect(insertFirma?.sql).toContain("'FIRMA_FISICA_ESCANEADA'");
    });

    it('MemorandosFirmaService registra contingencia escaneada en MEM, garantiza idempotencia y bloquea RES', async () => {
      const docId = '55555555-5555-4555-8555-555555555501';
      const userId = '66666666-6666-4666-8666-666666666601';
      const areaId = 'a0000000-0000-0000-0000-000000000002';

      const mockStorage = {
        guardarPdfFirmadoInmutable: vi.fn().mockResolvedValue({
          bucket: 'sigd-expedientes',
          claveS3: `firmados/${docId}/documento.pdf`,
          sha256Firmado: shaEsperado,
        }),
        eliminarFirmadoCompensatorio: vi.fn().mockResolvedValue(undefined),
      };
      const firmaSvc = new MemorandosFirmaService({ storage: mockStorage as any });

      const actor = {
        idUsuario: userId,
        idPersona: null,
        numeroDocumento: '99000002',
        nombreCompleto: 'Director General',
        roles: ['DIRECTOR'],
        areasActivas: new Set([areaId]),
        contexto: 'INSTITUCIONAL' as const,
        esMockUnitarioSinBd: false,
      };

      const buildPoolForDoc = (tipo: string, estado: string, shaGuardado: string | null = null) => {
        const queries: string[] = [];
        const client = {
          query: vi.fn(async (sql: string) => {
            queries.push(sql);
            if (sql.includes('FROM sigd_doc.documento_interno di')) {
              return {
                rowCount: 1,
                rows: [
                  {
                    documento_interno_id: docId,
                    tipo_documental_codigo: tipo,
                    area_emisora_id: areaId,
                    estado,
                    cvd: 'CVD-MEM-2026-CONTING',
                    sha256_firmado: shaGuardado,
                  },
                ],
              };
            }
            if (sql.includes('FROM sigd_org.asignacion_perfil_operativo')) {
              return { rows: [{ codigo_perfil: 'DIRECTOR', scope: 'AREA', alcance: null }] };
            }
            return { rowCount: 1, rows: [] };
          }),
          release: vi.fn(),
        };
        return {
          pool: { connect: vi.fn().mockResolvedValue(client) } as unknown as Pool,
          queries,
        };
      };

      const { pool: poolMem, queries: memQueries } = buildPoolForDoc('MEM', 'PENDIENTE_FIRMA');
      const resMem = await firmaSvc.registrarContingenciaFirmaEscaneada(poolMem, actor, docId, {
        pdf_escaneado_b64: pdfRealB64,
        motivo_contingencia: 'Estación sin lector HID/Bit4id conectado al firmar memorando.',
      });
      expect(resMem.idempotente).toBe(false);
      expect(resMem.evidencia.metodo_firma).toBe('FIRMA_FISICA_ESCANEADA');
      expect(resMem.evidencia.sha256_firmado).toBe(shaEsperado);
      expect(memQueries.some((q) => q.includes("SET estado = 'FIRMADO'"))).toBe(true);

      const { pool: poolIdemp } = buildPoolForDoc('MEM', 'FIRMADO', shaEsperado);
      const resIdemp = await firmaSvc.registrarContingenciaFirmaEscaneada(poolIdemp, actor, docId, {
        pdf_escaneado_b64: pdfRealB64,
        motivo_contingencia: 'Reintento idempotente sin lector HID.',
      });
      expect(resIdemp.idempotente).toBe(true);

      const { pool: poolRes } = buildPoolForDoc('RES', 'PENDIENTE_FIRMA');
      await expect(
        firmaSvc.registrarContingenciaFirmaEscaneada(poolRes, actor, docId, {
          pdf_escaneado_b64: pdfRealB64,
          motivo_contingencia: 'Intento indebido sobre Resolución.',
        }),
      ).rejects.toThrow(/Resoluciones Institucionales/);
    });
  });
});
