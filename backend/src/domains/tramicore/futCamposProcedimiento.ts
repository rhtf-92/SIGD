import {
  CATALOGO_DOCUMENTAL_POR_CODIGO_INTERNO,
  type ConfiguracionDocumentalProcedimiento,
} from './catalogoDocumentalTupa2026.js';
import { obtenerClasificacionProcedimiento } from './clasificacionCatalogoTupa.js';

export type CategoriaProcedimientoTupa =
  | 'ACADEMICO_ADMINISTRATIVO'
  | 'CENTRO_IDIOMAS'
  | 'VENTA_SERVICIO_PRODUCTIVO'
  | 'ALQUILER'
  | 'ADMINISTRATIVO_GENERAL';

export interface CampoParticularProcedimiento {
  clave: string;
  etiqueta: string;
  tipo: 'texto' | 'numero' | 'fecha' | 'select' | 'textarea';
  obligatorio: boolean;
  opciones?: readonly string[];
  placeholder?: string;
  ayuda?: string;
}

export interface DefinicionCamposFutProcedimiento {
  codigo: string;
  nombre: string;
  rubro: string;
  categoria: CategoriaProcedimientoTupa;
  categoriaEtiqueta: string;
  camposParticulares: readonly CampoParticularProcedimiento[];
  valoresInternosImplicitos?: Readonly<Record<string, string>>;
}

const PROGRAMAS_ESTUDIO_OFICIALES: readonly string[] = [
  'Administración de Operaciones Turísticas',
  'Asistencia Administrativa',
  'Construcción Civil',
  'Contabilidad',
  'Desarrollo de Sistemas de Información',
  'Electricidad Industrial',
  'Enfermería Técnica',
  'Gestión Administrativa',
  'Manejo Forestal',
  'Mecatrónica Automotriz',
  'Producción Agropecuaria',
];

const CAMPO_PROGRAMA: CampoParticularProcedimiento = {
  clave: 'programaEstudios',
  etiqueta: 'Programa de estudios',
  tipo: 'select',
  obligatorio: false,
  opciones: PROGRAMAS_ESTUDIO_OFICIALES,
};

export function clasificarCategoriaProcedimientoTupa(
  codigoProcedimiento: string,
  denominacion?: string,
  rubro?: string,
): { categoria: CategoriaProcedimientoTupa; etiqueta: string } {
  const cod = codigoProcedimiento.trim().toUpperCase();
  const cfg = CATALOGO_DOCUMENTAL_POR_CODIGO_INTERNO.get(cod);
  const clasif = obtenerClasificacionProcedimiento(cod);
  const nombreNorm = (cfg?.nombre ?? denominacion ?? cod).toLowerCase();
  const rubroNorm = (cfg?.rubro ?? rubro ?? '').toLowerCase();

  if (['SUZ26-006', 'SUZ26-007', 'SUZ26-008', 'SUZ26-009'].includes(cod)) {
    return { categoria: 'CENTRO_IDIOMAS', etiqueta: clasif?.categoriaVisible ?? 'Centro de Idiomas' };
  }
  if (clasif?.familiaFuncional === 'ALQUILER') {
    return { categoria: 'ALQUILER', etiqueta: clasif.categoriaVisible };
  }
  if (clasif?.familiaFuncional === 'VENTA') {
    return { categoria: 'VENTA_SERVICIO_PRODUCTIVO', etiqueta: clasif.categoriaVisible };
  }
  if (cod === 'SUZ26-068') {
    return { categoria: 'ADMINISTRATIVO_GENERAL', etiqueta: clasif?.categoriaVisible ?? 'Trámites Documentarios' };
  }
  if (
    /certificado|constancia|t[ií]tulo|matr[ií]cula|pr[aá]ctica|experiencia|modular|convalidaci[oó]n|traslado|licencia|reincorporaci[oó]n|subsanaci[oó]n|egresado|notas|estudios|s[ií]labo|duplicado|grado|examen|admisi[oó]n|repitencia|retiro|carn[eé]|evaluaci[oó]n|recuperaci[oó]n|visaci[oó]n|bachiller|cepretec|colaci[oó]n|caligrafiado|medalla|protector/.test(
      nombreNorm,
    ) ||
    /acad[eé]mic|titulaci[oó]n|secretar[ií]a\s+acad[eé]mica/.test(rubroNorm)
  ) {
    return { categoria: 'ACADEMICO_ADMINISTRATIVO', etiqueta: clasif?.categoriaVisible ?? 'Trámites Documentarios' };
  }
  return { categoria: 'ADMINISTRATIVO_GENERAL', etiqueta: clasif?.categoriaVisible ?? 'Trámites Documentarios' };
}

/**
 * Devuelve la configuración individual y exacta de campos particulares para cada
 * uno de los 72 procedimientos TUPA 2026 del IESTP Público «Suiza».
 * - Certificado de Inglés (SUZ26-006): NO solicita idioma, nivel ni periodo (idioma='Inglés' implícito).
 * - Examen de Suficiencia (SUZ26-009): solo Inglés o Portugués (NO Japonés).
 * - Certificado de Estudios Superiores (SUZ26-035): el programa se elige en su selector propio + DNI.
 * - Ventas y Alquileres: solo campos operativos propios, CERO campos académicos.
 */
export function resolverCamposParticularesTupa(
  codigoProcedimiento: string,
  denominacionFallback?: string,
  rubroFallback?: string,
): DefinicionCamposFutProcedimiento {
  const cod = codigoProcedimiento.trim().toUpperCase();
  const cfg: ConfiguracionDocumentalProcedimiento | undefined = CATALOGO_DOCUMENTAL_POR_CODIGO_INTERNO.get(cod);
  const nombre = cfg?.nombre ?? denominacionFallback ?? cod;
  const rubro = cfg?.rubro ?? rubroFallback ?? 'Trámites y Servicios Institucionales';
  const { categoria, etiqueta: categoriaEtiqueta } = clasificarCategoriaProcedimientoTupa(cod, nombre, rubro);

  let campos: CampoParticularProcedimiento[] = [];
  let valoresInternosImplicitos: Record<string, string> | undefined;

  switch (cod) {
    // --- Centro de Idiomas ---
    case 'SUZ26-006':
      // Certificado de Inglés: NO pedir Idioma solicitado, Nivel/Ciclo ni Periodo
      campos = [];
      valoresInternosImplicitos = { idioma: 'Inglés' };
      break;
    case 'SUZ26-007':
    case 'SUZ26-008':
      campos = [
        {
          clave: 'idioma',
          etiqueta: 'Idioma',
          tipo: 'select',
          obligatorio: false,
          opciones: ['Inglés', 'Portugués'],
        },
        {
          clave: 'turno',
          etiqueta: 'Turno preferido',
          tipo: 'select',
          obligatorio: false,
          opciones: ['Mañana', 'Tarde', 'Noche'],
        },
      ];
      break;
    case 'SUZ26-009':
      // Examen de Suficiencia de Inglés y/o Portugués: solo idiomas permitidos
      campos = [
        {
          clave: 'idioma',
          etiqueta: 'Idioma a evaluar',
          tipo: 'select',
          obligatorio: false,
          opciones: ['Inglés', 'Portugués'],
        },
      ];
      break;
    case 'SUZ26-010':
      campos = [
        {
          clave: 'modalidadCepretec',
          etiqueta: 'Modalidad CEPRETEC',
          tipo: 'select',
          obligatorio: false,
          opciones: [
            'Matrícula CEPRETEC (S/ 400.00)',
            'Matrícula último mes (S/ 200.00)',
            'Matrícula última semana (S/ 60.00)',
            'Solo simulacro (S/ 50.00)',
            'Venta de guías (S/ 40.00)',
            'Cambio de carrera antes del primer simulacro (S/ 10.00)',
          ],
        },
        {
          clave: 'cantidadSolicitada',
          etiqueta: 'Cantidad (solo para simulacros o guías)',
          tipo: 'numero',
          obligatorio: false,
          placeholder: 'Ej. 1',
        },
        {
          clave: 'turno',
          etiqueta: 'Turno preferido',
          tipo: 'select',
          obligatorio: false,
          opciones: ['Mañana', 'Tarde', 'Noche'],
        },
      ];
      break;

    // --- Ventas de Productos y Servicios Productivos (cero campos académicos) ---
    case 'SUZ26-019':
      // Venta de Mangos: cantidad y unidad de medida (ciento = 100 mangos = S/ 15.00)
      campos = [
        {
          clave: 'cantidadSolicitada',
          etiqueta: 'Cantidad (cientos)',
          tipo: 'numero',
          obligatorio: false,
          placeholder: 'Ej. 2',
          ayuda: 'Tarifa oficial TUPA: S/ 15.00 por ciento (2 cientos = 200 mangos = S/ 30.00).',
        },
        {
          clave: 'unidadMedida',
          etiqueta: 'Unidad de medida',
          tipo: 'select',
          obligatorio: false,
          opciones: ['Ciento (100 unidades)'],
        },
        {
          clave: 'fechaEntregaEstimada',
          etiqueta: 'Fecha estimada de recojo',
          tipo: 'fecha',
          obligatorio: false,
        },
      ];
      break;
    case 'SUZ26-021':
      // Venta de Patos Pichones (agrupa ref. SUZ26-022): Hembra S/ 30.00 · Macho S/ 40.00
      campos = [
        {
          clave: 'varianteTarifa',
          etiqueta: 'Variante (sexo / tarifa TUPA)',
          tipo: 'select',
          obligatorio: false,
          opciones: [
            'Pato Pichón Hembra (S/ 30.00)',
            'Pato Pichón Macho (S/ 40.00)',
          ],
          ayuda: 'Hembra S/ 30.00 por unidad · Macho S/ 40.00 por unidad (ref. agrupada SUZ26-022).',
        },
        {
          clave: 'cantidadSolicitada',
          etiqueta: 'Cantidad (unidades)',
          tipo: 'numero',
          obligatorio: false,
          placeholder: 'Ej. 4',
        },
        {
          clave: 'fechaEntregaEstimada',
          etiqueta: 'Fecha estimada de recojo',
          tipo: 'fecha',
          obligatorio: false,
        },
      ];
      break;
    case 'SUZ26-020':
    case 'SUZ26-023':
    case 'SUZ26-024':
      campos = [
        {
          clave: 'cantidadSolicitada',
          etiqueta: 'Cantidad (unidades)',
          tipo: 'numero',
          obligatorio: false,
          placeholder: 'Ej. 5',
        },
        {
          clave: 'fechaEntregaEstimada',
          etiqueta: 'Fecha estimada de recojo',
          tipo: 'fecha',
          obligatorio: false,
        },
      ];
      break;
    case 'SUZ26-025':
      // Patos adultos machos: conservar alternativas S/ 50.00 y S/ 55.00 sin inventar criterio no establecido en TUPA
      campos = [
        {
          clave: 'cantidadSolicitada',
          etiqueta: 'Cantidad (unidades)',
          tipo: 'numero',
          obligatorio: false,
          placeholder: 'Ej. 2',
        },
        {
          clave: 'varianteTarifa',
          etiqueta: 'Alternativa tarifaria TUPA (sujeta a confirmación del área)',
          tipo: 'select',
          obligatorio: false,
          opciones: [
            'Por confirmar según evaluación en área',
            'Tarifa autorizada TUPA S/ 50.00',
            'Tarifa autorizada TUPA S/ 55.00',
          ],
        },
        {
          clave: 'fechaEntregaEstimada',
          etiqueta: 'Fecha estimada de recojo',
          tipo: 'fecha',
          obligatorio: false,
        },
      ];
      break;
    case 'SUZ26-026':
      campos = [
        {
          clave: 'pesoEstimadoKg',
          etiqueta: 'Peso estimado (kg)',
          tipo: 'numero',
          obligatorio: false,
          placeholder: 'Ej. 10',
          ayuda: 'El cobro definitivo se liquida con el peso real confirmado antes del pago (S/ 20.00/kg).',
        },
        {
          clave: 'cantidadSolicitada',
          etiqueta: 'Cantidad de ejemplares (referencial)',
          tipo: 'numero',
          obligatorio: false,
          placeholder: 'Ej. 1',
        },
        {
          clave: 'fechaEntregaEstimada',
          etiqueta: 'Fecha estimada de recojo',
          tipo: 'fecha',
          obligatorio: false,
        },
      ];
      break;
    case 'SUZ26-027':
      campos = [
        {
          clave: 'varianteTarifa',
          etiqueta: 'Categoría TUPA',
          tipo: 'select',
          obligatorio: false,
          opciones: [
            'Porcino en pie — Reproductor (S/ 25.00/kg)',
            'Porcino en pie — Carne (S/ 15.00/kg)',
          ],
        },
        {
          clave: 'pesoEstimadoKg',
          etiqueta: 'Peso estimado (kg)',
          tipo: 'numero',
          obligatorio: false,
          placeholder: 'Ej. 45',
          ayuda: 'El importe definitivo se liquida sobre el peso real confirmado por Producción Agropecuaria antes del pago.',
        },
        {
          clave: 'cantidadSolicitada',
          etiqueta: 'Cantidad de ejemplares (referencial)',
          tipo: 'numero',
          obligatorio: false,
          placeholder: 'Ej. 1',
        },
        {
          clave: 'fechaEntregaEstimada',
          etiqueta: 'Fecha estimada de recojo',
          tipo: 'fecha',
          obligatorio: false,
        },
      ];
      break;
    case 'SUZ26-028':
      campos = [
        {
          clave: 'varianteTarifa',
          etiqueta: 'Modalidad TUPA',
          tipo: 'select',
          obligatorio: false,
          opciones: [
            'Ganado vacuno — Carcasa (S/ 20.00/kg)',
            'Ganado vacuno — En pie (S/ 15.00/kg)',
          ],
        },
        {
          clave: 'pesoEstimadoKg',
          etiqueta: 'Peso estimado (kg)',
          tipo: 'numero',
          obligatorio: false,
          placeholder: 'Ej. 180',
          ayuda: 'El importe definitivo se liquida sobre el peso real confirmado por Producción Agropecuaria antes del pago.',
        },
        {
          clave: 'cantidadSolicitada',
          etiqueta: 'Cantidad de ejemplares (referencial)',
          tipo: 'numero',
          obligatorio: false,
          placeholder: 'Ej. 1',
        },
        {
          clave: 'fechaEntregaEstimada',
          etiqueta: 'Fecha estimada de recojo',
          tipo: 'fecha',
          obligatorio: false,
        },
      ];
      break;

    // --- Alquileres y Servicios (cero campos académicos) ---
    case 'SUZ26-011':
      campos = [
        { clave: 'recursoIndividual', etiqueta: 'Galpón requerido (si aplica)', tipo: 'texto', obligatorio: false, placeholder: 'Ej. GALPON-01' },
        { clave: 'fechaSolicitada', etiqueta: 'Fecha de inicio solicitada', tipo: 'fecha', obligatorio: false },
        { clave: 'cantidadCampanas', etiqueta: 'Número de campañas', tipo: 'numero', obligatorio: false, placeholder: 'Ej. 1', ayuda: 'Tarifa TUPA: S/ 500.00 por campaña (requiere contrato de alquiler).' },
        { clave: 'actividadEvento', etiqueta: 'Finalidad de uso', tipo: 'texto', obligatorio: false, placeholder: 'Ej. Campaña de crianza de pollos' },
      ];
      break;
    case 'SUZ26-012':
      campos = [
        { clave: 'recursoIndividual', etiqueta: 'Equipo / código referencial', tipo: 'texto', obligatorio: false, placeholder: 'Ej. RETRO-01' },
        { clave: 'fechaSolicitada', etiqueta: 'Fecha solicitada', tipo: 'fecha', obligatorio: false },
        { clave: 'horaInicio', etiqueta: 'Hora de inicio', tipo: 'texto', obligatorio: false, placeholder: 'Ej. 08:00' },
        { clave: 'horaFin', etiqueta: 'Hora de fin', tipo: 'texto', obligatorio: false, placeholder: 'Ej. 13:00' },
        { clave: 'horarioSolicitado', etiqueta: 'Horario solicitado', tipo: 'texto', obligatorio: false, placeholder: 'Ej. 08:00 a 13:00' },
        { clave: 'duracionUso', etiqueta: 'Duración (días / jornadas)', tipo: 'numero', obligatorio: false, placeholder: 'Ej. 1', ayuda: 'Tarifa TUPA: S/ 100.00 por jornada / día.' },
        { clave: 'cantidadEquipos', etiqueta: 'Cantidad de equipos', tipo: 'numero', obligatorio: false, placeholder: 'Ej. 1' },
        { clave: 'actividadEvento', etiqueta: 'Finalidad de uso', tipo: 'texto', obligatorio: false, placeholder: 'Ej. Capacitación técnica' },
      ];
      break;
    case 'SUZ26-017':
      campos = [
        { clave: 'recursoIndividual', etiqueta: 'Laboratorio requerido', tipo: 'texto', obligatorio: false, placeholder: 'Ej. LAB-COMP-01' },
        { clave: 'fechaSolicitada', etiqueta: 'Fecha solicitada', tipo: 'fecha', obligatorio: false },
        { clave: 'horaInicio', etiqueta: 'Hora de inicio', tipo: 'texto', obligatorio: false, placeholder: 'Ej. 09:00' },
        { clave: 'horaFin', etiqueta: 'Hora de fin', tipo: 'texto', obligatorio: false, placeholder: 'Ej. 12:00' },
        { clave: 'horarioSolicitado', etiqueta: 'Horario solicitado', tipo: 'texto', obligatorio: false, placeholder: 'Ej. 09:00 a 12:00' },
        { clave: 'duracionUso', etiqueta: 'Duración (horas)', tipo: 'numero', obligatorio: false, placeholder: 'Ej. 3', ayuda: 'Tarifa TUPA: S/ 20.00 por hora.' },
        { clave: 'cantidadEquipos', etiqueta: 'Cantidad de laboratorios', tipo: 'numero', obligatorio: false, placeholder: 'Ej. 1' },
        { clave: 'actividadEvento', etiqueta: 'Finalidad de uso', tipo: 'texto', obligatorio: false, placeholder: 'Ej. Taller práctico de informática' },
      ];
      break;
    case 'SUZ26-013':
    case 'SUZ26-014':
    case 'SUZ26-015':
    case 'SUZ26-016':
    case 'SUZ26-018':
      campos = [
        {
          clave: 'recursoIndividual',
          etiqueta: cod === 'SUZ26-013' ? 'Aula solicitada (opcional)' : 'Ambiente / espacio solicitado (opcional)',
          tipo: 'texto',
          obligatorio: false,
          placeholder:
            cod === 'SUZ26-013'
              ? 'Ej. AULA-101'
              : cod === 'SUZ26-016'
              ? 'Ej. AUDITORIO-PRINCIPAL'
              : cod === 'SUZ26-014'
              ? 'Ej. CANCHA-FUTBOL'
              : 'Opcional — asignado por Administración',
        },
        { clave: 'fechaSolicitada', etiqueta: 'Fecha solicitada', tipo: 'fecha', obligatorio: false },
        { clave: 'horaInicio', etiqueta: 'Hora de inicio', tipo: 'texto', obligatorio: false, placeholder: 'Ej. 08:00' },
        { clave: 'horaFin', etiqueta: 'Hora de fin', tipo: 'texto', obligatorio: false, placeholder: 'Ej. 12:00' },
        { clave: 'horarioSolicitado', etiqueta: 'Horario solicitado', tipo: 'texto', obligatorio: false, placeholder: 'Ej. 08:00 a 12:00' },
        {
          clave: 'duracionUso',
          etiqueta: cod === 'SUZ26-015' ? 'Duración (periodos)' : 'Duración (días / jornadas)',
          tipo: 'texto',
          obligatorio: false,
          placeholder: cod === 'SUZ26-015' ? 'Ej. 1 periodo' : 'Ej. 1 día',
        },
        { clave: 'actividadEvento', etiqueta: 'Finalidad o actividad', tipo: 'texto', obligatorio: false, placeholder: 'Describa brevemente la actividad' },
      ];
      break;
    case 'SUZ26-029':
      campos = [
        { clave: 'especieAnimal', etiqueta: 'Especie / raza', tipo: 'texto', obligatorio: false, placeholder: 'Ej. Porcino / vacuno' },
        { clave: 'fechaSolicitada', etiqueta: 'Fecha requerida para el servicio', tipo: 'fecha', obligatorio: false },
      ];
      break;

    // --- Certificado de Estudios Superiores (6 semestres): usa selector dedicado de Programa + DNI ---
    case 'SUZ26-035':
      campos = [];
      break;

    // --- Prácticas, EFSRT y Certificado Modular ---
    case 'SUZ26-001':
    case 'SUZ26-002':
    case 'SUZ26-003':
      campos = [CAMPO_PROGRAMA];
      break;
    case 'SUZ26-004':
    case 'SUZ26-005':
      campos = [
        CAMPO_PROGRAMA,
        {
          clave: 'modulo',
          etiqueta: 'Módulo',
          tipo: 'select',
          obligatorio: false,
          opciones: ['Módulo I', 'Módulo II', 'Módulo III', 'Módulo IV'],
        },
      ];
      break;

    // --- Constancias y Documentos Académicos Específicos ---
    case 'SUZ26-053':
      campos = [
        CAMPO_PROGRAMA,
        {
          clave: 'tipoConstancia',
          etiqueta: 'Tipo de constancia',
          tipo: 'select',
          obligatorio: false,
          opciones: ['Constancia de Estudios', 'Constancia de Matrícula', 'Constancia de Título'],
        },
      ];
      break;
    case 'SUZ26-044':
    case 'SUZ26-045':
      campos = [
        CAMPO_PROGRAMA,
        { clave: 'numeroTitulo', etiqueta: 'N.° de Título (si lo conoce)', tipo: 'texto', obligatorio: false, placeholder: 'Opcional' },
      ];
      break;
    case 'SUZ26-065':
      campos = [
        { ...CAMPO_PROGRAMA, etiqueta: 'Programa de estudios de origen' },
        {
          clave: 'programaDestino',
          etiqueta: 'Programa de estudios de destino',
          tipo: 'select',
          obligatorio: false,
          opciones: PROGRAMAS_ESTUDIO_OFICIALES,
        },
      ];
      break;
    case 'SUZ26-066':
    case 'SUZ26-072':
      campos = [
        CAMPO_PROGRAMA,
        { clave: 'institucionOrigen', etiqueta: 'Instituto de procedencia', tipo: 'texto', obligatorio: false, placeholder: 'Nombre del instituto de origen' },
      ];
      break;
    case 'SUZ26-068':
      campos = [
        {
          clave: 'formaEntrega',
          etiqueta: 'Modalidad de entrega',
          tipo: 'select',
          obligatorio: false,
          opciones: [
            'Entrega digital (correo electrónico / casilla)',
            'Reproducción física (copia simple presencial)',
          ],
          ayuda: 'La entrega digital no genera cobro de reproducción. En copias físicas el costo se valida según normativa vigente antes de emitir cobro.',
        },
      ];
      break;
    case 'SUZ26-069':
      campos = [
        {
          clave: 'tipoDocumentoBuscado',
          etiqueta: 'Documento solicitado',
          tipo: 'select',
          obligatorio: false,
          opciones: ['Boleta de notas', 'Sílabo', 'Otro documento académico'],
        },
        {
          clave: 'cantidadSolicitada',
          etiqueta: 'Cantidad de documentos',
          tipo: 'numero',
          obligatorio: false,
          placeholder: 'Ej. 1',
          ayuda: 'Tarifa TUPA: S/ 10.50 por documento.',
        },
        { clave: 'periodoReferencia', etiqueta: 'Periodo o año académico', tipo: 'texto', obligatorio: false, placeholder: 'Ej. 2024-II' },
      ];
      break;
    case 'SUZ26-057':
    case 'SUZ26-058':
    case 'SUZ26-059':
    case 'SUZ26-060':
    case 'SUZ26-061':
    case 'SUZ26-073':
      campos = [
        CAMPO_PROGRAMA,
        { clave: 'unidadDidactica', etiqueta: 'Unidad didáctica', tipo: 'texto', obligatorio: false, placeholder: 'Nombre del curso o unidad didáctica' },
      ];
      break;
    case 'SUZ26-046':
    case 'SUZ26-062':
      campos = [
        CAMPO_PROGRAMA,
        {
          clave: 'semestreOCiclo',
          etiqueta: 'Semestre',
          tipo: 'select',
          obligatorio: false,
          opciones: ['I Semestre', 'II Semestre', 'III Semestre', 'IV Semestre', 'V Semestre', 'VI Semestre'],
        },
      ];
      break;
    case 'SUZ26-067':
      // Los días reales de retraso los determina Biblioteca / Unidad Administrativa, nunca el ciudadano
      campos = [
        { clave: 'referenciaEjemplar', etiqueta: 'Título o código del libro (opcional)', tipo: 'texto', obligatorio: false, placeholder: 'Opcional — los días de retraso son verificados por Biblioteca / Administración' },
      ];
      break;

    // --- Pagos directos en caja: sin campos innecesarios ---
    case 'SUZ26-030':
    case 'SUZ26-037':
    case 'SUZ26-038':
    case 'SUZ26-040':
    case 'SUZ26-041':
    case 'SUZ26-042':
    case 'SUZ26-043':
    case 'SUZ26-048':
    case 'SUZ26-075':
      campos = [];
      break;

    // --- Resto de trámites académicos (031, 032, 033, 034, 036, 039, 047, 049, 050, 051, 052, 054, 055, 056, 063, 064, 074) ---
    default:
      campos = categoria === 'ACADEMICO_ADMINISTRATIVO' ? [CAMPO_PROGRAMA] : [];
      break;
  }

  return {
    codigo: cod,
    nombre,
    rubro,
    categoria,
    categoriaEtiqueta,
    camposParticulares: campos,
    ...(valoresInternosImplicitos ? { valoresInternosImplicitos } : {}),
  };
}

/**
 * Valida en backend que el payload `datosProcedimiento` no contenga campos ajenos
 * al procedimiento seleccionado ni opciones no permitidas (ej. Japonés en Examen de Suficiencia).
 */
export function validarDatosProcedimientoPermitidos(
  codigoProcedimiento: string,
  datosProcedimiento: Record<string, string | number | boolean | null | undefined>,
): string | null {
  const def = resolverCamposParticularesTupa(codigoProcedimiento);
  const permitidos = new Map(def.camposParticulares.map((c) => [c.clave, c]));

  for (const [clave, raw] of Object.entries(datosProcedimiento)) {
    if (raw === null || raw === undefined) continue;
    const texto = typeof raw === 'boolean' ? (raw ? 'Sí' : 'No') : String(raw).trim();
    if (!texto) continue;

    // Permitir valor implícito interno exacto si llegara reenviado (ej. idioma='Inglés' en SUZ26-006)
    if (def.valoresInternosImplicitos && def.valoresInternosImplicitos[clave] === texto) {
      continue;
    }

    const campo = permitidos.get(clave);
    if (!campo) {
      return `El campo '${clave}' no corresponde al procedimiento ${def.codigo} (${def.nombre}).`;
    }
    if (campo.tipo === 'select' && campo.opciones && campo.opciones.length > 0 && !campo.opciones.includes(texto)) {
      return `El valor '${texto}' no está permitido para '${campo.etiqueta}' en este procedimiento.`;
    }
  }
  return null;
}

function formatearFechaPeruanaSiIso(valor: string): string {
  const m = valor.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return valor;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function formatearHorarioPeruano(valor: string): string {
  const limpio = valor.trim().replace(/\s*[-–]\s*/g, ' a ');
  return limpio.replace(/(\d{2}:\d{2}):\d{2}/g, '$1');
}

/**
 * Convierte el mapa `datosProcedimiento` en pares etiqueta-valor legibles para el FUT PDF,
 * incluyendo ÚNICAMENTE los datos pertinentes y realmente ingresados por el solicitante,
 * uniformizando fechas (DD/MM/YYYY) y horarios en formato peruano.
 */
export function formatearDatosParticularesParaFut(
  codigoProcedimiento: string,
  datosProcedimiento: Record<string, string | number | boolean | null | undefined> | null | undefined,
  programaNombre?: string | null,
): Array<{ etiqueta: string; valor: string }> {
  const def = resolverCamposParticularesTupa(codigoProcedimiento);
  const mapaCampos = new Map(def.camposParticulares.map((c) => [c.clave, c]));
  const salida: Array<{ etiqueta: string; valor: string }> = [];
  const esNoAcademico = def.categoria === 'VENTA_SERVICIO_PRODUCTIVO' || def.categoria === 'ALQUILER';

  // Nunca incluir Programa de Estudios en ventas o alquileres (aunque el área responsable pertenezca a una carrera)
  if (!esNoAcademico && programaNombre && programaNombre.trim().length > 0) {
    salida.push({
      etiqueta: 'Programa de estudios',
      valor: programaNombre.trim(),
    });
  }

  if (!datosProcedimiento || typeof datosProcedimiento !== 'object') {
    return salida;
  }

  // Combinar horaInicio + horaFin en horario coherente si ambos existen y no hay horarioSolicitado explícito
  const horaIni = typeof datosProcedimiento.horaInicio === 'string' ? datosProcedimiento.horaInicio.trim() : '';
  const horaFin = typeof datosProcedimiento.horaFin === 'string' ? datosProcedimiento.horaFin.trim() : '';
  const tieneHorarioExplicito = Boolean(
    typeof datosProcedimiento.horarioSolicitado === 'string' && datosProcedimiento.horarioSolicitado.trim(),
  );

  for (const [clave, raw] of Object.entries(datosProcedimiento)) {
    if (raw === null || raw === undefined) continue;
    let texto = typeof raw === 'boolean' ? (raw ? 'Sí' : 'No') : String(raw).trim();
    if (!texto) continue;
    const campo = mapaCampos.get(clave);
    if (!campo) continue;
    if (clave === 'programaEstudios' && salida.some((s) => s.etiqueta === 'Programa de estudios')) {
      continue;
    }
    if ((clave === 'horaInicio' || clave === 'horaFin') && tieneHorarioExplicito) {
      continue;
    }
    if (campo.tipo === 'fecha') {
      texto = formatearFechaPeruanaSiIso(texto);
    } else if (clave === 'horarioSolicitado' || clave === 'horaInicio' || clave === 'horaFin') {
      texto = formatearHorarioPeruano(texto);
    }
    salida.push({ etiqueta: campo.etiqueta, valor: texto });
  }

  if (!tieneHorarioExplicito && horaIni && horaFin) {
    const idxIni = salida.findIndex((s) => s.etiqueta === 'Hora de inicio');
    const idxFin = salida.findIndex((s) => s.etiqueta === 'Hora de fin');
    if (idxIni >= 0 && idxFin >= 0) {
      const filtrada = salida.filter((s) => s.etiqueta !== 'Hora de inicio' && s.etiqueta !== 'Hora de fin');
      filtrada.splice(Math.min(idxIni, idxFin), 0, {
        etiqueta: 'Horario solicitado',
        valor: `${formatearHorarioPeruano(horaIni)} a ${formatearHorarioPeruano(horaFin)} h`,
      });
      return filtrada;
    }
  }

  return salida;
}
