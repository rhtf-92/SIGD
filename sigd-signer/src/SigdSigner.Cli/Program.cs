using System.Text.Json;
using System.Windows.Forms;
using SigdSigner.Core.Certificates;
using SigdSigner.Core.Contracts;
using SigdSigner.Core.Dg7;
using SigdSigner.Core.Models;
using SigdSigner.Core.Pades;
using SigdSigner.Core.Pcsc;
using SigdSigner.Core.Services;
using SigdSigner.Core.Signing;
using SigdSigner.Core.Web;

var jsonOptions = new JsonSerializerOptions
{
    WriteIndented = true,
    PropertyNamingPolicy = JsonNamingPolicy.CamelCase
};

string comando = args.Length > 0 && !args[0].StartsWith("--", StringComparison.Ordinal)
    ? args[0].ToLowerInvariant()
    : "detect";
bool salidaJson = args.Any(a => a.Equals("--json", StringComparison.OrdinalIgnoreCase));

string? ObtenerValorOpcion(string nombre)
{
    for (int i = 0; i < args.Length - 1; i++)
    {
        if (args[i].Equals(nombre, StringComparison.OrdinalIgnoreCase))
        {
            return args[i + 1];
        }
    }
    return null;
}

switch (comando)
{
    case "help":
    case "-h":
    case "--help":
        Console.WriteLine($"SIGD Signer {HardwareDiagnosticOrchestrator.VersionComponente} — Agente Local Multi-DNIe (IESTP «Suiza»)");
        Console.WriteLine("Comandos:");
        Console.WriteLine("  detect [--json]                                                 Detecta servicio PC/SC, lectores, DNIe y certificados.");
        Console.WriteLine("  detect-multi [--json]                                           Preflight Multi-DNIe (ATR, perfil chip, AID, anti-caché sin PIN).");
        Console.WriteLine("  dg7-probe [--json]                                              Comprueba disponibilidad real de rúbrica DG7 (sin PIN).");
        Console.WriteLine("  certificates [--json]                                           Clasifica certificados (firma, auth, cifrado, dev) sin PIN.");
        Console.WriteLine("  sign-test [--thumbprint SHA1] [--json]                          Prueba criptográfica sintética SHA-256 con confirmación.");
        Console.WriteLine("  sign-pdf --input <pdf> [--output <pdf>] [--thumbprint SHA1]     Firma PDF con PAdES Baseline B-B (ETSI.CAdES.detached).");
        Console.WriteLine("  verify-pdf --input <pdf> [--json]                               Verifica estructura PDF, ByteRange, CMS y modificaciones.");
        Console.WriteLine("  generate-sample --output <pdf>                                  Genera PDF sintético marcado PRUEBA TECNICA - SIN VALIDEZ.");
        Console.WriteLine("  contract                                                        Imprime contrato de seguridad futuro SIGD Web <-> SIGD Signer.");
        return 0;

    case "detect-multi":
    {
        var pcsc = new PcscReaderService();
        var probe = pcsc.ConsultarHardwarePcsc();
        var preflights = probe.Lectores
            .Where(l => l.TarjetaPresente && !l.TarjetaMuda)
            .Select(l => PcscCertificatePreflightService.EjecutarPreflightSinPin(l.NombreLector, l.AtrHex))
            .ToList();
        var selector = new CertificateSelectionService(pcsc, new WindowsSmartCardCertificateService());
        var catalogo = selector.ListarYClasificarCertificados();
        var reporteMulti = new
        {
            version = HardwareDiagnosticOrchestrator.VersionComponente,
            ejecutadoEn = DateTimeOffset.Now,
            servicioPcsc = probe.Servicio,
            lectores = probe.Lectores,
            preflightsTarjeta = preflights,
            catalogoCertificados = catalogo,
            pinAccedido = false,
            clavePrivadaAccedida = false
        };
        if (salidaJson)
        {
            Console.WriteLine(JsonSerializer.Serialize(reporteMulti, jsonOptions));
            return 0;
        }
        Console.WriteLine("============================================================");
        Console.WriteLine($" SIGD SIGNER {HardwareDiagnosticOrchestrator.VersionComponente} — DIAGNÓSTICO MULTI-DNIe (SIN PIN)");
        Console.WriteLine("============================================================");
        Console.WriteLine($"PC/SC              : {probe.Servicio.EstadoServicio} ({probe.Servicio.Detalle})");
        Console.WriteLine($"Lectores           : {probe.Lectores.Count}");
        foreach (var l in probe.Lectores)
        {
            var pf = preflights.FirstOrDefault(p => p.NombreLector == l.NombreLector);
            Console.WriteLine($"  - {l.NombreLector} | {l.EstadoDispositivo}");
            if (pf is not null)
            {
                Console.WriteLine($"    Perfil chip    : {pf.PerfilAtr.Generacion} ({pf.PerfilAtr.FamiliaChip} / {pf.PerfilAtr.PerfilIdentificado})");
                Console.WriteLine($"    Ruta sugerida  : {pf.PerfilAtr.RutaCriptograficaRecomendada}");
                Console.WriteLine($"    Applet AID     : {pf.AppletDetectadoPorAid ?? "(sin respuesta AID / solo ATR)"}");
                Console.WriteLine($"    Certs en chip  : {pf.HuellasCertificadosEnChip.Count}");
            }
        }
        Console.WriteLine($"Certs aptos firma  : {catalogo.TotalAptosFirmaDocumental} de {catalogo.TotalCertificadosInspeccionados}");
        foreach (var c in catalogo.Certificados.Where(x => x.AptoParaFirmaDocumental))
        {
            Console.WriteLine($"  * {c.NombreTitular ?? c.Sujeto} | DNI: {c.DniTitularEnmascarado ?? "N/D"} | Vigente hasta: {c.ValidoHasta:yyyy-MM-dd} | Huella chip: {(c.ValidadoContraTarjetaFisicaPorHuella ? "VERIFICADA" : "KSP")}");
        }
        return 0;
    }

    case "dg7-probe":
    {
        var dg7 = new DnieDg7Service(new PcscReaderService());
        using var resDg7 = dg7.ConsultarYLeerDg7(consentimientoTitular: false);
        var rep = resDg7.Reporte;
        if (salidaJson)
        {
            Console.WriteLine(JsonSerializer.Serialize(rep, jsonOptions));
            return 0;
        }
        Console.WriteLine("============================================================");
        Console.WriteLine($" SIGD SIGNER {rep.VersionComponente} — DIAGNÓSTICO RÚBRICA DG7 (SIN PIN)");
        Console.WriteLine("============================================================");
        Console.WriteLine($"Estado DG7         : {rep.Estado}");
        Console.WriteLine($"Lector             : {rep.NombreLector ?? "(ninguno)"}");
        Console.WriteLine($"ATR                : {rep.AtrHex ?? "(ausente)"}");
        Console.WriteLine($"IAS-ECC / eMRTD    : IAS-ECC={rep.AppletIasEccPresente} | eMRTD={rep.AppletEmrtdPresente} (SW={rep.SwSelectEmrtd ?? "-"})");
        Console.WriteLine($"EF.CardAccess      : {rep.ProtocoloAccesoCardAccess ?? "(no leído)"}");
        Console.WriteLine($"SELECT EF.DG7      : SW={rep.SwSelectDg7 ?? "-"}");
        Console.WriteLine($"Apariencia visual  : {rep.ModoAparienciaRecomendado}");
        Console.WriteLine($"Resumen            : {rep.Resumen}");
        if (!string.IsNullOrWhiteSpace(rep.LimitacionTecnica))
            Console.WriteLine($"Limitación exacta  : {rep.LimitacionTecnica}");
        Console.WriteLine($"Garantías          : PinAccedido={rep.PinAccedido}, ImagenEnDisco={rep.ImagenAlmacenadaEnDisco}");
        return 0;
    }

    case "contract":
        var contrato = SigdWebIntegrationContractFactory.CrearContratoV1();
        Console.WriteLine(JsonSerializer.Serialize(contrato, jsonOptions));
        return 0;

    case "handle-uri":
    {
        string rawUri = args.Length > 1 ? args[1] : string.Empty;
        var config = SigdWebProtocolHandler.CargarConfiguracion();
        var handler = new SigdWebProtocolHandler(
            config,
            new PcscReaderService(),
            new WindowsSmartCardCertificateService());

        var resWeb = await handler.EjecutarFlujoWebAsync(
            rawUri,
            confirmarEnUiLocal: (sesion, certInfo) =>
            {
                string titularCertTxt = string.IsNullOrWhiteSpace(certInfo.NombreTitular)
                    ? certInfo.Sujeto
                    : $"{certInfo.NombreTitular}{(string.IsNullOrWhiteSpace(certInfo.DniTitularEnmascarado) ? string.Empty : $" (DNI {certInfo.DniTitularEnmascarado})")}";
                string texto =
                    $"¿Confirma firmar digitalmente este documento con su DNIe?\n\n" +
                    $"Documento  : {sesion.NumeroOficial} (v{sesion.VersionAprobada})\n" +
                    $"Asunto     : {sesion.Asunto}\n" +
                    $"Funcionario: {sesion.FirmanteNombre}\n" +
                    $"Motivo     : {sesion.MotivoFirma ?? "Autor del documento"}\n" +
                    $"SHA-256    : {sesion.HashDocumento[..Math.Min(24, sesion.HashDocumento.Length)]}...\n\n" +
                    $"Titular del certificado: {titularCertTxt}\n" +
                    $"Emisor                 : {certInfo.Emisor}\n" +
                    $"Proveedor              : {certInfo.ProveedorCriptografico?.NombreProveedor}\n\n" +
                    $"A continuación Windows solicitará el PIN de su DNIe.\n" +
                    $"SIGD Signer no captura, almacena ni reintenta su PIN.";

                var dlg = MessageBox.Show(
                    texto,
                    "SIGD Signer — Confirmación de Firma Digital con DNIe",
                    MessageBoxButtons.YesNo,
                    MessageBoxIcon.Question,
                    MessageBoxDefaultButton.Button2);
                return dlg == DialogResult.Yes;
            });

        if (salidaJson)
        {
            Console.WriteLine(JsonSerializer.Serialize(resWeb, jsonOptions));
        }
        else
        {
            MessageBox.Show(
                resWeb.Mensaje,
                resWeb.Exito ? "SIGD Signer — Firma completada" : $"SIGD Signer — {resWeb.Estado}",
                MessageBoxButtons.OK,
                resWeb.Exito ? MessageBoxIcon.Information : MessageBoxIcon.Warning);
        }
        return resWeb.Exito ? 0 : 2;
    }

    case "generate-sample":
    {
        string ruta = ObtenerValorOpcion("--output") ?? Path.Combine(Environment.CurrentDirectory, "prueba_tecnica_c23_sin_validez.pdf");
        string? dir = Path.GetDirectoryName(Path.GetFullPath(ruta));
        if (!string.IsNullOrWhiteSpace(dir)) Directory.CreateDirectory(dir);
        byte[] bytes = SyntheticPdfGenerator.GenerarPdfSinteticoPruebaC23();
        File.WriteAllBytes(ruta, bytes);
        Console.WriteLine($"PDF sintético generado: {Path.GetFullPath(ruta)} ({bytes.Length} bytes)");
        return 0;
    }

    case "certificates":
    {
        var selector = new CertificateSelectionService(
            new PcscReaderService(),
            new WindowsSmartCardCertificateService());
        var cat = selector.ListarYClasificarCertificados();

        if (salidaJson)
        {
            Console.WriteLine(JsonSerializer.Serialize(cat, jsonOptions));
            return 0;
        }

        Console.WriteLine("============================================================");
        Console.WriteLine($" SIGD SIGNER {cat.VersionComponente} — CLASIFICACIÓN DE CERTIFICADOS (SIN PIN)");
        Console.WriteLine("============================================================");
        Console.WriteLine($"Hardware actual    : {cat.EstadoHardwareActual}");
        Console.WriteLine($"DNIe físico        : {(cat.TarjetaDnieFisicamentePresente ? $"PRESENTE ({string.Join(", ", cat.LectoresConDnie)})" : "AUSENTE (protección anti-caché activa)")}");
        Console.WriteLine($"Total inspeccionado: {cat.TotalCertificadosInspeccionados}");
        Console.WriteLine($"  Firma documental : {cat.TotalAptosFirmaDocumental} apto(s)");
        Console.WriteLine($"  Autenticación    : {cat.TotalAutenticacion}");
        Console.WriteLine($"  Cifrado          : {cat.TotalCifrado}");
        Console.WriteLine($"  Rechazados/Dev   : {cat.TotalRechazadosODesarrollo}");
        Console.WriteLine($"Resumen            : {cat.Resumen}");
        Console.WriteLine("------------------------------------------------------------");
        foreach (var c in cat.Certificados)
        {
            Console.WriteLine($"- [{c.Proposito}] Apto firma documental: {(c.AptoParaFirmaDocumental ? "SÍ" : "NO")}");
            Console.WriteLine($"    Emisor         : {c.Emisor}");
            Console.WriteLine($"    Huella SHA-1   : {c.HuellaSha1}");
            Console.WriteLine($"    Clave          : {c.AlgoritmoClavePublica} ({c.TamanoClaveBits} bits) | Privada: {(c.TieneClavePrivadaAsociada ? "SÍ (en chip/almacén)" : "NO")}");
            Console.WriteLine($"    Vigencia       : {c.ValidoDesde:yyyy-MM-dd} a {c.ValidoHasta:yyyy-MM-dd} ({(c.VigenteAhora ? "VIGENTE" : "NO VIGENTE")})");
            Console.WriteLine($"    KeyUsage       : {(c.UsosClave.Count > 0 ? string.Join(", ", c.UsosClave) : "(ninguno)")}");
            Console.WriteLine($"    Proveedor      : {c.ProveedorCriptografico?.NombreProveedor ?? "(no registrado)"} ({(c.ProveedorCriptografico?.EsCngKsp == true ? "CNG KSP" : "CryptoAPI CSP")})");
            Console.WriteLine($"    Tarjeta física : {(c.CorrespondeATarjetaFisicaInsertada ? "VINCULADO A DNIe INSERTADO" : (c.PosibleCacheSinTarjeta ? "CACHÉ SIN DNIe INSERTADO" : "NO VINCULADO"))}");
            if (c.MotivosRechazo.Count > 0)
            {
                Console.WriteLine($"    Motivo rechazo : {string.Join(" | ", c.MotivosRechazo)}");
            }
        }
        Console.WriteLine("------------------------------------------------------------");
        Console.WriteLine($"Garantías          : PIN={cat.AccesoPinRealizado}, ClavePrivada={cat.AccesoClavePrivadaRealizado}, DG7={cat.AccesoDg7Realizado}");
        return 0;
    }

    case "sign-test":
    {
        string? huella = ObtenerValorOpcion("--thumbprint");
        var signer = new NativeCryptographicSignService(
            new PcscReaderService(),
            new WindowsSmartCardCertificateService());

        var report = signer.EjecutarPruebaFirmaEnAlmacenWindows(
            huellaSolicitada: huella,
            selectorSiMultiples: SeleccionarCertificadoInteractivo,
            confirmarTitular: (certInfo, mensaje, sha256) =>
            {
                if (Console.IsInputRedirected) return false;
                Console.WriteLine("============================================================");
                Console.WriteLine(" CONFIRMACIÓN EXPLÍCITA DEL TITULAR — PRUEBA DE FIRMA C2.2");
                Console.WriteLine("============================================================");
                Console.WriteLine($"Certificado        : {certInfo.Emisor}");
                Console.WriteLine($"Huella SHA-1       : {certInfo.HuellaSha1}");
                Console.WriteLine($"Propósito          : {certInfo.Proposito}");
                Console.WriteLine($"Proveedor          : {certInfo.ProveedorCriptografico?.NombreProveedor}");
                Console.WriteLine($"Algoritmo clave    : {certInfo.AlgoritmoClavePublica} ({certInfo.TamanoClaveBits} bits)");
                Console.WriteLine($"Mensaje sintético  : {mensaje}");
                Console.WriteLine($"SHA-256 (hex)      : {sha256}");
                Console.WriteLine("NOTA: Windows solicitará su PIN del DNIe directamente en pantalla.");
                Console.WriteLine("      SIGD Signer NO captura, almacena ni reintenta el PIN.");
                Console.Write("¿Confirma ejecutar esta ÚNICA prueba criptográfica? Escriba SI para continuar: ");
                return string.Equals(Console.ReadLine()?.Trim(), "SI", StringComparison.OrdinalIgnoreCase);
            });

        if (salidaJson)
        {
            Console.WriteLine(JsonSerializer.Serialize(report, jsonOptions));
            return report.EstadoOperacion == EstadoOperacionFirma.FIRMA_EXITOSA ? 0 : 2;
        }

        Console.WriteLine("============================================================");
        Console.WriteLine($" SIGD SIGNER {report.VersionComponente} — RESULTADO PRUEBA CRIPTOGRÁFICA");
        Console.WriteLine("============================================================");
        Console.WriteLine($"Estado operación   : {report.EstadoOperacion}");
        Console.WriteLine($"Resumen            : {report.Resumen}");
        if (!string.IsNullOrWhiteSpace(report.ProveedorCriptografico))
            Console.WriteLine($"Proveedor          : {report.ProveedorCriptografico}");
        if (!string.IsNullOrWhiteSpace(report.AlgoritmoFirma))
            Console.WriteLine($"Algoritmo firma    : {report.AlgoritmoFirma}");
        if (!string.IsNullOrWhiteSpace(report.HuellaCertificadoUsado))
            Console.WriteLine($"Certificado SHA-1  : {report.HuellaCertificadoUsado}");
        if (!string.IsNullOrWhiteSpace(report.Sha256MensajeHex))
            Console.WriteLine($"SHA-256 mensaje    : {report.Sha256MensajeHex}");
        if (report.TamanoFirmaBytes > 0)
            Console.WriteLine($"Firma generada     : {report.TamanoFirmaBytes} bytes ({report.FirmaBase64Preview})");
        Console.WriteLine($"Verif. positiva    : {report.VerificacionPositivaValida}");
        Console.WriteLine($"Rechaza alterado   : {report.MensajeAlteradoRechazado}");
        if (!string.IsNullOrWhiteSpace(report.DetalleError))
            Console.WriteLine($"Detalle técnico    : {report.DetalleError}");
        Console.WriteLine($"Garantías          : PinCapturado={report.PinCapturadoOAlmacenado}, ClaveExportada={report.ClavePrivadaExportada}, ReintentoPIN={report.ReintentoAutomaticoPinRealizado}, DG7={report.AccesoDg7Realizado}");
        return report.EstadoOperacion == EstadoOperacionFirma.FIRMA_EXITOSA ? 0 : 2;
    }

    case "sign-pdf":
    {
        string? rutaEntrada = ObtenerValorOpcion("--input");
        if (string.IsNullOrWhiteSpace(rutaEntrada))
        {
            Console.Error.WriteLine("Uso: sigd-signer sign-pdf --input <ruta_original.pdf> [--output <ruta_firmado.pdf>] [--thumbprint <SHA1>] [--json]");
            return 1;
        }

        string rutaSalida = ObtenerValorOpcion("--output")
            ?? Path.Combine(
                Path.GetDirectoryName(Path.GetFullPath(rutaEntrada)) ?? Environment.CurrentDirectory,
                $"{Path.GetFileNameWithoutExtension(rutaEntrada)}_firmado_pades.pdf");
        string? huella = ObtenerValorOpcion("--thumbprint");
        string? motivo = ObtenerValorOpcion("--reason");

        var padesService = new PdfPadesService(
            new PcscReaderService(),
            new WindowsSmartCardCertificateService());

        var report = padesService.FirmarPdfDesdeAlmacenWindows(
            rutaPdfOriginal: rutaEntrada,
            rutaPdfSalida: rutaSalida,
            huellaSolicitada: huella,
            selectorSiMultiples: SeleccionarCertificadoInteractivo,
            confirmarTitular: (certInfo, rutaPdf, sha256Pdf) =>
            {
                if (Console.IsInputRedirected) return false;
                Console.WriteLine("============================================================");
                Console.WriteLine(" CONFIRMACIÓN EXPLÍCITA DEL TITULAR — FIRMA PDF PAdES B-B");
                Console.WriteLine("============================================================");
                Console.WriteLine($"PDF original       : {Path.GetFullPath(rutaPdf)}");
                Console.WriteLine($"SHA-256 original   : {sha256Pdf}");
                Console.WriteLine($"PDF salida         : {Path.GetFullPath(rutaSalida)}");
                Console.WriteLine($"Motivo             : {motivo ?? "Autor del documento"}");
                Console.WriteLine($"Perfil             : PAdES Baseline B-B (ETSI EN 319 142-1 / ETSI.CAdES.detached)");
                Console.WriteLine($"Certificado        : {certInfo.Emisor}");
                Console.WriteLine($"Huella SHA-1       : {certInfo.HuellaSha1}");
                Console.WriteLine($"Proveedor          : {certInfo.ProveedorCriptografico?.NombreProveedor}");
                Console.WriteLine($"Algoritmo clave    : {certInfo.AlgoritmoClavePublica} ({certInfo.TamanoClaveBits} bits)");
                Console.WriteLine("NOTA: Windows solicitará su PIN del DNIe directamente en pantalla.");
                Console.WriteLine("      SIGD Signer NO captura, almacena ni reintenta el PIN.");
                Console.Write("¿Confirma firmar este PDF con su DNIe? Escriba SI para continuar: ");
                return string.Equals(Console.ReadLine()?.Trim(), "SI", StringComparison.OrdinalIgnoreCase);
            },
            motivoFirma: motivo);

        if (salidaJson)
        {
            Console.WriteLine(JsonSerializer.Serialize(report, jsonOptions));
            return report.EstadoOperacion == EstadoOperacionFirma.FIRMA_EXITOSA ? 0 : 2;
        }

        Console.WriteLine("============================================================");
        Console.WriteLine($" SIGD SIGNER {report.VersionComponente} — RESULTADO FIRMA PDF PAdES B-B");
        Console.WriteLine("============================================================");
        Console.WriteLine($"Estado operación   : {report.EstadoOperacion}");
        Console.WriteLine($"Resumen            : {report.Resumen}");
        Console.WriteLine($"PDF original       : {report.RutaPdfOriginal}");
        if (!string.IsNullOrWhiteSpace(report.Sha256PdfOriginalHex))
            Console.WriteLine($"SHA-256 original   : {report.Sha256PdfOriginalHex}");
        Console.WriteLine($"Original íntegro   : {report.PdfOriginalPreservadoIntegro}");
        if (!string.IsNullOrWhiteSpace(report.RutaPdfFirmado))
            Console.WriteLine($"PDF firmado        : {report.RutaPdfFirmado}");
        if (!string.IsNullOrWhiteSpace(report.Sha256PdfFirmadoHex))
            Console.WriteLine($"SHA-256 firmado    : {report.Sha256PdfFirmadoHex}");
        Console.WriteLine($"Perfil / SubFilter : {report.PerfilPades} / {report.SubFilter}");
        if (!string.IsNullOrWhiteSpace(report.ProveedorCriptografico))
            Console.WriteLine($"Proveedor          : {report.ProveedorCriptografico}");
        if (!string.IsNullOrWhiteSpace(report.AlgoritmoFirma))
            Console.WriteLine($"Algoritmo          : {report.AlgoritmoFirma}");
        if (report.ByteRange is not null)
            Console.WriteLine($"ByteRange          : [{string.Join(", ", report.ByteRange)}]");
        if (report.TamanoCmsBytes > 0)
            Console.WriteLine($"CMS/CAdES DER      : {report.TamanoCmsBytes} bytes | Representación visible: {report.RepresentacionVisibleIncluida}");
        if (report.VerificacionPosterior is not null)
        {
            var vp = report.VerificacionPosterior;
            Console.WriteLine($"Verif. cripto      : {vp.FirmaCriptograficamenteValida} | SigningCertV2: {vp.AtributoSigningCertificateV2Valido}");
            Console.WriteLine($"Cadena local       : {vp.CadenaConfianzaValidada} | OCSP/CRL: {vp.RevocacionComprobada} | TSA: {vp.SelloTiempoConfiable}");
            Console.WriteLine($"Estado verif.      : {vp.EstadoGlobal} (Indeterminado={vp.EstadoIndeterminado}, AcreditacionIOFE={vp.ValidezInstitucionalOAcreditacionIofe})");
        }
        if (!string.IsNullOrWhiteSpace(report.DetalleError))
            Console.WriteLine($"Detalle técnico    : {report.DetalleError}");
        Console.WriteLine($"Garantías          : PinCapturado={report.PinCapturadoOAlmacenado}, ClaveExportada={report.ClavePrivadaExportada}, ReintentoPIN={report.ReintentoAutomaticoPinRealizado}, DG7={report.AccesoDg7Realizado}");
        return report.EstadoOperacion == EstadoOperacionFirma.FIRMA_EXITOSA ? 0 : 2;
    }

    case "verify-pdf":
    {
        string? rutaPdf = ObtenerValorOpcion("--input");
        if (string.IsNullOrWhiteSpace(rutaPdf))
        {
            Console.Error.WriteLine("Uso: sigd-signer verify-pdf --input <ruta_firmado.pdf> [--json]");
            return 1;
        }

        var v = PdfPadesService.VerificarPdfFirmado(rutaPdf);
        if (salidaJson)
        {
            Console.WriteLine(JsonSerializer.Serialize(v, jsonOptions));
            return v.FirmaCriptograficamenteValida ? 0 : 2;
        }

        Console.WriteLine("============================================================");
        Console.WriteLine($" SIGD SIGNER {v.VersionComponente} — VERIFICACIÓN INDEPENDIENTE PDF PAdES");
        Console.WriteLine("============================================================");
        Console.WriteLine($"Archivo            : {v.RutaPdfVerificado}");
        Console.WriteLine($"SHA-256 archivo    : {v.Sha256ArchivoHex}");
        Console.WriteLine($"Estado global      : {v.EstadoGlobal}");
        Console.WriteLine($"Resumen            : {v.Resumen}");
        Console.WriteLine("------------------------------------------------------------");
        Console.WriteLine($"1. Estructura /Sig : {v.EstructuraFirmaPdfValida} (SubFilter: {v.SubFilterDetectado ?? "N/A"})");
        Console.WriteLine($"2. ByteRange       : {(v.ByteRange is not null ? $"[{string.Join(", ", v.ByteRange)}]" : "N/A")} -> Válido y cubre revisión: {v.ByteRangeValidoYCubreRevision}");
        Console.WriteLine($"3. Modif. post.    : {(v.ModificacionesPosterioresDetectadas ? "DETECTADAS (NO AUTORIZADAS)" : "NO DETECTADAS")}");
        Console.WriteLine($"4. CMS <-> PDF     : {v.CorrespondenciaCmsConContenido}");
        Console.WriteLine($"5. Firma cripto    : {v.FirmaCriptograficamenteValida} (Algoritmo: {v.AlgoritmoFirmaDetectado ?? "N/A"})");
        Console.WriteLine($"6. SigningCertV2   : {v.AtributoSigningCertificateV2Valido}");
        Console.WriteLine($"7. Perfil PAdES    : {v.CumplimientoPerfilPades}");
        Console.WriteLine("------------------------------------------------------------");
        Console.WriteLine($"Cadena de confianza: {v.CadenaConfianzaValidada}");
        foreach (var d in v.DetalleCadenaConfianza) Console.WriteLine($"   - {d}");
        Console.WriteLine($"Revocación OCSP/CRL: {v.RevocacionComprobada} ({v.DetalleRevocacion})");
        Console.WriteLine($"Sello tiempo TSA   : {v.SelloTiempoConfiable} ({v.DetalleSelloTiempo})");
        Console.WriteLine($"Estado indetermin. : {v.EstadoIndeterminado} | Acreditación IOFE / Validez institucional: {v.ValidezInstitucionalOAcreditacionIofe}");
        if (!string.IsNullOrWhiteSpace(v.EmisorCertificado))
            Console.WriteLine($"Certificado emisor : {v.EmisorCertificado} (Huella: {v.HuellaCertificadoSha1}, Vigente ahora: {v.CertificadoVigenteAhora})");
        if (v.HallazgosYErrores.Count > 0)
        {
            Console.WriteLine("Hallazgos / errores:");
            foreach (var h in v.HallazgosYErrores) Console.WriteLine($"   ! {h}");
        }
        return v.FirmaCriptograficamenteValida ? 0 : 2;
    }

    case "detect":
    default:
    {
        var orchestrator = new HardwareDiagnosticOrchestrator(
            new PcscReaderService(),
            new WindowsSmartCardCertificateService());
        var report = orchestrator.EjecutarDiagnostico();

        if (salidaJson)
        {
            Console.WriteLine(JsonSerializer.Serialize(report, jsonOptions));
            return 0;
        }

        Console.WriteLine("============================================================");
        Console.WriteLine($" SIGD SIGNER {report.VersionComponente} — DETECCIÓN REAL DE HARDWARE");
        Console.WriteLine("============================================================");
        Console.WriteLine($"Equipo local       : {report.EquipoLocal}");
        Console.WriteLine($"Fecha              : {report.EjecutadoEn:O}");
        Console.WriteLine($"Estado general     : {report.EstadoGeneral}");
        Console.WriteLine($"Estados detectados : {string.Join(", ", report.EstadosDetectados)}");
        Console.WriteLine($"Resumen            : {report.Resumen}");
        Console.WriteLine("------------------------------------------------------------");
        Console.WriteLine($"Servicio PC/SC     : {report.ServicioTarjetasInteligentes.NombreServicio} -> {report.ServicioTarjetasInteligentes.EstadoServicio}");
        Console.WriteLine($"  Detalle          : {report.ServicioTarjetasInteligentes.Detalle}");
        Console.WriteLine($"Lectores PC/SC     : {report.Lectores.Count}");
        foreach (var lector in report.Lectores)
        {
            Console.WriteLine($"  - {lector.NombreLector}");
            Console.WriteLine($"    Estado         : {lector.EstadoDispositivo}");
            Console.WriteLine($"    BIT4ID/CCID    : {(lector.EsBit4IdMiniLectorEvo ? "SÍ" : "NO")}");
            Console.WriteLine($"    Tarjeta        : {(lector.TarjetaPresente ? "PRESENTE" : "AUSENTE")}");
            if (!string.IsNullOrWhiteSpace(lector.AtrHex))
            {
                Console.WriteLine($"    ATR            : {lector.AtrHex}");
            }
            Console.WriteLine($"    DNIe peruano   : {(lector.EsDniePeruanoReconocido ? $"RECONOCIDO ({lector.CriterioReconocimientoDnie})" : "NO RECONOCIDO")}");
        }
        Console.WriteLine($"Middleware DNIe    : {(report.Middleware.MiddlewareDetectado ? "DETECTADO" : "NO DETECTADO")}");
        Console.WriteLine($"  Detalle          : {report.Middleware.Detalle}");
        Console.WriteLine($"Certificados store : {report.CertificadosFirma.Count}");
        foreach (var cert in report.CertificadosFirma)
        {
            Console.WriteLine($"  - Emisor         : {cert.Emisor}");
            Console.WriteLine($"    Vigente        : {(cert.VigenteAhora ? "SÍ" : "NO")} ({cert.ValidoDesde:yyyy-MM-dd} a {cert.ValidoHasta:yyyy-MM-dd})");
            Console.WriteLine($"    Clave privada  : {(cert.TieneClavePrivadaAsociada ? "REFERENCIADA (no extraída)" : "NO")}");
            Console.WriteLine($"    Usos           : {string.Join(", ", cert.UsosClave)}");
        }
        Console.WriteLine("------------------------------------------------------------");
        Console.WriteLine($"Garantías          : Simulación={report.SimulacionUtilizada}, PIN={report.AccesoPinRealizado}, ClavePrivada={report.AccesoClavePrivadaRealizado}, DG7={report.AccesoDg7Realizado}");
        return 0;
    }
}

static ClassifiedCertificateInfo? SeleccionarCertificadoInteractivo(IReadOnlyList<ClassifiedCertificateInfo> aptos)
{
    if (Console.IsInputRedirected) return null;
    Console.WriteLine("Se encontraron múltiples certificados aptos para firma documental. Seleccione explícitamente:");
    for (int i = 0; i < aptos.Count; i++)
    {
        Console.WriteLine($"  [{i + 1}] {aptos[i].Emisor} | Huella={aptos[i].HuellaSha1} | Vigente hasta {aptos[i].ValidoHasta:yyyy-MM-dd}");
    }
    Console.Write("Número de certificado (o vacío para cancelar): ");
    var entrada = Console.ReadLine()?.Trim();
    if (int.TryParse(entrada, out int idx) && idx >= 1 && idx <= aptos.Count)
    {
        return aptos[idx - 1];
    }
    return null;
}
