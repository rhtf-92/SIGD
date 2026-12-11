import { ValidationError } from '../../shared/domain/errors/index.js';

export type CodigoTipoDocumentoRegla = 'MEM' | 'INF' | 'OFI' | 'PROV' | 'REQ_INT' | 'CONST' | 'RES';

export interface ReglaRespuestaDocumental {
  tipoOrigen: CodigoTipoDocumentoRegla;
  tiposPermitidos: string[];
  tipoRecomendado: string;
  tituloRegla: string;
  descripcionRegla: string;
  prefijoAsunto: string;
  plantillaCuerpo: string;
}

const REGLAS_RESPUESTA: Record<CodigoTipoDocumentoRegla, ReglaRespuestaDocumental> = {
  MEM: {
    tipoOrigen: 'MEM',
    tiposPermitidos: ['INF', 'MEM'],
    tipoRecomendado: 'INF',
    tituloRegla: 'Respuesta formal a Memorando Institucional',
    descripcionRegla:
      'Un Memorando se responde con un Informe de atención/cumplimiento o con un Memorando de respuesta referenciado.',
    prefijoAsunto: 'Atención a',
    plantillaCuerpo:
      'I. ANTECEDENTES:\nEn atención al documento de la referencia, se informa lo siguiente.\n\nII. ANÁLISIS Y ACCIONES EJECUTADAS:\nDetallar las verificaciones realizadas y acciones concretas ejecutadas.\n\nIII. CONCLUSIONES:\nSe deja constancia del cumplimiento conforme.',
  },
  INF: {
    tipoOrigen: 'INF',
    tiposPermitidos: ['PROV', 'MEM', 'RES'],
    tipoRecomendado: 'PROV',
    tituloRegla: 'Disposición o resolución sobre Informe',
    descripcionRegla:
      'Un Informe técnico se atiende mediante Proveído de disposición, Memorando o Resolución.',
    prefijoAsunto: 'Disposición sobre',
    plantillaCuerpo:
      'Visto el informe técnico de la referencia, dispóngase su atención, ejecución y registro institucional conforme a lo evaluado.',
  },
  OFI: {
    tipoOrigen: 'OFI',
    tiposPermitidos: ['OFI', 'INF'],
    tipoRecomendado: 'OFI',
    tituloRegla: 'Respuesta formal a Oficio',
    descripcionRegla:
      'Un Oficio se responde mediante Oficio de respuesta o Informe técnico de sustento.',
    prefijoAsunto: 'Respuesta a',
    plantillaCuerpo:
      'Tengo el agrado de dirigirme a usted en atención al documento de la referencia, a fin de remitir la respuesta institucional correspondiente.',
  },
  PROV: {
    tipoOrigen: 'PROV',
    tiposPermitidos: ['INF', 'MEM'],
    tipoRecomendado: 'INF',
    tituloRegla: 'Cumplimiento de Proveído Institucional',
    descripcionRegla:
      'Un Proveído se cumple mediante Informe de atención o Memorando.',
    prefijoAsunto: 'Cumplimiento de',
    plantillaCuerpo:
      'I. ANTECEDENTES:\nEn cumplimiento a lo dispuesto en el proveído de la referencia.\n\nII. RESULTADO:\nDescribir las acciones ejecutadas.\n\nIII. CONCLUSIÓN:\nTrámite atendido conforme.',
  },
  REQ_INT: {
    tipoOrigen: 'REQ_INT',
    tiposPermitidos: ['INF', 'PROV'],
    tipoRecomendado: 'INF',
    tituloRegla: 'Atención de Requerimiento Interno',
    descripcionRegla:
      'Un Requerimiento Interno se atiende con Informe/Acta de Abastecimiento o Proveído de despacho.',
    prefijoAsunto: 'Atención de requerimiento',
    plantillaCuerpo:
      'I. VERIFICACIÓN DE STOCK Y DISPONIBILIDAD:\nSe verificó la disponibilidad del bien o servicio solicitado en la Unidad de Abastecimiento.\n\nII. ENTREGA Y CONFORMIDAD:\nDetalle de la entrega y cierre del requerimiento.',
  },
  CONST: {
    tipoOrigen: 'CONST',
    tiposPermitidos: ['INF', 'MEM'],
    tipoRecomendado: 'INF',
    tituloRegla: 'Actuación posterior sobre Constancia',
    descripcionRegla:
      'Una Constancia se complementa o observa mediante Informe de verificación o Memorando.',
    prefijoAsunto: 'Verificación sobre',
    plantillaCuerpo:
      'I. ANTECEDENTES:\nRespecto a la constancia emitida en la referencia.\n\nII. CONCLUSIÓN:\nObservaciones o validación registrada conforme.',
  },
  RES: {
    tipoOrigen: 'RES',
    tiposPermitidos: ['INF', 'MEM'],
    tipoRecomendado: 'MEM',
    tituloRegla: 'Ejecución de Resolución Institucional',
    descripcionRegla:
      'Una Resolución se ejecuta o comunica internamente mediante Memorando o Informe de cumplimiento.',
    prefijoAsunto: 'Ejecución de',
    plantillaCuerpo:
      'En cumplimiento de lo dispuesto en la Resolución de la referencia, comuníquese y ejecútense las acciones administrativas correspondientes.',
  },
};

export function listarReglasRespuestaDocumental(): ReglaRespuestaDocumental[] {
  return Object.values(REGLAS_RESPUESTA);
}

export function obtenerReglaRespuestaDocumental(tipoOrigen: string): ReglaRespuestaDocumental {
  const code = tipoOrigen.trim().toUpperCase() as CodigoTipoDocumentoRegla;
  const regla = REGLAS_RESPUESTA[code];
  if (regla) return regla;
  return {
    tipoOrigen: 'MEM',
    tiposPermitidos: ['INF', 'MEM', 'PROV'],
    tipoRecomendado: 'INF',
    tituloRegla: `Respuesta formal a ${code}`,
    descripcionRegla: 'Debe responder con un documento tipificado referenciando el documento origen.',
    prefijoAsunto: 'Atención a',
    plantillaCuerpo:
      'I. ANTECEDENTES:\nEn atención al documento de la referencia.\n\nII. ANÁLISIS Y CONCLUSIÓN:\nSe deja constancia de la atención correspondiente.',
  };
}

export function validarRespuestaDocumental(tipoOrigen: string, tipoRespuesta: string): ReglaRespuestaDocumental {
  const regla = obtenerReglaRespuestaDocumental(tipoOrigen);
  const respCode = tipoRespuesta.trim().toUpperCase();
  if (!regla.tiposPermitidos.includes(respCode)) {
    throw new ValidationError({
      message: `No se permite responder a un documento ${tipoOrigen.toUpperCase()} con ${respCode}. ${regla.descripcionRegla}`,
      invalidParams: [
        {
          name: 'tipo_documental_codigo',
          reason: 'TIPO_RESPUESTA_NO_PERMITIDO',
        },
      ],
    });
  }
  return regla;
}
