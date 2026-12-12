using System.Text.Json.Serialization;

namespace SigdSigner.Core.Models;

/// <summary>
/// Estados diferenciados obligatorios de detección real de hardware y certificados (IMP-04 C2.1).
/// </summary>
[JsonConverter(typeof(JsonStringEnumConverter))]
public enum EstadoDeteccionHardware
{
    COMPONENTE_NO_DISPONIBLE,
    LECTOR_NO_CONECTADO,
    LECTOR_CONECTADO,
    DNIE_NO_INSERTADO,
    DNIE_DETECTADO,
    MIDDLEWARE_NO_DISPONIBLE,
    CERTIFICADO_NO_ENCONTRADO,
    CERTIFICADO_DISPONIBLE,
    ERROR_COMUNICACION
}

public sealed record SmartCardServiceStatus(
    bool ServicioDisponible,
    string NombreServicio,
    string EstadoServicio,
    uint CodigoResultadoPcsc,
    string Detalle
);

public sealed record ReaderDeviceInfo(
    string NombreLector,
    string EstadoDispositivo,
    bool TarjetaPresente,
    bool TarjetaMuda,
    bool EnUso,
    bool EsBit4IdMiniLectorEvo,
    string? AtrHex,
    bool EsDniePeruanoReconocido,
    string? CriterioReconocimientoDnie
);

public sealed record MiddlewareDetectionInfo(
    bool MiddlewareDetectado,
    bool SmartCardBaseProviderDisponible,
    IReadOnlyList<string> EntradasRegistroDetectadas,
    IReadOnlyList<string> BibliotecasPkcs11OMinidriverDetectadas,
    string Detalle
);

/// <summary>
/// Metadatos públicos del certificado X.509 de firma.
/// Nunca expone material de clave privada, PIN ni datos biométricos DG7.
/// </summary>
public sealed record CertificateMetadataInfo(
    string Sujeto,
    string Emisor,
    string NumeroSerie,
    string HuellaSha1,
    DateTimeOffset ValidoDesde,
    DateTimeOffset ValidoHasta,
    bool VigenteAhora,
    bool TieneClavePrivadaAsociada,
    bool EsCertificadoFirma,
    bool EsEmisorReniecOInstitucional,
    IReadOnlyList<string> UsosClave
);

public sealed record HardwareDetectionReport(
    string VersionComponente,
    DateTimeOffset EjecutadoEn,
    string EquipoLocal,
    EstadoDeteccionHardware EstadoGeneral,
    IReadOnlyList<EstadoDeteccionHardware> EstadosDetectados,
    string Resumen,
    SmartCardServiceStatus ServicioTarjetasInteligentes,
    IReadOnlyList<ReaderDeviceInfo> Lectores,
    MiddlewareDetectionInfo Middleware,
    IReadOnlyList<CertificateMetadataInfo> CertificadosFirma,
    bool SimulacionUtilizada,
    bool AccesoPinRealizado,
    bool AccesoClavePrivadaRealizado,
    bool AccesoDg7Realizado
);
