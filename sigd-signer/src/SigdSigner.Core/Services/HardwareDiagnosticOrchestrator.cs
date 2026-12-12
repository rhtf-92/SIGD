using SigdSigner.Core.Certificates;
using SigdSigner.Core.Models;
using SigdSigner.Core.Pcsc;

namespace SigdSigner.Core.Services;

/// <summary>
/// Orquestador de diagnóstico real de lector PC/SC, DNIe y disponibilidad de certificado.
/// Nunca inventa hardware ni solicita PIN, clave privada o lectura DG7.
/// </summary>
public sealed class HardwareDiagnosticOrchestrator
{
    public const string VersionComponente = "2.0.0-multi-dnie";

    private readonly IPcscReaderService _pcscService;
    private readonly ISmartCardCertificateService _certService;

    public HardwareDiagnosticOrchestrator(
        IPcscReaderService pcscService,
        ISmartCardCertificateService certService)
    {
        _pcscService = pcscService;
        _certService = certService;
    }

    public HardwareDetectionReport EjecutarDiagnostico()
    {
        var pcsc = _pcscService.ConsultarHardwarePcsc();
        var middleware = _certService.DetectarMiddlewareDnie();
        var certificados = _certService.ConsultarCertificadosFirma();

        var estados = new List<EstadoDeteccionHardware>();
        EstadoDeteccionHardware estadoGeneral;
        string resumen;

        if (pcsc.ErrorComunicacion)
        {
            estadoGeneral = EstadoDeteccionHardware.ERROR_COMUNICACION;
            estados.Add(EstadoDeteccionHardware.ERROR_COMUNICACION);
            resumen = pcsc.MensajeError ?? "Error de comunicación con el subsistema PC/SC de Windows.";
        }
        else if (!pcsc.Servicio.ServicioDisponible)
        {
            estadoGeneral = EstadoDeteccionHardware.COMPONENTE_NO_DISPONIBLE;
            estados.Add(EstadoDeteccionHardware.COMPONENTE_NO_DISPONIBLE);
            resumen = $"Servicio de tarjetas inteligentes ({pcsc.Servicio.NombreServicio}) no disponible: {pcsc.Servicio.Detalle}";
        }
        else if (pcsc.Lectores.Count == 0)
        {
            estadoGeneral = EstadoDeteccionHardware.LECTOR_NO_CONECTADO;
            estados.Add(EstadoDeteccionHardware.LECTOR_NO_CONECTADO);
            if (!middleware.MiddlewareDetectado)
            {
                estados.Add(EstadoDeteccionHardware.MIDDLEWARE_NO_DISPONIBLE);
            }
            resumen = "Servicio PC/SC operativo, pero no hay ningún lector de tarjetas inteligentes conectado en esta computadora.";
        }
        else
        {
            estados.Add(EstadoDeteccionHardware.LECTOR_CONECTADO);

            bool hayTarjeta = pcsc.Lectores.Any(l => l.TarjetaPresente);
            bool hayTarjetaMuda = pcsc.Lectores.Any(l => l.TarjetaPresente && l.TarjetaMuda);
            bool hayDnie = pcsc.Lectores.Any(l => l.TarjetaPresente && l.EsDniePeruanoReconocido);

            if (!hayTarjeta)
            {
                estadoGeneral = EstadoDeteccionHardware.DNIE_NO_INSERTADO;
                estados.Add(EstadoDeteccionHardware.DNIE_NO_INSERTADO);
                if (!middleware.MiddlewareDetectado)
                {
                    estados.Add(EstadoDeteccionHardware.MIDDLEWARE_NO_DISPONIBLE);
                }
                resumen = $"Lector conectado ({string.Join(", ", pcsc.Lectores.Select(l => l.NombreLector))}), pero sin DNIe insertado.";
            }
            else if (hayTarjetaMuda)
            {
                estadoGeneral = EstadoDeteccionHardware.ERROR_COMUNICACION;
                estados.Add(EstadoDeteccionHardware.ERROR_COMUNICACION);
                resumen = "Se detectó tarjeta insertada en el lector, pero el chip no responde (TARJETA_MUDA). Verifique orientación y contactos del DNIe.";
            }
            else
            {
                if (hayDnie)
                {
                    estados.Add(EstadoDeteccionHardware.DNIE_DETECTADO);
                }

                var certFirmaDocumental = certificados.Where(c =>
                    c.TieneClavePrivadaAsociada
                    && c.UsosClave.Contains("NonRepudiation", StringComparer.OrdinalIgnoreCase)).ToList();
                var certSoloAutenticacion = certificados.Where(c =>
                    c.TieneClavePrivadaAsociada
                    && !c.UsosClave.Contains("NonRepudiation", StringComparer.OrdinalIgnoreCase)
                    && c.UsosClave.Contains("DigitalSignature", StringComparer.OrdinalIgnoreCase)).ToList();
                var certCifrado = certificados.Where(c =>
                    !c.UsosClave.Contains("NonRepudiation", StringComparer.OrdinalIgnoreCase)
                    && !c.UsosClave.Contains("DigitalSignature", StringComparer.OrdinalIgnoreCase)
                    && c.UsosClave.Contains("KeyEncipherment", StringComparer.OrdinalIgnoreCase)).ToList();

                if (!middleware.MiddlewareDetectado && certFirmaDocumental.Count == 0)
                {
                    estadoGeneral = EstadoDeteccionHardware.MIDDLEWARE_NO_DISPONIBLE;
                    estados.Add(EstadoDeteccionHardware.MIDDLEWARE_NO_DISPONIBLE);
                    resumen = hayDnie
                        ? "DNIe peruano detectado en el lector, pero no se encontró middleware/minidriver del DNIe ni certificado publicado en el almacén Windows."
                        : "Tarjeta inteligente detectada en el lector, pero no se detectó middleware del DNIe ni certificado disponible.";
                }
                else if (certFirmaDocumental.Count == 0)
                {
                    estadoGeneral = EstadoDeteccionHardware.CERTIFICADO_NO_ENCONTRADO;
                    estados.Add(EstadoDeteccionHardware.CERTIFICADO_NO_ENCONTRADO);
                    resumen = hayDnie
                        ? $"DNIe detectado en el lector, pero no se encontró certificado de firma documental (NonRepudiation) en CurrentUser\\My (total inspeccionados: {certificados.Count})."
                        : "Tarjeta detectada en el lector, pero no se encontró certificado de firma documental accesible.";
                }
                else
                {
                    estadoGeneral = EstadoDeteccionHardware.CERTIFICADO_DISPONIBLE;
                    estados.Add(EstadoDeteccionHardware.CERTIFICADO_DISPONIBLE);
                    var vigentes = certFirmaDocumental.Count(c => c.VigenteAhora);
                    resumen = $"Lector conectado, {(hayDnie ? "DNIe peruano detectado" : "tarjeta detectada")} y {certificados.Count} certificado(s) listado(s): {certFirmaDocumental.Count} de firma documental (NonRepudiation, {vigentes} vigente(s)), {certSoloAutenticacion.Count} de autenticación, {certCifrado.Count} de cifrado.";
                }
            }
        }

        return new HardwareDetectionReport(
            VersionComponente: VersionComponente,
            EjecutadoEn: DateTimeOffset.Now,
            EquipoLocal: Environment.MachineName,
            EstadoGeneral: estadoGeneral,
            EstadosDetectados: estados.Distinct().ToList(),
            Resumen: resumen,
            ServicioTarjetasInteligentes: pcsc.Servicio,
            Lectores: pcsc.Lectores,
            Middleware: middleware,
            CertificadosFirma: certificados,
            SimulacionUtilizada: false,
            AccesoPinRealizado: false,
            AccesoClavePrivadaRealizado: false,
            AccesoDg7Realizado: false
        );
    }
}
