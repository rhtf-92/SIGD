import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import crearFirmaRouter from '../../../../src/domains/docucore/firma.controller.js';
import { ServicioFirmaService } from '../../../../src/domains/docucore/firma.service.js';
import { InMemoryFirmaSessionStore } from '../../../../src/domains/docucore/firmaSession.store.js';
import { InMemoryAlmacenDocumentosFirmables } from '../../../../src/domains/docucore/documentoFirmable.store.js';
import { RefirmaGatewayService } from '../../../../src/domains/docucore/refirmaGateway.service.js';
import { verificarPdfPadesEnServidor } from '../../../../src/domains/docucore/verificadorPadesServidor.service.js';
import { A4GeneratorService } from '../../../../src/domains/docucore/a4Generator.service.js';

const USER_DIR = '00000000-0000-0000-0000-000000000011';
const DOC_ID = '22222222-2222-4222-8222-222222222222';
const INST_ID = '018f9805-51aa-7000-8111-2b00c3f00001';

describe('IMP-04 C2.4 — Integración Web Simplificada (sigd-signer:// + Verificación Servidor + PDF DocuCore pdf-lib)', () => {
  it('genera uriSigdSigner, sirve sesion-activa, rechaza PDF adulterado (422), cancela por token y bloquea reuso y emisión', async () => {
    // 1. Generar un PDF REAL con pdf-lib (useObjectStreams: false, igual que DocuCore)
    const pdfDoc = await PDFDocument.create();
    const page = pdfDoc.addPage([595.28, 841.89]);
    const font = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    page.drawText('MEMORANDUM N 0001-2099-DG - PRUEBA C2.4 DOCUCORE PDF-LIB', { x: 40, y: 760, size: 12, font });
    const pdfOriginal = Buffer.from(await pdfDoc.save({ useObjectStreams: false }));
    const shaOriginal = createHash('sha256').update(pdfOriginal).digest('hex');

    // Comprobar que el PDF de pdf-lib tiene tabla xref clásica y trailer /Root
    const pdfLatin = pdfOriginal.toString('latin1');
    expect(pdfLatin.startsWith('%PDF-')).toBe(true);
    expect(pdfLatin).toContain('xref');
    expect(pdfLatin).toContain('trailer');
    expect(pdfLatin).toContain('/Root');

    const sesiones = new InMemoryFirmaSessionStore();
    const almacen = new InMemoryAlmacenDocumentosFirmables(sesiones);
    const pasarela = new RefirmaGatewayService({
      hostsPermitidos: ['127.0.0.1', 'localhost'],
      exigirHttps: false,
    });
    const firmaService = new ServicioFirmaService({ sesiones, pasarela, almacen });

    // Pre-registrar el PDF real de pdf-lib para el documento
    await firmaService.registrarDocumentoFirmable({
      id: DOC_ID,
      nombreArchivo: 'MEM-2099-DG-0001.pdf',
      mimeType: 'application/pdf',
      bytes: pdfOriginal,
      sha256: shaOriginal,
    });

    const mockPool = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_doc.documento_institucional')) {
          return {
            rows: [
              {
                documento_id: DOC_ID,
                institucion_id: INST_ID,
                asunto: 'Memorándum de prueba C2.4',
                estado: 'RESERVADO_PARA_FIRMA',
                version: 1,
                numero_oficial: 'MEM-2099-DG-0001',
                sha256_pdf: shaOriginal,
              },
            ],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 1 };
      }),
    } as unknown as Pool;

    const app = express();
    app.use(express.json({ limit: '20mb' }));
    app.use('/api/v1/firma', crearFirmaRouter(firmaService, mockPool, undefined as never));
    app.use((err: { status?: number; statusCode?: number; code?: string; message?: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      res.status(err.status ?? err.statusCode ?? 500).json({ code: err.code, message: err.message });
    });

    // Invocar sesión directamente en FirmaService (mismo contrato que POST /docucore/:id/iniciar)
    const inv = await firmaService.invocarRefirma({
      documentoId: DOC_ID,
      firmante: { id: USER_DIR, nombre: 'Dr. Director General Demo', documento: '12345678' },
      hostPublico: 'http://127.0.0.1:3008',
      versionAprobada: 1,
      numeroOficial: 'MEM-2099-DG-0001',
      origenDocumento: 'DOCUMENTO_INSTITUCIONAL',
    });

    // 2. sesion-activa con token válido -> 200
    const resMeta = await request(app)
      .get(`/api/v1/firma/docucore/${DOC_ID}/sesion-activa`)
      .query({ token: inv.token });
    expect(resMeta.status).toBe(200);
    expect(resMeta.body.sesionId).toBe(inv.sesionId);
    expect(resMeta.body.hashDocumento).toBe(shaOriginal);
    expect(resMeta.body.numeroOficial).toBe('MEM-2099-DG-0001');

    // 3. sesion-activa con documentoId distinto -> 403
    const resOtroDoc = await request(app)
      .get('/api/v1/firma/docucore/33333333-3333-4333-8333-333333333333/sesion-activa')
      .query({ token: inv.token });
    expect(resOtroDoc.status).toBe(403);

    // 4. Descargar PDF original con token y verificar SHA-256 exacto
    const resDl = await request(app)
      .get(`/api/v1/firma/documento/${DOC_ID}`)
      .query({ token: inv.token });
    expect(resDl.status).toBe(200);
    expect(createHash('sha256').update(resDl.body as Buffer).digest('hex')).toBe(shaOriginal);

    // 5. Cancelar por token (desde SIGD Signer) -> 200 y preserva correlativo
    const resCancel = await request(app)
      .post(`/api/v1/firma/docucore/${DOC_ID}/cancelar-por-token`)
      .send({ token: inv.token, motivo: 'Cancelado por el titular' });
    expect(resCancel.status).toBe(200);
    expect(resCancel.body.correlativoPreservado).toBe(true);

    // 6. Reutilizar token cancelado -> 409 ERR-FIR-409
    const resReuso = await request(app)
      .get(`/api/v1/firma/docucore/${DOC_ID}/sesion-activa`)
      .query({ token: inv.token });
    expect(resReuso.status).toBe(409);

    // 7. Nueva sesión y envío de PDF adulterado / sin firma válida -> 422 (servidor NO confía en cliente)
    const inv2 = await firmaService.invocarRefirma({
      documentoId: DOC_ID,
      firmante: { id: USER_DIR, nombre: 'Dr. Director General Demo', documento: '12345678' },
      hostPublico: 'http://127.0.0.1:3008',
      versionAprobada: 1,
      numeroOficial: 'MEM-2099-DG-0001',
      origenDocumento: 'DOCUMENTO_INSTITUCIONAL',
    });

    const pdfFalso = Buffer.concat([pdfOriginal, Buffer.from('\n% sin diccionario de firma\n')]);
    const resRechazo = await request(app)
      .post(`/api/v1/firma/docucore/${DOC_ID}/recibir-pdf-firmado`)
      .query({ token: inv2.token })
      .send({ pdfBase64: pdfFalso.toString('base64') });
    expect(resRechazo.status).toBe(422);
    expect(resRechazo.body.recibido).toBe(false);

    // 8. Reuso del token inv2 tras rechazo -> 409 ERR-FIR-409 (consumo atómico de un solo uso)
    const resReplay2 = await request(app)
      .post(`/api/v1/firma/docucore/${DOC_ID}/recibir-pdf-firmado`)
      .query({ token: inv2.token })
      .send({ pdfBase64: pdfFalso.toString('base64') });
    expect(resReplay2.status).toBe(409);
  });

  it('verificadorPadesServidor valida firmante real del CMS, rechaza certificados autofirmados, certificados extra inyectados y coincidencias ambiguas por CN', () => {
    const fakeOriginal = Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n', 'latin1');
    const shaOrig = createHash('sha256').update(fakeOriginal).digest('hex');
    const swapped = Buffer.from('%PDF-1.7\nDOCUMENTO_DISTINTO\n%%EOF\n', 'latin1');

    const r = verificarPdfPadesEnServidor(swapped, fakeOriginal, shaOrig, '12345678');
    expect(r.valido).toBe(false);
    expect(r.prefijoOriginalIntegro).toBe(false);
    expect(r.titularCertificadoCoincideFirmante).toBe(false);
    expect(r.identidadInstitucionalAcreditada).toBe(false);
    expect(r.emisionOficialBloqueada).toBe(true);
    expect(r.revocacionComprobada).toBe(false);
    expect(r.selloTiempoConfiable).toBe(false);

    const opensslBin = existsSync('C:\\Program Files\\Git\\usr\\bin\\openssl.exe')
      ? 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe'
      : 'openssl';

    const dir = mkdtempSync(join(tmpdir(), 'sigd-pades-strict-'));
    const construirPdfFirmado = (signerCert: string, signerKey: string, extraCertFile?: string): Buffer => {
      const prefijo = fakeOriginal;
      const espacioHex = 24576;
      const despuesContents = Buffer.from('> >>\nendobj\n%%EOF\n', 'latin1');
      let brStr = '[0 000000 000000 000000]';
      for (let i = 0; i < 3; i++) {
        const antes = Buffer.from(
          `\n2 0 obj\n<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /ETSI.CAdES.detached /ByteRange ${brStr} /Contents <`,
          'latin1',
        );
        const off1 = prefijo.length + antes.length - 1;
        const off2 = off1 + espacioHex + 2;
        brStr = `[0 ${off1} ${off2} ${despuesContents.length - 1}]`;
      }
      const antesDef = Buffer.from(
        `\n2 0 obj\n<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /ETSI.CAdES.detached /ByteRange ${brStr} /Contents <`,
        'latin1',
      );
      const rango1 = Buffer.concat([prefijo, antesDef]).subarray(0, prefijo.length + antesDef.length - 1);
      const rango2 = despuesContents.subarray(1);
      const dataPath = join(dir, 'data.bin');
      const sigPath = join(dir, 'sig.der');
      writeFileSync(dataPath, Buffer.concat([rango1, rango2]));

      const cmsArgs = [
        'cms', '-sign', '-binary', '-in', dataPath,
        '-signer', signerCert, '-inkey', signerKey,
        '-outform', 'DER', '-out', sigPath, '-md', 'sha256',
      ];
      if (extraCertFile) {
        cmsArgs.push('-certfile', extraCertFile);
      }
      try {
        execFileSync(opensslBin, [...cmsArgs, '-cades'], { stdio: 'pipe' });
      } catch {
        execFileSync(opensslBin, cmsArgs, { stdio: 'pipe' });
      }
      const cmsHex = readFileSync(sigPath).toString('hex').padEnd(espacioHex, '0');
      return Buffer.concat([prefijo, antesDef, Buffer.from(cmsHex, 'latin1'), despuesContents]);
    };

    try {
      // Crear CA sintética de prueba (solo para diferenciar autofirmado vs emitido por CA en test unitario)
      const caKey = join(dir, 'ca.key');
      const caCert = join(dir, 'ca.crt');
      execFileSync(opensslBin, [
        'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
        '-keyout', caKey, '-out', caCert, '-days', '1',
        '-subj', '/C=PE/O=CA PRUEBA UNITARIA/CN=CA PRUEBA SIGD',
      ], { stdio: 'pipe' });

      const emitirCert = (nombre: string, subj: string) => {
        const k = join(dir, `${nombre}.key`);
        const csr = join(dir, `${nombre}.csr`);
        const c = join(dir, `${nombre}.crt`);
        execFileSync(opensslBin, [
          'req', '-newkey', 'rsa:2048', '-nodes', '-keyout', k, '-out', csr, '-subj', subj,
        ], { stdio: 'pipe' });
        execFileSync(opensslBin, [
          'x509', '-req', '-in', csr, '-CA', caCert, '-CAkey', caKey, '-CAcreateserial',
          '-out', c, '-days', '1',
        ], { stdio: 'pipe' });
        return { key: k, cert: c };
      };

      // Caso A: Certificado autofirmado con DNI coincidente -> DEBE RECHAZARSE
      const selfKey = join(dir, 'self.key');
      const selfCert = join(dir, 'self.crt');
      execFileSync(opensslBin, [
        'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
        '-keyout', selfKey, '-out', selfCert, '-days', '1',
        '-subj', '/C=PE/CN=AUTOFIRMADO/serialNumber=PNOPE-12345678',
      ], { stdio: 'pipe' });
      const pdfSelf = construirPdfFirmado(selfCert, selfKey);
      const resSelf = verificarPdfPadesEnServidor(pdfSelf, fakeOriginal, shaOrig, '12345678');
      expect(resSelf.certificadoAutofirmado).toBe(true);
      expect(resSelf.titularCertificadoCoincideFirmante).toBe(false);
      expect(resSelf.valido).toBe(false);
      expect(resSelf.errores.some((e) => e.includes('CERTIFICADO_AUTOFIRMADO_NO_ACREDITA_IDENTIDAD'))).toBe(true);

      // Caso B: Firmante real (99999999) + certificado señuelo inyectado (12345678) en -certfile ->
      // debe extraer 99999999 (firmante real) y RECHAZAR correspondencia con 12345678
      const firmanteOtro = emitirCert('otro', '/C=PE/CN=OTRO TITULAR/serialNumber=PNOPE-99999999');
      const senuelo = emitirCert('senuelo', '/C=PE/CN=DIRECTOR AUTORIZADO/serialNumber=PNOPE-12345678');
      const pdfInyectado = construirPdfFirmado(firmanteOtro.cert, firmanteOtro.key, senuelo.cert);
      const resInyectado = verificarPdfPadesEnServidor(pdfInyectado, fakeOriginal, shaOrig, '12345678');
      expect(resInyectado.certificadoAutofirmado).toBe(false);
      expect(resInyectado.dniCertificadoExtraido).toBe('99999999');
      expect(resInyectado.titularCertificadoCoincideFirmante).toBe(false);
      expect(resInyectado.valido).toBe(false);
      expect(resInyectado.errores.some((e) => e.includes('TITULAR_CERTIFICADO_NO_COINCIDE_FIRMANTE'))).toBe(true);

      // Caso C: DNI únicamente en CN (sin serialNumber) -> DEBE RECHAZAR coincidencias ambiguas por CN
      const soloCn = emitirCert('solocn', '/C=PE/CN=USUARIO AMBIGUO 12345678');
      const pdfCn = construirPdfFirmado(soloCn.cert, soloCn.key);
      const resCn = verificarPdfPadesEnServidor(pdfCn, fakeOriginal, shaOrig, '12345678');
      expect(resCn.dniCertificadoExtraido).toBeNull();
      expect(resCn.titularCertificadoCoincideFirmante).toBe(false);
      expect(resCn.valido).toBe(false);

      // Caso D: Firmante real emitido por CA con serialNumber=PNOPE-12345678 -> coincide titularidad,
      // manteniendo siempre identidadInstitucionalAcreditada=false y emisionOficialBloqueada=true
      const pdfMatch = construirPdfFirmado(senuelo.cert, senuelo.key, caCert);
      const resMatch = verificarPdfPadesEnServidor(pdfMatch, fakeOriginal, shaOrig, '12345678');
      expect(resMatch.certificadoAutofirmado).toBe(false);
      expect(resMatch.dniCertificadoExtraido).toBe('12345678');
      expect(resMatch.titularCertificadoCoincideFirmante).toBe(true);
      expect(resMatch.identidadInstitucionalAcreditada).toBe(false);
      expect(resMatch.emisionOficialBloqueada).toBe(true);
    } finally {
      if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
    }
  }, 30000);

  it('firma múltiple secuencial (2 firmantes): exige orden, rechaza duplicado/adulterado/firmante incorrecto, preserva 1ra firma tras cancelación/reintento y completa finalización técnica DEMO sin emisión oficial', async () => {
    const USER_F1 = '00000000-0000-0000-0000-000000000021';
    const USER_F2 = '00000000-0000-0000-0000-000000000022';
    const DOC_MULTI = '44444444-4444-4444-8444-444444444444';

    const pdfDoc = await PDFDocument.create();
    const page = pdfDoc.addPage([595.28, 841.89]);
    const font = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    page.drawText('MEMORANDUM N 0001-2099-DG - PRUEBA MULTIFIRMA SECUENCIAL', { x: 40, y: 760, size: 12, font });
    const pdfBase = Buffer.from(await pdfDoc.save({ useObjectStreams: false }));
    const shaBase = createHash('sha256').update(pdfBase).digest('hex');

    const opensslBin = existsSync('C:\\Program Files\\Git\\usr\\bin\\openssl.exe')
      ? 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe'
      : 'openssl';

    const dir = mkdtempSync(join(tmpdir(), 'sigd-pades-multi-'));
    const firmarIncremental = (entrada: Buffer, signerCert: string, signerKey: string, caCert: string, indice: number): Buffer => {
      const espacioHex = 24576;
      const despuesContents = Buffer.from('> >>\nendobj\n%%EOF\n', 'latin1');
      let brStr = '[0 000000 000000 000000]';
      for (let i = 0; i < 3; i++) {
        const antes = Buffer.from(
          `\n${100 + indice} 0 obj\n<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /ETSI.CAdES.detached /ByteRange ${brStr} /Contents <`,
          'latin1',
        );
        const off1 = entrada.length + antes.length - 1;
        const off2 = off1 + espacioHex + 2;
        brStr = `[0 ${off1} ${off2} ${despuesContents.length - 1}]`;
      }
      const antesDef = Buffer.from(
        `\n${100 + indice} 0 obj\n<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /ETSI.CAdES.detached /ByteRange ${brStr} /Contents <`,
        'latin1',
      );
      const rango1 = Buffer.concat([entrada, antesDef]).subarray(0, entrada.length + antesDef.length - 1);
      const rango2 = despuesContents.subarray(1);
      const dataPath = join(dir, `data_${indice}.bin`);
      const sigPath = join(dir, `sig_${indice}.der`);
      writeFileSync(dataPath, Buffer.concat([rango1, rango2]));
      const cmsArgs = [
        'cms', '-sign', '-binary', '-in', dataPath,
        '-signer', signerCert, '-inkey', signerKey, '-certfile', caCert,
        '-outform', 'DER', '-out', sigPath, '-md', 'sha256',
      ];
      try {
        execFileSync(opensslBin, [...cmsArgs, '-cades'], { stdio: 'pipe' });
      } catch {
        execFileSync(opensslBin, cmsArgs, { stdio: 'pipe' });
      }
      const cmsHex = readFileSync(sigPath).toString('hex').padEnd(espacioHex, '0');
      return Buffer.concat([entrada, antesDef, Buffer.from(cmsHex, 'latin1'), despuesContents]);
    };

    try {
      const caKey = join(dir, 'ca.key');
      const caCert = join(dir, 'ca.crt');
      execFileSync(opensslBin, [
        'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
        '-keyout', caKey, '-out', caCert, '-days', '1',
        '-subj', '/C=PE/O=CA PRUEBA MULTIFIRMA/CN=CA MULTIFIRMA SIGD',
      ], { stdio: 'pipe' });

      const emitirCert = (nombre: string, subj: string) => {
        const k = join(dir, `${nombre}.key`);
        const csr = join(dir, `${nombre}.csr`);
        const c = join(dir, `${nombre}.crt`);
        execFileSync(opensslBin, ['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', k, '-out', csr, '-subj', subj], { stdio: 'pipe' });
        execFileSync(opensslBin, ['x509', '-req', '-in', csr, '-CA', caCert, '-CAkey', caKey, '-CAcreateserial', '-out', c, '-days', '1'], { stdio: 'pipe' });
        return { key: k, cert: c };
      };

      const certF1 = emitirCert('f1', '/C=PE/CN=FIRMANTE UNO DEMO/serialNumber=PNOPE-11111111');
      const certF2 = emitirCert('f2', '/C=PE/CN=FIRMANTE DOS DEMO/serialNumber=PNOPE-22222222');
      const certIntruso = emitirCert('intruso', '/C=PE/CN=TERCERO NO AUTORIZADO/serialNumber=PNOPE-77777777');

      const planPreparado = JSON.stringify({
        versionAprobada: 1,
        numeroOficial: 'MEM-2099-DG-0001',
        firmantes: [
          { orden: 1, rolEsperado: 'SECRETARIO', usuarioId: USER_F1, nombre: 'Firmante Uno Demo', cargo: 'Secretario', areaCodigo: 'SEC', obligatorio: true, estadoFirma: 'PENDIENTE' },
          { orden: 2, rolEsperado: 'DIRECTOR', usuarioId: USER_F2, nombre: 'Firmante Dos Demo', cargo: 'Director', areaCodigo: 'DG', obligatorio: true, estadoFirma: 'PENDIENTE' },
        ],
      });

      const eventosWorm: Array<{ tipo_evento: string; detalle: string; actor_id: string }> = [];

      const sesiones = new InMemoryFirmaSessionStore();
      const almacen = new InMemoryAlmacenDocumentosFirmables(sesiones);
      const pasarela = new RefirmaGatewayService({ hostsPermitidos: ['127.0.0.1', 'localhost'], exigirHttps: false });
      const firmaService = new ServicioFirmaService({ sesiones, pasarela, almacen });

      await firmaService.registrarDocumentoFirmable({
        id: DOC_MULTI,
        nombreArchivo: 'MEM-2099-DG-0001.pdf',
        mimeType: 'application/pdf',
        bytes: pdfBase,
        sha256: shaBase,
      });

      const mockPool = {
        query: vi.fn(async (sql: string, params?: unknown[]) => {
          if (sql.includes('INSERT INTO sigd_doc.documento_institucional_evento')) {
            const mTipo = sql.match(/'([A-Z0-9_]+)'/);
            const tipoEvento = mTipo ? mTipo[1] : 'EVENTO';
            eventosWorm.push({
              tipo_evento: tipoEvento,
              detalle: String(params?.[1] ?? '{}'),
              actor_id: String(params?.[2] ?? ''),
            });
            return { rows: [], rowCount: 1 };
          }
          if (sql.includes('FROM sigd_doc.documento_institucional_evento') && sql.includes('PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION')) {
            return {
              rows: eventosWorm.filter((e) =>
                e.tipo_evento === 'PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION' ||
                e.tipo_evento === 'FIRMA_TECNICA_DEMO_COMPLETADA',
              ),
              rowCount: eventosWorm.length,
            };
          }
          if (sql.includes('FROM sigd_doc.documento_institucional')) {
            return {
              rows: [
                {
                  documento_id: DOC_MULTI,
                  institucion_id: INST_ID,
                  asunto: 'Memorándum multifirma DEMO',
                  estado: 'RESERVADO_PARA_FIRMA',
                  version: 1,
                  numero_oficial: 'MEM-2099-DG-0001',
                  sha256_pdf: shaBase,
                  preparacion_json: planPreparado,
                },
              ],
              rowCount: 1,
            };
          }
          return { rows: [], rowCount: 1 };
        }),
      } as unknown as Pool;

      const s3Store = new Map<string, Buffer>();
      let minioDisponible = true;
      const custodiaMock = {
        persistir: vi.fn(async (s3Key: string, bytes: Buffer) => {
          if (!minioDisponible) return { guardado: false, bucket: null, s3Key: null };
          s3Store.set(s3Key, Buffer.from(bytes));
          return { guardado: true, bucket: 'sigd-expedientes', s3Key };
        }),
        descargar: vi.fn(async (s3Key: string) => s3Store.get(s3Key) ?? null),
      };

      const app = express();
      app.use(express.json({ limit: '20mb' }));
      app.use('/api/v1/firma', crearFirmaRouter(firmaService, mockPool, undefined as never, custodiaMock));
      app.use((err: { status?: number; statusCode?: number; code?: string; message?: string; detail?: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
        res.status(err.status ?? err.statusCode ?? 500).json({ code: err.code, message: err.message, detail: err.detail });
      });

      // 1. Fuera de orden: Firmante 2 intenta firmar antes que Firmante 1 -> 409
      const sesOutOfOrder = await firmaService.invocarRefirma({
        documentoId: DOC_MULTI,
        firmante: { id: USER_F2, nombre: 'Firmante Dos Demo', documento: '22222222' },
        hostPublico: 'http://127.0.0.1:3008',
        versionAprobada: 1,
        numeroOficial: 'MEM-2099-DG-0001',
        origenDocumento: 'DOCUMENTO_INSTITUCIONAL',
      });
      const pdfF2Prematuro = firmarIncremental(pdfBase, certF2.cert, certF2.key, caCert, 1);
      const resPrematuro = await request(app)
        .post(`/api/v1/firma/docucore/${DOC_MULTI}/recibir-pdf-firmado`)
        .query({ token: sesOutOfOrder.token })
        .send({ pdfBase64: pdfF2Prematuro.toString('base64') });
      expect(resPrematuro.status).toBe(409);
      expect(resPrematuro.body.code).toBe('ORDEN_FIRMANTE_NO_CORRESPONDE');

      // 2. Firma 1 por Firmante 1 -> 200, queda pendiente Firmante 2
      const sesF1 = await firmaService.invocarRefirma({
        documentoId: DOC_MULTI,
        firmante: { id: USER_F1, nombre: 'Firmante Uno Demo', documento: '11111111' },
        hostPublico: 'http://127.0.0.1:3008',
        versionAprobada: 1,
        numeroOficial: 'MEM-2099-DG-0001',
        origenDocumento: 'DOCUMENTO_INSTITUCIONAL',
      });
      const pdfFirmado1 = firmarIncremental(pdfBase, certF1.cert, certF1.key, caCert, 1);
      const resF1 = await request(app)
        .post(`/api/v1/firma/docucore/${DOC_MULTI}/recibir-pdf-firmado`)
        .query({ token: sesF1.token })
        .send({ pdfBase64: pdfFirmado1.toString('base64') });
      expect(resF1.status).toBe(200);
      expect(resF1.body.recibido).toBe(true);
      expect(resF1.body.firmasCompletadas).toBe(1);
      expect(resF1.body.firmasPendientes).toBe(1);
      expect(resF1.body.siguienteFirmante?.usuarioId).toBe(USER_F2);
      expect(resF1.body.finalizacionTecnicaDemo).toBe(false);
      expect(resF1.body.emisionOficialBloqueada).toBe(true);
      expect(resF1.body.numeroOficial).toBe('MEM-2099-DG-0001');

      // 3. Firmante duplicado: Firmante 1 intenta volver a firmar -> 409
      const shaFirmado1 = createHash('sha256').update(pdfFirmado1).digest('hex');
      await firmaService.registrarDocumentoFirmable({
        id: DOC_MULTI,
        nombreArchivo: 'MEM-2099-DG-0001_f1.pdf',
        mimeType: 'application/pdf',
        bytes: pdfFirmado1,
        sha256: shaFirmado1,
      });
      const sesF1Dup = await firmaService.invocarRefirma({
        documentoId: DOC_MULTI,
        firmante: { id: USER_F1, nombre: 'Firmante Uno Demo', documento: '11111111' },
        hostPublico: 'http://127.0.0.1:3008',
        versionAprobada: 1,
        numeroOficial: 'MEM-2099-DG-0001',
        origenDocumento: 'DOCUMENTO_INSTITUCIONAL',
      });
      const resDup = await request(app)
        .post(`/api/v1/firma/docucore/${DOC_MULTI}/recibir-pdf-firmado`)
        .query({ token: sesF1Dup.token })
        .send({ pdfBase64: pdfFirmado1.toString('base64') });
      expect(resDup.status).toBe(409);
      expect(resDup.body.code).toBe('FIRMANTE_YA_FIRMO_DOCUMENTO');

      // 4. Cancelación y reintento por Firmante 2 sin perder correlativo ni Firma 1
      const sesF2Cancel = await firmaService.invocarRefirma({
        documentoId: DOC_MULTI,
        firmante: { id: USER_F2, nombre: 'Firmante Dos Demo', documento: '22222222' },
        hostPublico: 'http://127.0.0.1:3008',
        versionAprobada: 1,
        numeroOficial: 'MEM-2099-DG-0001',
        origenDocumento: 'DOCUMENTO_INSTITUCIONAL',
      });
      const resCancel2 = await request(app)
        .post(`/api/v1/firma/docucore/${DOC_MULTI}/cancelar-por-token`)
        .send({ token: sesF2Cancel.token, motivo: 'Reintento Firmante 2' });
      expect(resCancel2.status).toBe(200);
      expect(resCancel2.body.correlativoPreservado).toBe(true);

      // 5. Rechazo de firmante incorrecto (certificado intruso 77777777 en sesión de Firmante 2) -> 422
      const sesF2BadCert = await firmaService.invocarRefirma({
        documentoId: DOC_MULTI,
        firmante: { id: USER_F2, nombre: 'Firmante Dos Demo', documento: '22222222' },
        hostPublico: 'http://127.0.0.1:3008',
        versionAprobada: 1,
        numeroOficial: 'MEM-2099-DG-0001',
        origenDocumento: 'DOCUMENTO_INSTITUCIONAL',
      });
      const pdfIntruso = firmarIncremental(pdfFirmado1, certIntruso.cert, certIntruso.key, caCert, 2);
      const resIntruso = await request(app)
        .post(`/api/v1/firma/docucore/${DOC_MULTI}/recibir-pdf-firmado`)
        .query({ token: sesF2BadCert.token })
        .send({ pdfBase64: pdfIntruso.toString('base64') });
      expect(resIntruso.status).toBe(422);
      expect(resIntruso.body.verificacion.titularCertificadoCoincideFirmante).toBe(false);

      // 6. Rechazo de contenido alterado respecto a Firma 1 -> 422
      const sesF2Tamper = await firmaService.invocarRefirma({
        documentoId: DOC_MULTI,
        firmante: { id: USER_F2, nombre: 'Firmante Dos Demo', documento: '22222222' },
        hostPublico: 'http://127.0.0.1:3008',
        versionAprobada: 1,
        numeroOficial: 'MEM-2099-DG-0001',
        origenDocumento: 'DOCUMENTO_INSTITUCIONAL',
      });
      const pdfBaseAlterado = Buffer.from(pdfFirmado1);
      const idxAlterar = pdfBaseAlterado.indexOf('/Type');
      expect(idxAlterar).toBeGreaterThan(0);
      pdfBaseAlterado[idxAlterar + 1] = 'X'.charCodeAt(0);
      const pdfTamper2 = firmarIncremental(pdfBaseAlterado, certF2.cert, certF2.key, caCert, 2);
      const resTamper = await request(app)
        .post(`/api/v1/firma/docucore/${DOC_MULTI}/recibir-pdf-firmado`)
        .query({ token: sesF2Tamper.token })
        .send({ pdfBase64: pdfTamper2.toString('base64') });
      expect(resTamper.status).toBe(422);
      expect(resTamper.body.verificacion.prefijoOriginalIntegro).toBe(false);

      // 6b. Fallo de MinIO durante Firma 2 -> HTTP 503, NO confirma firma, NO avanza plan, conserva Firma 1 y correlativo
      minioDisponible = false;
      const sesF2MinioDown = await firmaService.invocarRefirma({
        documentoId: DOC_MULTI,
        firmante: { id: USER_F2, nombre: 'Firmante Dos Demo', documento: '22222222' },
        hostPublico: 'http://127.0.0.1:3008',
        versionAprobada: 1,
        numeroOficial: 'MEM-2099-DG-0001',
        origenDocumento: 'DOCUMENTO_INSTITUCIONAL',
      });
      const pdfFirmado2 = firmarIncremental(pdfFirmado1, certF2.cert, certF2.key, caCert, 2);
      const resMinioDown = await request(app)
        .post(`/api/v1/firma/docucore/${DOC_MULTI}/recibir-pdf-firmado`)
        .query({ token: sesF2MinioDown.token })
        .send({ pdfBase64: pdfFirmado2.toString('base64') });
      expect(resMinioDown.status).toBe(503);
      expect(resMinioDown.body.recibido).toBe(false);
      expect(resMinioDown.body.code).toBe('CUSTODIA_PERSISTENTE_NO_DISPONIBLE');
      expect(resMinioDown.body.custodiaPersistenteS3).toBe(false);
      expect(resMinioDown.body.correlativoPreservado).toBe(true);
      expect(resMinioDown.body.reintentoSeguroDisponible).toBe(true);
      // Verificar que NO se registró una segunda firma ni finalización técnica tras el 503
      expect(eventosWorm.filter((e) => e.tipo_evento === 'PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION')).toHaveLength(1);
      expect(eventosWorm.some((e) => e.tipo_evento === 'FIRMA_TECNICA_DEMO_COMPLETADA')).toBe(false);
      expect(eventosWorm.some((e) => e.tipo_evento === 'FALLO_CUSTODIA_PERSISTENTE_S3')).toBe(true);

      // 7. Recuperación segura: MinIO vuelve a estar disponible -> Firma 2 incremental sobre Firma 1 SIN duplicados, preserva Firma 1 + custodia S3 + finalización técnica DEMO sin emisión oficial
      minioDisponible = true;
      const sesF2Ok = await firmaService.invocarRefirma({
        documentoId: DOC_MULTI,
        firmante: { id: USER_F2, nombre: 'Firmante Dos Demo', documento: '22222222' },
        hostPublico: 'http://127.0.0.1:3008',
        versionAprobada: 1,
        numeroOficial: 'MEM-2099-DG-0001',
        origenDocumento: 'DOCUMENTO_INSTITUCIONAL',
      });
      const resF2 = await request(app)
        .post(`/api/v1/firma/docucore/${DOC_MULTI}/recibir-pdf-firmado`)
        .query({ token: sesF2Ok.token })
        .send({ pdfBase64: pdfFirmado2.toString('base64') });
      expect(resF2.status).toBe(200);
      expect(resF2.body.recibido).toBe(true);
      expect(resF2.body.custodiaPersistenteS3).toBe(true);
      expect(resF2.body.s3KeyFirmado).toContain(`docucore/firmado-demo/${DOC_MULTI}_f2_`);
      expect(s3Store.size).toBe(2); // versión intermedia Firma 1 y versión final Firma 2 preservadas sin sobrescribir
      expect(eventosWorm.filter((e) => e.tipo_evento === 'PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION')).toHaveLength(2);
      expect(resF2.body.numeroOficial).toBe('MEM-2099-DG-0001');
      expect(resF2.body.firmasCompletadas).toBe(2);
      expect(resF2.body.firmasPendientes).toBe(0);
      expect(resF2.body.siguienteFirmante).toBeNull();
      expect(resF2.body.finalizacionTecnicaDemo).toBe(true);
      expect(resF2.body.emisionOficialBloqueada).toBe(true);
      expect(resF2.body.verificacion.totalFirmasEnPdf).toBe(2);
      expect(resF2.body.verificacion.firmasAnterioresVerificadas).toBe(1);
      expect(resF2.body.verificacion.todasFirmasAnterioresPreservadas).toBe(true);
      expect(resF2.body.verificacion.firmasDetalle[0].dniCertificadoExtraido).toBe('11111111');
      expect(resF2.body.verificacion.firmasDetalle[1].dniCertificadoExtraido).toBe('22222222');
      expect(eventosWorm.some((e) => e.tipo_evento === 'FIRMA_TECNICA_DEMO_COMPLETADA')).toBe(true);
    } finally {
      if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
    }
  }, 45000);

  it('A4GeneratorService (ruta real esBorrador=false de prepararDocumentoParaFirma) genera PDF con tabla xref y trailer clásicos ANTES del SHA-256, compatible con firma incremental PAdES', async () => {
    const generador = new A4GeneratorService();
    const resPdf = await generador.generar(
      {
        subtitulo: 'MEMORÁNDUM N° 0002-2099-COORD_DSI [PRUEBA TÉCNICA — SIN VALIDEZ INSTITUCIONAL]',
        bloques: [
          { tipo: 'parrafo', texto: 'Documento de prueba técnica generado por el generador real A4 de DocuCore para validar estructura PDF clásica ISO 32000-1 compatible con SIGD Signer.' },
        ],
      },
      {
        membrete: {
          institucion: 'INSTITUTO DE EDUCACIÓN SUPERIOR TECNOLÓGICO PÚBLICO SUIZA',
          numeroDocumento: 'MEM-2099-COORD_DSI-0002',
        },
      },
    );

    const bytesBuf = Buffer.from(resPdf.bytes);
    const shaCalculado = createHash('sha256').update(bytesBuf).digest('hex');
    expect(resPdf.sha256).toBe(shaCalculado);

    const pdfLatin = bytesBuf.toString('latin1');
    expect(pdfLatin.startsWith('%PDF-')).toBe(true);
    expect(pdfLatin).toContain('xref');
    expect(pdfLatin).toMatch(/trailer\s*<<[\s\S]*\/Size\s+\d+[\s\S]*\/Root\s+\d+\s+0\s+R[\s\S]*>>/);
    expect(pdfLatin).toMatch(/startxref\s+\d+\s+%%EOF/);
    expect(pdfLatin).not.toMatch(/\/Type\s*\/XRef\b/);

    // Verificar firma incremental PAdES real sobre los bytes exactos producidos por GeneradorA4Service
    const opensslBin = existsSync('C:\\Program Files\\Git\\usr\\bin\\openssl.exe')
      ? 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe'
      : 'openssl';
    const dir = mkdtempSync(join(tmpdir(), 'sigd-real-a4-pades-'));
    try {
      const caKey = join(dir, 'ca.key');
      const caCert = join(dir, 'ca.crt');
      const fKey = join(dir, 'f.key');
      const fCsr = join(dir, 'f.csr');
      const fCert = join(dir, 'f.crt');
      execFileSync(opensslBin, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', caKey, '-out', caCert, '-days', '1', '-subj', '/C=PE/O=CA PRUEBA/CN=CA REAL A4'], { stdio: 'pipe' });
      execFileSync(opensslBin, ['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', fKey, '-out', fCsr, '-subj', '/C=PE/CN=TITULAR PRUEBA/serialNumber=PNOPE-12345678'], { stdio: 'pipe' });
      execFileSync(opensslBin, ['x509', '-req', '-in', fCsr, '-CA', caCert, '-CAkey', caKey, '-CAcreateserial', '-out', fCert, '-days', '1'], { stdio: 'pipe' });

      const espacioHex = 24576;
      const despuesContents = Buffer.from('> >>\nendobj\n%%EOF\n', 'latin1');
      let brStr = '[0 000000 000000 000000]';
      for (let i = 0; i < 3; i++) {
        const antes = Buffer.from(`\n999 0 obj\n<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /ETSI.CAdES.detached /ByteRange ${brStr} /Contents <`, 'latin1');
        const off1 = bytesBuf.length + antes.length - 1;
        const off2 = off1 + espacioHex + 2;
        brStr = `[0 ${off1} ${off2} ${despuesContents.length - 1}]`;
      }
      const antesDef = Buffer.from(`\n999 0 obj\n<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /ETSI.CAdES.detached /ByteRange ${brStr} /Contents <`, 'latin1');
      const dataPath = join(dir, 'data.bin');
      const sigPath = join(dir, 'sig.der');
      writeFileSync(dataPath, Buffer.concat([
        Buffer.concat([bytesBuf, antesDef]).subarray(0, bytesBuf.length + antesDef.length - 1),
        despuesContents.subarray(1),
      ]));
      const cmsArgs = ['cms', '-sign', '-binary', '-in', dataPath, '-signer', fCert, '-inkey', fKey, '-certfile', caCert, '-outform', 'DER', '-out', sigPath, '-md', 'sha256'];
      try { execFileSync(opensslBin, [...cmsArgs, '-cades'], { stdio: 'pipe' }); } catch { execFileSync(opensslBin, cmsArgs, { stdio: 'pipe' }); }
      const cmsHex = readFileSync(sigPath).toString('hex').padEnd(espacioHex, '0');
      const pdfFirmadoReal = Buffer.concat([bytesBuf, antesDef, Buffer.from(cmsHex, 'latin1'), despuesContents]);

      const verif = verificarPdfPadesEnServidor(pdfFirmadoReal, bytesBuf, resPdf.sha256, '12345678');
      expect(verif.valido).toBe(true);
      expect(verif.prefijoOriginalIntegro).toBe(true);
      expect(verif.titularCertificadoCoincideFirmante).toBe(true);
      expect(verif.emisionOficialBloqueada).toBe(true);
    } finally {
      if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
    }
  }, 30000);
});
