using System.IO.Compression;
using System.Reflection;
using SigdSigner.Core.Dg7;

namespace SigdSigner.Core.Pades;

public sealed record EmbeddedPdfImage(
    int WidthPx,
    int HeightPx,
    byte[] FlateCompressedRgb24
);

/// <summary>
/// Proveedor local embebido de la insignia institucional oficial del IESTP «Suiza»
/// (recurso incrustado en el ensamblado, sin enlaces externos ni dependencias de red durante la firma).
/// Decodifica el PNG RGBA sobre fondo blanco y lo comprime en FlateDecode (RFC 1950) sin pérdida para PDF.
/// </summary>
public static class InstitutionalEmblemProvider
{
    public const string InsigniaSuizaResourceName = "SigdSigner.Core.Assets.insignia_suiza.png";
    public const string ResourceName = "SigdSigner.Core.Assets.escudo_nacional_peru.png";

    private static readonly Lazy<EmbeddedPdfImage?> InsigniaSuizaCache = new(() => CargarRecursoEmbebido(InsigniaSuizaResourceName));
    private static readonly Lazy<EmbeddedPdfImage?> EscudoPeruCache = new(() => CargarRecursoEmbebido(ResourceName));

    /// <summary>
    /// Retorna la insignia institucional oficial del IESTP «Suiza» lista para incrustación PDF.
    /// </summary>
    public static EmbeddedPdfImage? ObtenerInsigniaInstitucionalSuiza() => InsigniaSuizaCache.Value;

    /// <summary>
    /// Conservado por compatibilidad hacia atrás con pruebas legadas; preferir ObtenerInsigniaInstitucionalSuiza().
    /// </summary>
    public static EmbeddedPdfImage? ObtenerEscudoNacionalPeru() => EscudoPeruCache.Value;

    private static EmbeddedPdfImage? CargarRecursoEmbebido(string resourceName)
    {
        var asm = typeof(InstitutionalEmblemProvider).Assembly;
        using Stream? stream = asm.GetManifestResourceStream(resourceName);
        if (stream is null) return null;

        using var msRaw = new MemoryStream();
        stream.CopyTo(msRaw);
        byte[] pngBytes = msRaw.ToArray();

        var (decoded, _) = Dg7ImageDecoder.DecodificarImagenEnMemoria(pngBytes);
        if (decoded is null) return null;

        using (decoded)
        {
            using var msZlib = new MemoryStream();
            using (var zlib = new ZLibStream(msZlib, CompressionLevel.Optimal, leaveOpen: true))
            {
                zlib.Write(decoded.DatosPdf, 0, decoded.DatosPdf.Length);
            }
            return new EmbeddedPdfImage(decoded.AnchoPx, decoded.AltoPx, msZlib.ToArray());
        }
    }
}
