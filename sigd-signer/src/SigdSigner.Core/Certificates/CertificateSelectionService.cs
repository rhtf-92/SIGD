using System.Formats.Asn1;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using SigdSigner.Core.Models;
using SigdSigner.Core.Pcsc;
using SigdSigner.Core.Services;

namespace SigdSigner.Core.Certificates;

/// <summary>
/// Clasificación y selección estricta de certificados X.509 para firma documental (IMP-04 C2.2).
/// Nunca solicita PIN, nunca accede a claves privadas ni lee DG7.
/// </summary>
public sealed class CertificateSelectionService
{
    public const string OidReniecFirmaHardwareClass2 = "1.3.6.1.4.1.35300.2.1.3.1.2.103.1001.2";
    public const string OidEtsiNcpPlus = "0.4.0.2042.1.2";
    public const string OidEkuServerAuth = "1.3.6.1.5.5.7.3.1";
    public const string OidEkuClientAuth = "1.3.6.1.5.5.7.3.2";
    public const string OidEkuSmartCardLogon = "1.3.6.1.4.1.311.20.2.2";
    public const string OidCertificatePolicies = "2.5.29.32";

    private readonly IPcscReaderService _pcscService;
    private readonly ISmartCardCertificateService _certService;

    public CertificateSelectionService(
        IPcscReaderService pcscService,
        ISmartCardCertificateService certService)
    {
        _pcscService = pcscService;
        _certService = certService;
    }

    public CertificateCatalogReport ListarYClasificarCertificados()
    {
        var orchestrator = new HardwareDiagnosticOrchestrator(_pcscService, _certService);
        var hw = orchestrator.EjecutarDiagnostico();
        var lectoresConDnieInfo = hw.Lectores
            .Where(l => l.TarjetaPresente && !l.TarjetaMuda && l.EsDniePeruanoReconocido)
            .ToList();
        var lectoresConDnie = lectoresConDnieInfo.Select(l => l.NombreLector).ToList();
        bool dniePresente = lectoresConDnie.Count > 0;

        // Preflight PC/SC de solo lectura sin PIN para correlacionar huellas de la tarjeta físicamente insertada
        // e invalidar de inmediato certificados en caché de otro DNIe sin reiniciar SIGD.
        var huellasEnTarjetaFisica = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        if (dniePresente)
        {
            foreach (var lector in lectoresConDnieInfo)
            {
                var pre = PcscCertificatePreflightService.EjecutarPreflightSinPin(lector.NombreLector, lector.AtrHex);
                foreach (var h in pre.HuellasCertificadosEnChip)
                {
                    if (!string.IsNullOrWhiteSpace(h))
                    {
                        huellasEnTarjetaFisica.Add(h.Trim().ToUpperInvariant());
                    }
                }
            }
        }

        var clasificados = new List<ClassifiedCertificateInfo>();
        try
        {
            using var store = new X509Store(StoreName.My, StoreLocation.CurrentUser);
            store.Open(OpenFlags.ReadOnly | OpenFlags.OpenExistingOnly);
            var ahora = DateTimeOffset.UtcNow;

            foreach (var cert in store.Certificates)
            {
                var prov = WindowsCryptoProviderInspector.InspeccionarProveedor(cert);
                clasificados.Add(ClasificarCertificado(
                    cert,
                    prov,
                    dniePresente,
                    ahora,
                    requerirTarjetaFisica: true,
                    huellasPresentesEnTarjetaFisica: huellasEnTarjetaFisica.Count > 0 ? huellasEnTarjetaFisica : null));
            }
        }
        catch
        {
            // Almacén inaccesible: devolver colección vacía sin simular.
        }

        int aptos = clasificados.Count(c => c.AptoParaFirmaDocumental);
        int auth = clasificados.Count(c => c.Proposito == PropositoCertificado.AUTENTICACION);
        int cifrado = clasificados.Count(c => c.Proposito == PropositoCertificado.CIFRADO);
        int otrosRechazados = clasificados.Count - aptos - auth - cifrado;

        string resumen = dniePresente
            ? $"DNIe presente físicamente. {clasificados.Count} certificado(s) inspeccionado(s): {aptos} apto(s) para firma documental, {auth} autenticación, {cifrado} cifrado, {otrosRechazados} rechazado(s)/desarrollo."
            : $"Sin DNIe insertado físicamente ({hw.EstadoGeneral}). {clasificados.Count} certificado(s) en almacén Windows inspeccionado(s): 0 apto(s) para firma documental (protección anti-caché activa).";

        return new CertificateCatalogReport(
            VersionComponente: HardwareDiagnosticOrchestrator.VersionComponente,
            EjecutadoEn: DateTimeOffset.Now,
            EstadoHardwareActual: hw.EstadoGeneral,
            TarjetaDnieFisicamentePresente: dniePresente,
            LectoresConDnie: lectoresConDnie,
            TotalCertificadosInspeccionados: clasificados.Count,
            TotalAptosFirmaDocumental: aptos,
            TotalAutenticacion: auth,
            TotalCifrado: cifrado,
            TotalRechazadosODesarrollo: otrosRechazados,
            Certificados: clasificados,
            Resumen: resumen,
            AccesoPinRealizado: false,
            AccesoClavePrivadaRealizado: false,
            AccesoDg7Realizado: false
        );
    }

    public static ClassifiedCertificateInfo ClasificarCertificado(
        X509Certificate2 cert,
        CryptoProviderBindingInfo? proveedor,
        bool dnieFisicamentePresente,
        DateTimeOffset ahoraUtc,
        bool requerirTarjetaFisica = true,
        IReadOnlySet<string>? huellasPresentesEnTarjetaFisica = null)
    {
        var identidad = X509IdentityParser.ExtraerIdentidad(cert);
        var usosClave = new List<string>();
        var usosExtendidos = new List<string>();
        var politicas = new List<string>();

        bool tieneNonRepudiation = false;
        bool tieneDigitalSignature = false;
        bool tieneKeyEncipherment = false;
        bool tieneDataEncipherment = false;

        foreach (var ext in cert.Extensions)
        {
            if (ext is X509KeyUsageExtension ku)
            {
                var f = ku.KeyUsages;
                if ((f & X509KeyUsageFlags.NonRepudiation) != 0) { usosClave.Add("NonRepudiation"); tieneNonRepudiation = true; }
                if ((f & X509KeyUsageFlags.DigitalSignature) != 0) { usosClave.Add("DigitalSignature"); tieneDigitalSignature = true; }
                if ((f & X509KeyUsageFlags.KeyEncipherment) != 0) { usosClave.Add("KeyEncipherment"); tieneKeyEncipherment = true; }
                if ((f & X509KeyUsageFlags.DataEncipherment) != 0) { usosClave.Add("DataEncipherment"); tieneDataEncipherment = true; }
            }
            else if (ext is X509EnhancedKeyUsageExtension eku)
            {
                foreach (var oid in eku.EnhancedKeyUsages)
                {
                    if (!string.IsNullOrWhiteSpace(oid.Value))
                    {
                        usosExtendidos.Add(string.IsNullOrWhiteSpace(oid.FriendlyName) ? oid.Value : $"{oid.Value} ({oid.FriendlyName})");
                    }
                }
            }
            else if (ext.Oid?.Value == OidCertificatePolicies)
            {
                ExtraerOidsDePoliticas(ext.RawData, politicas);
            }
        }

        var (algoritmo, bits) = ObtenerAlgoritmoYTamano(cert);
        var validoDesde = new DateTimeOffset(cert.NotBefore.ToUniversalTime(), TimeSpan.Zero);
        var validoHasta = new DateTimeOffset(cert.NotAfter.ToUniversalTime(), TimeSpan.Zero);
        bool vigente = ahoraUtc >= validoDesde && ahoraUtc <= validoHasta;

        bool esDesarrollo = WindowsSmartCardCertificateService.EsCertificadoDesarrolloLocal(cert)
            || (usosExtendidos.Count == 1 && usosExtendidos[0].StartsWith(OidEkuServerAuth, StringComparison.Ordinal));

        bool esReniec = EsEmisorReniec(cert.Issuer);
        bool tienePoliticaFirmaHardware = politicas.Contains(OidReniecFirmaHardwareClass2, StringComparer.Ordinal)
            || politicas.Contains(OidEtsiNcpPlus, StringComparer.Ordinal);
        bool esEkuAutenticacion = usosExtendidos.Any(u =>
            u.StartsWith(OidEkuClientAuth, StringComparison.Ordinal) || u.StartsWith(OidEkuSmartCardLogon, StringComparison.Ordinal));

        PropositoCertificado proposito;
        if (identidad.EsAutoridadCertificacion)
        {
            proposito = PropositoCertificado.NO_APTO_FIRMA_DOCUMENTAL;
        }
        else if (esDesarrollo)
        {
            proposito = PropositoCertificado.DESARROLLO_LOCAL;
        }
        else if (tieneNonRepudiation && !tieneKeyEncipherment && !tieneDataEncipherment)
        {
            proposito = PropositoCertificado.FIRMA_DOCUMENTAL;
        }
        else if (tieneNonRepudiation && tienePoliticaFirmaHardware)
        {
            proposito = PropositoCertificado.FIRMA_DOCUMENTAL;
        }
        else if ((tieneKeyEncipherment || tieneDataEncipherment) && !tieneNonRepudiation)
        {
            proposito = PropositoCertificado.CIFRADO;
        }
        else if (tieneDigitalSignature && !tieneNonRepudiation)
        {
            proposito = PropositoCertificado.AUTENTICACION;
        }
        else
        {
            proposito = PropositoCertificado.NO_APTO_FIRMA_DOCUMENTAL;
        }

        var motivosRechazo = new List<string>();
        bool posibleCacheSinTarjeta = false;
        bool correspondeTarjeta = false;
        bool validadoPorHuella = false;

        if (identidad.EsAutoridadCertificacion)
        {
            motivosRechazo.Add("Certificado de Autoridad Certificadora (CA=true); nunca puede emplearse como firma de titular.");
        }
        else if (proposito != PropositoCertificado.FIRMA_DOCUMENTAL)
        {
            motivosRechazo.Add(proposito switch
            {
                PropositoCertificado.DESARROLLO_LOCAL => "Certificado de desarrollo/servidor local no válido para firma documental.",
                PropositoCertificado.AUTENTICACION => esEkuAutenticacion
                    ? "Certificado de autenticación (DigitalSignature / ClientAuth), no autorizado para firma documental (requiere NonRepudiation)."
                    : "Certificado de autenticación (DigitalSignature sin NonRepudiation), no autorizado para firma documental.",
                PropositoCertificado.CIFRADO => "Certificado de cifrado (KeyEncipherment), no autorizado para firma documental.",
                _ => "Usos de clave no compatibles con firma documental (se requiere NonRepudiation)."
            });
        }

        if (!vigente)
        {
            motivosRechazo.Add($"Certificado fuera de vigencia ({validoDesde:yyyy-MM-dd} a {validoHasta:yyyy-MM-dd}).");
        }

        if (!cert.HasPrivateKey)
        {
            motivosRechazo.Add("El certificado no referencia una clave privada utilizable.");
        }

        if (algoritmo != "RSA" && algoritmo != "ECDSA")
        {
            motivosRechazo.Add($"Algoritmo de clave pública no soportado para firma SHA-256 ({algoritmo}).");
        }

        if (requerirTarjetaFisica)
        {
            bool esSmartCardCert = (proveedor?.EsProveedorTarjetaInteligente ?? false) || esReniec || tienePoliticaFirmaHardware;
            if (!dnieFisicamentePresente)
            {
                if (esSmartCardCert)
                {
                    posibleCacheSinTarjeta = true;
                    motivosRechazo.Add("Certificado en caché de Windows sin DNIe físicamente insertado en el lector PC/SC.");
                }
                else
                {
                    motivosRechazo.Add("No existe un DNIe físicamente insertado en el lector PC/SC.");
                }
            }
            else
            {
                if (proveedor is null)
                {
                    motivosRechazo.Add("No se encontró información de proveedor criptográfico (CERT_KEY_PROV_INFO) para vincular la clave con la tarjeta.");
                }
                else if (!proveedor.EsProveedorTarjetaInteligente)
                {
                    motivosRechazo.Add($"El proveedor '{proveedor.NombreProveedor}' no corresponde a una tarjeta inteligente.");
                }
                else if (!proveedor.ExisteProveedorEnSistema)
                {
                    motivosRechazo.Add($"El proveedor criptográfico '{proveedor.NombreProveedor}' no está disponible en Windows.");
                }
                else if (huellasPresentesEnTarjetaFisica is { Count: > 0 })
                {
                    string huellaNorm = (cert.Thumbprint ?? string.Empty).Trim().ToUpperInvariant();
                    if (huellasPresentesEnTarjetaFisica.Contains(huellaNorm))
                    {
                        correspondeTarjeta = true;
                        validadoPorHuella = true;
                    }
                    else
                    {
                        posibleCacheSinTarjeta = true;
                        correspondeTarjeta = false;
                        motivosRechazo.Add("Certificado en caché de Windows de otro DNIe distinto a la tarjeta actualmente insertada (invalidación dinámica de caché).");
                    }
                }
                else
                {
                    correspondeTarjeta = true;
                }
            }
        }
        else
        {
            correspondeTarjeta = true;
        }

        bool apto = proposito == PropositoCertificado.FIRMA_DOCUMENTAL && motivosRechazo.Count == 0;

        return new ClassifiedCertificateInfo(
            Sujeto: cert.Subject ?? string.Empty,
            Emisor: cert.Issuer ?? string.Empty,
            NumeroSerie: cert.SerialNumber ?? string.Empty,
            HuellaSha1: cert.Thumbprint ?? string.Empty,
            AlgoritmoClavePublica: algoritmo,
            TamanoClaveBits: bits,
            ValidoDesde: validoDesde,
            ValidoHasta: validoHasta,
            VigenteAhora: vigente,
            TieneClavePrivadaAsociada: cert.HasPrivateKey,
            UsosClave: usosClave,
            UsosClaveExtendidos: usosExtendidos,
            PoliticasOid: politicas,
            Proposito: proposito,
            AptoParaFirmaDocumental: apto,
            CorrespondeATarjetaFisicaInsertada: correspondeTarjeta,
            PosibleCacheSinTarjeta: posibleCacheSinTarjeta,
            MotivosRechazo: motivosRechazo,
            ProveedorCriptografico: proveedor,
            NombreTitular: identidad.NombreCompleto,
            DniTitular: identidad.Dni,
            DniTitularEnmascarado: identidad.DniEnmascarado,
            EsCertificadoAutoridadCa: identidad.EsAutoridadCertificacion,
            ValidadoContraTarjetaFisicaPorHuella: validadoPorHuella
        );
    }

    internal static bool EsEmisorReniec(string? issuer)
    {
        if (string.IsNullOrWhiteSpace(issuer)) return false;
        var u = issuer.ToUpperInvariant();
        return u.Contains("RENIEC", StringComparison.Ordinal)
            || u.Contains("ECEP-RENIEC", StringComparison.Ordinal)
            || u.Contains("ECEREP", StringComparison.Ordinal)
            || u.Contains("ENTIDAD DE CERTIFICACION NACIONAL", StringComparison.Ordinal);
    }

    private static (string Algoritmo, int Bits) ObtenerAlgoritmoYTamano(X509Certificate2 cert)
    {
        try
        {
            using var rsa = cert.GetRSAPublicKey();
            if (rsa is not null) return ("RSA", rsa.KeySize);
        }
        catch { }

        try
        {
            using var ecdsa = cert.GetECDsaPublicKey();
            if (ecdsa is not null) return ("ECDSA", ecdsa.KeySize);
        }
        catch { }

        return (cert.PublicKey?.Oid?.FriendlyName ?? "DESCONOCIDO", 0);
    }

    internal static void ExtraerOidsDePoliticas(byte[] rawData, List<string> destino)
    {
        try
        {
            var reader = new AsnReader(rawData, AsnEncodingRules.DER);
            var seqPolicies = reader.ReadSequence();
            while (seqPolicies.HasData)
            {
                var policyInfo = seqPolicies.ReadSequence();
                string oid = policyInfo.ReadObjectIdentifier();
                if (!string.IsNullOrWhiteSpace(oid) && !destino.Contains(oid, StringComparer.Ordinal))
                {
                    destino.Add(oid);
                }
            }
        }
        catch
        {
            // Ignorar ASN.1 malformado en certificados no estándar.
        }
    }
}
