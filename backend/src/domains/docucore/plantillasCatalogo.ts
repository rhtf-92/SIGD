export type EstadoAprobacionPlantilla = 'BORRADOR_TECNICO_PENDIENTE_APROBACION';

export interface CampoPlantillaDocumental {
  clave: string;
  etiqueta: string;
  obligatorio: boolean;
  tipo: 'texto' | 'textarea' | 'fecha' | 'lista' | 'expediente' | 'hora';
  seccion?: 'DATOS' | 'ESPECIFICOS' | 'CIERRE';
  placeholder?: string;
  ayuda?: string;
}

export interface ReglasAutoridadPlantilla {
  rolEsperado: string;
  areaSugerida: string | null;
  requiereFirmaDigital: boolean;
  requiereAprobacionPrevia: boolean;
  exigeAutoridadCompetente: boolean;
  descripcionAutoridad: string;
}

export interface PlantillaDocumentalDefinicion {
  codigo: string;
  nombre: string;
  categoria: 'COMUNICACION_INTERNA' | 'COMUNICACION_EXTERNA' | 'TECNICO_NORMATIVO' | 'ACTO_RESOLUTIVO' | 'ACADEMICO' | 'ADMINISTRATIVO';
  estadoAprobacion: EstadoAprobacionPlantilla;
  oficial: false;
  nomenclaturaSerie: string;
  nomenclaturaConfigurable: boolean;
  prefijoSugerido: string;
  descripcion: string;
  permiteDestinatariosMultiples?: boolean;
  permiteDestinatarioExterno?: boolean;
  permiteAnexos?: boolean;
  autoridad?: ReglasAutoridadPlantilla;
  estructuraPdf?: {
    tituloAntecedentes: string;
    tituloCuerpo: string;
    tituloConclusiones: string;
    etiquetaFirmasAdicionales?: string;
  };
  seccionesPorDefecto: {
    encabezadoPrincipal: string;
    subtitulo: string;
    pieNota: string;
  };
  campos: readonly CampoPlantillaDocumental[];
}

const PIE_TECNICO = 'Plantilla técnica preliminar pendiente de ratificación oficial del IESTP "Suiza".';

const CATALOGO_BASE: PlantillaDocumentalDefinicion[] = [
  {
    codigo: 'MEMORANDUM',
    nombre: 'Memorándum',
    categoria: 'COMUNICACION_INTERNA',
    estadoAprobacion: 'BORRADOR_TECNICO_PENDIENTE_APROBACION',
    oficial: false,
    nomenclaturaSerie: 'MEM-{ANIO}-{AREA}-{CORRELATIVO}',
    nomenclaturaConfigurable: true,
    prefijoSugerido: 'MEM',
    descripcion: 'Comunicación administrativa interna directa de disposición, encargo o respuesta entre dependencias del IESTP Suiza.',
    permiteDestinatariosMultiples: false,
    permiteDestinatarioExterno: false,
    permiteAnexos: true,
    autoridad: {
      rolEsperado: 'Jefe de Unidad / Coordinador / Secretario / Director',
      areaSugerida: null,
      requiereFirmaDigital: true,
      requiereAprobacionPrevia: false,
      exigeAutoridadCompetente: true,
      descripcionAutoridad: 'Suscrito por el titular o encargado de la dependencia emisora.',
    },
    estructuraPdf: {
      tituloAntecedentes: 'REFERENCIA Y ANTECEDENTES',
      tituloCuerpo: 'DISPOSICIÓN / COMUNICACIÓN',
      tituloConclusiones: 'ACCIONES REQUERIDAS Y PLAZO',
    },
    seccionesPorDefecto: {
      encabezadoPrincipal: 'MEMORÁNDUM',
      subtitulo: 'Comunicación interna entre dependencias del IESTP "Suiza"',
      pieNota: PIE_TECNICO,
    },
    campos: [
      { clave: 'destinatario', etiqueta: 'Destinatario interno (Organicore)', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'cargoDestinatario', etiqueta: 'Cargo o dependencia del destinatario', obligatorio: false, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'asunto', etiqueta: 'Asunto', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'referencia', etiqueta: 'Referencia documental / Expediente (CUT)', obligatorio: false, tipo: 'expediente', seccion: 'DATOS' },
      { clave: 'cuerpo', etiqueta: 'Comunicación / Disposición', obligatorio: true, tipo: 'textarea', seccion: 'ESPECIFICOS' },
      { clave: 'conclusiones', etiqueta: 'Plazo o acción requerida (opcional)', obligatorio: false, tipo: 'textarea', seccion: 'CIERRE', placeholder: 'Indique plazo de cumplimiento o coordinación requerida.' },
    ],
  },
  {
    codigo: 'MEMORANDUM_MULTIPLE',
    nombre: 'Memorándum múltiple',
    categoria: 'COMUNICACION_INTERNA',
    estadoAprobacion: 'BORRADOR_TECNICO_PENDIENTE_APROBACION',
    oficial: false,
    nomenclaturaSerie: 'MEM-MULT-{ANIO}-{AREA}-{CORRELATIVO}',
    nomenclaturaConfigurable: true,
    prefijoSugerido: 'MEM-MULT',
    descripcion: 'Disposición interna dirigida simultáneamente a varias unidades orgánicas, coordinaciones o responsables del IESTP Suiza.',
    permiteDestinatariosMultiples: true,
    permiteDestinatarioExterno: false,
    permiteAnexos: true,
    autoridad: {
      rolEsperado: 'Director General / Jefe de Unidad / Secretario Académico',
      areaSugerida: null,
      requiereFirmaDigital: true,
      requiereAprobacionPrevia: false,
      exigeAutoridadCompetente: true,
      descripcionAutoridad: 'Autoridad con alcance sobre las unidades orgánicas destinatarias.',
    },
    estructuraPdf: {
      tituloAntecedentes: 'ALCANCE Y REFERENCIA',
      tituloCuerpo: 'DISPOSICIÓN CONJUNTA',
      tituloConclusiones: 'CRONOGRAMA / CUMPLIMIENTO',
    },
    seccionesPorDefecto: {
      encabezadoPrincipal: 'MEMORÁNDUM MÚLTIPLE',
      subtitulo: 'Comunicación interna dirigida simultáneamente a varias unidades orgánicas',
      pieNota: PIE_TECNICO,
    },
    campos: [
      { clave: 'destinatariosMultiples', etiqueta: 'Dependencias / Autoridades destinatarias (Organicore)', obligatorio: true, tipo: 'lista', seccion: 'DATOS' },
      { clave: 'asunto', etiqueta: 'Asunto', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'referencia', etiqueta: 'Referencia / Expediente (CUT)', obligatorio: false, tipo: 'expediente', seccion: 'DATOS' },
      { clave: 'cuerpo', etiqueta: 'Disposición general', obligatorio: true, tipo: 'textarea', seccion: 'ESPECIFICOS' },
      { clave: 'conclusiones', etiqueta: 'Plazo y responsables de ejecución', obligatorio: false, tipo: 'textarea', seccion: 'CIERRE' },
    ],
  },
  {
    codigo: 'OFICIO',
    nombre: 'Oficio',
    categoria: 'COMUNICACION_EXTERNA',
    estadoAprobacion: 'BORRADOR_TECNICO_PENDIENTE_APROBACION',
    oficial: false,
    nomenclaturaSerie: 'OF-{ANIO}-{AREA}-{CORRELATIVO}',
    nomenclaturaConfigurable: true,
    prefijoSugerido: 'OF',
    descripcion: 'Comunicación oficial dirigida a entidades externas (DREU, MINEDU, municipalidades, empresas) o administrados externos.',
    permiteDestinatariosMultiples: false,
    permiteDestinatarioExterno: true,
    permiteAnexos: true,
    autoridad: {
      rolEsperado: 'Director General / Autoridad delegada',
      areaSugerida: 'DG',
      requiereFirmaDigital: true,
      requiereAprobacionPrevia: false,
      exigeAutoridadCompetente: true,
      descripcionAutoridad: 'Representación institucional externa suscrita por Dirección General o autoridad facultada.',
    },
    estructuraPdf: {
      tituloAntecedentes: 'ANTECEDENTES Y REFERENCIA',
      tituloCuerpo: 'EXPOSICIÓN OFICIAL',
      tituloConclusiones: 'DESPEDIDA Y SOLICITUD FINAL',
    },
    seccionesPorDefecto: {
      encabezadoPrincipal: 'OFICIO',
      subtitulo: 'Comunicación oficial interinstitucional o externa',
      pieNota: PIE_TECNICO,
    },
    campos: [
      { clave: 'destinatario', etiqueta: 'Señor(a) / Entidad destinataria', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'cargoDestinatario', etiqueta: 'Cargo y entidad externa / dirección', obligatorio: true, tipo: 'texto', seccion: 'DATOS', placeholder: 'Ej. Director Regional de Educación de Ucayali — Pucallpa' },
      { clave: 'asunto', etiqueta: 'Asunto', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'referencia', etiqueta: 'Referencia / Expediente (CUT)', obligatorio: false, tipo: 'expediente', seccion: 'DATOS' },
      { clave: 'entidadDestino', etiqueta: 'Dirección o ciudad de destino (opcional)', obligatorio: false, tipo: 'texto', seccion: 'ESPECIFICOS', placeholder: 'Ej. Pucallpa / Presente' },
      { clave: 'cuerpo', etiqueta: 'Contenido oficial del oficio', obligatorio: true, tipo: 'textarea', seccion: 'ESPECIFICOS' },
      { clave: 'conclusiones', etiqueta: 'Fórmula de atención y cierre', obligatorio: false, tipo: 'textarea', seccion: 'CIERRE' },
    ],
  },
  {
    codigo: 'OFICIO_MULTIPLE',
    nombre: 'Oficio múltiple',
    categoria: 'COMUNICACION_EXTERNA',
    estadoAprobacion: 'BORRADOR_TECNICO_PENDIENTE_APROBACION',
    oficial: false,
    nomenclaturaSerie: 'OF-MULT-{ANIO}-{AREA}-{CORRELATIVO}',
    nomenclaturaConfigurable: true,
    prefijoSugerido: 'OF-MULT',
    descripcion: 'Oficio remitido simultáneamente a múltiples entidades externas, aliados institucionales o dependencias.',
    permiteDestinatariosMultiples: true,
    permiteDestinatarioExterno: true,
    permiteAnexos: true,
    autoridad: {
      rolEsperado: 'Director General / Autoridad competente',
      areaSugerida: 'DG',
      requiereFirmaDigital: true,
      requiereAprobacionPrevia: false,
      exigeAutoridadCompetente: true,
      descripcionAutoridad: 'Suscrito por Dirección General o autoridad expresamente facultada.',
    },
    estructuraPdf: {
      tituloAntecedentes: 'REFERENCIA',
      tituloCuerpo: 'COMUNICACIÓN MÚLTIPLE',
      tituloConclusiones: 'COORDINACIÓN Y CIERRE',
    },
    seccionesPorDefecto: {
      encabezadoPrincipal: 'OFICIO MÚLTIPLE',
      subtitulo: 'Comunicación oficial dirigida a múltiples destinatarios',
      pieNota: PIE_TECNICO,
    },
    campos: [
      { clave: 'destinatariosMultiples', etiqueta: 'Destinatarios múltiples (institucionales y/o externos)', obligatorio: true, tipo: 'lista', seccion: 'DATOS' },
      { clave: 'asunto', etiqueta: 'Asunto', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'referencia', etiqueta: 'Referencia / Expediente (CUT)', obligatorio: false, tipo: 'expediente', seccion: 'DATOS' },
      { clave: 'cuerpo', etiqueta: 'Contenido del oficio múltiple', obligatorio: true, tipo: 'textarea', seccion: 'ESPECIFICOS' },
      { clave: 'conclusiones', etiqueta: 'Indicaciones finales o coordinación', obligatorio: false, tipo: 'textarea', seccion: 'CIERRE' },
    ],
  },
  {
    codigo: 'INFORME',
    nombre: 'Informe',
    categoria: 'TECNICO_NORMATIVO',
    estadoAprobacion: 'BORRADOR_TECNICO_PENDIENTE_APROBACION',
    oficial: false,
    nomenclaturaSerie: 'INF-{ANIO}-{AREA}-{CORRELATIVO}',
    nomenclaturaConfigurable: true,
    prefijoSugerido: 'INF',
    descripcion: 'Informe técnico, administrativo o académico estructurado en Antecedentes, Análisis, Conclusiones y Recomendaciones.',
    permiteDestinatariosMultiples: false,
    permiteDestinatarioExterno: false,
    permiteAnexos: true,
    autoridad: {
      rolEsperado: 'Coordinador / Especialista / Secretario / Jefe de Unidad',
      areaSugerida: null,
      requiereFirmaDigital: true,
      requiereAprobacionPrevia: true,
      exigeAutoridadCompetente: true,
      descripcionAutoridad: 'Emitido por el responsable técnico/administrativo competente del área.',
    },
    estructuraPdf: {
      tituloAntecedentes: 'I. ANTECEDENTES',
      tituloCuerpo: 'II. ANÁLISIS TÉCNICO / ADMINISTRATIVO',
      tituloConclusiones: 'III. CONCLUSIONES Y RECOMENDACIONES',
    },
    seccionesPorDefecto: {
      encabezadoPrincipal: 'INFORME',
      subtitulo: 'Evaluación técnica, académica o administrativa de sustento',
      pieNota: PIE_TECNICO,
    },
    campos: [
      { clave: 'destinatario', etiqueta: 'A (Autoridad o dependencia destinataria)', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'cargoDestinatario', etiqueta: 'Cargo del destinatario', obligatorio: false, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'asunto', etiqueta: 'Asunto del informe', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'referencia', etiqueta: 'Referencia / Expediente (CUT)', obligatorio: false, tipo: 'expediente', seccion: 'DATOS' },
      { clave: 'antecedentes', etiqueta: 'I. Antecedentes', obligatorio: true, tipo: 'textarea', seccion: 'ESPECIFICOS', placeholder: 'Documentos previos, hechos relevantes y expediente de origen.' },
      { clave: 'cuerpo', etiqueta: 'II. Análisis', obligatorio: true, tipo: 'textarea', seccion: 'ESPECIFICOS' },
      { clave: 'conclusiones', etiqueta: 'III. Conclusiones', obligatorio: true, tipo: 'textarea', seccion: 'CIERRE' },
      { clave: 'recomendaciones', etiqueta: 'IV. Recomendaciones', obligatorio: true, tipo: 'textarea', seccion: 'CIERRE', placeholder: 'Acciones sugeridas para decisión de la autoridad superior.' },
    ],
  },
  {
    codigo: 'DICTAMEN',
    nombre: 'Dictamen',
    categoria: 'TECNICO_NORMATIVO',
    estadoAprobacion: 'BORRADOR_TECNICO_PENDIENTE_APROBACION',
    oficial: false,
    nomenclaturaSerie: 'DICT-{ANIO}-{AREA}-{CORRELATIVO}',
    nomenclaturaConfigurable: true,
    prefijoSugerido: 'DICT',
    descripcion: 'Pronunciamiento técnico, legal o académico motivado previo a resolución o acto administrativo.',
    permiteDestinatariosMultiples: false,
    permiteDestinatarioExterno: false,
    permiteAnexos: true,
    autoridad: {
      rolEsperado: 'Comisión / Coordinador / Jefe de Unidad Académica / Asesoría',
      areaSugerida: 'SEC',
      requiereFirmaDigital: true,
      requiereAprobacionPrevia: true,
      exigeAutoridadCompetente: true,
      descripcionAutoridad: 'Emitido por órgano evaluador o autoridad técnica competente.',
    },
    estructuraPdf: {
      tituloAntecedentes: 'I. ANTECEDENTES Y BASE NORMATIVA',
      tituloCuerpo: 'II. ANÁLISIS Y FUNDAMENTACIÓN',
      tituloConclusiones: 'III. SENTIDO DEL DICTAMEN',
    },
    seccionesPorDefecto: {
      encabezadoPrincipal: 'DICTAMEN',
      subtitulo: 'Pronunciamiento técnico-académico motivado',
      pieNota: PIE_TECNICO,
    },
    campos: [
      { clave: 'destinatario', etiqueta: 'Órgano solicitante / Destinatario', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'cargoDestinatario', etiqueta: 'Cargo o dependencia', obligatorio: false, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'asunto', etiqueta: 'Materia del dictamen', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'referencia', etiqueta: 'Expediente (CUT)', obligatorio: true, tipo: 'expediente', seccion: 'DATOS' },
      { clave: 'antecedentes', etiqueta: 'Antecedentes y base normativa aplicable', obligatorio: true, tipo: 'textarea', seccion: 'ESPECIFICOS' },
      { clave: 'sentidoDictamen', etiqueta: 'Sentido del pronunciamiento (Favorable / Observado / Improcedente)', obligatorio: true, tipo: 'texto', seccion: 'ESPECIFICOS', placeholder: 'Ej. FAVORABLE / PROCEDENTE' },
      { clave: 'cuerpo', etiqueta: 'Fundamentación técnica y evaluación', obligatorio: true, tipo: 'textarea', seccion: 'ESPECIFICOS' },
      { clave: 'conclusiones', etiqueta: 'Conclusión y recomendación resolutiva', obligatorio: true, tipo: 'textarea', seccion: 'CIERRE' },
    ],
  },
  {
    codigo: 'PROVEIDO_DERIVACION',
    nombre: 'Proveído de derivación',
    categoria: 'ADMINISTRATIVO',
    estadoAprobacion: 'BORRADOR_TECNICO_PENDIENTE_APROBACION',
    oficial: false,
    nomenclaturaSerie: 'PROV-{ANIO}-{AREA}-{CORRELATIVO}',
    nomenclaturaConfigurable: true,
    prefijoSugerido: 'PROV',
    descripcion: 'Acto de pase o derivación motivada de un expediente hacia otra unidad orgánica con instrucción y plazo.',
    permiteDestinatariosMultiples: false,
    permiteDestinatarioExterno: false,
    permiteAnexos: false,
    autoridad: {
      rolEsperado: 'Mesa de Partes / Secretario / Coordinador / Jefe',
      areaSugerida: null,
      requiereFirmaDigital: false,
      requiereAprobacionPrevia: true,
      exigeAutoridadCompetente: false,
      descripcionAutoridad: 'Registro operativo de derivación interna entre dependencias.',
    },
    estructuraPdf: {
      tituloAntecedentes: 'REFERENCIA DEL EXPEDIENTE',
      tituloCuerpo: 'DISPOSICIÓN DE DERIVACIÓN',
      tituloConclusiones: 'PLAZO Y PRIORIDAD DE ATENCIÓN',
    },
    seccionesPorDefecto: {
      encabezadoPrincipal: 'PROVEÍDO DE DERIVACIÓN',
      subtitulo: 'Traslado motivado de expediente entre unidades orgánicas',
      pieNota: PIE_TECNICO,
    },
    campos: [
      { clave: 'destinatario', etiqueta: 'Unidad orgánica de destino (Organicore)', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'asunto', etiqueta: 'Objeto de la derivación', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'referencia', etiqueta: 'Expediente (CUT)', obligatorio: true, tipo: 'expediente', seccion: 'DATOS' },
      { clave: 'plazoAtencion', etiqueta: 'Plazo / prioridad de atención', obligatorio: false, tipo: 'texto', seccion: 'ESPECIFICOS', placeholder: 'Ej. 3 días hábiles — Atención prioritaria' },
      { clave: 'cuerpo', etiqueta: 'Instrucción y motivo del pase', obligatorio: true, tipo: 'textarea', seccion: 'ESPECIFICOS' },
    ],
  },
  {
    codigo: 'ACTA',
    nombre: 'Acta',
    categoria: 'ADMINISTRATIVO',
    estadoAprobacion: 'BORRADOR_TECNICO_PENDIENTE_APROBACION',
    oficial: false,
    nomenclaturaSerie: 'ACTA-{ANIO}-{AREA}-{CORRELATIVO}',
    nomenclaturaConfigurable: true,
    prefijoSugerido: 'ACTA',
    descripcion: 'Constancia formal de sesión, comité, evaluación, verificación presencial o acuerdos con participantes y firmas.',
    permiteDestinatariosMultiples: true,
    permiteDestinatarioExterno: false,
    permiteAnexos: true,
    autoridad: {
      rolEsperado: 'Presidente de Comité / Secretario / Autoridad convocante',
      areaSugerida: null,
      requiereFirmaDigital: true,
      requiereAprobacionPrevia: true,
      exigeAutoridadCompetente: true,
      descripcionAutoridad: 'Suscrita por el responsable del acto y los participantes designados.',
    },
    estructuraPdf: {
      tituloAntecedentes: 'I. LUGAR, FECHA, HORA Y PARTICIPANTES',
      tituloCuerpo: 'II. DESARROLLO DE LA SESIÓN / DILIGENCIA',
      tituloConclusiones: 'III. ACUERDOS, COMPROMISOS Y CIERRE',
      etiquetaFirmasAdicionales: 'FIRMAS DE PARTICIPANTES',
    },
    seccionesPorDefecto: {
      encabezadoPrincipal: 'ACTA INSTITUCIONAL',
      subtitulo: 'Registro formal de sesión, diligencia, evaluación o acuerdos',
      pieNota: PIE_TECNICO,
    },
    campos: [
      { clave: 'destinatario', etiqueta: 'Órgano / Comité / Dependencia convocante', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'asunto', etiqueta: 'Agenda / Materia del acta', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'referencia', etiqueta: 'Expediente relacionado (CUT)', obligatorio: false, tipo: 'expediente', seccion: 'DATOS' },
      { clave: 'lugarHora', etiqueta: 'Lugar y hora de inicio / término', obligatorio: true, tipo: 'texto', seccion: 'ESPECIFICOS', placeholder: 'Ej. Sala de Dirección General, 09:30 a 11:00 h' },
      { clave: 'antecedentes', etiqueta: 'Participantes (nombres y cargos, uno por línea)', obligatorio: true, tipo: 'textarea', seccion: 'ESPECIFICOS' },
      { clave: 'cuerpo', etiqueta: 'Desarrollo y hechos constatados', obligatorio: true, tipo: 'textarea', seccion: 'ESPECIFICOS' },
      { clave: 'conclusiones', etiqueta: 'Acuerdos, responsables y plazos', obligatorio: true, tipo: 'textarea', seccion: 'CIERRE' },
    ],
  },
  {
    codigo: 'CONSTANCIA',
    nombre: 'Constancia',
    categoria: 'ACADEMICO',
    estadoAprobacion: 'BORRADOR_TECNICO_PENDIENTE_APROBACION',
    oficial: false,
    nomenclaturaSerie: 'CONST-{ANIO}-{AREA}-{CORRELATIVO}',
    nomenclaturaConfigurable: true,
    prefijoSugerido: 'CONST',
    descripcion: 'Documento que deja fe de un hecho, condición de estudios, matrícula, egresado o trámite administrativo/académico.',
    permiteDestinatariosMultiples: false,
    permiteDestinatarioExterno: true,
    permiteAnexos: false,
    autoridad: {
      rolEsperado: 'Secretario Académico / Director General',
      areaSugerida: 'SEC',
      requiereFirmaDigital: true,
      requiereAprobacionPrevia: true,
      exigeAutoridadCompetente: true,
      descripcionAutoridad: 'Expedida por Secretaría Académica o autoridad competente según TUPA.',
    },
    estructuraPdf: {
      tituloAntecedentes: 'DATOS DEL BENEFICIARIO Y REGISTRO',
      tituloCuerpo: 'SE HACE CONSTAR',
      tituloConclusiones: 'FINES DE EXPEDICIÓN Y VIGENCIA',
    },
    seccionesPorDefecto: {
      encabezadoPrincipal: 'CONSTANCIA',
      subtitulo: 'Acreditación académica o administrativa preliminar',
      pieNota: PIE_TECNICO,
    },
    campos: [
      { clave: 'destinatario', etiqueta: 'Apellidos y nombres del beneficiario', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'cargoDestinatario', etiqueta: 'Programa de estudios / Condición', obligatorio: false, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'asunto', etiqueta: 'Tipo de constancia', obligatorio: true, tipo: 'texto', seccion: 'DATOS', placeholder: 'Ej. Constancia de estudios / matrícula / egresado' },
      { clave: 'referencia', etiqueta: 'Expediente TUPA (CUT)', obligatorio: false, tipo: 'expediente', seccion: 'DATOS' },
      { clave: 'antecedentes', etiqueta: 'Datos de verificación (código matrícula / periodo / documento)', obligatorio: false, tipo: 'textarea', seccion: 'ESPECIFICOS' },
      { clave: 'cuerpo', etiqueta: 'Texto declarativo de la constancia', obligatorio: true, tipo: 'textarea', seccion: 'ESPECIFICOS' },
      { clave: 'conclusiones', etiqueta: 'Fines para los cuales se expide', obligatorio: false, tipo: 'textarea', seccion: 'CIERRE' },
    ],
  },
  {
    codigo: 'RESOLUCION_DIRECTORAL',
    nombre: 'Resolución directoral',
    categoria: 'ACTO_RESOLUTIVO',
    estadoAprobacion: 'BORRADOR_TECNICO_PENDIENTE_APROBACION',
    oficial: false,
    nomenclaturaSerie: 'RD-{ANIO}-DG-{CORRELATIVO}',
    nomenclaturaConfigurable: true,
    prefijoSugerido: 'RD',
    descripcion: 'Acto resolutivo institucional estructurado en Visto, Considerando, Fundamentos Legales y Artículos Resolutivos.',
    permiteDestinatariosMultiples: false,
    permiteDestinatarioExterno: true,
    permiteAnexos: true,
    autoridad: {
      rolEsperado: 'Director General',
      areaSugerida: 'DG',
      requiereFirmaDigital: true,
      requiereAprobacionPrevia: true,
      exigeAutoridadCompetente: true,
      descripcionAutoridad: 'Competencia exclusiva de Dirección General (o encargado debidamente designado).',
    },
    estructuraPdf: {
      tituloAntecedentes: 'VISTO:',
      tituloCuerpo: 'CONSIDERANDO:',
      tituloConclusiones: 'SE RESUELVE:',
    },
    seccionesPorDefecto: {
      encabezadoPrincipal: 'RESOLUCIÓN DIRECTORAL',
      subtitulo: 'Acto resolutivo de Dirección General — Borrador técnico',
      pieNota: 'Solo Dirección General suscribe resoluciones directorales definitivas. ' + PIE_TECNICO,
    },
    campos: [
      { clave: 'destinatario', etiqueta: 'Interesado / Dependencias de distribución', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'asunto', etiqueta: 'Sumilla / Objeto resolutivo', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'referencia', etiqueta: 'Expediente (CUT)', obligatorio: true, tipo: 'expediente', seccion: 'DATOS' },
      { clave: 'antecedentes', etiqueta: 'VISTO (expediente, informes y dictámenes de sustento)', obligatorio: true, tipo: 'textarea', seccion: 'ESPECIFICOS' },
      { clave: 'fundamentosLegales', etiqueta: 'Base legal / normativa invocada', obligatorio: true, tipo: 'textarea', seccion: 'ESPECIFICOS', placeholder: 'Ej. Ley N.° 30512, TUO Ley N.° 27444, Reglamento Institucional...' },
      { clave: 'cuerpo', etiqueta: 'CONSIDERANDO (exposición motivada)', obligatorio: true, tipo: 'textarea', seccion: 'ESPECIFICOS' },
      { clave: 'conclusiones', etiqueta: 'SE RESUELVE (Artículos 1.°, 2.°... y Distribución)', obligatorio: true, tipo: 'textarea', seccion: 'CIERRE' },
    ],
  },
  {
    codigo: 'CERTIFICADO',
    nombre: 'Certificado',
    categoria: 'ACADEMICO',
    estadoAprobacion: 'BORRADOR_TECNICO_PENDIENTE_APROBACION',
    oficial: false,
    nomenclaturaSerie: 'CERT-{ANIO}-{AREA}-{CORRELATIVO}',
    nomenclaturaConfigurable: true,
    prefijoSugerido: 'CERT',
    descripcion: 'Certificado institucional general de participación, capacitación, competencia modular o evento académico.',
    permiteDestinatariosMultiples: false,
    permiteDestinatarioExterno: true,
    permiteAnexos: false,
    autoridad: {
      rolEsperado: 'Director General / Jefe de Unidad Académica',
      areaSugerida: 'DG',
      requiereFirmaDigital: true,
      requiereAprobacionPrevia: true,
      exigeAutoridadCompetente: true,
      descripcionAutoridad: 'Autoridad académica/directiva competente según programa o actividad certificada.',
    },
    estructuraPdf: {
      tituloAntecedentes: 'VERIFICACIÓN ACADÉMICA / REGISTRO',
      tituloCuerpo: 'CERTIFICA QUE:',
      tituloConclusiones: 'DETALLE DE HORAS, PERIODO Y REGISTRO',
    },
    seccionesPorDefecto: {
      encabezadoPrincipal: 'CERTIFICADO INSTITUCIONAL',
      subtitulo: 'Formato técnico preliminar — no sustituye al formato oficial aprobado',
      pieNota: PIE_TECNICO,
    },
    campos: [
      { clave: 'destinatario', etiqueta: 'Titular del certificado (Apellidos y nombres)', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'asunto', etiqueta: 'Denominación del módulo / curso / evento', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'referencia', etiqueta: 'Expediente / Registro (CUT)', obligatorio: false, tipo: 'expediente', seccion: 'DATOS' },
      { clave: 'antecedentes', etiqueta: 'Acta / registro académico que acredita aprobación', obligatorio: true, tipo: 'textarea', seccion: 'ESPECIFICOS' },
      { clave: 'horasPeriodo', etiqueta: 'Horas académicas / créditos y periodo', obligatorio: true, tipo: 'texto', seccion: 'ESPECIFICOS', placeholder: 'Ej. 120 horas académicas · Marzo a Junio 2026' },
      { clave: 'cuerpo', etiqueta: 'Texto de certificación', obligatorio: true, tipo: 'textarea', seccion: 'ESPECIFICOS' },
    ],
  },
  {
    codigo: 'CONSTANCIA_EXPEDITO',
    nombre: 'Constancia de expedito',
    categoria: 'ACADEMICO',
    estadoAprobacion: 'BORRADOR_TECNICO_PENDIENTE_APROBACION',
    oficial: false,
    nomenclaturaSerie: 'CEXP-{ANIO}-{AREA}-{CORRELATIVO}',
    nomenclaturaConfigurable: true,
    prefijoSugerido: 'CEXP',
    descripcion: 'Documento que declara al egresado expedito para el proceso de titulación tras verificación curricular y administrativa.',
    permiteDestinatariosMultiples: false,
    permiteDestinatarioExterno: true,
    permiteAnexos: true,
    autoridad: {
      rolEsperado: 'Secretario Académico / Jefe de Unidad Académica',
      areaSugerida: 'SEC',
      requiereFirmaDigital: true,
      requiereAprobacionPrevia: true,
      exigeAutoridadCompetente: true,
      descripcionAutoridad: 'Secretaría Académica previa verificación de requisitos de titulación.',
    },
    estructuraPdf: {
      tituloAntecedentes: 'VERIFICACIÓN DE REQUISITOS DE TITULACIÓN',
      tituloCuerpo: 'DECLARACIÓN DE EXPEDITO',
      tituloConclusiones: 'HABILITACIÓN PARA SUSTENTACIÓN / TITULACIÓN',
    },
    seccionesPorDefecto: {
      encabezadoPrincipal: 'CONSTANCIA DE EXPEDITO',
      subtitulo: 'Verificación integral para proceso de titulación',
      pieNota: PIE_TECNICO,
    },
    campos: [
      { clave: 'destinatario', etiqueta: 'Egresado(a) titular', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'cargoDestinatario', etiqueta: 'Programa de estudios', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'asunto', etiqueta: 'Asunto', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'referencia', etiqueta: 'Expediente de titulación (CUT)', obligatorio: true, tipo: 'expediente', seccion: 'DATOS' },
      { clave: 'antecedentes', etiqueta: 'Requisitos verificados (créditos, EFSRT, idioma, no adeudo)', obligatorio: true, tipo: 'textarea', seccion: 'ESPECIFICOS' },
      { clave: 'cuerpo', etiqueta: 'Declaración formal de expedito', obligatorio: true, tipo: 'textarea', seccion: 'ESPECIFICOS' },
      { clave: 'conclusiones', etiqueta: 'Modalidad de titulación y vigencia', obligatorio: false, tipo: 'textarea', seccion: 'CIERRE' },
    ],
  },
  {
    codigo: 'DOCUMENTO_ENTREGA',
    nombre: 'Documento de entrega',
    categoria: 'ADMINISTRATIVO',
    estadoAprobacion: 'BORRADOR_TECNICO_PENDIENTE_APROBACION',
    oficial: false,
    nomenclaturaSerie: 'ENT-{ANIO}-{AREA}-{CORRELATIVO}',
    nomenclaturaConfigurable: true,
    prefijoSugerido: 'ENT',
    descripcion: 'Constancia formal de entrega física o digital del producto documental final de un trámite al administrado.',
    permiteDestinatariosMultiples: false,
    permiteDestinatarioExterno: true,
    permiteAnexos: true,
    autoridad: {
      rolEsperado: 'Secretario Académico / Mesa de Partes / Responsable de Área',
      areaSugerida: 'MP',
      requiereFirmaDigital: false,
      requiereAprobacionPrevia: true,
      exigeAutoridadCompetente: false,
      descripcionAutoridad: 'Responsable de entrega de la unidad emisora o Mesa de Partes.',
    },
    estructuraPdf: {
      tituloAntecedentes: 'DOCUMENTOS / PRODUCTOS ENTREGADOS',
      tituloCuerpo: 'CONSTANCIA DE ENTREGA',
      tituloConclusiones: 'CONFORMIDAD DE RECEPCIÓN DEL INTERESADO',
      etiquetaFirmasAdicionales: 'CONFORMIDAD DEL RECEPTOR',
    },
    seccionesPorDefecto: {
      encabezadoPrincipal: 'CONSTANCIA DE ENTREGA DOCUMENTAL',
      subtitulo: 'Acreditación formal de entrega de producto de trámite',
      pieNota: PIE_TECNICO,
    },
    campos: [
      { clave: 'destinatario', etiqueta: 'Administrado / Receptor', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'asunto', etiqueta: 'Trámite o documento entregado', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'referencia', etiqueta: 'Expediente (CUT)', obligatorio: true, tipo: 'expediente', seccion: 'DATOS' },
      { clave: 'antecedentes', etiqueta: 'Detalle de documentos/folios entregados', obligatorio: true, tipo: 'textarea', seccion: 'ESPECIFICOS' },
      { clave: 'cuerpo', etiqueta: 'Condiciones y constancia de entrega', obligatorio: true, tipo: 'textarea', seccion: 'ESPECIFICOS' },
    ],
  },
  {
    codigo: 'AUTORIZACION_ALQUILER',
    nombre: 'Autorización de alquiler',
    categoria: 'ACTO_RESOLUTIVO',
    estadoAprobacion: 'BORRADOR_TECNICO_PENDIENTE_APROBACION',
    oficial: false,
    nomenclaturaSerie: 'AUT-ALQ-{ANIO}-{AREA}-{CORRELATIVO}',
    nomenclaturaConfigurable: true,
    prefijoSugerido: 'AUT-ALQ',
    descripcion: 'Acto específico de autorización de uso temporal / alquiler de ambiente o bien institucional conforme al TUPA.',
    permiteDestinatariosMultiples: false,
    permiteDestinatarioExterno: true,
    permiteAnexos: true,
    autoridad: {
      rolEsperado: 'Jefe de Unidad Administrativa / Responsable del recurso',
      areaSugerida: 'ADM',
      requiereFirmaDigital: false,
      requiereAprobacionPrevia: true,
      exigeAutoridadCompetente: true,
      descripcionAutoridad: 'Autorización de competencia de Unidad Administrativa / área competente previa verificación de Tesorería y disponibilidad.',
    },
    estructuraPdf: {
      tituloAntecedentes: 'VERIFICACIÓN DE DISPONIBILIDAD Y PAGO TUPA',
      tituloCuerpo: 'AUTORIZACIÓN DE USO TEMPORAL / ALQUILER',
      tituloConclusiones: 'CONDICIONES DE USO, HORARIO, IMPORTE Y RESPONSABILIDAD',
    },
    seccionesPorDefecto: {
      encabezadoPrincipal: 'AUTORIZACIÓN DE ALQUILER DE AMBIENTE / BIEN',
      subtitulo: 'Acto de decisión de Dirección General sujeto a disponibilidad y pago TUPA',
      pieNota: PIE_TECNICO,
    },
    campos: [
      { clave: 'destinatario', etiqueta: 'Solicitante / Entidad beneficiaria', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'asunto', etiqueta: 'Ambiente o bien institucional solicitado', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'referencia', etiqueta: 'Expediente (CUT) y Recibo Tesorería', obligatorio: true, tipo: 'expediente', seccion: 'DATOS' },
      { clave: 'ambienteHorario', etiqueta: 'Ambiente, fecha, horario e importe TUPA verificado', obligatorio: true, tipo: 'texto', seccion: 'ESPECIFICOS', placeholder: 'Ej. Auditorio Principal · 15/12/2026 08:00-13:00 · Recibo N.° ...' },
      { clave: 'cuerpo', etiqueta: 'Alcance de la autorización otorgada', obligatorio: true, tipo: 'textarea', seccion: 'ESPECIFICOS' },
      { clave: 'conclusiones', etiqueta: 'Condiciones de uso, cuidado del bien y penalidades', obligatorio: true, tipo: 'textarea', seccion: 'CIERRE' },
    ],
  },
  {
    codigo: 'CERTIFICADO_ESTUDIOS',
    nombre: 'Certificado de estudios',
    categoria: 'ACADEMICO',
    estadoAprobacion: 'BORRADOR_TECNICO_PENDIENTE_APROBACION',
    oficial: false,
    nomenclaturaSerie: 'CEST-{ANIO}-SEC-{CORRELATIVO}',
    nomenclaturaConfigurable: true,
    prefijoSugerido: 'CEST',
    descripcion: 'Borrador técnico de Certificado de Estudios Superiores vinculado al registro académico verificado y autoridad competente.',
    permiteDestinatariosMultiples: false,
    permiteDestinatarioExterno: true,
    permiteAnexos: false,
    autoridad: {
      rolEsperado: 'Coordinador(a) del Programa de Estudios y Director(a) General',
      areaSugerida: 'SEC',
      requiereFirmaDigital: true,
      requiereAprobacionPrevia: true,
      exigeAutoridadCompetente: true,
      descripcionAutoridad: 'Gestionado y proyectado por Secretaría Académica; suscrito digitalmente por el Coordinador del Programa de Estudios (Orden 1) y el Director General (Orden 2).',
    },
    estructuraPdf: {
      tituloAntecedentes: 'INFORMACIÓN ACADÉMICA VERIFICADA',
      tituloCuerpo: 'CERTIFICACIÓN DE ESTUDIOS SUPERIORES',
      tituloConclusiones: 'CONSOLIDADO DE CRÉDITOS, HORAS Y ACTA FINAL',
    },
    seccionesPorDefecto: {
      encabezadoPrincipal: 'CERTIFICADO DE ESTUDIOS',
      subtitulo: 'Acreditación académica preliminar de unidades didácticas aprobadas',
      pieNota: 'Requiere validación académica, firma digital y CVD para emisión definitiva. ' + PIE_TECNICO,
    },
    campos: [
      { clave: 'destinatario', etiqueta: 'Estudiante / Egresado titular', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'cargoDestinatario', etiqueta: 'Programa de estudios y plan curricular', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'asunto', etiqueta: 'Objeto del certificado', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'referencia', etiqueta: 'Expediente TUPA (CUT)', obligatorio: true, tipo: 'expediente', seccion: 'DATOS' },
      { clave: 'antecedentes', etiqueta: 'Registro académico verificado (acta consolidada, periodo, código matrícula)', obligatorio: true, tipo: 'textarea', seccion: 'ESPECIFICOS' },
      { clave: 'cuerpo', etiqueta: 'Detalle curricular y calificaciones verificadas', obligatorio: true, tipo: 'textarea', seccion: 'ESPECIFICOS' },
      { clave: 'conclusiones', etiqueta: 'Resumen de créditos, horas y promedio ponderado', obligatorio: true, tipo: 'textarea', seccion: 'CIERRE' },
    ],
  },
  {
    codigo: 'CERTIFICADO_IDIOMAS',
    nombre: 'Certificado de idiomas',
    categoria: 'ACADEMICO',
    estadoAprobacion: 'BORRADOR_TECNICO_PENDIENTE_APROBACION',
    oficial: false,
    nomenclaturaSerie: 'CIDI-{ANIO}-SEC-{CORRELATIVO}',
    nomenclaturaConfigurable: true,
    prefijoSugerido: 'CIDI',
    descripcion: 'Borrador técnico de Certificado de Idioma Extranjero (Inglés) sustentado en actas verificadas.',
    permiteDestinatariosMultiples: false,
    permiteDestinatarioExterno: true,
    permiteAnexos: false,
    autoridad: {
      rolEsperado: 'Director General y Secretario Académico',
      areaSugerida: 'SEC',
      requiereFirmaDigital: true,
      requiereAprobacionPrevia: true,
      exigeAutoridadCompetente: true,
      descripcionAutoridad: 'Verificado por Secretaría Académica / Centro de Idiomas y suscrito por Dirección General.',
    },
    estructuraPdf: {
      tituloAntecedentes: 'VERIFICACIÓN ACADÉMICA DE IDIOMA',
      tituloCuerpo: 'CERTIFICACIÓN DE IDIOMA EXTRANJERO',
      tituloConclusiones: 'NIVEL ALCANZADO, HORAS Y PROMEDIO',
    },
    seccionesPorDefecto: {
      encabezadoPrincipal: 'CERTIFICADO DE IDIOMAS',
      subtitulo: 'Acreditación institucional preliminar de idioma extranjero',
      pieNota: 'Requiere validación académica, firma digital y CVD para emisión definitiva. ' + PIE_TECNICO,
    },
    campos: [
      { clave: 'destinatario', etiqueta: 'Titular del certificado', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'cargoDestinatario', etiqueta: 'Idioma y nivel acreditado (ej. Inglés Intermedio B1)', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'asunto', etiqueta: 'Asunto', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'referencia', etiqueta: 'Expediente TUPA (CUT)', obligatorio: true, tipo: 'expediente', seccion: 'DATOS' },
      { clave: 'antecedentes', etiqueta: 'Acta de evaluación y módulos culminados', obligatorio: true, tipo: 'textarea', seccion: 'ESPECIFICOS' },
      { clave: 'cuerpo', etiqueta: 'Detalle de módulos aprobados y texto certificatorio', obligatorio: true, tipo: 'textarea', seccion: 'ESPECIFICOS' },
      { clave: 'conclusiones', etiqueta: 'Total de horas académicas y promedio final', obligatorio: true, tipo: 'textarea', seccion: 'CIERRE' },
    ],
  },
  {
    codigo: 'PAPELETA_ENTREGA',
    nombre: 'Papeleta de entrega / salida',
    categoria: 'ADMINISTRATIVO',
    estadoAprobacion: 'BORRADOR_TECNICO_PENDIENTE_APROBACION',
    oficial: false,
    nomenclaturaSerie: 'PAP-ENT-{ANIO}-{AREA}-{CORRELATIVO}',
    nomenclaturaConfigurable: true,
    prefijoSugerido: 'PAP-ENT',
    descripcion: 'Papeleta institucional de control de salida de personal en comisión o entrega autorizada de documentos/bienes.',
    permiteDestinatariosMultiples: false,
    permiteDestinatarioExterno: true,
    permiteAnexos: false,
    autoridad: {
      rolEsperado: 'Jefe Inmediato / Área de Personal / Responsable',
      areaSugerida: 'PER',
      requiereFirmaDigital: false,
      requiereAprobacionPrevia: true,
      exigeAutoridadCompetente: false,
      descripcionAutoridad: 'Autorizada por jefe inmediato o responsable del área operativa.',
    },
    estructuraPdf: {
      tituloAntecedentes: 'DATOS DE SALIDA / ENTREGA',
      tituloCuerpo: 'MOTIVO Y DETALLE AUTORIZADO',
      tituloConclusiones: 'CONTROL DE HORARIO Y CONFORMIDAD',
      etiquetaFirmasAdicionales: 'V.° B.° CONTROL / RECEPCIÓN',
    },
    seccionesPorDefecto: {
      encabezadoPrincipal: 'PAPELETA DE ENTREGA / SALIDA',
      subtitulo: 'Control administrativo formal de salida o entrega institucional',
      pieNota: PIE_TECNICO,
    },
    campos: [
      { clave: 'destinatario', etiqueta: 'Servidor / Receptor autorizado', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'cargoDestinatario', etiqueta: 'Área / Cargo / Dependencia', obligatorio: false, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'asunto', etiqueta: 'Tipo de papeleta (Comisión de servicio / Entrega)', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'referencia', etiqueta: 'Referencia / Expediente (CUT)', obligatorio: false, tipo: 'expediente', seccion: 'DATOS' },
      { clave: 'horarioSalida', etiqueta: 'Hora de salida, retorno estimado y destino', obligatorio: true, tipo: 'texto', seccion: 'ESPECIFICOS', placeholder: 'Ej. Salida 10:00 h · Retorno 12:30 h · DREU Pucallpa' },
      { clave: 'cuerpo', etiqueta: 'Motivo detallado / relación de bienes o documentos', obligatorio: true, tipo: 'textarea', seccion: 'ESPECIFICOS' },
    ],
  },
  {
    codigo: 'ACUSE_RECEPCION',
    nombre: 'Acuse de recepción',
    categoria: 'ADMINISTRATIVO',
    estadoAprobacion: 'BORRADOR_TECNICO_PENDIENTE_APROBACION',
    oficial: false,
    nomenclaturaSerie: 'ACUSE-{ANIO}-{AREA}-{CORRELATIVO}',
    nomenclaturaConfigurable: true,
    prefijoSugerido: 'ACUSE',
    descripcion: 'Constancia de recepción documental física o digital con fecha, hora, folios, canal y referencia verificable.',
    permiteDestinatariosMultiples: false,
    permiteDestinatarioExterno: true,
    permiteAnexos: false,
    autoridad: {
      rolEsperado: 'Mesa de Partes / Receptor de Área',
      areaSugerida: 'MP',
      requiereFirmaDigital: false,
      requiereAprobacionPrevia: false,
      exigeAutoridadCompetente: false,
      descripcionAutoridad: 'Acuse operativo de recepción documental trazable.',
    },
    estructuraPdf: {
      tituloAntecedentes: 'DATOS DE RECEPCIÓN DOCUMENTAL',
      tituloCuerpo: 'DETALLE DEL DOCUMENTO RECIBIDO',
      tituloConclusiones: 'OBSERVACIONES DE RECEPCIÓN',
    },
    seccionesPorDefecto: {
      encabezadoPrincipal: 'ACUSE DE RECEPCIÓN',
      subtitulo: 'Constancia trazable de recepción documental',
      pieNota: PIE_TECNICO,
    },
    campos: [
      { clave: 'destinatario', etiqueta: 'Remitente / Administrado', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'asunto', etiqueta: 'Documento recibido', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'referencia', etiqueta: 'Expediente / CUT / N.° documento', obligatorio: true, tipo: 'expediente', seccion: 'DATOS' },
      { clave: 'foliosCanal', etiqueta: 'Número de folios, fecha/hora y canal de ingreso', obligatorio: true, tipo: 'texto', seccion: 'ESPECIFICOS', placeholder: 'Ej. 12 folios · 28/11/2026 11:15 h · Mesa de Partes Presencial' },
      { clave: 'cuerpo', etiqueta: 'Descripción de piezas recibidas y estado físico/digital', obligatorio: true, tipo: 'textarea', seccion: 'ESPECIFICOS' },
    ],
  },
];

const registroPlantillas = new Map<string, PlantillaDocumentalDefinicion>(
  CATALOGO_BASE.map((p) => [p.codigo, p]),
);

/**
 * Catálogo extensible de tipos documentales: NO limitado a 18 ni cerrado.
 * Cualquier nuevo tipo institucional se incorpora vía registro dinámico o tabla de BD (M42).
 */
export function listarPlantillasDocumentales(): PlantillaDocumentalDefinicion[] {
  return Array.from(registroPlantillas.values());
}

export function obtenerPlantillaDocumental(codigo: string): PlantillaDocumentalDefinicion | undefined {
  return registroPlantillas.get(String(codigo ?? '').trim().toUpperCase());
}

/**
 * Propuestas técnicas preliminares del Bloque 05 (pendientes de aplicación de M50 y
 * confirmación institucional; TODAS con `oficial: false` y sin alterar las 18 plantillas históricas).
 */
export const PROPUESTAS_PLANTILLAS_BLOQUE05: readonly PlantillaDocumentalDefinicion[] = [
  {
    codigo: 'CARTA',
    nombre: 'Carta institucional',
    categoria: 'COMUNICACION_INTERNA',
    estadoAprobacion: 'BORRADOR_TECNICO_PENDIENTE_APROBACION',
    oficial: false,
    nomenclaturaSerie: 'CARTA-{ANIO}-{AREA}-{CORRELATIVO}',
    nomenclaturaConfigurable: true,
    prefijoSugerido: 'CARTA',
    descripcion: 'Comunicación institucional formal interna o externa para coordinación, respuesta o requerimiento puntual.',
    permiteDestinatariosMultiples: false,
    permiteDestinatarioExterno: true,
    permiteAnexos: true,
    autoridad: {
      rolEsperado: 'Personal institucional competente / Coordinador / Jefe / Secretario',
      areaSugerida: null,
      requiereFirmaDigital: true,
      requiereAprobacionPrevia: false,
      exigeAutoridadCompetente: false,
      descripcionAutoridad: 'Suscrita por el emisor competente según materia.',
    },
    estructuraPdf: {
      tituloAntecedentes: 'REFERENCIA',
      tituloCuerpo: 'CONTENIDO DE LA CARTA',
      tituloConclusiones: 'DESPEDIDA Y CIERRE',
    },
    seccionesPorDefecto: {
      encabezadoPrincipal: 'CARTA',
      subtitulo: 'Comunicación institucional formal',
      pieNota: PIE_TECNICO,
    },
    campos: [
      { clave: 'destinatario', etiqueta: 'Destinatario', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'cargoDestinatario', etiqueta: 'Cargo / Dependencia o entidad', obligatorio: false, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'asunto', etiqueta: 'Asunto', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'referencia', etiqueta: 'Referencia documental (opcional)', obligatorio: false, tipo: 'expediente', seccion: 'DATOS' },
      { clave: 'cuerpo', etiqueta: 'Contenido', obligatorio: true, tipo: 'textarea', seccion: 'ESPECIFICOS' },
      { clave: 'conclusiones', etiqueta: 'Cierre y coordinación', obligatorio: false, tipo: 'textarea', seccion: 'CIERRE' },
    ],
  },
  {
    codigo: 'SOLICITUD_INTERNA',
    nombre: 'Solicitud interna',
    categoria: 'COMUNICACION_INTERNA',
    estadoAprobacion: 'BORRADOR_TECNICO_PENDIENTE_APROBACION',
    oficial: false,
    nomenclaturaSerie: 'SOL-INT-{ANIO}-{AREA}-{CORRELATIVO}',
    nomenclaturaConfigurable: true,
    prefijoSugerido: 'SOL-INT',
    descripcion: 'Solicitud operativa o técnica directa entre dependencias o personal autorizado (soporte, mantenimiento, información o coordinación).',
    permiteDestinatariosMultiples: false,
    permiteDestinatarioExterno: false,
    permiteAnexos: true,
    autoridad: {
      rolEsperado: 'Personal operativo autorizado (secretaria, asistente, docente, técnico, responsable)',
      areaSugerida: null,
      requiereFirmaDigital: false,
      requiereAprobacionPrevia: false,
      exigeAutoridadCompetente: false,
      descripcionAutoridad: 'Puede ser confirmada y enviada directamente por personal operativo autorizado de su dependencia.',
    },
    estructuraPdf: {
      tituloAntecedentes: 'REFERENCIA Y CONTEXTO',
      tituloCuerpo: 'DETALLE DE LA SOLICITUD INTERNA',
      tituloConclusiones: 'JUSTIFICACIÓN Y PLAZO SUGERIDO',
    },
    seccionesPorDefecto: {
      encabezadoPrincipal: 'SOLICITUD INTERNA',
      subtitulo: 'Comunicación operativa directa entre dependencias del IESTP "Suiza"',
      pieNota: PIE_TECNICO,
    },
    campos: [
      { clave: 'destinatario', etiqueta: 'Dependencia o personal destinatario', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'cargoDestinatario', etiqueta: 'Cargo o área de destino', obligatorio: false, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'asunto', etiqueta: 'Asunto de la solicitud', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'referencia', etiqueta: 'Referencia documental (opcional)', obligatorio: false, tipo: 'expediente', seccion: 'DATOS' },
      { clave: 'cuerpo', etiqueta: 'Descripción del requerimiento o incidencia', obligatorio: true, tipo: 'textarea', seccion: 'ESPECIFICOS' },
      { clave: 'conclusiones', etiqueta: 'Justificación operativa / urgencia', obligatorio: false, tipo: 'textarea', seccion: 'CIERRE' },
    ],
  },
  {
    codigo: 'REQUERIMIENTO_MATERIALES',
    nombre: 'Requerimiento de materiales',
    categoria: 'ADMINISTRATIVO',
    estadoAprobacion: 'BORRADOR_TECNICO_PENDIENTE_APROBACION',
    oficial: false,
    nomenclaturaSerie: 'REQ-MAT-{ANIO}-{AREA}-{CORRELATIVO}',
    nomenclaturaConfigurable: true,
    prefijoSugerido: 'REQ-MAT',
    descripcion: 'Propuesta técnica provisional (denominación exacta pendiente de confirmación institucional frente a PAA/PECOSA/"Expedito") para solicitar bienes, insumos o materiales directamente a Abastecimiento con ítems estructurados. No confundir con CONSTANCIA_EXPEDITO académica.',
    permiteDestinatariosMultiples: false,
    permiteDestinatarioExterno: false,
    permiteAnexos: true,
    autoridad: {
      rolEsperado: 'Personal operativo autorizado de dependencia solicitante (p. ej. Secretaria de Coordinación)',
      areaSugerida: 'ABAST',
      requiereFirmaDigital: false,
      requiereAprobacionPrevia: false,
      exigeAutoridadCompetente: false,
      descripcionAutoridad: 'Actuación operativa directa entre dependencia solicitante y Abastecimiento; escala solo para pedidos excepcionales.',
    },
    estructuraPdf: {
      tituloAntecedentes: 'DEPENDENCIA SOLICITANTE Y FINALIDAD',
      tituloCuerpo: 'DETALLE DEL REQUERIMIENTO',
      tituloConclusiones: 'JUSTIFICACIÓN Y LUGAR DE ENTREGA',
    },
    seccionesPorDefecto: {
      encabezadoPrincipal: 'REQUERIMIENTO DE MATERIALES',
      subtitulo: 'Solicitud interna de bienes y materiales — IESTP "Suiza"',
      pieNota: 'Formato preliminar pendiente de ratificación institucional del IESTP "Suiza".',
    },
    campos: [
      { clave: 'destinatario', etiqueta: 'Dependencia destinataria (Abastecimiento)', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'asunto', etiqueta: 'Asunto del requerimiento', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'cuerpo', etiqueta: 'Detalle general / observaciones del pedido', obligatorio: true, tipo: 'textarea', seccion: 'ESPECIFICOS' },
      { clave: 'conclusiones', etiqueta: 'Justificación de uso y lugar de entrega', obligatorio: true, tipo: 'textarea', seccion: 'CIERRE' },
    ],
  },
];

// Incorporar las 3 plantillas preliminares del Bloque 05 (M50 aplicada; todas con oficial: false)
for (const propuesta of PROPUESTAS_PLANTILLAS_BLOQUE05) {
  registroPlantillas.set(propuesta.codigo, propuesta);
}

/**
 * Plantillas complementarias de trazabilidad documental (FASE 1 / M59):
 * Observaciones, Subsanaciones y Cierre/Archivamiento — todas preliminares con oficial: false
 * y correlativo asignado únicamente al emitir (nunca al crear borradores).
 */
export const PLANTILLAS_TRAZABILIDAD_FASE1: readonly PlantillaDocumentalDefinicion[] = [
  {
    codigo: 'OBSERVACION_DOCUMENTAL',
    nombre: 'Observación documental',
    categoria: 'ADMINISTRATIVO',
    estadoAprobacion: 'BORRADOR_TECNICO_PENDIENTE_APROBACION',
    oficial: false,
    nomenclaturaSerie: 'OBS-{ANIO}-{AREA}-{CORRELATIVO}',
    nomenclaturaConfigurable: true,
    prefijoSugerido: 'OBS',
    descripcion: 'Documento de sustento formal para comunicar observaciones administrativas o documentales a subsanar dentro de un expediente.',
    permiteDestinatariosMultiples: false,
    permiteDestinatarioExterno: true,
    permiteAnexos: true,
    autoridad: {
      rolEsperado: 'Personal operativo o responsable del área evaluadora',
      areaSugerida: null,
      requiereFirmaDigital: false,
      requiereAprobacionPrevia: false,
      exigeAutoridadCompetente: false,
      descripcionAutoridad: 'Actuación operativa autenticada del funcionario responsable de la revisión.',
    },
    estructuraPdf: {
      tituloAntecedentes: 'EXPEDIENTE Y DOCUMENTO OBSERVADO',
      tituloCuerpo: 'DETALLE DE OBSERVACIONES FORMULADAS',
      tituloConclusiones: 'REQUISITOS DE SUBSANACIÓN Y PLAZO',
    },
    seccionesPorDefecto: {
      encabezadoPrincipal: 'OBSERVACIÓN DOCUMENTAL',
      subtitulo: 'Comunicación formal de observaciones — IESTP "Suiza"',
      pieNota: PIE_TECNICO,
    },
    campos: [
      { clave: 'destinatario', etiqueta: 'Destinatario (dependencia o administrado)', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'asunto', etiqueta: 'Asunto de la observación', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'referencia', etiqueta: 'Expediente (CUT) / Documento observado', obligatorio: false, tipo: 'expediente', seccion: 'DATOS' },
      { clave: 'cuerpo', etiqueta: 'Detalle puntual de observaciones', obligatorio: true, tipo: 'textarea', seccion: 'ESPECIFICOS' },
      { clave: 'conclusiones', etiqueta: 'Indicaciones para subsanación', obligatorio: false, tipo: 'textarea', seccion: 'CIERRE' },
    ],
  },
  {
    codigo: 'SUBSANACION_DOCUMENTAL',
    nombre: 'Subsanación documental',
    categoria: 'ADMINISTRATIVO',
    estadoAprobacion: 'BORRADOR_TECNICO_PENDIENTE_APROBACION',
    oficial: false,
    nomenclaturaSerie: 'SUB-{ANIO}-{AREA}-{CORRELATIVO}',
    nomenclaturaConfigurable: true,
    prefijoSugerido: 'SUB',
    descripcion: 'Documento de levantamiento o subsanación de observaciones administrativas/documentales vinculado al expediente y a la observación original.',
    permiteDestinatariosMultiples: false,
    permiteDestinatarioExterno: false,
    permiteAnexos: true,
    autoridad: {
      rolEsperado: 'Dependencia o funcionario responsable de subsanar',
      areaSugerida: null,
      requiereFirmaDigital: false,
      requiereAprobacionPrevia: false,
      exigeAutoridadCompetente: false,
      descripcionAutoridad: 'Actuación operativa autenticada de subsanación.',
    },
    estructuraPdf: {
      tituloAntecedentes: 'OBSERVACIÓN DE REFERENCIA',
      tituloCuerpo: 'DESCARGO Y LEVANTAMIENTO DE OBSERVACIONES',
      tituloConclusiones: 'DOCUMENTACIÓN ADJUNTA Y CONFORMIDAD',
    },
    seccionesPorDefecto: {
      encabezadoPrincipal: 'SUBSANACIÓN DOCUMENTAL',
      subtitulo: 'Levantamiento de observaciones — IESTP "Suiza"',
      pieNota: PIE_TECNICO,
    },
    campos: [
      { clave: 'destinatario', etiqueta: 'Dependencia evaluadora destinataria', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'asunto', etiqueta: 'Asunto de la subsanación', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'referencia', etiqueta: 'Expediente (CUT) / Observación respondida', obligatorio: false, tipo: 'expediente', seccion: 'DATOS' },
      { clave: 'cuerpo', etiqueta: 'Detalle de levantamiento de observaciones', obligatorio: true, tipo: 'textarea', seccion: 'ESPECIFICOS' },
      { clave: 'conclusiones', etiqueta: 'Relación de anexos de subsanación', obligatorio: false, tipo: 'textarea', seccion: 'CIERRE' },
    ],
  },
  {
    codigo: 'ACTA_CIERRE_ARCHIVO',
    nombre: 'Documento de cierre y archivamiento',
    categoria: 'ADMINISTRATIVO',
    estadoAprobacion: 'BORRADOR_TECNICO_PENDIENTE_APROBACION',
    oficial: false,
    nomenclaturaSerie: 'CIERRE-{ANIO}-{AREA}-{CORRELATIVO}',
    nomenclaturaConfigurable: true,
    prefijoSugerido: 'CIERRE',
    descripcion: 'Acta o constancia institucional que sustenta el cierre definitivo y pase a archivo de un expediente tras completar las actuaciones autorizadas.',
    permiteDestinatariosMultiples: false,
    permiteDestinatarioExterno: false,
    permiteAnexos: true,
    autoridad: {
      rolEsperado: 'Responsable de área competente / Secretaría Académica / Archivo',
      areaSugerida: null,
      requiereFirmaDigital: true,
      requiereAprobacionPrevia: false,
      exigeAutoridadCompetente: true,
      descripcionAutoridad: 'Sustento formal de cierre y archivamiento emitido por autoridad competente.',
    },
    estructuraPdf: {
      tituloAntecedentes: 'RESUMEN DE ACTUACIONES DEL EXPEDIENTE',
      tituloCuerpo: 'SUSTENTO DE CIERRE Y ARCHIVAMIENTO',
      tituloConclusiones: 'DISPOSICIÓN DE ARCHIVO Y CUSTODIA',
    },
    seccionesPorDefecto: {
      encabezadoPrincipal: 'ACTA DE CIERRE Y ARCHIVAMIENTO',
      subtitulo: 'Cierre documentado de expediente — IESTP "Suiza"',
      pieNota: PIE_TECNICO,
    },
    campos: [
      { clave: 'destinatario', etiqueta: 'Dependencia destinataria / Archivo Central', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'asunto', etiqueta: 'Asunto del cierre y archivamiento', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'referencia', etiqueta: 'Expediente (CUT) a cerrar', obligatorio: true, tipo: 'expediente', seccion: 'DATOS' },
      { clave: 'cuerpo', etiqueta: 'Fundamento de cierre y verificación de actuaciones', obligatorio: true, tipo: 'textarea', seccion: 'ESPECIFICOS' },
      { clave: 'conclusiones', etiqueta: 'Ubicación de custodia / disposiciones finales', obligatorio: false, tipo: 'textarea', seccion: 'CIERRE' },
    ],
  },
  {
    codigo: 'CONTRATO_ALQUILER',
    nombre: 'Contrato de Alquiler Institucional',
    categoria: 'ADMINISTRATIVO',
    estadoAprobacion: 'BORRADOR_TECNICO_PENDIENTE_APROBACION',
    oficial: false,
    nomenclaturaSerie: 'CTR-ALQ-{ANIO}-{AREA}-{CORRELATIVO}',
    nomenclaturaConfigurable: true,
    prefijoSugerido: 'CTR-ALQ',
    descripcion: 'Contrato formal de arrendamiento o cesión temporal de infraestructura/ambientes (prioritariamente SUZ26-011 Galpón Agrícola y SUZ26-015 Ambientes de Alimentación). Jamás se emite ficticiamente firmado.',
    permiteDestinatariosMultiples: false,
    permiteDestinatarioExterno: true,
    permiteAnexos: true,
    autoridad: {
      rolEsperado: 'Dirección General / Unidad Administrativa',
      areaSugerida: 'ADM',
      requiereFirmaDigital: true,
      requiereAprobacionPrevia: true,
      exigeAutoridadCompetente: true,
      descripcionAutoridad: 'Suscripción formal de Dirección General y Unidad Administrativa con verificación previa del área competente.',
    },
    estructuraPdf: {
      tituloAntecedentes: 'IDENTIFICACIÓN DE LAS PARTES Y DEL RECURSO ALQUILABLE',
      tituloCuerpo: 'CLÁUSULAS DE PLAZO, TARIFA, USO AUTORIZADO Y RESPONSABILIDADES',
      tituloConclusiones: 'CONDICIONES DE DEVOLUCIÓN Y SUSCRIPCIÓN',
      etiquetaFirmasAdicionales: 'Firma del Arrendatario / Titular',
    },
    seccionesPorDefecto: {
      encabezadoPrincipal: 'CONTRATO DE ALQUILER INSTITUCIONAL',
      subtitulo: 'Instituto de Educación Superior Tecnológico Público "Suiza" — Pucallpa',
      pieNota: PIE_TECNICO,
    },
    campos: [
      { clave: 'destinatario', etiqueta: 'Arrendatario (Nombres y apellidos / Razón social y DNI/RUC)', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'asunto', etiqueta: 'Objeto y recurso alquilable (ej. Galpón Agrícola / Ambiente de Alimentación)', obligatorio: true, tipo: 'texto', seccion: 'DATOS' },
      { clave: 'referencia', etiqueta: 'Expediente (CUT) y Recibo de Tesorería', obligatorio: true, tipo: 'expediente', seccion: 'DATOS' },
      { clave: 'cuerpo', etiqueta: 'Plazo, campaña/periodo, tarifa TUPA y cláusulas de uso y conservación', obligatorio: true, tipo: 'textarea', seccion: 'ESPECIFICOS' },
      { clave: 'conclusiones', etiqueta: 'Condiciones de entrega, devolución y penalidades', obligatorio: false, tipo: 'textarea', seccion: 'CIERRE' },
    ],
  },
];

for (const plantillaFase1 of PLANTILLAS_TRAZABILIDAD_FASE1) {
  registroPlantillas.set(plantillaFase1.codigo, plantillaFase1);
}

/**
 * Registra o extiende dinámicamente una plantilla documental (evita límite rígido de tipos).
 */
export function registrarPlantillaDocumental(def: PlantillaDocumentalDefinicion): PlantillaDocumentalDefinicion {
  const codigo = def.codigo.trim().toUpperCase();
  const normalizada: PlantillaDocumentalDefinicion = {
    ...def,
    codigo,
    estadoAprobacion: 'BORRADOR_TECNICO_PENDIENTE_APROBACION',
    oficial: false,
    nomenclaturaConfigurable: true,
  };
  registroPlantillas.set(codigo, normalizada);
  return normalizada;
}
