using System.Net;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.Cryptography.Pkcs;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace SigdDnieAgent;

internal static class Program
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        WriteIndented = false,
    };

    private static readonly string[] SmartCardProviders =
    {
        "Microsoft Smart Card Key Storage Provider",
        "Smart Card",
        "Bit4id",
        "Gemalto",
        "IDEMIA",
        "Oberthur",
        "DNIe",
        "SafeNet",
        "eToken",
        "Base Smart Card",
    };

    public static async Task Main()
    {
        var portRaw = Environment.GetEnvironmentVariable("SIGD_DNIE_PORT");
        var port = int.TryParse(portRaw, out var parsedPort) && parsedPort > 0 ? parsedPort : 47890;
        var prefix = $"http://127.0.0.1:{port}/";

        using var listener = new HttpListener();
        listener.Prefixes.Add(prefix);
        listener.Start();

        Console.WriteLine($"[SIGD-DNIe-Agent] Escuchando en {prefix}");
        Console.WriteLine("[SIGD-DNIe-Agent] Esperando solicitudes de firma desde SIGD (Ctrl+C para salir)...");

        using var cts = new CancellationTokenSource();
        Console.CancelKeyPress += (_, e) =>
        {
            e.Cancel = true;
            cts.Cancel();
        };

        while (!cts.IsCancellationRequested)
        {
            HttpListenerContext ctx;
            try
            {
                ctx = await listener.GetContextAsync().WaitAsync(cts.Token);
            }
            catch (OperationCanceledException)
            {
                break;
            }
            catch (HttpListenerException)
            {
                break;
            }

            _ = Task.Run(() => HandleRequestAsync(ctx), CancellationToken.None);
        }
    }

    private static async Task HandleRequestAsync(HttpListenerContext ctx)
    {
        var req = ctx.Request;
        var res = ctx.Response;

        ApplyCorsHeaders(req, res);

        if (string.Equals(req.HttpMethod, "OPTIONS", StringComparison.OrdinalIgnoreCase))
        {
            res.StatusCode = 204;
            res.Close();
            return;
        }

        var path = (req.Url?.AbsolutePath ?? "/").TrimEnd('/');
        if (string.IsNullOrEmpty(path)) path = "/";

        try
        {
            if (req.HttpMethod == "GET" && path == "/api/dnie/status")
            {
                var pcsc = PcscReaderDetector.Inspect();
                var certs = CertificateService.ListCertificates();
                var dnieDetected = pcsc.Readers.Any(r => r.CardPresent) || certs.Any(c => c.IsReniecDnie && !c.IsExpired);

                await WriteJsonAsync(res, 200, new
                {
                    agent = "SIGD-DNIe-Agent",
                    version = "1.0.0",
                    platform = "win32",
                    smartCardServiceActive = pcsc.SmartCardServiceActive,
                    serviceMessage = pcsc.Message,
                    readers = pcsc.Readers,
                    certificatesCount = certs.Count,
                    dnieDetected,
                    timestampIso = DateTimeOffset.UtcNow.ToString("O"),
                });
                return;
            }

            if (req.HttpMethod == "GET" && path == "/api/dnie/certificates")
            {
                var certs = CertificateService.ListCertificates();
                await WriteJsonAsync(res, 200, new { certificates = certs });
                return;
            }

            if (req.HttpMethod == "POST" && path == "/api/dnie/sign-cms")
            {
                using var reader = new StreamReader(req.InputStream, req.ContentEncoding ?? Encoding.UTF8);
                var body = await reader.ReadToEndAsync();
                SignCmsRequest? payload;
                try
                {
                    payload = JsonSerializer.Deserialize<SignCmsRequest>(body, JsonOptions);
                }
                catch
                {
                    await WriteJsonAsync(res, 400, new { error = "Cuerpo JSON inválido." });
                    return;
                }

                if (payload is null || string.IsNullOrWhiteSpace(payload.Thumbprint) || string.IsNullOrWhiteSpace(payload.DataBase64))
                {
                    await WriteJsonAsync(res, 400, new
                    {
                        error = "Los campos thumbprint y dataBase64 son obligatorios.",
                    });
                    return;
                }

                byte[] dataBytes;
                try
                {
                    dataBytes = Convert.FromBase64String(payload.DataBase64.Trim());
                }
                catch
                {
                    await WriteJsonAsync(res, 400, new { error = "dataBase64 no tiene formato Base64 válido." });
                    return;
                }

                if (dataBytes.Length == 0)
                {
                    await WriteJsonAsync(res, 400, new { error = "No hay bytes para firmar." });
                    return;
                }

                try
                {
                    var result = CertificateService.SignDetachedCms(payload.Thumbprint.Trim(), dataBytes);
                    await WriteJsonAsync(res, 200, result);
                }
                catch (KeyNotFoundException ex)
                {
                    await WriteJsonAsync(res, 404, new { error = ex.Message });
                }
                catch (CryptographicException ex)
                {
                    Console.Error.WriteLine($"[SIGD-DNIe-Agent] CryptographicException: {ex.Message}");
                    await WriteJsonAsync(res, 400, new
                    {
                        error = "Firma cancelada por el usuario o PIN del DNIe incorrecto.",
                        detail = ex.Message,
                    });
                }
                return;
            }

            await WriteJsonAsync(res, 404, new { error = $"Ruta no encontrada: {req.HttpMethod} {path}" });
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"[SIGD-DNIe-Agent] Error: {ex}");
            await WriteJsonAsync(res, 500, new { error = "Error interno del agente local DNIe.", detail = ex.Message });
        }
    }

    private static void ApplyCorsHeaders(HttpListenerRequest req, HttpListenerResponse res)
    {
        var origin = req.Headers["Origin"];
        var allowedExtra = Environment.GetEnvironmentVariable("SIGD_ALLOWED_ORIGIN");
        var isAllowed = !string.IsNullOrWhiteSpace(origin) && (
            origin.Equals("http://localhost:5173", StringComparison.OrdinalIgnoreCase) ||
            origin.Equals("http://127.0.0.1:5173", StringComparison.OrdinalIgnoreCase) ||
            origin.StartsWith("http://localhost:", StringComparison.OrdinalIgnoreCase) ||
            origin.StartsWith("http://127.0.0.1:", StringComparison.OrdinalIgnoreCase) ||
            (origin.StartsWith("https://", StringComparison.OrdinalIgnoreCase) &&
             origin.EndsWith(".onrender.com", StringComparison.OrdinalIgnoreCase)) ||
            (!string.IsNullOrWhiteSpace(allowedExtra) && origin.Equals(allowedExtra, StringComparison.OrdinalIgnoreCase))
        );

        res.Headers["Access-Control-Allow-Origin"] = isAllowed ? origin! : "http://localhost:5173";
        res.Headers["Vary"] = "Origin";
        res.Headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
        res.Headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization";
        res.Headers["Access-Control-Allow-Private-Network"] = "true";
    }

    private static async Task WriteJsonAsync(HttpListenerResponse res, int statusCode, object payload)
    {
        var json = JsonSerializer.Serialize(payload, JsonOptions);
        var buffer = Encoding.UTF8.GetBytes(json);
        res.StatusCode = statusCode;
        res.ContentType = "application/json; charset=utf-8";
        res.ContentLength64 = buffer.Length;
        await res.OutputStream.WriteAsync(buffer);
        res.Close();
    }

    internal sealed record SignCmsRequest(string? Thumbprint, string? DataBase64);

    internal sealed record ReaderStatusDto(
        string Name,
        bool CardPresent,
        string? AtrHex,
        string StateLabel
    );

    internal sealed record CertificateInfoDto(
        string Thumbprint,
        string Subject,
        string CommonName,
        string? Dni,
        string Issuer,
        string IssuerCn,
        string NotBeforeIso,
        string NotAfterIso,
        bool IsExpired,
        string KeyAlgorithm,
        string ProviderName,
        bool IsSmartCard,
        bool IsReniecDnie,
        string CertificatePem
    );

    private static class CertificateService
    {
        public static List<CertificateInfoDto> ListCertificates()
        {
            var list = new List<CertificateInfoDto>();
            using var store = new X509Store(StoreName.My, StoreLocation.CurrentUser);
            store.Open(OpenFlags.ReadOnly | OpenFlags.OpenExistingOnly);

            var now = DateTime.UtcNow;
            foreach (var cert in store.Certificates)
            {
                if (!cert.HasPrivateKey) continue;

                var commonName = cert.GetNameInfo(X509NameType.SimpleName, false);
                var issuerCn = cert.GetNameInfo(X509NameType.SimpleName, true);
                var dni = ExtractDni(cert.Subject);
                var (providerName, isHardware) = InspectKeyProvider(cert);
                var isSmartCard = isHardware || (
                    !providerName.Contains("Software", StringComparison.OrdinalIgnoreCase) &&
                    SmartCardProviders.Any(p => providerName.Contains(p, StringComparison.OrdinalIgnoreCase)));
                var isReniecDnie =
                    isSmartCard ||
                    cert.Issuer.Contains("RENIEC", StringComparison.OrdinalIgnoreCase) ||
                    cert.Issuer.Contains("ECEREP", StringComparison.OrdinalIgnoreCase) ||
                    cert.Issuer.Contains("ECERNEP", StringComparison.OrdinalIgnoreCase) ||
                    cert.Subject.Contains("RENIEC", StringComparison.OrdinalIgnoreCase);

                var trimmedCn = string.IsNullOrWhiteSpace(commonName) ? cert.Subject : commonName.Trim();
                var isGuidCn = Regex.IsMatch(trimmedCn, @"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", RegexOptions.IgnoreCase);
                if (isGuidCn || (!isReniecDnie && !isSmartCard && string.IsNullOrWhiteSpace(dni)))
                {
                    continue;
                }

                list.Add(new CertificateInfoDto(
                    Thumbprint: cert.Thumbprint,
                    Subject: cert.Subject,
                    CommonName: trimmedCn,
                    Dni: dni,
                    Issuer: cert.Issuer,
                    IssuerCn: string.IsNullOrWhiteSpace(issuerCn) ? cert.Issuer : issuerCn,
                    NotBeforeIso: cert.NotBefore.ToUniversalTime().ToString("O"),
                    NotAfterIso: cert.NotAfter.ToUniversalTime().ToString("O"),
                    IsExpired: cert.NotAfter.ToUniversalTime() < now || cert.NotBefore.ToUniversalTime() > now,
                    KeyAlgorithm: cert.PublicKey.Oid.FriendlyName ?? cert.GetKeyAlgorithm(),
                    ProviderName: providerName,
                    IsSmartCard: isSmartCard,
                    IsReniecDnie: isReniecDnie,
                    CertificatePem: cert.ExportCertificatePem()
                ));
            }

            return list
                .OrderByDescending(c => c.IsReniecDnie && !c.IsExpired)
                .ThenByDescending(c => Regex.IsMatch(c.CommonName ?? "", @"\bFIR\b", RegexOptions.IgnoreCase))
                .ThenByDescending(c => c.IsReniecDnie)
                .ThenByDescending(c => c.IsSmartCard)
                .ThenBy(c => c.IsExpired)
                .ThenBy(c => c.CommonName, StringComparer.OrdinalIgnoreCase)
                .ToList();
        }

        public static object SignDetachedCms(string thumbprint, byte[] dataBytes)
        {
            var normalized = thumbprint.Replace(" ", "").ToUpperInvariant();
            using var store = new X509Store(StoreName.My, StoreLocation.CurrentUser);
            store.Open(OpenFlags.ReadOnly | OpenFlags.OpenExistingOnly);

            var found = store.Certificates.Find(X509FindType.FindByThumbprint, normalized, false);
            if (found.Count == 0)
            {
                throw new KeyNotFoundException($"No se encontró ningún certificado con thumbprint {thumbprint} en CurrentUser\\My.");
            }

            var cert = found[0];
            if (!cert.HasPrivateKey)
            {
                throw new CryptographicException("El certificado seleccionado no tiene clave privada accesible.");
            }

            var contentInfo = new ContentInfo(dataBytes);
            var signedCms = new SignedCms(contentInfo, detached: true);
            var signer = new CmsSigner(SubjectIdentifierType.IssuerAndSerialNumber, cert)
            {
                DigestAlgorithm = new Oid("2.16.840.1.101.3.4.2.1"), // SHA-256
                IncludeOption = X509IncludeOption.WholeChain,
            };
            signer.SignedAttributes.Add(new Pkcs9SigningTime(DateTime.UtcNow));

            // silent: false solicita el diálogo nativo de PIN del DNIe cuando la clave está en tarjeta inteligente.
            signedCms.ComputeSignature(signer, silent: false);

            var cmsBytes = signedCms.Encode();
            var signatureHex = Convert.ToHexString(cmsBytes).ToLowerInvariant();
            var signatureBase64 = Convert.ToBase64String(cmsBytes);

            return new
            {
                signatureHex,
                signatureBase64,
                certificatePem = cert.ExportCertificatePem(),
                signerCommonName = cert.GetNameInfo(X509NameType.SimpleName, false),
                signerDni = ExtractDni(cert.Subject),
                issuer = cert.Issuer,
                thumbprint = cert.Thumbprint,
                signedAtIso = DateTimeOffset.UtcNow.ToString("O"),
            };
        }

        private static (string ProviderName, bool IsHardware) InspectKeyProvider(X509Certificate2 cert)
        {
            try
            {
                using var rsa = cert.GetRSAPrivateKey();
                if (rsa is RSACng rsaCng)
                {
                    var prov = rsaCng.Key.Provider?.Provider ?? "Microsoft Software Key Storage Provider";
                    var isHw = rsaCng.Key.IsEphemeral == false &&
                               SmartCardProviders.Any(p => prov.Contains(p, StringComparison.OrdinalIgnoreCase) && !prov.Contains("Software"));
                    return (prov, isHw);
                }
                if (rsa is RSACryptoServiceProvider rsaCsp)
                {
                    return (rsaCsp.CspKeyContainerInfo.ProviderName ?? "Microsoft CSP", rsaCsp.CspKeyContainerInfo.HardwareDevice);
                }
            }
            catch
            {
                // Algunas tarjetas inteligentes lanzan excepción si el driver CSP bloquea la inspección sin PIN.
            }

            try
            {
                using var ecdsa = cert.GetECDsaPrivateKey();
                if (ecdsa is ECDsaCng ecCng)
                {
                    var prov = ecCng.Key.Provider?.Provider ?? "CNG";
                    var isHw = prov.Contains("Smart Card", StringComparison.OrdinalIgnoreCase);
                    return (prov, isHw);
                }
            }
            catch
            {
            }

            return ("Almacen Windows / SmartCard", false);
        }

        private static string? ExtractDni(string subject)
        {
            if (string.IsNullOrWhiteSpace(subject)) return null;

            var serialMatch = Regex.Match(subject, @"(?:SERIALNUMBER|OID\.2\.5\.4\.5)\s*=\s*(?:DNI[:\s-]*)?(\d{8})\b", RegexOptions.IgnoreCase);
            if (serialMatch.Success) return serialMatch.Groups[1].Value;

            var dniKeyword = Regex.Match(subject, @"\bDNI[:\s-]*(\d{8})\b", RegexOptions.IgnoreCase);
            if (dniKeyword.Success) return dniKeyword.Groups[1].Value;

            var isolated = Regex.Match(subject, @"(?<!\d)(\d{8})(?!\d)");
            return isolated.Success ? isolated.Groups[1].Value : null;
        }
    }

    private static class PcscReaderDetector
    {
        private const uint SCARD_SCOPE_USER = 0;
        private const uint SCARD_E_NO_SERVICE = 0x8010001D;
        private const uint SCARD_E_NO_READERS_AVAILABLE = 0x8010002E;
        private const uint SCARD_STATE_PRESENT = 0x00000020;
        private const uint SCARD_STATE_EMPTY = 0x00000010;
        private const uint SCARD_STATE_UNAWARE = 0x00000000;

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct SCARD_READERSTATE
        {
            public string szReader;
            public IntPtr pvUserData;
            public uint dwCurrentState;
            public uint dwEventState;
            public uint cbAtr;
            [MarshalAs(UnmanagedType.ByValArray, SizeConst = 36)]
            public byte[] rgbAtr;
        }

        [DllImport("winscard.dll")]
        private static extern uint SCardEstablishContext(uint dwScope, IntPtr pvReserved1, IntPtr pvReserved2, out IntPtr phContext);

        [DllImport("winscard.dll")]
        private static extern uint SCardReleaseContext(IntPtr hContext);

        [DllImport("winscard.dll", CharSet = CharSet.Unicode)]
        private static extern uint SCardListReadersW(IntPtr hContext, string? mszGroups, char[]? mszReaders, ref uint pcchReaders);

        [DllImport("winscard.dll", CharSet = CharSet.Unicode)]
        private static extern uint SCardGetStatusChangeW(IntPtr hContext, uint dwTimeout, [In, Out] SCARD_READERSTATE[] rgReaderStates, uint cReaders);

        public static (bool SmartCardServiceActive, string Message, List<ReaderStatusDto> Readers) Inspect()
        {
            var readers = new List<ReaderStatusDto>();
            var establish = SCardEstablishContext(SCARD_SCOPE_USER, IntPtr.Zero, IntPtr.Zero, out var context);
            if (establish == SCARD_E_NO_SERVICE)
            {
                return (false, "El servicio Tarjeta inteligente de Windows (SCardSvr) está detenido. Conecta un lector USB o inicia SCardSvr.", readers);
            }
            if (establish != 0)
            {
                return (false, $"No se pudo abrir contexto PC/SC (0x{establish:X8}).", readers);
            }

            try
            {
                uint charCount = 0;
                var lenResult = SCardListReadersW(context, null, null, ref charCount);
                if (lenResult == SCARD_E_NO_READERS_AVAILABLE || charCount == 0)
                {
                    return (true, "Servicio PC/SC activo, sin lectores USB conectados actualmente.", readers);
                }
                if (lenResult != 0)
                {
                    return (true, $"Error al enumerar lectores PC/SC (0x{lenResult:X8}).", readers);
                }

                var buffer = new char[charCount];
                var listResult = SCardListReadersW(context, null, buffer, ref charCount);
                if (listResult != 0)
                {
                    return (true, $"No se pudo leer la lista de lectores (0x{listResult:X8}).", readers);
                }

                var names = ParseMultiString(buffer);
                if (names.Count == 0)
                {
                    return (true, "Servicio PC/SC activo, sin lectores disponibles.", readers);
                }

                var states = names.Select(n => new SCARD_READERSTATE
                {
                    szReader = n,
                    dwCurrentState = SCARD_STATE_UNAWARE,
                    rgbAtr = new byte[36],
                }).ToArray();

                var statusResult = SCardGetStatusChangeW(context, 0, states, (uint)states.Length);
                if (statusResult == 0)
                {
                    foreach (var st in states)
                    {
                        var present = (st.dwEventState & SCARD_STATE_PRESENT) != 0;
                        var empty = (st.dwEventState & SCARD_STATE_EMPTY) != 0;
                        string? atrHex = null;
                        if (present && st.cbAtr > 0 && st.cbAtr <= 36)
                        {
                            atrHex = Convert.ToHexString(st.rgbAtr, 0, (int)st.cbAtr);
                        }

                        var label = present ? "Tarjeta insertada (DNIe listo)" : empty ? "Lector vacío (sin tarjeta)" : "Estado desconocido";
                        readers.Add(new ReaderStatusDto(st.szReader, present, atrHex, label));
                    }
                }
                else
                {
                    foreach (var name in names)
                    {
                        readers.Add(new ReaderStatusDto(name, false, null, "Lector detectado"));
                    }
                }

                return (true, $"Se detectaron {readers.Count} lector(es) USB.", readers);
            }
            finally
            {
                _ = SCardReleaseContext(context);
            }
        }

        private static List<string> ParseMultiString(char[] buffer)
        {
            var result = new List<string>();
            var sb = new StringBuilder();
            foreach (var ch in buffer)
            {
                if (ch == '\0')
                {
                    if (sb.Length == 0) break;
                    result.Add(sb.ToString());
                    sb.Clear();
                }
                else
                {
                    sb.Append(ch);
                }
            }
            return result;
        }
    }
}
