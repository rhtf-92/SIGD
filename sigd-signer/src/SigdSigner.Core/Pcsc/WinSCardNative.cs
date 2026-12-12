using System.Runtime.InteropServices;

namespace SigdSigner.Core.Pcsc;

/// <summary>
/// Invocaciones nativas Win32 PC/SC (winscard.dll) sin dependencias externas.
/// </summary>
internal static class WinSCardNative
{
    public const uint SCARD_SCOPE_USER = 0;
    public const uint SCARD_SCOPE_SYSTEM = 2;

    public const uint SCARD_S_SUCCESS = 0x00000000;
    public const uint SCARD_E_NO_SERVICE = 0x8010001D;
    public const uint SCARD_E_SERVICE_STOPPED = 0x8010001E;
    public const uint SCARD_E_NO_READERS_AVAILABLE = 0x8010002E;
    public const uint SCARD_E_NO_SMARTCARD = 0x8010000C;
    public const uint SCARD_E_TIMEOUT = 0x8010000A;
    public const uint SCARD_W_REMOVED_CARD = 0x80100069;
    public const uint SCARD_W_UNPOWERED_CARD = 0x80100067;
    public const uint SCARD_W_UNRESPONSIVE_CARD = 0x80100066;

    public const uint SCARD_SHARE_EXCLUSIVE = 1;
    public const uint SCARD_SHARE_SHARED = 2;
    public const uint SCARD_SHARE_DIRECT = 3;

    public const uint SCARD_PROTOCOL_T0 = 0x00000001;
    public const uint SCARD_PROTOCOL_T1 = 0x00000002;
    public const uint SCARD_LEAVE_CARD = 0;

    public const uint SCARD_STATE_UNAWARE = 0x00000000;
    public const uint SCARD_STATE_IGNORE = 0x00000001;
    public const uint SCARD_STATE_CHANGED = 0x00000002;
    public const uint SCARD_STATE_UNKNOWN = 0x00000004;
    public const uint SCARD_STATE_UNAVAILABLE = 0x00000008;
    public const uint SCARD_STATE_EMPTY = 0x00000010;
    public const uint SCARD_STATE_PRESENT = 0x00000020;
    public const uint SCARD_STATE_ATRMATCH = 0x00000040;
    public const uint SCARD_STATE_EXCLUSIVE = 0x00000080;
    public const uint SCARD_STATE_INUSE = 0x00000100;
    public const uint SCARD_STATE_MUTE = 0x00000200;

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct SCARD_READERSTATE
    {
        [MarshalAs(UnmanagedType.LPWStr)]
        public string szReader;
        public IntPtr pvUserData;
        public uint dwCurrentState;
        public uint dwEventState;
        public uint cbAtr;
        [MarshalAs(UnmanagedType.ByValArray, SizeConst = 36)]
        public byte[] rgbAtr;
    }

    [DllImport("winscard.dll", SetLastError = false)]
    public static extern uint SCardEstablishContext(
        uint dwScope,
        IntPtr pvReserved1,
        IntPtr pvReserved2,
        out IntPtr phContext);

    [DllImport("winscard.dll", SetLastError = false)]
    public static extern uint SCardReleaseContext(IntPtr hContext);

    [DllImport("winscard.dll", CharSet = CharSet.Unicode, EntryPoint = "SCardListReadersW", SetLastError = false)]
    public static extern uint SCardListReaders(
        IntPtr hContext,
        string? mszGroups,
        char[]? mszReaders,
        ref uint pcchReaders);

    [DllImport("winscard.dll", CharSet = CharSet.Unicode, EntryPoint = "SCardGetStatusChangeW", SetLastError = false)]
    public static extern uint SCardGetStatusChange(
        IntPtr hContext,
        uint dwTimeout,
        [In, Out] SCARD_READERSTATE[] rgReaderStates,
        uint cReaders);

    [StructLayout(LayoutKind.Sequential)]
    public struct SCARD_IO_REQUEST
    {
        public uint dwProtocol;
        public uint cbPciLength;
    }

    [DllImport("winscard.dll", CharSet = CharSet.Unicode, EntryPoint = "SCardConnectW", SetLastError = false)]
    public static extern uint SCardConnect(
        IntPtr hContext,
        string szReader,
        uint dwShareMode,
        uint dwPreferredProtocols,
        out IntPtr phCard,
        out uint pdwActiveProtocol);

    [DllImport("winscard.dll", SetLastError = false)]
    public static extern uint SCardDisconnect(
        IntPtr hCard,
        uint dwDisposition);

    [DllImport("winscard.dll", SetLastError = false)]
    public static extern uint SCardBeginTransaction(IntPtr hCard);

    [DllImport("winscard.dll", SetLastError = false)]
    public static extern uint SCardEndTransaction(
        IntPtr hCard,
        uint dwDisposition);

    [DllImport("winscard.dll", SetLastError = false)]
    public static extern uint SCardTransmit(
        IntPtr hCard,
        ref SCARD_IO_REQUEST pioSendPci,
        byte[] pbSendBuffer,
        uint cbSendLength,
        IntPtr pioRecvPci,
        byte[] pbRecvBuffer,
        ref uint pcbRecvLength);

    public static string DescribirCodigoPcsc(uint code) => code switch
    {
        SCARD_S_SUCCESS => "SCARD_S_SUCCESS",
        SCARD_E_NO_SERVICE => "SCARD_E_NO_SERVICE (Servicio SCardSvr no activo)",
        SCARD_E_SERVICE_STOPPED => "SCARD_E_SERVICE_STOPPED (Servicio SCardSvr detenido)",
        SCARD_E_NO_READERS_AVAILABLE => "SCARD_E_NO_READERS_AVAILABLE (Sin lectores PC/SC conectados)",
        SCARD_E_NO_SMARTCARD => "SCARD_E_NO_SMARTCARD (Sin tarjeta insertada)",
        SCARD_E_TIMEOUT => "SCARD_E_TIMEOUT",
        SCARD_W_REMOVED_CARD => "SCARD_W_REMOVED_CARD",
        SCARD_W_UNPOWERED_CARD => "SCARD_W_UNPOWERED_CARD",
        SCARD_W_UNRESPONSIVE_CARD => "SCARD_W_UNRESPONSIVE_CARD",
        _ => $"SCARD_0x{code:X8}"
    };
}
