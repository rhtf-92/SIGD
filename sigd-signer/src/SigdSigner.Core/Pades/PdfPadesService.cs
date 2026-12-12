using System.Globalization;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.RegularExpressions;
using SigdSigner.Core.Certificates;
using SigdSigner.Core.Dg7;
using SigdSigner.Core.Models;
using SigdSigner.Core.Pcsc;
using SigdSigner.Core.Services;
using SigdSigner.Core.Signing;

namespace SigdSigner.Core.Pades;

/// <summary>
/// Servicio de firma PDF PAdES Baseline B-B (ISO 32000-1 + ETSI EN 319 142-1) mediante actualización incremental
/// y verificador independiente de estructura PDF, ByteRange, CMS/CAdES y modificaciones posteriores.
/// </summary>
public sealed class PdfPadesService
{
    public const int MinReservedCmsBinaryBytes = 32768; // 32 KiB binarios = 65536 dígitos hexadecimales en /Contents
    private const int ByteRangePlaceholderLength = 52; // ej. "[0 0000000000 0000000000 0000000000]                "

    private readonly IPcscReaderService _pcscService;
    private readonly ISmartCardCertificateService _certService;

    public PdfPadesService(
        IPcscReaderService pcscService,
        ISmartCardCertificateService certService)
    {
        _pcscService = pcscService;
        _certService = certService;
    }

    public static (int CapacidadBinariaBytes, int LongitudHexContents) CalcularCapacidadReservaCms(
        X509Certificate2 signerCert,
        IReadOnlyList<X509Certificate2>? certificadosAdicionales = null,
        int? capacidadBinariaOverrideBytes = null)
    {
        if (capacidadBinariaOverrideBytes.HasValue)
        {
            int forced = Math.Max(64, capacidadBinariaOverrideBytes.Value);
            return (forced, forced * 2);
        }

        int estimado = CadesCmsEngine.EstimarTamanoCmsBinarioBytes(signerCert, certificadosAdicionales);
        // Margen de seguridad x2 sobre la estimación, con piso estricto de 32768 bytes binarios, redondeado a bloques de 1024 bytes
        int requerido = Math.Max(MinReservedCmsBinaryBytes, estimado * 2);
        int alineado = ((requerido + 1023) / 1024) * 1024;
        return (alineado, alineado * 2);
    }

    public PadesSignPdfReport FirmarPdfDesdeAlmacenWindows(
        string rutaPdfOriginal,
        string rutaPdfSalida,
        string? huellaSolicitada,
        Func<IReadOnlyList<ClassifiedCertificateInfo>, ClassifiedCertificateInfo?> selectorSiMultiples,
        Func<ClassifiedCertificateInfo, string, string, bool> confirmarTitular,
        Dg7SignatureImage? imagenRubricaDg7 = null,
        string? detalleDg7 = null,
        Func<Dg7ExtractionResult?>? proveedorRubricaTrasConfirmacion = null,
        string? motivoFirma = null,
        bool esModoDemo = false)
    {
        if (!File.Exists(rutaPdfOriginal))
        {
            return CrearErrorFirma(EstadoOperacionFirma.ERROR_VERIFICACION, rutaPdfOriginal, $"El archivo PDF original no existe: {rutaPdfOriginal}");
        }

        if (string.Equals(Path.GetFullPath(rutaPdfOriginal), Path.GetFullPath(rutaPdfSalida), StringComparison.OrdinalIgnoreCase))
        {
            return CrearErrorFirma(EstadoOperacionFirma.ERROR_VERIFICACION, rutaPdfOriginal, "La ruta de salida debe ser independiente para preservar íntegro el PDF original.");
        }

        var selector = new CertificateSelectionService(_pcscService, _certService);
        var catalogo = selector.ListarYClasificarCertificados();

        if (!catalogo.TarjetaDnieFisicamentePresente)
        {
            return CrearErrorFirma(
                EstadoOperacionFirma.TARJETA_RETIRADA,
                rutaPdfOriginal,
                $"No se puede firmar PDF: no hay un DNIe físicamente insertado en el lector PC/SC ({catalogo.EstadoHardwareActual}).",
                detalleError: catalogo.Resumen);
        }

        ClassifiedCertificateInfo? elegido;
        if (!string.IsNullOrWhiteSpace(huellaSolicitada))
        {
            string norm = huellaSolicitada.Replace(" ", string.Empty).Trim().ToUpperInvariant();
            elegido = catalogo.Certificados.FirstOrDefault(c =>
                string.Equals(c.HuellaSha1, norm, StringComparison.OrdinalIgnoreCase));
            if (elegido is null)
            {
                return CrearErrorFirma(EstadoOperacionFirma.CERTIFICADO_INCORRECTO, rutaPdfOriginal, $"No se encontró certificado con huella '{norm}'.");
            }
        }
        else
        {
            var aptos = catalogo.Certificados.Where(c => c.AptoParaFirmaDocumental).ToList();
            if (aptos.Count == 0)
            {
                return CrearErrorFirma(EstadoOperacionFirma.CERTIFICADO_INCORRECTO, rutaPdfOriginal, "No se encontró ningún certificado apto para firma documental (NonRepudiation vigente vinculado al DNIe).");
            }
            elegido = aptos.Count == 1 ? aptos[0] : selectorSiMultiples(aptos);
            if (elegido is null)
            {
                return CrearErrorFirma(EstadoOperacionFirma.FIRMA_CANCELADA, rutaPdfOriginal, "Selección de certificado cancelada por el titular.");
            }
        }

        if (!elegido.AptoParaFirmaDocumental)
        {
            var st = elegido.PosibleCacheSinTarjeta
                ? EstadoOperacionFirma.TARJETA_RETIRADA
                : (elegido.ProveedorCriptografico is { ExisteProveedorEnSistema: false }
                    ? EstadoOperacionFirma.PROVEEDOR_NO_DISPONIBLE
                    : EstadoOperacionFirma.CERTIFICADO_INCORRECTO);
            return CrearErrorFirma(st, rutaPdfOriginal, $"Certificado rechazado ({elegido.Proposito}): {string.Join(" | ", elegido.MotivosRechazo)}",
                huella: elegido.HuellaSha1, emisor: elegido.Emisor, proveedor: elegido.ProveedorCriptografico?.NombreProveedor);
        }

        using var store = new X509Store(StoreName.My, StoreLocation.CurrentUser);
        store.Open(OpenFlags.ReadOnly | OpenFlags.OpenExistingOnly);
        var certReal = store.Certificates
            .Cast<X509Certificate2>()
            .FirstOrDefault(c => string.Equals(c.Thumbprint, elegido.HuellaSha1, StringComparison.OrdinalIgnoreCase));

        if (certReal is null)
        {
            return CrearErrorFirma(EstadoOperacionFirma.TARJETA_RETIRADA, rutaPdfOriginal, "El certificado desapareció del almacén antes de firmar (posible retiro de tarjeta).");
        }

        return FirmarPdfConCertificado(
            certReal,
            elegido,
            rutaPdfOriginal,
            rutaPdfSalida,
            confirmarTitular,
            imagenRubricaDg7: imagenRubricaDg7,
            detalleDg7: detalleDg7,
            proveedorRubricaTrasConfirmacion: proveedorRubricaTrasConfirmacion,
            motivoFirma: motivoFirma,
            esModoDemo: esModoDemo);
    }

    public static PadesSignPdfReport FirmarPdfConCertificado(
        X509Certificate2 cert,
        ClassifiedCertificateInfo clasificacion,
        string rutaPdfOriginal,
        string rutaPdfSalida,
        Func<ClassifiedCertificateInfo, string, string, bool> confirmarTitular,
        IReadOnlyList<X509Certificate2>? certificadosAdicionales = null,
        int? capacidadBinariaOverrideBytes = null,
        Dg7SignatureImage? imagenRubricaDg7 = null,
        string? detalleDg7 = null,
        Func<Dg7ExtractionResult?>? proveedorRubricaTrasConfirmacion = null,
        string? motivoFirma = null,
        bool esModoDemo = false)
    {
        if (!File.Exists(rutaPdfOriginal))
        {
            return CrearErrorFirma(EstadoOperacionFirma.ERROR_VERIFICACION, rutaPdfOriginal, $"Archivo PDF original no encontrado: {rutaPdfOriginal}");
        }

        if (string.Equals(Path.GetFullPath(rutaPdfOriginal), Path.GetFullPath(rutaPdfSalida), StringComparison.OrdinalIgnoreCase))
        {
            return CrearErrorFirma(EstadoOperacionFirma.ERROR_VERIFICACION, rutaPdfOriginal, "La ruta de salida no puede sobrescribir el PDF original.");
        }

        if (clasificacion.PosibleCacheSinTarjeta)
        {
            return CrearErrorFirma(EstadoOperacionFirma.TARJETA_RETIRADA, rutaPdfOriginal, "Protección anti-caché: no existe un DNIe físicamente insertado.");
        }

        if (clasificacion.ProveedorCriptografico is { ExisteProveedorEnSistema: false })
        {
            return CrearErrorFirma(EstadoOperacionFirma.PROVEEDOR_NO_DISPONIBLE, rutaPdfOriginal, $"Proveedor criptográfico no disponible: {clasificacion.ProveedorCriptografico.NombreProveedor}");
        }

        if (!clasificacion.AptoParaFirmaDocumental)
        {
            return CrearErrorFirma(
                EstadoOperacionFirma.CERTIFICADO_INCORRECTO,
                rutaPdfOriginal,
                $"Certificado no autorizado para firma documental ({clasificacion.Proposito}): {string.Join(" | ", clasificacion.MotivosRechazo)}",
                huella: clasificacion.HuellaSha1,
                emisor: clasificacion.Emisor,
                proveedor: clasificacion.ProveedorCriptografico?.NombreProveedor);
        }

        byte[] originalBytes = File.ReadAllBytes(rutaPdfOriginal);
        string sha256Original = Convert.ToHexString(SHA256.HashData(originalBytes)).ToLowerInvariant();

        if (!confirmarTitular(clasificacion, rutaPdfOriginal, sha256Original))
        {
            return CrearErrorFirma(
                EstadoOperacionFirma.FIRMA_CANCELADA,
                rutaPdfOriginal,
                "Operación de firma PDF cancelada por el titular antes de acceder al DNIe.",
                sha256Original: sha256Original,
                huella: clasificacion.HuellaSha1,
                emisor: clasificacion.Emisor,
                proveedor: clasificacion.ProveedorCriptografico?.NombreProveedor);
        }

        // 1. Calcular capacidad binaria CMS (>= 32768 bytes) y longitud hexadecimal (x2) ANTES de preparar ByteRange y ANTES de firmar
        var (capacidadBinariaCms, longitudHexContents) = CalcularCapacidadReservaCms(
            cert,
            certificadosAdicionales,
            capacidadBinariaOverrideBytes);

        Dg7ExtractionResult? extraccionPostConfirmacion = null;
        Dg7SignatureImage? rubricaActiva = imagenRubricaDg7;
        string? detalleDg7Efectivo = detalleDg7;
        if (rubricaActiva is null && proveedorRubricaTrasConfirmacion is not null)
        {
            extraccionPostConfirmacion = proveedorRubricaTrasConfirmacion();
            if (extraccionPostConfirmacion is not null)
            {
                rubricaActiva = extraccionPostConfirmacion.ImagenEnMemoria;
                detalleDg7Efectivo = extraccionPostConfirmacion.Reporte.Resumen;
            }
        }

        byte[] pdfConPlaceholder;
        long contentsStart;
        long contentsEnd;
        long[] byteRange;
        bool rubricaIncluida = rubricaActiva is not null;
        try
        {
            (pdfConPlaceholder, contentsStart, contentsEnd, byteRange) = PrepararActualizacionIncremental(
                originalBytes,
                cert,
                capacidadBinariaCms,
                rubricaActiva,
                detalleDg7Efectivo,
                motivoFirma,
                esModoDemo);
        }
        catch (Exception ex)
        {
            return CrearErrorFirma(
                EstadoOperacionFirma.ERROR_VERIFICACION,
                rutaPdfOriginal,
                $"No se pudo preparar la estructura incremental PDF PAdES: {ex.Message}",
                sha256Original: sha256Original,
                confirmado: true,
                detalleError: ex.Message);
        }
        finally
        {
            // Limpiar inmediatamente de memoria cualquier imagen DG7 obtenida tras confirmación
            extraccionPostConfirmacion?.Dispose();
        }

        // 2. Calcular SHA-256 exacto del ByteRange DEFINITIVO antes de invocar al DNIe (ByteRange no se modifica tras firmar)
        byte[] byteRangeHash = CalcularSha256ByteRange(pdfConPlaceholder, byteRange);

        // 3. Construir CMS/CAdES detached en un ÚNICO intento (sin reintento automático de PIN, sin truncar ni eliminar certificados)
        byte[] cmsDer;
        string algoritmoFirma;
        try
        {
            (cmsDer, algoritmoFirma) = CadesCmsEngine.ConstruirFirmaCadesDetached(
                cert,
                byteRangeHash,
                clasificacion.AlgoritmoClavePublica,
                certificadosAdicionales);
        }
        catch (CryptographicException ex)
        {
            var estado = NativeCryptographicSignService.ClasificarExcepcionCriptografica(ex);
            return CrearErrorFirma(
                estado,
                rutaPdfOriginal,
                $"Operación interrumpida ({estado}) durante la firma CMS con el proveedor criptográfico (sin reintentos automáticos).",
                sha256Original: sha256Original,
                huella: clasificacion.HuellaSha1,
                emisor: clasificacion.Emisor,
                proveedor: clasificacion.ProveedorCriptografico?.NombreProveedor,
                confirmado: true,
                detalleError: $"HResult=0x{unchecked((uint)ex.HResult):X8} | {ex.Message}");
        }

        // 4. Validar capacidad binaria y hexadecimal estricta; si no cabe, NO truncar, NO alterar ByteRange y NO generar archivo inválido
        string cmsHex = Convert.ToHexString(cmsDer);
        if (cmsDer.Length > capacidadBinariaCms || cmsHex.Length > longitudHexContents)
        {
            return CrearErrorFirma(
                EstadoOperacionFirma.ERROR_VERIFICACION,
                rutaPdfOriginal,
                $"CMS_CAPACIDAD_INSUFICIENTE: el CMS generado ({cmsDer.Length} bytes binarios / {cmsHex.Length} chars hex) excede la reserva fija ({capacidadBinariaCms} bytes binarios / {longitudHexContents} chars hex). No se generó ningún PDF de salida.",
                sha256Original: sha256Original,
                huella: clasificacion.HuellaSha1,
                emisor: clasificacion.Emisor,
                proveedor: clasificacion.ProveedorCriptografico?.NombreProveedor,
                confirmado: true,
                detalleError: $"cmsBytes={cmsDer.Length}, capacidadBinaria={capacidadBinariaCms}, cmsHex={cmsHex.Length}, capacidadHex={longitudHexContents}");
        }

        // 5. Inyectar hex DER dentro de /Contents <...> sin alterar ningún desplazamiento ni ByteRange
        byte[] cmsHexAscii = Encoding.ASCII.GetBytes(cmsHex);
        Buffer.BlockCopy(cmsHexAscii, 0, pdfConPlaceholder, (int)contentsStart + 1, cmsHexAscii.Length);

        // 6. Comprobar preservación íntegra del PDF original y verificar el PDF firmado EN MEMORIA antes de escribir el archivo de salida
        string sha256OriginalPost = Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(rutaPdfOriginal))).ToLowerInvariant();
        bool originalIntegro = string.Equals(sha256Original, sha256OriginalPost, StringComparison.Ordinal);

        var verificacion = VerificarPdfFirmadoBytes(pdfConPlaceholder, Path.GetFullPath(rutaPdfSalida));
        bool verifOk = verificacion.FirmaCriptograficamenteValida
            && verificacion.ByteRangeValidoYCubreRevision
            && !verificacion.ModificacionesPosterioresDetectadas
            && verificacion.AtributoSigningCertificateV2Valido
            && originalIntegro;

        if (!verifOk)
        {
            return CrearErrorFirma(
                EstadoOperacionFirma.ERROR_VERIFICACION,
                rutaPdfOriginal,
                $"El PDF firmado no superó la verificación previa en memoria; no se escribió ningún archivo de salida: {string.Join(" | ", verificacion.HallazgosYErrores)}",
                sha256Original: sha256Original,
                huella: clasificacion.HuellaSha1,
                emisor: clasificacion.Emisor,
                proveedor: clasificacion.ProveedorCriptografico?.NombreProveedor,
                confirmado: true,
                detalleError: string.Join(" | ", verificacion.HallazgosYErrores));
        }

        // 7. Escribir el archivo firmado independiente SOLO tras superar todas las verificaciones
        string? dirSalida = Path.GetDirectoryName(Path.GetFullPath(rutaPdfSalida));
        if (!string.IsNullOrWhiteSpace(dirSalida))
        {
            Directory.CreateDirectory(dirSalida);
        }
        File.WriteAllBytes(rutaPdfSalida, pdfConPlaceholder);
        string sha256Firmado = Convert.ToHexString(SHA256.HashData(pdfConPlaceholder)).ToLowerInvariant();

        string modoApariencia = rubricaIncluida
            ? "RUBRICA_DG7_Y_CERTIFICADO"
            : (esModoDemo ? "INSTITUCIONAL_INSIGNIA_SUIZA_DEMO" : "INSTITUCIONAL_INSIGNIA_SUIZA");

        return new PadesSignPdfReport(
            VersionComponente: HardwareDiagnosticOrchestrator.VersionComponente,
            EjecutadoEn: DateTimeOffset.Now,
            EstadoOperacion: EstadoOperacionFirma.FIRMA_EXITOSA,
            Resumen: $"PDF firmado con perfil PAdES Baseline B-B (ETSI.CAdES.detached, CMS {cmsDer.Length}/{capacidadBinariaCms} bytes, apariencia {modoApariencia}) y verificado criptográficamente de forma independiente. Original preservado íntegro.",
            RutaPdfOriginal: Path.GetFullPath(rutaPdfOriginal),
            RutaPdfFirmado: Path.GetFullPath(rutaPdfSalida),
            Sha256PdfOriginalHex: sha256Original,
            Sha256PdfFirmadoHex: sha256Firmado,
            PdfOriginalPreservadoIntegro: originalIntegro,
            PerfilPades: "PAdES Baseline B-B (ETSI EN 319 142-1)",
            SubFilter: "ETSI.CAdES.detached",
            AlgoritmoFirma: algoritmoFirma,
            ProveedorCriptografico: clasificacion.ProveedorCriptografico?.NombreProveedor ?? "Windows CryptoAPI/CNG",
            HuellaCertificadoUsado: clasificacion.HuellaSha1,
            EmisorCertificadoUsado: clasificacion.Emisor,
            ByteRange: byteRange,
            TamanoCmsBytes: cmsDer.Length,
            RepresentacionVisibleIncluida: true,
            ConfirmacionTitularRecibida: true,
            PinCapturadoOAlmacenado: false,
            ClavePrivadaExportada: false,
            ReintentoAutomaticoPinRealizado: false,
            AccesoDg7Realizado: rubricaIncluida,
            VerificacionPosterior: verificacion,
            DetalleError: null,
            ModoAparienciaVisual: modoApariencia,
            DetalleDg7: detalleDg7Efectivo ?? (rubricaIncluida
                ? "Rúbrica manuscrita DG7 incorporada en memoria a la apariencia PAdES (sin persistencia independiente)."
                : "Apariencia textual del certificado utilizada (DG7 no disponible o requiere PACE).")
        );
    }

    /// <summary>
    /// Verificador independiente de PDF firmado (no confía en apariencia visual).
    /// Comprueba estructura /Type /Sig, /SubFilter, /ByteRange, ausencia de modificaciones posteriores,
    /// correspondencia CMS, firma criptográfica, SigningCertificateV2 y cadena local (sin simular OCSP/CRL/TSA).
    /// </summary>
    public static PadesVerifyPdfReport VerificarPdfFirmado(string rutaPdf)
    {
        if (!File.Exists(rutaPdf))
        {
            return ConstruirReporteVerificacionFallido(rutaPdf, string.Empty, [$"Archivo no encontrado: {rutaPdf}"]);
        }

        byte[] pdfBytes = File.ReadAllBytes(rutaPdf);
        return VerificarPdfFirmadoBytes(pdfBytes, Path.GetFullPath(rutaPdf));
    }

    public static PadesVerifyPdfReport VerificarPdfFirmadoBytes(byte[] pdfBytes, string rutaPdf)
    {
        var hallazgos = new List<string>();
        string sha256Archivo = Convert.ToHexString(SHA256.HashData(pdfBytes)).ToLowerInvariant();
        string pdfText = Encoding.Latin1.GetString(pdfBytes);

        if (!pdfText.StartsWith("%PDF-", StringComparison.Ordinal))
        {
            hallazgos.Add("El archivo no tiene cabecera válida %PDF-.");
            return ConstruirReporteVerificacionFallido(rutaPdf, sha256Archivo, hallazgos);
        }

        // Localizar diccionario de firma (/Type /Sig)
        var sigMatches = Regex.Matches(pdfText, @"<<(?:(?!<<|>>).)*?/Type\s*/Sig(?:(?!<<|>>).)*?>>", RegexOptions.Singleline);
        if (sigMatches.Count == 0)
        {
            hallazgos.Add("No se encontró ningún diccionario de firma digital (/Type /Sig) en el PDF. La apariencia gráfica no constituye firma digital.");
            return ConstruirReporteVerificacionFallido(rutaPdf, sha256Archivo, hallazgos);
        }

        // Inspeccionar la última firma registrada en el documento
        var sigMatch = sigMatches[^1];
        string sigDict = sigMatch.Value;

        var subFilterMatch = Regex.Match(sigDict, @"/SubFilter\s*/([A-Za-z0-9.\-_]+)");
        string? subFilter = subFilterMatch.Success ? subFilterMatch.Groups[1].Value : null;
        bool esCadesDetached = string.Equals(subFilter, "ETSI.CAdES.detached", StringComparison.Ordinal);
        if (!esCadesDetached)
        {
            hallazgos.Add($"SubFilter detectado '{subFilter ?? "(ausente)"}' no coincide con ETSI.CAdES.detached requerido para PAdES-B-B.");
        }

        var brMatch = Regex.Match(sigDict, @"/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]");
        if (!brMatch.Success)
        {
            hallazgos.Add("El diccionario de firma carece de /ByteRange válido.");
            return ConstruirReporteVerificacionFallido(rutaPdf, sha256Archivo, hallazgos, estructuraValida: false, subFilter: subFilter);
        }

        long a = long.Parse(brMatch.Groups[1].Value, CultureInfo.InvariantCulture);
        long b = long.Parse(brMatch.Groups[2].Value, CultureInfo.InvariantCulture);
        long c = long.Parse(brMatch.Groups[3].Value, CultureInfo.InvariantCulture);
        long d = long.Parse(brMatch.Groups[4].Value, CultureInfo.InvariantCulture);
        long[] byteRange = [a, b, c, d];

        var contentsMatch = Regex.Match(sigDict, @"/Contents\s*<([0-9A-Fa-f\s]+)>");
        if (!contentsMatch.Success)
        {
            hallazgos.Add("El diccionario de firma carece de /Contents hexadecimal válido.");
            return ConstruirReporteVerificacionFallido(rutaPdf, sha256Archivo, hallazgos, estructuraValida: false, subFilter: subFilter, byteRange: byteRange);
        }

        // Posición absoluta del delimitador '<' y '>' de /Contents en el archivo
        int relOpenAngle = sigDict.IndexOf('<', contentsMatch.Index);
        int relCloseAngle = sigDict.IndexOf('>', relOpenAngle + 1);
        long absContentsStart = sigMatch.Index + relOpenAngle;
        long absContentsEnd = sigMatch.Index + relCloseAngle + 1;

        bool byteRangeCoherente = a == 0
            && b == absContentsStart
            && c == absContentsEnd
            && d > 0
            && (c + d) <= pdfBytes.Length;

        if (!byteRangeCoherente)
        {
            hallazgos.Add($"ByteRange [{a}, {b}, {c}, {d}] no coincide exactamente con los límites de /Contents [{absContentsStart}..{absContentsEnd}) o excede el archivo ({pdfBytes.Length} bytes).");
        }

        // Verificar modificaciones posteriores no autorizadas después del cierre de la revisión firmada (c + d)
        bool modificacionesPosteriores = false;
        if (c + d < pdfBytes.Length)
        {
            string trailing = pdfText[(int)(c + d)..];
            if (!string.IsNullOrWhiteSpace(trailing))
            {
                modificacionesPosteriores = true;
                hallazgos.Add($"Se detectaron {pdfBytes.Length - (c + d)} bytes posteriores fuera del ByteRange firmado (modificación posterior no autorizada).");
            }
        }

        // Extraer bytes DER reales del CMS desde /Contents <hex> (recortando padding 0x00 según longitud ASN.1)
        byte[] cmsDer;
        try
        {
            string hexRaw = Regex.Replace(contentsMatch.Groups[1].Value, @"\s+", string.Empty);
            byte[] padded = Convert.FromHexString(hexRaw);
            cmsDer = RecortarPaddingDer(padded);
        }
        catch (Exception ex)
        {
            hallazgos.Add($"No se pudo decodificar /Contents hexadecimal como ASN.1 DER: {ex.Message}");
            return ConstruirReporteVerificacionFallido(rutaPdf, sha256Archivo, hallazgos, estructuraValida: false, subFilter: subFilter, byteRange: byteRange);
        }

        byte[] byteRangeHash = byteRangeCoherente
            ? CalcularSha256ByteRange(pdfBytes, byteRange)
            : SHA256.HashData(Array.Empty<byte>());

        var cmsRes = CadesCmsEngine.VerificarFirmaCadesDetached(cmsDer, byteRangeHash);
        hallazgos.AddRange(cmsRes.Errores);

        // Evaluar cadena de confianza local sin consultas de red y sin simular OCSP/CRL
        bool cadenaValida = false;
        var detalleCadena = new List<string>();
        DateTimeOffset? validoDesde = null;
        DateTimeOffset? validoHasta = null;
        bool vigenteAhora = false;
        string? emisor = null;
        string? huella = null;

        if (cmsRes.CertificadoFirmante is not null)
        {
            var cf = cmsRes.CertificadoFirmante;
            emisor = cf.Issuer;
            huella = cf.Thumbprint;
            validoDesde = new DateTimeOffset(cf.NotBefore.ToUniversalTime(), TimeSpan.Zero);
            validoHasta = new DateTimeOffset(cf.NotAfter.ToUniversalTime(), TimeSpan.Zero);
            var ahora = DateTimeOffset.UtcNow;
            vigenteAhora = ahora >= validoDesde && ahora <= validoHasta;

            using var chain = new X509Chain();
            chain.ChainPolicy.RevocationMode = X509RevocationMode.NoCheck;
            chain.ChainPolicy.DisableCertificateDownloads = true;
            foreach (var extra in cmsRes.CertificadosEmbebidos)
            {
                if (!string.Equals(extra.Thumbprint, cf.Thumbprint, StringComparison.OrdinalIgnoreCase))
                {
                    chain.ChainPolicy.ExtraStore.Add(extra);
                }
            }

            cadenaValida = chain.Build(cf);
            if (cadenaValida)
            {
                detalleCadena.Add($"Cadena de {chain.ChainElements.Count} certificado(s) validada contra el almacén de confianza local de Windows (sin verificación de revocación OCSP/CRL).");
            }
            else
            {
                foreach (var st in chain.ChainStatus)
                {
                    detalleCadena.Add($"{st.Status}: {st.StatusInformation.Trim()}");
                }
            }
        }
        else
        {
            detalleCadena.Add("No se pudo extraer el certificado firmante para evaluar la cadena de confianza.");
        }

        bool firmaCryptoOk = cmsRes.FirmaCriptograficamenteValida
            && byteRangeCoherente
            && !modificacionesPosteriores;

        bool cumplePadesBB = firmaCryptoOk
            && esCadesDetached
            && cmsRes.AtributoSigningCertificateV2Valido
            && cmsRes.EsDetachedSinContenidoEmbebido;

        string perfil = cumplePadesBB
            ? "PAdES Baseline B-B (ETSI EN 319 142-1) — Criptográficamente conforme (sin OCSP/CRL ni TSA)"
            : "NO_CUMPLE_PADES_B_B";

        // Estado indeterminado mientras no haya validación real de revocación OCSP/CRL y sello de tiempo TSA
        bool estadoIndeterminado = firmaCryptoOk;
        var estadoGlobal = firmaCryptoOk
            ? EstadoVerificacionPades.VALIDA_CRIPTOGRAFICAMENTE_INDETERMINADA_CONFIANZA
            : EstadoVerificacionPades.INVALIDA;

        string resumen = firmaCryptoOk
            ? (cadenaValida
                ? "Firma PDF criptográficamente VÁLIDA (PAdES-B-B, ByteRange íntegro, cadena local válida), pero estado de confianza INDETERMINADO: falta verificación real OCSP/CRL y sello de tiempo TSA (sin acreditación IOFE)."
                : "Firma PDF criptográficamente VÁLIDA (PAdES-B-B, ByteRange íntegro), pero estado INDETERMINADO: cadena de confianza no confiable en almacén local y sin comprobación OCSP/CRL ni TSA.")
            : $"Firma PDF INVÁLIDA: {string.Join(" | ", hallazgos)}";

        return new PadesVerifyPdfReport(
            VersionComponente: HardwareDiagnosticOrchestrator.VersionComponente,
            EjecutadoEn: DateTimeOffset.Now,
            RutaPdfVerificado: Path.GetFullPath(rutaPdf),
            Sha256ArchivoHex: sha256Archivo,
            EstadoGlobal: estadoGlobal,
            Resumen: resumen,
            EstructuraFirmaPdfValida: sigMatches.Count > 0 && cmsRes.EstructuraCmsValida,
            SubFilterCadesDetached: esCadesDetached,
            SubFilterDetectado: subFilter,
            ByteRangeValidoYCubreRevision: byteRangeCoherente && !modificacionesPosteriores,
            ByteRange: byteRange,
            ModificacionesPosterioresDetectadas: modificacionesPosteriores,
            CorrespondenciaCmsConContenido: cmsRes.CorrespondenciaMessageDigest,
            FirmaCriptograficamenteValida: firmaCryptoOk,
            AtributoSigningCertificateV2Valido: cmsRes.AtributoSigningCertificateV2Valido,
            CadenaConfianzaValidada: cadenaValida,
            DetalleCadenaConfianza: detalleCadena,
            RevocacionComprobada: false,
            DetalleRevocacion: "No comprobada en C2.3 (no se simulan consultas OCSP ni CRL).",
            SelloTiempoConfiable: false,
            DetalleSelloTiempo: "Sin sello de tiempo TSA (perfil PAdES Baseline B-B; TSA pendiente para PAdES-B-T).",
            CumplimientoPerfilPades: perfil,
            EstadoIndeterminado: estadoIndeterminado,
            ValidezInstitucionalOAcreditacionIofe: false,
            AlgoritmoFirmaDetectado: cmsRes.AlgoritmoFirma,
            EmisorCertificado: emisor,
            HuellaCertificadoSha1: huella,
            ValidoDesde: validoDesde,
            ValidoHasta: validoHasta,
            CertificadoVigenteAhora: vigenteAhora,
            HallazgosYErrores: hallazgos
        );
    }

    internal static (byte[] PdfConPlaceholder, long ContentsStart, long ContentsEnd, long[] ByteRange) PrepararActualizacionIncremental(
        byte[] originalBytes,
        X509Certificate2 signerCert,
        int capacidadBinariaCmsBytes = MinReservedCmsBinaryBytes,
        Dg7SignatureImage? imagenRubricaDg7 = null,
        string? detalleDg7 = null,
        string? motivoFirma = null,
        bool esModoDemo = false)
    {
        int longitudHexContents = capacidadBinariaCmsBytes * 2;
        string text = Encoding.Latin1.GetString(originalBytes);
        if (!text.StartsWith("%PDF-", StringComparison.Ordinal))
        {
            throw new InvalidOperationException("El archivo de entrada no es un PDF válido (falta cabecera %PDF-).");
        }

        // Localizar último startxref
        var sxMatches = Regex.Matches(text, @"startxref\s+(\d+)\s+%%EOF", RegexOptions.Singleline);
        if (sxMatches.Count == 0)
        {
            throw new InvalidOperationException("No se encontró marcador startxref / %%EOF en el PDF de entrada.");
        }
        long oldStartXref = long.Parse(sxMatches[^1].Groups[1].Value, CultureInfo.InvariantCulture);

        // Localizar último trailer clásico (/Size y /Root)
        var trMatches = Regex.Matches(text, @"trailer\s*<<(.*?)>>", RegexOptions.Singleline);
        if (trMatches.Count == 0)
        {
            throw new InvalidOperationException("El PDF utiliza xref stream sin diccionario trailer clásico; no soportado sin biblioteca PDF externa en C2.3.");
        }
        string lastTrailer = trMatches[^1].Groups[1].Value;
        var sizeMatch = Regex.Match(lastTrailer, @"/Size\s+(\d+)");
        var rootMatch = Regex.Match(lastTrailer, @"/Root\s+(\d+)\s+0\s+R");
        if (!sizeMatch.Success || !rootMatch.Success)
        {
            throw new InvalidOperationException("El trailer del PDF no declara /Size y /Root clásicos.");
        }

        int oldSize = int.Parse(sizeMatch.Groups[1].Value, CultureInfo.InvariantCulture);
        int rootObjNum = int.Parse(rootMatch.Groups[1].Value, CultureInfo.InvariantCulture);

        // Leer diccionario del Catalog (/Root) y la última página (evitando solapar cuerpo inicial en documentos multipágina)
        string rootDictBody = ExtraerDiccionarioObjeto(text, rootObjNum)
            ?? throw new InvalidOperationException($"No se pudo leer el objeto Catalog ({rootObjNum} 0 obj).");
        var pagesRefMatch = Regex.Match(rootDictBody, @"/Pages\s+(\d+)\s+0\s+R");
        if (!pagesRefMatch.Success)
        {
            throw new InvalidOperationException("No se encontró /Pages en el Catalog del PDF.");
        }
        int pagesObjNum = int.Parse(pagesRefMatch.Groups[1].Value, CultureInfo.InvariantCulture);
        int targetPageObjNum = ResolverUltimaPagina(text, pagesObjNum);
        string pageDictBody = ExtraerDiccionarioObjeto(text, targetPageObjNum)
            ?? throw new InvalidOperationException($"No se pudo leer el objeto Page ({targetPageObjNum} 0 obj).");

        EmbeddedPdfImage? insigniaInstitucional = imagenRubricaDg7 is null
            ? (InstitutionalEmblemProvider.ObtenerInsigniaInstitucionalSuiza() ?? InstitutionalEmblemProvider.ObtenerEscudoNacionalPeru())
            : null;
        bool tieneImagen = imagenRubricaDg7 is not null || insigniaInstitucional is not null;

        int sigObjNum = oldSize;
        int apObjNum = oldSize + 1;
        int widgetObjNum = oldSize + 2;
        int imgObjNum = tieneImagen ? oldSize + 3 : -1;
        int newSize = tieneImagen ? oldSize + 4 : oldSize + 3;

        string titularVisible = ExtraerNombreVisibleTitular(signerCert);
        string? dniVisible = ExtraerDniTitular(signerCert);
        string emisorVisible = ExtraerCnOValor(signerCert.Issuer);
        if (emisorVisible.Length > 34) emisorVisible = emisorVisible[..34];
        string motivoEfectivo = string.IsNullOrWhiteSpace(motivoFirma) ? "Autor del documento" : motivoFirma.Trim();
        if (motivoEfectivo.Length > 34) motivoEfectivo = motivoEfectivo[..34];

        // Fecha criptográfica /M se mantiene estrictamente en UTC; únicamente la representación visual se convierte a horario de Perú (UTC-05:00)
        DateTimeOffset ahoraUtc = DateTimeOffset.UtcNow;
        DateTimeOffset ahoraPeru = ahoraUtc.ToOffset(TimeSpan.FromHours(-5));
        string fechaPdfUtc = $"D:{ahoraUtc:yyyyMMddHHmmss}Z";

        const int stampW = 256;
        const int stampH = 70;
        string apStreamText = ConstruirFlujoAparienciaVisual(
            stampW,
            stampH,
            titularVisible,
            dniVisible,
            motivoEfectivo,
            emisorVisible,
            ahoraPeru,
            imagenRubricaDg7,
            insigniaInstitucional,
            esModoDemo);
        byte[] apStreamBytes = Encoding.ASCII.GetBytes(apStreamText);

        // Construir actualización incremental anexada exactamente tras originalBytes
        int imgLen = imagenRubricaDg7?.DatosPdf.Length ?? insigniaInstitucional?.FlateCompressedRgb24.Length ?? 0;
        int extraCapacity = longitudHexContents + apStreamBytes.Length + imgLen + 4096;
        using var ms = new MemoryStream(originalBytes.Length + extraCapacity);
        ms.Write(originalBytes, 0, originalBytes.Length);
        if (originalBytes.Length > 0 && originalBytes[^1] != (byte)'\n')
        {
            ms.WriteByte((byte)'\n');
        }

        var newOffsets = new SortedDictionary<int, long>();

        void WriteAscii(string s)
        {
            byte[] b = Encoding.Latin1.GetBytes(s);
            ms.Write(b, 0, b.Length);
        }

        // 1. Objeto /Sig con placeholders de ancho fijo para /ByteRange y /Contents
        newOffsets[sigObjNum] = ms.Position;
        WriteAscii($"{sigObjNum} 0 obj\n<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /ETSI.CAdES.detached /ByteRange ");
        long byteRangePos = ms.Position;
        WriteAscii(new string(' ', ByteRangePlaceholderLength));
        WriteAscii(" /Contents ");
        long contentsStart = ms.Position;
        WriteAscii("<");
        WriteAscii(new string('0', longitudHexContents));
        WriteAscii(">");
        long contentsEnd = ms.Position;
        WriteAscii(
            $" /Name ({EscaparPdfWinAnsi(titularVisible)})" +
            $" /Reason ({EscaparPdfWinAnsi(motivoEfectivo)})" +
            " /Location (Pucallpa, Peru)" +
            $" /M ({fechaPdfUtc}) >>\nendobj\n");

        // 2. Objeto Image XObject (rúbrica DG7 en memoria o Escudo Nacional del Perú embebido; cubierto por ByteRange)
        string xObjName = string.Empty;
        if (imagenRubricaDg7 is not null && imgObjNum > 0)
        {
            xObjName = "ImSig";
            newOffsets[imgObjNum] = ms.Position;
            string colorSpace = imagenRubricaDg7.ComponentesColor == 1 ? "/DeviceGray" : "/DeviceRGB";
            string filterClause = imagenRubricaDg7.EsJpegDirecto ? " /Filter /DCTDecode" : string.Empty;
            WriteAscii(
                $"{imgObjNum} 0 obj\n" +
                $"<< /Type /XObject /Subtype /Image /Width {imagenRubricaDg7.AnchoPx} /Height {imagenRubricaDg7.AltoPx} /ColorSpace {colorSpace} /BitsPerComponent 8{filterClause} /Length {imagenRubricaDg7.DatosPdf.Length} >>\n" +
                "stream\n");
            ms.Write(imagenRubricaDg7.DatosPdf, 0, imagenRubricaDg7.DatosPdf.Length);
            WriteAscii("\nendstream\nendobj\n");
        }
        else if (insigniaInstitucional is not null && imgObjNum > 0)
        {
            xObjName = "ImInsignia";
            newOffsets[imgObjNum] = ms.Position;
            WriteAscii(
                $"{imgObjNum} 0 obj\n" +
                $"<< /Type /XObject /Subtype /Image /Width {insigniaInstitucional.WidthPx} /Height {insigniaInstitucional.HeightPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length {insigniaInstitucional.FlateCompressedRgb24.Length} >>\n" +
                "stream\n");
            ms.Write(insigniaInstitucional.FlateCompressedRgb24, 0, insigniaInstitucional.FlateCompressedRgb24.Length);
            WriteAscii("\nendstream\nendobj\n");
        }

        // 3. Objeto Form XObject de apariencia visible (/AP /N) con WinAnsiEncoding (Ñ y tildes correctas)
        string xObjRes = imgObjNum > 0 && !string.IsNullOrEmpty(xObjName) ? $" /XObject << /{xObjName} {imgObjNum} 0 R >>" : string.Empty;
        newOffsets[apObjNum] = ms.Position;
        WriteAscii(
            $"{apObjNum} 0 obj\n" +
            $"<< /Type /XObject /Subtype /Form /BBox [0 0 {stampW} {stampH}] /Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >> /F2 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >> /F3 << /Type /Font /Subtype /Type1 /BaseFont /Times-Bold /Encoding /WinAnsiEncoding >> >>{xObjRes} >> /Length {apStreamBytes.Length} >>\n" +
            "stream\n");
        ms.Write(apStreamBytes, 0, apStreamBytes.Length);
        WriteAscii("endstream\nendobj\n");

        // 4. Objeto Widget /FT /Sig coordinado con A4GeneratorService (ancla SIGD_SIG_TOP_Y si existe; fallback seguro ry1 >= 164 pt)
        int indiceFirma = Regex.Matches(text, @"/Type\s*/Sig\b").Count + 1;
        var (sigTopY, sigMinY) = ExtraerLayoutFirmaDesdePdf(text);
        var (rx1, ry1, rx2, ry2) = CalcularRectanguloFirma(indiceFirma, stampW, stampH, sigTopY, sigMinY);
        newOffsets[widgetObjNum] = ms.Position;
        WriteAscii(
            $"{widgetObjNum} 0 obj\n" +
            $"<< /Type /Annot /Subtype /Widget /FT /Sig /T (SIGD_Firma_{indiceFirma}) /F 132 /Rect [{rx1} {ry1} {rx2} {ry2}] /P {targetPageObjNum} 0 R /V {sigObjNum} 0 R /AP << /N {apObjNum} 0 R >> >>\n" +
            "endobj\n");

        // 5. Actualización incremental de la página destino (preservar /Annots previos y anexar nuevo Widget)
        newOffsets[targetPageObjNum] = ms.Position;
        string updatedPageDict = InsertarAnotacionEnPagina(pageDictBody, widgetObjNum);
        WriteAscii($"{targetPageObjNum} 0 obj\n<< {updatedPageDict} >>\nendobj\n");

        // 5. Actualización incremental del Catalog (preservar /AcroForm /Fields previos y anexar nuevo Widget)
        newOffsets[rootObjNum] = ms.Position;
        string updatedRootDict = InsertarAcroFormEnCatalog(rootDictBody, widgetObjNum, text);
        WriteAscii($"{rootObjNum} 0 obj\n<< {updatedRootDict} >>\nendobj\n");

        // 6. Tabla xref incremental (una subsección por cada objeto actualizado/nuevo en orden)
        long newXrefPos = ms.Position;
        WriteAscii("xref\n");
        foreach (var kv in newOffsets)
        {
            WriteAscii($"{kv.Key} 1\n");
            WriteAscii($"{kv.Value:D10} 00000 n \n");
        }

        WriteAscii($"trailer\n<< /Size {newSize} /Root {rootObjNum} 0 R /Prev {oldStartXref} >>\nstartxref\n{newXrefPos}\n%%EOF\n");

        byte[] fullBytes = ms.ToArray();
        long tailLen = fullBytes.Length - contentsEnd;
        long[] byteRange = [0, contentsStart, contentsEnd, tailLen];

        string byteRangeStr = $"[0 {contentsStart} {contentsEnd} {tailLen}]";
        if (byteRangeStr.Length > ByteRangePlaceholderLength)
        {
            throw new InvalidOperationException("El valor /ByteRange superó el espacio reservado.");
        }
        string paddedByteRange = byteRangeStr.PadRight(ByteRangePlaceholderLength, ' ');
        byte[] brAscii = Encoding.ASCII.GetBytes(paddedByteRange);
        Buffer.BlockCopy(brAscii, 0, fullBytes, (int)byteRangePos, brAscii.Length);

        return (fullBytes, contentsStart, contentsEnd, byteRange);
    }

    internal static byte[] CalcularSha256ByteRange(byte[] pdfBytes, long[] byteRange)
    {
        using var sha = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        sha.AppendData(pdfBytes, (int)byteRange[0], (int)byteRange[1]);
        sha.AppendData(pdfBytes, (int)byteRange[2], (int)byteRange[3]);
        return sha.GetHashAndReset();
    }

    public static byte[] RecortarPaddingDer(byte[] padded)
    {
        if (padded.Length < 2 || padded[0] != 0x30)
        {
            return padded;
        }

        int lenByte = padded[1];
        int totalLen;
        if ((lenByte & 0x80) == 0)
        {
            totalLen = 2 + lenByte;
        }
        else
        {
            int numLenBytes = lenByte & 0x7F;
            if (numLenBytes == 0 || numLenBytes > 4 || 2 + numLenBytes > padded.Length)
            {
                return padded;
            }
            int contentLen = 0;
            for (int i = 0; i < numLenBytes; i++)
            {
                contentLen = (contentLen << 8) | padded[2 + i];
            }
            totalLen = 2 + numLenBytes + contentLen;
        }

        if (totalLen > 0 && totalLen <= padded.Length)
        {
            var trimmed = new byte[totalLen];
            Buffer.BlockCopy(padded, 0, trimmed, 0, totalLen);
            return trimmed;
        }
        return padded;
    }

    private static string? ExtraerDiccionarioObjeto(string pdfText, int objNum)
    {
        var headerMatches = Regex.Matches(pdfText, $@"(?:^|\r|\n){objNum}\s+0\s+obj\b");
        if (headerMatches.Count == 0) return null;

        int searchFrom = headerMatches[^1].Index + headerMatches[^1].Length;
        int dictStart = pdfText.IndexOf("<<", searchFrom, StringComparison.Ordinal);
        if (dictStart < 0) return null;

        // Escáner balanceado de << ... >> para soportar diccionarios anidados de pdf-lib (/Resources << /Font << ... >> >>)
        int depth = 0;
        int i = dictStart;
        while (i < pdfText.Length - 1)
        {
            if (pdfText[i] == '<' && pdfText[i + 1] == '<')
            {
                depth++;
                i += 2;
                continue;
            }
            if (pdfText[i] == '>' && pdfText[i + 1] == '>')
            {
                depth--;
                if (depth == 0)
                {
                    return pdfText.Substring(dictStart + 2, i - (dictStart + 2)).Trim();
                }
                i += 2;
                continue;
            }
            i++;
        }

        return null;
    }

    /// <summary>
    /// Lee la coordenada superior reservada por A4GeneratorService en metadatos /Keywords
    /// (SIGD_SIG_TOP_Y / SIGD_SIG_MIN_Y) para ubicar las firmas digitales debajo del cierre
    /// sin solapar contenido, QR/CVD ni pie de página.
    /// </summary>
    public static (int? SigTopY, int SigMinY) ExtraerLayoutFirmaDesdePdf(string pdfText)
    {
        var topMatch = Regex.Match(pdfText, @"SIGD_SIG_TOP_Y=(\d{3})");
        var minMatch = Regex.Match(pdfText, @"SIGD_SIG_MIN_Y=(\d{3})");
        int minY = 164;
        if (minMatch.Success && int.TryParse(minMatch.Groups[1].Value, NumberStyles.Integer, CultureInfo.InvariantCulture, out int parsedMin))
        {
            minY = Math.Max(164, Math.Min(300, parsedMin));
        }

        if (topMatch.Success && int.TryParse(topMatch.Groups[1].Value, NumberStyles.Integer, CultureInfo.InvariantCulture, out int parsedTop))
        {
            if (parsedTop >= minY + 70 && parsedTop <= 740)
            {
                return (parsedTop, minY);
            }
        }

        return (null, minY);
    }

    /// <summary>
    /// Calcula el rectángulo de la firma #N en la última página estrictamente por encima del pie de página A4
    /// (regla de pie DocuCore <= 97 pt) y del bloque de verificación QR/CVD (y = 102..154 pt).
    /// Cuando el PDF declara SIGD_SIG_TOP_Y (coordinado por A4GeneratorService), ubica la grilla
    /// descendentemente bajo "Atentamente," garantizando ry1 >= sigMinY; en PDFs sin ancla usa
    /// fallback ascendente desde ry1 = 164 pt.
    /// </summary>
    public static (int Rx1, int Ry1, int Rx2, int Ry2) CalcularRectanguloFirma(
        int indiceFirma,
        int stampW = 256,
        int stampH = 70,
        int? sigTopY = null,
        int sigMinY = 164)
    {
        int idx = Math.Max(1, indiceFirma);
        int col = (idx - 1) % 2;
        int row = (idx - 1) / 2;
        int rx1 = col == 0 ? 38 : 302;
        int pisoSeguro = Math.Max(164, sigMinY);

        if (sigTopY.HasValue)
        {
            int ry2 = sigTopY.Value - (row * (stampH + 10));
            int ry1 = ry2 - stampH;
            if (ry1 >= pisoSeguro)
            {
                return (rx1, ry1, rx1 + stampW, ry2);
            }
        }

        int ry1Fallback = pisoSeguro + (row * (stampH + 10));
        return (rx1, ry1Fallback, rx1 + stampW, ry1Fallback + stampH);
    }

    internal static string ConstruirFlujoAparienciaVisual(
        int stampW,
        int stampH,
        string titularVisible,
        string? dniVisible,
        string motivoFirma,
        string emisorVisible,
        DateTimeOffset fechaPeru,
        Dg7SignatureImage? imagenRubricaDg7,
        EmbeddedPdfImage? insigniaInstitucional,
        bool esModoDemo = false)
    {
        var sb = new StringBuilder(1024);
        static string Inv(double v) => v.ToString("0.##", CultureInfo.InvariantCulture);

        sb.AppendLine("q");

        // Fondo exterior transparente.
        // Lado izquierdo: marco azul institucional delgado sobre fondo blanco limpio con insignia oficial IESTP «Suiza» + "FIRMA DIGITAL".
        const double boxX = 1.0;
        const double boxY = 3.0;
        const double boxW = 92.0;
        const double boxH = 64.0;
        sb.AppendLine($"1 1 1 rg {Inv(boxX)} {Inv(boxY)} {Inv(boxW)} {Inv(boxH)} re f");
        sb.AppendLine($"0.08 0.25 0.48 RG 1.0 w {Inv(boxX)} {Inv(boxY)} {Inv(boxW)} {Inv(boxH)} re S");

        if (imagenRubricaDg7 is not null)
        {
            const double pad = 4.0;
            double availW = boxW - (pad * 2.0);
            double availH = boxH - (pad * 2.0);
            double scale = Math.Min(availW / imagenRubricaDg7.AnchoPx, availH / imagenRubricaDg7.AltoPx);
            double drawW = imagenRubricaDg7.AnchoPx * scale;
            double drawH = imagenRubricaDg7.AltoPx * scale;
            double drawX = boxX + pad + ((availW - drawW) / 2.0);
            double drawY = boxY + pad + ((availH - drawH) / 2.0);
            sb.AppendLine($"q {Inv(drawW)} 0 0 {Inv(drawH)} {Inv(drawX)} {Inv(drawY)} cm /ImSig Do Q");
        }
        else if (insigniaInstitucional is not null)
        {
            // Insignia institucional oficial IESTP «Suiza» a la izquierda manteniendo proporciones y colores originales
            const double maxW = 42.0;
            const double maxH = 50.0;
            double scale = Math.Min(maxW / insigniaInstitucional.WidthPx, maxH / insigniaInstitucional.HeightPx);
            double drawW = insigniaInstitucional.WidthPx * scale;
            double drawH = insigniaInstitucional.HeightPx * scale;
            double drawX = boxX + 4.0 + ((maxW - drawW) / 2.0);
            double drawY = boxY + ((boxH - drawH) / 2.0);
            sb.AppendLine($"q {Inv(drawW)} 0 0 {Inv(drawH)} {Inv(drawX)} {Inv(drawY)} cm /ImInsignia Do Q");

            // Texto institucional "FIRMA / DIGITAL / IESTP SUIZA" a la derecha de la insignia
            sb.AppendLine("0.08 0.25 0.48 rg");
            sb.AppendLine("BT /F3 8.4 Tf 49 41 Td (FIRMA) Tj ET");
            sb.AppendLine("BT /F3 8.4 Tf 49 30 Td (DIGITAL) Tj ET");
            sb.AppendLine("0.28 0.34 0.42 rg");
            sb.AppendLine("BT /F2 5.4 Tf 49 18 Td (IESTP SUIZA) Tj ET");
        }
        else
        {
            sb.AppendLine("0.08 0.25 0.48 rg");
            sb.AppendLine("BT /F3 9.0 Tf 27 39 Td (FIRMA) Tj ET");
            sb.AppendLine("BT /F3 9.0 Tf 22 28 Td (DIGITAL) Tj ET");
            sb.AppendLine("0.28 0.34 0.42 rg");
            sb.AppendLine("BT /F2 5.8 Tf 25 16 Td (IESTP SUIZA) Tj ET");
        }

        // Lado derecho: información institucional en tipografía negra nítida y legible
        const double tx = 100.0;
        var lineasNombre = DividirEnMaximoDosLineas(titularVisible, 29);
        bool dosLineasNombre = lineasNombre.Count > 1;
        bool tieneDni = !string.IsNullOrWhiteSpace(dniVisible);

        var lineasDerecha = new List<(string Font, double Size, double Gray, string Texto)>
        {
            ("F1", 6.6, 0.08, "Firmado digitalmente por:"),
            ("F2", dosLineasNombre ? 6.9 : 7.4, 0.0, lineasNombre[0])
        };
        if (dosLineasNombre)
        {
            lineasDerecha.Add(("F2", 6.9, 0.0, lineasNombre[1]));
        }
        if (tieneDni)
        {
            lineasDerecha.Add(("F1", 6.6, 0.05, $"DNI: {dniVisible}"));
        }
        lineasDerecha.Add(("F1", 6.6, 0.05, $"Motivo: {motivoFirma}"));
        lineasDerecha.Add(("F1", 6.6, 0.05, $"Fecha: {fechaPeru:dd/MM/yyyy HH:mm:ss} -05:00"));
        lineasDerecha.Add(("F1", 6.2, 0.12, esModoDemo ? $"Emisor: {emisorVisible} · Uso academico" : $"Emisor: {emisorVisible}"));

        double step = lineasDerecha.Count >= 7 ? 8.7 : (lineasDerecha.Count == 6 ? 9.8 : 11.2);
        double totalBlockH = (lineasDerecha.Count - 1) * step;
        double yStart = Math.Min(60.5, 34.5 + (totalBlockH / 2.0));

        for (int i = 0; i < lineasDerecha.Count; i++)
        {
            var (font, size, gray, txt) = lineasDerecha[i];
            double y = yStart - (i * step);
            sb.AppendLine($"{Inv(gray)} {Inv(gray)} {Inv(gray)} rg");
            sb.AppendLine($"BT /{font} {Inv(size)} Tf {Inv(tx)} {Inv(y)} Td ({EscaparPdfWinAnsi(txt)}) Tj ET");
        }

        sb.AppendLine("Q");
        return sb.ToString();
    }

    /// <summary>
    /// Extrae dinámicamente el número de DNI del titular desde el certificado X.509 (SERIALNUMBER=PNOPE-XXXXXXXX).
    /// </summary>
    public static string? ExtraerDniTitular(X509Certificate2 cert)
    {
        return X509IdentityParser.ExtraerDniPreservandoCeros(cert.Subject);
    }

    private static List<string> DividirEnMaximoDosLineas(string texto, int maxCharsPorLinea)
    {
        string limpio = (texto ?? string.Empty).Trim();
        if (limpio.Length <= maxCharsPorLinea)
        {
            return [limpio];
        }

        int split = limpio.LastIndexOf(' ', Math.Min(maxCharsPorLinea, limpio.Length - 1));
        if (split <= 0)
        {
            split = maxCharsPorLinea;
        }
        string l1 = limpio[..split].Trim();
        string l2 = limpio[split..].Trim();
        if (l2.Length > maxCharsPorLinea)
        {
            l2 = l2[..maxCharsPorLinea].TrimEnd();
        }
        return string.IsNullOrEmpty(l2) ? [l1] : [l1, l2];
    }

    private static int ResolverUltimaPagina(string pdfText, int pagesObjNum)
    {
        string pagesDict = ExtraerDiccionarioObjeto(pdfText, pagesObjNum)
            ?? throw new InvalidOperationException($"No se pudo leer objeto /Pages ({pagesObjNum} 0 obj).");
        var kidsArrayMatch = Regex.Match(pagesDict, @"/Kids\s*\[([^\]]+)\]", RegexOptions.Singleline);
        if (!kidsArrayMatch.Success)
        {
            throw new InvalidOperationException("No se encontró /Kids en el nodo /Pages.");
        }
        var refMatches = Regex.Matches(kidsArrayMatch.Groups[1].Value, @"(\d+)\s+0\s+R");
        if (refMatches.Count == 0)
        {
            throw new InvalidOperationException("El arreglo /Kids del nodo /Pages está vacío.");
        }
        int lastChildObj = int.Parse(refMatches[^1].Groups[1].Value, CultureInfo.InvariantCulture);
        string? childDict = ExtraerDiccionarioObjeto(pdfText, lastChildObj);
        if (childDict is not null && Regex.IsMatch(childDict, @"/Type\s*/Pages\b"))
        {
            return ResolverUltimaPagina(pdfText, lastChildObj);
        }
        return lastChildObj;
    }

    private static string InsertarAnotacionEnPagina(string pageDictBody, int widgetObjNum)
    {
        if (Regex.IsMatch(pageDictBody, @"/Annots\s*\["))
        {
            return Regex.Replace(pageDictBody, @"/Annots\s*\[([^\]]*)\]", m => $"/Annots [{m.Groups[1].Value.Trim()} {widgetObjNum} 0 R]", RegexOptions.Singleline);
        }
        return $"{pageDictBody} /Annots [{widgetObjNum} 0 R]";
    }

    private static string InsertarAcroFormEnCatalog(string rootDictBody, int widgetObjNum, string pdfText)
    {
        string existingFields = string.Empty;
        var inlineAcro = Regex.Match(rootDictBody, @"/AcroForm\s*<<(.*?)>>", RegexOptions.Singleline);
        if (inlineAcro.Success)
        {
            var fm = Regex.Match(inlineAcro.Groups[1].Value, @"/Fields\s*\[([^\]]*)\]", RegexOptions.Singleline);
            if (fm.Success) existingFields = fm.Groups[1].Value.Trim();
        }
        else
        {
            var refAcro = Regex.Match(rootDictBody, @"/AcroForm\s+(\d+)\s+0\s+R");
            if (refAcro.Success)
            {
                int acroObjNum = int.Parse(refAcro.Groups[1].Value, CultureInfo.InvariantCulture);
                string? acroDict = ExtraerDiccionarioObjeto(pdfText, acroObjNum);
                if (!string.IsNullOrWhiteSpace(acroDict))
                {
                    var fm = Regex.Match(acroDict, @"/Fields\s*\[([^\]]*)\]", RegexOptions.Singleline);
                    if (fm.Success) existingFields = fm.Groups[1].Value.Trim();
                }
            }
        }

        string fieldsCombined = string.IsNullOrWhiteSpace(existingFields)
            ? $"{widgetObjNum} 0 R"
            : $"{existingFields} {widgetObjNum} 0 R";

        string sinAcro = Regex.Replace(rootDictBody, @"/AcroForm\s*(?:<<.*?>>|\d+\s+0\s+R)", string.Empty, RegexOptions.Singleline).Trim();
        return $"{sinAcro} /AcroForm << /Fields [{fieldsCombined}] /SigFlags 3 >>";
    }

    /// <summary>
    /// Extrae el nombre completo limpio del titular desde el certificado X.509 (priorizando G + SN de RENIEC
    /// sin sufijos técnicos como "FIR 12345678 hard").
    /// </summary>
    public static string ExtraerNombreVisibleTitular(X509Certificate2 cert)
    {
        string subj = cert.Subject ?? string.Empty;
        string? given = ExtraerAtributoDn(subj, "G");
        string? surname = ExtraerAtributoDn(subj, "SN");
        if (!string.IsNullOrWhiteSpace(given) && !string.IsNullOrWhiteSpace(surname))
        {
            return $"{given.Trim()} {surname.Trim()}";
        }

        string cn = ExtraerCnOValor(subj);
        // Limpiar sufijos técnicos de certificados RENIEC (ej. " FIR 00000000 hard", " AUT ... hard")
        cn = Regex.Replace(cn, @"\s+(?:FIR|AUT|CIF)\s+\d{8}\s+hard\s*$", string.Empty, RegexOptions.IgnoreCase).Trim();
        return string.IsNullOrWhiteSpace(cn) ? "Titular Certificado" : cn;
    }

    private static string? ExtraerAtributoDn(string distinguishedName, string key)
    {
        var m = Regex.Match(distinguishedName ?? string.Empty, $@"(?:^|,\s*){Regex.Escape(key)}=([^,]+)", RegexOptions.IgnoreCase);
        return m.Success ? m.Groups[1].Value.Trim() : null;
    }

    /// <summary>
    /// Escapa una cadena para literales PDF con WinAnsiEncoding preservando Ñ y tildes en español mediante octales PDF.
    /// </summary>
    public static string EscaparPdfWinAnsi(string texto)
    {
        if (string.IsNullOrEmpty(texto)) return string.Empty;
        var sb = new StringBuilder(texto.Length + 16);
        foreach (char ch in texto)
        {
            switch (ch)
            {
                case '\\': sb.Append(@"\\"); break;
                case '(': sb.Append(@"\("); break;
                case ')': sb.Append(@"\)"); break;
                case '—':
                case '–': sb.Append('-'); break;
                default:
                    if (ch >= 0x20 && ch <= 0x7E)
                    {
                        sb.Append(ch);
                    }
                    else if (ch >= 0xA0 && ch <= 0xFF)
                    {
                        // WinAnsiEncoding coincide 1:1 con Latin-1 en 0xA0..0xFF (ÁÉÍÓÚÑáéíóúñÜü°)
                        sb.Append('\\');
                        sb.Append(Convert.ToString((int)ch, 8).PadLeft(3, '0'));
                    }
                    else
                    {
                        sb.Append(' ');
                    }
                    break;
            }
        }
        return sb.ToString();
    }

    private static string ExtraerCnOValor(string distinguishedName)
    {
        var m = Regex.Match(distinguishedName ?? string.Empty, @"CN=([^,]+)", RegexOptions.IgnoreCase);
        return m.Success ? m.Groups[1].Value.Trim() : (distinguishedName ?? "Titular");
    }

    private static PadesSignPdfReport CrearErrorFirma(
        EstadoOperacionFirma estado,
        string rutaOriginal,
        string resumen,
        string? sha256Original = null,
        string? huella = null,
        string? emisor = null,
        string? proveedor = null,
        bool confirmado = false,
        string? detalleError = null) => new(
            VersionComponente: HardwareDiagnosticOrchestrator.VersionComponente,
            EjecutadoEn: DateTimeOffset.Now,
            EstadoOperacion: estado,
            Resumen: resumen,
            RutaPdfOriginal: rutaOriginal,
            RutaPdfFirmado: null,
            Sha256PdfOriginalHex: sha256Original,
            Sha256PdfFirmadoHex: null,
            PdfOriginalPreservadoIntegro: true,
            PerfilPades: "PAdES Baseline B-B (ETSI EN 319 142-1)",
            SubFilter: "ETSI.CAdES.detached",
            AlgoritmoFirma: null,
            ProveedorCriptografico: proveedor,
            HuellaCertificadoUsado: huella,
            EmisorCertificadoUsado: emisor,
            ByteRange: null,
            TamanoCmsBytes: 0,
            RepresentacionVisibleIncluida: false,
            ConfirmacionTitularRecibida: confirmado,
            PinCapturadoOAlmacenado: false,
            ClavePrivadaExportada: false,
            ReintentoAutomaticoPinRealizado: false,
            AccesoDg7Realizado: false,
            VerificacionPosterior: null,
            DetalleError: detalleError
        );

    private static PadesVerifyPdfReport ConstruirReporteVerificacionFallido(
        string ruta,
        string sha256,
        List<string> hallazgos,
        bool estructuraValida = false,
        string? subFilter = null,
        long[]? byteRange = null) => new(
            VersionComponente: HardwareDiagnosticOrchestrator.VersionComponente,
            EjecutadoEn: DateTimeOffset.Now,
            RutaPdfVerificado: ruta,
            Sha256ArchivoHex: sha256,
            EstadoGlobal: EstadoVerificacionPades.INVALIDA,
            Resumen: $"Firma PDF INVÁLIDA: {string.Join(" | ", hallazgos)}",
            EstructuraFirmaPdfValida: estructuraValida,
            SubFilterCadesDetached: string.Equals(subFilter, "ETSI.CAdES.detached", StringComparison.Ordinal),
            SubFilterDetectado: subFilter,
            ByteRangeValidoYCubreRevision: false,
            ByteRange: byteRange,
            ModificacionesPosterioresDetectadas: false,
            CorrespondenciaCmsConContenido: false,
            FirmaCriptograficamenteValida: false,
            AtributoSigningCertificateV2Valido: false,
            CadenaConfianzaValidada: false,
            DetalleCadenaConfianza: Array.Empty<string>(),
            RevocacionComprobada: false,
            DetalleRevocacion: "No comprobada en C2.3 (no se simulan consultas OCSP ni CRL).",
            SelloTiempoConfiable: false,
            DetalleSelloTiempo: "Sin sello de tiempo TSA.",
            CumplimientoPerfilPades: "NO_CUMPLE_PADES_B_B",
            EstadoIndeterminado: false,
            ValidezInstitucionalOAcreditacionIofe: false,
            AlgoritmoFirmaDetectado: null,
            EmisorCertificado: null,
            HuellaCertificadoSha1: null,
            ValidoDesde: null,
            ValidoHasta: null,
            CertificadoVigenteAhora: false,
            HallazgosYErrores: hallazgos
        );
}
