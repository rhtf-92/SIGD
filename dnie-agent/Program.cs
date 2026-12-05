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

    private static readonly SemaphoreSlim SmartCardGate = new(1, 1);
    private static AgentSnapshot? _cachedSnapshot;
    private static long _cachedSnapshotTick;

    public static async Task Main()
    {
        ConsoleHelper.DisableQuickEditMode();

        var portRaw = Environment.GetEnvironmentVariable("SIGD_DNIE_PORT");
        var port = int.TryParse(portRaw, out var parsedPort) && parsedPort > 0 ? parsedPort : 47890;
        var prefix = $"http://127.0.0.1:{port}/";

        using var singleInstance = new Mutex(true, @"Local\SIGD_DNIe_Agent_SingleInstance", out var createdNew);
        if (!createdNew)
        {
            Console.WriteLine($"[SIGD-DNIe-Agent] Ya existe una instancia activa escuchando en {prefix}.");
            Console.WriteLine("[SIGD-DNIe-Agent] Puedes usar directamente la ventana que ya está abierta.");
            return;
        }

        using var listener = new HttpListener();
        listener.Prefixes.Add(prefix);
        try
        {
            listener.Start();
        }
        catch (HttpListenerException ex)
        {
            Console.Error.WriteLine($"[SIGD-DNIe-Agent] No se pudo abrir el puerto {port}: {ex.Message}");
            return;
        }

        Console.WriteLine($"[SIGD-DNIe-Agent v1.1.0] Escuchando en {prefix}");
        Console.WriteLine("[SIGD-DNIe-Agent] Protección QuickEdit desactivada e instancia única activa.");
        Console.WriteLine("[SIGD-DNIe-Agent] Esperando solicitudes desde SIGD (Ctrl+C para salir)...");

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

        GC.KeepAlive(singleInstance);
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
                var snap = await InspectSnapshotAsync();

                await WriteJsonAsync(res, 200, new
                {
                    agent = "SIGD-DNIe-Agent",
                    version = "1.1.0",
                    platform = "win32",
                    smartCardServiceActive = snap.SmartCardServiceActive,
                    certPropServiceActive = snap.CertPropServiceActive,
                    serviceMessage = snap.ServiceMessage,
                    readers = snap.Readers,
                    certificatesCount = snap.Certificates.Count,
                    certificates = snap.Certificates,
                    hiddenCachedCount = snap.HiddenCachedCount,
                    dnieDetected = snap.DnieDetected,
                    diagnosticCode = snap.DiagnosticCode,
                    diagnosticHint = snap.DiagnosticHint,
                    timestampIso = snap.TimestampIso,
                });
                return;
            }

            if (req.HttpMethod == "GET" && path == "/api/dnie/certificates")
            {
                var snap = await InspectSnapshotAsync();
                await WriteJsonAsync(res, 200, new { certificates = snap.Certificates });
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
                    await SmartCardGate.WaitAsync();
                    try
                    {
                        var result = CertificateService.SignDetachedCms(payload.Thumbprint.Trim(), dataBytes);
                        _cachedSnapshot = null;
                        await WriteJsonAsync(res, 200, result);
                    }
                    finally
                    {
                        SmartCardGate.Release();
                    }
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

    private static async Task<AgentSnapshot> InspectSnapshotAsync()
    {
        await SmartCardGate.WaitAsync();
        try
        {
            var nowTick = Environment.TickCount64;
            var pcsc = PcscReaderDetector.Inspect();
            var fingerprintActual = string.Join("|", pcsc.Readers.Select(r => $"{r.Name}:{r.CardPresent}:{r.AtrHex}:{r.IsMute}:{r.IsInUse}"));

            if (_cachedSnapshot is not null &&
                nowTick - _cachedSnapshotTick <= 1200 &&
                string.Equals(_cachedSnapshot.ReaderFingerprint, fingerprintActual, StringComparison.Ordinal))
            {
                return _cachedSnapshot;
            }

            var anyCardPresent = pcsc.Readers.Any(r => r.CardPresent);
            var certPropActive = WindowsServiceInspector.IsServiceRunning("CertPropSvc");
            var (certs, hiddenCachedCount) = CertificateService.ListCertificates(anyCardPresent);
            var (diagCode, diagHint) = BuildDiagnostic(pcsc, certPropActive, certs, hiddenCachedCount);

            var snap = new AgentSnapshot(
                SmartCardServiceActive: pcsc.SmartCardServiceActive,
                CertPropServiceActive: certPropActive,
                ServiceMessage: pcsc.Message,
                Readers: pcsc.Readers,
                Certificates: certs,
                HiddenCachedCount: hiddenCachedCount,
                DnieDetected: anyCardPresent || certs.Any(c => c.IsReniecDnie && !c.IsExpired),
                DiagnosticCode: diagCode,
                DiagnosticHint: diagHint,
                TimestampIso: DateTimeOffset.UtcNow.ToString("O"),
                ReaderFingerprint: fingerprintActual
            );
            _cachedSnapshot = snap;
            _cachedSnapshotTick = Environment.TickCount64;
            return snap;
        }
        finally
        {
            SmartCardGate.Release();
        }
    }

    private static (string Code, string Hint) BuildDiagnostic(
        (bool SmartCardServiceActive, string Message, List<ReaderStatusDto> Readers) pcsc,
        bool certPropActive,
        List<CertificateInfoDto> certs,
        int hiddenCachedCount)
    {
        if (!pcsc.SmartCardServiceActive)
        {
            return (
                "SCARD_SERVICE_STOPPED",
                "El servicio Tarjeta Inteligente de Windows (SCardSvr) está detenido. Conecta el lector USB o reinicia el servicio."
            );
        }

        if (pcsc.Readers.Count == 0)
        {
            return (
                "NO_READER",
                "No se detecta ningún lector USB de DNIe conectado. Verifica el cable USB o cambia de puerto."
            );
        }

        var muteReader = pcsc.Readers.FirstOrDefault(r => r.IsMute);
        if (muteReader is not null)
        {
            return (
                "CARD_MUTE",
                $"El lector '{muteReader.Name}' detecta tarjeta, pero el chip no responde (MUTE). Verifica que el DNIe no esté al revés y limpia el chip dorado."
            );
        }

        var inUseReader = pcsc.Readers.FirstOrDefault(r => r.IsInUse);
        if (inUseReader is not null && certs.Count == 0)
        {
            return (
                "CARD_IN_USE",
                $"El lector '{inUseReader.Name}' está bloqueado en modo exclusivo por otro programa (ej. Firma Perú o Adobe)."
            );
        }

        var presentReaders = pcsc.Readers.Where(r => r.CardPresent).ToList();
        if (presentReaders.Count == 0)
        {
            var sufijoCache = hiddenCachedCount > 0
                ? $" Se ocultaron {hiddenCachedCount} certificado(s) en caché de una tarjeta retirada."
                : "";
            return (
                "NO_CARD",
                $"Lector USB listo, pero no hay ningún DNIe insertado.{sufijoCache}"
            );
        }

        if (certs.Count == 0)
        {
            if (!certPropActive)
            {
                return (
                    "CERT_PROP_STOPPED",
                    "Tarjeta insertada, pero el servicio 'Propagación de certificados' (CertPropSvc) de Windows está detenido. Ábrelo desde services.msc."
                );
            }

            var gen = presentReaders.Select(r => r.CardGeneration).FirstOrDefault(g => !string.IsNullOrWhiteSpace(g));
            var driverHint = gen switch
            {
                "DNIe V1.0 / V2.0" => "Tarjeta identificada como DNIe V1.0/V2.0 (requiere Driver V1/V2 ciamd.dll). Espera 3-5 s o retira y vuelve a insertar el DNIe.",
                "DNIe V3.0" => "Tarjeta identificada como DNIe V3.0 (requiere Driver V3.0 IDplug Classic). Espera 3-5 s o retira y vuelve a insertar el DNIe.",
                _ => "Tarjeta física detectada. Esperando que Windows termine de leer los certificados RENIEC del chip (3-5 s)."
            };
            return ("WAITING_PROPAGATION", driverHint);
        }

        return ("READY", "DNIe físico detectado y certificado RENIEC cargado correctamente.");
    }

    internal sealed record AgentSnapshot(
        bool SmartCardServiceActive,
        bool CertPropServiceActive,
        string ServiceMessage,
        List<ReaderStatusDto> Readers,
        List<CertificateInfoDto> Certificates,
        int HiddenCachedCount,
        bool DnieDetected,
        string DiagnosticCode,
        string DiagnosticHint,
        string TimestampIso,
        string ReaderFingerprint
    );

    internal sealed record SignCmsRequest(string? Thumbprint, string? DataBase64);

    internal sealed record ReaderStatusDto(
        string Name,
        bool CardPresent,
        string? AtrHex,
        string StateLabel,
        bool IsMute,
        bool IsInUse,
        string? CardGeneration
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
        public static (List<CertificateInfoDto> Certificates, int HiddenCachedCount) ListCertificates(bool anyCardPresent)
        {
            var list = new List<CertificateInfoDto>();
            var hiddenCachedCount = 0;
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

                // Evitar certificados "fantasma" cacheados en Windows cuando no hay tarjeta física en ningún lector.
                if (!anyCardPresent && (isSmartCard || isReniecDnie))
                {
                    hiddenCachedCount++;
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

            var ordered = list
                .OrderByDescending(c => c.IsReniecDnie && !c.IsExpired)
                .ThenByDescending(c => Regex.IsMatch(c.CommonName ?? "", @"\bFIR\b", RegexOptions.IgnoreCase))
                .ThenByDescending(c => c.IsReniecDnie)
                .ThenByDescending(c => c.IsSmartCard)
                .ThenBy(c => c.IsExpired)
                .ThenBy(c => c.CommonName, StringComparer.OrdinalIgnoreCase)
                .ToList();

            return (ordered, hiddenCachedCount);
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
        private const uint SCARD_STATE_UNAWARE = 0x00000000;
        private const uint SCARD_STATE_EMPTY = 0x00000010;
        private const uint SCARD_STATE_PRESENT = 0x00000020;
        private const uint SCARD_STATE_EXCLUSIVE = 0x00000080;
        private const uint SCARD_STATE_INUSE = 0x00000100;
        private const uint SCARD_STATE_MUTE = 0x00000200;
        private const uint SCARD_STATE_UNPOWERED = 0x00000400;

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
                        var isMute = (st.dwEventState & SCARD_STATE_MUTE) != 0 || (st.dwEventState & SCARD_STATE_UNPOWERED) != 0;
                        var isInUse = (st.dwEventState & SCARD_STATE_EXCLUSIVE) != 0 || (st.dwEventState & SCARD_STATE_INUSE) != 0;
                        string? atrHex = null;
                        if (present && st.cbAtr > 0 && st.cbAtr <= 36)
                        {
                            atrHex = Convert.ToHexString(st.rgbAtr, 0, (int)st.cbAtr);
                        }

                        var cardGeneration = DetectDnieGeneration(atrHex);
                        var label = isMute
                            ? "Chip no responde (MUTE / mal insertado)"
                            : isInUse && present
                                ? "Tarjeta detectada (lector ocupado por otra app)"
                                : present
                                    ? cardGeneration is not null ? $"Tarjeta insertada ({cardGeneration})" : "Tarjeta insertada (DNIe listo)"
                                    : empty
                                        ? "Lector vacío (sin tarjeta)"
                                        : "Estado desconocido";
                        readers.Add(new ReaderStatusDto(st.szReader, present, atrHex, label, isMute, isInUse, cardGeneration));
                    }
                }
                else
                {
                    foreach (var name in names)
                    {
                        readers.Add(new ReaderStatusDto(name, false, null, "Lector detectado", false, false, null));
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

        private static string? DetectDnieGeneration(string? atrHex)
        {
            if (string.IsNullOrWhiteSpace(atrHex)) return null;
            if (atrHex.StartsWith("3BDF9600", StringComparison.OrdinalIgnoreCase) ||
                atrHex.StartsWith("3B8F8001", StringComparison.OrdinalIgnoreCase))
            {
                return "DNIe V3.0";
            }
            if (atrHex.StartsWith("3BDC18FF", StringComparison.OrdinalIgnoreCase) ||
                atrHex.StartsWith("3B7F", StringComparison.OrdinalIgnoreCase))
            {
                return "DNIe V1.0 / V2.0";
            }
            return "Tarjeta inteligente";
        }
    }

    private static class ConsoleHelper
    {
        private const int STD_INPUT_HANDLE = -10;
        private const uint ENABLE_QUICK_EDIT_MODE = 0x0040;
        private const uint ENABLE_EXTENDED_FLAGS = 0x0080;

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr GetStdHandle(int nStdHandle);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool GetConsoleMode(IntPtr hConsoleHandle, out uint lpMode);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool SetConsoleMode(IntPtr hConsoleHandle, uint dwMode);

        public static void DisableQuickEditMode()
        {
            try
            {
                var handle = GetStdHandle(STD_INPUT_HANDLE);
                if (handle == IntPtr.Zero || handle == new IntPtr(-1)) return;
                if (!GetConsoleMode(handle, out var mode)) return;
                mode &= ~ENABLE_QUICK_EDIT_MODE;
                mode |= ENABLE_EXTENDED_FLAGS;
                SetConsoleMode(handle, mode);
            }
            catch
            {
            }
        }
    }

    private static class WindowsServiceInspector
    {
        private const uint SC_MANAGER_CONNECT = 0x0001;
        private const uint SERVICE_QUERY_STATUS = 0x0004;
        private const uint SERVICE_RUNNING = 0x00000004;

        [StructLayout(LayoutKind.Sequential)]
        private struct SERVICE_STATUS
        {
            public uint dwServiceType;
            public uint dwCurrentState;
            public uint dwControlsAccepted;
            public uint dwWin32ExitCode;
            public uint dwServiceSpecificExitCode;
            public uint dwCheckPoint;
            public uint dwWaitHint;
        }

        [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern IntPtr OpenSCManagerW(string? lpMachineName, string? lpDatabaseName, uint dwDesiredAccess);

        [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern IntPtr OpenServiceW(IntPtr hSCManager, string lpServiceName, uint dwDesiredAccess);

        [DllImport("advapi32.dll", SetLastError = true)]
        private static extern bool QueryServiceStatus(IntPtr hService, out SERVICE_STATUS lpServiceStatus);

        [DllImport("advapi32.dll", SetLastError = true)]
        private static extern bool CloseServiceHandle(IntPtr hSCObject);

        public static bool IsServiceRunning(string serviceName)
        {
            var scm = OpenSCManagerW(null, null, SC_MANAGER_CONNECT);
            if (scm == IntPtr.Zero) return false;
            try
            {
                var svc = OpenServiceW(scm, serviceName, SERVICE_QUERY_STATUS);
                if (svc == IntPtr.Zero) return false;
                try
                {
                    return QueryServiceStatus(svc, out var status) && status.dwCurrentState == SERVICE_RUNNING;
                }
                finally
                {
                    CloseServiceHandle(svc);
                }
            }
            catch
            {
                return false;
            }
            finally
            {
                CloseServiceHandle(scm);
            }
        }
    }
}
