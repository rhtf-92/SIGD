using System.Text;

namespace SigdSigner.Core.Pades;

/// <summary>
/// Genera un PDF 1.7 válido (ISO 32000-1) sintético A4 marcado visiblemente como
/// "PRUEBA TECNICA — SIN VALIDEZ INSTITUCIONAL" para pruebas físicas C2.3 de SIGD Signer.
/// </summary>
public static class SyntheticPdfGenerator
{
    public static byte[] GenerarPdfSinteticoPruebaC23(string? identificadorEjecucion = null)
    {
        string id = string.IsNullOrWhiteSpace(identificadorEjecucion)
            ? "SIGD-SIGNER-C2.3-DEMO"
            : EscaparPdf(identificadorEjecucion);

        var content = new StringBuilder();
        content.AppendLine("q");
        // Marco superior de advertencia
        content.AppendLine("0.80 0.12 0.12 rg");
        content.AppendLine("40 760 515 42 re f");
        content.AppendLine("1 1 1 rg");
        content.AppendLine("BT /F2 13 Tf 68 776 Td (PRUEBA TECNICA - SIN VALIDEZ INSTITUCIONAL) Tj ET");

        // Encabezado del documento sintético
        content.AppendLine("0.07 0.16 0.30 rg");
        content.AppendLine("BT /F2 15 Tf 40 725 Td (SIGD SIGNER - DOCUMENTO SINTETICO DE PRUEBA C2.3) Tj ET");
        content.AppendLine("0.20 0.20 0.20 rg");
        content.AppendLine("BT /F1 10 Tf 40 704 Td (Perfil objetivo: PAdES Baseline B-B - ETSI EN 319 142-1 / SubFilter ETSI.CAdES.detached) Tj ET");
        content.AppendLine($"BT /F1 10 Tf 40 688 Td (Identificador de muestra: {id}) Tj ET");

        // Separador
        content.AppendLine("0.75 0.78 0.82 RG 0.8 w 40 676 m 555 676 l S");

        // Cuerpo explicativo
        content.AppendLine("0.10 0.10 0.10 rg");
        content.AppendLine("BT /F1 10.5 Tf 40 650 Td (Este archivo PDF ha sido generado exclusivamente para comprobar la firma criptografica) Tj ET");
        content.AppendLine("BT /F1 10.5 Tf 40 634 Td (nativa de SIGD Signer con el DNI electronico peruano y lector BIT4ID miniLector EVO.) Tj ET");
        content.AppendLine("BT /F1 10.5 Tf 40 610 Td (- No corresponde a un expediente, resolucion ni correlativo oficial del IESTP Suiza.) Tj ET");
        content.AppendLine("BT /F1 10.5 Tf 40 594 Td (- No posee acreditacion IOFE ni sustituye la validacion de cadena, OCSP/CRL o TSA.) Tj ET");
        content.AppendLine("BT /F1 10.5 Tf 40 578 Td (- El PDF original se conserva intacto; la firma se incorpora en un archivo independiente.) Tj ET");

        // Recuadro inferior indicando zona destinada a representación visible de firma
        content.AppendLine("0.85 0.88 0.92 RG 1 w [4 2] 0 d 40 48 260 64 re S [] 0 d");
        content.AppendLine("0.45 0.50 0.55 rg");
        content.AppendLine("BT /F1 8 Tf 48 118 Td (Zona reservada para representacion visual de firma PAdES-B-B de prueba:) Tj ET");
        content.AppendLine("Q");

        byte[] streamBytes = Encoding.ASCII.GetBytes(content.ToString());

        var sb = new StringBuilder();
        var offsets = new List<long> { 0 }; // obj 0 libre

        sb.Append("%PDF-1.7\n%\xE2\xE3\xCF\xD3\n");

        void AddObj(int num, string body)
        {
            offsets.Add(Encoding.Latin1.GetByteCount(sb.ToString()));
            sb.Append($"{num} 0 obj\n{body}\nendobj\n");
        }

        AddObj(1, "<< /Type /Catalog /Pages 2 0 R >>");
        AddObj(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
        AddObj(3, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>");
        AddObj(4, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
        AddObj(5, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>");
        AddObj(6, $"<< /Length {streamBytes.Length} >>\nstream\n{Encoding.ASCII.GetString(streamBytes)}endstream");

        long xrefOffset = Encoding.Latin1.GetByteCount(sb.ToString());
        sb.Append($"xref\n0 {offsets.Count}\n");
        sb.Append("0000000000 65535 f \n");
        for (int i = 1; i < offsets.Count; i++)
        {
            sb.Append($"{offsets[i]:D10} 00000 n \n");
        }

        sb.Append($"trailer\n<< /Size {offsets.Count} /Root 1 0 R >>\nstartxref\n{xrefOffset}\n%%EOF\n");
        return Encoding.Latin1.GetBytes(sb.ToString());
    }

    internal static string EscaparPdf(string input)
    {
        var sb = new StringBuilder(input.Length);
        foreach (char c in input)
        {
            char limpio = c switch
            {
                'á' => 'a', 'é' => 'e', 'í' => 'i', 'ó' => 'o', 'ú' => 'u', 'ñ' => 'n', 'ü' => 'u',
                'Á' => 'A', 'É' => 'E', 'Í' => 'I', 'Ó' => 'O', 'Ú' => 'U', 'Ñ' => 'N', 'Ü' => 'U',
                '—' or '–' => '-',
                _ when c >= 32 && c <= 126 => c,
                _ => ' '
            };
            if (limpio is '(' or ')' or '\\')
            {
                sb.Append('\\');
            }
            sb.Append(limpio);
        }
        return sb.ToString();
    }
}
