/**
 * Jerarquía Normativa, Organizacional y de Procesos Académicos (MPA / CBC I) para IES y EEST
 * Instituto de Educación Superior Tecnológico Público "Suiza" (Pucallpa, Ucayali)
 *
 * Fuentes Normativas Oficiales Analizadas:
 * 1. Reglamento de la Ley N.° 28044, Ley General de Educación (D.S. N.° 011-2012-ED) — Artículo 137 (Instrumentos de Gestión).
 * 2. RVM N.° 103-2022-MINEDU — Condiciones Básicas de Calidad (Páginas 11, 22 y 23: CBC I Gestión Institucional, MV1 a MV9, Anexo II y Anexo V).
 * 3. Ley N.° 30512 — Ley de Institutos y Escuelas de Educación Superior y de la Carrera Pública de sus Docentes (Páginas 1 a 10: Arts. 1 al 64).
 * 4. Decreto Supremo N.° 010-2017-MINEDU — Reglamento de la Ley N.° 30512 (Título II Régimen Académico Arts. 5-53, Título V Gobierno Arts. 80-82, Título VI Información y Registros Arts. 83-96).
 */

export type CodigoMacroprocesoMpa =
  | 'MPA-01-ADMISION'
  | 'MPA-02-MATRICULA'
  | 'MPA-03-TRANSITO'
  | 'MPA-04-GRADOS_TITULOS'
  | 'MPA-05-EFSRT_CONTINUA'
  | 'MPA-06-GESTION_ADMIN';

export interface InstrumentoGestionIes {
  readonly codigo: string;
  readonly sigla: string;
  readonly nombre: string;
  readonly medioVerificacionRvm: string;
  readonly vigencia: string;
  readonly baseLegal: string;
  readonly proposito: string;
  readonly contenidoMinimo: readonly string[];
  readonly actoAprobacion: string;
}

export interface UnidadOrganicaLey30512 {
  readonly codigo: string;
  readonly nombre: string;
  readonly nivelJerarquico: 1 | 2 | 3;
  readonly tipoUnidad: 'DIRECCION' | 'ORGANO_CONSULTIVO' | 'SECRETARIA' | 'UNIDAD_LINEA' | 'AREA_APOYO' | 'COORDINACION';
  readonly dependeDe: string | null;
  readonly codigoAreaSigd: 'DIR' | 'SDA' | 'CI';
  readonly baseLegal: string;
  readonly funcionesClave: readonly string[];
}

export interface MacroprocesoMpaInfo {
  readonly codigo: CodigoMacroprocesoMpa;
  readonly numero: string;
  readonly nombre: string;
  readonly nombreCorto: string;
  readonly instrumentoRector: string;
  readonly baseLegal: string;
  readonly organoResponsableLey30512: string;
  readonly organoResolutivo: string;
  readonly descripcion: string;
  readonly badgeClass: string;
}

export interface RequisitoDocumentalNormativoIes {
  readonly codigo: string;
  readonly nombre: string;
  readonly descripcion: string;
  readonly obligatorio: boolean;
}

export interface FichaNormativaProcedimiento {
  readonly codigoMacroproceso: CodigoMacroprocesoMpa;
  readonly macroprocesosRelacionados?: readonly CodigoMacroprocesoMpa[];
  readonly macroprocesoNombre: string;
  readonly instrumentoRector: string;
  readonly baseLegalEspecifica: string;
  readonly organoInstructorLey30512: string;
  readonly actoSalida: string;
  readonly requisitosNormativosDs010: readonly string[];
  readonly requisitosDocumentalesPdf?: readonly RequisitoDocumentalNormativoIes[];
  readonly reglaEspecialNormativa?: string;
}

/**
 * 1. JERARQUÍA DE INSTRUMENTOS DE GESTIÓN INSTITUCIONAL
 * Articulación entre el Art. 137 del D.S. N.° 011-2012-ED (Reglamento Ley 28044)
 * y la RVM N.° 103-2022-MINEDU (Págs. 11, 22 y 23 — CBC I: Gestión Institucional).
 */
export const INSTRUMENTOS_GESTION_IES: readonly InstrumentoGestionIes[] = [
  {
    codigo: 'IG-01',
    sigla: 'PEI',
    nombre: 'Proyecto Educativo Institucional',
    medioVerificacionRvm: 'CBC I · Componente 1 · Indicador 1 (MV1, pág. 22)',
    vigencia: 'Mínimo 6 años',
    baseLegal: 'Art. 137 inc. a) D.S. 011-2012-ED • RVM 103-2022-MINEDU (pág. 11, 22 y Anexo V num. 1)',
    proposito: 'Instrumento estratégico rector que define la identidad, diagnóstico, objetivos estratégicos, propuesta pedagógica (que integra al PCI en Educación Superior) y propuesta de gestión del IES.',
    contenidoMinimo: [
      'Identidad institucional (misión, visión y valores alineados al Art. 3 de la Ley 30512)',
      'Diagnóstico institucional situacional (FODA / PESTEL)',
      'Objetivos estratégicos medibles',
      'Propuesta pedagógica basada en enfoque por competencias y modalidades del servicio',
      'Propuesta de gestión y estructura organizativa',
    ],
    actoAprobacion: 'Resolución Directoral emitida por el Director General (con opinión del Consejo Asesor, Art. 30 Ley 30512)',
  },
  {
    codigo: 'IG-02',
    sigla: 'PAT',
    nombre: 'Plan Anual de Trabajo',
    medioVerificacionRvm: 'CBC I · Componente 1 · Indicador 2 (MV2, pág. 22)',
    vigencia: '1 año calendario completo',
    baseLegal: 'Art. 137 inc. b) D.S. 011-2012-ED • RVM 103-2022-MINEDU (pág. 11, 22 y Anexo V num. 2)',
    proposito: 'Concreta los objetivos estratégicos del PEI en actividades y tareas mensuales, metas, cronograma, áreas responsables (coherentes con el MPP) y presupuesto anual.',
    contenidoMinimo: [
      'Objetivos anuales concretos y medibles',
      'Indicadores y metas anuales',
      'Actividades y tareas con programación mensual',
      'Cronograma y áreas responsables vinculadas al MPP',
      'Presupuesto requerido por actividad (bienes y servicios)',
    ],
    actoAprobacion: 'Resolución Directoral emitida por el Director General',
  },
  {
    codigo: 'IG-03',
    sigla: 'RI',
    nombre: 'Reglamento Interno / Institucional',
    medioVerificacionRvm: 'CBC I · Componente 1 · Indicador 3 (MV3, pág. 22)',
    vigencia: 'Permanente (actualizable por ampliación o reforma normativa)',
    baseLegal: 'Art. 137 inc. a) D.S. 011-2012-ED • Ley 30512 Art. 42.h • RVM 103-2022-MINEDU (pág. 11, 22 y Anexo V num. 3)',
    proposito: 'Regula la organización y funcionamiento integral del IES: derechos, deberes, estímulos, régimen disciplinario y prevención/atención de violencia y hostigamiento sexual.',
    contenidoMinimo: [
      'Derechos, deberes, obligaciones y estímulos de docentes, administrativos y estudiantes',
      'Faltas y medidas disciplinarias de la comunidad educativa',
      'Protocolo de prevención, atención y sanción del hostigamiento sexual (RM 428-2018-MINEDU)',
      'Disposiciones sobre admisión promocional, reserva, licencia de estudios, evaluación y convalidación',
      'Mecanismo de difusión pública a través del Portal Institucional',
    ],
    actoAprobacion: 'Resolución Directoral emitida por el Director General',
  },
  {
    codigo: 'IG-04',
    sigla: 'MPP',
    nombre: 'Manual de Perfil de Puestos',
    medioVerificacionRvm: 'CBC I · Componente 1 · Indicador 4 (MV4, pág. 22)',
    vigencia: 'Permanente (alineado a la estructura orgánica vigente)',
    baseLegal: 'Ley 30512 Arts. 29, 30, 31 y 33 • RVM 103-2022-MINEDU (pág. 11, 22 y Anexo V num. 4)',
    proposito: 'Materializa la estructura organizativa del IES (organigrama) y define los puestos, perfiles, funciones específicas y relaciones jerárquicas de autoridad, responsabilidad y coordinación.',
    contenidoMinimo: [
      'Organigrama institucional conforme al Art. 29 de la Ley 30512',
      'Perfiles de puestos de Dirección General, Unidades, Áreas y Secretaría Académica',
      'Funciones específicas, dependencia jerárquica y requisitos (Ley 30512 Art. 31, Ley 29988)',
      'Designación de funciones de seguimiento de denuncias de hostigamiento sexual',
    ],
    actoAprobacion: 'Resolución Directoral emitida por el Director General',
  },
  {
    codigo: 'IG-05',
    sigla: 'MPA',
    nombre: 'Manual de Procesos Académicos',
    medioVerificacionRvm: 'CBC I · Componente 2 · Indicador 5 (MV5, pág. 23)',
    vigencia: 'Permanente (articulado con el TUPA y el RI)',
    baseLegal: 'D.S. 010-2017-MINEDU Cap. IV-VIII (Arts. 24-48) • RVM 103-2022-MINEDU (pág. 11, 23 y Anexo V num. 5)',
    proposito: 'Eje operativo de los trámites del SIGD: desarrolla de forma secuencial y gráfica todos los procedimientos del régimen académico, sus requisitos, costos, plazos de atención, formularios y formatos.',
    contenidoMinimo: [
      'Flujogramas secuenciales y requisitos de: admisión, matrícula, reserva de matrícula, licencia de estudios y reincorporación',
      'Procedimientos de: convalidación, traslados internos y externos, evaluación y EFSRT',
      'Procedimientos de: obtención de certificados, grados, títulos, rectificaciones y duplicados',
      'Procedimientos de: formación continua, otorgamiento de becas, costos, plazos de atención y formatos',
    ],
    actoAprobacion: 'Resolución Directoral emitida por el Director General y publicación en Portal Institucional',
  },
  {
    codigo: 'IG-06',
    sigla: 'MSRA / SIGD',
    nombre: 'Manual y Sistema de Registro de Información Académica y Documentaria',
    medioVerificacionRvm: 'CBC I · Componente 3 · Indicador 6 (MV6 y MV7, pág. 23)',
    vigencia: 'Operación continua 24x7 auditable por el MINEDU',
    baseLegal: 'Ley 30512 Art. 39 • D.S. 010-2017-MINEDU Arts. 83-85 • RVM 103-2022-MINEDU (pág. 11, 23 y Anexo II MV6/MV7)',
    proposito: 'Soporte informático auditable que gestiona, administra y registra la información académica y los trámites documentarios, con roles diferenciados y emisión de reportes oficiales.',
    contenidoMinimo: [
      'Perfiles de usuario diferenciados (como mínimo Administrador, Docente/Especialista y Estudiante/Ciudadano)',
      'Registro oficial auditable de admisión, matrícula, notas, certificados, grados, títulos y seguimiento de egresados',
      'Manual descriptivo y gráfico de uso y generación de reportes al MINEDU / DRE',
    ],
    actoAprobacion: 'Resolución Directoral emitida por el Director General',
  },
  {
    codigo: 'IG-07',
    sigla: 'PORTAL / TUPA',
    nombre: 'Portal Institucional de Transparencia y TUPA',
    medioVerificacionRvm: 'CBC I · Componente 3 · Indicador 7 (MV8, pág. 23)',
    vigencia: 'Publicación permanente y actualizada',
    baseLegal: 'Ley 30512 Art. 42 • D.S. 010-2017-MINEDU Arts. 37 y 48 • RVM 103-2022-MINEDU (pág. 11 y 23)',
    proposito: 'Garantiza la transparencia pública de los procedimientos administrativos (TUPA), tasas, becas, programas de estudio, cuerpo docente, reglamento interno y vigencia del licenciamiento.',
    contenidoMinimo: [
      'Texto Único de Procedimientos Administrativos (TUPA) para IES públicos (Art. 42.j Ley 30512)',
      'Relación de derechos, tasas y montos que deben realizar los estudiantes (Art. 42.b Ley 30512)',
      'Estatuto o Reglamento Institucional y vigencia de licenciamiento (Art. 42.g-h Ley 30512)',
      'Número de ingresantes, matriculados y egresados, programas de estudios y plana docente',
    ],
    actoAprobacion: 'Aprobación normativa del TUPA regional/institucional y actualización continua en portal web',
  },
  {
    codigo: 'IG-08',
    sigla: 'PSV',
    nombre: 'Plan de Seguridad y Vigilancia Institucional',
    medioVerificacionRvm: 'CBC I · Componente 4 · Indicador 8 (MV9, pág. 23)',
    vigencia: 'Anual / Permanente',
    baseLegal: 'RVM 103-2022-MINEDU (pág. 12 y 23 — CBC I Componente 4, Indicador 8)',
    proposito: 'Garantiza la integridad física, psicológica y material de los miembros de la comunidad educativa y el resguardo del patrimonio institucional.',
    contenidoMinimo: [
      'Protocolos de seguridad física, vigilancia y control de accesos a locales',
      'Mecanismos de prevención de riesgos y atención de emergencias',
      'Resguardo del patrimonio, equipamiento y acervo documentario (Art. 83.4 D.S. 010-2017)',
    ],
    actoAprobacion: 'Resolución Directoral emitida por el Director General',
  },
];

/**
 * 2. JERARQUÍA ORGANIZACIONAL DEL IES PÚBLICO
 * Conforme a los Artículos 29 al 36 de la Ley N.° 30512 (págs. 5-7),
 * Artículos 80 al 82 del D.S. N.° 010-2017-MINEDU y MV4 (MPP) de la RVM N.° 103-2022-MINEDU.
 */
export const JERARQUIA_ORGANICA_LEY_30512: readonly UnidadOrganicaLey30512[] = [
  {
    codigo: 'DIR',
    nombre: 'Dirección General',
    nivelJerarquico: 1,
    tipoUnidad: 'DIRECCION',
    dependeDe: null,
    codigoAreaSigd: 'DIR',
    baseLegal: 'Ley 30512 Art. 29 inc. a), Arts. 31, 32 y 33 • D.S. 010-2017-MINEDU Art. 80',
    funcionesClave: [
      'Representante legal y máxima autoridad institucional (conducción académica y administrativa)',
      'Suscribir Resoluciones Directorales, certificados modulares, grados de Bachiller Técnico y Títulos a nombre de la Nación (Art. 88.2 D.S. 010-2017)',
      'Aprobar los instrumentos de gestión (PEI, PAT, RI, MPP, MPA) y proponer el presupuesto anual',
      'Firmar convenios de cooperación interinstitucional y de formación dual/EFSRT',
    ],
  },
  {
    codigo: 'CA',
    nombre: 'Consejo Asesor',
    nivelJerarquico: 1,
    tipoUnidad: 'ORGANO_CONSULTIVO',
    dependeDe: 'DIR',
    codigoAreaSigd: 'DIR',
    baseLegal: 'Ley 30512 Art. 29 inc. b) y Art. 30 • D.S. 010-2017-MINEDU Art. 81',
    funcionesClave: [
      'Asesorar al Director General en materias formativas e institucionales (participación ad honorem)',
      'Proponer, monitorear y supervisar el PEI, los documentos de gestión y el presupuesto anual',
      'Integrado por responsables de unidades y áreas, Secretario Académico, coordinadores de programas, 1 representante estudiantil y hasta 5 representantes del sector empresarial/profesional',
    ],
  },
  {
    codigo: 'SA',
    nombre: 'Secretaría Académica',
    nivelJerarquico: 2,
    tipoUnidad: 'SECRETARIA',
    dependeDe: 'DIR',
    codigoAreaSigd: 'SDA',
    baseLegal: 'Ley 30512 Art. 29 inc. i) y Art. 34 • D.S. 010-2017-MINEDU Arts. 82 y 83-95',
    funcionesClave: [
      'Organizar y administrar los servicios de registro académico y administrativo institucional',
      'Custodiar el acervo documentario oficial: admisión, matrícula, actas de evaluación, sílabos, certificados, grados y títulos (Art. 83 D.S. 010-2017)',
      'Instruir y proyectar resoluciones de convalidación, reserva de matrícula, licencia de estudios, reincorporación, traslados, rectificaciones y titulación',
      'Gestionar el reporte semestral de matrícula y registro de notas (30 días hábiles) ante el MINEDU (Art. 85 D.S. 010-2017)',
    ],
  },
  {
    codigo: 'SDA',
    nombre: 'Unidad Académica (Subdirección Académica)',
    nivelJerarquico: 2,
    tipoUnidad: 'UNIDAD_LINEA',
    dependeDe: 'DIR',
    codigoAreaSigd: 'SDA',
    baseLegal: 'Ley 30512 Art. 29 inc. c) y Art. 34 • D.S. 010-2017-MINEDU Arts. 80.3 y 82',
    funcionesClave: [
      'Planificar, supervisar y evaluar el desarrollo de las actividades académicas y planes de estudio modulares',
      'Dirigir las Áreas Académicas / Coordinaciones de los Programas de Estudios conducentes a grado y título',
      'Emitir dictámenes técnicos académicos de convalidación, suficiencia profesional, trabajo de aplicación y EFSRT',
    ],
  },
  {
    codigo: 'UI',
    nombre: 'Unidad de Investigación',
    nivelJerarquico: 2,
    tipoUnidad: 'UNIDAD_LINEA',
    dependeDe: 'DIR',
    codigoAreaSigd: 'SDA',
    baseLegal: 'Ley 30512 Art. 21 y Art. 29 inc. d) • D.S. 010-2017-MINEDU Arts. 49-51',
    funcionesClave: [
      'Promover, planificar, desarrollar, supervisar y evaluar actividades de investigación aplicada e innovación tecnológica',
      'Resguardar la propiedad intelectual e integridad científica de los proyectos de estudiantes y docentes',
    ],
  },
  {
    codigo: 'UFC',
    nombre: 'Unidad de Formación Continua y Centro de Idiomas',
    nivelJerarquico: 2,
    tipoUnidad: 'UNIDAD_LINEA',
    dependeDe: 'DIR',
    codigoAreaSigd: 'CI',
    baseLegal: 'Ley 30512 Art. 17 y Art. 29 inc. e) • D.S. 010-2017-MINEDU Arts. 20-22 y 44',
    funcionesClave: [
      'Planificar, organizar, ejecutar y evaluar los programas de formación continua, capacitación y actualización',
      'Conducir el Centro de Idiomas (CI): evaluación de suficiencia y cursos de idioma extranjero o lengua originaria requeridos para el Bachiller Técnico (Art. 15.1.a Ley 30512)',
    ],
  },
  {
    codigo: 'UBE',
    nombre: 'Unidad de Bienestar y Empleabilidad (y Comité de Defensa del Estudiante)',
    nivelJerarquico: 2,
    tipoUnidad: 'UNIDAD_LINEA',
    dependeDe: 'DIR',
    codigoAreaSigd: 'SDA',
    baseLegal: 'Ley 30512 Art. 29 inc. f) y Art. 41 • D.S. 010-2017-MINEDU Art. 96 • RVM 103-2022 MV3',
    funcionesClave: [
      'Orientación profesional, tutoría, consejería, becas, bolsa de trabajo y bolsa de prácticas / EFSRT',
      'Administrar el registro de seguimiento e inserción laboral de egresados y reportarlo al MINEDU y DRE (Art. 96 D.S. 010-2017)',
      'Conformar el Comité de Defensa del Estudiante para la prevención y atención de casos de acoso, hostigamiento sexual y discriminación',
    ],
  },
  {
    codigo: 'AC',
    nombre: 'Área de Calidad',
    nivelJerarquico: 2,
    tipoUnidad: 'AREA_APOYO',
    dependeDe: 'DIR',
    codigoAreaSigd: 'DIR',
    baseLegal: 'Ley 30512 Art. 27 y Art. 29 inc. h) • RVM 103-2022-MINEDU CBC I-VI',
    funcionesClave: [
      'Aseguramiento permanente de la calidad del servicio académico y administrativo institucional',
      'Monitoreo del cumplimiento de las Condiciones Básicas de Calidad (CBC) para renovación de licenciamiento y acreditación',
    ],
  },
  {
    codigo: 'ADM',
    nombre: 'Área de Administración (Tesorería, Mesa de Partes y Centros de Producción)',
    nivelJerarquico: 2,
    tipoUnidad: 'AREA_APOYO',
    dependeDe: 'DIR',
    codigoAreaSigd: 'DIR',
    baseLegal: 'Ley 30512 Art. 29 inc. g), Arts. 35 y 36 • D.S. 010-2017-MINEDU Arts. 97 y 98',
    funcionesClave: [
      'Gestionar y administrar los recursos económicos, humanos, logísticos y de infraestructura del instituto',
      'Recaudar y administrar los Recursos Directamente Recaudados (RDR / Tasas TUPA y Centros de Producción) exclusivamente para funcionamiento y mantenimiento (Art. 98 D.S. 010-2017)',
      'Conducir la recepción documental (Mesa de Partes), el Archivo Central y la Caja/Tesorería',
    ],
  },
  {
    codigo: 'PE-COORD',
    nombre: 'Áreas Académicas / Coordinaciones de Programas de Estudios y EFSRT',
    nivelJerarquico: 3,
    tipoUnidad: 'COORDINACION',
    dependeDe: 'SDA',
    codigoAreaSigd: 'SDA',
    baseLegal: 'Ley 30512 Art. 10 y Art. 29 inc. c) • D.S. 010-2017-MINEDU Arts. 11, 13 y 14',
    funcionesClave: [
      'Ejecutar las actividades propias de cada Programa de Estudios conducente a grado y título (ej. Desarrollo de Sistemas de Información)',
      'Evaluar sílabos en procesos de convalidación de unidades didácticas y supervisar las Experiencias Formativas en Situaciones Reales de Trabajo (EFSRT)',
    ],
  },
];

/**
 * 3. MACROPROCESOS DEL MANUAL DE PROCESOS ACADÉMICOS (MPA) Y GESTIÓN INSTITUCIONAL
 * RVM N.° 103-2022-MINEDU (Pág. 11 num. 6.1.3.b, Pág. 23 MV5 y Anexo V num. 5)
 * y D.S. N.° 010-2017-MINEDU (Capítulos IV al X).
 */
export const MACROPROCESOS_MPA_REGIMEN_ACADEMICO: readonly MacroprocesoMpaInfo[] = [
  {
    codigo: 'MPA-01-ADMISION',
    numero: 'MPA-01',
    nombre: 'Admisión y Acceso a la Educación Superior',
    nombreCorto: '1. Admisión y Acceso',
    instrumentoRector: 'MPA + RI (RVM 103-2022 MV3 y MV5)',
    baseLegal: 'Ley 30512 Arts. 14 y 18 • D.S. 010-2017-MINEDU Cap. IV (Arts. 24-26) y Art. 38',
    organoResponsableLey30512: 'Unidad Académica (SDA) / Secretaría Académica',
    organoResolutivo: 'Dirección General (DIR)',
    descripcion: 'Determinación de vacantes (aprobadas por la DRE), convocatoria y admisión en modalidades Ordinaria, por Exoneración (deportistas, talentos, servicio militar / titulados) e Ingreso Extraordinario (PRONABEC).',
    badgeClass: 'bg-blue-50 text-blue-800 border-blue-200',
  },
  {
    codigo: 'MPA-02-MATRICULA',
    numero: 'MPA-02',
    nombre: 'Matrícula, Reserva, Licencia de Estudios y Reincorporación',
    nombreCorto: '2. Matrícula y Permanencia',
    instrumentoRector: 'MPA + RI (RVM 103-2022 MV3 y MV5)',
    baseLegal: 'D.S. 010-2017-MINEDU Cap. V (Arts. 27-28), Arts. 39-40 y Art. 85.2',
    organoResponsableLey30512: 'Secretaría Académica / Unidad Académica (SDA)',
    organoResolutivo: 'Dirección General (DIR) / Subdirección Académica (SDA)',
    descripcion: 'Matrícula de ingresantes y regular por ciclo, reserva de matrícula antes de finalizar el plazo, licencia de estudios por causa justificada (máx. 4 ciclos acumulados en IES públicos) y reincorporación sujeta a vacante.',
    badgeClass: 'bg-teal-50 text-teal-800 border-teal-200',
  },
  {
    codigo: 'MPA-03-TRANSITO',
    numero: 'MPA-03',
    nombre: 'Convalidación, Traslados y Evaluación Académica',
    nombreCorto: '3. Convalidación, Traslados y Evaluación',
    instrumentoRector: 'MPA + Propuesta Pedagógica PEI (RVM 103-2022 MV1 y MV5)',
    baseLegal: 'Ley 30512 Arts. 18 y 20 • D.S. 010-2017-MINEDU Arts. 19, 29-30, 41-43 y 52-53',
    organoResponsableLey30512: 'Unidad Académica (SDA) / Coordinación de Programa de Estudios',
    organoResolutivo: 'Dirección General (DIR — RD obligatoria en Convalidación Art. 29.4 y Traslados)',
    descripcion: 'Convalidación de unidades didácticas (entre planes, por competencias o desde CETPRO), traslado interno y externo (habiendo concluido al menos 1 ciclo académico) y evaluaciones de recuperación, cargo o extraordinarias.',
    badgeClass: 'bg-purple-50 text-purple-800 border-purple-200',
  },
  {
    codigo: 'MPA-04-GRADOS_TITULOS',
    numero: 'MPA-04',
    nombre: 'Certificaciones, Grados, Títulos, Rectificaciones y Duplicados',
    nombreCorto: '4. Grados, Títulos y Certificados',
    instrumentoRector: 'MPA (RVM 103-2022 MV5)',
    baseLegal: 'Ley 30512 Arts. 15, 16, 19 y 40 • D.S. 010-2017-MINEDU Cap. VII (Arts. 31-37), Arts. 44-47 y 87-94',
    organoResponsableLey30512: 'Secretaría Académica / Unidad Académica (SDA)',
    organoResolutivo: 'Dirección General (DIR) + Registro Nacional MINEDU',
    descripcion: 'Emisión de Certificados de Estudios, Certificados Modulares (máx. 30 días hábiles), Constancias, Grado de Bachiller Técnico (≥120 créditos + idioma), Título Profesional Técnico, rectificación de nombres/apellidos y duplicados.',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  {
    codigo: 'MPA-05-EFSRT_CONTINUA',
    numero: 'MPA-05',
    nombre: 'EFSRT, Formación Continua y Centro de Idiomas',
    nombreCorto: '5. EFSRT, Idiomas y Formación Continua',
    instrumentoRector: 'MPA + PEI (RVM 103-2022 MV1 y MV5)',
    baseLegal: 'Ley 30512 Arts. 10, 12-13, 17 y 29.e • D.S. 010-2017-MINEDU Arts. 14, 20-22 y 44',
    organoResponsableLey30512: 'Unidad Académica (SDA) / Unidad de Formación Continua / Centro de Idiomas (CI)',
    organoResolutivo: 'Dirección General (DIR) / Subdirección Académica (SDA)',
    descripcion: 'Supervisión de Experiencias Formativas en Situaciones Reales de Trabajo (EFSRT por módulo), cursos y exámenes de suficiencia del Centro de Idiomas (Inglés/Portugués) y programas de formación continua.',
    badgeClass: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  },
  {
    codigo: 'MPA-06-GESTION_ADMIN',
    numero: 'MPA-06',
    nombre: 'Gestión Institucional, Transparencia y Recursos Directamente Recaudados',
    nombreCorto: '6. Gestión Administrativa y Servicios',
    instrumentoRector: 'PAT + RI + TUPA (RVM 103-2022 MV2, MV3 y MV8)',
    baseLegal: 'Ley 30512 Art. 29.g y Art. 42 • D.S. 010-2017-MINEDU Arts. 48, 95 y 98 • TUO Ley 27806',
    organoResponsableLey30512: 'Dirección General (DIR) / Área de Administración y Tesorería',
    organoResolutivo: 'Dirección General (DIR)',
    descripcion: 'Constancia de no adeudar, acceso a la información pública, expedición de carnés y distintivos, y gestión de Recursos Directamente Recaudados (RDR: alquiler de infraestructura y centros de producción) destinados al mantenimiento del IES.',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
];

/**
 * Mapa explícito de correspondencia normativa para los procedimientos del TUPA 2026 del IESTP "Suiza".
 * Vincula cada trámite con su Macroproceso del MPA (RVM 103-2022 MV5), los artículos exactos de la
 * Ley 30512 y del D.S. 010-2017-MINEDU, los requisitos documentales obligatorios del Cap. VIII y su acto resolutivo.
 */
const MAPA_NORMATIVO_ESPECIFICO: Readonly<Record<string, FichaNormativaProcedimiento>> = {
  'p1-fila-01': {
    codigoMacroproceso: 'MPA-05-EFSRT_CONTINUA',
    macroprocesoNombre: '5. EFSRT, Idiomas y Formación Continua',
    instrumentoRector: 'MPA + Plan de Estudios (RVM 103-2022 MV5)',
    baseLegalEspecifica: 'Ley 30512 Art. 10 • D.S. 010-2017-MINEDU Art. 14.1.c',
    organoInstructorLey30512: 'Unidad Académica (SDA) / Coordinación de Programa de Estudios',
    actoSalida: 'Ficha de Supervisión y Constancia de Prácticas Iniciales',
    requisitosNormativosDs010: ['Control de cumplimiento de horas prácticas en el Área Académica'],
  },
  'p1-fila-02': {
    codigoMacroproceso: 'MPA-05-EFSRT_CONTINUA',
    macroprocesoNombre: '5. EFSRT, Idiomas y Formación Continua',
    instrumentoRector: 'MPA + Plan de Estudios (RVM 103-2022 MV5)',
    baseLegalEspecifica: 'Ley 30512 Art. 10 • D.S. 010-2017-MINEDU Art. 14.1.c',
    organoInstructorLey30512: 'Unidad Académica (SDA) / Coordinación de Programa de Estudios',
    actoSalida: 'Ficha de Supervisión y Constancia de Prácticas Intermedias',
    requisitosNormativosDs010: ['Control de cumplimiento de horas prácticas en el Área Académica'],
  },
  'p1-fila-03': {
    codigoMacroproceso: 'MPA-05-EFSRT_CONTINUA',
    macroprocesoNombre: '5. EFSRT, Idiomas y Formación Continua',
    instrumentoRector: 'MPA + Plan de Estudios (RVM 103-2022 MV5)',
    baseLegalEspecifica: 'Ley 30512 Art. 10 • D.S. 010-2017-MINEDU Art. 14.1.c',
    organoInstructorLey30512: 'Unidad Académica (SDA) / Coordinación de Programa de Estudios',
    actoSalida: 'Ficha de Supervisión y Constancia de Prácticas Finales',
    requisitosNormativosDs010: ['Control de cumplimiento de horas prácticas en el Área Académica'],
  },
  'p1-fila-04': {
    codigoMacroproceso: 'MPA-05-EFSRT_CONTINUA',
    macroprocesoNombre: '5. EFSRT, Idiomas y Formación Continua',
    instrumentoRector: 'MPA + Plan de Estudios Modular (RVM 103-2022 Anexo V num. 5.a)',
    baseLegalEspecifica: 'Ley 30512 Art. 10 y 12-13 • D.S. 010-2017-MINEDU Art. 14.1.c y Art. 17',
    organoInstructorLey30512: 'Unidad Académica (SDA) / Unidad de Bienestar y Empleabilidad',
    actoSalida: 'Informe de Supervisión y Evaluación de EFSRT por Módulo Formativo',
    requisitosNormativosDs010: [
      'Informe del Área Académica designando docente supervisor de EFSRT',
      'Convenio o carta de presentación en centro laboral o proyecto productivo institucional',
    ],
  },
  'p1-fila-05': {
    codigoMacroproceso: 'MPA-04-GRADOS_TITULOS',
    macroprocesosRelacionados: ['MPA-04-GRADOS_TITULOS', 'MPA-05-EFSRT_CONTINUA'],
    macroprocesoNombre: '4. Grados, Títulos y Certificados',
    instrumentoRector: 'MPA (RVM 103-2022 pág. 11, 23 MV5 y Anexo V num. 5)',
    baseLegalEspecifica: 'Ley 30512 Art. 19 • D.S. 010-2017-MINEDU Art. 14.2, Art. 35 y Art. 37',
    organoInstructorLey30512: 'Secretaría Académica / Unidad Académica (SDA)',
    actoSalida: 'Certificado Modular suscrito por Dirección General y registrado en el IES',
    requisitosNormativosDs010: [
      'Solicitud dirigida al Director General indicando módulo formativo culminado (Art. 37 D.S. 010-2017)',
      'Acreditación de aprobación de todas las unidades didácticas y EFSRT del módulo formativo (Art. 14.2 y 35.1)',
    ],
    requisitosDocumentalesPdf: [
      {
        codigo: 'REQ-MOD-02',
        nombre: 'Constancia o Informe de aprobación de Experiencias Formativas en Situaciones Reales de Trabajo (EFSRT) del módulo',
        descripcion: 'Documento en PDF emitido o visado por el Área Académica que acredita haber cumplido y aprobado las horas de EFSRT del módulo formativo (Art. 14.2 y 35.1 D.S. 010-2017-MINEDU y TUPA pág. 1).',
        obligatorio: true,
      },
    ],
    reglaEspecialNormativa: 'Art. 35.2 D.S. 010-2017: La expedición del certificado modular no debe exceder los treinta (30) días hábiles luego de cumplidos los requisitos.',
  },
  'p1-fila-06': {
    codigoMacroproceso: 'MPA-05-EFSRT_CONTINUA',
    macroprocesosRelacionados: ['MPA-05-EFSRT_CONTINUA'],
    macroprocesoNombre: '5. EFSRT, Idiomas y Formación Continua',
    instrumentoRector: 'MPA (RVM 103-2022 MV5 y Anexo V num. 5)',
    baseLegalEspecifica: 'Ley 30512 Art. 15.1.a y Art. 17 • D.S. 010-2017-MINEDU Arts. 20-22 y 44',
    organoInstructorLey30512: 'Unidad de Formación Continua / Centro de Idiomas (CI) y Subdirección Académica (SDA)',
    actoSalida: 'Certificado Oficial de Suficiencia de Idioma Inglés con V/B y Firma Digital de Dirección General',
    requisitosNormativosDs010: [
      'Solicitud dirigida al Director General del IES (Art. 44 D.S. 010-2017)',
      'Aprobación de la evaluación de suficiencia o programa del Centro de Idiomas (requisito obligatorio para el Grado de Bachiller Técnico según Art. 15.1.a Ley 30512)',
    ],
    requisitosDocumentalesPdf: [],
  },
  'p1-fila-07': {
    codigoMacroproceso: 'MPA-05-EFSRT_CONTINUA',
    macroprocesoNombre: '5. EFSRT, Idiomas y Formación Continua',
    instrumentoRector: 'MPA + RI (RVM 103-2022 Anexo V num. 5.a)',
    baseLegalEspecifica: 'Ley 30512 Art. 15.1.a y Art. 17 • D.S. 010-2017-MINEDU Arts. 20-22',
    organoInstructorLey30512: 'Unidad de Formación Continua / Centro de Idiomas (CI)',
    actoSalida: 'Matrícula y Certificación de Programa de Formación Continua en Idiomas (Alumnos)',
    requisitosNormativosDs010: ['Inscripción en el Centro de Idiomas y comprobante de pago de tasa TUPA'],
  },
  'p1-fila-08': {
    codigoMacroproceso: 'MPA-05-EFSRT_CONTINUA',
    macroprocesoNombre: '5. EFSRT, Idiomas y Formación Continua',
    instrumentoRector: 'MPA + RI (RVM 103-2022 Anexo V num. 5.a)',
    baseLegalEspecifica: 'Ley 30512 Art. 17 y 29.e • D.S. 010-2017-MINEDU Arts. 20-22',
    organoInstructorLey30512: 'Unidad de Formación Continua / Centro de Idiomas (CI)',
    actoSalida: 'Matrícula y Certificación de Programa de Formación Continua en Idiomas (Externos)',
    requisitosNormativosDs010: ['Inscripción en el Centro de Idiomas y comprobante de pago de tasa TUPA'],
  },
  'p1-fila-09': {
    codigoMacroproceso: 'MPA-05-EFSRT_CONTINUA',
    macroprocesoNombre: '5. EFSRT, Idiomas y Formación Continua',
    instrumentoRector: 'MPA (RVM 103-2022 Anexo V num. 5.a)',
    baseLegalEspecifica: 'Ley 30512 Art. 15.1.a • D.S. 010-2017-MINEDU Arts. 19 y 22',
    organoInstructorLey30512: 'Unidad de Formación Continua / Centro de Idiomas (CI)',
    actoSalida: 'Acta de Evaluación de Suficiencia de Idioma Extranjero (Inglés / Portugués)',
    requisitosNormativosDs010: ['Solicitud de evaluación de suficiencia y comprobante de pago en Tesorería'],
  },
  'p1-fila-10': {
    codigoMacroproceso: 'MPA-01-ADMISION',
    macroprocesoNombre: '1. Admisión y Acceso',
    instrumentoRector: 'MPA + RI (RVM 103-2022 MV3 y MV5)',
    baseLegalEspecifica: 'Ley 30512 Art. 14 y 17 • D.S. 010-2017-MINEDU Arts. 20 y 25',
    organoInstructorLey30512: 'Unidad de Formación Continua / Comisión de Admisión',
    actoSalida: 'Constancia de Matrícula en Centro Pre-Tecnológico (CEPRETEC)',
    requisitosNormativosDs010: ['Ficha de inscripción CEPRETEC y comprobante de pago en Tesorería'],
  },
  'p4-fila-01': {
    codigoMacroproceso: 'MPA-06-GESTION_ADMIN',
    macroprocesoNombre: '6. Gestión Administrativa y Servicios',
    instrumentoRector: 'MPA + TUPA (RVM 103-2022 Anexo V num. 5.a: Formularios y Formatos)',
    baseLegalEspecifica: 'TUO Ley 27444 Art. 113 y 165 • RVM 103-2022-MINEDU Anexo V num. 5.a',
    organoInstructorLey30512: 'Área de Administración / Mesa de Partes (DIR)',
    actoSalida: 'Formulario Único de Trámite (FUT) Oficial',
    requisitosNormativosDs010: ['Formato estándar institucional para presentación de peticiones administrativas'],
  },
  'p4-fila-02': {
    codigoMacroproceso: 'MPA-06-GESTION_ADMIN',
    macroprocesoNombre: '6. Gestión Administrativa y Servicios',
    instrumentoRector: 'MPA + RI (RVM 103-2022 MV3 y MV5)',
    baseLegalEspecifica: 'Ley 30512 Art. 29.g • D.S. 010-2017-MINEDU Art. 36 y 98',
    organoInstructorLey30512: 'Área de Administración / Tesorería y Biblioteca (DIR)',
    actoSalida: 'Constancia Oficial de No Adeudar Bienes ni Obligaciones al Instituto',
    requisitosNormativosDs010: [
      'Solicitud dirigida al Director General',
      'Verificación interna de no adeudo en Tesorería, Biblioteca y Laboratorios',
    ],
  },
  'p4-fila-03': {
    codigoMacroproceso: 'MPA-04-GRADOS_TITULOS',
    macroprocesoNombre: '4. Grados, Títulos y Certificados',
    instrumentoRector: 'MPA (RVM 103-2022 MV5)',
    baseLegalEspecifica: 'Ley 30512 Art. 16 inc. a) • D.S. 010-2017-MINEDU Arts. 33.b y 36',
    organoInstructorLey30512: 'Unidad Académica (SDA) / Coordinación de Programa de Estudios',
    actoSalida: 'Acta de Sustentación y Aprobación de Trabajo de Aplicación Profesional',
    requisitosNormativosDs010: [
      'Contar con Grado de Bachiller Técnico (Art. 16.a Ley 30512)',
      'Presentación y sustentación del Trabajo de Aplicación Profesional ante jurado evaluador',
    ],
  },
  'p4-fila-04': {
    codigoMacroproceso: 'MPA-04-GRADOS_TITULOS',
    macroprocesoNombre: '4. Grados, Títulos y Certificados',
    instrumentoRector: 'MPA (RVM 103-2022 MV5)',
    baseLegalEspecifica: 'Ley 30512 Art. 16 inc. a) • D.S. 010-2017-MINEDU Arts. 33.b y 36',
    organoInstructorLey30512: 'Unidad Académica (SDA) / Coordinación de Programa de Estudios',
    actoSalida: 'Acta de Aprobación de Examen de Suficiencia Profesional',
    requisitosNormativosDs010: [
      'Contar con Grado de Bachiller Técnico (Art. 16.a Ley 30512)',
      'Evaluación teórico-práctica de Suficiencia Profesional ante jurado',
    ],
  },
  'p4-fila-05': {
    codigoMacroproceso: 'MPA-04-GRADOS_TITULOS',
    macroprocesosRelacionados: ['MPA-04-GRADOS_TITULOS'],
    macroprocesoNombre: '4. Grados, Títulos y Certificados',
    instrumentoRector: 'MPA (RVM 103-2022 pág. 11, 23 MV5 y Anexo V num. 5)',
    baseLegalEspecifica: 'Ley 30512 Art. 16.a y Art. 40 • D.S. 010-2017-MINEDU Arts. 33.b, 36, 37, 88 y 90',
    organoInstructorLey30512: 'Secretaría Académica / Unidad Académica (SDA)',
    actoSalida: 'Resolución Directoral y Diploma de Título Profesional Técnico a nombre de la Nación + Registro MINEDU',
    requisitosNormativosDs010: [
      'Solicitud dirigida al Director General consignando N° y fecha de los documentos que acreditan la obtención del título (Art. 37 D.S. 010-2017)',
      'Copia del Grado de Bachiller Técnico otorgado (Art. 16.a Ley 30512 y Art. 90.d D.S. 010-2017)',
      'Certificado de estudios o consolidado de notas de los 6 semestres / ≥120 créditos (Art. 90.c D.S. 010-2017)',
      'Acta de aprobación de Trabajo de Aplicación Profesional o Examen de Suficiencia Profesional (Art. 16.a Ley 30512)',
    ],
    requisitosDocumentalesPdf: [
      {
        codigo: 'REQ-TIT-02',
        nombre: 'Diploma de Grado de Bachiller Técnico y Constancia de Egresado en PDF',
        descripcion: 'Acreditación de haber obtenido el Grado de Bachiller Técnico y culminado el plan de estudios (Art. 16.a Ley 30512 y Art. 90.d D.S. 010-2017-MINEDU).',
        obligatorio: true,
      },
      {
        codigo: 'REQ-TIT-03',
        nombre: 'Acta de Aprobación de Trabajo de Aplicación Profesional o Examen de Suficiencia Profesional y Constancia de No Adeudar',
        descripcion: 'Acta oficial firmada por el jurado evaluador y constancia de no adeudar bienes/obligaciones al IESTP Suiza (Art. 16.a Ley 30512 y Proceso de Titulación TUPA pág. 4).',
        obligatorio: true,
      },
    ],
    reglaEspecialNormativa: 'Art. 88.2 y 88.3 D.S. 010-2017: El título lleva la firma del Director General y se remite al MINEDU para su inscripción en el Registro Nacional de Certificados, Grados y Títulos (plazo de registro: 30 días hábiles).',
  },
  'p4-fila-06': {
    codigoMacroproceso: 'MPA-04-GRADOS_TITULOS',
    macroprocesosRelacionados: ['MPA-04-GRADOS_TITULOS'],
    macroprocesoNombre: '4. Grados, Títulos y Certificados',
    instrumentoRector: 'MPA (RVM 103-2022 pág. 23 MV5)',
    baseLegalEspecifica: 'D.S. 010-2017-MINEDU Art. 44 y Art. 83.1.f',
    organoInstructorLey30512: 'Secretaría Académica (SDA)',
    actoSalida: 'Certificado Oficial de Estudios Superiores suscrito por Secretaría Académica y Dirección General',
    requisitosNormativosDs010: [
      'Solicitud dirigida al Director General del IES (Art. 44 D.S. 010-2017)',
      'Verificación de actas promocionales en el Sistema de Registro de Información Académica (Art. 39 Ley 30512)',
    ],
    requisitosDocumentalesPdf: [],
  },
  'p4-fila-07': {
    codigoMacroproceso: 'MPA-04-GRADOS_TITULOS',
    macroprocesosRelacionados: ['MPA-04-GRADOS_TITULOS'],
    macroprocesoNombre: '4. Grados, Títulos y Certificados',
    instrumentoRector: 'MPA (RVM 103-2022 MV5)',
    baseLegalEspecifica: 'D.S. 010-2017-MINEDU Arts. 44, 83.1.f y 94',
    organoInstructorLey30512: 'Secretaría Académica (SDA) / Dirección General (DIR)',
    actoSalida: 'Certificado de Estudios Visado Oficialmente por Dirección General',
    requisitosNormativosDs010: [
      'Solicitud dirigida al Director General adjuntando el Certificado de Estudios emitido por el IES',
      'Cotejo con actas oficiales obrantes en el acervo documentario de la sede principal (Art. 83.4 D.S. 010-2017)',
    ],
    requisitosDocumentalesPdf: [
      {
        codigo: 'REQ-VIS-02',
        nombre: 'Certificado de Estudios Superiores (6 Semestres) escaneado en PDF para cotejo',
        descripcion: 'Copia legible en PDF del Certificado de Estudios emitido por el instituto para verificación contra actas oficiales (Art. 83.1.f y 83.4 D.S. 010-2017-MINEDU).',
        obligatorio: true,
      },
    ],
  },
  'p4-fila-10': {
    codigoMacroproceso: 'MPA-04-GRADOS_TITULOS',
    macroprocesosRelacionados: ['MPA-04-GRADOS_TITULOS'],
    macroprocesoNombre: '4. Grados, Títulos y Certificados',
    instrumentoRector: 'MPA (RVM 103-2022 MV5)',
    baseLegalEspecifica: 'Ley 30512 Art. 40 • D.S. 010-2017-MINEDU Arts. 87, 88 y 90',
    organoInstructorLey30512: 'Secretaría Académica (SDA) / Dirección General (DIR)',
    actoSalida: 'Oficio y Expediente Digital remitido al Registro Nacional de Certificados, Grados y Títulos del MINEDU',
    requisitosNormativosDs010: [
      'Solicitud firmada por el Director General (Art. 90.a D.S. 010-2017)',
      'Ficha de registro de títulos según formato aprobado por el MINEDU (Art. 90.b)',
      'Certificado de estudios o consolidado de notas y resoluciones de convalidación de ser el caso (Art. 90.c)',
      'Copia del Grado de Bachiller Técnico y Título escaneado en anverso y reverso en PDF nombrado con el DNI (Art. 90.d-e)',
    ],
    requisitosDocumentalesPdf: [
      {
        codigo: 'REQ-INS-01',
        nombre: 'Ficha Oficial de Registro de Título según formato aprobado por el MINEDU',
        descripcion: 'Ficha de datos académicos del titulado para inscripción en el Registro Nacional de Certificados, Grados y Títulos del MINEDU (Art. 90.b D.S. 010-2017-MINEDU y TUPA pág. 4).',
        obligatorio: true,
      },
      {
        codigo: 'REQ-INS-02',
        nombre: 'Certificado de Estudios (6 semestres), Grado de Bachiller Técnico y Diploma de Título escaneado (anverso y reverso)',
        descripcion: 'Expediente digital en PDF con el consolidado de notas, diploma de Bachiller Técnico y Título Profesional para remisión al MINEDU (Art. 90.c-e D.S. 010-2017-MINEDU).',
        obligatorio: true,
      },
    ],
  },
  'p4-fila-15': {
    codigoMacroproceso: 'MPA-04-GRADOS_TITULOS',
    macroprocesosRelacionados: ['MPA-04-GRADOS_TITULOS'],
    macroprocesoNombre: '4. Grados, Títulos y Certificados',
    instrumentoRector: 'MPA (RVM 103-2022 Anexo V num. 5.a: Rectificaciones)',
    baseLegalEspecifica: 'D.S. 010-2017-MINEDU Art. 45 y Art. 93',
    organoInstructorLey30512: 'Secretaría Académica (SDA) / Dirección General (DIR)',
    actoSalida: 'Resolución Directoral de Rectificación de Nombres/Apellidos y Comunicación al MINEDU',
    requisitosNormativosDs010: [
      'Solicitud dirigida al IES (Art. 45.1.a D.S. 010-2017)',
      'Documento oficial (Partida de nacimiento, DNI, disposición notarial o judicial) que acredite el nombre o apellido a ser rectificado (Art. 45.1.b y 93.2)',
    ],
    requisitosDocumentalesPdf: [
      {
        codigo: 'REQ-RECT-02',
        nombre: 'Documento oficial probatorio (Partida de Nacimiento, DNI, Escritura Pública Notarial o Sentencia Judicial)',
        descripcion: 'Sustento legal en PDF que acredita fehacientemente el nombre, apellido o dato correcto a rectificar (Art. 45.1.b y Art. 93.2 D.S. 010-2017-MINEDU).',
        obligatorio: true,
      },
    ],
    reglaEspecialNormativa: 'Art. 45.2 y 93.4 D.S. 010-2017: El pago NO aplica cuando el IES haya incurrido en error material al emitir el documento. Debe informarse al MINEDU dentro de los 15 días hábiles.',
  },
  'p4-fila-16': {
    codigoMacroproceso: 'MPA-04-GRADOS_TITULOS',
    macroprocesosRelacionados: ['MPA-04-GRADOS_TITULOS'],
    macroprocesoNombre: '4. Grados, Títulos y Certificados',
    instrumentoRector: 'MPA (RVM 103-2022 Anexo V num. 5.a: Duplicados)',
    baseLegalEspecifica: 'D.S. 010-2017-MINEDU Art. 46 y Art. 93.4',
    organoInstructorLey30512: 'Secretaría Académica (SDA) / Dirección General (DIR)',
    actoSalida: 'Resolución Directoral, Diploma Duplicado de Título y Comunicación al MINEDU en 15 días hábiles',
    requisitosNormativosDs010: [
      'Solicitud dirigida al IES (Art. 46.a D.S. 010-2017)',
      'Declaración jurada o denuncia policial de pérdida, robo y/o deterioro del título original (Art. 46.b D.S. 010-2017)',
    ],
    requisitosDocumentalesPdf: [
      {
        codigo: 'REQ-DUPT-01',
        nombre: 'Declaración jurada o denuncia policial por pérdida, robo o deterioro del diploma original',
        descripcion: 'Sustento documental en PDF exigido por el Art. 46 inc. b) y Art. 93.4 del D.S. N.° 010-2017-MINEDU para expedición de duplicado de título.',
        obligatorio: true,
      },
    ],
    reglaEspecialNormativa: 'Art. 93.4 D.S. 010-2017: El IES está obligado a informar al MINEDU la emisión de grados y títulos duplicados remitiendo el sustento dentro de los 15 días hábiles siguientes.',
  },
  'p5-fila-01': {
    codigoMacroproceso: 'MPA-02-MATRICULA',
    macroprocesoNombre: '2. Matrícula y Permanencia',
    instrumentoRector: 'MPA + RI (RVM 103-2022 pág. 11, 23 MV5)',
    baseLegalEspecifica: 'Ley 30512 Art. 39 • D.S. 010-2017-MINEDU Art. 27, Art. 39 y Art. 85.2',
    organoInstructorLey30512: 'Secretaría Académica (SDA)',
    actoSalida: 'Ficha Oficial de Matrícula y Reporte Semestral al MINEDU',
    requisitosNormativosDs010: [
      'Ingresantes (I Ciclo): Ficha de matrícula + Certificado de estudios de Educación Básica (Art. 39.1 D.S. 010-2017)',
      'Estudiantes Regulares (II al VI Ciclo): Ficha de matrícula cumpliendo prerrequisitos del plan de estudios modular (Art. 13.2 y 27.2)',
    ],
  },
  'p5-fila-02': {
    codigoMacroproceso: 'MPA-01-ADMISION',
    macroprocesoNombre: '1. Admisión y Acceso',
    instrumentoRector: 'MPA + RI (RVM 103-2022 pág. 11, 23 MV5)',
    baseLegalEspecifica: 'Ley 30512 Arts. 14 y 18 • D.S. 010-2017-MINEDU Arts. 24, 25, 26.1.a y 38.2',
    organoInstructorLey30512: 'Unidad Académica (SDA) / Comisión Institucional de Admisión',
    actoSalida: 'Constancia de Ingreso por Modalidad de Admisión Ordinaria (sujeta a vacantes aprobadas por DRE)',
    requisitosNormativosDs010: [
      'Llenado de ficha de inscripción para la admisión ordinaria establecida por el IES (Art. 38.2 D.S. 010-2017)',
      'Acreditar haber concluido la Educación Básica al momento de la matrícula (Art. 25.2 D.S. 010-2017)',
    ],
  },
  'p5-fila-04': {
    codigoMacroproceso: 'MPA-01-ADMISION',
    macroprocesoNombre: '1. Admisión y Acceso',
    instrumentoRector: 'MPA + RI (RVM 103-2022 MV3 y MV5)',
    baseLegalEspecifica: 'Ley 30512 Art. 14 • D.S. 010-2017-MINEDU Arts. 25.4, 26.1.b y 38.3',
    organoInstructorLey30512: 'Unidad Académica (SDA) / Comisión Institucional de Admisión',
    actoSalida: 'Resolución / Constancia de Admisión por Exoneración (Titulados)',
    requisitosNormativosDs010: [
      'Ficha de inscripción en modalidad de exoneración según Reglamento Interno (Art. 38.3 D.S. 010-2017)',
      'Copia fedateada o verificable del Título Profesional o Técnico y certificado de estudios',
    ],
  },
  'p5-fila-05': {
    codigoMacroproceso: 'MPA-02-MATRICULA',
    macroprocesoNombre: '2. Matrícula y Permanencia',
    instrumentoRector: 'MPA + RI (RVM 103-2022 Anexo V num. 5.a: Reincorporación)',
    baseLegalEspecifica: 'D.S. 010-2017-MINEDU Art. 28 y Art. 40',
    organoInstructorLey30512: 'Secretaría Académica / Unidad Académica (SDA)',
    actoSalida: 'Resolución Directoral de Reincorporación (y Convalidación si hubo cambio de plan de estudios)',
    requisitosNormativosDs010: [
      'Solicitud dirigida al Director General antes de iniciado el plazo para el proceso de matrícula (Art. 40.1 y 40.2 D.S. 010-2017)',
      'Verificación de existencia de vacante disponible, vigencia del programa de estudios y no exceso del plazo máximo de 4 ciclos de reserva/licencia (Art. 27.6 y 28.4)',
    ],
    reglaEspecialNormativa: 'Art. 28.4 D.S. 010-2017: De existir variación en los planes de estudios al reincorporarse, se aplican los procesos de convalidación que correspondan.',
  },
  'p5-fila-06': {
    codigoMacroproceso: 'MPA-04-GRADOS_TITULOS',
    macroprocesosRelacionados: ['MPA-04-GRADOS_TITULOS'],
    macroprocesoNombre: '4. Grados, Títulos y Certificados',
    instrumentoRector: 'MPA (RVM 103-2022 MV5)',
    baseLegalEspecifica: 'D.S. 010-2017-MINEDU Art. 83.1.g',
    organoInstructorLey30512: 'Secretaría Académica / Subdirección Académica (SDA)',
    actoSalida: 'Constancia Oficial de Egresado',
    requisitosNormativosDs010: [
      'Solicitud dirigida al IES',
      'Verificación en el Sistema de Registro Académico de la aprobación del 100% de créditos y módulos del plan de estudios',
    ],
    requisitosDocumentalesPdf: [],
  },
  'p5-fila-07': {
    codigoMacroproceso: 'MPA-04-GRADOS_TITULOS',
    macroprocesosRelacionados: ['MPA-04-GRADOS_TITULOS'],
    macroprocesoNombre: '4. Grados, Títulos y Certificados',
    instrumentoRector: 'MPA (RVM 103-2022 pág. 11, 23 MV5 y Anexo V num. 5)',
    baseLegalEspecifica: 'Ley 30512 Art. 15.1.a y Art. 40 • D.S. 010-2017-MINEDU Arts. 31, 32.a, 36, 37, 88 y 89',
    organoInstructorLey30512: 'Secretaría Académica / Unidad Académica (SDA)',
    actoSalida: 'Resolución Directoral y Diploma de Grado de Bachiller Técnico + Registro en MINEDU',
    requisitosNormativosDs010: [
      'Solicitud dirigida al Director General consignando N° y fecha de los documentos que acreditan los requisitos (Art. 37 D.S. 010-2017)',
      'Certificado de estudios o consolidado de notas que acredite haber aprobado un programa formativo con un mínimo de 120 créditos (Art. 15.1.a Ley 30512 y Art. 89.c D.S. 010-2017)',
      'Certificado o constancia que acredite el conocimiento de un idioma extranjero o de una lengua originaria (Art. 15.1.a Ley 30512)',
    ],
    requisitosDocumentalesPdf: [
      {
        codigo: 'REQ-BACH-02',
        nombre: 'Certificado de Estudios Superiores (mínimo 120 créditos aprobados) y Constancia de culminación de EFSRT',
        descripcion: 'Acreditación de haber aprobado la totalidad de unidades didácticas y Experiencias Formativas en Situaciones Reales de Trabajo (Art. 15.1.a Ley 30512 y Art. 89.c D.S. 010-2017-MINEDU).',
        obligatorio: true,
      },
      {
        codigo: 'REQ-BACH-03',
        nombre: 'Certificado o Constancia de acreditación de Idioma Extranjero (Inglés nivel básico) o Lengua Originaria',
        descripcion: 'Certificado oficial requerido por el Art. 15.1.a de la Ley N.° 30512 y Art. 32.a del D.S. N.° 010-2017-MINEDU para obtener el Grado de Bachiller Técnico.',
        obligatorio: true,
      },
    ],
    reglaEspecialNormativa: 'Art. 89 D.S. 010-2017: El IES solicita al MINEDU el registro del Grado de Bachiller Técnico adjuntando ficha de registro, certificado de estudios, resoluciones de convalidación (de corresponder) y diploma escaneado en PDF.',
  },
  'p5-fila-08': {
    codigoMacroproceso: 'MPA-04-GRADOS_TITULOS',
    macroprocesoNombre: '4. Grados, Títulos y Certificados',
    instrumentoRector: 'MPA (RVM 103-2022 MV5)',
    baseLegalEspecifica: 'D.S. 010-2017-MINEDU Art. 27.1 y Art. 83.1',
    organoInstructorLey30512: 'Secretaría Académica (SDA)',
    actoSalida: 'Constancia Académica Oficial (de Matrícula, de Estudios o de Trámite de Título)',
    requisitosNormativosDs010: ['Solicitud dirigida al IES indicando el tipo de constancia requerida'],
  },
  'p5-fila-09': {
    codigoMacroproceso: 'MPA-03-TRANSITO',
    macroprocesosRelacionados: ['MPA-03-TRANSITO'],
    macroprocesoNombre: '3. Convalidación, Traslados y Evaluación',
    instrumentoRector: 'MPA (RVM 103-2022 pág. 11, 23 MV5 y Anexo V num. 5)',
    baseLegalEspecifica: 'D.S. 010-2017-MINEDU Art. 28.4, Art. 29 y Art. 41',
    organoInstructorLey30512: 'Unidad Académica (SDA) / Coordinación de Programa de Estudios',
    actoSalida: 'Resolución Directoral de Convalidación de Estudios registrada en el IES (Art. 29.4 D.S. 010-2017)',
    requisitosNormativosDs010: [
      'Solicitud dirigida al IES antes de iniciado el proceso de matrícula (Art. 41.a D.S. 010-2017)',
      'Certificado de estudios que acredite la aprobación de los cursos o unidades didácticas a convalidar (Art. 41.b)',
      'Sílabos de los cursos o unidades didácticas a convalidar, cuando provenga de otro plan o institución (Art. 41.c)',
    ],
    requisitosDocumentalesPdf: [
      {
        codigo: 'REQ-CONV-02',
        nombre: 'Certificado de Estudios oficial que acredite la aprobación de las unidades didácticas a convalidar',
        descripcion: 'Certificado oficial en PDF con las calificaciones aprobatorias de las unidades didácticas cursadas (Art. 41.b D.S. 010-2017-MINEDU).',
        obligatorio: true,
      },
      {
        codigo: 'REQ-CONV-03',
        nombre: 'Sílabos de las unidades didácticas aprobadas materia de convalidación',
        descripcion: 'Sílabos visados en PDF para la evaluación técnica de equivalencia académica (mínimo 80% de coincidencia de contenidos según MPA y Art. 41.c D.S. 010-2017-MINEDU).',
        obligatorio: true,
      },
    ],
    reglaEspecialNormativa: 'Art. 29.4 D.S. 010-2017: La convalidación es aprobada obligatoriamente mediante una Resolución Directoral emitida y registrada por el IES.',
  },
  'p5-fila-10': {
    codigoMacroproceso: 'MPA-03-TRANSITO',
    macroprocesosRelacionados: ['MPA-03-TRANSITO', 'MPA-01-ADMISION'],
    macroprocesoNombre: '3. Convalidación, Traslados y Evaluación',
    instrumentoRector: 'MPA (RVM 103-2022 pág. 11, 23 MV5 y Anexo V num. 5)',
    baseLegalEspecifica: 'Ley 30512 Arts. 18 y 20 • D.S. 010-2017-MINEDU Art. 29.1, Art. 41 y Arts. 52-53',
    organoInstructorLey30512: 'Unidad Académica (SDA) / Coordinación de Programa de Estudios',
    actoSalida: 'Resolución Directoral de Convalidación por Competencias / CETPRO (Art. 29.4 y 52.2 D.S. 010-2017)',
    requisitosNormativosDs010: [
      'Solicitud dirigida al IES antes de iniciado el proceso de matrícula (Art. 41.a / Art. 53.a D.S. 010-2017)',
      'Certificado de competencias o Título emitido por CETPRO / institución autorizada y Certificado de Educación Básica (Art. 29.1 y 53.b-c)',
      'Sílabos o planes de estudios correspondientes y Declaración Jurada de veracidad (Art. 41.c y 53.d-e)',
    ],
    requisitosDocumentalesPdf: [
      {
        codigo: 'REQ-COMP-02',
        nombre: 'Certificado de Unidades de Competencia o Título de Técnico de CETPRO y Certificado de Educación Básica',
        descripcion: 'Documento oficial en PDF que acredita la certificación de competencias o título CETPRO afín al programa de estudios (Art. 29.1 y Art. 53.b-c D.S. 010-2017-MINEDU).',
        obligatorio: true,
      },
      {
        codigo: 'REQ-COMP-03',
        nombre: 'Sílabos o Plan de Estudios del programa formativo de origen (Opcional según modalidad)',
        descripcion: 'Documento curricular de las unidades de competencia desarrolladas (Art. 41.c y Art. 53.d D.S. 010-2017-MINEDU).',
        obligatorio: false,
      },
    ],
    reglaEspecialNormativa: 'Art. 29.1 y 52.1 D.S. 010-2017: Reconoce capacidades adquiridas en instituciones educativas o en el ámbito laboral debidamente certificadas, así como títulos de Técnico de CETPRO afines a un programa licenciado del IES.',
  },
  'p5-fila-11': {
    codigoMacroproceso: 'MPA-01-ADMISION',
    macroprocesosRelacionados: ['MPA-01-ADMISION', 'MPA-06-GESTION_ADMIN'],
    macroprocesoNombre: '1. Admisión y Acceso',
    instrumentoRector: 'MPA + RI (RVM 103-2022 MV3 y MV5)',
    baseLegalEspecifica: 'TUO Ley 27444 Art. 164 • D.S. 010-2017-MINEDU Art. 83.4',
    organoInstructorLey30512: 'Secretaría Académica (SDA)',
    actoSalida: 'Acta / Constancia de Desglose y Devolución de Documentos del Expediente',
    requisitosNormativosDs010: [
      'Solicitud dirigida al Director General indicando los documentos originales cuyo desglose o devolución solicita',
    ],
    requisitosDocumentalesPdf: [
      {
        codigo: 'REQ-DEV-02',
        nombre: 'Copia de DNI vigente del solicitante (o Carta Poder simple si actúa mediante representante)',
        descripcion: 'Documento de identificación en PDF para acreditar titularidad del expediente (Art. 113 y 126 TUO Ley 27444).',
        obligatorio: true,
      },
    ],
  },
  'p5-fila-18': {
    codigoMacroproceso: 'MPA-01-ADMISION',
    macroprocesosRelacionados: ['MPA-01-ADMISION', 'MPA-02-MATRICULA'],
    macroprocesoNombre: '1. Admisión y Acceso',
    instrumentoRector: 'MPA + RI (RVM 103-2022 pág. 23 MV5 y Anexo V num. 5.a)',
    baseLegalEspecifica: 'D.S. 010-2017-MINEDU Art. 25, Art. 27.5, Art. 27.6 y Art. 40.2',
    organoInstructorLey30512: 'Secretaría Académica / Unidad Académica (SDA)',
    actoSalida: 'Resolución Directoral de Reserva de Matrícula de Ingresante',
    requisitosNormativosDs010: [
      'Solicitud dirigida al IES antes de iniciar el ciclo o antes de finalizado el plazo para el proceso de matrícula (Art. 27.5 y 40.2 D.S. 010-2017)',
      'Haber alcanzado vacante en el proceso de admisión correspondiente',
    ],
    requisitosDocumentalesPdf: [
      {
        codigo: 'REQ-RES-02',
        nombre: 'Constancia de Ingreso o Acreditación de Vacante alcanzada en el Proceso de Admisión',
        descripcion: 'Documento o constancia en PDF que acredita haber obtenido vacante en el examen de admisión ordinaria o por exoneración del IESTP Suiza (Art. 25 y 27.5 D.S. 010-2017-MINEDU).',
        obligatorio: true,
      },
    ],
    reglaEspecialNormativa: 'Art. 27.6 D.S. 010-2017: En los IES públicos, la reserva de matrícula y/o licencia de estudios, en conjunto, no pueden exceder de cuatro (4) ciclos o periodos académicos.',
  },
  'p5-fila-19': {
    codigoMacroproceso: 'MPA-02-MATRICULA',
    macroprocesosRelacionados: ['MPA-02-MATRICULA'],
    macroprocesoNombre: '2. Matrícula y Permanencia',
    instrumentoRector: 'MPA + RI (RVM 103-2022 pág. 23 MV5 y Anexo V num. 5.a)',
    baseLegalEspecifica: 'D.S. 010-2017-MINEDU Art. 27.5, Art. 27.6 y Art. 40.1',
    organoInstructorLey30512: 'Secretaría Académica / Unidad Académica (SDA)',
    actoSalida: 'Resolución Directoral de Licencia de Estudios',
    requisitosNormativosDs010: [
      'Solicitud dirigida al IES dentro del plazo establecido, encontrándose matriculado en el periodo académico (Art. 27.5 y 40.1 D.S. 010-2017)',
      'Sustento de causa justificada contemplada en el Reglamento Interno (Art. 27.5)',
    ],
    requisitosDocumentalesPdf: [
      {
        codigo: 'REQ-LIC-02',
        nombre: 'Ficha de Matrícula vigente y documento probatorio de la causa justificada (salud, trabajo o fuerza mayor)',
        descripcion: 'Sustento documental en PDF de la causa justificada prevista en el Reglamento Interno conforme al Art. 27.5 del D.S. N.° 010-2017-MINEDU.',
        obligatorio: true,
      },
    ],
    reglaEspecialNormativa: 'Art. 27.6 D.S. 010-2017: En los IES públicos, la licencia de estudios y la reserva de matrícula, en conjunto, no pueden exceder de cuatro (4) ciclos o periodos académicos.',
  },
  'p5-fila-20': {
    codigoMacroproceso: 'MPA-03-TRANSITO',
    macroprocesosRelacionados: ['MPA-03-TRANSITO'],
    macroprocesoNombre: '3. Convalidación, Traslados y Evaluación',
    instrumentoRector: 'MPA + RI (RVM 103-2022 pág. 11, 23 MV5 y Anexo V num. 5.a)',
    baseLegalEspecifica: 'D.S. 010-2017-MINEDU Art. 30, Art. 43.1 y Art. 43.3',
    organoInstructorLey30512: 'Secretaría Académica / Unidad Académica (SDA)',
    actoSalida: 'Resolución Directoral de Traslado Interno de Programa de Estudios',
    requisitosNormativosDs010: [
      'Solicitud dirigida al IES antes de culminado el proceso de matrícula correspondiente (Art. 30 y 43.1 D.S. 010-2017)',
      'Verificación por el IES de haber concluido al menos el primer (1) ciclo académico y de que exista vacante disponible en el programa destino (Art. 30 y 43.3)',
    ],
    requisitosDocumentalesPdf: [
      {
        codigo: 'REQ-TRI-02',
        nombre: 'Boleta de Notas o Récord Académico que acredite haber concluido al menos el primer (I) ciclo académico',
        descripcion: 'Documento académico en PDF para verificar la culminación mínima del I semestre y evaluar vacante en la carrera de destino (Art. 30 y Art. 43.3 D.S. 010-2017-MINEDU).',
        obligatorio: true,
      },
    ],
  },
  'p5-fila-21': {
    codigoMacroproceso: 'MPA-03-TRANSITO',
    macroprocesosRelacionados: ['MPA-03-TRANSITO', 'MPA-01-ADMISION'],
    macroprocesoNombre: '3. Convalidación, Traslados y Evaluación',
    instrumentoRector: 'MPA + RI (RVM 103-2022 pág. 11, 23 MV5 y Anexo V num. 5.a)',
    baseLegalEspecifica: 'D.S. 010-2017-MINEDU Art. 30, Art. 43.2 y Art. 43.3',
    organoInstructorLey30512: 'Secretaría Académica / Unidad Académica (SDA)',
    actoSalida: 'Resolución Directoral de Traslado Externo y Convalidación de Estudios',
    requisitosNormativosDs010: [
      'Solicitud dirigida al IES al cual solicita el traslado antes de culminado el proceso de matrícula (Art. 30 y 43.2.a D.S. 010-2017)',
      'Certificado de estudios oficial del IES o EES de procedencia que acredite haber culminado por lo menos el primer (1) ciclo académico (Art. 30 y 43.2.b)',
      'Sílabos de las unidades didácticas aprobadas en caso solicite convalidación (Art. 41.c)',
    ],
    requisitosDocumentalesPdf: [
      {
        codigo: 'REQ-TRE-02',
        nombre: 'Certificado de Estudios oficial del IES o EES de procedencia (mínimo I ciclo académico concluido)',
        descripcion: 'Certificado oficial de estudios emitido por la institución de educación superior de origen (Art. 30 y Art. 43.2.b D.S. 010-2017-MINEDU).',
        obligatorio: true,
      },
      {
        codigo: 'REQ-TRE-03',
        nombre: 'Sílabos visados de las unidades didácticas aprobadas en la institución de origen (Opcional para convalidación)',
        descripcion: 'Sílabos en PDF para la convalidación de unidades didácticas con el plan de estudios del IESTP Suiza (Art. 41.c D.S. 010-2017-MINEDU).',
        obligatorio: false,
      },
    ],
    reglaEspecialNormativa: 'Art. 43.3 D.S. 010-2017: Corresponde al IES verificar que el estudiante concluyó un ciclo académico como mínimo y que existe vacante disponible en el programa de estudios.',
  },
  'p6-fila-01': {
    codigoMacroproceso: 'MPA-06-GESTION_ADMIN',
    macroprocesoNombre: '6. Gestión Administrativa y Servicios',
    instrumentoRector: 'RI + TUPA (RVM 103-2022 MV3 y MV8)',
    baseLegalEspecifica: 'Ley 30512 Art. 42 • D.S. 010-2017-MINEDU Art. 48',
    organoInstructorLey30512: 'Unidad de Biblioteca y Centro de Recursos (BIB)',
    actoSalida: 'Constancia de Regularización y Levantamiento de Adeudo Bibliotecario',
    requisitosNormativosDs010: [
      'Devolución física del ejemplar prestado y pago de penalidad por día de retraso según TUPA vigente',
    ],
  },
  'p6-fila-02': {
    codigoMacroproceso: 'MPA-06-GESTION_ADMIN',
    macroprocesosRelacionados: ['MPA-06-GESTION_ADMIN'],
    macroprocesoNombre: '6. Gestión Administrativa y Servicios',
    instrumentoRector: 'RI + Portal de Transparencia (RVM 103-2022 MV8)',
    baseLegalEspecifica: 'TUO Ley 27806 (D.S. 021-2019-JUS) • Ley 30512 Art. 42 • D.S. 010-2017-MINEDU Art. 87.1',
    organoInstructorLey30512: 'Dirección General (DIR) / Funcionario Responsable de Acceso a la Información',
    actoSalida: 'Entrega de Información Pública en formato digital o físico (plazo legal: máx. 10 días hábiles)',
    requisitosNormativosDs010: [
      'Solicitud de Acceso a la Información Pública (sin necesidad de expresión de causa)',
    ],
    requisitosDocumentalesPdf: [],
  },
  'p6-fila-03': {
    codigoMacroproceso: 'MPA-04-GRADOS_TITULOS',
    macroprocesosRelacionados: ['MPA-04-GRADOS_TITULOS', 'MPA-06-GESTION_ADMIN'],
    macroprocesoNombre: '4. Grados, Títulos y Certificados',
    instrumentoRector: 'MPA + TUPA (RVM 103-2022 MV5)',
    baseLegalEspecifica: 'Ley 30512 Art. 42 • D.S. 010-2017-MINEDU Art. 48 y Art. 83.1',
    organoInstructorLey30512: 'Secretaría Académica / Subdirección Académica (SDA)',
    actoSalida: 'Duplicado Visado de Boleta de Notas, Sílabo Oficial o Documento Académico',
    requisitosNormativosDs010: [
      'Solicitud indicando ciclo académico, unidad didáctica o documento requerido para búsqueda en acervo oficial',
    ],
    requisitosDocumentalesPdf: [],
  },
  'p6-fila-04': {
    codigoMacroproceso: 'MPA-04-GRADOS_TITULOS',
    macroprocesosRelacionados: ['MPA-04-GRADOS_TITULOS'],
    macroprocesoNombre: '4. Grados, Títulos y Certificados',
    instrumentoRector: 'MPA (RVM 103-2022 MV5)',
    baseLegalEspecifica: 'Ley 30512 Art. 15.3 y 16 • D.S. 010-2017-MINEDU Art. 34 y Art. 47',
    organoInstructorLey30512: 'Secretaría Académica / Unidad Académica (SDA)',
    actoSalida: 'Resolución Directoral y Expedición de Grado / Título por encargo de DRE (Instituto de origen cerrado)',
    requisitosNormativosDs010: [
      'Solicitud dirigida al Director General del IES receptor',
      'Acto o documento de la DRE que designa al IES ante el cual se tramita el grado o título del instituto cerrado (Art. 47.1 y 47.2 D.S. 010-2017)',
      'Certificado de estudios emitido por la DRE o institución de origen y requisitos de convalidación/suficiencia según LAG (Art. 34.2)',
    ],
    requisitosDocumentalesPdf: [
      {
        codigo: 'REQ-TITO-02',
        nombre: 'Resolución o documento oficial de la DRE que designa al IESTP Suiza para tramitar el título',
        descripcion: 'Acto resolutivo de la Dirección Regional de Educación que autoriza tramitar el título ante el IESTP Suiza por cierre de la institución de origen (Art. 34.1 y Art. 47.1 D.S. 010-2017-MINEDU).',
        obligatorio: true,
      },
      {
        codigo: 'REQ-TITO-03',
        nombre: 'Certificado de Estudios oficiales (6 semestres), Constancia de Egresado, EFSRT e Idioma Extranjero',
        descripcion: 'Carpeta académica completa en PDF emitida por la DRE o el instituto tecnológico de origen (Art. 34.2 y Art. 47.2 D.S. 010-2017-MINEDU).',
        obligatorio: true,
      },
    ],
    reglaEspecialNormativa: 'Art. 34.1 y 47.1 D.S. 010-2017: Los títulos solo se obtienen en otro IES cuando la institución donde concluyó estudios dejó de funcionar y la DRE designa a la institución educativa receptora.',
  },
  'p6-fila-07': {
    codigoMacroproceso: 'MPA-06-GESTION_ADMIN',
    macroprocesoNombre: '6. Gestión Administrativa y Servicios',
    instrumentoRector: 'MPA + RI (RVM 103-2022 MV3 y MV5)',
    baseLegalEspecifica: 'D.S. 010-2017-MINEDU Art. 95',
    organoInstructorLey30512: 'Secretaría Académica / Área de Administración (DIR)',
    actoSalida: 'Carné de Estudiante de Educación Superior / Distintivo Institucional',
    requisitosNormativosDs010: [
      'Estar registrado en la nómina de matrícula vigente validada con RENIEC (Art. 95.2.c-d D.S. 010-2017)',
    ],
  },
};

/**
 * Resuelve la ficha normativa completa de cualquier procedimiento TUPA (los 72 del catálogo),
 * combinando el mapeo específico con reglas por familia para evaluaciones, alquileres y bienes productivos.
 */
export function obtenerFichaNormativaProcedimiento(
  codigoRef: string,
  categoria?: string,
  denominacion?: string,
): FichaNormativaProcedimiento {
  const cod = (codigoRef || '').trim().toLowerCase();
  if (MAPA_NORMATIVO_ESPECIFICO[cod]) {
    return MAPA_NORMATIVO_ESPECIFICO[cod];
  }

  // Evaluaciones extraordinarias, recuperación, cargo, repitencia, subsanación (p5-fila-12 a 17, p6-fila-05 a 06)
  if (cod.startsWith('p5-fila-1') || cod === 'p6-fila-05' || cod === 'p6-fila-06') {
    return {
      codigoMacroproceso: 'MPA-03-TRANSITO',
      macroprocesoNombre: '3. Convalidación, Traslados y Evaluación',
      instrumentoRector: 'MPA + RI (RVM 103-2022 Anexo V num. 5.a: Evaluación)',
      baseLegalEspecifica: 'D.S. 010-2017-MINEDU Art. 19 y Art. 83.1.c',
      organoInstructorLey30512: 'Unidad Académica (SDA) / Coordinación de Programa de Estudios',
      actoSalida: 'Acta Oficial de Evaluación Académica registrada en el Sistema Auditable',
      requisitosNormativosDs010: [
        'Solicitud o registro en Secretaría Académica conforme al calendario académico y Reglamento Interno (Art. 19.3 D.S. 010-2017)',
      ],
    };
  }

  // Bienes productivos y alquileres (Recursos Directamente Recaudados - Art. 98 D.S. 010-2017)
  if (
    categoria === 'BIEN_PRODUCTIVO' ||
    categoria === 'SERVICIO_COMERCIAL' ||
    cod.startsWith('p2-') ||
    cod.startsWith('p3-')
  ) {
    return {
      codigoMacroproceso: 'MPA-06-GESTION_ADMIN',
      macroprocesoNombre: '6. Gestión Administrativa y Servicios',
      instrumentoRector: 'PAT + TUPA (Recursos Directamente Recaudados)',
      baseLegalEspecifica: 'Ley 30512 Art. 29.g y Art. 45.o • D.S. 010-2017-MINEDU Art. 98',
      organoInstructorLey30512: 'Área de Administración / Centros de Producción y Tesorería (DIR)',
      actoSalida: 'Comprobante Oficial de Caja / Contrato de Uso Temporal de Infraestructura',
      requisitosNormativosDs010: [
        'Art. 98 D.S. 010-2017: Los recursos directamente recaudados generados por las actividades del IES público se destinan exclusivamente a su funcionamiento y mantenimiento.',
      ],
    };
  }

  // Resto de servicios académicos y trámites conexos de titulación/estudio (p4-fila-08, 09, 11, 12, 13, 14, p5-fila-03, p6-fila-01, 03)
  const denomLower = (denominacion || '').toLowerCase();
  if (denomLower.includes('título') || denomLower.includes('colación') || denomLower.includes('graduación') || denomLower.includes('modular')) {
    return {
      codigoMacroproceso: 'MPA-04-GRADOS_TITULOS',
      macroprocesoNombre: '4. Grados, Títulos y Certificados',
      instrumentoRector: 'MPA + TUPA (RVM 103-2022 MV5)',
      baseLegalEspecifica: 'Ley 30512 Art. 16 • D.S. 010-2017-MINEDU Arts. 36-37 y 48',
      organoInstructorLey30512: 'Secretaría Académica (SDA) / Área de Administración (DIR)',
      actoSalida: 'Atención de Servicio / Suministro Oficial de Titulación',
      requisitosNormativosDs010: [
        'Tasa prevista en el TUPA institucional conforme al Art. 37 y 48 del D.S. 010-2017-MINEDU',
      ],
    };
  }

  return {
    codigoMacroproceso: 'MPA-06-GESTION_ADMIN',
    macroprocesoNombre: '6. Gestión Administrativa y Servicios',
    instrumentoRector: 'MPA + RI + TUPA (RVM 103-2022 CBC I)',
    baseLegalEspecifica: 'Ley 30512 Art. 42 • D.S. 010-2017-MINEDU Art. 48',
    organoInstructorLey30512: 'Secretaría Académica (SDA) / Área de Administración (DIR)',
    actoSalida: 'Atención Institucional / Constancia de Servicio',
    requisitosNormativosDs010: [
      'Cumplimiento de requisitos previstos en el TUPA y Reglamento Interno conforme al Art. 48 del D.S. 010-2017-MINEDU',
    ],
  };
}
