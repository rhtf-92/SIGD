import { createHash } from 'node:crypto';

/**
 * Propuesta de texto versionado de Declaración Jurada de Veracidad para el FUT automático.
 * NOTA INSTITUCIONAL: Marcada explícitamente con esTextoOficialAprobado = false hasta
 * ratificación formal por el IESTP Público «Suiza».
 */
export const DECLARACION_VERACIDAD_VERSION = 'VERACIDAD-IESTP-SUIZA-2026-V1-PROPUESTA';
export const DECLARACION_VERACIDAD_ES_OFICIAL = false;
export const DECLARACION_VERACIDAD_TITULO =
  'DECLARACIÓN JURADA DE VERACIDAD DE LA INFORMACIÓN Y DOCUMENTACIÓN PRESENTADA';

export const DECLARACION_VERACIDAD_TEXTO_COMPLETO = [
  'Declaro bajo juramento que los datos personales, de contacto, académicos y particulares del procedimiento consignados en el presente Formulario Único de Trámite (FUT), así como todos los documentos y anexos adjuntos, responden estrictamente a la verdad de los hechos que se afirman.',
  'Manifiesto conocer que la presente solicitud queda sujeta al principio de presunción de veracidad y a la facultad de fiscalización posterior del Instituto de Educación Superior Tecnológico Público "Suiza", conforme a los artículos IV numeral 1.7, 34 y 51 del Texto Único Ordenado de la Ley N.° 27444, Ley del Procedimiento Administrativo General.',
  'En caso de comprobarse fraude o falsedad en la declaración, información o documentación presentada, asumo la responsabilidad administrativa, civil y penal correspondiente (incluyendo la nulidad del acto administrativo y las sanciones previstas en los artículos 411 y 427 del Código Penal).',
  'Autorizo el uso del correo electrónico consignado para la remisión del presente FUT y de las comunicaciones vinculadas al estado de mi trámite, sin necesidad de crear una cuenta institucional cuando la solicitud sea presentada por canal externo.',
].join('\n\n');

export const DECLARACION_VERACIDAD_NOTA_REVISION =
  'Propuesta técnica de texto de declaración de veracidad basada en el TUO de la Ley N.° 27444, sujeta a revisión y aprobación formal del IESTP Público "Suiza".';

export const DECLARACION_VERACIDAD_TEXTO_SHA256 = createHash('sha256')
  .update(DECLARACION_VERACIDAD_TEXTO_COMPLETO, 'utf8')
  .digest('hex');

export interface DeclaracionVeracidadCatalogoDTO {
  version: string;
  esTextoOficialAprobado: boolean;
  titulo: string;
  textoCompleto: string;
  textoSha256: string;
  notaInstitucional: string;
}

export function obtenerDeclaracionVeracidadVigente(): DeclaracionVeracidadCatalogoDTO {
  return {
    version: DECLARACION_VERACIDAD_VERSION,
    esTextoOficialAprobado: DECLARACION_VERACIDAD_ES_OFICIAL,
    titulo: DECLARACION_VERACIDAD_TITULO,
    textoCompleto: DECLARACION_VERACIDAD_TEXTO_COMPLETO,
    textoSha256: DECLARACION_VERACIDAD_TEXTO_SHA256,
    notaInstitucional: DECLARACION_VERACIDAD_NOTA_REVISION,
  };
}
