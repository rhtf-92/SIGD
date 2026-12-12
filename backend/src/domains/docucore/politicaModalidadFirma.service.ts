import type { Pool, PoolClient } from 'pg';
import { ForbiddenError } from '../../shared/domain/errors/index.js';
import type { ResultadoVerificacionPadesServidor } from './verificadorPadesServidor.service.js';

export type ModalidadFirmaSistema = 'ACADEMICA' | 'INSTITUCIONAL';

export type ModoFirmaEjecutado =
  | 'DNIE_FISICO_DIRECTO'
  | 'ACADEMICA_MULTI_DNIE_FISICO';

export interface IdentidadSesionAutenticada {
  usuarioId: string;
  usuario?: string | null;
  correo?: string | null;
  nombre: string;
  documento: string | null;
  cargo?: string | null;
  area?: string | null;
  rol?: string | null;
  actuacion?: string | null;
  fechaHora?: string | null;
}

export interface IdentidadCertificadoDnie {
  titularReal: string;
  dniReal: string | null;
  dniEnmascarado: string | null;
  numeroSerie: string | null;
  thumbprint: string | null;
  emisor: string | null;
  sujeto: string | null;
  validoDesde: string | null;
  validoHasta: string | null;
  algoritmo: string;
  fechaHora: string;
  estadoValidacion: string;
}

/**
 * Contexto documental resuelto exclusivamente en backend desde PostgreSQL.
 * El frontend jamás puede alterar la política ni forzar excepciones.
 */
export interface ContextoDocumentoFirma {
  expedienteId?: string | null;
  numeroOficial?: string | null;
  /** True si el expediente está marcado explícitamente como oficial protegido (nunca admite titular distinto). */
  expedienteEsOficialProtegidoEnBd?: boolean;
  /** Información de respaldo de BD para trazabilidad académica. */
  expedienteEsDemoEnBd?: boolean;
  esDocumentoSinteticoEnBd?: boolean;
  /** Confirmación del backend de que el usuario ya superó las verificaciones de rol, área y competencia. */
  competenciaInstitucionalVerificada?: boolean;
}

export interface EvaluacionPoliticaFirmaResultado {
  permitido: boolean;
  modalidadAplicada: ModalidadFirmaSistema;
  modoFirmaReal: ModoFirmaEjecutado;
  coincideIdentidadDirecta: boolean;
  cuentaAutorizadaAcademica: boolean;
  documentoAutorizadoAcademico: boolean;
  mismoTitularCertificadoEnMultiplesFirmas: boolean;
  emisionOficialBloqueada: true;
  leyendaAcademicaDiscreta: string | null;
  firmanteAuditoriaEtiqueta: string;
  identidadSesion: IdentidadSesionAutenticada;
  identidadCertificado: IdentidadCertificadoDnie;
  motivoRechazo: string | null;
  erroresFiltrados: string[];
}

export const LEYENDA_ACADEMICA_DISCRETA =
  'Documento generado con fines académicos. No constituye una emisión oficial del instituto.';

export function enmascararDni(dni: string | null | undefined): string | null {
  if (!dni) return null;
  const digitos = dni.replace(/\D+/g, '');
  if (digitos.length < 4) return null;
  return `****${digitos.slice(-4)}`;
}

export function normalizarDniPreservandoCeros(dni: string | null | undefined): string | null {
  if (!dni) return null;
  const digitos = dni.replace(/\D+/g, '');
  if (digitos.length === 8) return digitos;
  if (digitos.length > 8) return digitos.slice(-8);
  return null;
}

/**
 * Determina si el sistema opera en entorno oficial estricto (`SIGD_ENTORNO_OFICIAL=true`).
 * En entorno oficial estricto la política académica Multi-DNIe queda totalmente desactivada.
 */
export function esEntornoOficialInstitucional(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return env.SIGD_ENTORNO_OFICIAL === 'true';
}

/**
 * Determina si el servidor habilita la política académica Multi-DNIe para roles institucionales
 * autorizados (compatible con NODE_ENV=production en Render cuando SIGD_ENTORNO_OFICIAL !== 'true').
 */
export function esModoDemoMultiDnieHabilitado(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (esEntornoOficialInstitucional(env)) {
    return false;
  }
  if (env.SIGD_DEMO_MULTI_DNIE_ENABLED === 'false') {
    return false;
  }
  return (
    env.SIGD_DEMO_MULTI_DNIE_ENABLED === 'true' ||
    env.SIGD_DEMO_SINGLE_DNIE_ENABLED === 'true' ||
    env.DEMO_FIRMA_DNIE === 'true' ||
    env.SIGD_ENTORNO_OFICIAL === 'false' ||
    env.STORAGE_MODE === 'local_demo' ||
    env.SEED_DEMO_ON_BOOT === 'true' ||
    env.NODE_ENV !== 'production'
  );
}

/**
 * Verifica si una cuenta institucional existente está habilitada bajo el alcance académico del servidor.
 * Reutiliza TODAS las cuentas institucionales existentes (sin exigir sufijos `.demo` ni correos ficticios).
 * Si `SIGD_DEMO_CUENTAS_AUTORIZADAS` está definida en el servidor, restringe explícitamente a esa lista.
 */
export function esCuentaAutorizadaParaAlcanceAcademico(
  usuario: string | null | undefined,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (!esModoDemoMultiDnieHabilitado(env)) {
    return false;
  }
  const u = (usuario ?? '').trim().toLowerCase();
  if (!u) return false;

  const listaRestringida = (env.SIGD_DEMO_CUENTAS_AUTORIZADAS ?? '').trim();
  if (listaRestringida) {
    const permitidas = listaRestringida
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    return permitidas.includes(u);
  }

  // En entorno académico (SIGD_ENTORNO_OFICIAL=false), todas las cuentas institucionales
  // existentes con competencias verificadas por RBAC/Organicore están habilitadas.
  return true;
}

export function esNumeroOSinteticoDemoEnBd(
  numeroOficial: string | null | undefined,
  preparacionJson?: string | null,
): boolean {
  if (typeof preparacionJson === 'string' && preparacionJson.includes('"esPruebaSintetica":true')) {
    return true;
  }
  const num = (numeroOficial ?? '').trim().toUpperCase();
  if (!num) return false;
  if (/-(209\d|2[1-9]\d{2})-/.test(num)) {
    return true;
  }
  return /_TEST-|^DEMO-|-DEMO-|-DEMO$/.test(num);
}

/**
 * Resuelve automáticamente en backend la política de firma aplicable (ACADEMICA vs INSTITUCIONAL).
 * - Si SIGD_ENTORNO_OFICIAL=true o expediente protegido oficial -> INSTITUCIONAL estricta.
 * - En alcance académico autorizado -> ACADEMICA (reutiliza cuentas institucionales existentes con
 *   competencia verificada, admitiendo cualquier DNIe compatible sin depender de `.demo` ni `2099`).
 */
export function resolverModalidadFirmaSesion(
  ctx: ContextoDocumentoFirma,
  cuenta: { usuario?: string | null; correo?: string | null },
  env: NodeJS.ProcessEnv = process.env,
): {
  modalidad: ModalidadFirmaSistema;
  esPoliticaAcademica: boolean;
  cuentaAutorizadaAcademica: boolean;
  documentoAutorizadoAcademico: boolean;
  leyendaAcademicaDiscreta: string | null;
} {
  const servidorAcademico = esModoDemoMultiDnieHabilitado(env);
  const cuentaOk = servidorAcademico && esCuentaAutorizadaParaAlcanceAcademico(cuenta.usuario, env);
  const docProtegidoOficial = ctx.expedienteEsOficialProtegidoEnBd === true;
  const docOk = servidorAcademico && !docProtegidoOficial;
  const esAcademica = servidorAcademico && cuentaOk && docOk;

  return {
    modalidad: esAcademica ? 'ACADEMICA' : 'INSTITUCIONAL',
    esPoliticaAcademica: esAcademica,
    cuentaAutorizadaAcademica: cuentaOk,
    documentoAutorizadoAcademico: docOk,
    leyendaAcademicaDiscreta: esAcademica ? LEYENDA_ACADEMICA_DISCRETA : null,
  };
}

/**
 * Guardia en preparación de firma:
 * Impide que el frontend altere la política del servidor o intente activar pruebas sintéticas/DEMO
 * cuando el servidor opera en entorno oficial estricto o sobre un expediente oficial protegido.
 */
export function validarAutorizacionDemoEnPreparacion(params: {
  usuario: string | null | undefined;
  correo?: string | null;
  expedienteId?: string | null;
  expedienteEsOficialProtegidoEnBd?: boolean;
  solicitaModoDemoFrontend: boolean;
  solicitaPruebaSinteticaFrontend: boolean;
  anioSerie: number;
  env?: NodeJS.ProcessEnv;
}): { esModoAcademicoAutorizado: boolean } {
  const env = params.env ?? process.env;
  const servidorAcademico = esModoDemoMultiDnieHabilitado(env);
  const cuentaOk = esCuentaAutorizadaParaAlcanceAcademico(params.usuario, env);

  if (params.expedienteEsOficialProtegidoEnBd) {
    if (params.solicitaModoDemoFrontend || params.solicitaPruebaSinteticaFrontend || params.anioSerie >= 2090) {
      throw new ForbiddenError({
        detail:
          'POLITICA_FIRMA_BLOQUEADA_EXPEDIENTE_OFICIAL: no se permite modificar la política de firma ni convertir un expediente oficial protegido desde el cliente.',
      });
    }
    return { esModoAcademicoAutorizado: false };
  }

  if ((params.solicitaModoDemoFrontend || params.solicitaPruebaSinteticaFrontend) && (!servidorAcademico || !cuentaOk)) {
    throw new ForbiddenError({
      detail:
        'POLITICA_FIRMA_NO_AUTORIZADA: la política académica Multi-DNIe solo puede determinarse desde el backend para cuentas autorizadas fuera del entorno oficial.',
    });
  }

  return { esModoAcademicoAutorizado: servidorAcademico && cuentaOk };
}

/**
 * Consulta en BD (solo lectura) los datos reales de la cuenta institucional (usuario, cargo, área, rol)
 * y el estado del expediente para auditoría y verificación de política exclusivamente en backend.
 */
export async function consultarContextoDemoAutorizadoEnBd(
  db: Pool | PoolClient,
  params: {
    usuarioId: string;
    expedienteId?: string | null;
    numeroOficial?: string | null;
    preparacionJson?: string | null;
  },
): Promise<{
  usuario: string | null;
  correo: string | null;
  cargo: string | null;
  area: string | null;
  rol: string | null;
  expedienteEsDemoEnBd: boolean;
  esDocumentoSinteticoEnBd: boolean;
}> {
  let cuentaRes = await db
    .query<{
      usuario: string | null;
      correo: string | null;
      cargo: string | null;
      area: string | null;
      rol: string | null;
    }>(
      `SELECT cu.usuario,
              cu.correo,
              COALESCE(rs.nombre, 'Funcionario institucional') AS cargo,
              a.nombre AS area,
              rs.codigo AS rol
         FROM sigd_auth.cuenta_usuario cu
         LEFT JOIN sigd_org.usuario_rol ur
                ON ur.id_usuario = cu.id_usuario
               AND ur.vigente_desde <= now()
               AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
         LEFT JOIN sigd_org.rol_sistema rs
                ON rs.rol_id = ur.rol_id
               AND rs.vigente = TRUE
         LEFT JOIN sigd_org.area a
                ON a.area_id = ur.area_id
        WHERE cu.id_usuario = $1::uuid
        LIMIT 1`,
      [params.usuarioId],
    )
    .catch(async () => {
      const fb = await db
        .query<{ usuario: string | null; correo: string | null }>(
          `SELECT usuario, correo FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1::uuid LIMIT 1`,
          [params.usuarioId],
        )
        .catch(() => ({ rows: [] as Array<{ usuario: string | null; correo: string | null }> }));
      return {
        rows: fb.rows.map((r) => ({
          usuario: r.usuario,
          correo: r.correo,
          cargo: 'Funcionario institucional',
          area: null,
          rol: null,
        })),
      };
    });

  const rowC = cuentaRes.rows[0];
  let expedienteEsDemoEnBd = false;
  if (params.expedienteId) {
    const expRes = await db
      .query<{ fut_es_demo: boolean | null }>(
        `SELECT fe.es_demo AS fut_es_demo
           FROM sigd_tra.fut_expediente fe
          WHERE fe.expediente_id = $1::uuid
          LIMIT 1`,
        [params.expedienteId],
      )
      .catch(() => ({ rows: [] as Array<{ fut_es_demo: boolean | null }> }));
    expedienteEsDemoEnBd = expRes.rows[0]?.fut_es_demo === true;
  }

  return {
    usuario: rowC?.usuario ?? null,
    correo: rowC?.correo ?? null,
    cargo: rowC?.cargo ?? null,
    area: rowC?.area ?? null,
    rol: rowC?.rol ?? null,
    expedienteEsDemoEnBd,
    esDocumentoSinteticoEnBd: esNumeroOSinteticoDemoEnBd(params.numeroOficial, params.preparacionJson),
  };
}

/**
 * Evalúa la verificación PAdES independiente del servidor bajo la política académica/institucional:
 * - Exige en TODOS los casos integridad PDF, ByteRange, SubFilter ETSI.CAdES.detached, OpenSSL CMS válido,
 *   preservación íntegra de firmas anteriores y certificado real NO autofirmado con DNI válido.
 * - Diferencia y registra completamente ambas identidades (Usuario Institucional vs Titular del Certificado).
 * - En modalidad INSTITUCIONAL exige coincidencia exacta DNI certificado === DNI usuario autenticado.
 * - En modalidad ACADEMICA autorizada permite cualquier DNIe compatible para funcionarios con competencias
 *   ya verificadas en backend, conservando trazabilidad dual y leyenda académica discreta.
 */
export function evaluarPoliticaFirmaMultiDnie(params: {
  verificacion: ResultadoVerificacionPadesServidor;
  sesionFirmante: IdentidadSesionAutenticada;
  documento: ContextoDocumentoFirma;
  env?: NodeJS.ProcessEnv;
}): EvaluacionPoliticaFirmaResultado {
  const { verificacion, sesionFirmante, documento } = params;
  const env = params.env ?? process.env;
  const ahoraIso = new Date().toISOString();

  const {
    modalidad,
    esPoliticaAcademica,
    cuentaAutorizadaAcademica,
    documentoAutorizadoAcademico,
    leyendaAcademicaDiscreta,
  } = resolverModalidadFirmaSesion(
    documento,
    { usuario: sesionFirmante.usuario, correo: sesionFirmante.correo },
    env,
  );

  const dniCertReal = normalizarDniPreservandoCeros(verificacion.dniCertificadoExtraido);
  const dniSesionNorm = normalizarDniPreservandoCeros(sesionFirmante.documento);
  const titularReal =
    verificacion.nombreTitularCertificado?.trim() ||
    verificacion.sujetoCertificado?.trim() ||
    'Titular X.509 no identificado';

  const dnisPrevios = verificacion.firmasDetalle
    .slice(0, Math.max(0, verificacion.firmasDetalle.length - 1))
    .map((f) => normalizarDniPreservandoCeros(f.dniCertificadoExtraido))
    .filter((d): d is string => Boolean(d));
  const mismoTitularEnMultiples = Boolean(dniCertReal && dnisPrevios.includes(dniCertReal));

  const identidadSesionCompleta: IdentidadSesionAutenticada = {
    ...sesionFirmante,
    fechaHora: sesionFirmante.fechaHora ?? ahoraIso,
  };

  const identidadCertificado: IdentidadCertificadoDnie = {
    titularReal,
    dniReal: dniCertReal,
    dniEnmascarado: enmascararDni(dniCertReal),
    numeroSerie: verificacion.numeroSerieCertificado ?? null,
    thumbprint: verificacion.thumbprintCertificado ?? null,
    emisor: verificacion.emisorCertificadoLegible ?? verificacion.emisorCertificado ?? null,
    sujeto: verificacion.sujetoCertificado ?? null,
    validoDesde: verificacion.validoDesdeCertificado ?? null,
    validoHasta: verificacion.validoHastaCertificado ?? null,
    algoritmo: 'SHA-256 (PAdES-B-B / ETSI.CAdES.detached)',
    fechaHora: ahoraIso,
    estadoValidacion: verificacion.firmaCriptograficaVerificadaServidor
      ? 'VALIDA_CRIPTOGRAFICAMENTE_CONFIANZA_PENDIENTE'
      : 'INVALIDA',
  };

  // Errores criptográficos/estructurales duros (NUNCA dispensables)
  const erroresDuros = verificacion.errores.filter(
    (e) => !e.includes('TITULAR_CERTIFICADO_NO_COINCIDE_FIRMANTE'),
  );

  const criptoIntegra =
    erroresDuros.length === 0 &&
    verificacion.prefijoOriginalIntegro &&
    verificacion.subFilter === 'ETSI.CAdES.detached' &&
    verificacion.byteRangeValido &&
    !verificacion.modificacionesPosterioresDetectadas &&
    verificacion.firmaCriptograficaVerificadaServidor &&
    verificacion.todasFirmasAnterioresPreservadas &&
    !verificacion.certificadoAutofirmado;

  if (!criptoIntegra) {
    const motivo =
      erroresDuros.join(' | ') ||
      'La firma digital no superó la validación criptográfica o estructural del servidor.';
    return {
      permitido: false,
      modalidadAplicada: modalidad,
      modoFirmaReal: 'DNIE_FISICO_DIRECTO',
      coincideIdentidadDirecta: false,
      cuentaAutorizadaAcademica,
      documentoAutorizadoAcademico,
      mismoTitularCertificadoEnMultiplesFirmas: mismoTitularEnMultiples,
      emisionOficialBloqueada: true,
      leyendaAcademicaDiscreta,
      firmanteAuditoriaEtiqueta: titularReal,
      identidadSesion: identidadSesionCompleta,
      identidadCertificado: { ...identidadCertificado, estadoValidacion: 'INVALIDA' },
      motivoRechazo: motivo,
      erroresFiltrados: verificacion.errores,
    };
  }

  if (!dniCertReal) {
    const msg =
      'TITULAR_CERTIFICADO_NO_COINCIDE_FIRMANTE: el certificado X.509 no contiene un número de DNI identificable.';
    return {
      permitido: false,
      modalidadAplicada: modalidad,
      modoFirmaReal: 'DNIE_FISICO_DIRECTO',
      coincideIdentidadDirecta: false,
      cuentaAutorizadaAcademica,
      documentoAutorizadoAcademico,
      mismoTitularCertificadoEnMultiplesFirmas: mismoTitularEnMultiples,
      emisionOficialBloqueada: true,
      leyendaAcademicaDiscreta,
      firmanteAuditoriaEtiqueta: titularReal,
      identidadSesion: identidadSesionCompleta,
      identidadCertificado: { ...identidadCertificado, estadoValidacion: 'INVALIDA' },
      motivoRechazo: msg,
      erroresFiltrados: [...erroresDuros, msg],
    };
  }

  const coincideDirecto = Boolean(dniSesionNorm && dniCertReal === dniSesionNorm);

  if (coincideDirecto) {
    const etiqueta = `${titularReal} (DNI ${identidadCertificado.dniEnmascarado ?? dniCertReal})`;
    return {
      permitido: true,
      modalidadAplicada: modalidad,
      modoFirmaReal: 'DNIE_FISICO_DIRECTO',
      coincideIdentidadDirecta: true,
      cuentaAutorizadaAcademica,
      documentoAutorizadoAcademico,
      mismoTitularCertificadoEnMultiplesFirmas: mismoTitularEnMultiples,
      emisionOficialBloqueada: true,
      leyendaAcademicaDiscreta,
      firmanteAuditoriaEtiqueta: etiqueta,
      identidadSesion: identidadSesionCompleta,
      identidadCertificado,
      motivoRechazo: null,
      erroresFiltrados: [],
    };
  }

  // Titular del certificado distinto al usuario institucional autenticado:
  // - En política INSTITUCIONAL estricta: RECHAZO OBLIGATORIO.
  // - En política ACADEMICA autorizada: ACEPTACIÓN MULTI-DNIe con separación auditable de ambas identidades.
  if (!esPoliticaAcademica) {
    const causa = !cuentaAutorizadaAcademica
      ? 'cuenta restringida a identidad estricta'
      : !documentoAutorizadoAcademico
        ? 'expediente oficial protegido'
        : 'entorno oficial estricto activo';
    const msg = `TITULAR_CERTIFICADO_NO_COINCIDE_FIRMANTE: rechazado en política institucional (${causa}); el titular del certificado debe coincidir con el funcionario autenticado.`;
    return {
      permitido: false,
      modalidadAplicada: 'INSTITUCIONAL',
      modoFirmaReal: 'DNIE_FISICO_DIRECTO',
      coincideIdentidadDirecta: false,
      cuentaAutorizadaAcademica,
      documentoAutorizadoAcademico,
      mismoTitularCertificadoEnMultiplesFirmas: mismoTitularEnMultiples,
      emisionOficialBloqueada: true,
      leyendaAcademicaDiscreta: null,
      firmanteAuditoriaEtiqueta: titularReal,
      identidadSesion: identidadSesionCompleta,
      identidadCertificado: { ...identidadCertificado, estadoValidacion: 'RECHAZADA_IDENTIDAD' },
      motivoRechazo: msg,
      erroresFiltrados: [...erroresDuros, msg],
    };
  }

  const cargoTxt = sesionFirmante.cargo ? ` (${sesionFirmante.cargo})` : '';
  const etiquetaDual = `${titularReal} (DNI ${identidadCertificado.dniEnmascarado ?? dniCertReal}) · Actuación registrada por ${sesionFirmante.nombre}${cargoTxt}`;
  return {
    permitido: true,
    modalidadAplicada: 'ACADEMICA',
    modoFirmaReal: 'ACADEMICA_MULTI_DNIE_FISICO',
    coincideIdentidadDirecta: false,
    cuentaAutorizadaAcademica: true,
    documentoAutorizadoAcademico: true,
    mismoTitularCertificadoEnMultiplesFirmas: mismoTitularEnMultiples,
    emisionOficialBloqueada: true,
    leyendaAcademicaDiscreta: LEYENDA_ACADEMICA_DISCRETA,
    firmanteAuditoriaEtiqueta: etiquetaDual,
    identidadSesion: identidadSesionCompleta,
    identidadCertificado,
    motivoRechazo: null,
    erroresFiltrados: [],
  };
}
