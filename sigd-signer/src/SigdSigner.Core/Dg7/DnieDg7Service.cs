using System.Runtime.InteropServices;
using SigdSigner.Core.Pcsc;
using SigdSigner.Core.Services;

namespace SigdSigner.Core.Dg7;

public interface IDnieDg7Service
{
    Dg7ExtractionResult ConsultarYLeerDg7(bool consentimientoTitular = false);
}

/// <summary>
/// Servicio de diagnóstico y lectura autorizada de la rúbrica manuscrita DG7 (ICAO 9303 EF.DG7 / 0107)
/// mediante winscard.dll (PC/SC) sobre el DNIe peruano conectado.
/// - Reutiliza exclusivamente comandos ISO 7816-4 / ICAO 9303 de solo lectura.
/// - Nunca solicita, captura, almacena ni reintenta PIN.
/// - Nunca evade controles de acceso (SW=6982 / PACE-CAN-MRZ).
/// - Si DG7 requiere mecanismos de canal seguro no implementados (PACE), reporta la limitación exacta
///   y recomienda la apariencia textual del certificado.
/// </summary>
public sealed class DnieDg7Service : IDnieDg7Service
{
    // Comandos ISO 7816-4 / ICAO 9303 estándar de solo lectura
    private static readonly byte[] ApduSelectMf = [0x00, 0xA4, 0x00, 0x0C, 0x02, 0x3F, 0x00];
    private static readonly byte[] ApduSelectEfCardAccess = [0x00, 0xA4, 0x02, 0x0C, 0x02, 0x01, 0x1C];
    private static readonly byte[] ApduSelectIasEccPeru = [0x00, 0xA4, 0x04, 0x0C, 0x0E, 0xE8, 0x28, 0xBD, 0x08, 0x0F, 0xD2, 0x50, 0x47, 0x65, 0x6E, 0x65, 0x72, 0x69, 0x63];
    private static readonly byte[] ApduSelectEmrtdAid = [0x00, 0xA4, 0x04, 0x0C, 0x07, 0xA0, 0x00, 0x00, 0x02, 0x47, 0x10, 0x01];
    private static readonly byte[] ApduSelectEfDg7 = [0x00, 0xA4, 0x02, 0x0C, 0x02, 0x01, 0x07];

    private readonly IPcscReaderService _pcscService;

    public DnieDg7Service(IPcscReaderService pcscService)
    {
        _pcscService = pcscService;
    }

    public Dg7ExtractionResult ConsultarYLeerDg7(bool consentimientoTitular = false)
    {
        var probe = _pcscService.ConsultarHardwarePcsc();
        var lectorDnie = probe.Lectores.FirstOrDefault(l => l.TarjetaPresente && !l.TarjetaMuda && l.EsDniePeruanoReconocido)
            ?? probe.Lectores.FirstOrDefault(l => l.TarjetaPresente && !l.TarjetaMuda);

        if (!probe.Servicio.ServicioDisponible || lectorDnie is null)
        {
            return new Dg7ExtractionResult(
                new Dg7ProbeReport(
                    VersionComponente: HardwareDiagnosticOrchestrator.VersionComponente,
                    EjecutadoEn: DateTimeOffset.Now,
                    Estado: EstadoDisponibilidadDg7.SIN_TARJETA_O_LECTOR,
                    Resumen: "No se detectó un DNIe insertado en un lector PC/SC disponible para consultar DG7; se utilizará apariencia textual del certificado.",
                    NombreLector: lectorDnie?.NombreLector,
                    AtrHex: lectorDnie?.AtrHex,
                    AppletIasEccPresente: false,
                    AppletEmrtdPresente: false,
                    ProtocoloAccesoCardAccess: null,
                    SwSelectEmrtd: null,
                    SwSelectDg7: null,
                    ConsentimientoTitularOtorgado: consentimientoTitular,
                    ImagenRubricaObtenida: false,
                    ModoAparienciaRecomendado: "TEXTUAL_CERTIFICADO",
                    PinAccedido: false,
                    ImagenAlmacenadaEnDisco: false,
                    LimitacionTecnica: "Sin lector o tarjeta DNIe presente en PC/SC."),
                null);
        }

        IntPtr hContext = IntPtr.Zero;
        IntPtr hCard = IntPtr.Zero;
        bool inTransaction = false;

        try
        {
            uint rc = WinSCardNative.SCardEstablishContext(WinSCardNative.SCARD_SCOPE_USER, IntPtr.Zero, IntPtr.Zero, out hContext);
            if (rc != WinSCardNative.SCARD_S_SUCCESS)
            {
                return CrearErrorComunicacion(lectorDnie.NombreLector, lectorDnie.AtrHex, consentimientoTitular,
                    $"No se pudo establecer contexto PC/SC ({WinSCardNative.DescribirCodigoPcsc(rc)}).");
            }

            rc = WinSCardNative.SCardConnect(
                hContext,
                lectorDnie.NombreLector,
                WinSCardNative.SCARD_SHARE_SHARED,
                WinSCardNative.SCARD_PROTOCOL_T0 | WinSCardNative.SCARD_PROTOCOL_T1,
                out hCard,
                out uint activeProtocol);

            if (rc != WinSCardNative.SCARD_S_SUCCESS)
            {
                return CrearErrorComunicacion(lectorDnie.NombreLector, lectorDnie.AtrHex, consentimientoTitular,
                    $"No se pudo conectar al chip DNIe vía PC/SC ({WinSCardNative.DescribirCodigoPcsc(rc)}).");
            }

            if (WinSCardNative.SCardBeginTransaction(hCard) == WinSCardNative.SCARD_S_SUCCESS)
            {
                inTransaction = true;
            }

            // 1. Inspeccionar MF y EF.CardAccess (público según ICAO 9303 Parte 11; sin PIN)
            _ = EnviarApdu(hCard, activeProtocol, ApduSelectMf);
            string? protocoloCardAccess = null;
            var (swCardAccess, _) = EnviarApdu(hCard, activeProtocol, ApduSelectEfCardAccess);
            if (swCardAccess == 0x9000)
            {
                var (swReadCa, dataCa) = EnviarApdu(hCard, activeProtocol, [0x00, 0xB0, 0x00, 0x00, 0x40]);
                if (swReadCa == 0x9000 && dataCa.Length > 0)
                {
                    protocoloCardAccess = Dg7ImageDecoder.ParsearEfCardAccess(dataCa);
                }
            }

            // 2. Comprobar presencia de applet IAS-ECC Peru eID (PKI)
            var (swIas, _) = EnviarApdu(hCard, activeProtocol, ApduSelectIasEccPeru);
            bool iasEccOk = swIas == 0x9000;

            // 3. Seleccionar aplicación ICAO 9303 eMRTD (AID A0000002471001)
            var (swEmrtd, _) = EnviarApdu(hCard, activeProtocol, ApduSelectEmrtdAid);
            bool emrtdOk = swEmrtd == 0x9000;
            if (!emrtdOk)
            {
                return new Dg7ExtractionResult(
                    new Dg7ProbeReport(
                        VersionComponente: HardwareDiagnosticOrchestrator.VersionComponente,
                        EjecutadoEn: DateTimeOffset.Now,
                        Estado: EstadoDisponibilidadDg7.NO_SOPORTADO_EN_TARJETA,
                        Resumen: $"La tarjeta no expone la aplicación ICAO 9303 eMRTD por interfaz de contacto (SW={swEmrtd:X4}). Se usará apariencia textual del certificado.",
                        NombreLector: lectorDnie.NombreLector,
                        AtrHex: lectorDnie.AtrHex,
                        AppletIasEccPresente: iasEccOk,
                        AppletEmrtdPresente: false,
                        ProtocoloAccesoCardAccess: protocoloCardAccess,
                        SwSelectEmrtd: $"{swEmrtd:X4}",
                        SwSelectDg7: null,
                        ConsentimientoTitularOtorgado: consentimientoTitular,
                        ImagenRubricaObtenida: false,
                        ModoAparienciaRecomendado: "TEXTUAL_CERTIFICADO",
                        PinAccedido: false,
                        ImagenAlmacenadaEnDisco: false,
                        LimitacionTecnica: $"SELECT eMRTD AID A0000002471001 devolvió SW={swEmrtd:X4}."),
                    null);
            }

            // 4. Comprobar accesibilidad de EF.DG7 (FID 0107)
            var (swDg7, _) = EnviarApdu(hCard, activeProtocol, ApduSelectEfDg7);

            // SW=6982 (Security status not satisfied) -> Protegido por PACE (CAN/MRZ) + Secure Messaging
            if (swDg7 == 0x6982)
            {
                string detallePace = string.IsNullOrWhiteSpace(protocoloCardAccess)
                    ? "canal seguro PACE/BAC (CAN o MRZ)"
                    : $"PACE [{protocoloCardAccess}] con CAN/MRZ y Secure Messaging ISO 7816-4";
                return new Dg7ExtractionResult(
                    new Dg7ProbeReport(
                        VersionComponente: HardwareDiagnosticOrchestrator.VersionComponente,
                        EjecutadoEn: DateTimeOffset.Now,
                        Estado: EstadoDisponibilidadDg7.REQUIERE_PACE_CAN_O_MRZ,
                        Resumen: $"DG7 detectado bajo control de acceso en la tarjeta (SW=6982): requiere {detallePace}. El middleware Windows instalado solo expone PKI/certificados. Se utiliza apariencia textual del certificado.",
                        NombreLector: lectorDnie.NombreLector,
                        AtrHex: lectorDnie.AtrHex,
                        AppletIasEccPresente: iasEccOk,
                        AppletEmrtdPresente: true,
                        ProtocoloAccesoCardAccess: protocoloCardAccess,
                        SwSelectEmrtd: $"{swEmrtd:X4}",
                        SwSelectDg7: $"{swDg7:X4}",
                        ConsentimientoTitularOtorgado: consentimientoTitular,
                        ImagenRubricaObtenida: false,
                        ModoAparienciaRecomendado: "TEXTUAL_CERTIFICADO",
                        PinAccedido: false,
                        ImagenAlmacenadaEnDisco: false,
                        LimitacionTecnica: $"SELECT EF.DG7 (0107) devolvió SW=6982 (Security status not satisfied). EF.CardAccess exige {detallePace}, mecanismo no implementado/no expuesto por el middleware PKI actual."),
                    null);
            }

            if (swDg7 != 0x9000)
            {
                return new Dg7ExtractionResult(
                    new Dg7ProbeReport(
                        VersionComponente: HardwareDiagnosticOrchestrator.VersionComponente,
                        EjecutadoEn: DateTimeOffset.Now,
                        Estado: EstadoDisponibilidadDg7.NO_SOPORTADO_EN_TARJETA,
                        Resumen: $"EF.DG7 no disponible en la tarjeta (SW={swDg7:X4}). Se utiliza apariencia textual del certificado.",
                        NombreLector: lectorDnie.NombreLector,
                        AtrHex: lectorDnie.AtrHex,
                        AppletIasEccPresente: iasEccOk,
                        AppletEmrtdPresente: true,
                        ProtocoloAccesoCardAccess: protocoloCardAccess,
                        SwSelectEmrtd: $"{swEmrtd:X4}",
                        SwSelectDg7: $"{swDg7:X4}",
                        ConsentimientoTitularOtorgado: consentimientoTitular,
                        ImagenRubricaObtenida: false,
                        ModoAparienciaRecomendado: "TEXTUAL_CERTIFICADO",
                        PinAccedido: false,
                        ImagenAlmacenadaEnDisco: false,
                        LimitacionTecnica: $"SELECT EF.DG7 devolvió SW={swDg7:X4}."),
                    null);
            }

            // EF.DG7 accesible: exigir consentimiento explícito del titular antes de leer los bytes biométricos
            if (!consentimientoTitular)
            {
                return new Dg7ExtractionResult(
                    new Dg7ProbeReport(
                        VersionComponente: HardwareDiagnosticOrchestrator.VersionComponente,
                        EjecutadoEn: DateTimeOffset.Now,
                        Estado: EstadoDisponibilidadDg7.DISPONIBLE_PENDIENTE_CONSENTIMIENTO,
                        Resumen: "EF.DG7 accesible en tarjeta, pendiente de consentimiento explícito del titular para lectura en memoria.",
                        NombreLector: lectorDnie.NombreLector,
                        AtrHex: lectorDnie.AtrHex,
                        AppletIasEccPresente: iasEccOk,
                        AppletEmrtdPresente: true,
                        ProtocoloAccesoCardAccess: protocoloCardAccess,
                        SwSelectEmrtd: $"{swEmrtd:X4}",
                        SwSelectDg7: "9000",
                        ConsentimientoTitularOtorgado: false,
                        ImagenRubricaObtenida: false,
                        ModoAparienciaRecomendado: "RUBRICA_DG7_Y_CERTIFICADO",
                        PinAccedido: false,
                        ImagenAlmacenadaEnDisco: false,
                        LimitacionTecnica: null),
                    null);
            }

            // Lectura binaria por bloques de EF.DG7 estrictamente en memoria
            byte[]? efDg7Bytes = LeerArchivoBinarioEnMemoria(hCard, activeProtocol, out ushort swReadErr);
            if (efDg7Bytes is null)
            {
                return new Dg7ExtractionResult(
                    new Dg7ProbeReport(
                        VersionComponente: HardwareDiagnosticOrchestrator.VersionComponente,
                        EjecutadoEn: DateTimeOffset.Now,
                        Estado: swReadErr == 0x6982 ? EstadoDisponibilidadDg7.REQUIERE_PACE_CAN_O_MRZ : EstadoDisponibilidadDg7.ERROR_COMUNICACION,
                        Resumen: $"No se pudo leer EF.DG7 (SW={swReadErr:X4}). Se utiliza apariencia textual del certificado.",
                        NombreLector: lectorDnie.NombreLector,
                        AtrHex: lectorDnie.AtrHex,
                        AppletIasEccPresente: iasEccOk,
                        AppletEmrtdPresente: true,
                        ProtocoloAccesoCardAccess: protocoloCardAccess,
                        SwSelectEmrtd: $"{swEmrtd:X4}",
                        SwSelectDg7: $"{swReadErr:X4}",
                        ConsentimientoTitularOtorgado: true,
                        ImagenRubricaObtenida: false,
                        ModoAparienciaRecomendado: "TEXTUAL_CERTIFICADO",
                        PinAccedido: false,
                        ImagenAlmacenadaEnDisco: false,
                        LimitacionTecnica: $"READ BINARY EF.DG7 devolvió SW={swReadErr:X4}."),
                    null);
            }

            var (rawImg, tlvErr) = Dg7ImageDecoder.ExtraerImagenDesdeTlvDg7(efDg7Bytes);
            System.Security.Cryptography.CryptographicOperations.ZeroMemory(efDg7Bytes);

            if (rawImg is null)
            {
                return new Dg7ExtractionResult(
                    new Dg7ProbeReport(
                        VersionComponente: HardwareDiagnosticOrchestrator.VersionComponente,
                        EjecutadoEn: DateTimeOffset.Now,
                        Estado: EstadoDisponibilidadDg7.FORMATO_IMAGEN_NO_DECODIFICABLE,
                        Resumen: $"EF.DG7 leído pero sin imagen decodificable ({tlvErr}). Se utiliza apariencia textual del certificado.",
                        NombreLector: lectorDnie.NombreLector,
                        AtrHex: lectorDnie.AtrHex,
                        AppletIasEccPresente: iasEccOk,
                        AppletEmrtdPresente: true,
                        ProtocoloAccesoCardAccess: protocoloCardAccess,
                        SwSelectEmrtd: $"{swEmrtd:X4}",
                        SwSelectDg7: "9000",
                        ConsentimientoTitularOtorgado: true,
                        ImagenRubricaObtenida: false,
                        ModoAparienciaRecomendado: "TEXTUAL_CERTIFICADO",
                        PinAccedido: false,
                        ImagenAlmacenadaEnDisco: false,
                        LimitacionTecnica: tlvErr),
                    null);
            }

            var (decoded, imgErr) = Dg7ImageDecoder.DecodificarImagenEnMemoria(rawImg);
            System.Security.Cryptography.CryptographicOperations.ZeroMemory(rawImg);

            if (decoded is null)
            {
                return new Dg7ExtractionResult(
                    new Dg7ProbeReport(
                        VersionComponente: HardwareDiagnosticOrchestrator.VersionComponente,
                        EjecutadoEn: DateTimeOffset.Now,
                        Estado: EstadoDisponibilidadDg7.FORMATO_IMAGEN_NO_DECODIFICABLE,
                        Resumen: $"Imagen DG7 no decodificable localmente ({imgErr}). Se utiliza apariencia textual del certificado.",
                        NombreLector: lectorDnie.NombreLector,
                        AtrHex: lectorDnie.AtrHex,
                        AppletIasEccPresente: iasEccOk,
                        AppletEmrtdPresente: true,
                        ProtocoloAccesoCardAccess: protocoloCardAccess,
                        SwSelectEmrtd: $"{swEmrtd:X4}",
                        SwSelectDg7: "9000",
                        ConsentimientoTitularOtorgado: true,
                        ImagenRubricaObtenida: false,
                        ModoAparienciaRecomendado: "TEXTUAL_CERTIFICADO",
                        PinAccedido: false,
                        ImagenAlmacenadaEnDisco: false,
                        LimitacionTecnica: imgErr),
                    null);
            }

            return new Dg7ExtractionResult(
                new Dg7ProbeReport(
                    VersionComponente: HardwareDiagnosticOrchestrator.VersionComponente,
                    EjecutadoEn: DateTimeOffset.Now,
                    Estado: EstadoDisponibilidadDg7.DISPONIBLE_Y_LEIDA,
                    Resumen: $"Rúbrica manuscrita DG7 leída y decodificada en memoria ({decoded.FormatoOrigen} {decoded.AnchoPx}x{decoded.AltoPx}px, sin persistencia en disco).",
                    NombreLector: lectorDnie.NombreLector,
                    AtrHex: lectorDnie.AtrHex,
                    AppletIasEccPresente: iasEccOk,
                    AppletEmrtdPresente: true,
                    ProtocoloAccesoCardAccess: protocoloCardAccess,
                    SwSelectEmrtd: $"{swEmrtd:X4}",
                    SwSelectDg7: "9000",
                    ConsentimientoTitularOtorgado: true,
                    ImagenRubricaObtenida: true,
                    ModoAparienciaRecomendado: "RUBRICA_DG7_Y_CERTIFICADO",
                    PinAccedido: false,
                    ImagenAlmacenadaEnDisco: false,
                    LimitacionTecnica: null),
                decoded);
        }
        finally
        {
            if (hCard != IntPtr.Zero)
            {
                if (inTransaction) _ = WinSCardNative.SCardEndTransaction(hCard, WinSCardNative.SCARD_LEAVE_CARD);
                _ = WinSCardNative.SCardDisconnect(hCard, WinSCardNative.SCARD_LEAVE_CARD);
            }
            if (hContext != IntPtr.Zero)
            {
                _ = WinSCardNative.SCardReleaseContext(hContext);
            }
        }
    }

    private static byte[]? LeerArchivoBinarioEnMemoria(IntPtr hCard, uint protocol, out ushort swError)
    {
        swError = 0x9000;
        var (swHead, head) = EnviarApdu(hCard, protocol, [0x00, 0xB0, 0x00, 0x00, 0x04]);
        if (swHead != 0x9000 || head.Length < 2)
        {
            swError = swHead;
            return null;
        }

        // Determinar longitud total desde cabecera BER-TLV
        int totalEsperado;
        if ((head[1] & 0x80) == 0) totalEsperado = 2 + head[1];
        else if (head[1] == 0x81 && head.Length >= 3) totalEsperado = 3 + head[2];
        else if (head[1] == 0x82 && head.Length >= 4) totalEsperado = 4 + ((head[2] << 8) | head[3]);
        else totalEsperado = 32768;

        totalEsperado = Math.Min(totalEsperado, 65535);
        using var ms = new MemoryStream(totalEsperado);
        ms.Write(head, 0, head.Length);

        int offset = head.Length;
        while (offset < totalEsperado)
        {
            int toRead = Math.Min(0xE0, totalEsperado - offset);
            byte p1 = (byte)((offset >> 8) & 0x7F);
            byte p2 = (byte)(offset & 0xFF);
            var (sw, chunk) = EnviarApdu(hCard, protocol, [0x00, 0xB0, p1, p2, (byte)toRead]);
            if (sw == 0x9000 && chunk.Length > 0)
            {
                ms.Write(chunk, 0, chunk.Length);
                offset += chunk.Length;
                if (chunk.Length < toRead) break;
            }
            else if ((sw & 0xFF00) == 0x6200 && chunk.Length > 0) // EOF parcial
            {
                ms.Write(chunk, 0, chunk.Length);
                break;
            }
            else
            {
                swError = sw;
                return ms.Length > 4 ? ms.ToArray() : null;
            }
        }

        return ms.ToArray();
    }

    private static (ushort Sw, byte[] Data) EnviarApdu(IntPtr hCard, uint protocol, byte[] apdu)
    {
        var pci = new WinSCardNative.SCARD_IO_REQUEST
        {
            dwProtocol = protocol,
            cbPciLength = (uint)Marshal.SizeOf<WinSCardNative.SCARD_IO_REQUEST>()
        };
        byte[] recv = new byte[512];
        uint recvLen = (uint)recv.Length;
        uint rc = WinSCardNative.SCardTransmit(hCard, ref pci, apdu, (uint)apdu.Length, IntPtr.Zero, recv, ref recvLen);
        if (rc != WinSCardNative.SCARD_S_SUCCESS || recvLen < 2)
        {
            return (0x6F00, Array.Empty<byte>());
        }

        ushort sw = (ushort)((recv[recvLen - 2] << 8) | recv[recvLen - 1]);
        int dataLen = (int)recvLen - 2;
        if (dataLen == 0) return (sw, Array.Empty<byte>());
        byte[] data = new byte[dataLen];
        Buffer.BlockCopy(recv, 0, data, 0, dataLen);
        return (sw, data);
    }

    private static Dg7ExtractionResult CrearErrorComunicacion(string lector, string? atr, bool consentimiento, string detalle) =>
        new(
            new Dg7ProbeReport(
                VersionComponente: HardwareDiagnosticOrchestrator.VersionComponente,
                EjecutadoEn: DateTimeOffset.Now,
                Estado: EstadoDisponibilidadDg7.ERROR_COMUNICACION,
                Resumen: $"{detalle} Se utiliza apariencia textual del certificado.",
                NombreLector: lector,
                AtrHex: atr,
                AppletIasEccPresente: false,
                AppletEmrtdPresente: false,
                ProtocoloAccesoCardAccess: null,
                SwSelectEmrtd: null,
                SwSelectDg7: null,
                ConsentimientoTitularOtorgado: consentimiento,
                ImagenRubricaObtenida: false,
                ModoAparienciaRecomendado: "TEXTUAL_CERTIFICADO",
                PinAccedido: false,
                ImagenAlmacenadaEnDisco: false,
                LimitacionTecnica: detalle),
            null);
}
