import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';

export type ConexionSqlDemo = Pool | PoolClient;

export interface AsignaturaDemoGenerada {
  codigo: string;
  nombre: string;
  creditos: number;
  horas: number;
  nota: number;
  estado: 'APROBADO';
}

export interface SemestreDemoGenerado {
  semestre: string;
  periodo: string;
  creditos: number;
  horas: number;
  promedioSemestre: number;
  condicion: 'APROBADO';
  asignaturas: AsignaturaDemoGenerada[];
}

export interface HistorialAcademicoDemoGenerado {
  tipoDocumentoIdentidad: 'DNI';
  numeroDocumentoIdentidad: string;
  personaId: string;
  apellidosNombres: string;
  codigoMatricula: string;
  programaId: string;
  programaCodigo: string;
  programaEstudios: string;
  planEstudios: string;
  periodoIngreso: string;
  periodoEgreso: string;
  totalSemestres: 6;
  semestresAprobados: SemestreDemoGenerado[];
  horasAcademicasTotales: number;
  creditosTotales: number;
  promedioFinal: number;
  notaMinimaAprobatoria: number;
  fechaInicio: string;
  fechaTermino: string;
  culminado: true;
  aprobado: true;
  numeroActaFinal: string;
  estadoAcademico: 'CULMINADO_APROBADO';
  esSinteticoDemo: true;
  observaciones: string;
}

export const OBSERVACION_HISTORIAL_DEMO_AUTO =
  'HISTORIAL ACADÉMICO SINTÉTICO DE DEMOSTRACIÓN (DEMO) — Generado automáticamente en entorno sandbox para pruebas del trámite 034/035. Sin validez académica ni legal.';

const ROMANOS = ['I', 'II', 'III', 'IV', 'V', 'VI'] as const;
const PERIODOS_DEMO = ['2021-I', '2021-II', '2022-I', '2022-II', '2023-I', '2023-II'] as const;
const CREDITOS_POR_SEMESTRE: ReadonlyArray<readonly number[]> = [
  [4, 4, 4, 3, 3, 4],
  [4, 4, 4, 3, 3, 4],
  [4, 4, 4, 3, 3, 4],
  [4, 4, 4, 3, 3, 4],
  [4, 4, 3, 3, 3, 4],
  [4, 4, 3, 3, 3, 4],
];
const HORAS_POR_ASIGNATURA: readonly number[] = [90, 90, 80, 70, 70, 80];

const UNIDADES_DIDACTICAS_POR_CARRERA: Record<string, ReadonlyArray<readonly string[]>> = {
  DSI: [
    ['Fundamentos de Programación', 'Arquitectura de Computadoras', 'Sistemas Operativos', 'Lógica y Funciones Matemáticas', 'Comunicación Efectiva', 'Ofimática Profesional'],
    ['Estructuras de Datos y Algoritmos', 'Modelamiento de Base de Datos', 'Análisis y Diseño de Sistemas', 'Redes y Conectividad', 'Estadística Aplicada', 'Inglés Técnico para TI'],
    ['Programación Orientada a Objetos', 'Administración de Base de Datos', 'Desarrollo Web Frontend', 'Ingeniería de Requisitos', 'Seguridad Informática Básica', 'Ética Profesional'],
    ['Desarrollo Web Backend y APIs', 'Programación Móvil', 'Pruebas y Calidad de Software', 'Arquitectura de Software', 'Gestión de Proyectos TI', 'Emprendimiento Tecnológico'],
    ['Computación en la Nube y DevOps', 'Integración de Sistemas Empresariales', 'Inteligencia de Negocios y Datos', 'Auditoría de Sistemas', 'Innovación y Transformación Digital', 'Taller de Proyecto Integrador I'],
    ['Seguridad de Aplicaciones', 'Gobierno y Gestión de Servicios TI', 'Despliegue y Mantenimiento de Sistemas', 'Legislación Informática', 'Experiencias Formativas en Situaciones Reales', 'Taller de Proyecto Integrador II'],
  ],
  CONT: [
    ['Contabilidad General I', 'Documentación Mercantil', 'Matemática Financiera', 'Legislación Laboral', 'Comunicación Efectiva', 'Ofimática Contable'],
    ['Contabilidad General II', 'Plan Contable General Empresarial', 'Legislación Tributaria I', 'Estadística Empresarial', 'Economía Aplicada', 'Inglés Técnico Contable'],
    ['Contabilidad de Costos I', 'Contabilidad Gubernamental I', 'Legislación Tributaria II', 'Software Contable y ERP', 'Administración General', 'Ética Profesional'],
    ['Contabilidad de Costos II', 'Contabilidad Gubernamental II', 'Estados Financieros I', 'Presupuesto Público y Privado', 'Finanzas Corporativas I', 'Emprendimiento Empresarial'],
    ['Estados Financieros II', 'Auditoría Financiera I', 'Tributación Aplicada y SUNAT', 'Finanzas Corporativas II', 'Control Interno', 'Taller Contable Integrador I'],
    ['Auditoría Financiera II', 'Peritaje Contable Judicial', 'Análisis e Interpretación de EEFF', 'Normas Internacionales NIIF', 'Experiencias Formativas Contables', 'Taller Contable Integrador II'],
  ],
  ENF: [
    ['Anatomía y Fisiología Humana', 'Fundamentos de Enfermería', 'Bioseguridad y Primeros Auxilios', 'Salud Pública y Comunitaria', 'Comunicación en Salud', 'Ofimática en Salud'],
    ['Microbiología y Parasitología', 'Asistencia Básica Hospitalaria', 'Nutrición y Dietética Clínica', 'Epidemiología Aplicada', 'Psicología del Paciente', 'Inglés Técnico en Salud'],
    ['Farmacología Básica', 'Atención en Salud Materno Infantil', 'Procedimientos Invasivos y Curaciones', 'Promoción de la Salud', 'Administración en Servicios de Salud', 'Ética y Deontología en Salud'],
    ['Enfermería en Medicina y Cirugía', 'Atención al Adulto Mayor', 'Inmunizaciones y Cadena de Frío', 'Salud Ambiental y Ocupacional', 'Educación para la Salud', 'Emprendimiento en Servicios de Salud'],
    ['Atención en Urgencias y Emergencias', 'Enfermería en Salud Mental', 'Asistencia en Centro Quirúrgico', 'Gestión de Historias Clínicas', 'Atención Primaria Amazónica', 'Práctica Clínica Integradora I'],
    ['Cuidados Intensivos Básicos', 'Atención en Enfermedades Tropicales', 'Calidad y Seguridad del Paciente', 'Legislación Sanitaria', 'Experiencias Formativas Clínicas', 'Práctica Clínica Integradora II'],
  ],
  CCIV: [
    ['Dibujo Técnico de Ingeniería', 'Topografía General I', 'Materiales de Construcción', 'Matemática Aplicada a la Construcción', 'Comunicación Efectiva', 'Ofimática Técnica'],
    ['Topografía General II y Estación Total', 'Dibujo Asistido por Computadora (CAD)', 'Mecánica de Suelos Básica', 'Tecnología del Concreto', 'Física Aplicada', 'Inglés Técnico en Obra'],
    ['Metrados en Edificaciones', 'Procedimientos Constructivos I', 'Instalaciones Sanitarias', 'Instalaciones Eléctricas en Obra', 'Seguridad y Salud en Obra', 'Ética Profesional'],
    ['Costos y Presupuestos de Obra', 'Procedimientos Constructivos II', 'Lectura de Planos Estructurales', 'Caminos y Pavimentos', 'Control de Calidad de Materiales', 'Emprendimiento Constructivo'],
    ['Programación y Control de Obras', 'Modelado BIM Básico', 'Obras Hidráulicas y Drenaje', 'Valorizaciones y Liquidación de Obra', 'Supervisión de Obras Civiles', 'Proyecto Constructivo Integrador I'],
    ['Gestión de Proyectos de Infraestructura', 'Contrataciones con el Estado', 'Mantenimiento y Rehabilitación Vial', 'Impacto Ambiental en Obra', 'Experiencias Formativas en Obra', 'Proyecto Constructivo Integrador II'],
  ],
  EIND: [
    ['Fundamentos de Electricidad', 'Circuitos Eléctricos DC', 'Dibujo Eléctrico Normalizado', 'Matemática Aplicada', 'Seguridad Eléctrica Industrial', 'Ofimática Técnica'],
    ['Circuitos Eléctricos AC', 'Electrónica Analógica Básica', 'Instalaciones Eléctricas Interiores', 'Instrumentación y Mediciones Eléctricas', 'Física Eléctrica', 'Inglés Técnico Industrial'],
    ['Máquinas Eléctricas Estáticas (Transformadores)', 'Máquinas Eléctricas Rotativas DC/AC', 'Instalaciones Eléctricas Industriales', 'Electrónica de Potencia', 'Mantenimiento Eléctrico Preventivo', 'Ética Profesional'],
    ['Automatización por Contactores', 'Controladores Lógicos Programables (PLC I)', 'Sistemas de Puesta a Tierra', 'Calidad de Energía Eléctrica', 'Neumática e Hidráulica Básica', 'Emprendimiento Industrial'],
    ['Automatización Industrial (PLC II y HMI)', 'Variadores de Frecuencia y Arrancadores', 'Redes de Distribución en Media Tensión', 'Eficiencia Energética y Energías Renovables', 'Gestión del Mantenimiento Industrial', 'Proyecto Eléctrico Integrador I'],
    ['Sistemas SCADA y Redes Industriales', 'Subestaciones Eléctricas', 'Normativa Código Nacional de Electricidad', 'Diagnóstico de Fallas Industriales', 'Experiencias Formativas Industriales', 'Proyecto Eléctrico Integrador II'],
  ],
  MAUT: [
    ['Seguridad y Salud en Talleres Automotrices', 'Metrología y Herramientas Automotrices', 'Electricidad Automotriz Básica', 'Matemática Aplicada', 'Comunicación Efectiva', 'Ofimática Técnica'],
    ['Sistemas de Suspensión y Dirección', 'Sistemas de Frenos Hidráulicos y ABS', 'Motores de Combustión Interna Otto', 'Dibujo Técnico Automotriz', 'Física Aplicada', 'Inglés Técnico Automotriz'],
    ['Motores Diésel y Sistemas de Inyección', 'Sistemas de Transmisión Mecánica', 'Electrónica Automotriz Aplicada', 'Sistemas de Carga y Arranque', 'Mantenimiento Preventivo Automotriz', 'Ética Profesional'],
    ['Inyección Electrónica a Gasolina', 'Sistemas de Transmisión Automática', 'Diagnóstico con Escáner OBD-II', 'Aire Acondicionado y Climatización', 'Gestión de Taller Automotriz', 'Emprendimiento Automotriz'],
    ['Inyección Electrónica Diésel Common Rail', 'Redes Multiplexadas CAN-BUS', 'Sistemas de Seguridad Activa y Pasiva', 'Conversiones GLP/GNV y Emisiones', 'Control de Calidad en Servicios Automotrices', 'Proyecto Mecatrónico Integrador I'],
    ['Vehículos Híbridos y Eléctricos', 'Diagnóstico Avanzado con Osciloscopio', 'Administración de Flotas y Postventa', 'Normativa Técnica Vehicular', 'Experiencias Formativas en Taller', 'Proyecto Mecatrónico Integrador II'],
  ],
  GAD: [
    ['Fundamentos de Administración', 'Documentación y Gestión de Oficina', 'Matemática Empresarial', 'Contabilidad Básica', 'Comunicación Empresarial', 'Ofimática Administrativa'],
    ['Organización y Métodos', 'Gestión del Talento Humano I', 'Economía Empresarial', 'Estadística Administrativa', 'Derecho Empresarial y Laboral', 'Inglés Comercial'],
    ['Administración Logística y Almacenes', 'Gestión del Talento Humano II', 'Marketing Estratégico', 'Costos y Presupuestos', 'Sistemas Administrativos del Estado', 'Ética Profesional'],
    ['Gestión Financiera Empresarial', 'Planificación Estratégica', 'Atención al Cliente y Calidad de Servicio', 'Contrataciones y Adquisiciones', 'Sistemas de Información Gerencial', 'Emprendimiento y Planes de Negocio'],
    ['Gestión de Operaciones y Procesos', 'Evaluación de Proyectos de Inversión', 'Comercio Exterior Básico', 'Auditoría Administrativa', 'Liderazgo y Gestión del Cambio', 'Proyecto Administrativo Integrador I'],
    ['Dirección y Gerencia de MYPES', 'Gestión Pública y Modernización', 'Indicadores de Gestión (KPIs)', 'Responsabilidad Social Corporativa', 'Experiencias Formativas Empresariales', 'Proyecto Administrativo Integrador II'],
  ],
  ASAD: [
    ['Redacción Administrativa y Comercial', 'Organización de Oficina Moderna', 'Digitación y Procesamiento de Textos', 'Comunicación Oral y Escrita', 'Relaciones Humanas', 'Ofimática Profesional I'],
    ['Trámite Documentario y Archivo', 'Atención al Público y Protocolo', 'Contabilidad Básica para Asistentes', 'Estadística Descriptiva', 'Ofimática Profesional II', 'Inglés Comercial I'],
    ['Gestión Documental Digital', 'Organización de Eventos Institucionales', 'Asistencia en Recursos Humanos', 'Legislación Laboral Básica', 'Etiqueta Empresarial', 'Ética Profesional'],
    ['Asistencia en Logística y Compras', 'Redacción de Informes y Actas', 'Gestión de Agenda y Despacho', 'Software de Gestión Administrativa', 'Inglés Comercial II', 'Emprendimiento de Servicios'],
    ['Asistencia de Gerencia y Dirección', 'Control de Presupuestos de Oficina', 'Gestión de la Calidad en Atención', 'Imagen Institucional y Relaciones Públicas', 'Sistemas de Archivo Institucional', 'Proyecto de Asistencia Integrador I'],
    ['Asistencia en Gestión Pública', 'Coordinación Administrativa Integral', 'Herramientas Colaborativas en la Nube', 'Normativa de Transparencia y Archivo', 'Experiencias Formativas Administrativas', 'Proyecto de Asistencia Integrador II'],
  ],
  AOT: [
    ['Fundamentos del Turismo y Hospitalidad', 'Geografía Turística del Perú y Ucayali', 'Patrimonio Natural y Cultural Amazónico', 'Comunicación Turística', 'Inglés Turístico I', 'Ofimática Aplicada'],
    ['Operaciones de Agencias de Viajes', 'Técnicas de Guiado Turístico', 'Historia y Cultura Regional', 'Primeros Auxilios en Turismo', 'Inglés Turístico II', 'Servicio al Cliente'],
    ['Gestión de Alojamiento y Hotelería', 'Ecoturismo y Turismo Sostenible', 'Diseño de Circuitos y Rutas Turísticas', 'Contabilidad Turística Básica', 'Marketing Turístico', 'Ética y Hospitalidad'],
    ['Gestión de Alimentos y Bebidas', 'Operación de Tours Amazónicos', 'Costos y Tarifas Turísticas', 'Legislación Turística y Ambiental', 'Inglés Turístico III', 'Emprendimiento Turístico'],
    ['Gestión de Eventos y Congresos', 'Turismo Rural Comunitario', 'Comercialización Digital de Destinos', 'Calidad en Servicios Turísticos', 'Administración de Empresas Turísticas', 'Proyecto Turístico Integrador I'],
    ['Planificación y Desarrollo de Destinos', 'Seguridad y Gestión de Riesgos en Tours', 'Proyectos de Inversión Turística', 'Sistemas de Reservas y GDS', 'Experiencias Formativas Turísticas', 'Proyecto Turístico Integrador II'],
  ],
  MFOR: [
    ['Botánica y Dendrología Amazónica', 'Ecología Forestal', 'Topografía y Cartografía Forestal', 'Matemática Aplicada', 'Comunicación Efectiva', 'Ofimática Técnica'],
    ['Dasometría e Inventarios Forestales', 'Suelos Forestales y Conservación', 'Viveros y Propagación Forestal', 'Climatología Amazónica', 'Seguridad en Campo Forestal', 'Inglés Técnico Forestal'],
    ['Silvicultura Tropical', 'Sistemas de Información Geográfica (SIG)', 'Protección y Sanidad Forestal', 'Plantaciones Forestales', 'Legislación Forestal y Fauna Silvestre', 'Ética Ambiental'],
    ['Aprovechamiento Forestal de Impacto Reducido', 'Tecnología de la Madera I', 'Manejo de Cuencas Hidrográficas', 'Sistemas Agroforestales', 'Extensión y Gestión Comunitaria', 'Emprendimiento Forestal'],
    ['Planes de Manejo Forestal Sostenible', 'Tecnología e Industria de la Madera II', 'Certificación Forestal y Trazabilidad', 'Valoración Económica de Servicios Ecosistémicos', 'Gestión de Áreas Naturales Protegidas', 'Proyecto Forestal Integrador I'],
    ['Auditoría y Supervisión Forestal', 'Restauración de Ecosistemas Degradados', 'Comercialización de Productos Forestales', 'Evaluación de Impacto Ambiental', 'Experiencias Formativas Forestales', 'Proyecto Forestal Integrador II'],
  ],
  PAGR: [
    ['Botánica y Fisiología Vegetal', 'Anatomía y Fisiología Animal', 'Edafología y Manejo de Suelos', 'Matemática Aplicada', 'Comunicación Efectiva', 'Ofimática Agropecuaria'],
    ['Preparación de Suelos y Mecanización', 'Nutrición y Alimentación Animal', 'Propagación de Plantas y Viveros', 'Agrometeorología Amazónica', 'Seguridad y Salud Agropecuaria', 'Inglés Técnico Agropecuario'],
    ['Cultivos Tropicales I (Cacao, Palma, Café)', 'Producción de Aves y Porcinos', 'Sanidad Vegetal y Manejo Integrado de Plagas', 'Riego y Drenaje Agrícola', 'Topografía Agrícola', 'Ética Profesional'],
    ['Cultivos Tropicales II (Frutales y Panllevar)', 'Producción de Bovinos y Ganadería Tropical', 'Sanidad Animal y Prevención Veterinaria', 'Mejoramiento Genético Básico', 'Agricultura Orgánica y Sostenible', 'Emprendimiento Agrario'],
    ['Procesamiento Primario y Poscosecha', 'Acuicultura Amazónica Básica', 'Gestión y Administración de Fundos', 'Costos y Comercialización Agropecuaria', 'Extensión Rural y Asociatividad', 'Proyecto Agropecuario Integrador I'],
    ['Agronegocios y Cadenas Productivas', 'Buenas Prácticas Agrícolas y Pecuarias', 'Formulación de Proyectos Productivos', 'Normativa Sanitaria SENASA', 'Experiencias Formativas Agropecuarias', 'Proyecto Agropecuario Integrador II'],
  ],
};

function generarUnidadesGenericasPorCarrera(codigo: string, nombrePrograma: string): ReadonlyArray<readonly string[]> {
  const pref = nombrePrograma.trim() || codigo;
  return [
    [`Fundamentos de ${pref} I`, 'Matemática Aplicada', 'Comunicación Efectiva', 'Seguridad y Salud Ocupacional', 'Herramientas Tecnológicas Básicas', 'Introducción al Sector Productivo'],
    [`Fundamentos de ${pref} II`, 'Estadística Aplicada', 'Procesos Técnicos Básicos', 'Normativa Técnica Institucional', 'Inglés Técnico I', 'Gestión de Recursos'],
    [`Operaciones Especializadas en ${pref} I`, 'Control de Calidad Técnico', 'Instrumentación y Herramientas', 'Sistemas de Información Aplicados', 'Ética Profesional', 'Taller Técnico I'],
    [`Operaciones Especializadas en ${pref} II`, 'Costos y Presupuestos Técnicos', 'Inglés Técnico II', 'Gestión Ambiental Aplicada', 'Emprendimiento Productivo', 'Taller Técnico II'],
    [`Gestión y Supervisión en ${pref}`, 'Innovación Tecnológica Aplicada', 'Formulación de Proyectos Técnicos', 'Aseguramiento de la Calidad', 'Legislación Sectorial', 'Proyecto Integrador I'],
    [`Dirección Operativa en ${pref}`, 'Evaluación de Procesos y Mejora Continua', 'Gestión Empresarial Aplicada', 'Normativa Profesional Vigente', 'Experiencias Formativas en Situaciones Reales', 'Proyecto Integrador II'],
  ];
}

function hashEntero(semilla: string): number {
  const digest = createHash('sha256').update(semilla).digest();
  return digest.readUInt32BE(0);
}

/**
 * Guardia estricta de entorno DEMO / SANDBOX:
 * 1. NUNCA se activa en un entorno oficial institucional (SIGD_ENTORNO_OFICIAL === 'true').
 * 2. NUNCA se activa si SIGD_DEMO_HISTORIAL_AUTO === 'false'.
 * 3. En pruebas unitarias (NODE_ENV === 'test'), solo si SIGD_DEMO_HISTORIAL_AUTO === 'true'.
 * 4. Cuando NODE_ENV === 'production', SOLO se activa si el despliegue está declarado explícitamente
 *    como sandbox demostrativo (SIGD_ENTORNO_OFICIAL === 'false' && SEED_DEMO_ON_BOOT === 'true')
 *    Y la base PostgreSQL real es explícitamente de demostración ('sigd_renato' o contiene 'demo'/'sandbox').
 * 5. En desarrollo local, solo sobre bases 'sigd_jacobo_demo' o bases cuyo nombre contenga 'demo'/'sandbox'.
 */
export async function esEntornoDemoHistorialHabilitado(conexion: ConexionSqlDemo): Promise<boolean> {
  if (process.env.SIGD_ENTORNO_OFICIAL === 'true') return false;
  if (process.env.SIGD_DEMO_HISTORIAL_AUTO === 'false') return false;
  if (process.env.NODE_ENV === 'test' && process.env.SIGD_DEMO_HISTORIAL_AUTO !== 'true') return false;

  const esSandboxRenderDeclarado =
    process.env.SIGD_ENTORNO_OFICIAL === 'false' &&
    process.env.SEED_DEMO_ON_BOOT === 'true';

  if (process.env.NODE_ENV === 'production' && !esSandboxRenderDeclarado) {
    return false;
  }

  const dbRes = await conexion
    .query<{ db: string }>('SELECT current_database() AS db')
    .catch(() => ({ rows: [] as Array<{ db: string }> }));

  const dbName = (dbRes.rows[0]?.db ?? '').trim().toLowerCase();
  if (!dbName) return false;

  if (dbName === 'sigd_jacobo_demo') return true;
  if (esSandboxRenderDeclarado && (dbName === 'sigd_renato' || /demo|sandbox/.test(dbName))) {
    return true;
  }
  if (process.env.NODE_ENV !== 'production' && /demo|sandbox/.test(dbName)) {
    return true;
  }
  return false;
}

export function construirHistorialAcademicoDemo(params: {
  personaId: string;
  dni: string;
  apellidosNombres: string;
  programaId: string;
  programaCodigo: string;
  programaNombre: string;
}): HistorialAcademicoDemoGenerado {
  const dniLimpio = params.dni.replace(/\D+/g, '');
  const codigoRaw = params.programaCodigo.trim().toUpperCase();
  const codigoCatalogo = codigoRaw === 'ADE' ? 'GAD' : codigoRaw;
  const malla =
    UNIDADES_DIDACTICAS_POR_CARRERA[codigoCatalogo] ??
    generarUnidadesGenericasPorCarrera(codigoRaw || 'TEC', params.programaNombre);

  const semestresAprobados: SemestreDemoGenerado[] = [];
  let sumaPonderadaTotal = 0;
  let creditosTotales = 0;
  let horasAcademicasTotales = 0;

  for (let sIdx = 0; sIdx < 6; sIdx += 1) {
    const nombresUnidades = malla[sIdx];
    const creditosSem = CREDITOS_POR_SEMESTRE[sIdx];
    const asignaturas: AsignaturaDemoGenerada[] = [];

    let sumaPonderadaSem = 0;
    let totalCredSem = 0;
    let totalHorasSem = 0;

    for (let uIdx = 0; uIdx < 6; uIdx += 1) {
      const codUnidad = `${codigoRaw || 'UD'}-${(sIdx + 1) * 100 + (uIdx + 1)}`;
      const creditos = creditosSem[uIdx];
      const horas = HORAS_POR_ASIGNATURA[uIdx];
      const h = hashEntero(`${dniLimpio}|${params.personaId}|${codigoRaw}|${codUnidad}`);
      const nota = 14 + (h % 6);

      asignaturas.push({
        codigo: codUnidad,
        nombre: nombresUnidades[uIdx],
        creditos,
        horas,
        nota,
        estado: 'APROBADO',
      });

      sumaPonderadaSem += nota * creditos;
      totalCredSem += creditos;
      totalHorasSem += horas;
    }

    const promedioSemestre = Math.round((sumaPonderadaSem / totalCredSem) * 100) / 100;
    semestresAprobados.push({
      semestre: ROMANOS[sIdx],
      periodo: PERIODOS_DEMO[sIdx],
      creditos: totalCredSem,
      horas: totalHorasSem,
      promedioSemestre,
      condicion: 'APROBADO',
      asignaturas,
    });

    sumaPonderadaTotal += sumaPonderadaSem;
    creditosTotales += totalCredSem;
    horasAcademicasTotales += totalHorasSem;
  }

  const promedioFinal = Math.round((sumaPonderadaTotal / creditosTotales) * 100) / 100;
  const sufijoMatricula = dniLimpio.slice(-6).padStart(6, '0');

  return {
    tipoDocumentoIdentidad: 'DNI',
    numeroDocumentoIdentidad: dniLimpio,
    personaId: params.personaId,
    apellidosNombres: params.apellidosNombres.trim(),
    codigoMatricula: `MAT-DEMO-${codigoRaw}-${sufijoMatricula}`,
    programaId: params.programaId,
    programaCodigo: codigoRaw,
    programaEstudios: params.programaNombre.trim(),
    planEstudios: 'Plan Modular Institucional DEMO (Sin validez legal)',
    periodoIngreso: PERIODOS_DEMO[0],
    periodoEgreso: PERIODOS_DEMO[5],
    totalSemestres: 6,
    semestresAprobados,
    horasAcademicasTotales,
    creditosTotales,
    promedioFinal,
    notaMinimaAprobatoria: 13,
    fechaInicio: '2021-03-15',
    fechaTermino: '2023-12-20',
    culminado: true,
    aprobado: true,
    numeroActaFinal: `ACT-DEMO-${codigoRaw}-${dniLimpio}`,
    estadoAcademico: 'CULMINADO_APROBADO',
    esSinteticoDemo: true,
    observaciones: OBSERVACION_HISTORIAL_DEMO_AUTO,
  };
}

async function resolverProgramaParaDemo(
  conexion: ConexionSqlDemo,
  params: {
    programaSolicitado: { programaId: string; codigo: string; nombre: string } | null;
    vinculosAcademicos: ReadonlyArray<{ programaId: string | null; programaCodigo: string | null; programaNombre: string | null }>;
    asuntoExpediente?: string | null;
  },
): Promise<{ programaId: string; codigo: string; nombre: string } | null> {
  if (params.programaSolicitado) {
    return params.programaSolicitado;
  }

  const vinculoConPrograma = params.vinculosAcademicos.find((v) => v.programaId && v.programaCodigo && v.programaNombre);
  if (vinculoConPrograma && vinculoConPrograma.programaId && vinculoConPrograma.programaCodigo && vinculoConPrograma.programaNombre) {
    return {
      programaId: vinculoConPrograma.programaId,
      codigo: vinculoConPrograma.programaCodigo,
      nombre: vinculoConPrograma.programaNombre,
    };
  }

  const programasRes = await conexion
    .query<{ programa_id: string; codigo: string; nombre: string }>(
      `SELECT programa_id::text, codigo, nombre
         FROM sigd_org.programa_estudio
        WHERE vigente = TRUE
        ORDER BY codigo ASC`,
    )
    .catch(() => ({ rows: [] as Array<{ programa_id: string; codigo: string; nombre: string }> }));

  if (programasRes.rows.length === 0) return null;

  const asunto = (params.asuntoExpediente ?? '').trim();
  if (asunto) {
    const normAsunto = asunto
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toUpperCase();
    for (const p of programasRes.rows) {
      const normNom = p.nombre.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
      if (normAsunto.includes(normNom) || new RegExp(`\\b${p.codigo.toUpperCase()}\\b`).test(normAsunto)) {
        return { programaId: p.programa_id, codigo: p.codigo, nombre: p.nombre };
      }
    }
  }

  const primero = programasRes.rows[0];
  return { programaId: primero.programa_id, codigo: primero.codigo, nombre: primero.nombre };
}

export async function asegurarHistorialAcademicoDemoSiCorresponde(
  conexion: ConexionSqlDemo,
  params: {
    solicitanteId: string;
    solicitanteNombre: string;
    solicitanteDocumento: string | null;
    documentosSolicitante: readonly string[];
    matriculasSolicitante: readonly string[];
    programaSolicitado: { programaId: string; codigo: string; nombre: string } | null;
    vinculosAcademicos: ReadonlyArray<{ programaId: string | null; programaCodigo: string | null; programaNombre: string | null }>;
    asuntoExpediente?: string | null;
  },
): Promise<boolean> {
  const habilitado = await esEntornoDemoHistorialHabilitado(conexion);
  if (!habilitado) return false;

  const dniPrincipal = (params.solicitanteDocumento ?? '').replace(/\D+/g, '') || params.documentosSolicitante[0] || '';
  if (!params.solicitanteId || dniPrincipal.length < 6 || !params.solicitanteNombre.trim()) {
    return false;
  }

  const programa = await resolverProgramaParaDemo(conexion, {
    programaSolicitado: params.programaSolicitado,
    vinculosAcademicos: params.vinculosAcademicos,
    asuntoExpediente: params.asuntoExpediente,
  });
  if (!programa) return false;

  const existentesRes = await conexion.query<{
    es_sintetico_demo: boolean;
    estado_academico: string;
    programa_id: string | null;
    programa_estudios: string;
  }>(
    `SELECT COALESCE(r.es_sintetico_demo, FALSE) AS es_sintetico_demo,
            r.estado_academico,
            r.programa_id::text,
            r.programa_estudios
       FROM sigd_doc.registro_estudios_superiores r
      WHERE r.persona_id = $1::uuid
         OR (
           r.persona_id IS NULL
           AND (
             (cardinality($2::text[]) > 0 AND regexp_replace(r.numero_documento_identidad, '[^0-9]', '', 'g') = ANY($2::text[]))
             OR (cardinality($3::text[]) > 0 AND r.codigo_matricula IS NOT NULL AND UPPER(TRIM(r.codigo_matricula)) = ANY($3::text[]))
           )
         )`,
    [params.solicitanteId, params.documentosSolicitante, params.matriculasSolicitante],
  );

  for (const fila of existentesRes.rows) {
    if (!fila.es_sintetico_demo) {
      return false;
    }
    if (fila.estado_academico === 'INCOMPLETO' || fila.estado_academico === 'DESAPROBADO') {
      return false;
    }
    const mismaCarrera =
      (fila.programa_id && fila.programa_id === programa.programaId) ||
      fila.programa_estudios.trim().toLowerCase() === programa.nombre.trim().toLowerCase();
    if (mismaCarrera || !params.programaSolicitado) {
      return false;
    }
  }

  const historial = construirHistorialAcademicoDemo({
    personaId: params.solicitanteId,
    dni: dniPrincipal,
    apellidosNombres: params.solicitanteNombre,
    programaId: programa.programaId,
    programaCodigo: programa.codigo,
    programaNombre: programa.nombre,
  });

  await conexion.query(
    `INSERT INTO sigd_doc.registro_estudios_superiores (
       tipo_documento_identidad,
       numero_documento_identidad,
       persona_id,
       apellidos_nombres,
       codigo_matricula,
       programa_id,
       programa_estudios,
       plan_estudios,
       periodo_ingreso,
       periodo_egreso,
       total_semestres,
       semestres_aprobados,
       horas_academicas_totales,
       creditos_totales,
       promedio_final,
       nota_minima_aprobatoria,
       fecha_inicio,
       fecha_termino,
       culminado,
       aprobado,
       numero_acta_final,
       estado_academico,
       es_sintetico_demo,
       observaciones
     ) VALUES (
       $1, $2, $3::uuid, $4, $5,
       $6::uuid, $7, $8, $9, $10,
       $11, $12::jsonb, $13, $14, $15,
       $16, $17::date, $18::date, $19, $20,
       $21, $22, TRUE, $23
     )
     ON CONFLICT (numero_documento_identidad, numero_acta_final) DO NOTHING`,
    [
      historial.tipoDocumentoIdentidad,
      historial.numeroDocumentoIdentidad,
      historial.personaId,
      historial.apellidosNombres,
      historial.codigoMatricula,
      historial.programaId,
      historial.programaEstudios,
      historial.planEstudios,
      historial.periodoIngreso,
      historial.periodoEgreso,
      historial.totalSemestres,
      JSON.stringify(historial.semestresAprobados),
      historial.horasAcademicasTotales,
      historial.creditosTotales,
      historial.promedioFinal,
      historial.notaMinimaAprobatoria,
      historial.fechaInicio,
      historial.fechaTermino,
      historial.culminado,
      historial.aprobado,
      historial.numeroActaFinal,
      historial.estadoAcademico,
      historial.observaciones,
    ],
  );

  return true;
}
