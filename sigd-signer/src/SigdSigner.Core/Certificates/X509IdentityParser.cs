using System.Formats.Asn1;
using System.Security.Cryptography.X509Certificates;
using System.Text.RegularExpressions;

namespace SigdSigner.Core.Certificates;

public sealed record X509ParsedIdentity(
    string NombreCompleto,
    string? Nombres,
    string? Apellidos,
    string? Dni,
    string? DniEnmascarado,
    bool EsAutoridadCertificacion,
    string? NumeroSerie,
    string? HuellaSha1
);

/// <summary>
/// Parser estricto ASN.1 DER y DN X.509 para certificados del DNIe peruano (RENIEC / EREP / ECEREP).
/// - Valida longitud exacta ASN.1 DER para detectar certificados truncados o corruptos.
/// - Preserva estrictamente los ceros iniciales en los números de DNI de 8 dígitos (OID 2.5.4.5).
/// - No trunca nombres ni confunde atributos X.509 ni certificados CA.
/// </summary>
public static partial class X509IdentityParser
{
    [GeneratedRegex(@"PNOPE-(\d{8})(?:\b|(?=[,/\s]|$))", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex RegexPnope();

    [GeneratedRegex(@"(?:^|[,/])\s*(?:SERIALNUMBER|OID\.2\.5\.4\.5|2\.5\.4\.5)\s*=\s*(?:PNOPE-)?(\d{8})(?:\b|(?=[,/\s]|$))", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex RegexSerialNumberDni();

    [GeneratedRegex(@"\b(?:FIR|AUT|CIF)\s*\d{6,12}(?:\s+hard)?\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex RegexSufijoTecnico();

    /// <summary>
    /// Valida la estructura ASN.1 DER de un certificado X.509 en bytes y determina su longitud exacta.
    /// Evita truncar certificados de diferente tamaño o aceptar tramas parciales como completas.
    /// </summary>
    public static (bool Valido, int LongitudExactaDer, string? MotivoError) ValidarLongitudDerCertificado(ReadOnlySpan<byte> datos)
    {
        if (datos.Length < 4)
        {
            return (false, 0, "Datos insuficientes para cabecera ASN.1 DER de certificado X.509.");
        }
        if (datos[0] != 0x30)
        {
            return (false, 0, $"Etiqueta inicial ASN.1 inválida (0x{datos[0]:X2}; se esperaba SEQUENCE 0x30).");
        }

        int lenByte = datos[1];
        int headerLen;
        int contentLen;
        if ((lenByte & 0x80) == 0)
        {
            headerLen = 2;
            contentLen = lenByte;
        }
        else
        {
            int numLenBytes = lenByte & 0x7F;
            if (numLenBytes is < 1 or > 4 || datos.Length < 2 + numLenBytes)
            {
                return (false, 0, "Longitud ASN.1 DER malformada o truncada.");
            }
            contentLen = 0;
            for (int i = 0; i < numLenBytes; i++)
            {
                contentLen = (contentLen << 8) | datos[2 + i];
            }
            headerLen = 2 + numLenBytes;
        }

        int totalDer = headerLen + contentLen;
        if (contentLen <= 0 || totalDer > 65536)
        {
            return (false, 0, $"Longitud ASN.1 DER fuera de rango ({totalDer} bytes).");
        }
        if (datos.Length < totalDer)
        {
            return (false, totalDer, $"Certificado X.509 truncado: se recibieron {datos.Length} de {totalDer} bytes DER esperados.");
        }

        try
        {
            var reader = new AsnReader(datos[..totalDer].ToArray(), AsnEncodingRules.DER);
            var seq = reader.ReadSequence();
            _ = seq.ReadSequence(); // tbsCertificate
            return (true, totalDer, null);
        }
        catch (AsnContentException ex)
        {
            return (false, totalDer, $"Estructura ASN.1 DER corrupta: {ex.Message}");
        }
    }

    public static X509ParsedIdentity ExtraerIdentidad(X509Certificate2 cert)
    {
        string subject = cert.Subject ?? string.Empty;
        string? gn = ExtraerAtributoDn(subject, "G", "GN", "GIVENNAME", "OID.2.5.4.42", "2.5.4.42");
        string? sn = ExtraerAtributoDn(subject, "SN", "SURNAME", "OID.2.5.4.4", "2.5.4.4");
        string? cn = ExtraerAtributoDn(subject, "CN", "COMMONNAME");

        string? dni = ExtraerDniPreservandoCeros(subject);
        string? dniMask = dni is { Length: 8 } ? $"****{dni[4..]}" : null;

        string nombreLimpio;
        if (!string.IsNullOrWhiteSpace(gn) && !string.IsNullOrWhiteSpace(sn))
        {
            nombreLimpio = LimpiarNombre($"{gn} {sn}");
        }
        else if (!string.IsNullOrWhiteSpace(cn))
        {
            nombreLimpio = LimpiarNombre(cn);
        }
        else
        {
            nombreLimpio = LimpiarNombre(subject);
        }

        bool esCa = cert.Extensions
            .OfType<X509BasicConstraintsExtension>()
            .Any(bc => bc.CertificateAuthority);

        return new X509ParsedIdentity(
            NombreCompleto: nombreLimpio,
            Nombres: string.IsNullOrWhiteSpace(gn) ? null : LimpiarNombre(gn),
            Apellidos: string.IsNullOrWhiteSpace(sn) ? null : LimpiarNombre(sn),
            Dni: dni,
            DniEnmascarado: dniMask,
            EsAutoridadCertificacion: esCa,
            NumeroSerie: cert.SerialNumber,
            HuellaSha1: cert.Thumbprint);
    }

    /// <summary>
    /// Extrae el DNI de 8 dígitos preservando estrictamente ceros iniciales (ej. "00123456").
    /// </summary>
    public static string? ExtraerDniPreservandoCeros(string? subject)
    {
        if (string.IsNullOrWhiteSpace(subject)) return null;
        var mSerial = RegexSerialNumberDni().Match(subject);
        if (mSerial.Success) return mSerial.Groups[1].Value;

        var mPnope = RegexPnope().Match(subject);
        if (mPnope.Success) return mPnope.Groups[1].Value;

        return null;
    }

    private static string? ExtraerAtributoDn(string subject, params string[] claves)
    {
        if (string.IsNullOrWhiteSpace(subject)) return null;
        foreach (string clave in claves)
        {
            var rx = new Regex($@"(?:^|[,/])\s*{Regex.Escape(clave)}\s*=\s*(""[^""]+""|[^,/]+)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
            var m = rx.Match(subject);
            if (m.Success)
            {
                string val = m.Groups[1].Value.Trim().Trim('"').Trim();
                if (!string.IsNullOrWhiteSpace(val)) return val;
            }
        }
        return null;
    }

    private static string LimpiarNombre(string valor)
    {
        string sinTec = RegexSufijoTecnico().Replace(valor, string.Empty);
        sinTec = RegexPnope().Replace(sinTec, string.Empty);
        sinTec = Regex.Replace(sinTec, @"\b\d{8}\b", string.Empty);
        return Regex.Replace(sinTec, @"\s+", " ").Trim();
    }
}
