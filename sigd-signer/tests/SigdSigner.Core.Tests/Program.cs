using System.Diagnostics;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.RegularExpressions;
using SigdSigner.Core.Certificates;
using SigdSigner.Core.Contracts;
using SigdSigner.Core.Dg7;
using SigdSigner.Core.Models;
using SigdSigner.Core.Pades;
using SigdSigner.Core.Pcsc;
using SigdSigner.Core.Services;
using SigdSigner.Core.Signing;
using SigdSigner.Core.Web;

int passed = 0;
int failed = 0;

void RunTest(string name, Action body)
{
    try
    {
        body();
        passed++;
        Console.WriteLine($"[PASS] {name}");
    }
    catch (Exception ex)
    {
        failed++;
        Console.WriteLine($"[FAIL] {name}: {ex.Message}");
    }
}

void AssertEqual<T>(T expected, T actual, string msg)
{
    if (!EqualityComparer<T>.Default.Equals(expected, actual))
    {
        throw new Exception($"{msg}. Esperado={expected}, Obtenido={actual}");
    }
}

void AssertTrue(bool cond, string msg)
{
    if (!cond) throw new Exception(msg);
}

X509Certificate2 CrearCertificadoSinteticoRsa(
    string subject,
    X509KeyUsageFlags keyUsage,
    DateTimeOffset notBefore,
    DateTimeOffset notAfter,
    string? ekuOid = null)
{
    using var rsa = RSA.Create(2048);
    var req = new CertificateRequest(subject, rsa, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
    req.CertificateExtensions.Add(new X509KeyUsageExtension(keyUsage, critical: true));
    if (!string.IsNullOrWhiteSpace(ekuOid))
    {
        req.CertificateExtensions.Add(new X509EnhancedKeyUsageExtension(new OidCollection { new Oid(ekuOid) }, critical: false));
    }
    return req.CreateSelfSigned(notBefore, notAfter);
}

var svcOk = new SmartCardServiceStatus(true, "SCardSvr", "EN_EJECUCION", 0, "OK");
var svcDown = new SmartCardServiceStatus(false, "SCardSvr", "DETENIDO", 0x8010001D, "SCARD_E_NO_SERVICE");
var mwOk = new MiddlewareDetectionInfo(true, true, ["DNIe Peru"], ["asepkcs.dll", "IASECCToken.dll"], "OK");
var mwMissing = new MiddlewareDetectionInfo(false, true, Array.Empty<string>(), Array.Empty<string>(), "Sin middleware");
var provSmartCardCsp = new CryptoProviderBindingInfo("Microsoft Base Smart Card Crypto Provider", "cont-dnie-1", 1, 2, false, true, true);
var provSmartCardKsp = new CryptoProviderBindingInfo("Microsoft Smart Card Key Storage Provider", "{FIR_ECEP-Sig  }", 0, 0, true, true, true);
var provSmartCardFaltante = new CryptoProviderBindingInfo("Athena Smart Card CSP Faltante", "cont-dnie-1", 1, 2, false, true, false);

var certValidoReniec = new CertificateMetadataInfo(
    Sujeto: "CN=FIRMANTE DEMO",
    Emisor: "CN=ECEP-RENIEC CA Class 2 II, O=RENIEC, C=PE",
    NumeroSerie: "01AA22BB",
    HuellaSha1: "ABCDEF0123456789",
    ValidoDesde: DateTimeOffset.UtcNow.AddDays(-30),
    ValidoHasta: DateTimeOffset.UtcNow.AddDays(365),
    VigenteAhora: true,
    TieneClavePrivadaAsociada: true,
    EsCertificadoFirma: true,
    EsEmisorReniecOInstitucional: true,
    UsosClave: ["NonRepudiation"]
);
var certAuthReniec = certValidoReniec with { UsosClave = ["DigitalSignature"] };
var certCifradoReniec = certValidoReniec with { EsCertificadoFirma = false, UsosClave = ["KeyEncipherment"] };

// ==================== 9 PRUEBAS C2.1 ====================

RunTest("C2.1-01: Estado COMPONENTE_NO_DISPONIBLE cuando SCardSvr está detenido", () =>
{
    var orch = new HardwareDiagnosticOrchestrator(
        new FakePcsc(new PcscProbeResult(svcDown, Array.Empty<ReaderDeviceInfo>(), false, null)),
        new FakeCerts(mwOk, Array.Empty<CertificateMetadataInfo>()));
    var r = orch.EjecutarDiagnostico();
    AssertEqual(EstadoDeteccionHardware.COMPONENTE_NO_DISPONIBLE, r.EstadoGeneral, "EstadoGeneral");
    AssertTrue(!r.AccesoPinRealizado && !r.AccesoClavePrivadaRealizado && !r.AccesoDg7Realizado, "Garantías de seguridad");
});

RunTest("C2.1-02: Estado LECTOR_NO_CONECTADO cuando no hay lectores PC/SC", () =>
{
    var orch = new HardwareDiagnosticOrchestrator(
        new FakePcsc(new PcscProbeResult(svcOk, Array.Empty<ReaderDeviceInfo>(), false, null)),
        new FakeCerts(mwOk, Array.Empty<CertificateMetadataInfo>()));
    AssertEqual(EstadoDeteccionHardware.LECTOR_NO_CONECTADO, orch.EjecutarDiagnostico().EstadoGeneral, "EstadoGeneral");
});

RunTest("C2.1-03: Estado DNIE_NO_INSERTADO cuando lector BIT4ID está conectado sin tarjeta", () =>
{
    var reader = new ReaderDeviceInfo("BIT4ID miniLector EVO 0", "LISTO_SIN_TARJETA", false, false, false, true, null, false, null);
    var orch = new HardwareDiagnosticOrchestrator(
        new FakePcsc(new PcscProbeResult(svcOk, [reader], false, null)),
        new FakeCerts(mwOk, Array.Empty<CertificateMetadataInfo>()));
    var r = orch.EjecutarDiagnostico();
    AssertEqual(EstadoDeteccionHardware.DNIE_NO_INSERTADO, r.EstadoGeneral, "EstadoGeneral");
    AssertTrue(r.EstadosDetectados.Contains(EstadoDeteccionHardware.LECTOR_CONECTADO), "LECTOR_CONECTADO");
});

RunTest("C2.1-04: Estado MIDDLEWARE_NO_DISPONIBLE cuando DNIe está presente sin middleware ni certificado", () =>
{
    var atr = "3B7F9600008073C8211366050363510002";
    var (esDnie, crit) = DnieAtrClassifier.EvaluarAtr(atr);
    AssertTrue(esDnie, "ATR DNIe peruano");
    var reader = new ReaderDeviceInfo("BIT4ID miniLector EVO 0", "TARJETA_PRESENTE", true, false, false, true, atr, esDnie, crit);
    var orch = new HardwareDiagnosticOrchestrator(
        new FakePcsc(new PcscProbeResult(svcOk, [reader], false, null)),
        new FakeCerts(mwMissing, Array.Empty<CertificateMetadataInfo>()));
    var r = orch.EjecutarDiagnostico();
    AssertEqual(EstadoDeteccionHardware.MIDDLEWARE_NO_DISPONIBLE, r.EstadoGeneral, "EstadoGeneral");
    AssertTrue(r.EstadosDetectados.Contains(EstadoDeteccionHardware.DNIE_DETECTADO), "DNIE_DETECTADO");
});

RunTest("C2.1-05: Estado CERTIFICADO_NO_ENCONTRADO cuando DNIe y middleware están presentes sin certificado", () =>
{
    var atr = "3B7F9600008073C8211366050363510002";
    var reader = new ReaderDeviceInfo("BIT4ID miniLector EVO 0", "TARJETA_PRESENTE", true, false, false, true, atr, true, "DNIe");
    var orch = new HardwareDiagnosticOrchestrator(
        new FakePcsc(new PcscProbeResult(svcOk, [reader], false, null)),
        new FakeCerts(mwOk, Array.Empty<CertificateMetadataInfo>()));
    AssertEqual(EstadoDeteccionHardware.CERTIFICADO_NO_ENCONTRADO, orch.EjecutarDiagnostico().EstadoGeneral, "EstadoGeneral");
});

RunTest("C2.1-06: Estado CERTIFICADO_DISPONIBLE con resumen coherente para 3 certificados DNIe", () =>
{
    var atr = "3B7F9600008073C8211366050363510002";
    var reader = new ReaderDeviceInfo("BIT4ID miniLector EVO 0", "TARJETA_PRESENTE", true, false, false, true, atr, true, "DNIe");
    var orch = new HardwareDiagnosticOrchestrator(
        new FakePcsc(new PcscProbeResult(svcOk, [reader], false, null)),
        new FakeCerts(mwOk, [certValidoReniec, certAuthReniec, certCifradoReniec]));
    var r = orch.EjecutarDiagnostico();
    AssertEqual(EstadoDeteccionHardware.CERTIFICADO_DISPONIBLE, r.EstadoGeneral, "EstadoGeneral");
    AssertEqual(3, r.CertificadosFirma.Count, "Total certificados");
    AssertTrue(r.Resumen.Contains("3 certificado(s) listado(s): 1 de firma documental", StringComparison.Ordinal), r.Resumen);
});

RunTest("C2.1-07: Estado ERROR_COMUNICACION ante fallo PC/SC o tarjeta muda", () =>
{
    var orchErr = new HardwareDiagnosticOrchestrator(
        new FakePcsc(new PcscProbeResult(svcOk, Array.Empty<ReaderDeviceInfo>(), true, "Fallo bus USB")),
        new FakeCerts(mwOk, Array.Empty<CertificateMetadataInfo>()));
    AssertEqual(EstadoDeteccionHardware.ERROR_COMUNICACION, orchErr.EjecutarDiagnostico().EstadoGeneral, "Error PC/SC");

    var readerMuda = new ReaderDeviceInfo("BIT4ID miniLector EVO 0", "TARJETA_MUDA", true, true, false, true, null, false, null);
    var orchMuda = new HardwareDiagnosticOrchestrator(
        new FakePcsc(new PcscProbeResult(svcOk, [readerMuda], false, null)),
        new FakeCerts(mwOk, Array.Empty<CertificateMetadataInfo>()));
    AssertEqual(EstadoDeteccionHardware.ERROR_COMUNICACION, orchMuda.EjecutarDiagnostico().EstadoGeneral, "Tarjeta muda");
});

RunTest("C2.1-08: Contrato SIGD Web <-> SIGD Signer cumple todos los invariantes de seguridad", () =>
{
    var errores = SigdWebIntegrationContractFactory.ValidarInvariantesSeguridad(SigdWebIntegrationContractFactory.CrearContratoV1());
    AssertEqual(0, errores.Count, string.Join("; ", errores));
});

RunTest("C2.1-09: Ejecución real PcscReaderService + WindowsSmartCardCertificateService en host local sin PIN", () =>
{
    var r = new HardwareDiagnosticOrchestrator(new PcscReaderService(), new WindowsSmartCardCertificateService()).EjecutarDiagnostico();
    AssertTrue(!r.SimulacionUtilizada && !r.AccesoPinRealizado && !r.AccesoClavePrivadaRealizado && !r.AccesoDg7Realizado, "Garantías");
});

// ==================== 7 PRUEBAS C2.2 ====================

RunTest("C2.2-10: Clasifica firma documental (CSP y KSP), autenticación, cifrado, desarrollo y vencido", () =>
{
    var ahora = DateTimeOffset.UtcNow;
    using var cFirma = CrearCertificadoSinteticoRsa("CN=PRUEBA FIRMA", X509KeyUsageFlags.NonRepudiation, ahora.AddDays(-1), ahora.AddDays(30));
    using var cAuth = CrearCertificadoSinteticoRsa("CN=PRUEBA AUTH", X509KeyUsageFlags.DigitalSignature, ahora.AddDays(-1), ahora.AddDays(30), CertificateSelectionService.OidEkuClientAuth);
    using var cCifrado = CrearCertificadoSinteticoRsa("CN=PRUEBA CIFRADO", X509KeyUsageFlags.KeyEncipherment, ahora.AddDays(-1), ahora.AddDays(30));
    using var cDev = CrearCertificadoSinteticoRsa("CN=localhost", X509KeyUsageFlags.DigitalSignature | X509KeyUsageFlags.KeyEncipherment, ahora.AddDays(-1), ahora.AddDays(30), CertificateSelectionService.OidEkuServerAuth);
    using var cVencido = CrearCertificadoSinteticoRsa("CN=PRUEBA VENCIDO", X509KeyUsageFlags.NonRepudiation, ahora.AddDays(-30), ahora.AddDays(-1));

    AssertTrue(CertificateSelectionService.ClasificarCertificado(cFirma, provSmartCardCsp, true, ahora).AptoParaFirmaDocumental, "CSP apto");
    AssertTrue(CertificateSelectionService.ClasificarCertificado(cFirma, provSmartCardKsp, true, ahora).AptoParaFirmaDocumental, "KSP apto");
    AssertEqual(PropositoCertificado.AUTENTICACION, CertificateSelectionService.ClasificarCertificado(cAuth, provSmartCardCsp, true, ahora).Proposito, "Auth");
    AssertEqual(PropositoCertificado.CIFRADO, CertificateSelectionService.ClasificarCertificado(cCifrado, provSmartCardCsp, true, ahora).Proposito, "Cifrado");
    AssertEqual(PropositoCertificado.DESARROLLO_LOCAL, CertificateSelectionService.ClasificarCertificado(cDev, provSmartCardCsp, true, ahora).Proposito, "Dev");
    AssertTrue(!CertificateSelectionService.ClasificarCertificado(cVencido, provSmartCardCsp, true, ahora).AptoParaFirmaDocumental, "Vencido");
});

RunTest("C2.2-11: Protección anti-caché rechaza certificado en caché sin DNIe insertado", () =>
{
    var ahora = DateTimeOffset.UtcNow;
    using var cFirma = CrearCertificadoSinteticoRsa("CN=DNIE CACHE", X509KeyUsageFlags.NonRepudiation, ahora.AddDays(-1), ahora.AddDays(30));
    var cls = CertificateSelectionService.ClasificarCertificado(cFirma, provSmartCardCsp, false, ahora);
    AssertTrue(!cls.AptoParaFirmaDocumental && cls.PosibleCacheSinTarjeta, "Anti-caché");
    var r = NativeCryptographicSignService.FirmarYVerificarConCertificado(cFirma, cls, "msg", (_, _, _) => true);
    AssertEqual(EstadoOperacionFirma.TARJETA_RETIRADA, r.EstadoOperacion, "TARJETA_RETIRADA");
});

RunTest("C2.2-12: Firma y verificación criptográfica positiva + rechazo de mensaje alterado (sintético)", () =>
{
    var ahora = DateTimeOffset.UtcNow;
    using var cFirma = CrearCertificadoSinteticoRsa("CN=SINTETICO TEST", X509KeyUsageFlags.NonRepudiation, ahora.AddDays(-1), ahora.AddDays(30));
    var cls = CertificateSelectionService.ClasificarCertificado(cFirma, provSmartCardCsp, true, ahora, requerirTarjetaFisica: false);
    var res = NativeCryptographicSignService.FirmarYVerificarConCertificado(cFirma, cls, NativeCryptographicSignService.GenerarMensajeSinteticoPrueba(), (_, _, _) => true);
    AssertEqual(EstadoOperacionFirma.FIRMA_EXITOSA, res.EstadoOperacion, "FIRMA_EXITOSA");
    AssertTrue(res.VerificacionPositivaValida && res.MensajeAlteradoRechazado, "Verificaciones");
});

RunTest("C2.2-13: Verificación negativa rechaza firma alterada y mensaje modificado", () =>
{
    var ahora = DateTimeOffset.UtcNow;
    using var cFirma = CrearCertificadoSinteticoRsa("CN=SINTETICO NEG", X509KeyUsageFlags.NonRepudiation, ahora.AddDays(-1), ahora.AddDays(30));
    byte[] orig = Encoding.UTF8.GetBytes("MENSAJE-ORIGINAL-C2.2");
    byte[] altered = Encoding.UTF8.GetBytes("MENSAJE-ALTERADO-C2.2");
    using var rsa = cFirma.GetRSAPrivateKey()!;
    byte[] sig = rsa.SignData(orig, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);

    var (okTampered, _) = NativeCryptographicSignService.VerificarFirmaConClavePublica(cFirma, "RSASSA-PKCS1-v1_5-SHA256", altered, sig);
    AssertTrue(!okTampered, "Mensaje alterado rechazado");
    byte[] sigCorrupta = (byte[])sig.Clone();
    sigCorrupta[0] ^= 0xFF;
    var (okCorrupt, _) = NativeCryptographicSignService.VerificarFirmaConClavePublica(cFirma, "RSASSA-PKCS1-v1_5-SHA256", orig, sigCorrupta);
    AssertTrue(!okCorrupt, "Firma alterada rechazada");
});

RunTest("C2.2-14: Rechaza certificado de autenticación o cifrado con CERTIFICADO_INCORRECTO", () =>
{
    var ahora = DateTimeOffset.UtcNow;
    using var cAuth = CrearCertificadoSinteticoRsa("CN=AUTH ONLY", X509KeyUsageFlags.DigitalSignature, ahora.AddDays(-1), ahora.AddDays(30), CertificateSelectionService.OidEkuClientAuth);
    using var cCif = CrearCertificadoSinteticoRsa("CN=ENC ONLY", X509KeyUsageFlags.KeyEncipherment, ahora.AddDays(-1), ahora.AddDays(30));
    AssertEqual(EstadoOperacionFirma.CERTIFICADO_INCORRECTO,
        NativeCryptographicSignService.FirmarYVerificarConCertificado(cAuth, CertificateSelectionService.ClasificarCertificado(cAuth, provSmartCardCsp, true, ahora, false), "m", (_, _, _) => true).EstadoOperacion, "Auth");
    AssertEqual(EstadoOperacionFirma.CERTIFICADO_INCORRECTO,
        NativeCryptographicSignService.FirmarYVerificarConCertificado(cCif, CertificateSelectionService.ClasificarCertificado(cCif, provSmartCardCsp, true, ahora, false), "m", (_, _, _) => true).EstadoOperacion, "Cif");
});

RunTest("C2.2-15: Cancelación explícita y proveedor no disponible", () =>
{
    var ahora = DateTimeOffset.UtcNow;
    using var cFirma = CrearCertificadoSinteticoRsa("CN=CANCEL TEST", X509KeyUsageFlags.NonRepudiation, ahora.AddDays(-1), ahora.AddDays(30));
    AssertEqual(EstadoOperacionFirma.FIRMA_CANCELADA,
        NativeCryptographicSignService.FirmarYVerificarConCertificado(cFirma, CertificateSelectionService.ClasificarCertificado(cFirma, provSmartCardCsp, true, ahora, false), "m", (_, _, _) => false).EstadoOperacion, "Cancel");
    AssertEqual(EstadoOperacionFirma.PROVEEDOR_NO_DISPONIBLE,
        NativeCryptographicSignService.FirmarYVerificarConCertificado(cFirma, CertificateSelectionService.ClasificarCertificado(cFirma, provSmartCardFaltante, true, ahora, true), "m", (_, _, _) => true).EstadoOperacion, "Prov");
});

RunTest("C2.2-16: Mapeo Win32/SCARD y clasificación real host sin PIN", () =>
{
    AssertEqual(EstadoOperacionFirma.FIRMA_CANCELADA, NativeCryptographicSignService.ClasificarExcepcionCriptografica(new CryptographicException(unchecked((int)0x8010006E))), "Cancel");
    AssertEqual(EstadoOperacionFirma.TARJETA_RETIRADA, NativeCryptographicSignService.ClasificarExcepcionCriptografica(new CryptographicException(unchecked((int)0x80100069))), "Removed");
    AssertEqual(EstadoOperacionFirma.PROVEEDOR_NO_DISPONIBLE, NativeCryptographicSignService.ClasificarExcepcionCriptografica(new CryptographicException(unchecked((int)0x80090017))), "Prov");
    var cat = new CertificateSelectionService(new PcscReaderService(), new WindowsSmartCardCertificateService()).ListarYClasificarCertificados();
    AssertTrue(!cat.AccesoPinRealizado && !cat.AccesoClavePrivadaRealizado && !cat.AccesoDg7Realizado, "Sin PIN");
});

// ==================== 8 PRUEBAS NUEVAS C2.3 (PAdES B-B) ====================

string tempDir = Path.Combine(Path.GetTempPath(), $"sigd_signer_c23_tests_{Guid.NewGuid():N}");
Directory.CreateDirectory(tempDir);

try
{
    var ahora = DateTimeOffset.UtcNow;
    using var certSintetico = CrearCertificadoSinteticoRsa("CN=TITULAR SINTETICO PRUEBA C23", X509KeyUsageFlags.NonRepudiation, ahora.AddDays(-1), ahora.AddDays(30));
    var clsSintetico = CertificateSelectionService.ClasificarCertificado(certSintetico, provSmartCardCsp, true, ahora, requerirTarjetaFisica: false);

    string pdfOriginal = Path.Combine(tempDir, "original.pdf");
    string pdfFirmado = Path.Combine(tempDir, "firmado_pades.pdf");
    byte[] origBytes = SyntheticPdfGenerator.GenerarPdfSinteticoPruebaC23("TEST-UNIT-C23");
    File.WriteAllBytes(pdfOriginal, origBytes);
    string shaOriginal = Convert.ToHexString(SHA256.HashData(origBytes)).ToLowerInvariant();

    RunTest("C2.3-17: Firma PDF PAdES-B-B con certificado sintético, preserva original íntegro y pasa verificación positiva", () =>
    {
        var signRes = PdfPadesService.FirmarPdfConCertificado(certSintetico, clsSintetico, pdfOriginal, pdfFirmado, (_, _, _) => true);
        AssertEqual(EstadoOperacionFirma.FIRMA_EXITOSA, signRes.EstadoOperacion, $"Fallo firma PDF: {signRes.Resumen}");
        AssertTrue(signRes.PdfOriginalPreservadoIntegro, "PDF original debe permanecer íntegro");
        AssertEqual(shaOriginal, Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(pdfOriginal))).ToLowerInvariant(), "SHA-256 original intacto en disco");
        AssertTrue(signRes.RepresentacionVisibleIncluida, "Representación visible incluida");
        AssertTrue(signRes.TamanoCmsBytes > 200, "CMS DER embebido");

        // Verificar que los bytes iniciales del PDF firmado son EXACTAMENTE los bytes del PDF original (actualización incremental pura)
        byte[] signedBytes = File.ReadAllBytes(pdfFirmado);
        AssertTrue(signedBytes.AsSpan(0, origBytes.Length).SequenceEqual(origBytes), "Actualización incremental preserva prefijo original bit a bit");

        var verif = PdfPadesService.VerificarPdfFirmado(pdfFirmado);
        AssertEqual(EstadoVerificacionPades.VALIDA_CRIPTOGRAFICAMENTE_INDETERMINADA_CONFIANZA, verif.EstadoGlobal, verif.Resumen);
        AssertTrue(verif.EstructuraFirmaPdfValida && verif.SubFilterCadesDetached, "Estructura y SubFilter ETSI.CAdES.detached");
        AssertTrue(verif.ByteRangeValidoYCubreRevision && !verif.ModificacionesPosterioresDetectadas, "ByteRange íntegro");
        AssertTrue(verif.CorrespondenciaCmsConContenido && verif.FirmaCriptograficamenteValida && verif.AtributoSigningCertificateV2Valido, "CMS + SigningCertV2 + Firma");
    });

    RunTest("C2.3-18: Contraste independiente con OpenSSL local (openssl cms -verify) sobre CMS y ByteRange extraídos del PDF", () =>
    {
        string opensslPath = @"C:\Program Files\Git\usr\bin\openssl.exe";
        AssertTrue(File.Exists(opensslPath), "OpenSSL local de Git esperado en C:\\Program Files\\Git\\usr\\bin\\openssl.exe");

        byte[] signedBytes = File.ReadAllBytes(pdfFirmado);
        string text = Encoding.Latin1.GetString(signedBytes);
        var verif = PdfPadesService.VerificarPdfFirmado(pdfFirmado);
        long[] br = verif.ByteRange!;

        // Extraer bytes cubiertos por ByteRange y DER real de /Contents
        string dataFile = Path.Combine(tempDir, "byterange_data.bin");
        string cmsFile = Path.Combine(tempDir, "extracted_cms.der");
        using (var fs = File.Create(dataFile))
        {
            fs.Write(signedBytes, (int)br[0], (int)br[1]);
            fs.Write(signedBytes, (int)br[2], (int)br[3]);
        }
        var cm = Regex.Match(text, @"/Contents\s*<([0-9A-Fa-f\s]+)>");
        byte[] paddedCms = Convert.FromHexString(Regex.Replace(cm.Groups[1].Value, @"\s+", string.Empty));
        byte[] derCms = PdfPadesService.RecortarPaddingDer(paddedCms);
        File.WriteAllBytes(cmsFile, derCms);

        var psi = new ProcessStartInfo
        {
            FileName = opensslPath,
            Arguments = $"cms -verify -binary -noverify -inform DER -in \"{cmsFile}\" -content \"{dataFile}\" -out nul",
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
            CreateNoWindow = true
        };
        using var proc = Process.Start(psi)!;
        string stderr = proc.StandardError.ReadToEnd();
        proc.WaitForExit(10000);
        AssertEqual(0, proc.ExitCode, $"OpenSSL cms -verify falló (exit={proc.ExitCode}): {stderr}");
        AssertTrue(stderr.Contains("CMS Verification successful", StringComparison.OrdinalIgnoreCase), $"Salida OpenSSL inesperada: {stderr}");
    });

    RunTest("C2.3-19: Rechaza PDF alterado dentro del contenido firmado", () =>
    {
        string pdfAlterado = Path.Combine(tempDir, "alterado_contenido.pdf");
        byte[] b = File.ReadAllBytes(pdfFirmado);
        // Alterar 1 carácter visible del texto original dentro del rango [0..b1)
        int idx = Encoding.Latin1.GetString(b).IndexOf("PRUEBA TECNICA", StringComparison.Ordinal);
        AssertTrue(idx > 0, "Texto encontrado");
        b[idx] = (byte)'X';
        File.WriteAllBytes(pdfAlterado, b);

        var v = PdfPadesService.VerificarPdfFirmado(pdfAlterado);
        AssertEqual(EstadoVerificacionPades.INVALIDA, v.EstadoGlobal, "Debe ser INVALIDA");
        AssertTrue(!v.CorrespondenciaCmsConContenido && !v.FirmaCriptograficamenteValida, "Digest y firma inválidos");
    });

    RunTest("C2.3-20: Rechaza CMS adulterado dentro de /Contents", () =>
    {
        string pdfCmsRoto = Path.Combine(tempDir, "cms_adulterado.pdf");
        byte[] b = File.ReadAllBytes(pdfFirmado);
        var vOk = PdfPadesService.VerificarPdfFirmado(pdfFirmado);
        int posHex = (int)vOk.ByteRange![1] + 200; // dentro de <HEX...>
        b[posHex] = b[posHex] == (byte)'A' ? (byte)'B' : (byte)'A';
        File.WriteAllBytes(pdfCmsRoto, b);

        var v = PdfPadesService.VerificarPdfFirmado(pdfCmsRoto);
        AssertEqual(EstadoVerificacionPades.INVALIDA, v.EstadoGlobal, "CMS adulterado debe ser INVALIDA");
        AssertTrue(!v.FirmaCriptograficamenteValida, "Firma inválida");
    });

    RunTest("C2.3-21: Rechaza ByteRange manipulado o inconsistente", () =>
    {
        string pdfBrRoto = Path.Combine(tempDir, "byterange_incorrecto.pdf");
        string txt = Encoding.Latin1.GetString(File.ReadAllBytes(pdfFirmado));
        string manipulado = Regex.Replace(txt, @"/ByteRange\s*\[\s*0\s+(\d+)\s+(\d+)\s+(\d+)\s*\]", m =>
        {
            long b1 = long.Parse(m.Groups[1].Value) - 10;
            return $"/ByteRange [0 {b1} {m.Groups[2].Value} {m.Groups[3].Value}]";
        });
        File.WriteAllBytes(pdfBrRoto, Encoding.Latin1.GetBytes(manipulado));

        var v = PdfPadesService.VerificarPdfFirmado(pdfBrRoto);
        AssertEqual(EstadoVerificacionPades.INVALIDA, v.EstadoGlobal, "ByteRange manipulado debe ser INVALIDA");
        AssertTrue(!v.ByteRangeValidoYCubreRevision && !v.FirmaCriptograficamenteValida, "ByteRange rechazado");
    });

    RunTest("C2.3-22: Rechaza firmar PDF con certificado incompatible (autenticación/cifrado) sin crear salida", () =>
    {
        using var cAuth = CrearCertificadoSinteticoRsa("CN=AUTH ONLY", X509KeyUsageFlags.DigitalSignature, ahora.AddDays(-1), ahora.AddDays(30), CertificateSelectionService.OidEkuClientAuth);
        var clsAuth = CertificateSelectionService.ClasificarCertificado(cAuth, provSmartCardCsp, true, ahora, requerirTarjetaFisica: false);
        string rutaNoCreada = Path.Combine(tempDir, "no_debe_existir.pdf");

        var res = PdfPadesService.FirmarPdfConCertificado(cAuth, clsAuth, pdfOriginal, rutaNoCreada, (_, _, _) => true);
        AssertEqual(EstadoOperacionFirma.CERTIFICADO_INCORRECTO, res.EstadoOperacion, "Debe rechazar certificado incompatible");
        AssertTrue(!File.Exists(rutaNoCreada), "No debe generar archivo firmado");
    });

    RunTest("C2.3-23: Rechaza modificaciones posteriores no autorizadas anexadas tras la revisión firmada", () =>
    {
        string pdfPostMod = Path.Combine(tempDir, "modificacion_posterior.pdf");
        byte[] origSigned = File.ReadAllBytes(pdfFirmado);
        byte[] extra = Encoding.ASCII.GetBytes("\n% Modificacion posterior no autorizada\n99 0 obj\n<< /Fake true >>\nendobj\n%%EOF\n");
        byte[] combined = new byte[origSigned.Length + extra.Length];
        Buffer.BlockCopy(origSigned, 0, combined, 0, origSigned.Length);
        Buffer.BlockCopy(extra, 0, combined, origSigned.Length, extra.Length);
        File.WriteAllBytes(pdfPostMod, combined);

        var v = PdfPadesService.VerificarPdfFirmado(pdfPostMod);
        AssertEqual(EstadoVerificacionPades.INVALIDA, v.EstadoGlobal, "Modificación posterior debe ser INVALIDA");
        AssertTrue(v.ModificacionesPosterioresDetectadas && !v.ByteRangeValidoYCubreRevision && !v.FirmaCriptograficamenteValida, "Detecta modificación posterior");
    });

    RunTest("C2.3-24: Verificación honesta (sin simular OCSP/CRL/TSA ni IOFE) y rechazo de PDF solo visual sin /Sig", () =>
    {
        var vFirmado = PdfPadesService.VerificarPdfFirmado(pdfFirmado);
        AssertTrue(!vFirmado.RevocacionComprobada && !vFirmado.SelloTiempoConfiable, "No simula OCSP/CRL ni TSA");
        AssertTrue(vFirmado.EstadoIndeterminado && !vFirmado.ValidezInstitucionalOAcreditacionIofe, "Estado indeterminado y sin acreditación IOFE");

        // Un PDF sin /Type /Sig jamás es válido aunque tenga texto visual
        var vSinFirma = PdfPadesService.VerificarPdfFirmado(pdfOriginal);
        AssertEqual(EstadoVerificacionPades.INVALIDA, vSinFirma.EstadoGlobal, "PDF sin /Type /Sig debe ser INVALIDA");
        AssertTrue(!vSinFirma.EstructuraFirmaPdfValida && !vSinFirma.FirmaCriptograficamenteValida, "Apariencia visual no es firma");
    });

    RunTest("C2.3-25: Firma PDF con CMS superior a 8192 bytes (cadena extensa), reserva >=32768 bytes, ByteRange exacto y OpenSSL local PASS", () =>
    {
        // Generar cadena sintética de 10 certificados RSA-2048 adicionales para superar holgadamente 8192 bytes de CMS DER
        var extras = new List<X509Certificate2>();
        try
        {
            for (int i = 0; i < 10; i++)
            {
                extras.Add(CrearCertificadoSinteticoRsa($"CN=CA INTERMEDIA SINTETICA {i + 1}, O=PRUEBA C23", X509KeyUsageFlags.KeyCertSign, ahora.AddDays(-10), ahora.AddDays(365)));
            }

            var (capBin, capHex) = PdfPadesService.CalcularCapacidadReservaCms(certSintetico, extras);
            AssertTrue(capBin >= PdfPadesService.MinReservedCmsBinaryBytes, $"Reserva binaria debe ser >= 32768, obtenido {capBin}");
            AssertEqual(capBin * 2, capHex, "Longitud hexadecimal debe ser exactamente 2x la capacidad binaria");

            string pdfGrande = Path.Combine(tempDir, "firmado_cms_mayor_8192.pdf");
            var resGrande = PdfPadesService.FirmarPdfConCertificado(
                certSintetico,
                clsSintetico,
                pdfOriginal,
                pdfGrande,
                (_, _, _) => true,
                certificadosAdicionales: extras);

            AssertEqual(EstadoOperacionFirma.FIRMA_EXITOSA, resGrande.EstadoOperacion, $"Fallo firma CMS grande: {resGrande.Resumen}");
            AssertTrue(resGrande.TamanoCmsBytes > 8192, $"CMS debe superar 8192 bytes, obtenido {resGrande.TamanoCmsBytes}");
            AssertTrue(resGrande.PdfOriginalPreservadoIntegro, "PDF original preservado íntegro");
            AssertEqual(shaOriginal, Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(pdfOriginal))).ToLowerInvariant(), "SHA-256 original intacto");

            // Comprobar longitud hexadecimal exacta de /Contents y ByteRange coherente
            byte[] signedBytes = File.ReadAllBytes(pdfGrande);
            string text = Encoding.Latin1.GetString(signedBytes);
            var cm = Regex.Match(text, @"/Contents\s*<([0-9A-Fa-f]+)>");
            AssertTrue(cm.Success, "/Contents hex presente");
            AssertEqual(capHex, cm.Groups[1].Value.Length, "Capacidad hexadecimal reservada en /Contents");

            var verif = PdfPadesService.VerificarPdfFirmado(pdfGrande);
            AssertEqual(EstadoVerificacionPades.VALIDA_CRIPTOGRAFICAMENTE_INDETERMINADA_CONFIANZA, verif.EstadoGlobal, verif.Resumen);
            AssertTrue(verif.ByteRangeValidoYCubreRevision && !verif.ModificacionesPosterioresDetectadas && verif.FirmaCriptograficamenteValida, "ByteRange y firma válidos");

            // Contraste independiente con OpenSSL local sobre el CMS > 8192 bytes
            string opensslPath = @"C:\Program Files\Git\usr\bin\openssl.exe";
            long[] br = verif.ByteRange!;
            string dataFile = Path.Combine(tempDir, "byterange_grande.bin");
            string cmsFile = Path.Combine(tempDir, "cms_grande.der");
            using (var fs = File.Create(dataFile))
            {
                fs.Write(signedBytes, (int)br[0], (int)br[1]);
                fs.Write(signedBytes, (int)br[2], (int)br[3]);
            }
            byte[] derCms = PdfPadesService.RecortarPaddingDer(Convert.FromHexString(cm.Groups[1].Value));
            AssertEqual(resGrande.TamanoCmsBytes, derCms.Length, "CMS DER sin truncar");
            File.WriteAllBytes(cmsFile, derCms);

            var psi = new ProcessStartInfo
            {
                FileName = opensslPath,
                Arguments = $"cms -verify -binary -noverify -inform DER -in \"{cmsFile}\" -content \"{dataFile}\" -out nul",
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                UseShellExecute = false,
                CreateNoWindow = true
            };
            using var proc = Process.Start(psi)!;
            string stderr = proc.StandardError.ReadToEnd();
            proc.WaitForExit(10000);
            AssertEqual(0, proc.ExitCode, $"OpenSSL falló para CMS > 8192 bytes: {stderr}");
            AssertTrue(stderr.Contains("CMS Verification successful", StringComparison.OrdinalIgnoreCase), stderr);
        }
        finally
        {
            foreach (var c in extras) c.Dispose();
        }
    });

    RunTest("C2.3-26: Capacidad CMS insuficiente devuelve CMS_CAPACIDAD_INSUFICIENTE, preserva original y NO deja PDF inválido en disco", () =>
    {
        string rutaInvalida = Path.Combine(tempDir, "no_debe_crearse_capacidad_insuficiente.pdf");
        var res = PdfPadesService.FirmarPdfConCertificado(
            certSintetico,
            clsSintetico,
            pdfOriginal,
            rutaInvalida,
            (_, _, _) => true,
            capacidadBinariaOverrideBytes: 256);

        AssertEqual(EstadoOperacionFirma.ERROR_VERIFICACION, res.EstadoOperacion, "Debe devolver ERROR_VERIFICACION");
        AssertTrue(res.Resumen.Contains("CMS_CAPACIDAD_INSUFICIENTE", StringComparison.Ordinal), res.Resumen);
        AssertTrue(!File.Exists(rutaInvalida), "No debe existir ningún archivo de salida inválido en disco");
        AssertTrue(res.PdfOriginalPreservadoIntegro, "Original íntegro");
        AssertEqual(shaOriginal, Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(pdfOriginal))).ToLowerInvariant(), "SHA-256 original intacto");
    });

    RunTest("C2.3-27: Estimación dinámica amplía la reserva por encima de 32768 bytes si la cadena excede el umbral base", () =>
    {
        var muchosCerts = new List<X509Certificate2>();
        try
        {
            for (int i = 0; i < 16; i++)
            {
                muchosCerts.Add(CrearCertificadoSinteticoRsa($"CN=CA EXTRA {i + 1}", X509KeyUsageFlags.KeyCertSign, ahora.AddDays(-1), ahora.AddDays(30)));
            }
            var (capBin, capHex) = PdfPadesService.CalcularCapacidadReservaCms(certSintetico, muchosCerts);
            AssertTrue(capBin > PdfPadesService.MinReservedCmsBinaryBytes, $"Se esperaba ampliación > 32768 bytes, obtenido {capBin}");
            AssertEqual(capBin * 2, capHex, "Hex == 2x binario");
        }
        finally
        {
            foreach (var c in muchosCerts) c.Dispose();
        }
    });

    // ==================== 4 PRUEBAS NUEVAS C2.4 (PROTOCOLO sigd-signer:// Y PDF DOCUCORE) ====================

    RunTest("C2.4-28: Valida URI sigd-signer:// para localhost HTTP autorizado y HTTPS hosting", () =>
    {
        var cfg = SigdWebProtocolHandler.CargarConfiguracion();
        string docGuid = Guid.NewGuid().ToString();

        var (reqLocal, errLocal) = SigdWebProtocolHandler.ParsearYValidarUri(
            $"sigd-signer://sign?server=http%3A%2F%2F127.0.0.1%3A3008&session=ses_abc&token=tok_123&doc={docGuid}", cfg);
        AssertTrue(reqLocal is not null && errLocal is null, $"Localhost válido falló: {errLocal}");
        AssertEqual("http://127.0.0.1:3008/", reqLocal!.ServerOrigin.ToString(), "Origin local");

        var (reqHttps, errHttps) = SigdWebProtocolHandler.ParsearYValidarUri(
            $"sigd-signer://sign?server=https%3A%2F%2Fsigd.iestp-suiza.edu.pe&session=ses_abc&token=tok_123&doc={docGuid}", cfg);
        AssertTrue(reqHttps is not null && errHttps is null, $"HTTPS hosting válido falló: {errHttps}");
    });

    RunTest("C2.4-29: Rechaza servidores no autorizados, HTTP remoto, rutas arbitrarias y esquemas ajenos", () =>
    {
        var cfg = SigdWebProtocolHandler.CargarConfiguracion();
        string docGuid = Guid.NewGuid().ToString();

        // Servidor no listado
        var (r1, e1) = SigdWebProtocolHandler.ParsearYValidarUri(
            $"sigd-signer://sign?server=https%3A%2F%2Fatacante.example.com&session=s&token=t&doc={docGuid}", cfg);
        AssertTrue(r1 is null && e1 is not null, "Debe rechazar servidor no autorizado");

        // HTTP remoto no permitido
        var (r2, e2) = SigdWebProtocolHandler.ParsearYValidarUri(
            $"sigd-signer://sign?server=http%3A%2F%2Fsigd.iestp-suiza.edu.pe&session=s&token=t&doc={docGuid}", cfg);
        AssertTrue(r2 is null && e2 is not null, "Debe rechazar HTTP remoto");

        // Ruta o archivo arbitrario en server
        var (r3, e3) = SigdWebProtocolHandler.ParsearYValidarUri(
            $"sigd-signer://sign?server=http%3A%2F%2F127.0.0.1%3A3008%2Fevil&session=s&token=t&doc={docGuid}", cfg);
        AssertTrue(r3 is null && e3 is not null, "Debe rechazar rutas arbitrarias");

        // Esquema distinto (refirma://)
        var (r4, e4) = SigdWebProtocolHandler.ParsearYValidarUri(
            $"refirma://sign?server=http%3A%2F%2F127.0.0.1%3A3008&session=s&token=t&doc={docGuid}", cfg);
        AssertTrue(r4 is null && e4 is not null, "Debe rechazar esquemas distintos a sigd-signer://");
    });

    RunTest("C2.4-30: Escáner balanceado soporta diccionarios PDF anidados estilo pdf-lib (DocuCore)", () =>
    {
        // Simula estructura PDF estilo pdf-lib con /Resources anidado << /Font << ... >> /XObject << ... >> >> y multi-línea
        string pdfLibStyle =
            "%PDF-1.7\n" +
            "1 0 obj\n<<\n/Type /Catalog\n/Pages 2 0 R\n>>\nendobj\n" +
            "2 0 obj\n<<\n/Type /Pages\n/Kids [ 3 0 R ]\n/Count 1\n>>\nendobj\n" +
            "3 0 obj\n<<\n/Type /Page\n/Parent 2 0 R\n/MediaBox [ 0 0 595.28 841.89 ]\n/Resources <<\n/Font << /F1 4 0 R >>\n/XObject << /Im1 5 0 R >>\n>>\n/Contents 6 0 R\n>>\nendobj\n" +
            "4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n" +
            "5 0 obj\n<< /Type /XObject /Subtype /Form /BBox [0 0 10 10] /Length 0 >>\nstream\nendstream\nendobj\n" +
            "6 0 obj\n<< /Length 2 >>\nstream\nq\nendstream\nendobj\n";

        var sb = new StringBuilder(pdfLibStyle);
        long xref = Encoding.Latin1.GetByteCount(sb.ToString());
        sb.Append("xref\n0 7\n0000000000 65535 f \n0000000009 00000 n \n0000000059 00000 n \n0000000119 00000 n \n0000000270 00000 n \n0000000338 00000 n \n0000000426 00000 n \n");
        sb.Append($"trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n");

        string docCoreIn = Path.Combine(tempDir, "docucore_pdflib_style.pdf");
        string docCoreOut = Path.Combine(tempDir, "docucore_pdflib_firmado.pdf");
        byte[] origDocCore = Encoding.Latin1.GetBytes(sb.ToString());
        File.WriteAllBytes(docCoreIn, origDocCore);

        var signRes = PdfPadesService.FirmarPdfConCertificado(certSintetico, clsSintetico, docCoreIn, docCoreOut, (_, _, _) => true);
        AssertEqual(EstadoOperacionFirma.FIRMA_EXITOSA, signRes.EstadoOperacion, $"Fallo PDF estilo pdf-lib: {signRes.Resumen}");
        AssertTrue(File.ReadAllBytes(docCoreOut).AsSpan(0, origDocCore.Length).SequenceEqual(origDocCore), "Preserva prefijo original DocuCore bit a bit");
        var v = PdfPadesService.VerificarPdfFirmado(docCoreOut);
        AssertTrue(v.FirmaCriptograficamenteValida && v.ByteRangeValidoYCubreRevision && !v.ModificacionesPosterioresDetectadas, v.Resumen);
    });

    RunTest("C2.4-31: Dos firmas PAdES secuenciales incrementales preservan la primera firma y ambos campos /AcroForm /Fields", () =>
    {
        string basePdf = Path.Combine(tempDir, "multi_base.pdf");
        string firma1Pdf = Path.Combine(tempDir, "multi_firma1.pdf");
        string firma2Pdf = Path.Combine(tempDir, "multi_firma2.pdf");
        File.WriteAllBytes(basePdf, SyntheticPdfGenerator.GenerarPdfSinteticoPruebaC23("MEM-2099-DG-0001 MULTIFIRMA"));

        using var rsa2 = RSA.Create(2048);
        var req2 = new CertificateRequest("CN=FIRMANTE SECUNDARIO DEMO, SERIALNUMBER=PNOPE-22222222, C=PE", rsa2, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
        req2.CertificateExtensions.Add(new X509KeyUsageExtension(X509KeyUsageFlags.NonRepudiation, critical: true));
        using var cert2 = req2.CreateSelfSigned(DateTimeOffset.UtcNow.AddDays(-1), DateTimeOffset.UtcNow.AddYears(1));
        var cls2 = clsSintetico with { Sujeto = cert2.Subject, HuellaSha1 = cert2.Thumbprint };

        var r1 = PdfPadesService.FirmarPdfConCertificado(certSintetico, clsSintetico, basePdf, firma1Pdf, (_, _, _) => true);
        AssertEqual(EstadoOperacionFirma.FIRMA_EXITOSA, r1.EstadoOperacion, $"Firma 1 falló: {r1.Resumen}");

        var r2 = PdfPadesService.FirmarPdfConCertificado(cert2, cls2, firma1Pdf, firma2Pdf, (_, _, _) => true);
        AssertEqual(EstadoOperacionFirma.FIRMA_EXITOSA, r2.EstadoOperacion, $"Firma 2 falló: {r2.Resumen}");

        byte[] bytes1 = File.ReadAllBytes(firma1Pdf);
        byte[] bytes2 = File.ReadAllBytes(firma2Pdf);
        AssertTrue(bytes2.Length > bytes1.Length && bytes2.AsSpan(0, bytes1.Length).SequenceEqual(bytes1), "Firma 2 debe preservar intacta bit-a-bit la revisión de Firma 1");

        string pdfText2 = Encoding.Latin1.GetString(bytes2);
        AssertTrue(pdfText2.Contains("/T (SIGD_Firma_1)") && pdfText2.Contains("/T (SIGD_Firma_2)"), "Debe conservar nombres únicos SIGD_Firma_1 y SIGD_Firma_2");
        var acroMatches = System.Text.RegularExpressions.Regex.Matches(pdfText2, @"/AcroForm\s*<<\s*/Fields\s*\[([^\]]+)\]");
        AssertTrue(acroMatches.Count > 0, "Debe contener /AcroForm /Fields");
        string ultimoFields = acroMatches[^1].Groups[1].Value;
        AssertTrue(System.Text.RegularExpressions.Regex.Matches(ultimoFields, @"\d+\s+0\s+R").Count == 2, $"El último /AcroForm /Fields debe listar 2 widgets (encontrado: {ultimoFields})");

        var v1 = PdfPadesService.VerificarPdfFirmado(firma1Pdf);
        var v2 = PdfPadesService.VerificarPdfFirmado(firma2Pdf);
        AssertTrue(v1.FirmaCriptograficamenteValida && v2.FirmaCriptograficamenteValida && !v2.ModificacionesPosterioresDetectadas, "Ambas revisiones deben verificar válidas");
    });

    // ==================== 5 PRUEBAS PUNTO D (DG7 + APARIENCIA VISUAL) ====================

    RunTest("D-32: Parser EF.CardAccess (PACE BrainpoolP256r1), TLV EF.DG7 (0x67/0x5F43) y decodificador en memoria (BMP/JP2)", () =>
    {
        // Bytes reales públicos de EF.CardAccess del DNIe peruano (id-PACE-ECDH-GM-3DES-CBC-CBC, v2, paramId=13)
        byte[] cardAccessReal = Convert.FromHexString("31143012060A04007F0007020204020102010202010D");
        string? parsedPace = Dg7ImageDecoder.ParsearEfCardAccess(cardAccessReal);
        AssertTrue(parsedPace is not null && parsedPace.Contains("id-PACE-ECDH-GM-3DES-CBC-CBC", StringComparison.Ordinal) && parsedPace.Contains("BrainpoolP256r1", StringComparison.Ordinal),
            $"EF.CardAccess mal parseado: {parsedPace}");

        // Construir BMP 24-bit sintético mínimo 4x2 en memoria y envolverlo en TLV ICAO 9303 EF.DG7 (0x67 -> 0x02 + 0x5F43)
        byte[] bmpSintetico = CrearBmp24Sintetico(4, 2);
        using var tlvMs = new MemoryStream();
        byte[] inner5f43 = [0x5F, 0x43, (byte)bmpSintetico.Length, .. bmpSintetico];
        byte[] inner02 = [0x02, 0x01, 0x01];
        tlvMs.WriteByte(0x67);
        tlvMs.WriteByte((byte)(inner02.Length + inner5f43.Length));
        tlvMs.Write(inner02);
        tlvMs.Write(inner5f43);

        var (extraida, errTlv) = Dg7ImageDecoder.ExtraerImagenDesdeTlvDg7(tlvMs.ToArray());
        AssertTrue(extraida is not null && errTlv is null && extraida.SequenceEqual(bmpSintetico), $"Error extrayendo TLV DG7: {errTlv}");

        using var decoded = Dg7ImageDecoder.DecodificarImagenEnMemoria(extraida).Image;
        AssertTrue(decoded is not null && decoded.AnchoPx == 4 && decoded.AltoPx == 2 && decoded.DatosPdf.Length == 4 * 2 * 3, "BMP 4x2 decodificado a RGB24 en memoria");

        // Verificar detección honesta de JPEG2000 sin inventar decodificación
        byte[] jp2Header = [0x00, 0x00, 0x00, 0x0C, 0x6A, 0x50, 0x20, 0x20, 0x0D, 0x0A, 0x87, 0x0A];
        var (jp2Img, jp2Err) = Dg7ImageDecoder.DecodificarImagenEnMemoria(jp2Header);
        AssertTrue(jp2Img is null && jp2Err is not null && jp2Err.Contains("JP2", StringComparison.OrdinalIgnoreCase), $"Debe reportar JP2 no soportado: {jp2Err}");
    });

    RunTest("D-33: Apariencia PAdES con imagen DG7 en memoria queda cubierta criptográficamente por ByteRange (alterar imagen invalida firma)", () =>
    {
        string pdfConRubrica = Path.Combine(tempDir, "firmado_con_rubrica_dg7.pdf");
        byte[] bmpSintetico = CrearBmp24Sintetico(16, 8);
        using var imgMem = Dg7ImageDecoder.DecodificarImagenEnMemoria(bmpSintetico).Image!;

        var signRes = PdfPadesService.FirmarPdfConCertificado(
            certSintetico,
            clsSintetico,
            pdfOriginal,
            pdfConRubrica,
            (_, _, _) => true,
            imagenRubricaDg7: imgMem,
            detalleDg7: "Prueba unitaria con rúbrica sintética en memoria");

        AssertEqual(EstadoOperacionFirma.FIRMA_EXITOSA, signRes.EstadoOperacion, $"Fallo firma con rúbrica: {signRes.Resumen}");
        AssertTrue(signRes.AccesoDg7Realizado && signRes.ModoAparienciaVisual == "RUBRICA_DG7_Y_CERTIFICADO", "Debe reportar modo RUBRICA_DG7_Y_CERTIFICADO");

        byte[] signedBytes = File.ReadAllBytes(pdfConRubrica);
        string pdfText = Encoding.Latin1.GetString(signedBytes);
        AssertTrue(pdfText.Contains("/Subtype /Image", StringComparison.Ordinal) && pdfText.Contains("/ImSig Do", StringComparison.Ordinal), "Debe incrustar Image XObject /ImSig en apariencia /AP /N");

        var verifOk = PdfPadesService.VerificarPdfFirmadoBytes(signedBytes, pdfConRubrica);
        AssertTrue(verifOk.FirmaCriptograficamenteValida && verifOk.ByteRangeValidoYCubreRevision && !verifOk.ModificacionesPosterioresDetectadas, "PDF con rúbrica DG7 debe verificar válido");

        // Alterar 1 byte dentro del stream de la imagen (/Subtype /Image ... stream\n...) debe invalidar la firma criptográfica
        int imgMarkerIdx = pdfText.IndexOf("/Subtype /Image", StringComparison.Ordinal);
        int imgStreamIdx = pdfText.IndexOf("stream\n", imgMarkerIdx, StringComparison.Ordinal) + "stream\n".Length;
        byte[] tampered = (byte[])signedBytes.Clone();
        tampered[imgStreamIdx] ^= 0xFF;
        var verifTampered = PdfPadesService.VerificarPdfFirmadoBytes(tampered, pdfConRubrica);
        AssertTrue(!verifTampered.FirmaCriptograficamenteValida, "Alterar la apariencia visual/rúbrica debe invalidar la firma PAdES");
    });

    RunTest("D-34: Apariencia institucional refinada: Insignia oficial IESTP Suiza, nombre limpio G+SN, DNI, Motivo dinámico, hora Perú -05:00 y sin recuadro azul ni tecnicismos", () =>
    {
        using var certReniecLike = CrearCertificadoSinteticoRsa(
            "CN=PEÑA TORRES DEMO PRUEBA FIR 00000001 hard, G=DEMO PRUEBA, SN=PEÑA TORRES, SERIALNUMBER=PNOPE-00000001, C=PE",
            X509KeyUsageFlags.NonRepudiation,
            ahora.AddDays(-1),
            ahora.AddDays(30));
        string nombreVisible = PdfPadesService.ExtraerNombreVisibleTitular(certReniecLike);
        AssertEqual("DEMO PRUEBA PEÑA TORRES", nombreVisible, "Nombre completo desde G+SN sin sufijo técnico");
        AssertEqual("00000001", PdfPadesService.ExtraerDniTitular(certReniecLike), "DNI extraído dinámicamente desde SERIALNUMBER preservando ceros iniciales");

        string escaped = PdfPadesService.EscaparPdfWinAnsi("PEÑA TORRES - Aprobación");
        AssertTrue(escaped.Contains(@"\321", StringComparison.Ordinal) && escaped.Contains(@"\363", StringComparison.Ordinal), $"WinAnsi octales esperados en: {escaped}");

        var clsR = CertificateSelectionService.ClasificarCertificado(certReniecLike, provSmartCardCsp, true, ahora, requerirTarjetaFisica: false);
        string pdfInst = Path.Combine(tempDir, "firmado_institucional_suiza.pdf");
        var resInst = PdfPadesService.FirmarPdfConCertificado(certReniecLike, clsR, pdfOriginal, pdfInst, (_, _, _) => true,
            motivoFirma: "Autor del documento");
        AssertEqual(EstadoOperacionFirma.FIRMA_EXITOSA, resInst.EstadoOperacion, resInst.Resumen);
        AssertTrue(!resInst.AccesoDg7Realizado && resInst.ModoAparienciaVisual == "INSTITUCIONAL_INSIGNIA_SUIZA", $"Modo esperado INSTITUCIONAL_INSIGNIA_SUIZA, obtenido {resInst.ModoAparienciaVisual}");

        byte[] bytesInst = File.ReadAllBytes(pdfInst);
        string txt = Encoding.Latin1.GetString(bytesInst);
        // Debe incluir Insignia Oficial IESTP «Suiza» embebida (/ImInsignia), FIRMA DIGITAL y WinAnsiEncoding
        AssertTrue(txt.Contains("/ImInsignia Do", StringComparison.Ordinal) && txt.Contains("/Filter /FlateDecode", StringComparison.Ordinal), "Debe incrustar Insignia Oficial IESTP Suiza con FlateDecode");
        AssertTrue(txt.Contains("(FIRMA) Tj", StringComparison.Ordinal) && txt.Contains("(DIGITAL) Tj", StringComparison.Ordinal) && txt.Contains("(IESTP SUIZA) Tj", StringComparison.Ordinal), "Debe mostrar FIRMA DIGITAL IESTP SUIZA junto a la insignia");
        AssertTrue(txt.Contains("/Encoding /WinAnsiEncoding", StringComparison.Ordinal), "Debe declarar WinAnsiEncoding");
        AssertTrue(txt.Contains("(Firmado digitalmente por:) Tj", StringComparison.Ordinal), "Encabezado Firmado digitalmente por:");
        AssertTrue(txt.Contains(@"DEMO PRUEBA PE\321A TORRES", StringComparison.Ordinal), "Nombre completo con Ñ escapada en WinAnsi");
        AssertTrue(txt.Contains("(DNI: 00000001) Tj", StringComparison.Ordinal), "DNI dinámico del certificado");
        AssertTrue(txt.Contains("(Motivo: Autor del documento) Tj", StringComparison.Ordinal), "Motivo dinámico");
        AssertTrue(Regex.IsMatch(txt, @"\(Fecha: \d{2}/\d{2}/\d{4} \d{2}:\d{2}:\d{2} -05:00\) Tj"), "Fecha visual en horario de Perú dd/MM/yyyy HH:mm:ss -05:00");
        AssertTrue(Regex.IsMatch(txt, @"/M \(D:\d{14}Z\)"), "Fecha interna criptográfica /M conservada en UTC");
        // Sin fondo azul, sin sufijos FIR/hard, sin términos técnicos ni PRUEBA TECNICA dentro del bloque visual
        int apIdx = txt.IndexOf("(Firmado digitalmente por:)", StringComparison.Ordinal);
        int apEnd = txt.IndexOf("endstream", apIdx, StringComparison.Ordinal);
        string apBlock = txt.Substring(apIdx, apEnd - apIdx);
        AssertTrue(!txt.Contains("0.97 0.98 1.00 rg", StringComparison.Ordinal) && !txt.Contains("0.96 0.98 1.00 rg", StringComparison.Ordinal), "Sin fondo azul/celeste");
        AssertTrue(!apBlock.Contains("FIR 00000001 hard", StringComparison.Ordinal), "No debe mostrar sufijo técnico FIR/hard");
        AssertTrue(!apBlock.Contains("PAdES", StringComparison.OrdinalIgnoreCase) && !apBlock.Contains("ETSI.CAdES", StringComparison.OrdinalIgnoreCase), "Sin términos técnicos en el bloque visual");
        AssertTrue(!apBlock.Contains("PRUEBA TECNICA", StringComparison.OrdinalIgnoreCase) && !apBlock.Contains("UTC", StringComparison.OrdinalIgnoreCase), "Sin PRUEBA TECNICA ni UTC dentro del bloque visual");

        // Verificar protección criptográfica del Escudo embebido (alterar 1 byte del stream del escudo invalida firma)
        int escMarker = txt.IndexOf("/Subtype /Image", StringComparison.Ordinal);
        int escStream = txt.IndexOf("stream\n", escMarker, StringComparison.Ordinal) + "stream\n".Length;
        byte[] tamperedEsc = (byte[])bytesInst.Clone();
        tamperedEsc[escStream] ^= 0xFF;
        AssertTrue(!PdfPadesService.VerificarPdfFirmadoBytes(tamperedEsc, pdfInst).FirmaCriptograficamenteValida, "Alterar el emblema debe invalidar la firma PAdES");
    });

    RunTest("D-35: Sin superposición con pie de página ni bloque QR/CVD (ry1 >= 164) y espacios independientes para 3 firmas múltiples preservando anteriores", () =>
    {
        var r1 = PdfPadesService.CalcularRectanguloFirma(1);
        var r2 = PdfPadesService.CalcularRectanguloFirma(2);
        var r3 = PdfPadesService.CalcularRectanguloFirma(3);

        // Pie DocuCore <= 97 pt y bloque QR/CVD ocupa y=102..154 pt -> todos los sellos deben iniciar >= 164 pt
        AssertTrue(r1.Ry1 >= 164 && r2.Ry1 >= 164 && r3.Ry1 >= 164, $"Superposición con bloque QR/CVD o pie: r1={r1}, r2={r2}, r3={r3}");
        // Firma 1 y 2 no se solapan horizontalmente; Firma 3 queda estrictamente sobre Firma 1
        AssertTrue(r1.Rx2 < r2.Rx1, $"Firma 1 y 2 se solapan: r1={r1}, r2={r2}");
        AssertTrue(r3.Ry1 > r1.Ry2, $"Firma 3 y 1 se solapan verticalmente: r1={r1}, r3={r3}");

        // Ejecutar 3 firmas secuenciales reales con motivos distintos y verificar preservación bit-a-bit de todas las anteriores
        string f1 = Path.Combine(tempDir, "tri_1.pdf");
        string f2 = Path.Combine(tempDir, "tri_2.pdf");
        string f3 = Path.Combine(tempDir, "tri_3.pdf");
        AssertEqual(EstadoOperacionFirma.FIRMA_EXITOSA, PdfPadesService.FirmarPdfConCertificado(certSintetico, clsSintetico, pdfOriginal, f1, (_, _, _) => true, motivoFirma: "Autor del documento").EstadoOperacion, "F1");
        AssertEqual(EstadoOperacionFirma.FIRMA_EXITOSA, PdfPadesService.FirmarPdfConCertificado(certSintetico, clsSintetico, f1, f2, (_, _, _) => true, motivoFirma: "Conformidad del documento").EstadoOperacion, "F2");
        AssertEqual(EstadoOperacionFirma.FIRMA_EXITOSA, PdfPadesService.FirmarPdfConCertificado(certSintetico, clsSintetico, f2, f3, (_, _, _) => true, motivoFirma: "Aprobación del documento").EstadoOperacion, "F3");

        byte[] b1 = File.ReadAllBytes(f1), b2 = File.ReadAllBytes(f2), b3 = File.ReadAllBytes(f3);
        AssertTrue(b2.AsSpan(0, b1.Length).SequenceEqual(b1) && b3.AsSpan(0, b2.Length).SequenceEqual(b2), "Preservación incremental bit-a-bit en 3 firmas");
        string txt3 = Encoding.Latin1.GetString(b3);
        AssertTrue(txt3.Contains("/T (SIGD_Firma_1)") && txt3.Contains("/T (SIGD_Firma_2)") && txt3.Contains("/T (SIGD_Firma_3)"), "3 widgets independientes");
        AssertTrue(txt3.Contains("(Motivo: Autor del documento) Tj") && txt3.Contains("(Motivo: Conformidad del documento) Tj") && txt3.Contains(@"(Motivo: Aprobaci\363n del documento) Tj"), "Motivos diferenciados por firmante");
        AssertTrue(PdfPadesService.VerificarPdfFirmado(f3).FirmaCriptograficamenteValida, "3ra firma válida");
    });

    RunTest("D-37: Documento multipágina ubica el sello en la última página y preserva integridad PAdES", () =>
    {
        // PDF válido de 2 páginas con tabla xref clásica
        string p2 =
            "%PDF-1.4\n" +
            "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n" +
            "2 0 obj\n<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>\nendobj\n" +
            "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Contents 5 0 R >>\nendobj\n" +
            "4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Contents 6 0 R >>\nendobj\n" +
            "5 0 obj\n<< /Length 2 >>\nstream\nq\nendstream\nendobj\n" +
            "6 0 obj\n<< /Length 2 >>\nstream\nq\nendstream\nendobj\n";
        var sb = new StringBuilder(p2);
        long xref = Encoding.Latin1.GetByteCount(sb.ToString());
        sb.Append("xref\n0 7\n0000000000 65535 f \n0000000009 00000 n \n0000000058 00000 n \n0000000117 00000 n \n0000000208 00000 n \n0000000299 00000 n \n0000000349 00000 n \n");
        sb.Append($"trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n");

        string mpIn = Path.Combine(tempDir, "multipage_2p.pdf");
        string mpOut = Path.Combine(tempDir, "multipage_2p_firmado.pdf");
        File.WriteAllBytes(mpIn, Encoding.Latin1.GetBytes(sb.ToString()));

        var r = PdfPadesService.FirmarPdfConCertificado(certSintetico, clsSintetico, mpIn, mpOut, (_, _, _) => true);
        AssertEqual(EstadoOperacionFirma.FIRMA_EXITOSA, r.EstadoOperacion, r.Resumen);
        string signedTxt = Encoding.Latin1.GetString(File.ReadAllBytes(mpOut));
        AssertTrue(signedTxt.Contains("/P 4 0 R", StringComparison.Ordinal), "La firma en PDF de 2 páginas debe ubicarse en la última página (4 0 obj)");
        AssertTrue(PdfPadesService.VerificarPdfFirmado(mpOut).FirmaCriptograficamenteValida, "PDF multipágina debe verificar válido");
    });

    RunTest("D-36: Diagnóstico real DnieDg7Service en host local sin PIN ni persistencia en disco", () =>
    {
        var svc = new DnieDg7Service(new PcscReaderService());
        using var res = svc.ConsultarYLeerDg7(consentimientoTitular: false);
        AssertTrue(!res.Reporte.PinAccedido && !res.Reporte.ImagenAlmacenadaEnDisco, "Nunca accede a PIN ni guarda imagen biométrica en disco");
        AssertTrue(res.Reporte.ModoAparienciaRecomendado is "TEXTUAL_CERTIFICADO" or "RUBRICA_DG7_Y_CERTIFICADO", "Modo apariencia válido");
    });

    RunTest("D-38: Coordinación dinámica SIGD_SIG_TOP_Y con A4GeneratorService sin solapamiento para 1, 2 y 3 firmas", () =>
    {
        var (topY, minY) = PdfPadesService.ExtraerLayoutFirmaDesdePdf("/Keywords (SIGD_SIG_TOP_Y=390 SIGD_SIG_MIN_Y=164 SIGD_SIG_COUNT=3)");
        AssertEqual(390, topY, "topY extraído");
        AssertEqual(164, minY, "minY extraído");

        var a1 = PdfPadesService.CalcularRectanguloFirma(1, sigTopY: topY, sigMinY: minY);
        var a2 = PdfPadesService.CalcularRectanguloFirma(2, sigTopY: topY, sigMinY: minY);
        var a3 = PdfPadesService.CalcularRectanguloFirma(3, sigTopY: topY, sigMinY: minY);

        AssertEqual(390, a1.Ry2, "Firma 1 anclada bajo cierre");
        AssertEqual(320, a1.Ry1, "Firma 1 altura 70 pt");
        AssertEqual(a1.Ry1, a2.Ry1, "Firma 2 misma fila que Firma 1");
        AssertTrue(a1.Rx2 < a2.Rx1, "Sin solape horizontal entre Firma 1 y 2");
        AssertEqual(310, a3.Ry2, "Firma 3 debajo de fila 1 con separación de 10 pt");
        AssertTrue(a3.Ry1 >= 164, "Firma 3 respeta zona QR/CVD y pie (>= 164 pt)");
    });

    // ==================== 7 PRUEBAS MULTI-DNIe (v2.0.0) ====================

    RunTest("M-39: Catálogo Multi-DNIe clasifica DNIe 1.0, 2.0 (IDEMIA/Gemalto), 3.0 ChipDoc y rechaza ATR desconocido", () =>
    {
        var p1 = DnieCardProfileCatalog.ClasificarPorAtr("3B7F94000080318065B0850300EF120FFE829000");
        AssertTrue(p1.EsDniePeruanoReconocido && p1.Generacion == GeneracionDnie.DNIE_1_0, $"DNIe 1.0 esperado: {p1}");

        var p2 = DnieCardProfileCatalog.ClasificarPorAtr("3BD518008131FE7D8073C8211366050363510002");
        AssertTrue(p2.EsDniePeruanoReconocido && p2.Generacion == GeneracionDnie.DNIE_2_0, $"DNIe 2.0 IDEMIA esperado: {p2}");

        var p3 = DnieCardProfileCatalog.ClasificarPorAtr("3BD518008131FE7D8073C82110F40001");
        AssertTrue(p3.EsDniePeruanoReconocido && p3.Generacion == GeneracionDnie.DNIE_3_0, $"DNIe 3.0 ChipDoc esperado: {p3}");

        var pNo = DnieCardProfileCatalog.ClasificarPorAtr("3B001122334455");
        AssertTrue(!pNo.EsDniePeruanoReconocido && pNo.Generacion == GeneracionDnie.TARJETA_NO_COMPATIBLE, "ATR desconocido no debe asumirse compatible");
    });

    RunTest("M-40: X509IdentityParser preserva ceros iniciales en DNI, limpia sufijos técnicos y detecta CA", () =>
    {
        using var certCero = CrearCertificadoSinteticoRsa(
            "CN=QUISPE RAMOS ANA MARIA FIR 00123456 hard, G=ANA MARIA, SN=QUISPE RAMOS, SERIALNUMBER=PNOPE-00123456, C=PE",
            X509KeyUsageFlags.NonRepudiation,
            ahora.AddDays(-1),
            ahora.AddDays(30));
        var id = X509IdentityParser.ExtraerIdentidad(certCero);
        AssertEqual("00123456", id.Dni, "Debe preservar exactamente los ceros iniciales del DNI");
        AssertEqual("****3456", id.DniEnmascarado, "DNI enmascarado esperado");
        AssertEqual("ANA MARIA QUISPE RAMOS", id.NombreCompleto, "Nombre completo limpio sin FIR/hard");
        AssertTrue(!id.EsAutoridadCertificacion, "No es CA");
    });

    RunTest("M-41: Validador ASN.1 DER detecta certificados truncados o malformados y acepta DER completo", () =>
    {
        byte[] der = certSintetico.RawData;
        var ok = X509IdentityParser.ValidarLongitudDerCertificado(der);
        AssertTrue(ok.Valido && ok.LongitudExactaDer == der.Length, $"DER completo debe validar ({ok.MotivoError})");

        byte[] truncado = der[..(der.Length - 20)];
        var failTrunc = X509IdentityParser.ValidarLongitudDerCertificado(truncado);
        AssertTrue(!failTrunc.Valido && failTrunc.LongitudExactaDer == der.Length, "Certificado DER truncado debe ser rechazado");

        var failTag = X509IdentityParser.ValidarLongitudDerCertificado(new byte[] { 0x31, 0x05, 0x01, 0x02, 0x03, 0x04, 0x05 });
        AssertTrue(!failTag.Valido, "Etiqueta ASN.1 no-SEQUENCE debe ser rechazada");
    });

    RunTest("M-42: Invalidación dinámica de caché al cambiar de DNIe A a DNIe B sin reiniciar SIGD", () =>
    {
        using var certA = CrearCertificadoSinteticoRsa("CN=TITULAR A, SERIALNUMBER=PNOPE-11111111, C=PE", X509KeyUsageFlags.NonRepudiation, ahora.AddDays(-1), ahora.AddDays(30));
        using var certB = CrearCertificadoSinteticoRsa("CN=TITULAR B, SERIALNUMBER=PNOPE-22222222, C=PE", X509KeyUsageFlags.NonRepudiation, ahora.AddDays(-1), ahora.AddDays(30));
        var huellasTarjetaActualB = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { certB.Thumbprint };

        var clsA = CertificateSelectionService.ClasificarCertificado(certA, provSmartCardCsp, true, ahora, requerirTarjetaFisica: true, huellasPresentesEnTarjetaFisica: huellasTarjetaActualB);
        var clsB = CertificateSelectionService.ClasificarCertificado(certB, provSmartCardCsp, true, ahora, requerirTarjetaFisica: true, huellasPresentesEnTarjetaFisica: huellasTarjetaActualB);

        AssertTrue(!clsA.AptoParaFirmaDocumental && clsA.PosibleCacheSinTarjeta && !clsA.CorrespondeATarjetaFisicaInsertada, "Certificado cacheado de DNIe A debe invalidarse al insertar DNIe B");
        AssertTrue(clsB.AptoParaFirmaDocumental && clsB.CorrespondeATarjetaFisicaInsertada && clsB.ValidadoContraTarjetaFisicaPorHuella, "Certificado del DNIe B insertado debe aceptarse");
    });

    RunTest("M-43: Rechaza certificado de Autoridad Certificadora (CA=true) aunque tenga NonRepudiation", () =>
    {
        using var rsaCa = RSA.Create(2048);
        var reqCa = new CertificateRequest("CN=AUTORIDAD CERTIFICADORA PRUEBA, O=RENIEC, C=PE", rsaCa, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
        reqCa.CertificateExtensions.Add(new X509BasicConstraintsExtension(certificateAuthority: true, hasPathLengthConstraint: false, pathLengthConstraint: 0, critical: true));
        reqCa.CertificateExtensions.Add(new X509KeyUsageExtension(X509KeyUsageFlags.NonRepudiation | X509KeyUsageFlags.KeyCertSign, true));
        using var certCa = reqCa.CreateSelfSigned(ahora.AddDays(-1), ahora.AddDays(30));

        var clsCa = CertificateSelectionService.ClasificarCertificado(certCa, provSmartCardCsp, true, ahora, requerirTarjetaFisica: false);
        AssertTrue(!clsCa.AptoParaFirmaDocumental && clsCa.EsCertificadoAutoridadCa, "Un certificado CA jamás debe aceptarse para firma de titular");
    });

    RunTest("M-44: Diferenciación exacta de errores SCARD/CNG (PIN incorrecto, bloqueado, tarjeta cambiada, cancelada)", () =>
    {
        AssertEqual(EstadoOperacionFirma.PIN_INCORRECTO, NativeCryptographicSignService.ClasificarExcepcionCriptografica(new CryptographicException(unchecked((int)0x8010006B))), "SCARD_W_WRONG_CHV");
        AssertEqual(EstadoOperacionFirma.PIN_BLOQUEADO, NativeCryptographicSignService.ClasificarExcepcionCriptografica(new CryptographicException(unchecked((int)0x8010006C))), "SCARD_W_CHV_BLOCKED");
        AssertEqual(EstadoOperacionFirma.TARJETA_CAMBIADA, NativeCryptographicSignService.ClasificarExcepcionCriptografica(new CryptographicException(unchecked((int)0x80100068))), "SCARD_W_RESET_CARD");
        AssertEqual(EstadoOperacionFirma.MIDDLEWARE_FALTANTE, NativeCryptographicSignService.ClasificarExcepcionCriptografica(new CryptographicException(unchecked((int)0x8010001D))), "SCARD_E_NO_SERVICE");
    });

    RunTest("M-45: Sello PAdES con Insignia Suiza + leyenda académica discreta + allowlist Render HTTPS por defecto", () =>
    {
        string pdfDemoOut = Path.Combine(tempDir, "firmado_academico_suiza.pdf");
        var resDemo = PdfPadesService.FirmarPdfConCertificado(certSintetico, clsSintetico, pdfOriginal, pdfDemoOut, (_, _, _) => true, motivoFirma: "Autor del documento", esModoDemo: true);
        AssertEqual(EstadoOperacionFirma.FIRMA_EXITOSA, resDemo.EstadoOperacion, resDemo.Resumen);
        AssertEqual("INSTITUCIONAL_INSIGNIA_SUIZA_DEMO", resDemo.ModoAparienciaVisual, "Modo visual académico esperado");
        string txtDemo = Encoding.Latin1.GetString(File.ReadAllBytes(pdfDemoOut));
        AssertTrue(txtDemo.Contains("Uso academico", StringComparison.Ordinal), "Sello académico debe incluir referencia discreta sin arruinar el diseño");
        AssertTrue(PdfPadesService.VerificarPdfFirmado(pdfDemoOut).FirmaCriptograficamenteValida, "PDF académico debe ser criptográficamente válido");

        var cfgDefault = SigdWebProtocolHandler.CargarConfiguracion(Path.Combine(tempDir, "no_existe.json"));
        AssertTrue(cfgDefault.AllowedOrigins.Contains("https://sigd-renato.onrender.com", StringComparer.OrdinalIgnoreCase), "Fallback debe autorizar https://sigd-renato.onrender.com");
    });

    RunTest("M-46: Cambio de tarjeta A->B sin reiniciar + firma múltiple PAdES (2 titulares distintos) preservando Firma 1 + Insignia IESTP Suiza + doble verificación OpenSSL", () =>
    {
        using var certTitularA = CrearCertificadoSinteticoRsa(
            "CN=ROJAS DIAZ CARLOS FIR 00112233 hard, G=CARLOS, SN=ROJAS DIAZ, SERIALNUMBER=PNOPE-00112233, C=PE",
            X509KeyUsageFlags.NonRepudiation,
            ahora.AddDays(-1),
            ahora.AddDays(30));
        using var certTitularB = CrearCertificadoSinteticoRsa(
            "CN=MENDOZA SILVA LUCIA FIR 00445566 hard, G=LUCIA, SN=MENDOZA SILVA, SERIALNUMBER=PNOPE-00445566, C=PE",
            X509KeyUsageFlags.NonRepudiation,
            ahora.AddDays(-1),
            ahora.AddDays(30));

        // 1. Tarjeta A insertada: lee Titular A y rechaza caché de Titular B
        var chipA = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { certTitularA.Thumbprint };
        var clsA_conChipA = CertificateSelectionService.ClasificarCertificado(certTitularA, provSmartCardCsp, true, ahora, true, chipA);
        var clsB_conChipA = CertificateSelectionService.ClasificarCertificado(certTitularB, provSmartCardCsp, true, ahora, true, chipA);
        AssertTrue(clsA_conChipA.AptoParaFirmaDocumental && clsA_conChipA.DniTitular == "00112233" && clsA_conChipA.NombreTitular == "CARLOS ROJAS DIAZ", "Debe leer correctamente Titular A con cero inicial");
        AssertTrue(!clsB_conChipA.AptoParaFirmaDocumental && clsB_conChipA.PosibleCacheSinTarjeta, "Con tarjeta A insertada, caché de Titular B debe ser rechazada");

        string pdfMulti1 = Path.Combine(tempDir, "multi_titular_1_suiza.pdf");
        var r1 = PdfPadesService.FirmarPdfConCertificado(certTitularA, clsA_conChipA, pdfOriginal, pdfMulti1, (_, _, _) => true, motivoFirma: "Conformidad Centro de Idiomas");
        AssertEqual(EstadoOperacionFirma.FIRMA_EXITOSA, r1.EstadoOperacion, r1.Resumen);
        AssertEqual("INSTITUCIONAL_INSIGNIA_SUIZA", r1.ModoAparienciaVisual, "Firma 1 debe usar insignia IESTP Suiza");

        // 2. Cambio de tarjeta A -> B sin reiniciar SIGD: invalida caché A y habilita Titular B
        var chipB = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { certTitularB.Thumbprint };
        var clsA_conChipB = CertificateSelectionService.ClasificarCertificado(certTitularA, provSmartCardCsp, true, ahora, true, chipB);
        var clsB_conChipB = CertificateSelectionService.ClasificarCertificado(certTitularB, provSmartCardCsp, true, ahora, true, chipB);
        AssertTrue(!clsA_conChipB.AptoParaFirmaDocumental && clsA_conChipB.PosibleCacheSinTarjeta, "Al cambiar a tarjeta B, caché de Titular A debe invalidarse de inmediato");
        AssertTrue(clsB_conChipB.AptoParaFirmaDocumental && clsB_conChipB.DniTitular == "00445566" && clsB_conChipB.NombreTitular == "LUCIA MENDOZA SILVA", "Debe leer correctamente Titular B con cero inicial");

        string pdfMulti2 = Path.Combine(tempDir, "multi_titular_2_suiza.pdf");
        var r2 = PdfPadesService.FirmarPdfConCertificado(certTitularB, clsB_conChipB, pdfMulti1, pdfMulti2, (_, _, _) => true, motivoFirma: "Aprobación Director General");
        AssertEqual(EstadoOperacionFirma.FIRMA_EXITOSA, r2.EstadoOperacion, r2.Resumen);
        AssertEqual("INSTITUCIONAL_INSIGNIA_SUIZA", r2.ModoAparienciaVisual, "Firma 2 debe usar insignia IESTP Suiza");

        // 3. Preservación bit-a-bit del PDF firmado #1 dentro del PDF firmado #2
        byte[] b1 = File.ReadAllBytes(pdfMulti1);
        byte[] b2 = File.ReadAllBytes(pdfMulti2);
        AssertTrue(b2.Length > b1.Length && b2.AsSpan(0, b1.Length).SequenceEqual(b1), "PDF #2 debe conservar bit-a-bit el PDF #1 completo");

        // 4. Ambas insignias IESTP Suiza, ambos widgets y ambos titulares presentes
        string txt2 = Encoding.Latin1.GetString(b2);
        AssertEqual(2, Regex.Matches(txt2, @"/ImInsignia Do").Count, "Deben existir 2 sellos con insignia oficial IESTP Suiza");
        AssertTrue(txt2.Contains("(DNI: 00112233) Tj") && txt2.Contains("(DNI: 00445566) Tj"), "Ambos DNIs con cero inicial deben constar en sus sellos");
        AssertTrue(txt2.Contains("/T (SIGD_Firma_1)") && txt2.Contains("/T (SIGD_Firma_2)"), "Ambos campos de firma presentes");

        // 5. Doble verificación criptográfica independiente con OpenSSL (Firma #1 Y Firma #2)
        string opensslPath = @"C:\Program Files\Git\usr\bin\openssl.exe";
        AssertTrue(File.Exists(opensslPath), "OpenSSL requerido");
        var brMatches = Regex.Matches(txt2, @"/ByteRange\s*\[\s*0\s+(\d+)\s+(\d+)\s+(\d+)\s*\].*?/Contents\s*<([0-9A-Fa-f]+)>", RegexOptions.Singleline);
        AssertEqual(2, brMatches.Count, "Deben existir exactamente 2 bloques ByteRange+Contents");

        for (int idx = 0; idx < 2; idx++)
        {
            long b1Len = long.Parse(brMatches[idx].Groups[1].Value);
            long b2Off = long.Parse(brMatches[idx].Groups[2].Value);
            long b2Len = long.Parse(brMatches[idx].Groups[3].Value);
            byte[] paddedCms = Convert.FromHexString(brMatches[idx].Groups[4].Value);
            byte[] cms = PdfPadesService.RecortarPaddingDer(paddedCms);
            byte[] signedData = new byte[b1Len + b2Len];
            Buffer.BlockCopy(b2, 0, signedData, 0, (int)b1Len);
            Buffer.BlockCopy(b2, (int)b2Off, signedData, (int)b1Len, (int)b2Len);

            string cmsF = Path.Combine(tempDir, $"m46_cms_{idx + 1}.der");
            string dataF = Path.Combine(tempDir, $"m46_data_{idx + 1}.bin");
            File.WriteAllBytes(cmsF, cms);
            File.WriteAllBytes(dataF, signedData);

            var psi = new ProcessStartInfo(opensslPath, $"cms -verify -binary -noverify -inform DER -in \"{cmsF}\" -content \"{dataF}\" -out nul")
            {
                RedirectStandardError = true,
                RedirectStandardOutput = true,
                UseShellExecute = false
            };
            using var proc = Process.Start(psi)!;
            string errOut = proc.StandardError.ReadToEnd();
            proc.WaitForExit();
            AssertEqual(0, proc.ExitCode, $"OpenSSL debe verificar íntegra la Firma #{idx + 1}: {errOut}");
        }

        // 6. Alterar 1 byte de la insignia del sello #1 invalida la integridad
        int firstImg = txt2.IndexOf("/Subtype /Image", StringComparison.Ordinal);
        int firstImgStream = txt2.IndexOf("stream\n", firstImg, StringComparison.Ordinal) + "stream\n".Length;
        byte[] tampered = (byte[])b2.Clone();
        tampered[firstImgStream] ^= 0xFF;
        AssertTrue(!PdfPadesService.VerificarPdfFirmadoBytes(tampered, pdfMulti2).FirmaCriptograficamenteValida, "Alterar la insignia IESTP Suiza debe invalidar la firma");
    });
}
finally
{
    try { Directory.Delete(tempDir, recursive: true); } catch { }
}

Console.WriteLine($"\nRESUMEN SIGD SIGNER TESTS (C2.1 + C2.2 + C2.3 + C2.4 + Punto D): {passed} aprobadas, {failed} fallidas.");
return failed == 0 ? 0 : 1;

static byte[] CrearBmp24Sintetico(int w, int h)
{
    int stride = ((w * 3) + 3) & ~3;
    int imgSize = stride * h;
    int fileSize = 54 + imgSize;
    byte[] bmp = new byte[fileSize];
    bmp[0] = 0x42; bmp[1] = 0x4D;
    BitConverter.GetBytes(fileSize).CopyTo(bmp, 2);
    BitConverter.GetBytes(54).CopyTo(bmp, 10);
    BitConverter.GetBytes(40).CopyTo(bmp, 14);
    BitConverter.GetBytes(w).CopyTo(bmp, 18);
    BitConverter.GetBytes(h).CopyTo(bmp, 22);
    BitConverter.GetBytes((short)1).CopyTo(bmp, 26);
    BitConverter.GetBytes((short)24).CopyTo(bmp, 28);
    BitConverter.GetBytes(imgSize).CopyTo(bmp, 34);
    for (int y = 0; y < h; y++)
    {
        for (int x = 0; x < w; x++)
        {
            int p = 54 + y * stride + x * 3;
            bool trazo = (x == y || x == y + 1);
            bmp[p] = trazo ? (byte)120 : (byte)255;     // B
            bmp[p + 1] = trazo ? (byte)45 : (byte)255;  // G
            bmp[p + 2] = trazo ? (byte)20 : (byte)255;  // R
        }
    }
    return bmp;
}

sealed class FakePcsc(PcscProbeResult res) : IPcscReaderService
{
    public PcscProbeResult ConsultarHardwarePcsc() => res;
}

sealed class FakeCerts(MiddlewareDetectionInfo mw, IReadOnlyList<CertificateMetadataInfo> certs) : ISmartCardCertificateService
{
    public MiddlewareDetectionInfo DetectarMiddlewareDnie() => mw;
    public IReadOnlyList<CertificateMetadataInfo> ConsultarCertificadosFirma() => certs;
}
