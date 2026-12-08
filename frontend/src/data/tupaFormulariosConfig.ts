import {
  TUPA_SUIZA_2026_COMPLETO,
  type ItemTupaOficial,
} from './tupaSuiza2026CatalogoCompleto';
import type {
  TupaFormDefinition,
  TipoFormularioTupa,
  CampoEspecialConfig,
  ModalidadAtencionTupa,
} from '../types/tupaFormulario.types';

const MOTIVOS_PENDIENTE: Readonly<Record<string, string>> = {
  'p4-fila-16': 'Procedimiento en adecuación reglamentaria para duplicado de título; aún no habilitado para radicación digital en SIGD.',
  'p5-fila-05': 'Procedimiento de reincorporación pendiente de formalización reglamentaria y requisitos oficiales; consultar en Secretaría Académica.',
  'p5-fila-08': 'Concepto agrupado pendiente de desagregación oficial (constancias de título, estudios o matrícula).',
  'p6-fila-02': 'Procedimiento sujeto a adecuación del costo real de reproducción por hoja conforme a la Ley N.° 27806.',
  'p6-fila-03': 'Procedimiento agrupado pendiente de formalización de requisitos y flujo de atención en Secretaría Académica.',
};

const NOTAS_TARIFA: Readonly<Record<string, { texto?: string; nota: string }>> = {
  'p1-fila-10': {
    texto: 'Desde S/ 400.00 (tarifas por modalidad)',
    nota: 'Tarifas TUPA CEPRETEC 2026: S/ 400.00, S/ 200.00, S/ 60.00, S/ 50.00, S/ 40.00 y S/ 10.00 según modalidad.',
  },
  'p3-fila-01': { nota: 'Tarifa sujeta a tamaño (S/ 30.00 / S/ 40.00) en centro productivo.' },
  'p3-fila-04': { nota: 'Tarifa sujeta a categoría (S/ 50.00 / S/ 55.00) en centro productivo.' },
  'p3-fila-06': { nota: 'Tarifa por peso/categoría (S/ 25.00 / S/ 15.00 por kg).' },
  'p3-fila-07': { nota: 'Tarifa por peso/categoría (S/ 20.00 / S/ 15.00 por kg).' },
  'p6-fila-02': { nota: 'Monto referencial S/ 10.50; sujeto a adecuación al costo por hoja (Ley N.° 27806).' },
};

const CAMPOS_EVALUACION_ACADEMICA: CampoEspecialConfig[] = [
  {
    nombre: 'programaEstudios',
    etiqueta: 'Programa de Estudios (Carrera)',
    tipo: 'select',
    obligatorio: true,
    opciones: [
      'Desarrollo de Sistemas de Información',
      'Contabilidad',
      'Enfermería Técnica',
      'Mecánica Automotriz',
      'Electricidad Industrial',
      'Producción Agropecuaria',
      'Guía Oficial de Turismo',
      'Construcción Civil',
    ],
  },
  { nombre: 'periodoSemestre', etiqueta: 'Semestre / Periodo Lectivo', tipo: 'text', obligatorio: true, placeholder: 'Ej. 2026-I / IV Semestre' },
  { nombre: 'unidadDidactica', etiqueta: 'Unidad Didáctica / Curso o Módulo', tipo: 'text', obligatorio: true, placeholder: 'Nombre exacto de la unidad didáctica a evaluar' },
  { nombre: 'docenteResponsable', etiqueta: 'Docente / Jefe de Área Académica (si conoce)', tipo: 'text', obligatorio: false },
  { nombre: 'codigoEstudiante', etiqueta: 'Código de Estudiante', tipo: 'text', obligatorio: false, placeholder: 'Ej. EST-2024-0192' },
  { nombre: 'observacionesAcademicas', etiqueta: 'Observaciones adicionales', tipo: 'textarea', obligatorio: false },
];

const CAMPOS_POR_PROCEDIMIENTO: Readonly<Record<string, CampoEspecialConfig[]>> = {
  'p1-fila-07': [
    { nombre: 'idioma', etiqueta: 'Idioma a cursar', tipo: 'select', obligatorio: true, opciones: ['INGLES', 'PORTUGUES', 'JAPONES'] },
    { nombre: 'nivel', etiqueta: 'Nivel / Ciclo', tipo: 'select', obligatorio: true, opciones: ['Básico (4 meses)', 'Intermedio', 'Avanzado'] },
    { nombre: 'turnoPreferido', etiqueta: 'Turno / Horario preferido', tipo: 'select', obligatorio: true, opciones: ['Mañana', 'Tarde', 'Noche / Sábados'] },
    { nombre: 'programaEstudios', etiqueta: 'Programa de estudios actual', tipo: 'text', obligatorio: true, placeholder: 'Ej. Desarrollo de Sistemas de Información' },
    { nombre: 'codigoEstudiante', etiqueta: 'Código de estudiante IESTP Suiza', tipo: 'text', obligatorio: false, placeholder: 'Ej. EST-2026-0142' },
    { nombre: 'observacionesAcademicas', etiqueta: 'Observaciones / Consulta de horario', tipo: 'textarea', obligatorio: false },
  ],
  'p1-fila-08': [
    { nombre: 'idioma', etiqueta: 'Idioma a cursar', tipo: 'select', obligatorio: true, opciones: ['INGLES', 'PORTUGUES', 'JAPONES'] },
    { nombre: 'nivel', etiqueta: 'Nivel', tipo: 'select', obligatorio: true, opciones: ['Básico (4 meses)', 'Intermedio', 'Avanzado'] },
    { nombre: 'turnoPreferido', etiqueta: 'Turno / Horario preferido', tipo: 'select', obligatorio: true, opciones: ['Mañana', 'Tarde', 'Noche / Sábados'] },
    { nombre: 'modalidadParticipante', etiqueta: 'Condición del participante', tipo: 'select', obligatorio: true, opciones: ['Público externo', 'Egresado', 'Estudiante de otra institución'] },
    { nombre: 'observacionesAcademicas', etiqueta: 'Observaciones / Consulta de horario', tipo: 'textarea', obligatorio: false },
  ],
  'p1-fila-09': [
    { nombre: 'idioma', etiqueta: 'Idioma a rendir', tipo: 'select', obligatorio: true, opciones: ['INGLES', 'PORTUGUES'] },
    { nombre: 'programaEstudios', etiqueta: 'Programa de estudios', tipo: 'text', obligatorio: true, placeholder: 'Ej. Contabilidad' },
    { nombre: 'fechaTentativaExamen', etiqueta: 'Fecha tentativa solicitada', tipo: 'date', obligatorio: false },
    { nombre: 'codigoEstudiante', etiqueta: 'Código de estudiante o promoción', tipo: 'text', obligatorio: false },
  ],
  'p1-fila-10': [
    { nombre: 'modalidadCepretec', etiqueta: 'Modalidad / Concepto CEPRETEC 2026', tipo: 'select', obligatorio: true, opciones: ['Ciclo Regular (S/ 400.00)', 'Ciclo Intensivo / Especial (S/ 200.00)', 'Derecho de Evaluación / Trámite (S/ 60.00 - S/ 10.00)'] },
    { nombre: 'programaDestino', etiqueta: 'Programa profesional al que postula', tipo: 'select', obligatorio: true, opciones: ['Desarrollo de Sistemas de Información', 'Contabilidad', 'Enfermería Técnica', 'Mecánica Automotriz', 'Electricidad Industrial', 'Producción Agropecuaria', 'Guía Oficial de Turismo', 'Construcción Civil'] },
    { nombre: 'turnoPreferido', etiqueta: 'Turno de preparación', tipo: 'select', obligatorio: true, opciones: ['Mañana', 'Tarde'] },
    { nombre: 'colegioProcedencia', etiqueta: 'Institución educativa de procedencia', tipo: 'text', obligatorio: false },
  ],
  'p5-fila-01': [
    { nombre: 'programaEstudios', etiqueta: 'Programa de estudios', tipo: 'select', obligatorio: true, opciones: ['Desarrollo de Sistemas de Información', 'Contabilidad', 'Enfermería Técnica', 'Mecánica Automotriz', 'Electricidad Industrial', 'Producción Agropecuaria', 'Guía Oficial de Turismo', 'Construcción Civil'] },
    { nombre: 'periodoSemestre', etiqueta: 'Semestre / Periodo lectivo', tipo: 'text', obligatorio: true, placeholder: 'Ej. 2026-I / III Semestre' },
    { nombre: 'turnoMatricula', etiqueta: 'Turno', tipo: 'select', obligatorio: true, opciones: ['Diurno', 'Nocturno'] },
    { nombre: 'tipoMatricula', etiqueta: 'Tipo de matrícula', tipo: 'select', obligatorio: true, opciones: ['Regular', 'Extemporánea', 'Ingresante'] },
    { nombre: 'codigoEstudiante', etiqueta: 'Código de estudiante', tipo: 'text', obligatorio: false },
  ],
  'p5-fila-02': [
    { nombre: 'modalidadAdmision', etiqueta: 'Modalidad de admisión', tipo: 'select', obligatorio: true, opciones: ['Examen Ordinario', 'Exonerado / Primeros Puestos', 'CEPRETEC', 'Deportista Calificado / Otros'] },
    { nombre: 'programaPostula', etiqueta: 'Programa de estudios al que postula', tipo: 'select', obligatorio: true, opciones: ['Desarrollo de Sistemas de Información', 'Contabilidad', 'Enfermería Técnica', 'Mecánica Automotriz', 'Electricidad Industrial', 'Producción Agropecuaria', 'Guía Oficial de Turismo', 'Construcción Civil'] },
    { nombre: 'anioEgresoSecundaria', etiqueta: 'Año de egreso de educación secundaria', tipo: 'number', obligatorio: true, placeholder: '2025' },
  ],
  'p5-fila-04': [
    { nombre: 'programaPostula', etiqueta: 'Programa de estudios al que postula', tipo: 'select', obligatorio: true, opciones: ['Desarrollo de Sistemas de Información', 'Contabilidad', 'Enfermería Técnica', 'Mecánica Automotriz', 'Electricidad Industrial', 'Producción Agropecuaria', 'Guía Oficial de Turismo', 'Construcción Civil'] },
    { nombre: 'tituloProcedencia', etiqueta: 'Título profesional técnico / universitario previo', tipo: 'text', obligatorio: true, placeholder: 'Denominación del título obtenido' },
    { nombre: 'institucionProcedencia', etiqueta: 'Institución de procedencia', tipo: 'text', obligatorio: true },
  ],
  'p4-fila-03': CAMPOS_EVALUACION_ACADEMICA,
  'p4-fila-04': CAMPOS_EVALUACION_ACADEMICA,
  'p5-fila-12': CAMPOS_EVALUACION_ACADEMICA,
  'p5-fila-13': CAMPOS_EVALUACION_ACADEMICA,
  'p5-fila-14': CAMPOS_EVALUACION_ACADEMICA,
  'p5-fila-15': CAMPOS_EVALUACION_ACADEMICA,
  'p5-fila-16': CAMPOS_EVALUACION_ACADEMICA,
  'p5-fila-17': CAMPOS_EVALUACION_ACADEMICA,
  'p6-fila-05': CAMPOS_EVALUACION_ACADEMICA,
  'p6-fila-06': CAMPOS_EVALUACION_ACADEMICA,
  'p2-fila-08': [
    { nombre: 'fechaEvento', etiqueta: 'Fecha de actividad comercial', tipo: 'date', obligatorio: true },
    { nombre: 'cantidadPeriodos', etiqueta: 'Cantidad de días solicitados', tipo: 'number', obligatorio: true, valorPorDefecto: 1 },
    { nombre: 'giroComercial', etiqueta: 'Rubro o productos a expender', tipo: 'text', obligatorio: true, placeholder: 'Ej. Venta de útiles escolares / refrigerios autorizados' },
    { nombre: 'zonaSolicitada', etiqueta: 'Zona o ubicación solicitada', tipo: 'text', obligatorio: false, placeholder: 'Patio externo / Zona autorizada' },
  ],
  'p3-fila-01': [
    {
      nombre: 'varianteCodigo',
      etiqueta: 'Tamaño / Categoría (Tarifa Oficial)',
      tipo: 'select',
      obligatorio: true,
      opciones: ['HEMBRAS', 'MACHOS'],
      valorPorDefecto: 'HEMBRAS',
      ayuda: 'HEMBRAS: S/ 30.00 c/u · MACHOS: S/ 40.00 c/u (TUPA Suiza 2026).',
    },
    {
      nombre: 'cantidad',
      etiqueta: 'Cantidad solicitada (Unidades)',
      tipo: 'number',
      obligatorio: true,
      valorPorDefecto: 1,
      ayuda: 'Sujeta a confirmación manual de disponibilidad por Coordinación de Producción Agropecuaria.',
    },
    {
      nombre: 'telefonoContacto',
      etiqueta: 'Teléfono de contacto',
      tipo: 'text',
      obligatorio: true,
      placeholder: 'Ej. 961123456',
    },
    {
      nombre: 'preferenciaRetiro',
      etiqueta: 'Preferencia de retiro (opcional)',
      tipo: 'text',
      obligatorio: false,
      placeholder: 'Ej. Mañana 9:00 AM',
    },
    {
      nombre: 'observacionesComerciales',
      etiqueta: 'Indicaciones o detalle del pedido',
      tipo: 'textarea',
      obligatorio: false,
    },
  ],
  'p2-fila-09': [
    {
      nombre: 'cantidad',
      etiqueta: 'Cantidad solicitada (Cientos)',
      tipo: 'number',
      obligatorio: true,
      valorPorDefecto: 1,
      ayuda: 'Tarifa oficial: S/ 15.00 por Ciento. Sujeta a confirmación de disponibilidad por Coordinación Forestal.',
    },
    {
      nombre: 'telefonoContacto',
      etiqueta: 'Teléfono de contacto',
      tipo: 'text',
      obligatorio: true,
      placeholder: 'Ej. 961123456',
    },
    {
      nombre: 'preferenciaRetiro',
      etiqueta: 'Preferencia de retiro (opcional)',
      tipo: 'text',
      obligatorio: false,
      placeholder: 'Ej. Tarde 2:30 PM',
    },
    {
      nombre: 'observacionesComerciales',
      etiqueta: 'Indicaciones o detalle del pedido',
      tipo: 'textarea',
      obligatorio: false,
    },
  ],
  'p2-fila-10': [
    { nombre: 'cantidad', etiqueta: 'Cantidad solicitada (Unidades)', tipo: 'number', obligatorio: true, valorPorDefecto: 1, ayuda: 'Tarifa oficial: S/ 15.00 c/u. Sujeta a verificación de stock por Producción Agropecuaria.' },
    { nombre: 'telefonoContacto', etiqueta: 'Teléfono de contacto', tipo: 'text', obligatorio: true, placeholder: 'Ej. 961123456' },
    { nombre: 'observacionesComerciales', etiqueta: 'Indicaciones del pedido', tipo: 'textarea', obligatorio: false },
  ],
  'p3-fila-02': [
    { nombre: 'cantidad', etiqueta: 'Cantidad solicitada (Unidades)', tipo: 'number', obligatorio: true, valorPorDefecto: 1, ayuda: 'Tarifa oficial: S/ 15.00 c/u. Sujeta a stock en Producción Agropecuaria.' },
    { nombre: 'telefonoContacto', etiqueta: 'Teléfono de contacto', tipo: 'text', obligatorio: true, placeholder: 'Ej. 961123456' },
    { nombre: 'observacionesComerciales', etiqueta: 'Indicaciones del pedido', tipo: 'textarea', obligatorio: false },
  ],
  'p3-fila-03': [
    { nombre: 'cantidad', etiqueta: 'Cantidad solicitada (Unidades)', tipo: 'number', obligatorio: true, valorPorDefecto: 1, ayuda: 'Tarifa oficial: S/ 40.00 c/u. Sujeta a stock en Producción Agropecuaria.' },
    { nombre: 'telefonoContacto', etiqueta: 'Teléfono de contacto', tipo: 'text', obligatorio: true, placeholder: 'Ej. 961123456' },
    { nombre: 'observacionesComerciales', etiqueta: 'Indicaciones del pedido', tipo: 'textarea', obligatorio: false },
  ],
  'p3-fila-04': [
    { nombre: 'varianteCodigo', etiqueta: 'Categoría / tarifa TUPA', tipo: 'select', obligatorio: true, opciones: ['ESTANDAR_50', 'ESPECIAL_55'], ayuda: 'ESTANDAR_50: S/ 50.00 · ESPECIAL_55: S/ 55.00.' },
    { nombre: 'cantidad', etiqueta: 'Cantidad solicitada (Unidades)', tipo: 'number', obligatorio: true, valorPorDefecto: 1 },
    { nombre: 'telefonoContacto', etiqueta: 'Teléfono de contacto', tipo: 'text', obligatorio: true, placeholder: 'Ej. 961123456' },
    { nombre: 'observacionesComerciales', etiqueta: 'Indicaciones del pedido', tipo: 'textarea', obligatorio: false },
  ],
  'p3-fila-05': [
    { nombre: 'cantidad', etiqueta: 'Peso estimado / solicitado (Kg)', tipo: 'number', obligatorio: true, valorPorDefecto: 10, ayuda: 'Tarifa oficial: S/ 20.00 por Kg sujeto a pesaje real en granja.' },
    { nombre: 'telefonoContacto', etiqueta: 'Teléfono de contacto', tipo: 'text', obligatorio: true, placeholder: 'Ej. 961123456' },
    { nombre: 'observacionesComerciales', etiqueta: 'Indicaciones de corte o retiro', tipo: 'textarea', obligatorio: false },
  ],
  'p3-fila-06': [
    { nombre: 'varianteCodigo', etiqueta: 'Modalidad de venta porcina', tipo: 'select', obligatorio: true, opciones: ['REPRODUCTOR', 'CARNE'], ayuda: 'REPRODUCTOR: S/ 25.00/Kg · CARNE: S/ 15.00/Kg.' },
    { nombre: 'cantidad', etiqueta: 'Peso estimado / solicitado (Kg)', tipo: 'number', obligatorio: true, valorPorDefecto: 25 },
    { nombre: 'telefonoContacto', etiqueta: 'Teléfono de contacto', tipo: 'text', obligatorio: true, placeholder: 'Ej. 961123456' },
    { nombre: 'observacionesComerciales', etiqueta: 'Observaciones del pedido', tipo: 'textarea', obligatorio: false },
  ],
  'p3-fila-07': [
    { nombre: 'varianteCodigo', etiqueta: 'Modalidad de venta vacuna', tipo: 'select', obligatorio: true, opciones: ['CARCASA', 'EN_PIE'], ayuda: 'CARCASA: S/ 20.00/Kg · EN_PIE: S/ 15.00/Kg.' },
    { nombre: 'cantidad', etiqueta: 'Peso estimado / solicitado (Kg)', tipo: 'number', obligatorio: true, valorPorDefecto: 100 },
    { nombre: 'telefonoContacto', etiqueta: 'Teléfono de contacto', tipo: 'text', obligatorio: true, placeholder: 'Ej. 961123456' },
    { nombre: 'observacionesComerciales', etiqueta: 'Observaciones del pedido', tipo: 'textarea', obligatorio: false },
  ],
  'p3-fila-08': [
    { nombre: 'fechaEvento', etiqueta: 'Fecha tentativa de atención', tipo: 'date', obligatorio: true },
    { nombre: 'especieRaza', etiqueta: 'Especie / Raza solicitada', tipo: 'text', obligatorio: true, placeholder: 'Ej. Vacuno / Porcino - Centro de Producción' },
    { nombre: 'cantidad', etiqueta: 'Cantidad de servicios', tipo: 'number', obligatorio: true, valorPorDefecto: 1 },
    { nombre: 'ubicacionSolicitante', etiqueta: 'Localidad o fundo de destino', tipo: 'text', obligatorio: true },
    { nombre: 'detalleServicio', etiqueta: 'Detalle adicional del servicio', tipo: 'textarea', obligatorio: false },
  ],
};

function extraerPrecioNumerico(montoStr: string): number {
  if (!montoStr || montoStr.toLowerCase().includes('gratuito')) return 0.0;
  const match = montoStr.match(/S\/\s*([0-9]+(?:\.[0-9]+)?)/i);
  if (match) {
    return parseFloat(match[1]);
  }
  const matchNum = montoStr.match(/([0-9]+(?:\.[0-9]+)?)/);
  if (matchNum) {
    return parseFloat(matchNum[1]);
  }
  return 0.0;
}

function deducirUnidadCobro(denominacion: string, _monto: string): string {
  const d = denominacion.toLowerCase();
  if (d.includes('ciento')) return 'Ciento';
  if (d.includes('kilo') || d.includes('kg')) return 'Kilogramo';
  if (d.includes('hora')) return 'Hora';
  if (d.includes('día') || d.includes('dia')) return 'Día';
  if (d.includes('pato') || d.includes('porcino') || d.includes('cuy') || d.includes('lechón') || d.includes('pollo'))
    return 'Unidad';
  if (d.includes('vacuno') || d.includes('toro') || d.includes('vaca')) return 'Ejemplar';
  if (d.includes('alquiler')) return 'Jornada / Periodo';
  if (d.includes('por cada módulo') || d.includes('módulo')) return 'Módulo';
  if (d.includes('semestre')) return 'Semestre';
  return 'Trámite';
}

function deducirTipoFormulario(item: ItemTupaOficial): TipoFormularioTupa {
  if (item.categoria === 'BIEN_PRODUCTIVO') return 'VENTA_BIEN';
  if (item.categoria === 'ACTUACION_INTERNA') return 'ACTUACION_INTERNA';
  if (item.categoria === 'SERVICIO_ACADEMICO') return 'ACADEMICO';
  if (item.categoria === 'SERVICIO_COMERCIAL') {
    if (item.denominacion.toLowerCase().includes('alquiler')) return 'ALQUILER';
    return 'SERVICIO';
  }
  if (item.categoria === 'PROCEDIMIENTO_APROBADO' || item.categoria === 'PROCEDIMIENTO_PENDIENTE') {
    return 'DOCUMENTARIO';
  }
  return 'OTRO';
}

function generarCamposPorTipo(tipo: TipoFormularioTupa, item: ItemTupaOficial): CampoEspecialConfig[] {
  if (Object.prototype.hasOwnProperty.call(CAMPOS_POR_PROCEDIMIENTO, item.codigo)) {
    return CAMPOS_POR_PROCEDIMIENTO[item.codigo];
  }
  const unidad = deducirUnidadCobro(item.denominacion, item.monto);

  switch (tipo) {
    case 'VENTA_BIEN':
      return [
        {
          nombre: 'cantidad',
          etiqueta: `Cantidad solicitada (${unidad})`,
          tipo: 'number',
          obligatorio: true,
          valorPorDefecto: 1,
          ayuda: `Ingrese el número de ${unidad.toLowerCase()}s que desea adquirir.`,
        },
        {
          nombre: 'preferenciaRetiro',
          etiqueta: 'Preferencia de retiro (sujeta a confirmación)',
          tipo: 'text',
          obligatorio: false,
        },
        {
          nombre: 'telefonoContacto',
          etiqueta: 'Teléfono / WhatsApp de contacto',
          tipo: 'text',
          obligatorio: true,
          placeholder: 'Ej. 961123456',
        },
        {
          nombre: 'observacionesComerciales',
          etiqueta: 'Indicaciones o detalles de compra',
          tipo: 'textarea',
          obligatorio: false,
          placeholder: 'Indique fecha tentativa de retiro o especificaciones.',
        },
      ];

    case 'ALQUILER':
      return [
        {
          nombre: 'fechaEvento',
          etiqueta: 'Fecha programada del evento/uso',
          tipo: 'date',
          obligatorio: true,
        },
        {
          nombre: 'horaInicio',
          etiqueta: 'Hora de inicio estimada',
          tipo: 'text',
          obligatorio: true,
          placeholder: '08:00 AM',
        },
        {
          nombre: 'horaFin',
          etiqueta: 'Hora de finalización estimada',
          tipo: 'text',
          obligatorio: true,
          placeholder: '01:00 PM',
        },
        {
          nombre: 'cantidadPeriodos',
          etiqueta: `Cantidad de ${unidad}s`,
          tipo: 'number',
          obligatorio: true,
          valorPorDefecto: 1,
          ayuda: 'Cantidad de horas, días o módulos para cálculo de tarifa.',
        },
        {
          nombre: 'finalidadUso',
          etiqueta: 'Finalidad del evento o actividad',
          tipo: 'text',
          obligatorio: true,
          placeholder: 'Ej. Taller de capacitación, evento deportivo, conferencia',
        },
        {
          nombre: 'asistentesEstimados',
          etiqueta: 'Número aproximado de asistentes',
          tipo: 'number',
          obligatorio: true,
        },
        {
          nombre: 'observacionesUso',
          etiqueta: 'Requerimientos técnicos / observaciones',
          tipo: 'textarea',
          obligatorio: false,
          placeholder: 'Mobiliario, equipos multimedia, iluminación, etc.',
        },
      ];

    case 'ACADEMICO':
      return [
        {
          nombre: 'programaEstudios',
          etiqueta: 'Programa de Estudios (Carrera)',
          tipo: 'select',
          obligatorio: true,
          opciones: [
            'Desarrollo de Sistemas de Información',
            'Contabilidad',
            'Enfermería Técnica',
            'Mecánica Automotriz',
            'Electricidad Industrial',
            'Producción Agropecuaria',
            'Guía Oficial de Turismo',
            'Construcción Civil',
            'Postulante / Libre',
          ],
        },
        {
          nombre: 'periodoSemestre',
          etiqueta: 'Periodo Académico o Ciclo',
          tipo: 'text',
          obligatorio: true,
          placeholder: 'Ej. 2026-I / Ciclo IV',
        },
        {
          nombre: 'codigoEstudiante',
          etiqueta: 'Código de Matrícula / Postulante',
          tipo: 'text',
          obligatorio: false,
          placeholder: 'Ej. EST-2024-0192',
        },
        {
          nombre: 'numeroComprobante',
          etiqueta: 'N° Comprobante de Pago (Tesorería / Banco)',
          tipo: 'text',
          obligatorio: false,
          placeholder: 'Opcional (Ej. OP-98765432)',
          ayuda: 'Opcional. Si ya realizó el pago en Tesorería ingrese el número; de lo contrario, se liquidará en caja.',
        },
        {
          nombre: 'observacionesAcademicas',
          etiqueta: 'Observaciones / Justificación académica',
          tipo: 'textarea',
          obligatorio: false,
        },
      ];

    case 'DOCUMENTARIO':
      return [
        {
          nombre: 'programaEstudios',
          etiqueta: 'Programa de Estudios de procedencia',
          tipo: 'select',
          obligatorio: false,
          opciones: [
            'Desarrollo de Sistemas de Información',
            'Contabilidad',
            'Enfermería Técnica',
            'Mecánica Automotriz',
            'Electricidad Industrial',
            'Producción Agropecuaria',
            'Guía Oficial de Turismo',
            'Construcción Civil',
            'No Aplica (Trámite General)',
          ],
        },
        {
          nombre: 'anioEgreso',
          etiqueta: 'Año de Egreso / Promoción (si aplica)',
          tipo: 'text',
          obligatorio: false,
          placeholder: 'Ej. 2025',
        },
        {
          nombre: 'numeroComprobante',
          etiqueta: 'Número de Comprobante de Pago',
          tipo: 'text',
          obligatorio: false,
          placeholder: 'Opcional (Ej. REC-2026-00452)',
          ayuda: 'Opcional. Se validará con Tesorería tras el registro de la solicitud.',
        },
        {
          nombre: 'asuntoPetitorio',
          etiqueta: 'Fundamento concreto de la solicitud',
          tipo: 'textarea',
          obligatorio: true,
          placeholder: 'Explique con claridad el petitorio formulado a la autoridad.',
        },
      ];

    case 'ACTUACION_INTERNA':
      return [
        {
          nombre: 'areaInterna',
          etiqueta: 'Área / Dependencia Solicitante',
          tipo: 'text',
          obligatorio: true,
        },
        {
          nombre: 'motivoInterno',
          etiqueta: 'Justificación administrativa interna',
          tipo: 'textarea',
          obligatorio: true,
        },
      ];

    case 'OTRO':
      return [
        { nombre: 'asunto', etiqueta: 'Asunto', tipo: 'text', obligatorio: true },
        { nombre: 'asuntoPetitorio', etiqueta: 'Petitorio', tipo: 'textarea', obligatorio: true },
        { nombre: 'observaciones', etiqueta: 'Observaciones', tipo: 'textarea', obligatorio: false },
      ];

    default:
      return [
        {
          nombre: 'detalleServicio',
          etiqueta: 'Detalle del servicio requerido',
          tipo: 'textarea',
          obligatorio: true,
        },
        {
          nombre: 'cantidad',
          etiqueta: 'Cantidad / Unidades',
          tipo: 'number',
          obligatorio: false,
          valorPorDefecto: 1,
        },
      ];
  }
}

/**
 * Catálogo completo indexado de las 72 entradas TUPA transformadas a definiciones de motor dinámico.
 */
export const TUPA_FORMULARIOS_CONFIG: readonly TupaFormDefinition[] = TUPA_SUIZA_2026_COMPLETO.map(
  (item): TupaFormDefinition => {
    const tipo = deducirTipoFormulario(item);
    const precio = extraerPrecioNumerico(item.monto);
    const unidadCobro = deducirUnidadCobro(item.denominacion, item.monto);
    const generaExpediente = item.admiteRadicacionSigd && item.categoria === 'PROCEDIMIENTO_APROBADO';
    const bloqueadoParaCiudadano = item.categoria === 'ACTUACION_INTERNA';
    const notaMeta = NOTAS_TARIFA[item.codigo];
    const montoDefinido = Boolean(item.monto && item.monto.trim() !== '');
    const montoTexto = notaMeta?.texto ?? (montoDefinido ? item.monto : 'Por determinar / Según tarifa vigente');

    let modalidadAtencion: ModalidadAtencionTupa = 'NO_HABILITADO';
    let habilitadoDigital = false;
    let permiteSolicitudSinCuenta = false;
    let canalAtencion = 'No habilitado para inicio en línea';
    let motivoNoHabilitado: string | null = null;
    let flujoDestino = 'MesaDePartesVirtual';

    if (item.categoria === 'PROCEDIMIENTO_APROBADO') {
      modalidadAtencion = 'TRAMITE_CUT';
      habilitadoDigital = true;
      permiteSolicitudSinCuenta = true;
      canalAtencion = 'Mesa de Partes Digital y Presencial (con CUT)';
      flujoDestino = 'MesaDePartesVirtual';
    } else if (item.categoria === 'SERVICIO_ACADEMICO') {
      modalidadAtencion = 'SOLICITUD_ACADEMICA';
      habilitadoDigital = true;
      permiteSolicitudSinCuenta = true;
      canalAtencion = 'Solicitud digital de servicio académico (SOL) / Registro y Matrícula';
      flujoDestino = 'ServicioAcademicoInstitucional';
    } else if (item.categoria === 'SERVICIO_COMERCIAL') {
      modalidadAtencion = 'SOLICITUD_COMERCIAL';
      habilitadoDigital = true;
      permiteSolicitudSinCuenta = true;
      canalAtencion = 'Solicitud digital de reserva o servicio (SOL) / Centro de Producción y Tesorería';
      flujoDestino = tipo === 'ALQUILER' ? 'ReservaEspacioAlquiler' : 'SolicitudServicioInstitucional';
    } else if (item.categoria === 'BIEN_PRODUCTIVO') {
      const codigosVentaDigital = new Set([
        'p2-fila-09', 'p2-fila-10', 'p3-fila-01', 'p3-fila-02', 'p3-fila-03',
        'p3-fila-04', 'p3-fila-05', 'p3-fila-06', 'p3-fila-07',
      ]);
      if (codigosVentaDigital.has(item.codigo)) {
        modalidadAtencion = 'SOLICITUD_COMERCIAL';
        habilitadoDigital = true;
        permiteSolicitudSinCuenta = true;
        canalAtencion =
          item.codigo === 'p2-fila-09'
            ? 'Solicitud comercial en línea (SOL) · Coordinación Forestal (COORD_MFOR) y Tesorería'
            : 'Solicitud comercial en línea (SOL) · Producción Agropecuaria (COORD_PAGR) y Tesorería';
        motivoNoHabilitado = null;
        flujoDestino = 'SolicitudComercialBienes';
      } else {
        modalidadAtencion = 'PRESENCIAL_DIRECTO';
        canalAtencion = 'Atención presencial en Caja y Centro de Producción Agropecuaria';
        motivoNoHabilitado =
          'Venta directa de bienes del centro productivo sujeta a pesaje, disponibilidad de stock y pago presencial en caja.';
        flujoDestino = 'SolicitudComercialBienes';
      }
    } else if (item.categoria === 'OTRO_NO_RADICABLE') {
      modalidadAtencion = 'PRESENCIAL_DIRECTO';
      canalAtencion = 'Atención presencial en Tesorería / Caja / Almacén institucional';
      motivoNoHabilitado =
        'Derecho de pago directo, especie valorada o penalidad en caja; no requiere expediente ni solicitud digital previa.';
      flujoDestino = 'AtencionPresencialCaja';
    } else if (item.categoria === 'ACTUACION_INTERNA') {
      modalidadAtencion = 'USO_INTERNO';
      canalAtencion = 'Uso interno institucional (Área Académica / Secretaría Académica)';
      motivoNoHabilitado =
        'Actuación interna de control académico o ceremonia institucional; reservada exclusivamente para personal autorizado en contexto institucional.';
      flujoDestino = 'DespachoInternoInstitucional';
    } else {
      modalidadAtencion = 'NO_HABILITADO';
      canalAtencion = 'No habilitado para inicio en línea (pendiente de formalización reglamentaria)';
      motivoNoHabilitado =
        MOTIVOS_PENDIENTE[item.codigo] ??
        'Procedimiento administrativo identificado en TUPA pendiente de homologación reglamentaria.';
      flujoDestino = 'PendienteHomologacion';
    }

    return {
      codigoRef: item.codigo,
      denominacion: item.denominacion,
      categoria: item.categoria,
      tipoFormulario: tipo,
      campos: generarCamposPorTipo(tipo, item),
      requisitos: item.requisitos,
      monto: precio,
      montoTexto,
      montoDefinido,
      notasTarifa: notaMeta?.nota ?? null,
      unidadCobro,
      generaExpediente,
      habilitadoDigital,
      permiteSolicitudSinCuenta,
      modalidadAtencion,
      canalAtencion,
      motivoNoHabilitado,
      flujoDestino,
      plazo: item.plazo,
      unidadResponsable: item.unidadResponsable,
      baseLegal: item.baseLegal,
      bloqueadoParaCiudadano,
      observacion: item.observacion,
    };
  }
);

/**
 * Mapa de búsqueda rápida O(1) por código de referencia TUPA (ej. p1-fila-01).
 */
export const TUPA_FORMULARIOS_MAP: ReadonlyMap<string, TupaFormDefinition> = new Map(
  TUPA_FORMULARIOS_CONFIG.map((def) => [def.codigoRef, def])
);

/**
 * Obtiene la definición de formulario de un ítem TUPA por código.
 */
export function obtenerDefinicionTupa(codigoRef: string): TupaFormDefinition | undefined {
  return TUPA_FORMULARIOS_MAP.get(codigoRef);
}
