using System.Security.Cryptography;
using System.Text.Json.Serialization;

namespace SigdSigner.Core.Dg7;

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum EstadoDisponibilidadDg7
{
    DISPONIBLE_Y_LEIDA,
    DISPONIBLE_PENDIENTE_CONSENTIMIENTO,
    REQUIERE_PACE_CAN_O_MRZ,
    NO_SOPORTADO_EN_TARJETA,
    SIN_TARJETA_O_LECTOR,
    FORMATO_IMAGEN_NO_DECODIFICABLE,
    ERROR_COMUNICACION
}

/// <summary>
/// Imagen de rúbrica manuscrita DG7 decodificada estrictamente en memoria RAM.
/// Nunca se persiste como archivo independiente ni en BD/MinIO/logs; limpia su búfer al liberarse.
/// </summary>
public sealed class Dg7SignatureImage : IDisposable
{
    public string FormatoOrigen { get; }
    public int AnchoPx { get; }
    public int AltoPx { get; }
    public bool EsJpegDirecto { get; }
    public int ComponentesColor { get; }
    public byte[] DatosPdf { get; }

    private bool _disposed;

    public Dg7SignatureImage(
        string formatoOrigen,
        int anchoPx,
        int altoPx,
        bool esJpegDirecto,
        int componentesColor,
        byte[] datosPdf)
    {
        if (anchoPx <= 0 || altoPx <= 0)
            throw new ArgumentOutOfRangeException(nameof(anchoPx), "Las dimensiones de la imagen DG7 deben ser positivas.");
        if (datosPdf is null || datosPdf.Length == 0)
            throw new ArgumentException("Los datos de imagen DG7 no pueden estar vacíos.", nameof(datosPdf));

        FormatoOrigen = formatoOrigen;
        AnchoPx = anchoPx;
        AltoPx = altoPx;
        EsJpegDirecto = esJpegDirecto;
        ComponentesColor = componentesColor;
        DatosPdf = datosPdf;
    }

    public void Dispose()
    {
        if (_disposed) return;
        CryptographicOperations.ZeroMemory(DatosPdf);
        _disposed = true;
    }
}

public sealed record Dg7ProbeReport(
    string VersionComponente,
    DateTimeOffset EjecutadoEn,
    EstadoDisponibilidadDg7 Estado,
    string Resumen,
    string? NombreLector,
    string? AtrHex,
    bool AppletIasEccPresente,
    bool AppletEmrtdPresente,
    string? ProtocoloAccesoCardAccess,
    string? SwSelectEmrtd,
    string? SwSelectDg7,
    bool ConsentimientoTitularOtorgado,
    bool ImagenRubricaObtenida,
    string ModoAparienciaRecomendado,
    bool PinAccedido,
    bool ImagenAlmacenadaEnDisco,
    string? LimitacionTecnica
);

public sealed record Dg7ExtractionResult(
    Dg7ProbeReport Reporte,
    Dg7SignatureImage? ImagenEnMemoria
) : IDisposable
{
    public void Dispose() => ImagenEnMemoria?.Dispose();
}
