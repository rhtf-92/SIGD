using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Web;
using SigdSigner.Core.Certificates;
using SigdSigner.Core.Dg7;
using SigdSigner.Core.Models;
using SigdSigner.Core.Pades;
using SigdSigner.Core.Pcsc;
using SigdSigner.Core.Services;

namespace SigdSigner.Core.Web;

public sealed record AllowedServersConfig(
    bool AllowLocalhostHttp,
    IReadOnlyList<string> AllowedOrigins
);

public sealed record SigdActivationRequest(
    Uri ServerOrigin,
    string SessionId,
    string Token,
    Guid DocumentoId
);

public sealed record ActiveSessionMetadata(
    string SesionId,
    string DocumentoId,
    string NumeroOficial,
    int VersionAprobada,
    string Asunto,
    string FirmanteNombre,
    string HashDocumento,
    string ExpiraEn,
    string UrlDescargaPdf,
    string UrlEnvioPdfFirmado,
    string UrlCancelarSesion,
    string? MotivoFirma = null,
    string? ModalidadFirma = null,
    bool EsModoDemo = false
);

public sealed record WebSignExecutionResult(
    bool Exito,
    string Estado,
    string Mensaje,
    string? NumeroOficial = null,
    string? Sha256Original = null,
    string? Sha256Firmado = null,
    bool EmisionOficialBloqueada = true,
    string? ModoAparienciaVisual = null,
    string? DetalleDg7 = null,
    string? HuellaCertificadoUsado = null,
    string? TitularCertificado = null,
    string? DniEnmascaradoCertificado = null
);

/// <summary>
/// Manejador del protocolo bajo demanda sigd-signer:// para integración web simplificada (IMP-04 C2.4).
/// - Solo transporta referencia temporal (server, session, token, doc); nunca PIN ni credenciales generales.
/// - Restringe servidores a instancias autorizadas (HTTPS en hosting; HTTP solo loopback local autorizado).
/// - Descarga el PDF autorizado, verifica SHA-256 bit-a-bit, exige confirmación local explícita,
///   firma con DNIe y devuelve automáticamente el PDF firmado al backend para verificación independiente.
/// </summary>
public sealed class SigdWebProtocolHandler
{
    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNameCaseInsensitive = true,
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase
    };

    private readonly AllowedServersConfig _config;
    private readonly IPcscReaderService _pcscService;
    private readonly ISmartCardCertificateService _certService;
    private readonly HttpClient _http;

    public SigdWebProtocolHandler(
        AllowedServersConfig config,
        IPcscReaderService pcscService,
        ISmartCardCertificateService certService,
        HttpClient? httpClient = null)
    {
        _config = config;
        _pcscService = pcscService;
        _certService = certService;
        _http = httpClient ?? new HttpClient { Timeout = TimeSpan.FromSeconds(30) };
    }

    public static AllowedServersConfig CargarConfiguracion(string? rutaArchivo = null)
    {
        var candidatos = new List<string>();
        if (!string.IsNullOrWhiteSpace(rutaArchivo)) candidatos.Add(rutaArchivo);
        candidatos.Add(Path.Combine(AppContext.BaseDirectory, "allowed-servers.json"));
        candidatos.Add(Path.Combine(AppContext.BaseDirectory, "config", "allowed-servers.json"));

        var origenes = new List<string>();
        bool permitirLocalhost = true;

        foreach (var path in candidatos)
        {
            if (File.Exists(path))
            {
                try
                {
                    var cfg = JsonSerializer.Deserialize<AllowedServersConfig>(File.ReadAllText(path), JsonOpts);
                    if (cfg is not null && cfg.AllowedOrigins.Count > 0)
                    {
                        permitirLocalhost = cfg.AllowLocalhostHttp;
                        origenes.AddRange(cfg.AllowedOrigins);
                        break;
                    }
                }
                catch
                {
                    // usar defaults seguros si el archivo es inválido
                }
            }
        }

        // Permitir añadir orígenes HTTPS desplegados vía variable de entorno SIGD_SIGNER_ALLOWED_ORIGINS (separados por coma)
        string? envOrigenes = Environment.GetEnvironmentVariable("SIGD_SIGNER_ALLOWED_ORIGINS");
        if (!string.IsNullOrWhiteSpace(envOrigenes))
        {
            foreach (string raw in envOrigenes.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
            {
                if (Uri.TryCreate(raw, UriKind.Absolute, out var u)
                    && (string.Equals(u.Scheme, "https", StringComparison.OrdinalIgnoreCase)
                        || (permitirLocalhost && string.Equals(u.Scheme, "http", StringComparison.OrdinalIgnoreCase) && u.IsLoopback)))
                {
                    string norm = u.GetLeftPart(UriPartial.Authority).TrimEnd('/');
                    if (!origenes.Contains(norm, StringComparer.OrdinalIgnoreCase))
                    {
                        origenes.Add(norm);
                    }
                }
            }
        }

        if (origenes.Count > 0)
        {
            return new AllowedServersConfig(permitirLocalhost, origenes);
        }

        return new AllowedServersConfig(
            AllowLocalhostHttp: true,
            AllowedOrigins:
            [
                "https://sigd-renato.onrender.com",
                "https://sigd.iestp-suiza.edu.pe",
                "http://localhost:3008",
                "http://127.0.0.1:3008",
                "http://localhost:5178",
                "http://127.0.0.1:5178"
            ]);
    }

    public static (SigdActivationRequest? Request, string? Error) ParsearYValidarUri(
        string rawUri,
        AllowedServersConfig config)
    {
        if (string.IsNullOrWhiteSpace(rawUri))
        {
            return (null, "URI de activación vacía.");
        }

        if (!Uri.TryCreate(rawUri.Trim(), UriKind.Absolute, out var uri)
            || !string.Equals(uri.Scheme, "sigd-signer", StringComparison.OrdinalIgnoreCase)
            || !string.Equals(uri.Host, "sign", StringComparison.OrdinalIgnoreCase))
        {
            return (null, "URI inválida: solo se permite el esquema sigd-signer://sign?...");
        }

        var query = HttpUtility.ParseQueryString(uri.Query);
        string? serverRaw = query["server"];
        string? sessionId = query["session"];
        string? token = query["token"];
        string? docRaw = query["doc"];

        if (string.IsNullOrWhiteSpace(serverRaw) || string.IsNullOrWhiteSpace(sessionId)
            || string.IsNullOrWhiteSpace(token) || string.IsNullOrWhiteSpace(docRaw))
        {
            return (null, "Parámetros obligatorios incompletos en sigd-signer:// (se requiere server, session, token y doc).");
        }

        if (!Guid.TryParse(docRaw.Trim(), out var docId))
        {
            return (null, "El identificador de documento (doc) no es un UUID válido.");
        }

        if (!Uri.TryCreate(serverRaw.Trim(), UriKind.Absolute, out var serverUri))
        {
            return (null, "URL de servidor SIGD inválida.");
        }

        if (!string.IsNullOrEmpty(serverUri.UserInfo) || serverUri.PathAndQuery != "/")
        {
            return (null, "El parámetro server debe contener únicamente el origen (esquema + host + puerto), sin rutas ni credenciales.");
        }

        string normalizedOrigin = $"{serverUri.Scheme.ToLowerInvariant()}://{serverUri.Host.ToLowerInvariant()}{(serverUri.IsDefaultPort ? string.Empty : $":{serverUri.Port}")}";
        bool esLoopback = serverUri.Host.Equals("localhost", StringComparison.OrdinalIgnoreCase)
            || serverUri.Host.Equals("127.0.0.1", StringComparison.Ordinal);

        if (serverUri.Scheme.Equals("http", StringComparison.OrdinalIgnoreCase))
        {
            if (!config.AllowLocalhostHttp || !esLoopback)
            {
                return (null, $"Conexión HTTP no permitida para '{normalizedOrigin}': se exige HTTPS para servidores remotos.");
            }
        }
        else if (!serverUri.Scheme.Equals("https", StringComparison.OrdinalIgnoreCase))
        {
            return (null, $"Esquema de servidor no permitido: {serverUri.Scheme}");
        }

        bool autorizado = config.AllowedOrigins.Any(o =>
            string.Equals(NormalizarOrigen(o), normalizedOrigin, StringComparison.OrdinalIgnoreCase));
        if (!autorizado)
        {
            return (null, $"Instancia SIGD no autorizada: '{normalizedOrigin}' no figura en allowed-servers.json.");
        }

        return (new SigdActivationRequest(new Uri(normalizedOrigin), sessionId.Trim(), token.Trim(), docId), null);
    }

    public async Task<WebSignExecutionResult> EjecutarFlujoWebAsync(
        string rawUri,
        Func<ActiveSessionMetadata, ClassifiedCertificateInfo, bool> confirmarEnUiLocal,
        Func<IReadOnlyList<ClassifiedCertificateInfo>, ClassifiedCertificateInfo?>? selectorSiMultiples = null)
    {
        var (req, err) = ParsearYValidarUri(rawUri, _config);
        if (req is null)
        {
            return new WebSignExecutionResult(false, "SOLICITUD_NO_AUTORIZADA", err ?? "URI inválida.");
        }

        string tempDir = Path.Combine(Path.GetTempPath(), $"sigd_signer_web_{Guid.NewGuid():N}");
        Directory.CreateDirectory(tempDir);

        try
        {
            // 1. Validar sesión activa directamente contra el servidor autorizado
            string metaUrl = $"{req.ServerOrigin.GetLeftPart(UriPartial.Authority)}/api/v1/firma/docucore/{req.DocumentoId}/sesion-activa?token={Uri.EscapeDataString(req.Token)}";
            using var metaResp = await _http.GetAsync(metaUrl);
            if (!metaResp.IsSuccessStatusCode)
            {
                string bodyErr = await metaResp.Content.ReadAsStringAsync();
                return new WebSignExecutionResult(
                    false,
                    metaResp.StatusCode == System.Net.HttpStatusCode.Conflict ? "SESION_INVALIDA_O_EXPIRADA" : "ERROR_SERVIDOR",
                    $"El servidor SIGD rechazó la sesión (HTTP {(int)metaResp.StatusCode}): {bodyErr}");
            }

            var sesion = await metaResp.Content.ReadFromJsonAsync<ActiveSessionMetadata>(JsonOpts);
            if (sesion is null || !string.Equals(sesion.SesionId, req.SessionId, StringComparison.Ordinal))
            {
                return new WebSignExecutionResult(false, "SESION_INCONSISTENTE", "La sesión devuelta por el servidor no coincide con la referencia de activación.");
            }

            // 2. Descargar PDF autorizado exclusivamente desde el origen validado
            string pdfUrl = $"{req.ServerOrigin.GetLeftPart(UriPartial.Authority)}/api/v1/firma/documento/{req.DocumentoId}?token={Uri.EscapeDataString(req.Token)}";
            using var pdfResp = await _http.GetAsync(pdfUrl);
            if (!pdfResp.IsSuccessStatusCode)
            {
                return new WebSignExecutionResult(
                    false,
                    "ERROR_DESCARGA_PDF",
                    $"No se pudo descargar el PDF autorizado (HTTP {(int)pdfResp.StatusCode}).");
            }

            byte[] pdfBytes = await pdfResp.Content.ReadAsByteArrayAsync();
            string shaCalculado = Convert.ToHexString(SHA256.HashData(pdfBytes)).ToLowerInvariant();
            if (!string.Equals(shaCalculado, sesion.HashDocumento, StringComparison.OrdinalIgnoreCase))
            {
                return new WebSignExecutionResult(
                    false,
                    "INTEGRIDAD_PDF_COMPROMETIDA",
                    $"El SHA-256 del PDF descargado ({shaCalculado[..16]}...) no coincide con el autorizado por SIGD ({sesion.HashDocumento[..16]}...).");
            }

            string pdfOriginalPath = Path.Combine(tempDir, "preparado.pdf");
            string pdfFirmadoPath = Path.Combine(tempDir, "firmado_pades.pdf");
            await File.WriteAllBytesAsync(pdfOriginalPath, pdfBytes);

            // 3. Ejecutar firma PAdES B-B con insignia oficial IESTP «Suiza» (sin PACE ni DG7; PIN exclusivamente local)
            bool esDemoSesion = sesion.EsModoDemo
                || string.Equals(sesion.ModalidadFirma, "DEMO", StringComparison.OrdinalIgnoreCase)
                || sesion.NumeroOficial.Contains("DEMO", StringComparison.OrdinalIgnoreCase)
                || sesion.NumeroOficial.Contains("2099", StringComparison.OrdinalIgnoreCase);

            ClassifiedCertificateInfo? certConfirmado = null;
            var pades = new PdfPadesService(_pcscService, _certService);
            var signRes = pades.FirmarPdfDesdeAlmacenWindows(
                rutaPdfOriginal: pdfOriginalPath,
                rutaPdfSalida: pdfFirmadoPath,
                huellaSolicitada: null,
                selectorSiMultiples: selectorSiMultiples ?? (aptos => aptos.Count == 1 ? aptos[0] : null),
                confirmarTitular: (certInfo, _, _) =>
                {
                    certConfirmado = certInfo;
                    return confirmarEnUiLocal(sesion, certInfo);
                },
                motivoFirma: sesion.MotivoFirma,
                esModoDemo: esDemoSesion);

            if (signRes.EstadoOperacion == EstadoOperacionFirma.FIRMA_CANCELADA)
            {
                await NotificarCancelacionAsync(req, "Cancelada por el titular en SIGD Signer.");
                return new WebSignExecutionResult(
                    false,
                    "FIRMA_CANCELADA",
                    "Operación cancelada por el titular. La sesión fue invalidada y el correlativo se conserva intacto.",
                    sesion.NumeroOficial,
                    shaCalculado);
            }

            if (signRes.EstadoOperacion != EstadoOperacionFirma.FIRMA_EXITOSA || !File.Exists(pdfFirmadoPath))
            {
                return new WebSignExecutionResult(
                    false,
                    signRes.EstadoOperacion.ToString(),
                    signRes.Resumen,
                    sesion.NumeroOficial,
                    shaCalculado);
            }

            // 4. Devolver automáticamente el PDF firmado al backend SIGD como application/pdf binario (verificación independiente en servidor)
            byte[] firmadoBytes = await File.ReadAllBytesAsync(pdfFirmadoPath);
            string uploadUrl = $"{req.ServerOrigin.GetLeftPart(UriPartial.Authority)}/api/v1/firma/docucore/{req.DocumentoId}/recibir-pdf-firmado?token={Uri.EscapeDataString(req.Token)}";
            using var contentPdf = new ByteArrayContent(firmadoBytes);
            contentPdf.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("application/pdf");
            using var upResp = await _http.PostAsync(uploadUrl, contentPdf);
            string upBody = await upResp.Content.ReadAsStringAsync();

            if (!upResp.IsSuccessStatusCode)
            {
                return new WebSignExecutionResult(
                    false,
                    "RECHAZADA_SERVIDOR",
                    $"El servidor SIGD rechazó el PDF firmado (HTTP {(int)upResp.StatusCode}): {upBody}",
                    sesion.NumeroOficial,
                    shaCalculado,
                    signRes.Sha256PdfFirmadoHex,
                    EmisionOficialBloqueada: true,
                    ModoAparienciaVisual: signRes.ModoAparienciaVisual,
                    DetalleDg7: signRes.DetalleDg7);
            }

            return new WebSignExecutionResult(
                true,
                "PDF_FIRMADO_RECIBIDO",
                $"Documento {sesion.NumeroOficial} (v{sesion.VersionAprobada}) firmado con DNIe y verificado criptográficamente por SIGD ({signRes.ModoAparienciaVisual}). La emisión oficial permanece bloqueada hasta validación definitiva OCSP/CRL/TSA.",
                sesion.NumeroOficial,
                shaCalculado,
                signRes.Sha256PdfFirmadoHex,
                EmisionOficialBloqueada: true,
                ModoAparienciaVisual: signRes.ModoAparienciaVisual,
                DetalleDg7: signRes.DetalleDg7,
                HuellaCertificadoUsado: signRes.HuellaCertificadoUsado,
                TitularCertificado: certConfirmado?.NombreTitular,
                DniEnmascaradoCertificado: certConfirmado?.DniTitularEnmascarado);
        }
        finally
        {
            try { Directory.Delete(tempDir, recursive: true); } catch { }
        }
    }

    private async Task NotificarCancelacionAsync(SigdActivationRequest req, string motivo)
    {
        try
        {
            string cancelUrl = $"{req.ServerOrigin.GetLeftPart(UriPartial.Authority)}/api/v1/firma/docucore/{req.DocumentoId}/cancelar-por-token";
            using var _ = await _http.PostAsJsonAsync(cancelUrl, new { token = req.Token, motivo }, JsonOpts);
        }
        catch
        {
            // mejor esfuerzo
        }
    }

    private static string NormalizarOrigen(string origin)
    {
        if (Uri.TryCreate(origin.Trim(), UriKind.Absolute, out var u))
        {
            return $"{u.Scheme.ToLowerInvariant()}://{u.Host.ToLowerInvariant()}{(u.IsDefaultPort ? string.Empty : $":{u.Port}")}";
        }
        return origin.Trim().TrimEnd('/');
    }
}
