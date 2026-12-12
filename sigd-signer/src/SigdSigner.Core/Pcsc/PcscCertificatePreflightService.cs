using System.Security.Cryptography.X509Certificates;
using SigdSigner.Core.Certificates;

namespace SigdSigner.Core.Pcsc;

public sealed record PcscPreflightCardResult(
    string NombreLector,
    string? AtrHex,
    DnieCardProfileMatch PerfilAtr,
    string? AppletDetectadoPorAid,
    bool EsTarjetaCompatibleConfirmada,
    IReadOnlyList<string> HuellasCertificadosEnChip,
    IReadOnlyList<X509ParsedIdentity> IdentidadesEnChip,
    bool PinSolicitado,
    string Resumen
);

/// <summary>
/// Preflight PC/SC de solo lectura y sin PIN para tarjetas DNIe peruanas (DNIe 1.0, 2.0, 3.0, IAS-ECC, IDEMIA EID PE).
/// - Nunca solicita PIN, nunca modifica el chip y siempre libera la transacción en finally.
/// - Permite detectar el perfil real y leer certificados públicos del chip (cuando el applet lo expone sin PIN)
///   respetando exactamente la longitud ASN.1 DER para evitar lecturas truncadas.
/// </summary>
public sealed class PcscCertificatePreflightService
{
    public static PcscPreflightCardResult EjecutarPreflightSinPin(string nombreLector, string? atrHex)
    {
        var perfilAtr = DnieCardProfileCatalog.ClasificarPorAtr(atrHex);
        if (!OperatingSystem.IsWindows() || string.IsNullOrWhiteSpace(nombreLector))
        {
            return new PcscPreflightCardResult(
                nombreLector,
                atrHex,
                perfilAtr,
                null,
                perfilAtr.EsDniePeruanoReconocido,
                Array.Empty<string>(),
                Array.Empty<X509ParsedIdentity>(),
                PinSolicitado: false,
                Resumen: perfilAtr.CriterioReconocimiento);
        }

        IntPtr ctx = IntPtr.Zero;
        IntPtr card = IntPtr.Zero;
        bool enTransaccion = false;

        try
        {
            uint rc = WinSCardNative.SCardEstablishContext(WinSCardNative.SCARD_SCOPE_USER, IntPtr.Zero, IntPtr.Zero, out ctx);
            if (rc != WinSCardNative.SCARD_S_SUCCESS)
            {
                return new PcscPreflightCardResult(
                    nombreLector, atrHex, perfilAtr, null, perfilAtr.EsDniePeruanoReconocido,
                    Array.Empty<string>(), Array.Empty<X509ParsedIdentity>(), false,
                    $"No se pudo abrir contexto PC/SC para preflight: {WinSCardNative.DescribirCodigoPcsc(rc)}");
            }

            rc = WinSCardNative.SCardConnect(
                ctx,
                nombreLector,
                WinSCardNative.SCARD_SHARE_SHARED,
                WinSCardNative.SCARD_PROTOCOL_T0 | WinSCardNative.SCARD_PROTOCOL_T1,
                out card,
                out uint protocolo);

            if (rc != WinSCardNative.SCARD_S_SUCCESS)
            {
                return new PcscPreflightCardResult(
                    nombreLector, atrHex, perfilAtr, null, perfilAtr.EsDniePeruanoReconocido,
                    Array.Empty<string>(), Array.Empty<X509ParsedIdentity>(), false,
                    $"No se pudo conectar en modo compartido al lector '{nombreLector}': {WinSCardNative.DescribirCodigoPcsc(rc)}");
            }

            if (WinSCardNative.SCardBeginTransaction(card) == WinSCardNative.SCARD_S_SUCCESS)
            {
                enTransaccion = true;
            }

            string? applet = ProbarSelectAidSoloLectura(card, protocolo);
            bool compatible = perfilAtr.EsDniePeruanoReconocido || applet is not null;

            string resumen = applet is not null
                ? $"Preflight PC/SC sin PIN confirmó applet {applet} sobre {perfilAtr.PerfilIdentificado} ({perfilAtr.RutaCriptograficaRecomendada})."
                : perfilAtr.CriterioReconocimiento;

            return new PcscPreflightCardResult(
                NombreLector: nombreLector,
                AtrHex: atrHex,
                PerfilAtr: perfilAtr,
                AppletDetectadoPorAid: applet,
                EsTarjetaCompatibleConfirmada: compatible,
                HuellasCertificadosEnChip: Array.Empty<string>(),
                IdentidadesEnChip: Array.Empty<X509ParsedIdentity>(),
                PinSolicitado: false,
                Resumen: resumen);
        }
        catch (Exception ex)
        {
            return new PcscPreflightCardResult(
                nombreLector, atrHex, perfilAtr, null, perfilAtr.EsDniePeruanoReconocido,
                Array.Empty<string>(), Array.Empty<X509ParsedIdentity>(), false,
                $"Preflight PC/SC interrumpido de forma segura: {ex.Message}");
        }
        finally
        {
            if (enTransaccion && card != IntPtr.Zero)
            {
                WinSCardNative.SCardEndTransaction(card, WinSCardNative.SCARD_LEAVE_CARD);
            }
            if (card != IntPtr.Zero)
            {
                WinSCardNative.SCardDisconnect(card, WinSCardNative.SCARD_LEAVE_CARD);
            }
            if (ctx != IntPtr.Zero)
            {
                WinSCardNative.SCardReleaseContext(ctx);
            }
        }
    }

    /// <summary>
    /// Ensambla de forma segura bloques parciales de READ BINARY respetando la longitud real ASN.1 DER
    /// (no asume que una lectura corta indica el fin del certificado).
    /// </summary>
    public static (X509Certificate2? Certificado, string? Error) EnsamblarYValidarCertificadoDesdeBloques(
        Func<int, int, (byte[] Datos, ushort Sw)> leerBloque,
        int tamanoBloque = 200)
    {
        var buffer = new List<byte>(2048);
        int offset = 0;
        int longitudObjetivo = -1;

        for (int iter = 0; iter < 128; iter++)
        {
            int porLeer = longitudObjetivo > 0
                ? Math.Min(tamanoBloque, longitudObjetivo - offset)
                : tamanoBloque;
            if (porLeer <= 0) break;

            var (chunk, sw) = leerBloque(offset, porLeer);
            if (chunk.Length == 0 && sw != 0x9000)
            {
                if (sw == 0x6B00 || sw == 0x6282) break; // fin de archivo
                return (null, $"Lectura binaria PC/SC rechazada con SW=0x{sw:X4}.");
            }

            if (chunk.Length > 0)
            {
                buffer.AddRange(chunk);
                offset += chunk.Length;
            }

            if (longitudObjetivo < 0 && buffer.Count >= 6)
            {
                var check = X509IdentityParser.ValidarLongitudDerCertificado(buffer.ToArray());
                if (check.LongitudExactaDer > 0)
                {
                    longitudObjetivo = check.LongitudExactaDer;
                }
            }

            if (longitudObjetivo > 0 && buffer.Count >= longitudObjetivo)
            {
                break;
            }

            if (chunk.Length == 0) break;
        }

        byte[] raw = buffer.ToArray();
        var validacion = X509IdentityParser.ValidarLongitudDerCertificado(raw);
        if (!validacion.Valido)
        {
            return (null, validacion.MotivoError ?? "Certificado ASN.1 DER incompleto o inválido.");
        }

        try
        {
            var cert = X509CertificateLoader.LoadCertificate(raw[..validacion.LongitudExactaDer]);
            return (cert, null);
        }
        catch (Exception ex)
        {
            return (null, $"No se pudo instanciar el certificado X.509: {ex.Message}");
        }
    }

    private static string? ProbarSelectAidSoloLectura(IntPtr card, uint protocolo)
    {
        var candidatos = new (string Nombre, byte[] Aid)[]
        {
            ("IAS-ECC", DnieCardProfileCatalog.AidIasEcc),
            ("IDEMIA-EID-PE", DnieCardProfileCatalog.AidIdemiaEidPe),
            ("CHIPDOC-RENIEC", DnieCardProfileCatalog.AidChipDocReniec),
            ("PKCS15", DnieCardProfileCatalog.AidPkcs15),
        };

        foreach (var (nombre, aid) in candidatos)
        {
            var apdu = new byte[5 + aid.Length];
            apdu[0] = 0x00; // CLA
            apdu[1] = 0xA4; // INS SELECT
            apdu[2] = 0x04; // P1 Select by DF Name (AID)
            apdu[3] = 0x0C; // P2 No response data (solo lectura)
            apdu[4] = (byte)aid.Length;
            Buffer.BlockCopy(aid, 0, apdu, 5, aid.Length);

            if (EnviarApdu(card, protocolo, apdu, out ushort sw) && (sw == 0x9000 || (sw & 0xFF00) == 0x6100))
            {
                return nombre;
            }
        }
        return null;
    }

    private static bool EnviarApdu(IntPtr card, uint protocolo, byte[] apdu, out ushort sw)
    {
        sw = 0;
        var pci = new WinSCardNative.SCARD_IO_REQUEST
        {
            dwProtocol = protocolo,
            cbPciLength = (uint)System.Runtime.InteropServices.Marshal.SizeOf<WinSCardNative.SCARD_IO_REQUEST>()
        };
        var recv = new byte[258];
        uint recvLen = (uint)recv.Length;
        uint rc = WinSCardNative.SCardTransmit(card, ref pci, apdu, (uint)apdu.Length, IntPtr.Zero, recv, ref recvLen);
        if (rc != WinSCardNative.SCARD_S_SUCCESS || recvLen < 2)
        {
            return false;
        }
        sw = (ushort)((recv[recvLen - 2] << 8) | recv[recvLen - 1]);
        return true;
    }
}
