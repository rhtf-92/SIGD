using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using SigdSigner.Core.Certificates;
using SigdSigner.Core.Models;
using SigdSigner.Core.Pcsc;
using SigdSigner.Core.Services;

namespace SigdSigner.Core.Signing;

/// <summary>
/// Motor nativo de firma criptográfica de prueba (IMP-04 C2.2) sobre Windows CNG / CryptoAPI.
/// - Usa SHA-256 con el algoritmo compatible del certificado (RSA PKCS#1 v1.5 o ECDSA).
/// - Nunca exporta la clave privada ni captura, almacena o transmite el PIN.
/// - Nunca realiza reintentos automáticos de PIN.
/// - Verifica independientemente la firma con la clave pública y confirma rechazo de mensaje alterado.
/// </summary>
public sealed class NativeCryptographicSignService
{
    private readonly IPcscReaderService _pcscService;
    private readonly ISmartCardCertificateService _certService;

    public NativeCryptographicSignService(
        IPcscReaderService pcscService,
        ISmartCardCertificateService certService)
    {
        _pcscService = pcscService;
        _certService = certService;
    }

    public static string GenerarMensajeSinteticoPrueba()
    {
        string ejecucionId = Guid.NewGuid().ToString("N");
        string utc = DateTimeOffset.UtcNow.ToString("O");
        return $"SIGD-SIGNER-C2.2-TEST|NO-INSTITUCIONAL|EXEC={ejecucionId}|UTC={utc}|HOST={Environment.MachineName}";
    }

    public CryptographicSignTestReport EjecutarPruebaFirmaEnAlmacenWindows(
        string? huellaSolicitada,
        Func<IReadOnlyList<ClassifiedCertificateInfo>, ClassifiedCertificateInfo?> selectorSiMultiples,
        Func<ClassifiedCertificateInfo, string, string, bool> confirmarTitular)
    {
        var selector = new CertificateSelectionService(_pcscService, _certService);
        var catalogo = selector.ListarYClasificarCertificados();

        if (!catalogo.TarjetaDnieFisicamentePresente)
        {
            return CrearReporteError(
                EstadoOperacionFirma.TARJETA_RETIRADA,
                $"No se puede firmar: no se detectó un DNIe físicamente insertado en el lector PC/SC ({catalogo.EstadoHardwareActual}).",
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
                return CrearReporteError(
                    EstadoOperacionFirma.CERTIFICADO_INCORRECTO,
                    $"No se encontró ningún certificado con huella '{norm}' en el almacén CurrentUser\\My.");
            }
        }
        else
        {
            var aptos = catalogo.Certificados.Where(c => c.AptoParaFirmaDocumental).ToList();
            if (aptos.Count == 0)
            {
                bool hayProveedorFaltante = catalogo.Certificados.Any(c =>
                    c.Proposito == PropositoCertificado.FIRMA_DOCUMENTAL
                    && c.ProveedorCriptografico is { ExisteProveedorEnSistema: false });

                return CrearReporteError(
                    hayProveedorFaltante ? EstadoOperacionFirma.PROVEEDOR_NO_DISPONIBLE : EstadoOperacionFirma.CERTIFICADO_INCORRECTO,
                    hayProveedorFaltante
                        ? "El proveedor criptográfico del certificado de firma documental no está disponible en Windows."
                        : "No se encontró ningún certificado apto para firma documental (NonRepudiation vigente vinculado al DNIe insertado).");
            }

            elegido = aptos.Count == 1 ? aptos[0] : selectorSiMultiples(aptos);
            if (elegido is null)
            {
                return CrearReporteError(
                    EstadoOperacionFirma.FIRMA_CANCELADA,
                    "Operación cancelada por el titular durante la selección del certificado.");
            }
        }

        if (!elegido.AptoParaFirmaDocumental)
        {
            var estado = elegido.PosibleCacheSinTarjeta
                ? EstadoOperacionFirma.TARJETA_RETIRADA
                : (elegido.ProveedorCriptografico is { ExisteProveedorEnSistema: false }
                    ? EstadoOperacionFirma.PROVEEDOR_NO_DISPONIBLE
                    : EstadoOperacionFirma.CERTIFICADO_INCORRECTO);

            return CrearReporteError(
                estado,
                $"Certificado rechazado para firma documental ({elegido.Proposito}): {string.Join(" | ", elegido.MotivosRechazo)}",
                huella: elegido.HuellaSha1,
                emisor: elegido.Emisor,
                proveedor: elegido.ProveedorCriptografico?.NombreProveedor);
        }

        using var store = new X509Store(StoreName.My, StoreLocation.CurrentUser);
        store.Open(OpenFlags.ReadOnly | OpenFlags.OpenExistingOnly);
        var certReal = store.Certificates
            .Cast<X509Certificate2>()
            .FirstOrDefault(c => string.Equals(c.Thumbprint, elegido.HuellaSha1, StringComparison.OrdinalIgnoreCase));

        if (certReal is null)
        {
            return CrearReporteError(
                EstadoOperacionFirma.TARJETA_RETIRADA,
                "El certificado seleccionado dejó de estar disponible en el almacén antes de firmar (posible retiro de tarjeta).");
        }

        string mensaje = GenerarMensajeSinteticoPrueba();
        return FirmarYVerificarConCertificado(certReal, elegido, mensaje, confirmarTitular);
    }

    public static CryptographicSignTestReport FirmarYVerificarConCertificado(
        X509Certificate2 cert,
        ClassifiedCertificateInfo clasificacion,
        string mensajeSintetico,
        Func<ClassifiedCertificateInfo, string, string, bool> confirmarTitular)
    {
        byte[] mensajeBytes = Encoding.UTF8.GetBytes(mensajeSintetico);
        string sha256Hex = Convert.ToHexString(SHA256.HashData(mensajeBytes)).ToLowerInvariant();
        string? provNombre = clasificacion.ProveedorCriptografico?.NombreProveedor;

        if (clasificacion.PosibleCacheSinTarjeta)
        {
            return CrearReporteError(
                EstadoOperacionFirma.TARJETA_RETIRADA,
                "Rechazado por protección anti-caché: no hay DNIe físicamente insertado.",
                mensajeSintetico, sha256Hex, provNombre, clasificacion.HuellaSha1, clasificacion.Emisor);
        }

        if (clasificacion.ProveedorCriptografico is { ExisteProveedorEnSistema: false })
        {
            return CrearReporteError(
                EstadoOperacionFirma.PROVEEDOR_NO_DISPONIBLE,
                $"Proveedor criptográfico no disponible: {provNombre}",
                mensajeSintetico, sha256Hex, provNombre, clasificacion.HuellaSha1, clasificacion.Emisor);
        }

        if (!clasificacion.AptoParaFirmaDocumental)
        {
            return CrearReporteError(
                EstadoOperacionFirma.CERTIFICADO_INCORRECTO,
                $"Certificado no autorizado para firma documental ({clasificacion.Proposito}): {string.Join(" | ", clasificacion.MotivosRechazo)}",
                mensajeSintetico, sha256Hex, provNombre, clasificacion.HuellaSha1, clasificacion.Emisor);
        }

        // Confirmación explícita obligatoria antes de invocar la clave privada o el prompt de PIN de Windows.
        bool confirmado = confirmarTitular(clasificacion, mensajeSintetico, sha256Hex);
        if (!confirmado)
        {
            return CrearReporteError(
                EstadoOperacionFirma.FIRMA_CANCELADA,
                "Firma cancelada por el titular antes de acceder al DNIe.",
                mensajeSintetico, sha256Hex, provNombre, clasificacion.HuellaSha1, clasificacion.Emisor);
        }

        // ÚNICO intento criptográfico (cero reintentos automáticos de PIN).
        byte[] firmaBytes;
        string algoritmoFirma;
        try
        {
            if (clasificacion.AlgoritmoClavePublica == "RSA")
            {
                using var rsaPriv = cert.GetRSAPrivateKey();
                if (rsaPriv is null)
                {
                    return CrearReporteError(
                        EstadoOperacionFirma.PROVEEDOR_NO_DISPONIBLE,
                        "No se pudo obtener el manejador de clave privada RSA del proveedor criptográfico del DNIe.",
                        mensajeSintetico, sha256Hex, provNombre, clasificacion.HuellaSha1, clasificacion.Emisor,
                        confirmado: true);
                }

                algoritmoFirma = "RSASSA-PKCS1-v1_5-SHA256";
                firmaBytes = rsaPriv.SignData(mensajeBytes, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
            }
            else if (clasificacion.AlgoritmoClavePublica == "ECDSA")
            {
                using var ecdsaPriv = cert.GetECDsaPrivateKey();
                if (ecdsaPriv is null)
                {
                    return CrearReporteError(
                        EstadoOperacionFirma.PROVEEDOR_NO_DISPONIBLE,
                        "No se pudo obtener el manejador de clave privada ECDSA del proveedor criptográfico del DNIe.",
                        mensajeSintetico, sha256Hex, provNombre, clasificacion.HuellaSha1, clasificacion.Emisor,
                        confirmado: true);
                }

                algoritmoFirma = "ECDSA-SHA256";
                firmaBytes = ecdsaPriv.SignData(mensajeBytes, HashAlgorithmName.SHA256);
            }
            else
            {
                return CrearReporteError(
                    EstadoOperacionFirma.CERTIFICADO_INCORRECTO,
                    $"Algoritmo no soportado: {clasificacion.AlgoritmoClavePublica}",
                    mensajeSintetico, sha256Hex, provNombre, clasificacion.HuellaSha1, clasificacion.Emisor,
                    confirmado: true);
            }
        }
        catch (CryptographicException ex)
        {
            var estadoMapeado = ClasificarExcepcionCriptografica(ex);
            return CrearReporteError(
                estadoMapeado,
                DescribirFalloOperacion(estadoMapeado),
                mensajeSintetico, sha256Hex, provNombre, clasificacion.HuellaSha1, clasificacion.Emisor,
                confirmado: true,
                detalleError: $"HResult=0x{unchecked((uint)ex.HResult):X8} | {ex.Message}");
        }

        // Verificación independiente exclusivamente con la clave pública del certificado
        var (verifPositiva, rechazaAlterado) = VerificarFirmaConClavePublica(cert, algoritmoFirma, mensajeBytes, firmaBytes);
        if (!verifPositiva || !rechazaAlterado)
        {
            return new CryptographicSignTestReport(
                VersionComponente: HardwareDiagnosticOrchestrator.VersionComponente,
                EjecutadoEn: DateTimeOffset.Now,
                EstadoOperacion: EstadoOperacionFirma.ERROR_VERIFICACION,
                Resumen: "La firma generada no superó la verificación criptográfica independiente con la clave pública.",
                MensajeSinteticoPrueba: mensajeSintetico,
                Sha256MensajeHex: sha256Hex,
                AlgoritmoFirma: algoritmoFirma,
                ProveedorCriptografico: provNombre ?? "Windows CNG/CryptoAPI",
                HuellaCertificadoUsado: clasificacion.HuellaSha1,
                EmisorCertificadoUsado: clasificacion.Emisor,
                FirmaBase64Preview: Convert.ToBase64String(firmaBytes)[..Math.Min(48, Convert.ToBase64String(firmaBytes).Length)] + "...",
                TamanoFirmaBytes: firmaBytes.Length,
                VerificacionPositivaValida: verifPositiva,
                MensajeAlteradoRechazado: rechazaAlterado,
                ConfirmacionTitularRecibida: true,
                PinCapturadoOAlmacenado: false,
                ClavePrivadaExportada: false,
                ReintentoAutomaticoPinRealizado: false,
                AccesoDg7Realizado: false,
                DetalleError: $"verifPositiva={verifPositiva}, rechazaAlterado={rechazaAlterado}"
            );
        }

        string b64 = Convert.ToBase64String(firmaBytes);
        string preview = b64.Length > 48 ? b64[..48] + "..." : b64;

        return new CryptographicSignTestReport(
            VersionComponente: HardwareDiagnosticOrchestrator.VersionComponente,
            EjecutadoEn: DateTimeOffset.Now,
            EstadoOperacion: EstadoOperacionFirma.FIRMA_EXITOSA,
            Resumen: "Firma criptográfica nativa SHA-256 generada y verificada independientemente con la clave pública (rechaza mensaje alterado).",
            MensajeSinteticoPrueba: mensajeSintetico,
            Sha256MensajeHex: sha256Hex,
            AlgoritmoFirma: algoritmoFirma,
            ProveedorCriptografico: provNombre ?? "Windows CNG/CryptoAPI",
            HuellaCertificadoUsado: clasificacion.HuellaSha1,
            EmisorCertificadoUsado: clasificacion.Emisor,
            FirmaBase64Preview: preview,
            TamanoFirmaBytes: firmaBytes.Length,
            VerificacionPositivaValida: true,
            MensajeAlteradoRechazado: true,
            ConfirmacionTitularRecibida: true,
            PinCapturadoOAlmacenado: false,
            ClavePrivadaExportada: false,
            ReintentoAutomaticoPinRealizado: false,
            AccesoDg7Realizado: false,
            DetalleError: null
        );
    }

    public static (bool VerificacionPositiva, bool MensajeAlteradoRechazado) VerificarFirmaConClavePublica(
        X509Certificate2 cert,
        string algoritmoFirma,
        byte[] mensajeOriginal,
        byte[] firmaBytes)
    {
        byte[] mensajeAlterado = (byte[])mensajeOriginal.Clone();
        if (mensajeAlterado.Length > 0)
        {
            mensajeAlterado[^1] ^= 0x01;
        }

        if (algoritmoFirma.StartsWith("RSA", StringComparison.OrdinalIgnoreCase))
        {
            using var rsaPub = cert.GetRSAPublicKey();
            if (rsaPub is null) return (false, false);

            bool okOriginal = rsaPub.VerifyData(mensajeOriginal, firmaBytes, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
            bool okAlterado = rsaPub.VerifyData(mensajeAlterado, firmaBytes, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
            return (okOriginal, !okAlterado);
        }

        if (algoritmoFirma.StartsWith("ECDSA", StringComparison.OrdinalIgnoreCase))
        {
            using var ecdsaPub = cert.GetECDsaPublicKey();
            if (ecdsaPub is null) return (false, false);

            bool okOriginal = ecdsaPub.VerifyData(mensajeOriginal, firmaBytes, HashAlgorithmName.SHA256);
            bool okAlterado = ecdsaPub.VerifyData(mensajeAlterado, firmaBytes, HashAlgorithmName.SHA256);
            return (okOriginal, !okAlterado);
        }

        return (false, false);
    }

    public static EstadoOperacionFirma ClasificarExcepcionCriptografica(CryptographicException ex)
    {
        uint hr = unchecked((uint)ex.HResult);
        string msg = (ex.Message ?? string.Empty).ToUpperInvariant();

        // Cancelación explícita del titular (SCARD_W_CANCELLED_BY_USER, ERROR_CANCELLED, NTE_USER_CANCELLED)
        if (hr is 0x8010006E or 0x800704C7 or 0x80090036
            || msg.Contains("CANCEL", StringComparison.Ordinal)
            || msg.Contains("CANCELAD", StringComparison.Ordinal))
        {
            return EstadoOperacionFirma.FIRMA_CANCELADA;
        }

        // PIN bloqueado (SCARD_W_CHV_BLOCKED = 0x8010006C) — nunca reintentar
        if (hr is 0x8010006C
            || msg.Contains("CHV_BLOCKED", StringComparison.Ordinal)
            || msg.Contains("BLOCKED", StringComparison.Ordinal)
            || msg.Contains("BLOQUEAD", StringComparison.Ordinal))
        {
            return EstadoOperacionFirma.PIN_BLOQUEADO;
        }

        // PIN incorrecto (SCARD_W_WRONG_CHV = 0x8010006B) — nunca reintentar automáticamente
        if (hr is 0x8010006B
            || msg.Contains("WRONG_CHV", StringComparison.Ordinal)
            || msg.Contains("WRONG PIN", StringComparison.Ordinal)
            || msg.Contains("PIN INCORRECT", StringComparison.Ordinal))
        {
            return EstadoOperacionFirma.PIN_INCORRECTO;
        }

        // Tarjeta reiniciada o intercambiada durante la sesión (SCARD_W_RESET_CARD = 0x80100068)
        if (hr is 0x80100068
            || msg.Contains("RESET_CARD", StringComparison.Ordinal))
        {
            return EstadoOperacionFirma.TARJETA_CAMBIADA;
        }

        // Tarjeta retirada / sin tarjeta / sin respuesta (SCARD_W_REMOVED_CARD, SCARD_E_NO_SMARTCARD, SCARD_W_UNRESPONSIVE_CARD, SCARD_W_UNPOWERED_CARD)
        if (hr is 0x80100069 or 0x8010000C or 0x80100066 or 0x80100067
            || msg.Contains("REMOVED", StringComparison.Ordinal)
            || msg.Contains("RETIRAD", StringComparison.Ordinal)
            || msg.Contains("NO SMARTCARD", StringComparison.Ordinal)
            || msg.Contains("TARJETA INTELIGENTE", StringComparison.Ordinal))
        {
            return EstadoOperacionFirma.TARJETA_RETIRADA;
        }

        // Servicio PC/SC o middleware ausente (SCARD_E_NO_SERVICE=0x8010001D, SCARD_E_SERVICE_STOPPED=0x8010001E)
        if (hr is 0x8010001D or 0x8010001E)
        {
            return EstadoOperacionFirma.MIDDLEWARE_FALTANTE;
        }

        // Contexto silencioso o proveedor/minidriver no disponible (NTE_SILENT_CONTEXT=0x80090022, NTE_BAD_KEYSET=0x80090016, NTE_PROV_TYPE_NOT_DEF=0x80090017)
        return EstadoOperacionFirma.PROVEEDOR_NO_DISPONIBLE;
    }

    public static string DescribirFalloOperacion(EstadoOperacionFirma estado) => estado switch
    {
        EstadoOperacionFirma.FIRMA_CANCELADA => "Operación de firma cancelada por el titular en el diálogo seguro local (sin reintentos automáticos).",
        EstadoOperacionFirma.PIN_INCORRECTO => "PIN del DNIe rechazado por el chip (SCARD_W_WRONG_CHV). No se realizó ningún reintento automático para proteger su tarjeta.",
        EstadoOperacionFirma.PIN_BLOQUEADO => "El PIN del DNIe se encuentra bloqueado (SCARD_W_CHV_BLOCKED). Desbloquee la tarjeta con su PUK en software oficial de RENIEC antes de volver a intentar.",
        EstadoOperacionFirma.TARJETA_CAMBIADA => "La tarjeta DNIe fue reiniciada o reemplazada durante la operación. Vuelva a detectar el certificado de la tarjeta actual.",
        EstadoOperacionFirma.TARJETA_RETIRADA => "La tarjeta DNIe fue retirada o dejó de responder durante la operación criptográfica.",
        EstadoOperacionFirma.MIDDLEWARE_FALTANTE => "Falta instalar o habilitar el minidriver/middleware del DNIe para Windows Smart Card KSP.",
        EstadoOperacionFirma.PROVEEDOR_NO_DISPONIBLE => "El proveedor criptográfico del DNIe no pudo completar la operación (verifique contexto interactivo de Windows y minidriver; sin reintentos automáticos de PIN).",
        _ => "Error durante la operación de firma."
    };

    private static CryptographicSignTestReport CrearReporteError(
        EstadoOperacionFirma estado,
        string resumen,
        string? mensaje = null,
        string? sha256 = null,
        string? proveedor = null,
        string? huella = null,
        string? emisor = null,
        bool confirmado = false,
        string? detalleError = null) => new(
            VersionComponente: HardwareDiagnosticOrchestrator.VersionComponente,
            EjecutadoEn: DateTimeOffset.Now,
            EstadoOperacion: estado,
            Resumen: resumen,
            MensajeSinteticoPrueba: mensaje,
            Sha256MensajeHex: sha256,
            AlgoritmoFirma: null,
            ProveedorCriptografico: proveedor,
            HuellaCertificadoUsado: huella,
            EmisorCertificadoUsado: emisor,
            FirmaBase64Preview: null,
            TamanoFirmaBytes: 0,
            VerificacionPositivaValida: false,
            MensajeAlteradoRechazado: false,
            ConfirmacionTitularRecibida: confirmado,
            PinCapturadoOAlmacenado: false,
            ClavePrivadaExportada: false,
            ReintentoAutomaticoPinRealizado: false,
            AccesoDg7Realizado: false,
            DetalleError: detalleError
        );
}
