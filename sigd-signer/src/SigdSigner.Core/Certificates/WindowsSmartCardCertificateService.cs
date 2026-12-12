using System.Security.Cryptography.X509Certificates;
using Microsoft.Win32;
using SigdSigner.Core.Models;

namespace SigdSigner.Core.Certificates;

public interface ISmartCardCertificateService
{
    MiddlewareDetectionInfo DetectarMiddlewareDnie();
    IReadOnlyList<CertificateMetadataInfo> ConsultarCertificadosFirma();
}

/// <summary>
/// Inspecciona el registro de Windows y el almacén público CurrentUser\My
/// para detectar middleware de DNIe y certificados de firma disponibles.
/// Nunca solicita PIN, nunca accede a claves privadas ni lee DG7.
/// </summary>
public sealed class WindowsSmartCardCertificateService : ISmartCardCertificateService
{
    private static readonly string[] PalabrasClaveMiddleware =
    [
        "DNIE", "RENIEC", "BIT4", "IDEMIA", "OBERTHUR", "IASECC", "IAS-ECC", "PERU", "SMARTCARD"
    ];

    private static readonly string[] PrefijosDllConocidos =
    [
        "bit4", "dnie", "idemia", "oberthur", "reniec", "pkcs11", "asepkcs", "cardos", "etpkcs11", "iasecc", "otcs", "awp"
    ];

    public MiddlewareDetectionInfo DetectarMiddlewareDnie()
    {
        var entradasRegistro = new List<string>();
        var bibliotecas = new List<string>();
        bool baseProviderDisponible = false;

        if (OperatingSystem.IsWindows())
        {
            baseProviderDisponible = ExisteSubclave(
                RegistryHive.LocalMachine,
                RegistryView.Registry64,
                @"SOFTWARE\Microsoft\Cryptography\Defaults\Provider\Microsoft Base Smart Card Crypto Provider")
                || ExisteSubclave(
                    RegistryHive.LocalMachine,
                    RegistryView.Registry64,
                    @"SYSTEM\CurrentControlSet\Control\Cryptography\Providers\Microsoft Smart Card Key Storage Provider");

            InspeccionarCalaisSmartCards(RegistryView.Registry64, entradasRegistro, bibliotecas);
            InspeccionarCalaisSmartCards(RegistryView.Registry32, entradasRegistro, bibliotecas);

            InspeccionarDirectorioDlls(Environment.GetFolderPath(Environment.SpecialFolder.System), bibliotecas);
            InspeccionarDirectorioDlls(Environment.GetFolderPath(Environment.SpecialFolder.SystemX86), bibliotecas);
        }

        var unicasRegistro = entradasRegistro.Distinct(StringComparer.OrdinalIgnoreCase).OrderBy(x => x).ToList();
        var unicasDlls = bibliotecas.Distinct(StringComparer.OrdinalIgnoreCase).OrderBy(x => x).ToList();
        bool middlewareDetectado = unicasRegistro.Count > 0 || unicasDlls.Count > 0;

        string detalle = middlewareDetectado
            ? $"Se detectaron {unicasRegistro.Count} entrada(s) de tarjeta inteligente en registro y {unicasDlls.Count} biblioteca(s) minidriver/PKCS#11."
            : (baseProviderDisponible
                ? "Windows cuenta con Microsoft Base Smart Card CSP/KSP, pero no se detectó middleware/minidriver específico del DNIe peruano (RENIEC/IDEMIA/Bit4id) instalado en el equipo."
                : "No se detectó proveedor base de tarjetas inteligentes ni middleware del DNIe en el equipo.");

        return new MiddlewareDetectionInfo(
            MiddlewareDetectado: middlewareDetectado,
            SmartCardBaseProviderDisponible: baseProviderDisponible,
            EntradasRegistroDetectadas: unicasRegistro,
            BibliotecasPkcs11OMinidriverDetectadas: unicasDlls,
            Detalle: detalle
        );
    }

    public IReadOnlyList<CertificateMetadataInfo> ConsultarCertificadosFirma()
    {
        var resultados = new List<CertificateMetadataInfo>();
        try
        {
            // OpenFlags.ReadOnly | OpenExistingOnly lee metadatos X.509 públicos sin invocar diálogo de PIN.
            using var store = new X509Store(StoreName.My, StoreLocation.CurrentUser);
            store.Open(OpenFlags.ReadOnly | OpenFlags.OpenExistingOnly);

            var ahora = DateTimeOffset.UtcNow;
            foreach (var cert in store.Certificates)
            {
                if (EsCertificadoDesarrolloLocal(cert))
                {
                    continue;
                }
                var info = ExtraerMetadatosSeguro(cert, ahora);
                if (info.EsCertificadoFirma || info.EsEmisorReniecOInstitucional)
                {
                    resultados.Add(info);
                }
            }
        }
        catch
        {
            // Si el almacén no existe o no es accesible, devolvemos colección vacía sin simular certificados.
        }

        return resultados;
    }

    internal static bool EsCertificadoDesarrolloLocal(X509Certificate2 cert)
    {
        var subj = (cert.Subject ?? string.Empty).Trim();
        var iss = (cert.Issuer ?? string.Empty).Trim();
        if (string.Equals(subj, iss, StringComparison.OrdinalIgnoreCase)
            && subj.Contains("CN=localhost", StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }
        return false;
    }

    internal static CertificateMetadataInfo ExtraerMetadatosSeguro(X509Certificate2 cert, DateTimeOffset ahoraUtc)
    {
        var usos = new List<string>();
        bool esFirma = false;

        foreach (var ext in cert.Extensions)
        {
            if (ext is X509KeyUsageExtension ku)
            {
                var flags = ku.KeyUsages;
                if ((flags & X509KeyUsageFlags.DigitalSignature) != 0)
                {
                    usos.Add("DigitalSignature");
                    esFirma = true;
                }
                if ((flags & X509KeyUsageFlags.NonRepudiation) != 0)
                {
                    usos.Add("NonRepudiation");
                    esFirma = true;
                }
                if ((flags & X509KeyUsageFlags.KeyEncipherment) != 0)
                {
                    usos.Add("KeyEncipherment");
                }
            }
        }

        var emisor = cert.Issuer ?? string.Empty;
        var emisorUpper = emisor.ToUpperInvariant();
        bool esReniec = emisorUpper.Contains("RENIEC", StringComparison.Ordinal)
            || emisorUpper.Contains("EREP", StringComparison.Ordinal)
            || emisorUpper.Contains("ENTIDAD DE CERTIFICACION NACIONAL", StringComparison.Ordinal)
            || emisorUpper.Contains("ECEREP", StringComparison.Ordinal)
            || emisorUpper.Contains("INDECOPI", StringComparison.Ordinal);

        var validoDesde = new DateTimeOffset(cert.NotBefore.ToUniversalTime(), TimeSpan.Zero);
        var validoHasta = new DateTimeOffset(cert.NotAfter.ToUniversalTime(), TimeSpan.Zero);
        bool vigente = ahoraUtc >= validoDesde && ahoraUtc <= validoHasta;

        return new CertificateMetadataInfo(
            Sujeto: cert.Subject ?? string.Empty,
            Emisor: emisor,
            NumeroSerie: cert.SerialNumber ?? string.Empty,
            HuellaSha1: cert.Thumbprint ?? string.Empty,
            ValidoDesde: validoDesde,
            ValidoHasta: validoHasta,
            VigenteAhora: vigente,
            TieneClavePrivadaAsociada: cert.HasPrivateKey,
            EsCertificadoFirma: esFirma,
            EsEmisorReniecOInstitucional: esReniec,
            UsosClave: usos
        );
    }

    private static bool ExisteSubclave(RegistryHive hive, RegistryView view, string path)
    {
        if (!OperatingSystem.IsWindows()) return false;
        try
        {
            using var baseKey = RegistryKey.OpenBaseKey(hive, view);
            using var sub = baseKey.OpenSubKey(path, writable: false);
            return sub is not null;
        }
        catch
        {
            return false;
        }
    }

    private static void InspeccionarCalaisSmartCards(RegistryView view, List<string> entradas, List<string> dlls)
    {
        if (!OperatingSystem.IsWindows()) return;
        try
        {
            using var baseKey = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, view);
            using var calais = baseKey.OpenSubKey(@"SOFTWARE\Microsoft\Cryptography\Calais\SmartCards", writable: false);
            if (calais is null) return;

            foreach (var cardName in calais.GetSubKeyNames())
            {
                using var cardKey = calais.OpenSubKey(cardName, writable: false);
                var provider = cardKey?.GetValue("Crypto Provider")?.ToString() ?? string.Empty;
                var minidriver = cardKey?.GetValue("80000001")?.ToString() ?? string.Empty;

                var texto = $"{cardName} {provider} {minidriver}".ToUpperInvariant();
                if (PalabrasClaveMiddleware.Any(k => texto.Contains(k, StringComparison.Ordinal)))
                {
                    entradas.Add($"{cardName} [{view}] -> Provider={provider}, Minidriver={minidriver}");
                    if (!string.IsNullOrWhiteSpace(minidriver))
                    {
                        dlls.Add(minidriver);
                    }
                }
            }
        }
        catch
        {
            // Ignorar errores de permisos en claves no accesibles.
        }
    }

    private static void InspeccionarDirectorioDlls(string? directory, List<string> dlls)
    {
        if (string.IsNullOrWhiteSpace(directory) || !Directory.Exists(directory)) return;
        try
        {
            foreach (var file in Directory.EnumerateFiles(directory, "*.dll"))
            {
                var name = Path.GetFileName(file);
                var lower = name.ToLowerInvariant();
                if (PrefijosDllConocidos.Any(p => lower.Contains(p, StringComparison.Ordinal))
                    && !lower.Contains("crypto", StringComparison.Ordinal)
                    && !lower.Contains("crypt", StringComparison.Ordinal))
                {
                    dlls.Add(file);
                }
            }
        }
        catch
        {
            // Ignorar directorios sin acceso.
        }
    }
}
