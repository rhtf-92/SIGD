using System.Text.Json.Serialization;

namespace SigdSigner.Core.Models;

/// <summary>
/// Clasificación estricta del propósito de cada certificado X.509 inspeccionado (IMP-04 C2.2).
/// </summary>
[JsonConverter(typeof(JsonStringEnumConverter))]
public enum PropositoCertificado
{
    FIRMA_DOCUMENTAL,
    AUTENTICACION,
    CIFRADO,
    DESARROLLO_LOCAL,
    NO_APTO_FIRMA_DOCUMENTAL
}

/// <summary>
/// Estados diferenciados obligatorios de la operación criptográfica de prueba (IMP-04 C2.2).
/// </summary>
[JsonConverter(typeof(JsonStringEnumConverter))]
public enum EstadoOperacionFirma
{
    FIRMA_EXITOSA,
    FIRMA_CANCELADA,
    CERTIFICADO_INCORRECTO,
    TARJETA_RETIRADA,
    PROVEEDOR_NO_DISPONIBLE,
    ERROR_VERIFICACION,
    PIN_INCORRECTO,
    PIN_BLOQUEADO,
    TARJETA_CAMBIADA,
    MIDDLEWARE_FALTANTE
}

public sealed record CryptoProviderBindingInfo(
    string NombreProveedor,
    string NombreContenedor,
    uint TipoProveedor,
    uint EspecificacionClave,
    bool EsCngKsp,
    bool EsProveedorTarjetaInteligente,
    bool ExisteProveedorEnSistema
);

public sealed record ClassifiedCertificateInfo(
    string Sujeto,
    string Emisor,
    string NumeroSerie,
    string HuellaSha1,
    string AlgoritmoClavePublica,
    int TamanoClaveBits,
    DateTimeOffset ValidoDesde,
    DateTimeOffset ValidoHasta,
    bool VigenteAhora,
    bool TieneClavePrivadaAsociada,
    IReadOnlyList<string> UsosClave,
    IReadOnlyList<string> UsosClaveExtendidos,
    IReadOnlyList<string> PoliticasOid,
    PropositoCertificado Proposito,
    bool AptoParaFirmaDocumental,
    bool CorrespondeATarjetaFisicaInsertada,
    bool PosibleCacheSinTarjeta,
    IReadOnlyList<string> MotivosRechazo,
    CryptoProviderBindingInfo? ProveedorCriptografico,
    string? NombreTitular = null,
    string? DniTitular = null,
    string? DniTitularEnmascarado = null,
    bool EsCertificadoAutoridadCa = false,
    bool ValidadoContraTarjetaFisicaPorHuella = false
);

public sealed record CertificateCatalogReport(
    string VersionComponente,
    DateTimeOffset EjecutadoEn,
    EstadoDeteccionHardware EstadoHardwareActual,
    bool TarjetaDnieFisicamentePresente,
    IReadOnlyList<string> LectoresConDnie,
    int TotalCertificadosInspeccionados,
    int TotalAptosFirmaDocumental,
    int TotalAutenticacion,
    int TotalCifrado,
    int TotalRechazadosODesarrollo,
    IReadOnlyList<ClassifiedCertificateInfo> Certificados,
    string Resumen,
    bool AccesoPinRealizado,
    bool AccesoClavePrivadaRealizado,
    bool AccesoDg7Realizado
);

public sealed record CryptographicSignTestReport(
    string VersionComponente,
    DateTimeOffset EjecutadoEn,
    EstadoOperacionFirma EstadoOperacion,
    string Resumen,
    string? MensajeSinteticoPrueba,
    string? Sha256MensajeHex,
    string? AlgoritmoFirma,
    string? ProveedorCriptografico,
    string? HuellaCertificadoUsado,
    string? EmisorCertificadoUsado,
    string? FirmaBase64Preview,
    int TamanoFirmaBytes,
    bool VerificacionPositivaValida,
    bool MensajeAlteradoRechazado,
    bool ConfirmacionTitularRecibida,
    bool PinCapturadoOAlmacenado,
    bool ClavePrivadaExportada,
    bool ReintentoAutomaticoPinRealizado,
    bool AccesoDg7Realizado,
    string? DetalleError
);
