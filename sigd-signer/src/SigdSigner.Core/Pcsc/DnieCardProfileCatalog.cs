using System.Text.Json.Serialization;

namespace SigdSigner.Core.Pcsc;

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum GeneracionDnie
{
    DESCONOCIDA,
    DNIE_1_0,
    DNIE_2_0,
    DNIE_3_0,
    DNIE_COMPATIBLE_AID,
    TARJETA_NO_COMPATIBLE
}

public sealed record DnieCardProfileMatch(
    bool EsDniePeruanoReconocido,
    GeneracionDnie Generacion,
    string FamiliaChip,
    string PerfilIdentificado,
    string RutaCriptograficaRecomendada,
    string CriterioReconocimiento,
    bool SoportaPreflightPcscSinPin
);

/// <summary>
/// Catálogo extensible de perfiles de DNIe peruano (DNIe 1.0, 2.0, 3.0, ChipDoc, IAS-ECC e IDEMIA EID PE).
/// Contrasta ATR y AIDs estándar de solo lectura; nunca envía comandos de escritura ni PIN.
/// </summary>
public static class DnieCardProfileCatalog
{
    public sealed record DnieAtrRule(
        string PatronHex,
        GeneracionDnie Generacion,
        string FamiliaChip,
        string Perfil,
        string RutaRecomendada,
        string Descripcion
    );

    // AIDs de solo lectura (sin PIN) para verificación de aplicación criptográfica en chip DNIe peruano
    public static readonly byte[] AidIasEcc = [0xA0, 0x00, 0x00, 0x00, 0x77, 0x01, 0x08, 0x00, 0x07, 0x00, 0x00, 0xFE, 0x00, 0x00, 0x01, 0x00];
    public static readonly byte[] AidPkcs15 = [0xA0, 0x00, 0x00, 0x00, 0x63, 0x50, 0x4B, 0x43, 0x53, 0x2D, 0x31, 0x35];
    public static readonly byte[] AidIdemiaEidPe = [0xE8, 0x28, 0xBD, 0x08, 0x0F, 0xA0, 0x00, 0x00, 0x01, 0x67, 0x45, 0x53, 0x49, 0x47, 0x4E];
    public static readonly byte[] AidChipDocReniec = [0xA0, 0x00, 0x00, 0x00, 0x77, 0x01, 0x00, 0x70, 0x0A, 0x10, 0x00, 0xF1, 0x00, 0x00, 0x01, 0x00];

    public static readonly IReadOnlyList<DnieAtrRule> ReglasAtr =
    [
        // DNIe 2.0 / 3.0 IDEMIA EID PE / Cosmo / ChipDoc (lotes RENIEC 2020-2026)
        new("8073C821136605036351", GeneracionDnie.DNIE_2_0, "IDEMIA Cosmo / EID PE", "IDEMIA-EID-PE-IAS-ECC", "Windows Smart Card KSP (KSP-first)", "Historical bytes IDEMIA/RENIEC DNIe 2.0/3.0"),
        new("8073C821136605", GeneracionDnie.DNIE_2_0, "IDEMIA / ChipDoc", "IDEMIA-CHIPDOC-PE", "Windows Smart Card KSP (KSP-first)", "Historical bytes serie IDEMIA DNIe peruano"),
        new("3BD518008131FE7D8073C82110F4", GeneracionDnie.DNIE_3_0, "IDEMIA / NXP JCOP ChipDoc", "DNIE-3.0-CHIPDOC", "Windows Smart Card KSP (KSP-first)", "ATR completo DNIe 3.0 ChipDoc"),
        new("3B7F96000080318065B08503", GeneracionDnie.DNIE_2_0, "Gemalto / Thales IAS-ECC", "GEMALTO-IASECC-PE", "Windows Smart Card KSP / Minidriver", "ATR Gemalto IAS-ECC DNIe 2.0"),
        new("3B7F94000080318065B085", GeneracionDnie.DNIE_1_0, "Oberthur / Gemalto IAS-ECC", "DNIE-1.0-IASECC", "Windows Smart Card KSP / Base CSP", "ATR clásico DNIe 1.0 IAS-ECC"),
        new("3BDE18FF8191FE1FC3", GeneracionDnie.DNIE_1_0, "Oberthur Cosmo v7", "DNIE-1.0-OBERTHUR", "Base Smart Card CSP / KSP", "ATR Oberthur DNIe 1.0"),
        new("444E4965", GeneracionDnie.DNIE_2_0, "RENIEC DNIe", "DNIE-PE-GENERICO", "Windows Smart Card KSP (KSP-first)", "Marcador ASCII 'DNIe' en historical bytes"),
        new("52454E494543", GeneracionDnie.DNIE_2_0, "RENIEC DNIe", "RENIEC-PE-GENERICO", "Windows Smart Card KSP (KSP-first)", "Marcador ASCII 'RENIEC' en historical bytes"),
    ];

    public static DnieCardProfileMatch ClasificarPorAtr(string? atrHex)
    {
        if (string.IsNullOrWhiteSpace(atrHex))
        {
            return new DnieCardProfileMatch(
                EsDniePeruanoReconocido: false,
                Generacion: GeneracionDnie.DESCONOCIDA,
                FamiliaChip: "No detectada",
                PerfilIdentificado: "SIN_ATR",
                RutaCriptograficaRecomendada: "Ninguna",
                CriterioReconocimiento: "Sin ATR disponible (tarjeta ausente o muda).",
                SoportaPreflightPcscSinPin: false);
        }

        string norm = atrHex.Replace("-", string.Empty).Replace(" ", string.Empty).Trim().ToUpperInvariant();
        foreach (var regla in ReglasAtr)
        {
            if (norm.Contains(regla.PatronHex, StringComparison.Ordinal))
            {
                return new DnieCardProfileMatch(
                    EsDniePeruanoReconocido: true,
                    Generacion: regla.Generacion,
                    FamiliaChip: regla.FamiliaChip,
                    PerfilIdentificado: regla.Perfil,
                    RutaCriptograficaRecomendada: regla.RutaRecomendada,
                    CriterioReconocimiento: $"{regla.Descripcion} ({regla.PatronHex})",
                    SoportaPreflightPcscSinPin: true);
            }
        }

        // Tarjeta con ATR no listado todavía: no asumir compatibilidad automáticamente,
        // pero marcar que puede someterse a preflight AID solo lectura sin PIN ni operaciones de firma.
        return new DnieCardProfileMatch(
            EsDniePeruanoReconocido: false,
            Generacion: GeneracionDnie.TARJETA_NO_COMPATIBLE,
            FamiliaChip: "Chip no catalogado",
            PerfilIdentificado: "PERFIL_NO_CATALOGADO",
            RutaCriptograficaRecomendada: "Preflight solo lectura (sin firma automática)",
            CriterioReconocimiento: $"ATR no catalogado ({norm[..Math.Min(24, norm.Length)]}...). Requiere validación de perfil o certificado KSP.",
            SoportaPreflightPcscSinPin: true);
    }
}
