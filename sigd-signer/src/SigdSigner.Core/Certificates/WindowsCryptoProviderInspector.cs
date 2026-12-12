using System.Runtime.InteropServices;
using System.Security.Cryptography.X509Certificates;
using Microsoft.Win32;
using SigdSigner.Core.Models;

namespace SigdSigner.Core.Certificates;

/// <summary>
/// Inspecciona los metadatos Win32 CryptoAPI/CNG del proveedor criptográfico asociado a un certificado
/// (CERT_KEY_PROV_INFO_PROP_ID) sin invocar diálogo de PIN ni acceder al chip de la tarjeta.
/// </summary>
public static class WindowsCryptoProviderInspector
{
    private const uint CERT_KEY_PROV_INFO_PROP_ID = 2;

    private static readonly string[] PalabrasClaveProveedorSmartCard =
    [
        "SMART CARD", "SMARTCARD", "DNIE", "RENIEC", "ASECARD", "ATHENA", "IDEMIA",
        "BIT4", "OBERTHUR", "IASECC", "IAS-ECC", "TOKEN", "CARD", "GEMALTO", "SAFE", "CRYPTOKI"
    ];

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct CRYPT_KEY_PROV_INFO
    {
        public IntPtr pwszContainerName;
        public IntPtr pwszProvName;
        public uint dwProvType;
        public uint dwFlags;
        public uint cProvParam;
        public IntPtr rgProvParam;
        public uint dwKeySpec;
    }

    [DllImport("crypt32.dll", SetLastError = true)]
    private static extern bool CertGetCertificateContextProperty(
        IntPtr pCertContext,
        uint dwPropId,
        IntPtr pvData,
        ref uint pcbData);

    public static CryptoProviderBindingInfo? InspeccionarProveedor(X509Certificate2 cert)
    {
        if (!OperatingSystem.IsWindows() || cert.Handle == IntPtr.Zero)
        {
            return null;
        }

        uint pcbData = 0;
        if (!CertGetCertificateContextProperty(cert.Handle, CERT_KEY_PROV_INFO_PROP_ID, IntPtr.Zero, ref pcbData) || pcbData == 0)
        {
            return null;
        }

        IntPtr buffer = Marshal.AllocHGlobal((int)pcbData);
        try
        {
            if (!CertGetCertificateContextProperty(cert.Handle, CERT_KEY_PROV_INFO_PROP_ID, buffer, ref pcbData))
            {
                return null;
            }

            var info = Marshal.PtrToStructure<CRYPT_KEY_PROV_INFO>(buffer);
            string provName = info.pwszProvName != IntPtr.Zero ? (Marshal.PtrToStringUni(info.pwszProvName) ?? string.Empty) : string.Empty;
            string containerName = info.pwszContainerName != IntPtr.Zero ? (Marshal.PtrToStringUni(info.pwszContainerName) ?? string.Empty) : string.Empty;
            bool esCng = info.dwProvType == 0;
            bool esSmartCard = EsNombreProveedorSmartCard(provName);
            bool existe = VerificarExistenciaProveedorEnWindows(provName, esCng);

            return new CryptoProviderBindingInfo(
                NombreProveedor: provName,
                NombreContenedor: containerName,
                TipoProveedor: info.dwProvType,
                EspecificacionClave: info.dwKeySpec,
                EsCngKsp: esCng,
                EsProveedorTarjetaInteligente: esSmartCard,
                ExisteProveedorEnSistema: existe
            );
        }
        finally
        {
            Marshal.FreeHGlobal(buffer);
        }
    }

    public static bool EsNombreProveedorSmartCard(string? provName)
    {
        if (string.IsNullOrWhiteSpace(provName)) return false;
        var upper = provName.ToUpperInvariant();
        return PalabrasClaveProveedorSmartCard.Any(k => upper.Contains(k, StringComparison.Ordinal));
    }

    private static bool VerificarExistenciaProveedorEnWindows(string provName, bool esCng)
    {
        if (!OperatingSystem.IsWindows() || string.IsNullOrWhiteSpace(provName)) return false;
        try
        {
            if (esCng)
            {
                using var ksp = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64)
                    .OpenSubKey($@"SYSTEM\CurrentControlSet\Control\Cryptography\Providers\{provName}", writable: false);
                if (ksp is not null) return true;
            }

            foreach (var view in new[] { RegistryView.Registry64, RegistryView.Registry32 })
            {
                using var csp = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, view)
                    .OpenSubKey($@"SOFTWARE\Microsoft\Cryptography\Defaults\Provider\{provName}", writable: false);
                if (csp is not null) return true;
            }
        }
        catch
        {
            // Ignorar errores de acceso al registro.
        }
        return false;
    }
}
