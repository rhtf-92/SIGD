using SigdSigner.Core.Models;

namespace SigdSigner.Core.Pcsc;

public interface IPcscReaderService
{
    PcscProbeResult ConsultarHardwarePcsc();
}

public sealed record PcscProbeResult(
    SmartCardServiceStatus Servicio,
    IReadOnlyList<ReaderDeviceInfo> Lectores,
    bool ErrorComunicacion,
    string? MensajeError
);

/// <summary>
/// Clasificador de ATR de tarjetas inteligentes para DNIe peruano (RENIEC / IDEMIA / Oberthur / Gemalto).
/// Solo inspecciona el ATR público devuelto por PC/SC; nunca envía comandos de PIN ni lee DG7.
/// </summary>
public static class DnieAtrClassifier
{
    public static (bool EsDnie, string? Criterio) EvaluarAtr(string? atrHex)
    {
        var clasif = DnieCardProfileCatalog.ClasificarPorAtr(atrHex);
        if (clasif.EsDniePeruanoReconocido)
        {
            return (true, $"{clasif.CriterioReconocimiento} [{clasif.Generacion}]");
        }
        return (false, null);
    }

    public static bool EsLectorBit4IdEvo(string nombreLector)
    {
        if (string.IsNullOrWhiteSpace(nombreLector)) return false;
        var n = nombreLector.ToUpperInvariant();
        return n.Contains("BIT4ID", StringComparison.Ordinal)
            || n.Contains("MINILECTOR", StringComparison.Ordinal)
            || n.Contains("MINIL", StringComparison.Ordinal)
            || (n.Contains("USBCCID", StringComparison.Ordinal) && n.Contains("MICROSOFT", StringComparison.Ordinal));
    }
}

public sealed class PcscReaderService : IPcscReaderService
{
    public PcscProbeResult ConsultarHardwarePcsc()
    {
        IntPtr context = IntPtr.Zero;
        try
        {
            uint rc = WinSCardNative.SCardEstablishContext(
                WinSCardNative.SCARD_SCOPE_USER,
                IntPtr.Zero,
                IntPtr.Zero,
                out context);

            if (rc == WinSCardNative.SCARD_E_NO_SERVICE || rc == WinSCardNative.SCARD_E_SERVICE_STOPPED)
            {
                return new PcscProbeResult(
                    new SmartCardServiceStatus(
                        false,
                        "SCardSvr",
                        "DETENIDO",
                        rc,
                        WinSCardNative.DescribirCodigoPcsc(rc)),
                    Array.Empty<ReaderDeviceInfo>(),
                    false,
                    null);
            }

            if (rc != WinSCardNative.SCARD_S_SUCCESS)
            {
                return new PcscProbeResult(
                    new SmartCardServiceStatus(
                        false,
                        "SCardSvr",
                        "ERROR",
                        rc,
                        WinSCardNative.DescribirCodigoPcsc(rc)),
                    Array.Empty<ReaderDeviceInfo>(),
                    true,
                    $"Error al inicializar contexto PC/SC: {WinSCardNative.DescribirCodigoPcsc(rc)}");
            }

            var servicioOk = new SmartCardServiceStatus(
                true,
                "SCardSvr",
                "EN_EJECUCION",
                rc,
                "Contexto PC/SC establecido correctamente mediante winscard.dll.");

            uint pcchReaders = 0;
            uint listRc = WinSCardNative.SCardListReaders(context, null, null, ref pcchReaders);

            if (listRc == WinSCardNative.SCARD_E_NO_READERS_AVAILABLE || pcchReaders <= 1)
            {
                return new PcscProbeResult(servicioOk, Array.Empty<ReaderDeviceInfo>(), false, null);
            }

            if (listRc != WinSCardNative.SCARD_S_SUCCESS)
            {
                return new PcscProbeResult(
                    servicioOk,
                    Array.Empty<ReaderDeviceInfo>(),
                    true,
                    $"Error al enumerar lectores PC/SC: {WinSCardNative.DescribirCodigoPcsc(listRc)}");
            }

            var buffer = new char[pcchReaders];
            listRc = WinSCardNative.SCardListReaders(context, null, buffer, ref pcchReaders);
            if (listRc != WinSCardNative.SCARD_S_SUCCESS)
            {
                return new PcscProbeResult(
                    servicioOk,
                    Array.Empty<ReaderDeviceInfo>(),
                    true,
                    $"Error al leer lista de lectores PC/SC: {WinSCardNative.DescribirCodigoPcsc(listRc)}");
            }

            var nombres = ParsearMultiSz(buffer);
            if (nombres.Count == 0)
            {
                return new PcscProbeResult(servicioOk, Array.Empty<ReaderDeviceInfo>(), false, null);
            }

            var states = nombres.Select(nombre => new WinSCardNative.SCARD_READERSTATE
            {
                szReader = nombre,
                pvUserData = IntPtr.Zero,
                dwCurrentState = WinSCardNative.SCARD_STATE_UNAWARE,
                dwEventState = 0,
                cbAtr = 0,
                rgbAtr = new byte[36]
            }).ToArray();

            uint statusRc = WinSCardNative.SCardGetStatusChange(context, 0, states, (uint)states.Length);
            if (statusRc != WinSCardNative.SCARD_S_SUCCESS && statusRc != WinSCardNative.SCARD_E_TIMEOUT)
            {
                return new PcscProbeResult(
                    servicioOk,
                    Array.Empty<ReaderDeviceInfo>(),
                    true,
                    $"Error al consultar estado de lectores PC/SC: {WinSCardNative.DescribirCodigoPcsc(statusRc)}");
            }

            var lectores = new List<ReaderDeviceInfo>(states.Length);
            foreach (var st in states)
            {
                bool presente = (st.dwEventState & WinSCardNative.SCARD_STATE_PRESENT) != 0;
                bool vacio = (st.dwEventState & WinSCardNative.SCARD_STATE_EMPTY) != 0;
                bool muda = (st.dwEventState & WinSCardNative.SCARD_STATE_MUTE) != 0;
                bool enUso = (st.dwEventState & (WinSCardNative.SCARD_STATE_INUSE | WinSCardNative.SCARD_STATE_EXCLUSIVE)) != 0;
                bool noDisponible = (st.dwEventState & (WinSCardNative.SCARD_STATE_UNAVAILABLE | WinSCardNative.SCARD_STATE_UNKNOWN)) != 0;

                string estadoDispositivo = noDisponible
                    ? "NO_DISPONIBLE"
                    : presente
                        ? (muda ? "TARJETA_MUDA" : (enUso ? "TARJETA_PRESENTE_EN_USO" : "TARJETA_PRESENTE"))
                        : (vacio ? "LISTO_SIN_TARJETA" : $"ESTADO_0x{st.dwEventState:X}");

                string? atrHex = null;
                if (presente && st.cbAtr > 0 && st.rgbAtr is not null)
                {
                    int len = (int)Math.Min(st.cbAtr, (uint)st.rgbAtr.Length);
                    atrHex = Convert.ToHexString(st.rgbAtr, 0, len);
                }

                var (esDnie, criterio) = DnieAtrClassifier.EvaluarAtr(atrHex);

                lectores.Add(new ReaderDeviceInfo(
                    NombreLector: st.szReader,
                    EstadoDispositivo: estadoDispositivo,
                    TarjetaPresente: presente,
                    TarjetaMuda: muda,
                    EnUso: enUso,
                    EsBit4IdMiniLectorEvo: DnieAtrClassifier.EsLectorBit4IdEvo(st.szReader),
                    AtrHex: atrHex,
                    EsDniePeruanoReconocido: esDnie,
                    CriterioReconocimientoDnie: criterio
                ));
            }

            return new PcscProbeResult(servicioOk, lectores, false, null);
        }
        catch (DllNotFoundException ex)
        {
            return new PcscProbeResult(
                new SmartCardServiceStatus(false, "SCardSvr", "NO_DISPONIBLE", WinSCardNative.SCARD_E_NO_SERVICE, ex.Message),
                Array.Empty<ReaderDeviceInfo>(),
                false,
                ex.Message);
        }
        catch (Exception ex)
        {
            return new PcscProbeResult(
                new SmartCardServiceStatus(false, "SCardSvr", "ERROR", 0xFFFFFFFF, ex.Message),
                Array.Empty<ReaderDeviceInfo>(),
                true,
                ex.Message);
        }
        finally
        {
            if (context != IntPtr.Zero)
            {
                _ = WinSCardNative.SCardReleaseContext(context);
            }
        }
    }

    internal static List<string> ParsearMultiSz(char[] buffer)
    {
        var lista = new List<string>();
        int start = 0;
        for (int i = 0; i < buffer.Length; i++)
        {
            if (buffer[i] == '\0')
            {
                if (i == start)
                {
                    break;
                }

                lista.Add(new string(buffer, start, i - start));
                start = i + 1;
            }
        }
        return lista;
    }
}
