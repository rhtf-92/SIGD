import { ValidationError } from '../../shared/domain/errors/index.js';
import type { TipoFormularioDinamico } from './solicitudDinamica.repository.js';

export type ModalidadAtencionTupa =
  | 'TRAMITE_CUT'
  | 'SOLICITUD_ACADEMICA'
  | 'SOLICITUD_COMERCIAL'
  | 'PRESENCIAL_DIRECTO'
  | 'NO_HABILITADO'
  | 'USO_INTERNO';

/** Bienes productivos habilitados en flujo comercial digital con verificación previa de stock (`sigd_lab`). */
export const CODIGOS_VENTA_PRODUCTIVA_HABILITADOS: ReadonlySet<string> = new Set([
  'p2-fila-09',
  'p2-fila-10',
  'p3-fila-01',
  'p3-fila-02',
  'p3-fila-03',
  'p3-fila-04',
  'p3-fila-05',
  'p3-fila-06',
  'p3-fila-07',
]);

/** Alias retrocompatible de códigos comerciales habilitados. */
export const CODIGOS_COMERCIALES_PILOTO: ReadonlySet<string> = CODIGOS_VENTA_PRODUCTIVA_HABILITADOS;

export interface ReglasPresentacionTupa {
  modalidadAtencion: ModalidadAtencionTupa;
  habilitadoDigital: boolean;
  permiteSolicitudSinCuenta: boolean;
  canalAtencion: string;
  motivoNoHabilitado: string | null;
  plazoTexto: string;
  plazoDiasNumerico: number | null;
  costoTexto: string;
  montoDefinido: boolean;
  notasTarifa: string | null;
}

const NOTAS_TARIFA_POR_CODIGO: Readonly<Record<string, { costoTexto?: string; notasTarifa?: string }>> = {
  'p1-fila-10': {
    costoTexto: 'Desde S/ 400.00 (tarifas por modalidad)',
    notasTarifa:
      'Tarifas TUPA CEPRETEC 2026 según modalidad/concepto: S/ 400.00, S/ 200.00, S/ 60.00, S/ 50.00, S/ 40.00 y S/ 10.00.',
  },
  'p3-fila-01': {
    notasTarifa: 'Tarifa sujeta a tamaño (S/ 30.00 / S/ 40.00) en centro productivo.',
  },
  'p3-fila-04': {
    notasTarifa: 'Tarifa sujeta a categoría en centro productivo (S/ 50.00 / S/ 55.00).',
  },
  'p3-fila-06': {
    notasTarifa: 'Tarifa por peso/categoría en campo (S/ 25.00 / S/ 15.00 por kg).',
  },
  'p3-fila-07': {
    notasTarifa: 'Tarifa por peso/categoría en campo (S/ 20.00 / S/ 15.00 por kg).',
  },
  'p6-fila-02': {
    notasTarifa: 'Costo referencial registrado: S/ 10.50; sujeto a adecuación al costo real por hoja (Ley N.° 27806).',
  },
};

const MOTIVOS_PENDIENTE_POR_CODIGO: Readonly<Record<string, { plazoTexto: string; motivo: string }>> = {
  'p4-fila-16': {
    plazoTexto: 'Pendiente de homologación reglamentaria',
    motivo:
      'Procedimiento en adecuación reglamentaria para duplicado de título; aún no habilitado para radicación digital en SIGD.',
  },
  'p5-fila-05': {
    plazoTexto: 'Pendiente de homologación reglamentaria',
    motivo:
      'Procedimiento de reincorporación pendiente de formalización reglamentaria y requisitos oficiales; consultar en Secretaría Académica.',
  },
  'p5-fila-08': {
    plazoTexto: 'Pendiente de homologación reglamentaria',
    motivo:
      'Concepto agrupado pendiente de desagregación oficial (constancias de título, estudios o matrícula).',
  },
  'p6-fila-02': {
    plazoTexto: 'Hasta 10 días hábiles (Ley N.° 27806)',
    motivo:
      'Procedimiento sujeto a adecuación de tasa real de reproducción conforme a la Ley N.° 27806 (Acceso a la Información Pública).',
  },
  'p6-fila-03': {
    plazoTexto: 'Pendiente de homologación reglamentaria',
    motivo:
      'Procedimiento agrupado pendiente de formalización de requisitos y flujo de atención en Secretaría Académica.',
  },
};

export function resolverReglasProcedimientoTupa(params: {
  codigoRef: string;
  categoria: string;
  generaExpediente: boolean | null;
  monto: number | string | null | undefined;
  plazoDias: number | null | undefined;
  calificacion?: string | null;
  canalPresentacion?: string | null;
}): ReglasPresentacionTupa {
  const { codigoRef, categoria, generaExpediente, calificacion, canalPresentacion } = params;
  const montoRaw = params.monto;
  const montoNum = montoRaw === null || montoRaw === undefined || montoRaw === '' ? NaN : Number(montoRaw);
  const esGratuitoHomologado = String(calificacion ?? '').toUpperCase().includes('GRATUITO');
  const metaTarifa = NOTAS_TARIFA_POR_CODIGO[codigoRef];

  let montoDefinido = Number.isFinite(montoNum) && (montoNum > 0 || (montoNum === 0 && esGratuitoHomologado));
  let costoTexto: string;
  if (metaTarifa?.costoTexto) {
    costoTexto = metaTarifa.costoTexto;
    montoDefinido = true;
  } else if (Number.isFinite(montoNum) && montoNum > 0) {
    costoTexto = `S/ ${montoNum.toFixed(2)}`;
  } else if (Number.isFinite(montoNum) && montoNum === 0 && esGratuitoHomologado) {
    costoTexto = 'Gratuito (S/ 0.00)';
  } else {
    costoTexto = 'Por determinar / Según tarifa vigente';
    montoDefinido = false;
  }

  const plazoVal = typeof params.plazoDias === 'number' && params.plazoDias > 0 ? params.plazoDias : null;

  if (categoria === 'ACTUACION_INTERNA') {
    return {
      modalidadAtencion: 'USO_INTERNO',
      habilitadoDigital: false,
      permiteSolicitudSinCuenta: false,
      canalAtencion: 'Uso interno institucional (Área Académica / Secretaría Académica)',
      motivoNoHabilitado:
        'Actuación interna de control académico o ceremonia institucional; reservada exclusivamente para personal autorizado en contexto institucional.',
      plazoTexto: 'Conforme a calendario académico institucional',
      plazoDiasNumerico: null,
      costoTexto,
      montoDefinido,
      notasTarifa: metaTarifa?.notasTarifa ?? null,
    };
  }

  if (categoria === 'PROCEDIMIENTO_APROBADO' && generaExpediente === true) {
    return {
      modalidadAtencion: 'TRAMITE_CUT',
      habilitadoDigital: true,
      permiteSolicitudSinCuenta: true,
      canalAtencion: canalPresentacion?.trim() || 'Mesa de Partes Digital y Presencial (con CUT)',
      motivoNoHabilitado: null,
      plazoTexto: plazoVal ? `Hasta ${plazoVal} días hábiles` : 'Según TUPA vigente',
      plazoDiasNumerico: plazoVal,
      costoTexto,
      montoDefinido,
      notasTarifa: metaTarifa?.notasTarifa ?? null,
    };
  }

  if (categoria === 'SERVICIO_ACADEMICO') {
    return {
      modalidadAtencion: 'SOLICITUD_ACADEMICA',
      habilitadoDigital: true,
      permiteSolicitudSinCuenta: true,
      canalAtencion: 'Solicitud digital de servicio académico (SOL) / Registro y Matrícula',
      motivoNoHabilitado: null,
      plazoTexto: 'Conforme a cronograma del periodo lectivo institucional',
      plazoDiasNumerico: null,
      costoTexto,
      montoDefinido,
      notasTarifa: metaTarifa?.notasTarifa ?? null,
    };
  }

  if (categoria === 'SERVICIO_COMERCIAL') {
    return {
      modalidadAtencion: 'SOLICITUD_COMERCIAL',
      habilitadoDigital: true,
      permiteSolicitudSinCuenta: true,
      canalAtencion: 'Solicitud digital de reserva o servicio (SOL) / Centro de Producción y Tesorería',
      motivoNoHabilitado: null,
      plazoTexto: 'Según disponibilidad de infraestructura y cronograma de reserva',
      plazoDiasNumerico: null,
      costoTexto,
      montoDefinido,
      notasTarifa: metaTarifa?.notasTarifa ?? null,
    };
  }

  if (categoria === 'BIEN_PRODUCTIVO') {
    if (CODIGOS_COMERCIALES_PILOTO.has(codigoRef)) {
      const canalArea =
        codigoRef === 'p2-fila-09'
          ? 'Solicitud comercial en línea (SOL) · Manejo Forestal (COORD_MFOR) y Tesorería'
          : 'Solicitud comercial en línea (SOL) · Producción Agropecuaria (COORD_PAGR) y Tesorería';
      return {
        modalidadAtencion: 'SOLICITUD_COMERCIAL',
        habilitadoDigital: true,
        permiteSolicitudSinCuenta: true,
        canalAtencion: canalArea,
        motivoNoHabilitado: null,
        plazoTexto: plazoVal
          ? `Hasta ${plazoVal} días hábiles según disponibilidad`
          : 'Sujeto a confirmación de stock/peso y posterior pago en Tesorería',
        plazoDiasNumerico: plazoVal,
        costoTexto,
        montoDefinido,
        notasTarifa: metaTarifa?.notasTarifa ?? null,
      };
    }

    return {
      modalidadAtencion: 'PRESENCIAL_DIRECTO',
      habilitadoDigital: false,
      permiteSolicitudSinCuenta: false,
      canalAtencion: 'Atención presencial en Caja y Centro de Producción Agropecuaria',
      motivoNoHabilitado:
        'Venta directa de bienes del centro productivo sujeta a pesaje, disponibilidad de stock y pago presencial en caja.',
      plazoTexto: 'Entrega inmediata según pesaje y stock disponible en granja/campo',
      plazoDiasNumerico: null,
      costoTexto,
      montoDefinido,
      notasTarifa: metaTarifa?.notasTarifa ?? null,
    };
  }

  if (categoria === 'OTRO_NO_RADICABLE') {
    return {
      modalidadAtencion: 'PRESENCIAL_DIRECTO',
      habilitadoDigital: false,
      permiteSolicitudSinCuenta: false,
      canalAtencion: 'Atención presencial en Tesorería / Caja / Almacén institucional',
      motivoNoHabilitado:
        'Derecho de pago directo, especie valorada o penalidad en caja; no requiere expediente ni solicitud digital previa.',
      plazoTexto: 'Inmediato con comprobante de pago en caja',
      plazoDiasNumerico: null,
      costoTexto,
      montoDefinido,
      notasTarifa: metaTarifa?.notasTarifa ?? null,
    };
  }

  // PROCEDIMIENTO_PENDIENTE u otros no radicables pendientes
  const pendienteInfo = MOTIVOS_PENDIENTE_POR_CODIGO[codigoRef];
  return {
    modalidadAtencion: 'NO_HABILITADO',
    habilitadoDigital: false,
    permiteSolicitudSinCuenta: false,
    canalAtencion: 'No habilitado para inicio en línea (requiere validación reglamentaria)',
    motivoNoHabilitado:
      pendienteInfo?.motivo ??
      'Procedimiento administrativo identificado en TUPA pendiente de homologación reglamentaria en el SIGD.',
    plazoTexto: pendienteInfo?.plazoTexto ?? 'Pendiente de homologación reglamentaria',
    plazoDiasNumerico: codigoRef === 'p6-fila-02' ? 10 : null,
    costoTexto,
    montoDefinido,
    notasTarifa: metaTarifa?.notasTarifa ?? null,
  };
}

/**
 * Valida coherencia básica de campos específicos enviados en una solicitud dinámica,
 * sin bloquear campos opcionales omitidos por compatibilidad con integraciones compactas.
 */
export function validarDatosEspecificosSolicitudDinamica(params: {
  codigoTupa: string;
  tipoFormulario: TipoFormularioDinamico;
  datos: Record<string, unknown>;
}): void {
  const { codigoTupa, tipoFormulario, datos } = params;

  if (tipoFormulario === 'VENTA_BIEN') {
    const cantidad = Number(datos.cantidad ?? 1);
    if (!Number.isFinite(cantidad) || cantidad <= 0) {
      throw new ValidationError({
        message: 'Cantidad inválida.',
        invalidParams: [{ name: 'cantidad', reason: 'Para venta de bienes la cantidad debe ser mayor a cero.' }],
      });
    }
  }

  if (tipoFormulario === 'ALQUILER') {
    const periodos = Number(datos.cantidadPeriodos ?? 1);
    if (!Number.isFinite(periodos) || periodos <= 0) {
      throw new ValidationError({
        message: 'Periodos de alquiler inválidos.',
        invalidParams: [
          { name: 'cantidadPeriodos', reason: 'Para alquileres la cantidad de periodos debe ser mayor a cero.' },
        ],
      });
    }
    if (datos.horaInicio && datos.horaFin) {
      const hIni = String(datos.horaInicio).trim();
      const hFin = String(datos.horaFin).trim();
      if (hIni >= hFin && /^\d{2}:\d{2}/.test(hIni) && /^\d{2}:\d{2}/.test(hFin)) {
        throw new ValidationError({
          message: 'Rango de horario inválido.',
          invalidParams: [{ name: 'horaInicio', reason: 'La hora de inicio debe ser anterior a la hora de finalización.' }],
        });
      }
    }
    if (datos.fechaUso && datos.fechaFinUso) {
      const fIni = String(datos.fechaUso).trim();
      const fFin = String(datos.fechaFinUso).trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(fIni) && /^\d{4}-\d{2}-\d{2}$/.test(fFin) && fFin < fIni) {
        throw new ValidationError({
          message: 'Rango de fechas inválido.',
          invalidParams: [
            { name: 'fechaFinUso', reason: 'La fecha de finalización no puede ser anterior a la fecha de inicio.' },
          ],
        });
      }
    }
    if (datos.aforoEstimado !== undefined && datos.aforoEstimado !== '') {
      const aforo = Number(datos.aforoEstimado);
      if (!Number.isFinite(aforo) || aforo <= 0) {
        throw new ValidationError({
          message: 'Aforo estimado inválido.',
          invalidParams: [{ name: 'aforoEstimado', reason: 'El aforo estimado debe ser un número entero positivo.' }],
        });
      }
    }
  }

  if (tipoFormulario === 'ACADEMICO') {
    const esIdiomas = ['p1-fila-07', 'p1-fila-08', 'p1-fila-09'].includes(codigoTupa);
    if (esIdiomas && datos.idioma !== undefined && String(datos.idioma).trim() !== '') {
      const idiomaNorm = String(datos.idioma).trim().toUpperCase();
      const permitidos = codigoTupa === 'p1-fila-09' ? ['INGLES', 'PORTUGUES'] : ['INGLES', 'PORTUGUES', 'JAPONES'];
      if (!permitidos.includes(idiomaNorm)) {
        throw new ValidationError({
          message: 'Idioma no válido para el procedimiento seleccionado.',
          invalidParams: [
            { name: 'idioma', reason: `Idiomas habilitados para ${codigoTupa}: ${permitidos.join(', ')}.` },
          ],
        });
      }
    }
  }
}
