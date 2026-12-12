namespace SigdSigner.Core.Contracts;

/// <summary>
/// Contrato técnico de integración futura entre SIGD Web (en Internet) y SIGD Signer (local Windows).
/// Definido en IMP-04 C2.1; el canal de transporte definitivo se implementará en C2.2+.
/// </summary>
public sealed record SigdWebIntegrationContract(
    string VersionContrato,
    string EstadoImplementacion,
    LocalTransportSecurityPolicy SeguridadTransporteLocal,
    SessionChallengeContract DesafioSesionUnicoUso,
    DocumentBindingContract VinculacionDocumental,
    UserAuthorizationPolicy PoliticaAutorizacionYConfirmacion,
    FutureCapabilitiesRoadmap ExtensionesPlanificadas
);

public sealed record LocalTransportSecurityPolicy(
    string InterfazPermitida,
    bool PermitirInterfacesPublicas,
    bool PermitirCorsPermisivo,
    bool ConfiarSoloEnLocalhost,
    bool RequiereValidacionEstrictaDeOrigen,
    bool ProtocoloPersonalizadoRegistradoEnC21,
    string Activacion,
    IReadOnlyList<string> MecanismosEvaluadosParaC22
);

public sealed record SessionChallengeContract(
    int TtlMaximoSegundos,
    bool ConsumoUnicoAtomico,
    bool ProteccionContraReutilizacion,
    string AlgoritmoDesafio,
    IReadOnlyList<string> CamposObligatoriosSolicitud
);

public sealed record DocumentBindingContract(
    bool RequiereDocumentoId,
    bool RequiereVersionAprobada,
    bool RequiereFirmanteAutorizadoId,
    bool RequiereSha256PdfExacto,
    bool BloquearEstadosFirmadoYEmitidoSinValidacionServidor
);

public sealed record UserAuthorizationPolicy(
    string FuenteUnicaDeFacultades,
    bool SigdSignerGestionaUsuariosOLogin,
    bool SigdSignerTieneBaseDeDatosPropia,
    bool RequiereConfirmacionExplicitaLocalDelUsuario,
    bool ClavePrivadaPermaneceEnDnie,
    bool PinSeEnviaAlServidor,
    bool PermitirOperacionesCriptograficasDeSitiosExternos
);

public sealed record FutureCapabilitiesRoadmap(
    string AccesoTarjeta,
    IReadOnlyList<string> ProveedoresCriptograficosPrevistos,
    string FormatoFirmaFuturo,
    string LecturaDg7
);

public static class SigdWebIntegrationContractFactory
{
    public static SigdWebIntegrationContract CrearContratoV1() => new(
        VersionContrato: "1.0.0-c2.1",
        EstadoImplementacion: "CONTRATO_DEFINIDO_TRANSPORTE_PENDIENTE_C2.2",
        SeguridadTransporteLocal: new LocalTransportSecurityPolicy(
            InterfazPermitida: "127.0.0.1 (loopback exclusivo, nunca 0.0.0.0 ni interfaces LAN/públicas)",
            PermitirInterfacesPublicas: false,
            PermitirCorsPermisivo: false,
            ConfiarSoloEnLocalhost: false,
            RequiereValidacionEstrictaDeOrigen: true,
            ProtocoloPersonalizadoRegistradoEnC21: false,
            Activacion: "Bajo demanda desde SIGD para usuarios con facultad efectiva de firma en Organicore/IdentiCore",
            MecanismosEvaluadosParaC22:
            [
                "Native Messaging Host firmado (Chrome/Edge/Brave) con allowlist de extensión/origen SIGD",
                "Servicio loopback efímero bajo demanda con mTLS/token de sesión efímero y validación estricta de Origin + challenge firmado por backend SIGD"
            ]
        ),
        DesafioSesionUnicoUso: new SessionChallengeContract(
            TtlMaximoSegundos: 300,
            ConsumoUnicoAtomico: true,
            ProteccionContraReutilizacion: true,
            AlgoritmoDesafio: "HMAC-SHA256 / Ed25519 sobre (sessionId | nonce | documentoId | versionAprobada | firmanteId | sha256Pdf | origin | expiraEn)",
            CamposObligatoriosSolicitud:
            [
                "instanciaSigdId",
                "originAutorizado",
                "sesionId",
                "nonceUnico",
                "tokenSesionTemporal",
                "documentoId",
                "versionAprobada",
                "numeroOficial",
                "firmanteId",
                "sha256Pdf",
                "expiraEn",
                "firmaBackendDesafio"
            ]
        ),
        VinculacionDocumental: new DocumentBindingContract(
            RequiereDocumentoId: true,
            RequiereVersionAprobada: true,
            RequiereFirmanteAutorizadoId: true,
            RequiereSha256PdfExacto: true,
            BloquearEstadosFirmadoYEmitidoSinValidacionServidor: true
        ),
        PoliticaAutorizacionYConfirmacion: new UserAuthorizationPolicy(
            FuenteUnicaDeFacultades: "Backend SIGD (Organicore + IdentiCore)",
            SigdSignerGestionaUsuariosOLogin: false,
            SigdSignerTieneBaseDeDatosPropia: false,
            RequiereConfirmacionExplicitaLocalDelUsuario: true,
            ClavePrivadaPermaneceEnDnie: true,
            PinSeEnviaAlServidor: false,
            PermitirOperacionesCriptograficasDeSitiosExternos: false
        ),
        ExtensionesPlanificadas: new FutureCapabilitiesRoadmap(
            AccesoTarjeta: "PC/SC nativo (winscard.dll)",
            ProveedoresCriptograficosPrevistos: ["Windows CNG / CryptoAPI (KSP/CSP)", "PKCS#11 nativo del DNIe peruano"],
            FormatoFirmaFuturo: "PAdES-B / PAdES-T con validación criptográfica obligatoria en servidor SIGD (C2.2+)",
            LecturaDg7: "Deshabilitada en C2.1; prevista solo con autorización explícita en fase posterior"
        )
    );

    public static IReadOnlyList<string> ValidarInvariantesSeguridad(SigdWebIntegrationContract c)
    {
        var errores = new List<string>();
        if (c.SeguridadTransporteLocal.PermitirInterfacesPublicas)
            errores.Add("Prohibido escuchar en interfaces públicas.");
        if (c.SeguridadTransporteLocal.PermitirCorsPermisivo)
            errores.Add("Prohibido CORS permisivo.");
        if (c.SeguridadTransporteLocal.ConfiarSoloEnLocalhost)
            errores.Add("Prohibido confiar únicamente en localhost sin autenticación/desafío.");
        if (!c.SeguridadTransporteLocal.RequiereValidacionEstrictaDeOrigen)
            errores.Add("Obligatoria validación estricta de origen.");
        if (c.SeguridadTransporteLocal.ProtocoloPersonalizadoRegistradoEnC21)
            errores.Add("Prohibido registrar protocolos personalizados en Windows durante C2.1.");
        if (c.PoliticaAutorizacionYConfirmacion.SigdSignerGestionaUsuariosOLogin)
            errores.Add("SIGD Signer no debe gestionar usuarios ni inicio de sesión propio.");
        if (c.PoliticaAutorizacionYConfirmacion.SigdSignerTieneBaseDeDatosPropia)
            errores.Add("SIGD Signer no debe tener base de datos independiente.");
        if (!c.PoliticaAutorizacionYConfirmacion.RequiereConfirmacionExplicitaLocalDelUsuario)
            errores.Add("Obligatoria confirmación explícita local del usuario.");
        if (!c.PoliticaAutorizacionYConfirmacion.ClavePrivadaPermaneceEnDnie)
            errores.Add("La clave privada debe permanecer dentro del DNIe.");
        if (c.PoliticaAutorizacionYConfirmacion.PinSeEnviaAlServidor)
            errores.Add("El PIN nunca debe enviarse al servidor.");
        if (c.PoliticaAutorizacionYConfirmacion.PermitirOperacionesCriptograficasDeSitiosExternos)
            errores.Add("Prohibido permitir operaciones criptográficas desde sitios externos no autorizados.");
        if (!c.VinculacionDocumental.BloquearEstadosFirmadoYEmitidoSinValidacionServidor)
            errores.Add("Los estados FIRMADO y EMITIDO deben permanecer bloqueados sin validación criptográfica en servidor.");
        return errores;
    }
}
