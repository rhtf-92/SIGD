using System.Formats.Asn1;
using System.IO.Compression;

namespace SigdSigner.Core.Dg7;

/// <summary>
/// Parser ICAO Doc 9303 (EF.CardAccess + EF.DG7 TLV 0x67/0x5F43) y decodificador en memoria
/// de imágenes de rúbrica (JPEG directo /DCTDecode, PNG RGB/RGBA/Grayscale, BMP 24/32-bit) sin dependencias externas.
/// </summary>
public static class Dg7ImageDecoder
{
    private static readonly Dictionary<string, string> PaceProtocolNames = new(StringComparer.Ordinal)
    {
        ["0.4.0.127.0.7.2.2.4.1.1"] = "id-PACE-DH-GM-3DES-CBC-CBC",
        ["0.4.0.127.0.7.2.2.4.1.2"] = "id-PACE-DH-GM-AES-CBC-CMAC-128",
        ["0.4.0.127.0.7.2.2.4.1.3"] = "id-PACE-DH-GM-AES-CBC-CMAC-192",
        ["0.4.0.127.0.7.2.2.4.1.4"] = "id-PACE-DH-GM-AES-CBC-CMAC-256",
        ["0.4.0.127.0.7.2.2.4.2.1"] = "id-PACE-ECDH-GM-3DES-CBC-CBC",
        ["0.4.0.127.0.7.2.2.4.2.2"] = "id-PACE-ECDH-GM-AES-CBC-CMAC-128",
        ["0.4.0.127.0.7.2.2.4.2.3"] = "id-PACE-ECDH-GM-AES-CBC-CMAC-192",
        ["0.4.0.127.0.7.2.2.4.2.4"] = "id-PACE-ECDH-GM-AES-CBC-CMAC-256",
        ["0.4.0.127.0.7.2.2.4.4.1"] = "id-PACE-ECDH-IM-3DES-CBC-CBC",
        ["0.4.0.127.0.7.2.2.4.4.2"] = "id-PACE-ECDH-IM-AES-CBC-CMAC-128",
    };

    private static readonly Dictionary<int, string> StandardizedDomainParams = new()
    {
        [8] = "NIST P-192 (secp192r1)",
        [9] = "BrainpoolP192r1",
        [10] = "NIST P-224 (secp224r1)",
        [11] = "BrainpoolP224r1",
        [12] = "NIST P-256 (secp256r1)",
        [13] = "BrainpoolP256r1",
        [14] = "BrainpoolP320r1",
        [15] = "NIST P-384 (secp384r1)",
        [16] = "BrainpoolP384r1",
        [17] = "BrainpoolP512r1",
        [18] = "NIST P-521 (secp521r1)"
    };

    /// <summary>
    /// Interpreta el contenido ASN.1 DER de EF.CardAccess (FID 011C) según ICAO 9303 Parte 11 / BSI TR-03110.
    /// </summary>
    public static string? ParsearEfCardAccess(byte[]? cardAccessDer)
    {
        if (cardAccessDer is null || cardAccessDer.Length < 6)
            return null;

        try
        {
            var reader = new AsnReader(cardAccessDer, AsnEncodingRules.DER);
            var set = reader.ReadSetOf();
            var descripciones = new List<string>();
            while (set.HasData)
            {
                var seq = set.ReadSequence();
                string oid = seq.ReadObjectIdentifier();
                int? version = null;
                int? paramId = null;
                if (seq.HasData && seq.PeekTag() == Asn1Tag.Integer)
                    version = (int)seq.ReadInteger();
                if (seq.HasData && seq.PeekTag() == Asn1Tag.Integer)
                    paramId = (int)seq.ReadInteger();

                string nombreOid = PaceProtocolNames.TryGetValue(oid, out var n) ? n : $"OID {oid}";
                string? curva = paramId.HasValue && StandardizedDomainParams.TryGetValue(paramId.Value, out var c)
                    ? c
                    : (paramId.HasValue ? $"paramId={paramId.Value}" : null);

                descripciones.Add(
                    $"{nombreOid} (OID {oid}" +
                    (version.HasValue ? $", v{version.Value}" : string.Empty) +
                    (curva is not null ? $", {curva}" : string.Empty) +
                    ")");
            }
            return descripciones.Count > 0 ? string.Join("; ", descripciones) : null;
        }
        catch
        {
            return null;
        }
    }

    /// <summary>
    /// Extrae los bytes de imagen embebidos en el archivo elemental EF.DG7 (ICAO 9303: Tag 0x67 -> Tag 0x5F43).
    /// </summary>
    public static (byte[]? ImageBytes, string? Error) ExtraerImagenDesdeTlvDg7(byte[]? efDg7Bytes)
    {
        if (efDg7Bytes is null || efDg7Bytes.Length < 4)
            return (null, "Contenido EF.DG7 vacío o truncado.");

        int offset = 0;
        if (!TryLeerTagYLongitud(efDg7Bytes, ref offset, out int outerTag, out int outerLen))
            return (null, "Cabecera BER-TLV inválida en EF.DG7.");

        if (outerTag != 0x67)
            return (null, $"Tag raíz inesperado en EF.DG7: 0x{outerTag:X2} (esperado 0x67).");

        int endOuter = Math.Min(efDg7Bytes.Length, offset + outerLen);
        while (offset < endOuter)
        {
            if (!TryLeerTagYLongitud(efDg7Bytes, ref offset, out int innerTag, out int innerLen))
                break;

            if (offset + innerLen > efDg7Bytes.Length)
                return (null, "Elemento TLV interno truncado en EF.DG7.");

            if (innerTag == 0x5F43 && innerLen > 0)
            {
                byte[] img = new byte[innerLen];
                Buffer.BlockCopy(efDg7Bytes, offset, img, 0, innerLen);
                return (img, null);
            }

            offset += innerLen;
        }

        return (null, "No se encontró el tag ICAO 0x5F43 (Displayed Signature) dentro de EF.DG7.");
    }

    /// <summary>
    /// Decodifica en memoria una imagen JPEG, PNG o BMP 24/32-bit para su incrustación en un PDF XObject.
    /// Detecta JPEG2000 (JP2/J2K) sin inventar ni corromper bytes.
    /// </summary>
    public static (Dg7SignatureImage? Image, string? Error) DecodificarImagenEnMemoria(byte[]? rawImageBytes)
    {
        if (rawImageBytes is null || rawImageBytes.Length < 12)
            return (null, "Imagen vacía o demasiado corta.");

        // 1. JPEG2000 (JP2 box o J2K codestream)
        bool esJp2 = rawImageBytes.Length >= 12
            && rawImageBytes[0] == 0x00 && rawImageBytes[1] == 0x00 && rawImageBytes[2] == 0x00 && rawImageBytes[3] == 0x0C
            && rawImageBytes[4] == 0x6A && rawImageBytes[5] == 0x50 && rawImageBytes[6] == 0x20 && rawImageBytes[7] == 0x20;
        bool esJ2k = rawImageBytes[0] == 0xFF && rawImageBytes[1] == 0x4F && rawImageBytes[2] == 0xFF && rawImageBytes[3] == 0x51;
        if (esJp2 || esJ2k)
        {
            return (null, "FORMATO_JP2_NO_SOPORTADO_SIN_CODEC: La rúbrica DG7 está codificada en JPEG2000 (JP2/J2K), formato sin decodificador nativo integrado sin dependencias externas.");
        }

        // 2. JPEG estándar (FF D8 FF) -> incrustación directa /DCTDecode sin pérdida de calidad
        if (rawImageBytes[0] == 0xFF && rawImageBytes[1] == 0xD8 && rawImageBytes[2] == 0xFF)
        {
            return DecodificarCabeceraJpeg(rawImageBytes);
        }

        // 3. PNG (89 50 4E 47 0D 0A 1A 0A) -> decodificación pura en memoria a RGB24 sobre fondo blanco
        if (rawImageBytes.Length >= 33
            && rawImageBytes[0] == 0x89 && rawImageBytes[1] == 0x50 && rawImageBytes[2] == 0x4E && rawImageBytes[3] == 0x47
            && rawImageBytes[4] == 0x0D && rawImageBytes[5] == 0x0A && rawImageBytes[6] == 0x1A && rawImageBytes[7] == 0x0A)
        {
            return DecodificarPngEnMemoria(rawImageBytes);
        }

        // 4. BMP sin compresión (42 4D, 24-bit o 32-bit) -> RGB24 en memoria
        if (rawImageBytes.Length >= 54 && rawImageBytes[0] == 0x42 && rawImageBytes[1] == 0x4D)
        {
            return DecodificarBmpEnMemoria(rawImageBytes);
        }

        return (null, $"Formato de imagen no reconocido (cabecera 0x{rawImageBytes[0]:X2}{rawImageBytes[1]:X2}{rawImageBytes[2]:X2}{rawImageBytes[3]:X2}).");
    }

    private static (Dg7SignatureImage? Image, string? Error) DecodificarCabeceraJpeg(byte[] jpeg)
    {
        int i = 2;
        while (i + 4 < jpeg.Length)
        {
            if (jpeg[i] != 0xFF)
            {
                i++;
                continue;
            }
            while (i < jpeg.Length && jpeg[i] == 0xFF) i++;
            if (i >= jpeg.Length) break;

            byte marker = jpeg[i++];
            if (marker == 0xD9 || marker == 0xDA) break; // EOI o SOS
            if (marker == 0x01 || (marker >= 0xD0 && marker <= 0xD7)) continue; // marcadores sin longitud

            if (i + 2 > jpeg.Length) break;
            int segLen = (jpeg[i] << 8) | jpeg[i + 1];
            if (segLen < 2 || i + segLen > jpeg.Length) break;

            // SOF0 (Baseline) o SOF2 (Progressive)
            if (marker == 0xC0 || marker == 0xC2)
            {
                if (segLen < 8) return (null, "Segmento SOF JPEG inválido.");
                int precision = jpeg[i + 2];
                int height = (jpeg[i + 3] << 8) | jpeg[i + 4];
                int width = (jpeg[i + 5] << 8) | jpeg[i + 6];
                int components = jpeg[i + 7];
                if (precision != 8 || width <= 0 || height <= 0 || (components != 1 && components != 3))
                    return (null, $"JPEG incompatible para incrustación PDF (precision={precision}, {width}x{height}, comp={components}).");

                byte[] copy = new byte[jpeg.Length];
                Buffer.BlockCopy(jpeg, 0, copy, 0, jpeg.Length);
                return (new Dg7SignatureImage("JPEG", width, height, esJpegDirecto: true, componentesColor: components, datosPdf: copy), null);
            }

            i += segLen;
        }

        return (null, "No se encontró cabecera SOF válida en el flujo JPEG.");
    }

    private static (Dg7SignatureImage? Image, string? Error) DecodificarBmpEnMemoria(byte[] bmp)
    {
        int dataOffset = BitConverter.ToInt32(bmp, 10);
        int width = BitConverter.ToInt32(bmp, 18);
        int rawHeight = BitConverter.ToInt32(bmp, 22);
        int bpp = BitConverter.ToInt16(bmp, 28);
        int compression = BitConverter.ToInt32(bmp, 30);

        bool topDown = rawHeight < 0;
        int height = Math.Abs(rawHeight);
        if (width <= 0 || height <= 0 || width > 4096 || height > 4096 || compression != 0 || (bpp != 24 && bpp != 32))
            return (null, $"BMP no soportado (dim={width}x{height}, bpp={bpp}, comp={compression}).");

        int bytesPerPixel = bpp / 8;
        int rowStride = ((width * bytesPerPixel) + 3) & ~3;
        if (dataOffset < 54 || dataOffset + (long)rowStride * height > bmp.Length)
            return (null, "Datos de píxeles BMP truncados.");

        byte[] rgb = new byte[width * height * 3];
        for (int y = 0; y < height; y++)
        {
            int srcRow = topDown ? y : (height - 1 - y);
            int srcBase = dataOffset + srcRow * rowStride;
            int dstBase = y * width * 3;
            for (int x = 0; x < width; x++)
            {
                int sp = srcBase + x * bytesPerPixel;
                byte b = bmp[sp];
                byte g = bmp[sp + 1];
                byte r = bmp[sp + 2];
                if (bytesPerPixel == 4)
                {
                    byte a = bmp[sp + 3];
                    r = (byte)((r * a + 255 * (255 - a)) / 255);
                    g = (byte)((g * a + 255 * (255 - a)) / 255);
                    b = (byte)((b * a + 255 * (255 - a)) / 255);
                }
                int dp = dstBase + x * 3;
                rgb[dp] = r;
                rgb[dp + 1] = g;
                rgb[dp + 2] = b;
            }
        }

        return (new Dg7SignatureImage("BMP", width, height, esJpegDirecto: false, componentesColor: 3, datosPdf: rgb), null);
    }

    private static (Dg7SignatureImage? Image, string? Error) DecodificarPngEnMemoria(byte[] png)
    {
        int width = 0, height = 0;
        byte bitDepth = 0, colorType = 0, interlace = 0;
        using var idatStream = new MemoryStream();

        int pos = 8;
        while (pos + 12 <= png.Length)
        {
            int len = (png[pos] << 24) | (png[pos + 1] << 16) | (png[pos + 2] << 8) | png[pos + 3];
            string type = System.Text.Encoding.ASCII.GetString(png, pos + 4, 4);
            pos += 8;
            if (len < 0 || pos + len + 4 > png.Length)
                return (null, "Chunk PNG truncado o corrupto.");

            if (type == "IHDR" && len >= 13)
            {
                width = (png[pos] << 24) | (png[pos + 1] << 16) | (png[pos + 2] << 8) | png[pos + 3];
                height = (png[pos + 4] << 24) | (png[pos + 5] << 16) | (png[pos + 6] << 8) | png[pos + 7];
                bitDepth = png[pos + 8];
                colorType = png[pos + 9];
                interlace = png[pos + 12];
            }
            else if (type == "IDAT")
            {
                idatStream.Write(png, pos, len);
            }
            else if (type == "IEND")
            {
                break;
            }

            pos += len + 4; // saltar CRC
        }

        if (width <= 0 || height <= 0 || width > 4096 || height > 4096 || bitDepth != 8 || interlace != 0)
            return (null, $"PNG no soportado (dim={width}x{height}, depth={bitDepth}, interlace={interlace}).");

        int bpp = colorType switch
        {
            0 => 1, // Grayscale
            2 => 3, // RGB
            4 => 2, // Grayscale + Alpha
            6 => 4, // RGBA
            _ => 0
        };
        if (bpp == 0)
            return (null, $"Tipo de color PNG no soportado: {colorType}.");

        byte[] inflated;
        try
        {
            idatStream.Position = 0;
            using var zlib = new ZLibStream(idatStream, CompressionMode.Decompress);
            using var rawOut = new MemoryStream();
            zlib.CopyTo(rawOut);
            inflated = rawOut.ToArray();
        }
        catch (Exception ex)
        {
            return (null, $"No se pudo descomprimir IDAT PNG: {ex.Message}");
        }

        int stride = width * bpp;
        if (inflated.Length < height * (stride + 1))
            return (null, "Flujo de píxeles PNG incompleto.");

        byte[] prevRow = new byte[stride];
        byte[] currRow = new byte[stride];
        byte[] rgb = new byte[width * height * 3];

        for (int y = 0; y < height; y++)
        {
            int rowStart = y * (stride + 1);
            byte filter = inflated[rowStart];
            for (int i = 0; i < stride; i++)
            {
                byte raw = inflated[rowStart + 1 + i];
                byte a = i >= bpp ? currRow[i - bpp] : (byte)0;
                byte b = prevRow[i];
                byte c = i >= bpp ? prevRow[i - bpp] : (byte)0;
                currRow[i] = filter switch
                {
                    0 => raw,
                    1 => unchecked((byte)(raw + a)),
                    2 => unchecked((byte)(raw + b)),
                    3 => unchecked((byte)(raw + ((a + b) >> 1))),
                    4 => unchecked((byte)(raw + PaethPredictor(a, b, c))),
                    _ => raw
                };
            }

            int dstBase = y * width * 3;
            for (int x = 0; x < width; x++)
            {
                byte r, g, bl;
                if (colorType == 2)
                {
                    r = currRow[x * 3]; g = currRow[x * 3 + 1]; bl = currRow[x * 3 + 2];
                }
                else if (colorType == 6)
                {
                    byte al = currRow[x * 4 + 3];
                    r = BlendWhite(currRow[x * 4], al);
                    g = BlendWhite(currRow[x * 4 + 1], al);
                    bl = BlendWhite(currRow[x * 4 + 2], al);
                }
                else if (colorType == 0)
                {
                    r = g = bl = currRow[x];
                }
                else // colorType == 4 (Gray + Alpha)
                {
                    byte v = BlendWhite(currRow[x * 2], currRow[x * 2 + 1]);
                    r = g = bl = v;
                }
                rgb[dstBase + x * 3] = r;
                rgb[dstBase + x * 3 + 1] = g;
                rgb[dstBase + x * 3 + 2] = bl;
            }

            Buffer.BlockCopy(currRow, 0, prevRow, 0, stride);
        }

        return (new Dg7SignatureImage("PNG", width, height, esJpegDirecto: false, componentesColor: 3, datosPdf: rgb), null);
    }

    private static byte BlendWhite(byte c, byte alpha) => (byte)((c * alpha + 255 * (255 - alpha)) / 255);

    private static byte PaethPredictor(byte a, byte b, byte c)
    {
        int p = a + b - c;
        int pa = Math.Abs(p - a);
        int pb = Math.Abs(p - b);
        int pc = Math.Abs(p - c);
        if (pa <= pb && pa <= pc) return a;
        return pb <= pc ? b : c;
    }

    private static bool TryLeerTagYLongitud(byte[] data, ref int offset, out int tag, out int length)
    {
        tag = 0;
        length = 0;
        if (offset >= data.Length) return false;

        byte first = data[offset++];
        if ((first & 0x1F) == 0x1F)
        {
            if (offset >= data.Length) return false;
            tag = (first << 8) | data[offset++];
        }
        else
        {
            tag = first;
        }

        if (offset >= data.Length) return false;
        byte lenByte = data[offset++];
        if ((lenByte & 0x80) == 0)
        {
            length = lenByte;
            return true;
        }

        int numBytes = lenByte & 0x7F;
        if (numBytes == 0 || numBytes > 4 || offset + numBytes > data.Length)
            return false;

        int acc = 0;
        for (int i = 0; i < numBytes; i++)
            acc = (acc << 8) | data[offset++];
        length = acc;
        return true;
    }
}
