import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFStream, StandardFonts } from 'pdf-lib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { AppError } from '../../../../src/shared/domain/errors/index.js';
import type { ActorDocuCore } from '../../../../src/domains/docucore/docucore.auth.js';
import { MemorandosService } from '../../../../src/domains/docucore/memorandos.service.js';
import {
  CertificateIdentityExtractor,
  DnieTrustStore,
  esModoLabCualquierDniHabilitado,
} from '../../../../src/domains/docucore/dnieFirma.service.js';
import {
  construirCertificadosNormalizados,
  extraerDniYNombreDeSubject,
  mapearErrorWindowsKsp,
} from '../../../../src/domains/docucore/lectorWindowsPcSc.service.js';
import {
  ensamblarCmsSignedDataConFirmaExterna,
  inyectarCmsEnPdfIncremental,
  prepararRevisionIncrementalPdfPades,
  prepararRevisionIncrementalPdfPadesConEstampa,
} from '../../../../src/domains/docucore/padesIncremental.util.js';
import {
  ANCHO_ESTAMPA_FIRMA,
  ALTO_ESTAMPA_FIRMA,
  detectarRectEstampaFirmaPdf,
} from '../../../../src/domains/docucore/padesEstampaVisual.util.js';
import { MemorandoPdfService } from '../../../../src/domains/docucore/memorandoPdf.service.js';
import { PadesVerifierService } from '../../../../src/domains/docucore/padesVerifier.service.js';
import {
  CERT_MISMATCH_CIUDADANO_PEM,
  CERT_UNTRUSTED_SELF_SIGNED_PEM,
  CERT_VALIDO_DIRECTOR_PEM,
  KEY_VALIDO_DIRECTOR_PEM,
  SIGD_TEST_CA_PEM,
} from '../../../fixtures/dnie-test-certs.js';

function crearPdfMinimoValido(): Buffer {
  const obj1 = '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n';
  const obj2 = '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n';
  const obj3 = '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>\nendobj\n';
  const header = '%PDF-1.4\n';
  const off1 = header.length;
  const off2 = off1 + obj1.length;
  const off3 = off2 + obj2.length;
  const startXref = off3 + obj3.length;
  const xref =
    `xref\n0 4\n` +
    `0000000000 65535 f \n` +
    `${String(off1).padStart(10, '0')} 00000 n \n` +
    `${String(off2).padStart(10, '0')} 00000 n \n` +
    `${String(off3).padStart(10, '0')} 00000 n \n` +
    `trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${startXref}\n%%EOF\n`;

  return Buffer.from(`${header}${obj1}${obj2}${obj3}${xref}`, 'latin1');
}

describe('Lector Windows PC/SC y PAdES Incremental', () => {
  const sigdLabPrevio = process.env.SIGD_LAB_MODE;
  const appEnvPrevio = process.env.APP_ENV;

  beforeEach(() => {
    DnieTrustStore.limpiarRoots();
    DnieTrustStore.limpiarThumbprintsHardware();
    DnieTrustStore.registrarRootCA(SIGD_TEST_CA_PEM);
  });

  afterEach(() => {
    DnieTrustStore.limpiarRoots();
    DnieTrustStore.limpiarThumbprintsHardware();
    if (sigdLabPrevio === undefined) {
      delete process.env.SIGD_LAB_MODE;
    } else {
      process.env.SIGD_LAB_MODE = sigdLabPrevio;
    }
    if (appEnvPrevio === undefined) {
      delete process.env.APP_ENV;
    } else {
      process.env.APP_ENV = appEnvPrevio;
    }
  });

  it('arma una revisión incremental PAdES válida y supera PadesVerifierService', () => {
    const pdfBase = crearPdfMinimoValido();
    const revision = prepararRevisionIncrementalPdfPades(pdfBase);

    // Emula RSACng.SignData(payloadParaFirmar, HashAlgorithmName.SHA256, Pkcs1)
    const firmaBytes = crypto
      .createSign('RSA-SHA256')
      .update(revision.payloadParaFirmar)
      .sign(KEY_VALIDO_DIRECTOR_PEM);

    const cmsDer = ensamblarCmsSignedDataConFirmaExterna({
      certificadoPem: CERT_VALIDO_DIRECTOR_PEM,
      certificadosCadenaPem: [SIGD_TEST_CA_PEM],
      signedAttrsValueBytes: revision.signedAttrsValueBytes,
      firmaBytes,
    });

    const pdfFirmado = inyectarCmsEnPdfIncremental(
      revision.plantillaBuf,
      revision.b,
      revision.contentsHexLen,
      cmsDer,
    );

    const verifier = new PadesVerifierService();
    const res = verifier.verificarPdfFirmado({
      pdfFirmado,
      pdfPreparadoOriginal: pdfBase,
      dniFirmanteEsperado: '99000005',
      entorno: 'test',
    });

    expect(res.algoritmoFirma).toBe('SHA256withRSA');
    expect(res.dniTitularCertificado).toBe('99000005');
    expect(res.byteRange[0]).toBe(0);
    expect(res.byteRange[1]).toBeGreaterThanOrEqual(pdfBase.length);
    expect(res.sha256Preparado).toBe(
      crypto.createHash('sha256').update(pdfBase).digest('hex'),
    );
  });

  it('detecta adulteración del PDF firmado incremental respecto al ByteRange', () => {
    const pdfBase = crearPdfMinimoValido();
    const revision = prepararRevisionIncrementalPdfPades(pdfBase);
    const firmaBytes = crypto
      .createSign('RSA-SHA256')
      .update(revision.payloadParaFirmar)
      .sign(KEY_VALIDO_DIRECTOR_PEM);
    const cmsDer = ensamblarCmsSignedDataConFirmaExterna({
      certificadoPem: CERT_VALIDO_DIRECTOR_PEM,
      signedAttrsValueBytes: revision.signedAttrsValueBytes,
      firmaBytes,
    });
    const pdfFirmado = inyectarCmsEnPdfIncremental(
      revision.plantillaBuf,
      revision.b,
      revision.contentsHexLen,
      cmsDer,
    );

    // Alterar un byte justo antes de /Contents dentro de la zona firmada
    const manipulado = Buffer.from(pdfFirmado);
    const idxFilter = manipulado.indexOf('/Adobe.PPKLite');
    expect(idxFilter).toBeGreaterThan(pdfBase.length);
    manipulado[idxFilter + 1] = 'X'.charCodeAt(0);

    const verifier = new PadesVerifierService();
    expect(() =>
      verifier.verificarPdfFirmado({
        pdfFirmado: manipulado,
        pdfPreparadoOriginal: pdfBase,
        dniFirmanteEsperado: '99000005',
        entorno: 'test',
      }),
    ).toThrowError();
  });

  it('extrae DNI y nombre completo desde Subject real RENIEC y formatos alternos', () => {
    const subjReniec =
      'CN=SALAS GUZMAN GERIC RENATO FIR 61006146 hard, OU=Ciudadano, O=RENIEC, SERIALNUMBER=PNOPE-61006146, C=PE';
    const r1 = extraerDniYNombreDeSubject(subjReniec);
    expect(r1.dni).toBe('61006146');
    expect(r1.nombreCompleto).toContain('SALAS GUZMAN');

    const r2 = extraerDniYNombreDeSubject('CN=DIRECTOR LAB, SERIALNUMBER=DNI:99000005, O=IESTP');
    expect(r2.dni).toBe('99000005');
    expect(r2.nombreCompleto).toBe('DIRECTOR LAB');
  });

  it('extrae identidad de X.509 con prefix SERIALNUMBER y valida límites de DnieTrustStore', () => {
    const certDirector = new crypto.X509Certificate(CERT_VALIDO_DIRECTOR_PEM);
    const idDirector = CertificateIdentityExtractor.extraer(certDirector, 'test');
    expect(idDirector.numeroDocumento).toBe('99000005');

    const certSelf = new crypto.X509Certificate(CERT_UNTRUSTED_SELF_SIGNED_PEM);
    const fpSelf = certSelf.fingerprint256.replace(/:/g, '').toLowerCase();
    process.env.SIGD_LAB_MODE = 'true';
    DnieTrustStore.registrarThumbprintHardwareVerificado(fpSelf);
    const resSelf = DnieTrustStore.validarCadena(certSelf, 'test');
    expect(resSelf.esConfiable).toBe(false);
    expect(resSelf.motivo).toContain('AUTOFIRMADO');

    // Cert emitido por CA externa distinta a las raíces configuradas:
    // solo aceptable tras registro explícito en lab local no-producción
    DnieTrustStore.limpiarRoots();
    DnieTrustStore.registrarRootCA(CERT_VALIDO_DIRECTOR_PEM);
    const certExterno = new crypto.X509Certificate(CERT_MISMATCH_CIUDADANO_PEM);
    const fpExterno = certExterno.fingerprint256.replace(/:/g, '').toLowerCase();

    expect(DnieTrustStore.validarCadena(certExterno, 'test').esConfiable).toBe(false);
    expect(DnieTrustStore.validarCadena(certExterno, 'production').esConfiable).toBe(false);

    DnieTrustStore.registrarThumbprintHardwareVerificado(fpExterno);
    expect(DnieTrustStore.validarCadena(certExterno, 'production').esConfiable).toBe(false);
    expect(DnieTrustStore.validarCadena(certExterno, 'test').esConfiable).toBe(true);

    delete process.env.SIGD_LAB_MODE;
    expect(DnieTrustStore.validarCadena(certExterno, 'test').esConfiable).toBe(false);
  });

  it('mapea con precisión errores nativos PC/SC IAS-ECC (PIN, bloqueo, cancelación y desconexión)', () => {
    const errInt = mapearErrorWindowsKsp(new Error('PIN_INCORRECTO_ATTEMPTS_4'));
    expect(errInt.status).toBe(422);
    expect(errInt.code).toBe('PIN_INCORRECTO');
    expect(errInt.message).toContain('Intentos restantes: 4');

    const errBloq = mapearErrorWindowsKsp(new Error('TARJETA_PIN_BLOQUEADO'));
    expect(errBloq.status).toBe(423);
    expect(errBloq.code).toBe('TARJETA_PIN_BLOQUEADO');

    const errLen = mapearErrorWindowsKsp(new Error('PIN_LONGITUD_INVALIDA'));
    expect(errLen.status).toBe(422);
    expect(errLen.code).toBe('PIN_LONGITUD_INVALIDA');

    const errExp = mapearErrorWindowsKsp(new Error('TARJETA_CERTIFICADO_VENCIDO'));
    expect(errExp.status).toBe(422);
    expect(errExp.code).toBe('TARJETA_CERTIFICADO_VENCIDO');

    const errCancel = mapearErrorWindowsKsp(new Error('FIRMA_CANCELADA_USUARIO'));
    expect(errCancel.status).toBe(409);
    expect(errCancel.code).toBe('FIRMA_CANCELADA_USUARIO');

    const errCambio = mapearErrorWindowsKsp(new Error('TARJETA_CAMBIADA_DURANTE_FIRMA'));
    expect(errCambio.status).toBe(409);
    expect(errCambio.code).toBe('TARJETA_CAMBIADA_DURANTE_FIRMA');

    const errTx = mapearErrorWindowsKsp(new Error('SCARD_TRANSMIT_0x80100069'));
    expect(errTx.status).toBe(409);
    expect(errTx.code).toBe('LECTOR_O_TARJETA_DESCONECTADA');

    const errPso = mapearErrorWindowsKsp(
      new Error('PSO_CDS_NO_VALID_SIG:INIT_MSE_42_01=9000;DI51_42_01=6985;REAUTH=9000'),
    );
    expect(errPso.status).toBe(422);
    expect(errPso.code).toBe('CHIP_DNIE_REQUIERE_CANAL_MINIDRIVER');
    expect(errPso.code).not.toBe('PIN_INCORRECTO');

    const errVerifySw = mapearErrorWindowsKsp(new Error('VERIFY_PIN_SW_6985'));
    expect(errVerifySw.status).toBe(422);
    expect(errVerifySw.code).toBe('CHIP_DNIE_ESTADO_VERIFICACION');

    const errWrongKsp = mapearErrorWindowsKsp(new Error('The wrong PIN was presented (0x8010006B)'));
    expect(errWrongKsp.status).toBe(422);
    expect(errWrongKsp.code).toBe('PIN_INCORRECTO');
  });

  it('estampa Widget visual PAdES con logo IESTP Suiza en PDF XRefStream y supera PadesVerifierService', async () => {
    // Generar PDF estilo Memorando con regla de firma centrada y flujo /Type /XRef comprimido
    const baseDoc = await PDFDocument.create();
    const page = baseDoc.addPage([595.28, 841.89]);
    const font = await baseDoc.embedFont(StandardFonts.Helvetica);
    page.drawText('Atentamente,', { x: 70.87, y: 500, size: 10, font });
    page.drawLine({ start: { x: 192.64, y: 458 }, end: { x: 402.64, y: 458 }, thickness: 0.7 });
    page.drawText('SALAS ORMEÑO GERIC ALDAIR', { x: 220, y: 447, size: 9, font });
    const pdfXrefStream = Buffer.from(await baseDoc.save({ useObjectStreams: true }));
    expect(pdfXrefStream.toString('latin1')).toContain('/Type /XRef');

    const revision = await prepararRevisionIncrementalPdfPadesConEstampa(pdfXrefStream, {
      firmanteNombre: 'SALAS ORMEÑO GERIC ALDAIR',
      firmanteDni: '61006146',
      motivo: 'Soy el autor del documento',
      fecha: new Date('2026-12-05T22:18:00Z'),
    });

    const firmaBytes = crypto
      .createSign('RSA-SHA256')
      .update(revision.payloadParaFirmar)
      .sign(KEY_VALIDO_DIRECTOR_PEM);

    const cmsDer = ensamblarCmsSignedDataConFirmaExterna({
      certificadoPem: CERT_VALIDO_DIRECTOR_PEM,
      certificadosCadenaPem: [SIGD_TEST_CA_PEM],
      signedAttrsValueBytes: revision.signedAttrsValueBytes,
      firmaBytes,
    });

    const pdfFirmado = inyectarCmsEnPdfIncremental(
      revision.plantillaBuf,
      revision.b,
      revision.contentsHexLen,
      cmsDer,
    );

    const verifier = new PadesVerifierService();
    const resVerif = verifier.verificarPdfFirmado({
      pdfFirmado,
      pdfPreparadoOriginal: pdfXrefStream,
      dniFirmanteEsperado: '99000005',
      entorno: 'test',
    });
    expect(resVerif.algoritmoFirma).toBe('SHA256withRSA');

    // Recargar el PDF firmado con pdf-lib y verificar Widget /FT /Sig + Form XObject + Logo + Texto
    const docRecargado = await PDFDocument.load(pdfFirmado);
    const acro = docRecargado.catalog.lookup(PDFName.of('AcroForm'));
    expect(acro).toBeInstanceOf(PDFDict);
    const fields = (acro as PDFDict).lookup(PDFName.of('Fields'));
    expect(fields).toBeInstanceOf(PDFArray);
    expect((fields as PDFArray).size()).toBeGreaterThanOrEqual(1);

    const ultima = docRecargado.getPages()[0];
    const annots = ultima.node.lookup(PDFName.of('Annots'));
    expect(annots).toBeInstanceOf(PDFArray);
    const widget = docRecargado.context.lookup((annots as PDFArray).get(0)) as PDFDict;
    expect(widget.get(PDFName.of('Subtype'))?.toString()).toBe('/Widget');
    expect(widget.get(PDFName.of('FT'))?.toString()).toBe('/Sig');

    const ap = docRecargado.context.lookup(widget.get(PDFName.of('AP'))) as PDFDict;
    const formObj = docRecargado.context.lookup(ap.get(PDFName.of('N'))) as PDFStream;
    const rawForm = zlib.inflateSync(Buffer.from(formObj.getContents())).toString('latin1');
    const decodificarTextosPdf = (stream: string): string =>
      stream.replace(/<([0-9A-Fa-f]+)>/g, (_m, hex: string) => Buffer.from(hex, 'hex').toString('latin1'));
    const textosDecodificados = decodificarTextosPdf(rawForm);
    expect(textosDecodificados).toContain('Firmado digitalmente por:');
    expect(textosDecodificados).toContain('SALAS ORME');
    expect(textosDecodificados).toContain('61006146');
    expect(textosDecodificados).toContain('Motivo: Soy el autor del documento');
    expect(textosDecodificados).toContain('Fecha: 05/12/2026 17:18:00-0500');
    expect(textosDecodificados).toContain('FIRMA DIGITAL');
    expect(textosDecodificados.indexOf('FIRMA DIGITAL')).toBeGreaterThan(
      textosDecodificados.indexOf('Fecha: 05/12/2026 17:18:00-0500'),
    );

    const resForm = docRecargado.context.lookup(formObj.dict.get(PDFName.of('Resources'))) as PDFDict;
    const xobjs = docRecargado.context.lookup(resForm.get(PDFName.of('XObject'))) as PDFDict;
    expect(xobjs.entries().length).toBeGreaterThanOrEqual(1);
  });

  it('unifica recuadro reservado 248x64 en Memorando V1 y V2 sustituyendolo exactamente al firmar sin doble firma', async () => {
    const pdfService = new MemorandoPdfService();
    for (const plantilla of ['MEMORANDO_A4_V1', 'MEMORANDO_A4_V2'] as const) {
      const pdfPrep = await pdfService.generarPdfPreparadoParaFirmaA4({
        documento_interno_id: '00000000-0000-4000-8000-000000000099',
        tipo_documental_codigo: 'MEM',
        plantilla_codigo: plantilla,
        plantilla_version: plantilla === 'MEMORANDO_A4_V2' ? 2 : 1,
        numero_documento: 'MEMORANDO N.º 000003-2026-IESTP-SUIZA/DIR',
        sigla_emisor: 'DIR',
        anio_fiscal: 2026,
        asunto: 'Validacion de orden de firma unica',
        cuerpo: 'PRIMERO.- Unificar el espacio de firma digital sin lineas duplicadas.',
        area_emisora_nombre: 'Dirección General',
        area_emisora_codigo: 'DIR',
        area_destinataria_nombre: 'Tesorería',
        area_destinataria_codigo: 'TES',
        remitente_cargo: 'Director General',
        remitente_nombre: 'SALAS ORMEÑO GERIC ALDAIR',
        creado_en: new Date('2026-12-05T17:00:00Z'),
        fecha_preparacion: new Date('2026-12-05T17:50:00Z'),
      });

      const docPrep = await PDFDocument.load(pdfPrep);
      const paginasPrep = docPrep.getPages();
      const rectDetectado = detectarRectEstampaFirmaPdf(docPrep, paginasPrep[paginasPrep.length - 1]);
      expect(rectDetectado[0]).toBeCloseTo((595.28 - ANCHO_ESTAMPA_FIRMA) / 2, 1);
      expect(rectDetectado[2] - rectDetectado[0]).toBeCloseTo(ANCHO_ESTAMPA_FIRMA, 2);
      expect(rectDetectado[3] - rectDetectado[1]).toBeCloseTo(ALTO_ESTAMPA_FIRMA, 2);
      expect(rectDetectado[1]).toBeGreaterThan(150);

      const revision = await prepararRevisionIncrementalPdfPadesConEstampa(pdfPrep, {
        firmanteNombre: 'SALAS ORMEÑO GERIC ALDAIR',
        firmanteDni: '61006146',
        motivo: 'Soy el autor del documento',
        fecha: new Date('2026-12-05T22:55:00Z'),
      });
      const firmaBytes = crypto
        .createSign('RSA-SHA256')
        .update(revision.payloadParaFirmar)
        .sign(KEY_VALIDO_DIRECTOR_PEM);
      const cmsDer = ensamblarCmsSignedDataConFirmaExterna({
        certificadoPem: CERT_VALIDO_DIRECTOR_PEM,
        certificadosCadenaPem: [SIGD_TEST_CA_PEM],
        signedAttrsValueBytes: revision.signedAttrsValueBytes,
        firmaBytes,
      });
      const pdfFirmado = inyectarCmsEnPdfIncremental(
        revision.plantillaBuf,
        revision.b,
        revision.contentsHexLen,
        cmsDer,
      );

      const verifier = new PadesVerifierService();
      const res = verifier.verificarPdfFirmado({
        pdfFirmado,
        pdfPreparadoOriginal: pdfPrep,
        dniFirmanteEsperado: '99000005',
        entorno: 'test',
      });
      expect(res.algoritmoFirma).toBe('SHA256withRSA');
    }
  });

  it('generarVistaPreviaPdf devuelve el PDF firmado WORM cuando estado es FIRMADO o EMITIDO', async () => {
    const storageMock = {
      obtenerPdfFirmado: vi.fn().mockResolvedValue(Buffer.from('%PDF-1.7 FIRMADO-OK')),
      obtenerPdfPreparado: vi.fn().mockResolvedValue(Buffer.from('%PDF-1.7 PREPARADO-OK')),
    };
    const svc = new MemorandosService({
      storage: storageMock as unknown as ConstructorParameters<typeof MemorandosService>[0]['storage'],
    });
    const fakePool = {} as Pool;
    const fakeActor = { idUsuario: 'u-1', roles: ['DIRECTOR_GENERAL'] } as ActorDocuCore;
    const spyDoc = vi.spyOn(svc, 'obtenerBorradorPorId');

    spyDoc.mockResolvedValueOnce({
      documento_interno_id: 'doc-firmado-1',
      tipo_documental_codigo: 'MEM',
      estado: 'FIRMADO',
      sha256_preliminar: 'a'.repeat(64),
      sha256_firmado: 'b'.repeat(64),
    } as Awaited<ReturnType<MemorandosService['obtenerBorradorPorId']>>);

    const bufFirmado = await svc.generarVistaPreviaPdf(fakePool, fakeActor, 'doc-firmado-1');
    expect(bufFirmado.toString('utf8')).toBe('%PDF-1.7 FIRMADO-OK');
    expect(storageMock.obtenerPdfFirmado).toHaveBeenCalledWith('doc-firmado-1', 'b'.repeat(64));
    expect(storageMock.obtenerPdfPreparado).not.toHaveBeenCalled();

    spyDoc.mockResolvedValueOnce({
      documento_interno_id: 'doc-prep-1',
      tipo_documental_codigo: 'MEM',
      estado: 'PENDIENTE_FIRMA',
      sha256_preliminar: 'c'.repeat(64),
      sha256_firmado: null,
    } as Awaited<ReturnType<MemorandosService['obtenerBorradorPorId']>>);

    const bufPrep = await svc.generarVistaPreviaPdf(fakePool, fakeActor, 'doc-prep-1');
    expect(bufPrep.toString('utf8')).toBe('%PDF-1.7 PREPARADO-OK');
    expect(storageMock.obtenerPdfPreparado).toHaveBeenCalledWith('doc-prep-1', 'c'.repeat(64));

    spyDoc.mockResolvedValueOnce({
      documento_interno_id: 'doc-corrupto-1',
      tipo_documental_codigo: 'MEM',
      estado: 'EMITIDO',
      sha256_preliminar: 'd'.repeat(64),
      sha256_firmado: 'e'.repeat(64),
    } as Awaited<ReturnType<MemorandosService['obtenerBorradorPorId']>>);
    storageMock.obtenerPdfFirmado.mockRejectedValueOnce(
      new AppError({ status: 500, code: 'INTEGRIDAD_PDF_COMPROMETIDA', message: 'Hash inválido' }),
    );
    await expect(svc.generarVistaPreviaPdf(fakePool, fakeActor, 'doc-corrupto-1')).rejects.toMatchObject({
      code: 'INTEGRIDAD_PDF_COMPROMETIDA',
    });
  });

  it('reconoce sujetos DNIe v1/v2/v3, DNI con cero inicial, OIDs y no confunde S=Provincia ni apellidos con FA/AUT/CIF', () => {
    // 1) DNIe v3 real: S=Coronel Portillo-Ucayali no debe pisar SN=
    const v3 = extraerDniYNombreDeSubject(
      'CN=PEREZ GOMEZ LUCIA MARINA FIR 04567891 hard, SERIALNUMBER=PNOPE-04567891, G=LUCIA MARINA, SN=PEREZ GOMEZ, OU=EREP_PN_RENIEC_27786958, L=Calleria, S=Coronel Portillo-Ucayali, C=PE',
    );
    expect(v3.dni).toBe('04567891');
    expect(v3.nombreCompleto).toBe('PEREZ GOMEZ LUCIA MARINA');
    expect(v3.apellidos).toBe('PEREZ GOMEZ');
    expect(v3.nombres).toBe('LUCIA MARINA');

    // 2) DNIe v2 IDCPE con cero inicial y sin SN/G separados; apellidos/nombres con FA/AUT/CIF intactos
    const v2 = extraerDniYNombreDeSubject(
      'CN=ALFARO RAFAEL BAUTISTA CIFUENTES (FA) 07234567, OID.2.5.4.5=IDCPE-07234567, C=PE',
    );
    expect(v2.dni).toBe('07234567');
    expect(v2.nombreCompleto).toBe('ALFARO RAFAEL BAUTISTA CIFUENTES');

    // 3) DNIe v1 / OIDs numéricos .NET y valores entrecomillados
    const v1 = extraerDniYNombreDeSubject(
      '2.5.4.5=DNI:09876543, OID.2.5.4.4="DE LA CRUZ, JUAN", OID.2.5.4.42=CARLOS ENRIQUE, S=LIMA, C=PE',
    );
    expect(v1.dni).toBe('09876543');
    expect(v1.nombreCompleto).toBe('DE LA CRUZ, JUAN CARLOS ENRIQUE');
  });

  it('prioriza certificados de firma por KeyUsage NonRepudiation incluso sin literal FIR y filtra CIF/vencidos', () => {
    const manana = new Date(Date.now() + 86_400_000).toISOString();
    const ayer = new Date(Date.now() - 86_400_000).toISOString();
    const pasadoManana = new Date(Date.now() + 172_800_000).toISOString();
    const haceDosDias = new Date(Date.now() - 172_800_000).toISOString();

    const lista = construirCertificadosNormalizados([
      {
        Subject: 'CN=DOCENTE PRUEBA CIF 01234567, SERIALNUMBER=PNOPE-01234567',
        Issuer: 'CN=ECEP-RENIEC CA Class 2 II',
        SerialNumber: '11',
        Thumbprint: 'AAAA',
        NotBefore: haceDosDias,
        NotAfter: manana,
        Provider: 'Microsoft Smart Card Key Storage Provider',
        KeyUsage: 'DataEncipherment, KeyEncipherment',
        RawB64: Buffer.from('test-cif').toString('base64'),
        ChainB64: [],
      },
      {
        Subject: 'CN=DOCENTE PRUEBA VENCIDO FIR 01234567, SERIALNUMBER=PNOPE-01234567',
        Issuer: 'CN=ECEP-RENIEC CA Class 2 II',
        SerialNumber: '12',
        Thumbprint: 'BBBB',
        NotBefore: haceDosDias,
        NotAfter: ayer,
        Provider: 'Microsoft Smart Card Key Storage Provider',
        KeyUsage: 'NonRepudiation',
        RawB64: Buffer.from('test-old').toString('base64'),
        ChainB64: [],
      },
      {
        Subject: 'CN=DOCENTE PRUEBA VIGENTE 01234567, SERIALNUMBER=IDCPE-01234567',
        Issuer: 'CN=RENIEC CA',
        SerialNumber: '13',
        Thumbprint: 'CCCC',
        NotBefore: haceDosDias,
        NotAfter: pasadoManana,
        Provider: 'Athena ASECard Crypto CSP',
        KeyUsage: 'NonRepudiation',
        RawB64: Buffer.from('test-sig').toString('base64'),
        ChainB64: [],
      },
    ]);

    expect(lista[0].thumbprint).toBe('cccc');
    expect(lista[0].dni).toBe('01234567');
    expect(lista[0].esFirmaDnie).toBe(true);
    expect(lista[0].esVigente).toBe(true);

    const cif = lista.find((c) => c.thumbprint === 'aaaa');
    expect(cif?.esFirmaDnie).toBe(false);

    // También valida CertificateIdentityExtractor con IDCPE + cero inicial + OIDs sin CN
    const ext = CertificateIdentityExtractor.extraer(
      {
        subject: '2.5.4.5=IDCPE-07234567\nOID.2.5.4.4=QUISPE MAMANI\nOID.2.5.4.42=ROSA LUZ',
        issuer: 'O=RENIEC\nCN=ECEP-RENIEC CA',
      } as unknown as crypto.X509Certificate,
      'test',
    );
    expect(ext.numeroDocumento).toBe('07234567');
    expect(ext.nombreCompleto).toBe('QUISPE MAMANI ROSA LUZ');
    expect(ext.fuente).toBe('RENIEC_DNIE_PROFILE');
  });

  it('solo permite firma con DNIe de tercero en laboratorio cuando LAB_ALLOW_ANY_DNIE=true y bloquea producción/default', () => {
    const labAllowPrev = process.env.LAB_ALLOW_ANY_DNIE;
    try {
      delete process.env.LAB_ALLOW_ANY_DNIE;
      process.env.SIGD_LAB_MODE = 'true';
      expect(esModoLabCualquierDniHabilitado('test')).toBe(false);

      const pdfBase = crearPdfMinimoValido();
      const revision = prepararRevisionIncrementalPdfPades(pdfBase);
      const firmaBytes = crypto
        .createSign('RSA-SHA256')
        .update(revision.payloadParaFirmar)
        .sign(KEY_VALIDO_DIRECTOR_PEM);
      const cmsDer = ensamblarCmsSignedDataConFirmaExterna({
        certificadoPem: CERT_VALIDO_DIRECTOR_PEM,
        certificadosCadenaPem: [SIGD_TEST_CA_PEM],
        signedAttrsValueBytes: revision.signedAttrsValueBytes,
        firmaBytes,
      });
      const pdfFirmado = inyectarCmsEnPdfIncremental(
        revision.plantillaBuf,
        revision.b,
        revision.contentsHexLen,
        cmsDer,
      );

      const verifier = new PadesVerifierService();

      // Por defecto (sin LAB_ALLOW_ANY_DNIE): rechaza incluso con omitirCoincidenciaDni=true
      expect(() =>
        verifier.verificarPdfFirmado({
          pdfFirmado,
          pdfPreparadoOriginal: pdfBase,
          dniFirmanteEsperado: '61006146',
          entorno: 'test',
          omitirCoincidenciaDni: true,
        }),
      ).toThrowError(/no coincide/i);

      // Con LAB_ALLOW_ANY_DNIE=true y SIGD_LAB_MODE=true en entorno no productivo: acepta y registra DNI real del chip
      process.env.LAB_ALLOW_ANY_DNIE = 'true';
      expect(esModoLabCualquierDniHabilitado('test')).toBe(true);
      expect(esModoLabCualquierDniHabilitado('production')).toBe(false);

      const okLab = verifier.verificarPdfFirmado({
        pdfFirmado,
        pdfPreparadoOriginal: pdfBase,
        dniFirmanteEsperado: '61006146',
        entorno: 'test',
        omitirCoincidenciaDni: true,
      });
      expect(okLab.dniTitularCertificado).toBe('99000005');

      // En producción jamás omite la validación de identidad
      expect(() =>
        verifier.verificarPdfFirmado({
          pdfFirmado,
          pdfPreparadoOriginal: pdfBase,
          dniFirmanteEsperado: '61006146',
          entorno: 'production',
          omitirCoincidenciaDni: true,
        }),
      ).toThrow();
    } finally {
      if (labAllowPrev === undefined) {
        delete process.env.LAB_ALLOW_ANY_DNIE;
      } else {
        process.env.LAB_ALLOW_ANY_DNIE = labAllowPrev;
      }
    }
  });
});
