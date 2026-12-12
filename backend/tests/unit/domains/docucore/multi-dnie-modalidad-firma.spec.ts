import { describe, expect, it } from 'vitest';
import { ForbiddenError } from '../../../../src/shared/domain/errors/index.js';
import {
  LEYENDA_ACADEMICA_DISCRETA,
  enmascararDni,
  esCuentaAutorizadaParaAlcanceAcademico,
  esModoDemoMultiDnieHabilitado,
  evaluarPoliticaFirmaMultiDnie,
  normalizarDniPreservandoCeros,
  resolverModalidadFirmaSesion,
  validarAutorizacionDemoEnPreparacion,
} from '../../../../src/domains/docucore/politicaModalidadFirma.service.js';
import type { ResultadoVerificacionPadesServidor } from '../../../../src/domains/docucore/verificadorPadesServidor.service.js';

function crearVerificacionBase(
  overrides: Partial<ResultadoVerificacionPadesServidor> = {},
): ResultadoVerificacionPadesServidor {
  return {
    valido: true,
    sha256PdfFirmado: 'a'.repeat(64),
    sha256PdfOriginalVerificado: 'b'.repeat(64),
    prefijoOriginalIntegro: true,
    subFilter: 'ETSI.CAdES.detached',
    byteRange: [0, 1000, 1500, 500],
    byteRangeValido: true,
    modificacionesPosterioresDetectadas: false,
    cmsTamanoBytes: 4096,
    firmaCriptograficaVerificadaServidor: true,
    verificadorCriptoUsado: 'openssl-cms-verify',
    sujetoCertificado:
      'CN=TORRES LOPEZ MARIA FIR 00456789 hard, G=MARIA, SN=TORRES LOPEZ, serialNumber=PNOPE-00456789, C=PE',
    nombreTitularCertificado: 'MARIA TORRES LOPEZ',
    emisorCertificado: 'CN=ECEP-RENIEC',
    emisorCertificadoLegible: 'RENIEC',
    dniCertificadoExtraido: '00456789',
    numeroSerieCertificado: '4A8F1029BC',
    thumbprintCertificado: 'AABBCCDDEEFF00112233445566778899AABBCCDD',
    validoDesdeCertificado: 'Jan  1 00:00:00 2025 GMT',
    validoHastaCertificado: 'Dec 31 23:59:59 2028 GMT',
    dniFirmanteAutorizado: '41234567',
    titularCertificadoCoincideFirmante: false,
    certificadoAutofirmado: false,
    identidadInstitucionalAcreditada: false,
    totalFirmasEnPdf: 1,
    firmasAnterioresVerificadas: 0,
    todasFirmasAnterioresPreservadas: true,
    firmasDetalle: [],
    revocacionComprobada: false,
    selloTiempoConfiable: false,
    emisionOficialBloqueada: true,
    errores: ['TITULAR_CERTIFICADO_NO_COINCIDE_FIRMANTE: DNI distinto'],
    ...overrides,
  };
}

const ENV_RENDER_ACADEMICO = {
  NODE_ENV: 'production',
  SIGD_ENTORNO_OFICIAL: 'false',
  SIGD_DEMO_MULTI_DNIE_ENABLED: 'true',
};

const ENV_OFICIAL = {
  NODE_ENV: 'production',
  SIGD_ENTORNO_OFICIAL: 'true',
  SIGD_DEMO_MULTI_DNIE_ENABLED: 'true',
  DEMO_FIRMA_DNIE: 'true',
};

describe('Política Multi-DNIe Académica vs Institucional (Render NODE_ENV=production)', () => {
  it('1. Preserva ceros iniciales en DNI y enmascara correctamente', () => {
    expect(normalizarDniPreservandoCeros('00123456')).toBe('00123456');
    expect(normalizarDniPreservandoCeros('PNOPE-00004321')).toBe('00004321');
    expect(enmascararDni('00123456')).toBe('****3456');
  });

  it('2. Reutiliza TODAS las cuentas institucionales existentes (sin exigir sufijo .demo ni correos ficticios)', () => {
    for (const usuario of [
      'admin',
      'Tania',
      'director.general',
      'secretaria.academica',
      'subdireccion.academica',
      'centro.idiomas',
      'coordinador.dsi',
      'coordinador.contabilidad',
      'unidad.administrativa',
      'director.demo',
    ]) {
      expect(esCuentaAutorizadaParaAlcanceAcademico(usuario, ENV_RENDER_ACADEMICO)).toBe(true);
    }
  });

  it('3. Respeta lista explícita SIGD_DEMO_CUENTAS_AUTORIZADAS cuando el servidor la define', () => {
    const envLista = {
      ...ENV_RENDER_ACADEMICO,
      SIGD_DEMO_CUENTAS_AUTORIZADAS: 'director.general, secretaria.academica',
    };
    expect(esCuentaAutorizadaParaAlcanceAcademico('director.general', envLista)).toBe(true);
    expect(esCuentaAutorizadaParaAlcanceAcademico('otro.usuario', envLista)).toBe(false);
  });

  it('4. Permite a cualquier rol institucional autorizado firmar con cualquier DNIe real y registra ambas identidades (§11A y §11B)', () => {
    const res = evaluarPoliticaFirmaMultiDnie({
      verificacion: crearVerificacionBase(),
      sesionFirmante: {
        usuarioId: 'u-sec-01',
        usuario: 'secretaria.academica',
        correo: 'sec.academica@iestp-suiza.edu.pe',
        nombre: 'Secretaría Académica IESTP Suiza',
        documento: '41234567',
        cargo: 'Secretario Académico',
        area: 'Secretaría Académica',
        rol: 'SECRETARIO',
        actuacion: 'FIRMA_DOCUMENTO_INSTITUCIONAL',
      },
      documento: {
        expedienteId: 'exp-2026-000025',
        numeroOficial: 'OF-2026-SEC-0025',
        competenciaInstitucionalVerificada: true,
      },
      env: ENV_RENDER_ACADEMICO,
    });

    expect(res.permitido).toBe(true);
    expect(res.modalidadAplicada).toBe('ACADEMICA');
    expect(res.modoFirmaReal).toBe('ACADEMICA_MULTI_DNIE_FISICO');
    expect(res.emisionOficialBloqueada).toBe(true);
    expect(res.leyendaAcademicaDiscreta).toBe(LEYENDA_ACADEMICA_DISCRETA);
    // Identidad A: usuario institucional
    expect(res.identidadSesion.usuario).toBe('secretaria.academica');
    expect(res.identidadSesion.cargo).toBe('Secretario Académico');
    expect(res.identidadSesion.area).toBe('Secretaría Académica');
    expect(res.identidadSesion.rol).toBe('SECRETARIO');
    // Identidad B: titular real del certificado X.509
    expect(res.identidadCertificado.titularReal).toBe('MARIA TORRES LOPEZ');
    expect(res.identidadCertificado.dniReal).toBe('00456789');
    expect(res.identidadCertificado.dniEnmascarado).toBe('****6789');
    expect(res.identidadCertificado.numeroSerie).toBe('4A8F1029BC');
    expect(res.identidadCertificado.thumbprint).toBe('AABBCCDDEEFF00112233445566778899AABBCCDD');
    expect(res.identidadCertificado.emisor).toBe('RENIEC');
    // Sin etiquetas DEMO ruidosas
    expect(res.firmanteAuditoriaEtiqueta).not.toMatch(/MODO DEMO|Firma DEMO/i);
    expect(res.firmanteAuditoriaEtiqueta).toContain('MARIA TORRES LOPEZ');
  });

  it('5. Detecta transparentemente cuando dos intervenciones en firma múltiple usan el mismo DNIe', () => {
    const res = evaluarPoliticaFirmaMultiDnie({
      verificacion: crearVerificacionBase({
        totalFirmasEnPdf: 2,
        firmasAnterioresVerificadas: 1,
        todasFirmasAnterioresPreservadas: true,
        firmasDetalle: [
          {
            indice: 1,
            subFilter: 'ETSI.CAdES.detached',
            byteRange: [0, 500, 700, 100],
            byteRangeValido: true,
            cmsTamanoBytes: 4096,
            firmaCriptograficaValida: true,
            certificadoAutofirmado: false,
            sujetoCertificado: 'CN=TORRES LOPEZ MARIA',
            nombreTitularCertificado: 'MARIA TORRES LOPEZ',
            emisorCertificado: 'CN=ECEP-RENIEC',
            emisorCertificadoLegible: 'RENIEC',
            dniCertificadoExtraido: '00456789',
            errores: [],
          },
          {
            indice: 2,
            subFilter: 'ETSI.CAdES.detached',
            byteRange: [0, 1000, 1500, 500],
            byteRangeValido: true,
            cmsTamanoBytes: 4096,
            firmaCriptograficaValida: true,
            certificadoAutofirmado: false,
            sujetoCertificado: 'CN=TORRES LOPEZ MARIA',
            nombreTitularCertificado: 'MARIA TORRES LOPEZ',
            emisorCertificado: 'CN=ECEP-RENIEC',
            emisorCertificadoLegible: 'RENIEC',
            dniCertificadoExtraido: '00456789',
            errores: [],
          },
        ],
      }),
      sesionFirmante: {
        usuarioId: 'u-dir-01',
        usuario: 'director.general',
        nombre: 'Dirección General',
        documento: '71112222',
        cargo: 'Director General',
      },
      documento: { numeroOficial: 'CERT-IDI-2026-001' },
      env: ENV_RENDER_ACADEMICO,
    });

    expect(res.permitido).toBe(true);
    expect(res.mismoTitularCertificadoEnMultiplesFirmas).toBe(true);
  });

  it('6. PRUEBA NEGATIVA — En entorno oficial estricto (SIGD_ENTORNO_OFICIAL=true) rechaza identidad distinta y bloquea override desde frontend', () => {
    expect(esModoDemoMultiDnieHabilitado(ENV_OFICIAL)).toBe(false);
    const mod = resolverModalidadFirmaSesion(
      { numeroOficial: 'RD-2026-0010' },
      { usuario: 'director.general' },
      ENV_OFICIAL,
    );
    expect(mod.modalidad).toBe('INSTITUCIONAL');
    expect(mod.esPoliticaAcademica).toBe(false);

    let errPrep: unknown;
    try {
      validarAutorizacionDemoEnPreparacion({
        usuario: 'director.general',
        expedienteId: 'exp-real-01',
        solicitaModoDemoFrontend: true,
        solicitaPruebaSinteticaFrontend: false,
        anioSerie: 2026,
        env: ENV_OFICIAL,
      });
    } catch (e) {
      errPrep = e;
    }
    expect(errPrep).toBeInstanceOf(ForbiddenError);
    expect((errPrep as ForbiddenError).detail).toContain('POLITICA_FIRMA_NO_AUTORIZADA');

    const rechazo = evaluarPoliticaFirmaMultiDnie({
      verificacion: crearVerificacionBase(),
      sesionFirmante: {
        usuarioId: 'u-dir-01',
        usuario: 'director.general',
        nombre: 'Director General',
        documento: '41234567',
      },
      documento: { numeroOficial: 'RD-2026-0010' },
      env: ENV_OFICIAL,
    });
    expect(rechazo.permitido).toBe(false);
    expect(rechazo.modalidadAplicada).toBe('INSTITUCIONAL');
    expect(rechazo.motivoRechazo).toContain('TITULAR_CERTIFICADO_NO_COINCIDE_FIRMANTE');
  });

  it('7. PRUEBA NEGATIVA — Expediente oficial protegido jamás puede convertirse desde frontend ni firmarse con otro DNI', () => {
    let errExp: unknown;
    try {
      validarAutorizacionDemoEnPreparacion({
        usuario: 'director.general',
        expedienteId: 'exp-protegido-01',
        expedienteEsOficialProtegidoEnBd: true,
        solicitaModoDemoFrontend: true,
        solicitaPruebaSinteticaFrontend: false,
        anioSerie: 2026,
        env: ENV_RENDER_ACADEMICO,
      });
    } catch (e) {
      errExp = e;
    }
    expect(errExp).toBeInstanceOf(ForbiddenError);
    expect((errExp as ForbiddenError).detail).toContain('POLITICA_FIRMA_BLOQUEADA_EXPEDIENTE_OFICIAL');

    const res = evaluarPoliticaFirmaMultiDnie({
      verificacion: crearVerificacionBase(),
      sesionFirmante: {
        usuarioId: 'u-dir-01',
        usuario: 'director.general',
        nombre: 'Director General',
        documento: '41234567',
      },
      documento: {
        expedienteId: 'exp-protegido-01',
        numeroOficial: 'RD-2026-0099',
        expedienteEsOficialProtegidoEnBd: true,
      },
      env: ENV_RENDER_ACADEMICO,
    });
    expect(res.permitido).toBe(false);
    expect(res.modalidadAplicada).toBe('INSTITUCIONAL');
  });

  it('8. En política INSTITUCIONAL acepta coincidencia exacta de DNI (incluyendo ceros iniciales)', () => {
    const ok = evaluarPoliticaFirmaMultiDnie({
      verificacion: crearVerificacionBase({
        valido: true,
        dniFirmanteAutorizado: '00456789',
        titularCertificadoCoincideFirmante: true,
        errores: [],
      }),
      sesionFirmante: {
        usuarioId: 'u-sec-01',
        usuario: 'secretaria.academica',
        nombre: 'MARIA TORRES LOPEZ',
        documento: '00456789',
      },
      documento: { numeroOficial: 'OF-2026-SEC-012' },
      env: ENV_OFICIAL,
    });
    expect(ok.permitido).toBe(true);
    expect(ok.modalidadAplicada).toBe('INSTITUCIONAL');
    expect(ok.modoFirmaReal).toBe('DNIE_FISICO_DIRECTO');
    expect(ok.leyendaAcademicaDiscreta).toBeNull();
  });

  it('9. Rechaza certificado autofirmado, PDF alterado o firma previa corrompida incluso en política académica', () => {
    const sesion = { usuarioId: 'u1', usuario: 'director.general', nombre: 'Director', documento: '00456789' };
    const doc = { numeroOficial: 'OF-2026-DG-001' };

    expect(
      evaluarPoliticaFirmaMultiDnie({
        verificacion: crearVerificacionBase({
          certificadoAutofirmado: true,
          errores: ['CERTIFICADO_AUTOFIRMADO_RECHAZADO'],
        }),
        sesionFirmante: sesion,
        documento: doc,
        env: ENV_RENDER_ACADEMICO,
      }).permitido,
    ).toBe(false);

    expect(
      evaluarPoliticaFirmaMultiDnie({
        verificacion: crearVerificacionBase({
          modificacionesPosterioresDetectadas: true,
          errores: ['PDF alterado tras firma'],
        }),
        sesionFirmante: sesion,
        documento: doc,
        env: ENV_RENDER_ACADEMICO,
      }).permitido,
    ).toBe(false);

    expect(
      evaluarPoliticaFirmaMultiDnie({
        verificacion: crearVerificacionBase({
          totalFirmasEnPdf: 2,
          firmasAnterioresVerificadas: 0,
          todasFirmasAnterioresPreservadas: false,
          errores: ['Firma anterior 1 alterada'],
        }),
        sesionFirmante: sesion,
        documento: doc,
        env: ENV_RENDER_ACADEMICO,
      }).permitido,
    ).toBe(false);
  });
});
