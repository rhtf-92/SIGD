using System.Text.Json.Serialization;

namespace SigdSigner.Core.Models;

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum EstadoVerificacionPades
{
    VALIDA_CRIPTOGRAFICAMENTE_INDETERMINADA_CONFIANZA,
    INVALIDA
}

public sealed record PadesSignPdfReport(
    string VersionComponente,
    DateTimeOffset EjecutadoEn,
    EstadoOperacionFirma EstadoOperacion,
    string Resumen,
    string RutaPdfOriginal,
    string? RutaPdfFirmado,
    string? Sha256PdfOriginalHex,
    string? Sha256PdfFirmadoHex,
    bool PdfOriginalPreservadoIntegro,
    string PerfilPades,
    string SubFilter,
    string? AlgoritmoFirma,
    string? ProveedorCriptografico,
    string? HuellaCertificadoUsado,
    string? EmisorCertificadoUsado,
    long[]? ByteRange,
    int TamanoCmsBytes,
    bool RepresentacionVisibleIncluida,
    bool ConfirmacionTitularRecibida,
    bool PinCapturadoOAlmacenado,
    bool ClavePrivadaExportada,
    bool ReintentoAutomaticoPinRealizado,
    bool AccesoDg7Realizado,
    PadesVerifyPdfReport? VerificacionPosterior,
    string? DetalleError,
    string? ModoAparienciaVisual = null,
    string? DetalleDg7 = null
);

public sealed record PadesVerifyPdfReport(
    string VersionComponente,
    DateTimeOffset EjecutadoEn,
    string RutaPdfVerificado,
    string Sha256ArchivoHex,
    EstadoVerificacionPades EstadoGlobal,
    string Resumen,
    bool EstructuraFirmaPdfValida,
    bool SubFilterCadesDetached,
    string? SubFilterDetectado,
    bool ByteRangeValidoYCubreRevision,
    long[]? ByteRange,
    bool ModificacionesPosterioresDetectadas,
    bool CorrespondenciaCmsConContenido,
    bool FirmaCriptograficamenteValida,
    bool AtributoSigningCertificateV2Valido,
    bool CadenaConfianzaValidada,
    IReadOnlyList<string> DetalleCadenaConfianza,
    bool RevocacionComprobada,
    string DetalleRevocacion,
    bool SelloTiempoConfiable,
    string DetalleSelloTiempo,
    string CumplimientoPerfilPades,
    bool EstadoIndeterminado,
    bool ValidezInstitucionalOAcreditacionIofe,
    string? AlgoritmoFirmaDetectado,
    string? EmisorCertificado,
    string? HuellaCertificadoSha1,
    DateTimeOffset? ValidoDesde,
    DateTimeOffset? ValidoHasta,
    bool CertificadoVigenteAhora,
    IReadOnlyList<string> HallazgosYErrores
);
