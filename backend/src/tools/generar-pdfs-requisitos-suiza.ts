import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import * as QRCode from 'qrcode';
import { obtenerLogoSuizaPngBuffer } from '../shared/logoInstitucional.js';

interface PlantillaRequisitoOficialSuiza {
  nombreArchivo: string;
  codigoProcedimiento: string;
  procedimientoDenominacion: string;
  tituloDocumento: string;
  subtituloNormativo: string;
  organoEmisor: string;
  numeroRegistro: string;
  titularNombre: string;
  titularDni: string;
  programaEstudios: string;
  camposEspecificos: Array<[string, string]>;
  cuerpoCertificacion: string[];
  tablaAcademica?: {
    cabeceras: [string, string, string, string];
    filas: Array<[string, string, string, string]>;
  };
  firmante1: { nombre: string; cargo: string };
  firmante2: { nombre: string; cargo: string };
}

const PLANTILLAS_REQUISITOS_SUIZA: PlantillaRequisitoOficialSuiza[] = [
  {
    nombreArchivo: '01_Certificado_Estudios_Educacion_Basica_p1-fila-01.pdf',
    codigoProcedimiento: 'p1-fila-01',
    procedimientoDenominacion: 'Traslado Interno',
    tituloDocumento: 'CERTIFICADO OFICIAL DE ESTUDIOS Y RENDIMIENTO ACADÉMICO',
    subtituloNormativo: 'EXPEDIDO CONFORME A LA LEY N° 30512 · D.S. N° 010-2017-MINEDU · TUPA 2026 (p1-fila-01)',
    organoEmisor: 'SECRETARÍA ACADÉMICA · SUBDIRECCIÓN ACADÉMICA',
    numeroRegistro: 'CERT-EB-2026-00142-IESTP-SUIZA',
    titularNombre: 'NATALIA VILLACORTA MANGIA',
    titularDni: '00117623',
    programaEstudios: 'Desarrollo de Sistemas de Información (R.D. N° 0778-2006-ED)',
    camposEspecificos: [
      ['MODALIDAD / TRÁMITE TUPA:', 'p1-fila-01 · Traslado Interno entre Programas de Estudios Licenciados'],
      ['NIVEL FORMATIVO ACREDITADO:', 'Educación Básica Regular Completa y I Semestre Tecnológico Aprobado'],
      ['PROMEDIO PONDERADO ACUMULADO:', '16.80 (DIECISÉIS Y 80/100) — CONDICIÓN: INVICTO / PROMOVIDO'],
      ['CÓDIGO MODULAR INSTITUCIONAL:', '0552810 — IESTP "Suiza" de Pucallpa (RUC: 20496155601)'],
    ],
    tablaAcademica: {
      cabeceras: ['CÓDIGO', 'UNIDAD DIDÁCTICA / ÁREA CURRICULAR EVALUADA', 'CRÉD.', 'NOTA FINAL'],
      filas: [
        ['UD-101', 'Fundamentos de Programación y Algoritmos Computacionales', '4.0', '17 (Diecisiete)'],
        ['UD-102', 'Arquitectura de Computadoras y Soporte Técnico', '3.0', '16 (Dieciséis)'],
        ['UD-103', 'Comunicación Efectiva y Redacción Académica', '2.0', '18 (Dieciocho)'],
        ['UD-104', 'Lógica Matemática y Estadística Aplicada', '3.0', '16 (Dieciséis)'],
      ],
    },
    cuerpoCertificacion: [
      'La Secretaría Académica del Instituto de Educación Superior Tecnológico Público "Suiza" de Pucallpa CERTIFICA que los',
      'registros académicos y certificados de educación básica del estudiante obran en el archivo oficial de esta casa superior',
      'de estudios, encontrándose apto(a) para el procedimiento de Traslado Interno conforme al Art. 28 del D.S. N° 010-2017-MINEDU.',
    ],
    firmante1: { nombre: 'Mg. Roberto Carlos Vela Ríos', cargo: 'Secretario Académico — IESTP "Suiza"' },
    firmante2: { nombre: 'Dr. Julio César Mori Paredes', cargo: 'Director General — IESTP "Suiza"' },
  },
  {
    nombreArchivo: '02_Certificado_Estudios_IEST_Origen_Visado_DRE_p1-fila-02.pdf',
    codigoProcedimiento: 'p1-fila-02',
    procedimientoDenominacion: 'Traslado Externo (Requisito 1 de 2)',
    tituloDocumento: 'CERTIFICADO OFICIAL DE ESTUDIOS DE EDUCACIÓN SUPERIOR (VISADO DREU)',
    subtituloNormativo: 'VISACIÓN OFICIAL DRE UCAYALI · LEY N° 30512 · D.S. N° 010-2017-MINEDU ART. 28 · TUPA (p1-fila-02)',
    organoEmisor: 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI · IESTP "SUIZA"',
    numeroRegistro: 'DREU-VIS-2026-00891-SUIZA',
    titularNombre: 'NATALIA VILLACORTA MANGIA',
    titularDni: '00117623',
    programaEstudios: 'Contabilidad / Administración de Empresas (Licenciado MINEDU)',
    camposEspecificos: [
      ['PROCEDIMIENTO TUPA DESTINO:', 'p1-fila-02 · Traslado Externo al IESTP "Suiza" de Pucallpa'],
      ['SEMESTRES ACADÉMICOS CURSADOS:', 'Semestres I y II Completos (44 Créditos Académicos Aprobados)'],
      ['RESOLUCIÓN DE VISACIÓN DREU:', 'Visado Oficial N° 0418-2026-GRU-DREU-DGP (Registro Regional de Certificados)'],
      ['ESTADO ACADÉMICO:', 'APROBADO SIN ADEUDOS ACADÉMICOS NI DISCIPLINARIOS'],
    ],
    tablaAcademica: {
      cabeceras: ['SEM.', 'UNIDADES DIDÁCTICAS APROBADAS Y VISADAS POR LA DRE', 'CRÉD.', 'CALIFICACIÓN'],
      filas: [
        ['I', 'Contabilidad General I y Documentación Mercantil', '5.0', '17 (Diecisiete)'],
        ['I', 'Legislación Comercial y Tributaria Aplicada', '4.0', '16 (Dieciséis)'],
        ['II', 'Contabilidad General II y Plan Contable Empresarial', '5.0', '18 (Dieciocho)'],
        ['II', 'Costos y Presupuestos Empresariales', '4.0', '17 (Diecisiete)'],
      ],
    },
    cuerpoCertificacion: [
      'Se expide y visa el presente Certificado Oficial de Estudios Superiores Tecnológicos a solicitud del interesado(a) para',
      'acreditar los créditos académicos aprobados en el procedimiento de Traslado Externo ante la Subdirección Académica',
      'del IESTP "Suiza" de Pucallpa, en estricto cumplimiento del Art. 28 del Reglamento de la Ley N° 30512.',
    ],
    firmante1: { nombre: 'Mg. Roberto Carlos Vela Ríos', cargo: 'Secretario Académico — IESTP "Suiza"' },
    firmante2: { nombre: 'Lic. Carmen Rosa Pinedo Vargas', cargo: 'Especialista de Educación Superior — DRE Ucayali' },
  },
  {
    nombreArchivo: '03_Silabos_Autenticados_Unidades_Didacticas_p1-fila-02.pdf',
    codigoProcedimiento: 'p1-fila-02',
    procedimientoDenominacion: 'Traslado Externo (Requisito 2 de 2)',
    tituloDocumento: 'COMPENDIO DE SÍLABOS AUTENTICADOS DE UNIDADES DIDÁCTICAS',
    subtituloNormativo: 'AUTENTICACIÓN DE CONTENIDOS CURRICULARES · RVM N° 103-2022-MINEDU · TUPA 2026 (p1-fila-02)',
    organoEmisor: 'SUBDIRECCIÓN ACADÉMICA · COORDINACIÓN DE PROGRAMA DE ESTUDIOS',
    numeroRegistro: 'SIL-AUT-2026-00314-SDA-SUIZA',
    titularNombre: 'NATALIA VILLACORTA MANGIA',
    titularDni: '00117623',
    programaEstudios: 'Desarrollo de Sistemas de Información / Contabilidad',
    camposEspecificos: [
      ['PROCEDIMIENTO VINCULADO:', 'p1-fila-02 · Traslado Externo (Evaluación de Equivalencia Curricular)'],
      ['PLAN DE ESTUDIOS REFERENCIAL:', 'Itinerario Formativo Modular CNOF — MINEDU (120 Créditos / 3,200 Horas)'],
      ['TOTAL DE SÍLABOS AUTENTICADOS:', '08 Unidades Didácticas con sumilla, indicadores de logro y bibliografía'],
      ['AUTENTICACIÓN FEDATEADA:', 'Fedatario Institucional del IESTP "Suiza" · Registro N° 2026-0119'],
    ],
    tablaAcademica: {
      cabeceras: ['CÓD.', 'UNIDAD DIDÁCTICA Y SUMILLA CURRICULAR AUTENTICADA', 'HORAS', 'EQUIVALENCIA'],
      filas: [
        ['SIL-01', 'Taller de Programación y Estructura de Datos (Teórico-Práctico)', '96 hrs', '100% Compatible'],
        ['SIL-02', 'Modelamiento y Administración de Base de Datos Relacionales', '80 hrs', '100% Compatible'],
        ['SIL-03', 'Análisis y Diseño de Sistemas de Información', '80 hrs', '95% Compatible'],
        ['SIL-04', 'Inglés para la Comunicación Oral y Comprensión de Textos', '64 hrs', '100% Compatible'],
      ],
    },
    cuerpoCertificacion: [
      'La Subdirección Académica y Secretaría Académica del IESTP "Suiza" de Pucallpa AUTENTICAN que los sílabos adjuntos',
      'contienen las capacidades técnicas, indicadores de logro y horas lectivas oficiales requeridas para la evaluación de',
      'traslado y convalidación académica conforme a los Lineamientos Académicos Generales del MINEDU.',
    ],
    firmante1: { nombre: 'Ing. Marco Antonio Panduro Coral', cargo: 'Subdirector Académico (SDA) — IESTP "Suiza"' },
    firmante2: { nombre: 'Mg. Roberto Carlos Vela Ríos', cargo: 'Secretario Académico — IESTP "Suiza"' },
  },
  {
    nombreArchivo: '04_Certificado_Estudios_Original_Convalidacion_p1-fila-03.pdf',
    codigoProcedimiento: 'p1-fila-03',
    procedimientoDenominacion: 'Convalidación de Estudios (Requisito 1 de 2)',
    tituloDocumento: 'CERTIFICADO OFICIAL DE ESTUDIOS PARA CONVALIDACIÓN ACADÉMICA',
    subtituloNormativo: 'LEY N° 30512 ART. 18 · D.S. N° 010-2017-MINEDU ART. 19 · TUPA 2026 (p1-fila-03)',
    organoEmisor: 'SECRETARÍA ACADÉMICA · UNIDAD ACADÉMICA (SDA)',
    numeroRegistro: 'CERT-CONV-2026-00512-SUIZA',
    titularNombre: 'NATALIA VILLACORTA MANGIA',
    titularDni: '00117623',
    programaEstudios: 'Desarrollo de Sistemas de Información — IESTP "Suiza"',
    camposEspecificos: [
      ['PROCEDIMIENTO TUPA:', 'p1-fila-03 · Convalidación de Estudios Superiores Tecnológicos'],
      ['MÓDULO FORMATIVO ACREDITADO:', 'Módulo I: Desarrollo de Software y Gestión de Base de Datos'],
      ['CRÉDITOS APROBADOS SUJETOS A CONVALIDACIÓN:', '22.0 Créditos Académicos (512 Horas Lectivas Efectivas)'],
      ['VERIFICACIÓN DE AUTENTICIDAD:', 'Registro Académico SIAGIE / REGISTRA MINEDU — Código Modular 0552810'],
    ],
    tablaAcademica: {
      cabeceras: ['CÓD.', 'UNIDAD DIDÁCTICA APROBADA EN ORIGEN', 'CRÉD.', 'CALIFICATIVO'],
      filas: [
        ['UD-201', 'Programación Orientada a Objetos y Patrones de Diseño', '5.0', '18 (Dieciocho)'],
        ['UD-202', 'Administración de Servidores y Redes Convergentes', '4.0', '17 (Diecisiete)'],
        ['UD-203', 'Gestión de Proyectos de Tecnologías de la Información', '4.0', '17 (Diecisiete)'],
        ['UD-204', 'Ética Profesional y Liderazgo Empresarial', '2.0', '19 (Diecinueve)'],
      ],
    },
    cuerpoCertificacion: [
      'Certificado Oficial de Estudios original expedido para sustentar el expediente administrativo de Convalidación de Estudios',
      'ante la Subdirección Académica del IESTP "Suiza" de Pucallpa, acreditando la aprobación satisfactoria de las unidades',
      'didácticas detalladas conforme al Art. 19 del D.S. N° 010-2017-MINEDU.',
    ],
    firmante1: { nombre: 'Mg. Roberto Carlos Vela Ríos', cargo: 'Secretario Académico — IESTP "Suiza"' },
    firmante2: { nombre: 'Dr. Julio César Mori Paredes', cargo: 'Director General — IESTP "Suiza"' },
  },
  {
    nombreArchivo: '05_Silabos_Visados_Unidades_Didacticas_Convalidacion_p1-fila-03.pdf',
    codigoProcedimiento: 'p1-fila-03',
    procedimientoDenominacion: 'Convalidación de Estudios (Requisito 2 de 2)',
    tituloDocumento: 'EXPEDIENTE DE SÍLABOS VISADOS PARA CONVALIDACIÓN DE UNIDADES DIDÁCTICAS',
    subtituloNormativo: 'EVALUACIÓN DE COMPATIBILIDAD MÍNIMA DEL 80% · D.S. N° 010-2017-MINEDU ART. 19 · TUPA (p1-fila-03)',
    organoEmisor: 'SUBDIRECCIÓN ACADÉMICA · COORDINACIÓN ACADÉMICA IESTP "SUIZA"',
    numeroRegistro: 'SIL-VIS-2026-00513-SDA-SUIZA',
    titularNombre: 'NATALIA VILLACORTA MANGIA',
    titularDni: '00117623',
    programaEstudios: 'Desarrollo de Sistemas de Información — IESTP "Suiza"',
    camposEspecificos: [
      ['PROCEDIMIENTO TUPA:', 'p1-fila-03 · Convalidación de Estudios (Requisito Documental N° 02)'],
      ['CRITERIO TÉCNICO NORMATIVO:', 'Similitud de contenidos y capacidades >= 80% (D.S. N° 010-2017-MINEDU Art. 19)'],
      ['UNIDADES DIDÁCTICAS VISADAS:', '04 Sílabos Oficiales con sello de Coordinación de Programa de Estudios'],
      ['DICTAMEN PRELIMINAR:', 'CONTENIDOS CURRICULARES VISADOS Y CONFORMES'],
    ],
    tablaAcademica: {
      cabeceras: ['SÍLABO', 'CAPACIDAD TÉCNICA E INDICADORES DE LOGRO VISADOS', 'CRÉD.', '% SIMILITUD'],
      filas: [
        ['S-201', 'Desarrolla componentes de software con arquitectura multicapa', '5.0', '96% Similitud'],
        ['S-202', 'Implementa servicios de red y seguridad perimetral en servidores', '4.0', '92% Similitud'],
        ['S-203', 'Formula planes de gestión de proyectos bajo estándares PMI/Scrum', '4.0', '94% Similitud'],
        ['S-204', 'Aplica principios deontológicos en el ejercicio profesional', '2.0', '100% Similitud'],
      ],
    },
    cuerpoCertificacion: [
      'Los sílabos contenidos en el presente documento cuentan con la visación oficial de la Subdirección Académica y la',
      'Coordinación del Programa de Estudios del IESTP "Suiza" de Pucallpa, verificándose una correspondencia temática',
      'superior al 80% exigido para la emisión de la Resolución Directoral de Convalidación.',
    ],
    firmante1: { nombre: 'Ing. Marco Antonio Panduro Coral', cargo: 'Subdirector Académico (SDA) — IESTP "Suiza"' },
    firmante2: { nombre: 'Mg. Roberto Carlos Vela Ríos', cargo: 'Secretario Académico — IESTP "Suiza"' },
  },
  {
    nombreArchivo: '06_Fotografia_Digital_Carnet_Certificado_Estudios_p1-fila-04.pdf',
    codigoProcedimiento: 'p1-fila-04',
    procedimientoDenominacion: 'Certificado de Estudios',
    tituloDocumento: 'FICHA OFICIAL DE FOTOGRAFÍA DIGITAL Y VALIDACIÓN DE IDENTIDAD',
    subtituloNormativo: 'FORMATO OFICIAL MINEDU PARA EMISIÓN DE CERTIFICADO DE ESTUDIOS · TUPA 2026 (p1-fila-04)',
    organoEmisor: 'SECRETARÍA ACADÉMICA · REGISTRO DE CERTIFICADOS Y TÍTULOS',
    numeroRegistro: 'FOTO-CERT-2026-00704-SUIZA',
    titularNombre: 'NATALIA VILLACORTA MANGIA',
    titularDni: '00117623',
    programaEstudios: 'Desarrollo de Sistemas de Información — IESTP "Suiza"',
    camposEspecificos: [
      ['PROCEDIMIENTO TUPA:', 'p1-fila-04 · Expedición de Certificado Oficial de Estudios'],
      ['ESPECIFICACIÓN TÉCNICA:', 'Fotografía Digital Tamaño Pasaporte/Carné · Fondo Blanco · 300 DPI'],
      ['VALIDACIÓN BIOMÉTRICA / RENIEC:', 'Identidad contrastada con Padrón Institucional del IESTP "Suiza"'],
      ['ESTADO DEL REQUISITO:', 'FOTOGRAFÍA VALIDADA Y HABILITADA PARA IMPRESIÓN OFICIAL'],
    ],
    cuerpoCertificacion: [
      'La Secretaría Académica del IESTP "Suiza" de Pucallpa deja constancia de la recepción y validación técnica de la',
      'Fotografía Digital Oficial tamaño pasaporte/carné con fondo blanco del administrado(a), cumpliendo los estándares',
      'gráficos establecidos por el MINEDU para su incorporación en el Certificado Oficial de Estudios.',
    ],
    firmante1: { nombre: 'Mg. Roberto Carlos Vela Ríos', cargo: 'Secretario Académico — IESTP "Suiza"' },
    firmante2: { nombre: 'Ing. Marco Antonio Panduro Coral', cargo: 'Subdirector Académico (SDA) — IESTP "Suiza"' },
  },
  {
    nombreArchivo: '07_Constancia_Informe_Aprobacion_EFSRT_Modulo_p1-fila-05.pdf',
    codigoProcedimiento: 'p1-fila-05',
    procedimientoDenominacion: 'Certificado Modular (I, II, III y IV) Por cada Módulo',
    tituloDocumento: 'CONSTANCIA E INFORME DE APROBACIÓN DE EXPERIENCIAS FORMATIVAS (EFSRT)',
    subtituloNormativo: 'LEY N° 30512 ART. 19 · D.S. N° 010-2017-MINEDU ART. 14.2 Y ART. 37 · TUPA 2026 (p1-fila-05)',
    organoEmisor: 'SUBDIRECCIÓN ACADÉMICA · UNIDAD DE BIENESTAR Y EMPLEABILIDAD (EFSRT)',
    numeroRegistro: 'EFSRT-MOD-2026-00419-IESTP-SUIZA',
    titularNombre: 'NATALIA VILLACORTA MANGIA',
    titularDni: '00117623',
    programaEstudios: 'Desarrollo de Sistemas de Información — IESTP "Suiza"',
    camposEspecificos: [
      ['PROCEDIMIENTO TUPA:', 'p1-fila-05 · Certificado Modular (I, II, III y IV) Por cada Módulo'],
      ['DENOMINACIÓN DEL MÓDULO:', 'MÓDULO TÉCNICO PROFESIONAL I: Análisis y Desarrollo de Sistemas Web'],
      ['TOTAL DE HORAS EFSRT CUMPLIDAS:', '160 Horas Efectivas (6.0 Créditos Prácticos en Situaciones Reales de Trabajo)'],
      ['CALIFICACIÓN OBTENIDA EN EFSRT:', '18.00 (DIECIOCHO) — CONDICIÓN: APROBADO SOBRESALIENTE'],
    ],
    tablaAcademica: {
      cabeceras: ['COMPONENTE', 'DESCRIPCIÓN DE LA EXPERIENCIA FORMATIVA (EFSRT) EVALUADA', 'HORAS', 'NOTA'],
      filas: [
        ['EFSRT-01', 'Despliegue y mantenimiento de aplicaciones web institucionales', '80 hrs', '18 (Aprobado)'],
        ['EFSRT-02', 'Administración de base de datos PostgreSQL y seguridad documental', '80 hrs', '18 (Aprobado)'],
        ['UD-MOD-I', 'Aprobación del 100% de Unidades Didácticas del Módulo I (42 Créd.)', '672 hrs', '17 (Aprobado)'],
      ],
    },
    cuerpoCertificacion: [
      'La Subdirección Académica y la Coordinación de EFSRT del IESTP "Suiza" de Pucallpa CERTIFICAN que el(la) estudiante ha',
      'culminado y aprobado satisfactoriamente las Experiencias Formativas en Situaciones Reales de Trabajo (EFSRT) y la totalidad',
      'de unidades didácticas del Módulo Formativo, cumpliendo los requisitos para la expedición del Certificado Modular.',
    ],
    firmante1: { nombre: 'Ing. Marco Antonio Panduro Coral', cargo: 'Subdirector Académico (SDA) — IESTP "Suiza"' },
    firmante2: { nombre: 'Mg. Roberto Carlos Vela Ríos', cargo: 'Secretario Académico — IESTP "Suiza"' },
  },
  {
    nombreArchivo: '08_Certificados_Estudios_Secundaria_Visados_p1-fila-10.pdf',
    codigoProcedimiento: 'p1-fila-10',
    procedimientoDenominacion: 'Otorgamiento de Grado de Bachiller Técnico (Requisito 1 de 3)',
    tituloDocumento: 'CERTIFICADO OFICIAL DE ESTUDIOS DE EDUCACIÓN SECUNDARIA VISADO',
    subtituloNormativo: 'REQUISITO PARA GRADO DE BACHILLER TÉCNICO · LEY N° 30512 ART. 40 · TUPA 2026 (p1-fila-10)',
    organoEmisor: 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI · SECRETARÍA ACADÉMICA',
    numeroRegistro: 'SEC-VIS-2026-01024-DREU-SUIZA',
    titularNombre: 'NATALIA VILLACORTA MANGIA',
    titularDni: '00117623',
    programaEstudios: 'Desarrollo de Sistemas de Información (120 Créditos)',
    camposEspecificos: [
      ['PROCEDIMIENTO TUPA:', 'p1-fila-10 · Otorgamiento de Grado de Bachiller Técnico (Requisito 1/3)'],
      ['GRADOS DE SECUNDARIA ACREDITADOS:', '1°, 2°, 3°, 4° y 5° Año de Educación Secundaria (EBR Completa)'],
      ['VISACIÓN OFICIAL UGEL / DREU:', 'Certificado Visado por UGEL Coronel Portillo / DRE Ucayali N° 2026-0884'],
      ['VERIFICACIÓN EN CARPETA DE GRADOS:', 'Conforme y confrontado con el original en Secretaría Académica'],
    ],
    tablaAcademica: {
      cabeceras: ['DOCUMENTO', 'DETALLE DE VERIFICACIÓN Y VISACIÓN REGIONAL (DREU)', 'GRADOS', 'CONDICIÓN'],
      filas: [
        ['CERT-SEC-01', 'Certificado Oficial de Estudios de 1° a 5° de Educación Secundaria', '1° al 5°', 'VISADO DREU'],
        ['ACTA-CONFR', 'Confrontación con original en Carpeta de Grados de Secretaría Académica', 'Completo', 'CONFORME'],
        ['VERIF-SIAGIE', 'Validación de autenticidad en registro histórico MINEDU / DRE Ucayali', '5 Años', 'VERIFICADO'],
        ['DICT-BACH', 'Habilitación documental para Otorgamiento de Grado de Bachiller Técnico', 'Requisito 1', 'APTO'],
      ],
    },
    cuerpoCertificacion: [
      'Se certifica que el Certificado Oficial de Estudios de Educación Secundaria (1° a 5° año) del egresado(a) cuenta con la',
      'visación oficial de la autoridad educativa regional (UGEL Coronel Portillo / DRE Ucayali), acreditando el requisito',
      'documental exigido para el Otorgamiento del Grado de Bachiller Técnico en el IESTP "Suiza" de Pucallpa.',
    ],
    firmante1: { nombre: 'Mg. Roberto Carlos Vela Ríos', cargo: 'Secretario Académico — IESTP "Suiza"' },
    firmante2: { nombre: 'Dr. Julio César Mori Paredes', cargo: 'Director General — IESTP "Suiza"' },
  },
  {
    nombreArchivo: '09_Certificado_Idioma_Extranjero_Nat_Originaria_Bachiller_p1-fila-10.pdf',
    codigoProcedimiento: 'p1-fila-10',
    procedimientoDenominacion: 'Otorgamiento de Grado de Bachiller Técnico (Requisito 2 de 3)',
    tituloDocumento: 'CERTIFICADO OFICIAL DE ACREDITACIÓN DE IDIOMA EXTRANJERO (INGLÉS)',
    subtituloNormativo: 'CENTRO DE IDIOMAS DEL IESTP "SUIZA" · LEY N° 30512 ART. 40 · TUPA 2026 (p1-fila-10)',
    organoEmisor: 'CENTRO DE IDIOMAS · SUBDIRECCIÓN ACADÉMICA IESTP "SUIZA"',
    numeroRegistro: 'CI-BACH-2026-00295-IESTP-SUIZA',
    titularNombre: 'NATALIA VILLACORTA MANGIA',
    titularDni: '00117623',
    programaEstudios: 'Desarrollo de Sistemas de Información — IESTP "Suiza"',
    camposEspecificos: [
      ['PROCEDIMIENTO TUPA:', 'p1-fila-10 · Otorgamiento de Grado de Bachiller Técnico (Requisito 2/3)'],
      ['IDIOMA Y NIVEL ACREDITADO:', 'IDIOMA EXTRANJERO: INGLÉS — NIVEL BÁSICO / INTERMEDIO (MCER A2/B1)'],
      ['NOTA PROMEDIO DE SUFICIENCIA:', '18.00 (DIECIOCHO) — APROBADO POR EL CENTRO DE IDIOMAS DEL IESTP "SUIZA"'],
      ['ACTA DE EVALUACIÓN:', 'Acta Oficial N° 074-2026-CI-SDA-IESTP-SUIZA'],
    ],
    tablaAcademica: {
      cabeceras: ['COMPETENCIA', 'HABILIDAD LINGÜÍSTICA EVALUADA (MARCO COMÚN EUROPEO)', 'NIVEL', 'NOTA'],
      filas: [
        ['COMP-01', 'Comprensión Lectora de Textos Técnicos y Académicos (Reading)', 'A2 / B1', '18 (Sobresaliente)'],
        ['COMP-02', 'Expresión y Producción Escrita Académica (Writing)', 'A2 / B1', '17 (Muy Bueno)'],
        ['COMP-03', 'Comprensión Auditiva y Expresión Oral (Listening & Speaking)', 'A2 / B1', '19 (Sobresaliente)'],
      ],
    },
    cuerpoCertificacion: [
      'El Centro de Idiomas y la Subdirección Académica del IESTP "Suiza" de Pucallpa CERTIFICAN que el(la) egresado(a) ha',
      'acreditado el dominio del Idioma Extranjero Inglés conforme a lo exigido por el Art. 40 de la Ley N° 30512 y el D.S.',
      'N° 010-2017-MINEDU para la obtención del Grado de Bachiller Técnico.',
    ],
    firmante1: { nombre: 'Lic. Claudia Patricia Ríos Tello', cargo: 'Coordinadora del Centro de Idiomas — IESTP "Suiza"' },
    firmante2: { nombre: 'Ing. Marco Antonio Panduro Coral', cargo: 'Subdirector Académico (SDA) — IESTP "Suiza"' },
  },
  {
    nombreArchivo: '10_Trabajo_Investigacion_Innovacion_Bachiller_p1-fila-10.pdf',
    codigoProcedimiento: 'p1-fila-10',
    procedimientoDenominacion: 'Otorgamiento de Grado de Bachiller Técnico (Requisito 3 de 3)',
    tituloDocumento: 'ACTA E INFORME DE APROBACIÓN DE TRABAJO DE INVESTIGACIÓN APLICADA',
    subtituloNormativo: 'UNIDAD DE INVESTIGACIÓN E INNOVACIÓN · LEY N° 30512 ART. 40 · TUPA 2026 (p1-fila-10)',
    organoEmisor: 'UNIDAD DE INVESTIGACIÓN E INNOVACIÓN · SUBDIRECCIÓN ACADÉMICA',
    numeroRegistro: 'UI-BACH-2026-00188-IESTP-SUIZA',
    titularNombre: 'NATALIA VILLACORTA MANGIA',
    titularDni: '00117623',
    programaEstudios: 'Desarrollo de Sistemas de Información — IESTP "Suiza"',
    camposEspecificos: [
      ['PROCEDIMIENTO TUPA:', 'p1-fila-10 · Otorgamiento de Grado de Bachiller Técnico (Requisito 3/3)'],
      ['TÍTULO DEL TRABAJO APROBADO:', 'Sistema Digital de Gestión Documentaria con Foliación Continua e Integridad SHA-256'],
      ['LÍNEA DE INVESTIGACIÓN:', 'Transformación Digital, Gobierno Electrónico y Ciberseguridad Institucional'],
      ['DICTAMEN DEL JURADO EVALUADOR:', 'APROBADO POR UNANIMIDAD (Nota: 19/20) — Originalidad verificada (> 94%)'],
    ],
    tablaAcademica: {
      cabeceras: ['CRITERIO', 'EVALUACIÓN DEL JURADO DE INVESTIGACIÓN E INNOVACIÓN', 'PUNTAJE', 'DICTAMEN'],
      filas: [
        ['CRIT-01', 'Pertinencia tecnológica, originalidad (>94%) y aporte institucional', '19 / 20', 'APROBADO'],
        ['CRIT-02', 'Rigor metodológico, arquitectura funcional y validación experimental', '19 / 20', 'APROBADO'],
        ['CRIT-03', 'Sustentación oral ante Jurado Evaluador de la Unidad de Investigación', '19 / 20', 'UNANIMIDAD'],
        ['CRIT-04', 'Registro en Repositorio Institucional del IESTP "Suiza" (Ley 30512 Art. 40)', '19 / 20', 'CONFORME'],
      ],
    },
    cuerpoCertificacion: [
      'La Unidad de Investigación e Innovación y la Subdirección Académica del IESTP "Suiza" de Pucallpa CERTIFICAN que el',
      'Trabajo de Investigación Aplicada e Innovación Tecnológica presentado por el(la) egresado(a) ha sido sustentado y',
      'aprobado satisfactoriamente, cumpliendo el requisito exigido para el Grado de Bachiller Técnico.',
    ],
    firmante1: { nombre: 'Dr. Luis Alberto Sánchez Macedo', cargo: 'Jefe de la Unidad de Investigación — IESTP "Suiza"' },
    firmante2: { nombre: 'Ing. Marco Antonio Panduro Coral', cargo: 'Subdirector Académico (SDA) — IESTP "Suiza"' },
  },
  {
    nombreArchivo: '11_Certificado_Estudios_6_Semestres_3_Modulos_Titulacion_p2-fila-01.pdf',
    codigoProcedimiento: 'p2-fila-01',
    procedimientoDenominacion: 'Titulación (Requisito 1 de 3)',
    tituloDocumento: 'CERTIFICADO INTEGRAL DE ESTUDIOS (I AL VI SEMESTRE) Y MÓDULOS I, II Y III',
    subtituloNormativo: 'CARPETA DE TITULACIÓN PROFESIONAL TÉCNICA · LEY N° 30512 ART. 41 · TUPA 2026 (p2-fila-01)',
    organoEmisor: 'SECRETARÍA ACADÉMICA · SUBDIRECCIÓN ACADÉMICA IESTP "SUIZA"',
    numeroRegistro: 'TIT-CERT-2026-00901-IESTP-SUIZA',
    titularNombre: 'NATALIA VILLACORTA MANGIA',
    titularDni: '00117623',
    programaEstudios: 'Desarrollo de Sistemas de Información (Plan Modular 6 Semestres)',
    camposEspecificos: [
      ['PROCEDIMIENTO TUPA:', 'p2-fila-01 · Titulación Profesional Técnica (Requisito Documental 1/3)'],
      ['CRÉDITOS TOTALES APROBADOS:', '128 Créditos Académicos (Semestres I, II, III, IV, V y VI concluidos al 100%)'],
      ['CERTIFICADOS MODULARES EMITIDOS:', 'Módulo I (Reg. 0419), Módulo II (Reg. 0582) y Módulo III (Reg. 0714)'],
      ['PROMEDIO PONDERADO GENERAL:', '17.45 (DIECISIETE Y 45/100) — TERCIO SUPERIOR INSTITUCIONAL'],
    ],
    tablaAcademica: {
      cabeceras: ['MÓDULO', 'DENOMINACIÓN OFICIAL DEL MÓDULO TÉCNICO PROFESIONAL', 'SEMESTRES', 'ESTADO'],
      filas: [
        ['MÓD. I', 'Análisis y Desarrollo de Sistemas de Información y Base de Datos', 'I y II (42 Créd.)', 'APROBADO (17.2)'],
        ['MÓD. II', 'Desarrollo de Aplicaciones Web, Móviles y Servicios Cloud', 'III y IV (44 Créd.)', 'APROBADO (17.5)'],
        ['MÓD. III', 'Gestión de Servicios de TI, Ciberseguridad y Auditoría de Sistemas', 'V y VI (42 Créd.)', 'APROBADO (17.7)'],
      ],
    },
    cuerpoCertificacion: [
      'La Secretaría Académica del IESTP "Suiza" de Pucallpa CERTIFICA que el(la) egresado(a) ha aprobado íntegramente los',
      'seis (06) semestres académicos del plan de estudios vigente y cuenta con los tres (03) Certificados Modulares expedidos,',
      'encontrándose expedito(a) para el otorgamiento del Título de Profesional Técnico a Nombre de la Nación.',
    ],
    firmante1: { nombre: 'Mg. Roberto Carlos Vela Ríos', cargo: 'Secretario Académico — IESTP "Suiza"' },
    firmante2: { nombre: 'Dr. Julio César Mori Paredes', cargo: 'Director General — IESTP "Suiza"' },
  },
  {
    nombreArchivo: '12_Constancia_EFSRT_No_Adeudo_Institucional_Titulacion_p2-fila-01.pdf',
    codigoProcedimiento: 'p2-fila-01',
    procedimientoDenominacion: 'Titulación (Requisito 2 de 3)',
    tituloDocumento: 'CONSTANCIA INTEGRAL DE EFSRT Y NO ADEUDO INSTITUCIONAL PARA TITULACIÓN',
    subtituloNormativo: 'TESORERÍA · BIBLIOTECA · LABORATORIOS · EFSRT · D.S. N° 010-2017-MINEDU · TUPA (p2-fila-01)',
    organoEmisor: 'ÁREA DE ADMINISTRACIÓN · SUBDIRECCIÓN ACADÉMICA IESTP "SUIZA"',
    numeroRegistro: 'TIT-NOADEUDO-2026-00902-SUIZA',
    titularNombre: 'NATALIA VILLACORTA MANGIA',
    titularDni: '00117623',
    programaEstudios: 'Desarrollo de Sistemas de Información — IESTP "Suiza"',
    camposEspecificos: [
      ['PROCEDIMIENTO TUPA:', 'p2-fila-01 · Titulación Profesional Técnica (Requisito Documental 2/3)'],
      ['TOTAL DE HORAS EFSRT ACUMULADAS:', '480 Horas Efectivas (Módulos I, II y III concluidos al 100%)'],
      ['VERIFICACIÓN DE TESORERÍA Y CAJA:', 'SIN ADEUDO ECONÓMICO NI TASAS PENDIENTES (RUC: 20496155601)'],
      ['VERIFICACIÓN DE BIBLIOTECA Y LABS:', 'SIN ADEUDO DE MATERIAL BIBLIOGRÁFICO NI EQUIPOS DE LABORATORIO'],
    ],
    tablaAcademica: {
      cabeceras: ['UNIDAD ORGÁNICA', 'CONCEPTO DE VERIFICACIÓN INSTITUCIONAL', 'RESPONSABLE', 'CONDICIÓN'],
      filas: [
        ['Unidad EFSRT (UBE)', 'Cumplimiento de 480 horas de Experiencias Formativas (Mód. I, II y III)', 'Coord. EFSRT', 'CONFORME'],
        ['Tesorería y Caja', 'Verificación de pagos y tasas educativas en el sistema SIGD', 'Jefe Tesorería', 'SIN ADEUDO'],
        ['Biblioteca Central', 'Verificación de devolución de libros y recursos bibliográficos', 'Jefe Biblioteca', 'SIN ADEUDO'],
        ['Laboratorios y Talleres', 'Verificación de equipos de cómputo, redes y bienes patrimoniales', 'Jefe Labs', 'SIN ADEUDO'],
      ],
    },
    cuerpoCertificacion: [
      'El Área de Administración y la Subdirección Académica del IESTP "Suiza" de Pucallpa hacen constar que el(la) egresado(a)',
      'ha cumplido con la totalidad de las Experiencias Formativas en Situaciones Reales de Trabajo (EFSRT) y NO REGISTRA',
      'ADEUDO alguno con Tesorería, Biblioteca, Laboratorios ni Centros de Producción de la institución.',
    ],
    firmante1: { nombre: 'CPC. Jorge Luis Arévalo Bardales', cargo: 'Jefe del Área de Administración — IESTP "Suiza"' },
    firmante2: { nombre: 'Ing. Marco Antonio Panduro Coral', cargo: 'Subdirector Académico (SDA) — IESTP "Suiza"' },
  },
  {
    nombreArchivo: '13_Certificado_Idioma_Extranjero_Basico_Titulacion_p2-fila-01.pdf',
    codigoProcedimiento: 'p2-fila-01',
    procedimientoDenominacion: 'Titulación (Requisito 3 de 3)',
    tituloDocumento: 'CERTIFICADO OFICIAL DE IDIOMA EXTRANJERO (NIVEL BÁSICO) PARA TITULACIÓN',
    subtituloNormativo: 'CENTRO DE IDIOMAS DEL IESTP "SUIZA" · D.S. N° 010-2017-MINEDU ART. 48 · TUPA 2026 (p2-fila-01)',
    organoEmisor: 'CENTRO DE IDIOMAS · SUBDIRECCIÓN ACADÉMICA IESTP "SUIZA"',
    numeroRegistro: 'TIT-IDIOMA-2026-00903-SUIZA',
    titularNombre: 'NATALIA VILLACORTA MANGIA',
    titularDni: '00117623',
    programaEstudios: 'Desarrollo de Sistemas de Información — IESTP "Suiza"',
    camposEspecificos: [
      ['PROCEDIMIENTO TUPA:', 'p2-fila-01 · Titulación Profesional Técnica (Requisito Documental 3/3)'],
      ['IDIOMA Y NIVEL CERTIFICADO:', 'IDIOMA EXTRANJERO: INGLÉS — NIVEL BÁSICO COMPLETO (MCER A2)'],
      ['CALIFICACIÓN FINAL OBTENIDA:', '18.00 (DIECIOCHO) — APROBADO CONFORME A REGLAMENTO DE TITULACIÓN'],
      ['LIBRO DE REGISTRO DE IDIOMAS:', 'Folio N° 148 · Libro de Certificados de Idiomas 2026 — IESTP "Suiza"'],
    ],
    tablaAcademica: {
      cabeceras: ['COMPETENCIA', 'HABILIDAD EVALUADA EN IDIOMA EXTRANJERO (MCER A2)', 'NIVEL', 'CALIFICACIÓN'],
      filas: [
        ['ING-01', 'Comprensión Lectora de Documentación Técnica (Reading Comprehension)', 'Básico A2', '18 (Aprobado)'],
        ['ING-02', 'Redacción y Producción de Textos Técnicos (Written Production)', 'Básico A2', '18 (Aprobado)'],
        ['ING-03', 'Comprensión Auditiva e Interacción Oral (Listening & Speaking)', 'Básico A2', '18 (Aprobado)'],
        ['ING-04', 'Promedio Final de Suficiencia para Carpeta de Titulación Profesional', 'Básico A2', '18 (APTO)'],
      ],
    },
    cuerpoCertificacion: [
      'El Centro de Idiomas del Instituto de Educación Superior Tecnológico Público "Suiza" de Pucallpa CERTIFICA que el(la)',
      'egresado(a) ha aprobado la evaluación de suficiencia del Idioma Extranjero Inglés en el Nivel Básico exigido por la',
      'Ley N° 30512 y su Reglamento para la expedición y registro del Título de Profesional Técnico ante el MINEDU.',
    ],
    firmante1: { nombre: 'Lic. Claudia Patricia Ríos Tello', cargo: 'Coordinadora del Centro de Idiomas — IESTP "Suiza"' },
    firmante2: { nombre: 'Dr. Julio César Mori Paredes', cargo: 'Director General — IESTP "Suiza"' },
  },
  {
    nombreArchivo: '14_Partida_Nacimiento_Original_Rectificacion_p2-fila-03.pdf',
    codigoProcedimiento: 'p2-fila-03',
    procedimientoDenominacion: 'Rectificación de Nombres y Apellidos',
    tituloDocumento: 'ACTA CERTIFICADA DE NACIMIENTO Y COTEJO DE IDENTIDAD RENIEC',
    subtituloNormativo: 'SUSTENTO PROBATORIO PARA RECTIFICACIÓN DE NOMBRES Y APELLIDOS · LEY N° 27444 · TUPA (p2-fila-03)',
    organoEmisor: 'SECRETARÍA ACADÉMICA · FEDATARIO INSTITUCIONAL IESTP "SUIZA"',
    numeroRegistro: 'RENIEC-ACTA-2026-00381-SUIZA',
    titularNombre: 'NATALIA VILLACORTA MANGIA',
    titularDni: '00117623',
    programaEstudios: 'Desarrollo de Sistemas de Información — IESTP "Suiza"',
    camposEspecificos: [
      ['PROCEDIMIENTO TUPA:', 'p2-fila-03 · Rectificación de Nombres y Apellidos en Registros Oficiales'],
      ['DOCUMENTOS PROBATORIOS FEDATEADOS:', 'Acta de Nacimiento Original CUI N° 60841920 y DNI Vigente RENIEC'],
      ['DATOS CORRECTOS SEGÚN RENIEC:', 'Nombres: NATALIA · Apellido Paterno: VILLACORTA · Apellido Materno: MANGIA'],
      ['FEDATARIO INSTITUCIONAL:', 'Copia Autenticada Conforme al Original (Art. 138 TUO Ley N° 27444)'],
    ],
    tablaAcademica: {
      cabeceras: ['CAMPO', 'DATO OFICIAL VERIFICADO EN PARTIDA RENIEC Y DNI', 'FUENTE', 'COTEJO'],
      filas: [
        ['PRIMER NOMBRE', 'NATALIA (Sin errores ortográficos ni omisiones de grafía)', 'Acta RENIEC', 'VERIFICADO'],
        ['APELLIDO PATERNO', 'VILLACORTA (Filiación paterna acreditada en Partida Original)', 'Acta RENIEC', 'VERIFICADO'],
        ['APELLIDO MATERNO', 'MANGIA (Filiación materna acreditada en Partida Original)', 'Acta RENIEC', 'VERIFICADO'],
        ['N° DE CUI / DNI', '00117623 (Identidad vigente confrontada por Fedatario)', 'Padrón RENIEC', 'CONFORME'],
      ],
    },
    cuerpoCertificacion: [
      'El Fedatario Institucional y la Secretaría Académica del IESTP "Suiza" de Pucallpa CERTIFICAN que la presente copia',
      'reproduce fielmente la Partida de Nacimiento Original y el Documento Nacional de Identidad (DNI) emitidos por RENIEC,',
      'acreditando la grafía oficial de los nombres y apellidos del administrado para la Resolución Directoral de Rectificación.',
    ],
    firmante1: { nombre: 'Mg. Roberto Carlos Vela Ríos', cargo: 'Secretario Académico y Fedatario — IESTP "Suiza"' },
    firmante2: { nombre: 'Dr. Julio César Mori Paredes', cargo: 'Director General — IESTP "Suiza"' },
  },
  {
    nombreArchivo: '15_Informe_Proyecto_Investigacion_Innovacion_p2-fila-10.pdf',
    codigoProcedimiento: 'p2-fila-10',
    procedimientoDenominacion: 'Aprobación de Proyecto de Investigación o Innovación',
    tituloDocumento: 'INFORME TÉCNICO DEL PROYECTO DE INVESTIGACIÓN APLICADA E INNOVACIÓN',
    subtituloNormativo: 'LEY N° 30512 ART. 38 · D.S. N° 010-2017-MINEDU · TUPA 2026 (p2-fila-10)',
    organoEmisor: 'UNIDAD DE INVESTIGACIÓN E INNOVACIÓN · SUBDIRECCIÓN ACADÉMICA',
    numeroRegistro: 'PROY-INV-2026-00615-IESTP-SUIZA',
    titularNombre: 'NATALIA VILLACORTA MANGIA',
    titularDni: '00117623',
    programaEstudios: 'Desarrollo de Sistemas de Información — IESTP "Suiza"',
    camposEspecificos: [
      ['PROCEDIMIENTO TUPA:', 'p2-fila-10 · Aprobación de Proyecto de Investigación o Innovación'],
      ['DENOMINACIÓN DEL PROYECTO:', 'Implementación de Plataforma SIGD con Firma Digital y Trazabilidad TUPA 2026'],
      ['ASESOR TÉCNICO DESIGNADO:', 'Dr. Luis Alberto Sánchez Macedo (Docente Investigador Renacyt — IESTP "Suiza")'],
      ['PRESUPUESTO Y CRONOGRAMA:', 'Viabilidad Técnica y Operativa Validada · Ejecución: 04 Meses Académicos'],
    ],
    tablaAcademica: {
      cabeceras: ['CAPÍTULO', 'ESTRUCTURA METODOLÓGICA DEL PROYECTO DE INNOVACIÓN', 'ESTADO', 'EVALUACIÓN'],
      filas: [
        ['CAP. I', 'Planteamiento del Problema, Justificación y Objetivos Tecnológicos', 'Completo', 'Aprobado'],
        ['CAP. II', 'Marco Teórico, Normativa MINEDU (Ley 30512) y Arquitectura de Software', 'Completo', 'Aprobado'],
        ['CAP. III', 'Metodología de Desarrollo, Prototipo Funcional y Pruebas de Calidad', 'Completo', 'Aprobado'],
        ['CAP. IV', 'Cronograma de Actividades, Presupuesto y Matriz de Consistencia', 'Completo', 'Aprobado'],
      ],
    },
    cuerpoCertificacion: [
      'La Unidad de Investigación e Innovación del IESTP "Suiza" de Pucallpa emite opinión técnica FAVORABLE respecto al',
      'Informe del Proyecto de Investigación Aplicada e Innovación Tecnológica presentado, recomendando a la Subdirección',
      'Académica y Dirección General la emisión de la Resolución Directoral de Aprobación e Inscripción Oficial.',
    ],
    firmante1: { nombre: 'Dr. Luis Alberto Sánchez Macedo', cargo: 'Jefe de la Unidad de Investigación — IESTP "Suiza"' },
    firmante2: { nombre: 'Ing. Marco Antonio Panduro Coral', cargo: 'Subdirector Académico (SDA) — IESTP "Suiza"' },
  },
  {
    nombreArchivo: '16_Certificado_Medico_Sustento_Licencia_Estudios_p2-fila-11.pdf',
    codigoProcedimiento: 'p2-fila-11',
    procedimientoDenominacion: 'Licencia de Estudios',
    tituloDocumento: 'CONSTANCIA MÉDICA Y SUSTENTO DOCUMENTAL PARA LICENCIA DE ESTUDIOS',
    subtituloNormativo: 'RESERVA DE MATRÍCULA Y LICENCIA HASTA POR 04 PERIODOS · D.S. N° 010-2017-MINEDU ART. 26 · TUPA (p2-fila-11)',
    organoEmisor: 'UNIDAD DE BIENESTAR Y EMPLEABILIDAD · TÓPICO INSTITUCIONAL IESTP "SUIZA"',
    numeroRegistro: 'LIC-MED-2026-00249-UBE-SUIZA',
    titularNombre: 'NATALIA VILLACORTA MANGIA',
    titularDni: '00117623',
    programaEstudios: 'Desarrollo de Sistemas de Información — IESTP "Suiza"',
    camposEspecificos: [
      ['PROCEDIMIENTO TUPA:', 'p2-fila-11 · Licencia de Estudios / Reserva de Matrícula Institucional'],
      ['CAUSAL ACREDITADA:', 'Motivos de Salud / Tratamiento Médico Especializado debidamente documentado'],
      ['PERIODO DE LICENCIA SOLICITADO:', 'Dos (02) Periodos Académicos (Dentro del límite legal de 04 semestres — Art. 26)'],
      ['VISACIÓN DE BIENESTAR ESTUDIANTIL:', 'Constancia verificada y visada por el Área de Bienestar y Tópico del IESTP "Suiza"'],
    ],
    tablaAcademica: {
      cabeceras: ['DOCUMENTO', 'DETALLE DEL SUSTENTO MÉDICO Y ACADÉMICO VERIFICADO', 'PERIODO', 'ESTADO'],
      filas: [
        ['CERT-MED-01', 'Certificado Médico Oficial visado por establecimiento de salud MINSA/EsSalud', '2026-I / II', 'VALIDADO'],
        ['INF-TOP-02', 'Informe de Verificación del Tópico y Unidad de Bienestar (UBE)', '02 Semestres', 'FAVORABLE'],
        ['VER-MAT-03', 'Verificación de matrícula vigente y récord académico en Secretaría Académica', 'Regular', 'CONFORME'],
        ['LIM-NOR-04', 'Control de plazo máximo legal (Hasta 04 periodos — D.S. 010-2017 Art. 26)', 'Dentro límite', 'PROCEDENTE'],
      ],
    },
    cuerpoCertificacion: [
      'La Unidad de Bienestar y Empleabilidad del IESTP "Suiza" de Pucallpa hace constar que ha verificado la documentación',
      'médica y sustentatoria presentada por el(la) estudiante, acreditándose fehacientemente la causal invocada para el',
      'otorgamiento de Licencia de Estudios mediante Resolución Directoral conforme al Art. 26 del D.S. N° 010-2017-MINEDU.',
    ],
    firmante1: { nombre: 'Lic. María Elena Chávez Pinedo', cargo: 'Responsable de Bienestar Estudiantil — IESTP "Suiza"' },
    firmante2: { nombre: 'Ing. Marco Antonio Panduro Coral', cargo: 'Subdirector Académico (SDA) — IESTP "Suiza"' },
  },
  {
    nombreArchivo: '17_Silabos_Programas_Analiticos_Convalidacion_Teorico_Practica_p2-fila-18.pdf',
    codigoProcedimiento: 'p2-fila-18',
    procedimientoDenominacion: 'Convalidación de Estudios Teórico Práctico por Unidad Didáctica',
    tituloDocumento: 'CERTIFICADO Y SÍLABOS DE UNIDAD DIDÁCTICA TEÓRICO-PRÁCTICA',
    subtituloNormativo: 'CONVALIDACIÓN POR UNIDAD DIDÁCTICA · LEY N° 30512 ART. 18 · D.S. 010-2017 ART. 19 · TUPA (p2-fila-18)',
    organoEmisor: 'SUBDIRECCIÓN ACADÉMICA · COORDINACIÓN DE LABORATORIOS Y TALLERES',
    numeroRegistro: 'CONV-TP-2026-00774-SDA-SUIZA',
    titularNombre: 'NATALIA VILLACORTA MANGIA',
    titularDni: '00117623',
    programaEstudios: 'Desarrollo de Sistemas de Información — IESTP "Suiza"',
    camposEspecificos: [
      ['PROCEDIMIENTO TUPA:', 'p2-fila-18 · Convalidación de Estudios Teórico Práctico por Unidad Didáctica'],
      ['UNIDAD DIDÁCTICA A CONVALIDAR:', 'Desarrollo de Aplicaciones Web con Arquitectura de Microservicios (5.0 Créditos)'],
      ['HORAS TEÓRICAS Y PRÁCTICAS:', '32 Horas Teóricas + 64 Horas Prácticas de Laboratorio = 96 Horas Lectivas'],
      ['PORCENTAJE DE EQUIVALENCIA:', '95% de correspondencia teórico-práctica verificada con el plan curricular vigente'],
    ],
    tablaAcademica: {
      cabeceras: ['MÓDULO', 'CONTENIDO TEÓRICO-PRÁCTICO Y PRÁCTICAS DE LABORATORIO', 'HORAS', 'LOGRO'],
      filas: [
        ['UNID. 01', 'Diseño de APIs RESTful con Node.js, TypeScript y validación de esquemas', '24 hrs', '18 (Logrado)'],
        ['UNID. 02', 'Persistencia transaccional en PostgreSQL, índices y vistas materializadas', '24 hrs', '18 (Logrado)'],
        ['UNID. 03', 'Desarrollo de interfaces reactivas con React, Tailwind y accesibilidad', '24 hrs', '19 (Logrado)'],
        ['UNID. 04', 'Seguridad JWT, RBAC, firma digital y pruebas automatizadas E2E', '24 hrs', '18 (Logrado)'],
      ],
    },
    cuerpoCertificacion: [
      'La Subdirección Académica y la Coordinación del Programa de Estudios del IESTP "Suiza" de Pucallpa CERTIFICAN que el',
      'Certificado de Estudios y el Sílabo Teórico-Práctico adjuntos acreditan las competencias técnicas y horas de laboratorio',
      'requeridas para la Convalidación Teórico-Práctica por Unidad Didáctica.',
    ],
    firmante1: { nombre: 'Ing. Marco Antonio Panduro Coral', cargo: 'Subdirector Académico (SDA) — IESTP "Suiza"' },
    firmante2: { nombre: 'Mg. Roberto Carlos Vela Ríos', cargo: 'Secretario Académico — IESTP "Suiza"' },
  },
  {
    nombreArchivo: '18_Fotografia_Digital_Carnet_Biblioteca_p2-fila-23.pdf',
    codigoProcedimiento: 'p2-fila-23',
    procedimientoDenominacion: 'Carnet de Biblioteca',
    tituloDocumento: 'FICHA DE ACREDITACIÓN Y FOTOGRAFÍA DIGITAL PARA CARNÉ DE BIBLIOTECA',
    subtituloNormativo: 'UNIDAD DE BIBLIOTECA Y CENTRO DE RECURSOS · TUPA 2026 IESTP "SUIZA" (p2-fila-23)',
    organoEmisor: 'UNIDAD DE BIBLIOTECA CENTRAL · ÁREA DE ADMINISTRACIÓN IESTP "SUIZA"',
    numeroRegistro: 'BIB-CARNET-2026-01140-SUIZA',
    titularNombre: 'NATALIA VILLACORTA MANGIA',
    titularDni: '00117623',
    programaEstudios: 'Desarrollo de Sistemas de Información — IESTP "Suiza"',
    camposEspecificos: [
      ['PROCEDIMIENTO TUPA:', 'p2-fila-23 · Expedición de Carné de Biblioteca Institucional'],
      ['FOTOGRAFÍA DIGITAL ACREDITADA:', 'Fotografía Tamaño Carné a Color con Fondo Blanco · Validada en Padrón'],
      ['CONDICIÓN DE MATRÍCULA:', 'Estudiante / Usuario Activo Habilitado para Sala de Lectura y Préstamo a Domicilio'],
      ['VIGENCIA DEL CARNÉ:', 'Año Académico 2026 (Semestres 2026-I y 2026-II) — Código de Barras y QR'],
    ],
    cuerpoCertificacion: [
      'La Unidad de Biblioteca y Centro de Recursos del IESTP "Suiza" de Pucallpa deja constancia de la validación de la',
      'Fotografía Digital tamaño carné y los datos de matrícula vigentes del solicitante, quedando habilitada la emisión del',
      'Carné Oficial de Biblioteca conforme al procedimiento p2-fila-23 del TUPA 2026.',
    ],
    firmante1: { nombre: 'Lic. Rosa María Vela Saldaña', cargo: 'Jefa de la Unidad de Biblioteca — IESTP "Suiza"' },
    firmante2: { nombre: 'Ing. Marco Antonio Panduro Coral', cargo: 'Subdirector Académico (SDA) — IESTP "Suiza"' },
  },
];

async function generarPdfOficialRequisito(
  plantilla: PlantillaRequisitoOficialSuiza,
  logoPngBuffer: Buffer,
  indice: number,
): Promise<{ buffer: Buffer; sha256: string }> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(`${plantilla.tituloDocumento} - ${plantilla.codigoProcedimiento}`);
  pdfDoc.setAuthor('Instituto de Educación Superior Tecnológico Público "Suiza" de Pucallpa');
  pdfDoc.setSubject(`Requisito Oficial TUPA 2026 (${plantilla.codigoProcedimiento}): ${plantilla.procedimientoDenominacion}`);
  pdfDoc.setProducer('SIGD 2026 - IESTP "Suiza" de Pucallpa (RUC 20496155601)');
  pdfDoc.setKeywords([plantilla.codigoProcedimiento, plantilla.numeroRegistro, 'IESTP Suiza', 'TUPA 2026']);

  const page = pdfDoc.addPage([595.28, 841.89]); // A4 Vertical
  const { width, height } = page.getSize();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const colorAzulSuiza = rgb(0.02, 0.17, 0.38);
  const colorVerdeSuiza = rgb(0.04, 0.38, 0.24);
  const colorDoradoSuiza = rgb(0.84, 0.63, 0.10);
  const colorGuindaSuiza = rgb(0.84, 0.05, 0.44);
  const colorTextoPrincipal = rgb(0.08, 0.12, 0.18);
  const colorTextoSecundario = rgb(0.35, 0.41, 0.49);
  const colorFondoEncabezado = rgb(0.95, 0.97, 1.0);
  const colorFilaPar = rgb(0.97, 0.98, 1.0);
  const colorBorde = rgb(0.72, 0.78, 0.86);
  const colorBlanco = rgb(1, 1, 1);

  const margenX = 36;
  const anchoUtil = width - margenX * 2; // 523.28 pt

  const ajustarTexto = (txt: string, f: typeof font, sz: number, maxW: number): string => {
    const limpio = (txt || '').trim();
    if (f.widthOfTextAtSize(limpio, sz) <= maxW) return limpio;
    let actual = limpio;
    while (actual.length > 3 && f.widthOfTextAtSize(`${actual}...`, sz) > maxW) {
      actual = actual.slice(0, -1);
    }
    return `${actual}...`;
  };

  const centrarEnCelda = (
    txt: string,
    cellX: number,
    cellW: number,
    posY: number,
    sz: number,
    f: typeof font,
    col: ReturnType<typeof rgb>,
  ) => {
    const rec = ajustarTexto(txt, f, sz, cellW - 6);
    const w = f.widthOfTextAtSize(rec, sz);
    page.drawText(rec, { x: cellX + Math.max(3, (cellW - w) / 2), y: posY, size: sz, font: f, color: col });
  };

  // 1. Marco Exterior Institucional Doble (Hoja A4 100% cuadrada)
  page.drawRectangle({
    x: 22,
    y: 22,
    width: width - 44,
    height: height - 44,
    borderColor: colorAzulSuiza,
    borderWidth: 1.4,
  });
  page.drawRectangle({
    x: 25,
    y: 25,
    width: width - 50,
    height: height - 50,
    borderColor: colorBorde,
    borderWidth: 0.6,
  });

  // 2. Franja Tricolor Superior Institucional del IESTP "Suiza"
  const yTop = height - 36;
  page.drawRectangle({ x: margenX, y: yTop, width: anchoUtil * 0.48, height: 4.5, color: colorAzulSuiza });
  page.drawRectangle({ x: margenX + anchoUtil * 0.48, y: yTop, width: anchoUtil * 0.22, height: 4.5, color: colorGuindaSuiza });
  page.drawRectangle({ x: margenX + anchoUtil * 0.70, y: yTop, width: anchoUtil * 0.30, height: 4.5, color: colorDoradoSuiza });

  // 3. Escudo Oficial y Marca de Agua Central
  const logoImg = await pdfDoc.embedPng(logoPngBuffer);
  page.drawImage(logoImg, {
    x: (width - 240) / 2,
    y: (height - 240) / 2 - 15,
    width: 240,
    height: 240,
    opacity: 0.04,
  });

  // 4. Cabecera Institucional Cuadrada en 3 Celdas Cerradas (Escudo | Membrete Centrado | Recuadro RUC + Registro)
  const headerH = 66;
  const headerY = yTop - 6 - headerH;
  const colLogoW = 68;
  const colRegW = 128;
  const colMemW = anchoUtil - colLogoW - colRegW;

  // Celda 1 + 2: Escudo y Membrete
  page.drawRectangle({
    x: margenX,
    y: headerY,
    width: colLogoW + colMemW,
    height: headerH,
    color: colorBlanco,
    borderColor: colorAzulSuiza,
    borderWidth: 0.9,
  });
  page.drawLine({
    start: { x: margenX + colLogoW, y: headerY },
    end: { x: margenX + colLogoW, y: headerY + headerH },
    thickness: 0.7,
    color: colorBorde,
  });
  page.drawImage(logoImg, {
    x: margenX + 7,
    y: headerY + 6,
    width: 54,
    height: 54,
  });

  const xMem = margenX + colLogoW;
  centrarEnCelda(
    'GOBIERNO REGIONAL DE UCAYALI · DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI',
    xMem,
    colMemW,
    headerY + 51,
    6.8,
    fontBold,
    colorTextoSecundario,
  );
  centrarEnCelda(
    'INSTITUTO DE EDUCACIÓN SUPERIOR TECNOLÓGICO PÚBLICO "SUIZA"',
    xMem,
    colMemW,
    headerY + 37,
    9.8,
    fontBold,
    colorAzulSuiza,
  );
  centrarEnCelda(
    plantilla.organoEmisor,
    xMem,
    colMemW,
    headerY + 24,
    7.5,
    fontBold,
    colorVerdeSuiza,
  );
  centrarEnCelda(
    'R.D. N° 0778-2006-ED · Revalidado R.D. N° 0507-2006-ED · Av. Túpac Amaru Km. 4.200, Pucallpa',
    xMem,
    colMemW,
    headerY + 11,
    6.6,
    font,
    colorTextoSecundario,
  );

  // Celda 3: Recuadro Oficial R.U.C. 20496155601 y Código TUPA
  const regBoxX = margenX + colLogoW + colMemW;
  page.drawRectangle({
    x: regBoxX,
    y: headerY,
    width: colRegW,
    height: headerH,
    color: colorFondoEncabezado,
    borderColor: colorAzulSuiza,
    borderWidth: 1.1,
  });
  page.drawRectangle({
    x: regBoxX,
    y: headerY + 22,
    width: colRegW,
    height: 21,
    color: colorAzulSuiza,
  });
  centrarEnCelda('R.U.C. 20496155601', regBoxX, colRegW, headerY + 50, 8.2, fontBold, colorAzulSuiza);
  centrarEnCelda(`TUPA 2026 · ${plantilla.codigoProcedimiento}`, regBoxX, colRegW, headerY + 29, 7.8, fontBold, colorBlanco);
  centrarEnCelda(`EXP. N° 2026-00${String(indice + 1).padStart(2, '0')}`, regBoxX, colRegW, headerY + 8, 7.8, fontBold, colorVerdeSuiza);

  // 5. Banner Principal Cuadrado del Documento
  const bannerH = 38;
  const bannerY = headerY - 10 - bannerH;
  page.drawRectangle({
    x: margenX,
    y: bannerY,
    width: anchoUtil,
    height: bannerH,
    color: colorAzulSuiza,
    borderColor: colorAzulSuiza,
    borderWidth: 1,
  });
  page.drawRectangle({
    x: margenX,
    y: bannerY,
    width: 6,
    height: bannerH,
    color: colorDoradoSuiza,
  });
  centrarEnCelda(plantilla.tituloDocumento, margenX + 8, anchoUtil - 16, bannerY + 22, 9.6, fontBold, colorBlanco);
  centrarEnCelda(plantilla.subtituloNormativo, margenX + 8, anchoUtil - 16, bannerY + 8, 7, font, rgb(0.86, 0.92, 1.0));

  // 6. Tabla Cuadrada de Datos Oficiales del Titular y Procedimiento
  let y = bannerY - 10;
  const secBarH = 18;
  page.drawRectangle({
    x: margenX,
    y: y - secBarH,
    width: anchoUtil,
    height: secBarH,
    color: colorFondoEncabezado,
    borderColor: colorAzulSuiza,
    borderWidth: 0.8,
  });
  page.drawRectangle({ x: margenX, y: y - secBarH, width: 4.5, height: secBarH, color: colorAzulSuiza });
  page.drawText('I. DATOS OFICIALES DEL TITULAR Y EXPEDIENTE ACADÉMICO', {
    x: margenX + 10,
    y: y - 12.5,
    size: 7.8,
    font: fontBold,
    color: colorAzulSuiza,
  });
  y -= secBarH;

  const filasGenerales: Array<[string, string]> = [
    ['N° DE REGISTRO / EXPEDICIÓN:', plantilla.numeroRegistro],
    ['ESTUDIANTE / EGRESADO TITULAR:', plantilla.titularNombre],
    ['DOCUMENTO NACIONAL DE IDENTIDAD:', `DNI N° ${plantilla.titularDni}`],
    ['PROGRAMA DE ESTUDIOS LICENCIADO:', plantilla.programaEstudios],
    ...plantilla.camposEspecificos,
  ];

  const colLabelW = 192;
  const colValW = anchoUtil - colLabelW;
  for (let i = 0; i < filasGenerales.length; i++) {
    const [etiqueta, valor] = filasGenerales[i];
    const rowH = 20;
    page.drawRectangle({
      x: margenX,
      y: y - rowH,
      width: anchoUtil,
      height: rowH,
      color: i % 2 === 0 ? colorBlanco : colorFilaPar,
      borderColor: colorBorde,
      borderWidth: 0.6,
    });
    page.drawLine({
      start: { x: margenX + colLabelW, y },
      end: { x: margenX + colLabelW, y: y - rowH },
      thickness: 0.6,
      color: colorBorde,
    });
    page.drawText(ajustarTexto(etiqueta, fontBold, 7.5, colLabelW - 14), {
      x: margenX + 8,
      y: y - 13.5,
      size: 7.5,
      font: fontBold,
      color: colorAzulSuiza,
    });
    page.drawText(ajustarTexto(valor, i <= 2 ? fontBold : font, 8, colValW - 14), {
      x: margenX + colLabelW + 8,
      y: y - 13.5,
      size: 8,
      font: i <= 2 ? fontBold : font,
      color: colorTextoPrincipal,
    });
    y -= rowH;
  }

  // 7. Si es un requisito de Fotografía Digital (p1-fila-04 o p2-fila-23), dibujar el Cuadro Fotocheck Acreditado
  if (plantilla.codigoProcedimiento === 'p1-fila-04' || plantilla.codigoProcedimiento === 'p2-fila-23') {
    y -= 10;
    page.drawRectangle({
      x: margenX,
      y: y - secBarH,
      width: anchoUtil,
      height: secBarH,
      color: colorFondoEncabezado,
      borderColor: colorAzulSuiza,
      borderWidth: 0.8,
    });
    page.drawRectangle({ x: margenX, y: y - secBarH, width: 4.5, height: secBarH, color: colorVerdeSuiza });
    page.drawText('II. FICHA TÉCNICA DE FOTOGRAFÍA DIGITAL TAMAÑO CARNÉ / PASAPORTE VALIDADA', {
      x: margenX + 10,
      y: y - 12.5,
      size: 7.8,
      font: fontBold,
      color: colorAzulSuiza,
    });
    y -= secBarH;

    const fotoBoxH = 104;
    page.drawRectangle({
      x: margenX,
      y: y - fotoBoxH,
      width: anchoUtil,
      height: fotoBoxH,
      color: colorBlanco,
      borderColor: colorBorde,
      borderWidth: 0.7,
    });
    page.drawLine({
      start: { x: margenX + 108, y },
      end: { x: margenX + 108, y: y - fotoBoxH },
      thickness: 0.6,
      color: colorBorde,
    });
    page.drawRectangle({
      x: margenX + 17,
      y: y - fotoBoxH + 10,
      width: 74,
      height: 84,
      color: colorFondoEncabezado,
      borderColor: colorAzulSuiza,
      borderWidth: 1.1,
    });
    page.drawImage(logoImg, {
      x: margenX + 32,
      y: y - fotoBoxH + 34,
      width: 44,
      height: 44,
    });
    centrarEnCelda('FOTO CARNÉ', margenX + 17, 74, y - fotoBoxH + 18, 7, fontBold, colorAzulSuiza);

    const txFoto = margenX + 118;
    const maxWFoto = anchoUtil - 126;
    page.drawText('ESPECIFICACIONES TÉCNICAS VALIDADAS POR SECRETARÍA ACADÉMICA:', {
      x: txFoto,
      y: y - 20,
      size: 8,
      font: fontBold,
      color: colorAzulSuiza,
    });
    page.drawText(ajustarTexto('• Dimensiones oficiales: 4.5 cm x 3.5 cm (Formato Pasaporte / Carné MINEDU) · Fondo Blanco.', font, 7.6, maxWFoto), {
      x: txFoto,
      y: y - 36,
      size: 7.6,
      font,
      color: colorTextoPrincipal,
    });
    page.drawText(ajustarTexto('• Resolución digital verificada: 300 DPI · Rostro frontal descubierto sin lentes oscuros.', font, 7.6, maxWFoto), {
      x: txFoto,
      y: y - 50,
      size: 7.6,
      font,
      color: colorTextoPrincipal,
    });
    page.drawText(ajustarTexto(`• Titular identificado: ${plantilla.titularNombre} (DNI N° ${plantilla.titularDni}).`, fontBold, 7.6, maxWFoto), {
      x: txFoto,
      y: y - 64,
      size: 7.6,
      font: fontBold,
      color: colorVerdeSuiza,
    });
    page.drawText(ajustarTexto('• Sello de conformidad: APTO PARA EMISIÓN DE DOCUMENTO OFICIAL TUPA 2026.', fontBold, 7.6, maxWFoto), {
      x: txFoto,
      y: y - 78,
      size: 7.6,
      font: fontBold,
      color: colorAzulSuiza,
    });
    y -= fotoBoxH;
  }

  // 8. Tabla Académica / Técnica Cuadrada con Divisiones Verticales y Horizontales Completas
  if (plantilla.tablaAcademica) {
    y -= 10;
    page.drawRectangle({
      x: margenX,
      y: y - secBarH,
      width: anchoUtil,
      height: secBarH,
      color: colorFondoEncabezado,
      borderColor: colorAzulSuiza,
      borderWidth: 0.8,
    });
    page.drawRectangle({ x: margenX, y: y - secBarH, width: 4.5, height: secBarH, color: colorVerdeSuiza });
    page.drawText('II. CUADRO DE EVALUACIÓN Y VERIFICACIÓN TÉCNICO-ACADÉMICA OFICIAL', {
      x: margenX + 10,
      y: y - 12.5,
      size: 7.8,
      font: fontBold,
      color: colorAzulSuiza,
    });
    y -= secBarH;

    const col1W = 72;
    const col3W = 68;
    const col4W = 90;
    const col2W = anchoUtil - col1W - col3W - col4W;

    const xC1 = margenX;
    const xC2 = xC1 + col1W;
    const xC3 = xC2 + col2W;
    const xC4 = xC3 + col3W;

    const thH = 20;
    page.drawRectangle({
      x: margenX,
      y: y - thH,
      width: anchoUtil,
      height: thH,
      color: colorAzulSuiza,
      borderColor: colorAzulSuiza,
      borderWidth: 0.8,
    });
    for (const xDiv of [xC2, xC3, xC4]) {
      page.drawLine({ start: { x: xDiv, y }, end: { x: xDiv, y: y - thH }, thickness: 0.6, color: rgb(0.25, 0.42, 0.68) });
    }

    const [h1, h2, h3, h4] = plantilla.tablaAcademica.cabeceras;
    centrarEnCelda(h1, xC1, col1W, y - 13.5, 7.2, fontBold, colorBlanco);
    page.drawText(ajustarTexto(h2, fontBold, 7.2, col2W - 12), { x: xC2 + 6, y: y - 13.5, size: 7.2, font: fontBold, color: colorBlanco });
    centrarEnCelda(h3, xC3, col3W, y - 13.5, 7.2, fontBold, colorBlanco);
    centrarEnCelda(h4, xC4, col4W, y - 13.5, 7.2, fontBold, colorBlanco);
    y -= thH;

    for (let idx = 0; idx < plantilla.tablaAcademica.filas.length; idx++) {
      const [c1, c2, c3, c4] = plantilla.tablaAcademica.filas[idx];
      const trH = 20;
      page.drawRectangle({
        x: margenX,
        y: y - trH,
        width: anchoUtil,
        height: trH,
        color: idx % 2 === 0 ? colorBlanco : colorFilaPar,
        borderColor: colorBorde,
        borderWidth: 0.6,
      });
      for (const xDiv of [xC2, xC3, xC4]) {
        page.drawLine({ start: { x: xDiv, y }, end: { x: xDiv, y: y - trH }, thickness: 0.6, color: colorBorde });
      }
      centrarEnCelda(c1, xC1, col1W, y - 13.5, 7.3, fontBold, colorAzulSuiza);
      page.drawText(ajustarTexto(c2, font, 7.5, col2W - 12), { x: xC2 + 6, y: y - 13.5, size: 7.5, font, color: colorTextoPrincipal });
      centrarEnCelda(c3, xC3, col3W, y - 13.5, 7.4, font, colorTextoPrincipal);
      centrarEnCelda(c4, xC4, col4W, y - 13.5, 7.4, fontBold, colorVerdeSuiza);
      y -= trH;
    }
  }

  // 9. Recuadro Cuadrado de Certificación y Dictamen Institucional
  y -= 10;
  const certH = 60;
  page.drawRectangle({
    x: margenX,
    y: y - certH,
    width: anchoUtil,
    height: certH,
    color: colorFondoEncabezado,
    borderColor: colorAzulSuiza,
    borderWidth: 0.8,
  });
  page.drawRectangle({
    x: margenX,
    y: y - certH,
    width: 4.5,
    height: certH,
    color: colorVerdeSuiza,
  });
  page.drawText('III. CERTIFICACIÓN Y DICTAMEN DE CONFORMIDAD INSTITUCIONAL (IESTP "SUIZA" — RUC 20496155601):', {
    x: margenX + 10,
    y: y - 14,
    size: 7.8,
    font: fontBold,
    color: colorAzulSuiza,
  });

  let yCert = y - 27;
  for (const linea of plantilla.cuerpoCertificacion) {
    page.drawText(ajustarTexto(linea, font, 7.6, anchoUtil - 20), {
      x: margenX + 10,
      y: yCert,
      size: 7.6,
      font,
      color: colorTextoPrincipal,
    });
    yCert -= 11.5;
  }
  y -= certH;

  // 10. Bloque Cuadrado de Firmas Autorizadas y Sello Institucional (3 Celdas Alineadas)
  const firmaY = 128;
  const firmaH = 62;
  const colF1W = 188;
  const colSelloW = anchoUtil - colF1W * 2;
  const colF2W = 188;

  const dibujarEstampaFirmaEnCelda = (boxX: number, boxW: number, nombre: string, cargo: string, motivo: string) => {
    // Glosa Gráfica ReFirma PDF / RENIEC IOFE
    page.drawRectangle({
      x: boxX + 6,
      y: firmaY + 37,
      width: boxW - 12,
      height: 21,
      color: colorFondoEncabezado,
      borderColor: colorAzulSuiza,
      borderWidth: 0.45,
    });
    page.drawText('FIRMADO DIGITALMENTE POR:', {
      x: boxX + 9,
      y: firmaY + 51.5,
      size: 4.7,
      font: fontBold,
      color: colorAzulSuiza,
    });
    page.drawText(ajustarTexto(nombre.toUpperCase(), fontBold, 5.1, boxW - 18), {
      x: boxX + 9,
      y: firmaY + 45.5,
      size: 5.1,
      font: fontBold,
      color: colorTextoPrincipal,
    });
    page.drawText(ajustarTexto(`Motivo: ${motivo} · RUC: 20496155601`, font, 4.6, boxW - 18), {
      x: boxX + 9,
      y: firmaY + 39.5,
      size: 4.6,
      font: fontBold,
      color: colorVerdeSuiza,
    });

    // Rúbrica caligráfica vectorial sobre la línea
    const rx = boxX + 38;
    const ry = firmaY + 24;
    page.drawLine({ start: { x: rx, y: ry + 1 }, end: { x: rx + 20, y: ry + 10 }, thickness: 1.15, color: colorAzulSuiza });
    page.drawLine({ start: { x: rx + 20, y: ry + 10 }, end: { x: rx + 35, y: ry + 2.5 }, thickness: 1.05, color: colorAzulSuiza });
    page.drawLine({ start: { x: rx + 35, y: ry + 2.5 }, end: { x: rx + 58, y: ry + 11 }, thickness: 1.15, color: colorAzulSuiza });
    page.drawLine({ start: { x: rx + 58, y: ry + 11 }, end: { x: rx + 74, y: ry + 3 }, thickness: 1.05, color: colorAzulSuiza });
    page.drawLine({ start: { x: rx + 74, y: ry + 3 }, end: { x: rx + 106, y: ry + 8.5 }, thickness: 1.15, color: colorAzulSuiza });
    page.drawLine({ start: { x: rx + 8, y: ry + 1.5 }, end: { x: rx + 98, y: ry + 4 }, thickness: 0.65, color: colorAzulSuiza });

    page.drawLine({
      start: { x: boxX + 16, y: firmaY + 22.5 },
      end: { x: boxX + boxW - 16, y: firmaY + 22.5 },
      thickness: 0.7,
      color: colorAzulSuiza,
    });
    centrarEnCelda(nombre.toUpperCase(), boxX, boxW, firmaY + 13, 7, fontBold, colorTextoPrincipal);
    centrarEnCelda(cargo, boxX, boxW, firmaY + 4, 6.2, font, colorTextoSecundario);
  };

  // Celda Firmante 1
  page.drawRectangle({
    x: margenX,
    y: firmaY,
    width: colF1W,
    height: firmaH,
    color: colorBlanco,
    borderColor: colorBorde,
    borderWidth: 0.7,
  });
  dibujarEstampaFirmaEnCelda(margenX, colF1W, plantilla.firmante1.nombre, plantilla.firmante1.cargo, 'Soy el autor del documento');

  // Celda Central: Sello Oficial de Conformidad
  const xSello = margenX + colF1W;
  page.drawRectangle({
    x: xSello,
    y: firmaY,
    width: colSelloW,
    height: firmaH,
    color: colorFondoEncabezado,
    borderColor: colorBorde,
    borderWidth: 0.7,
  });
  page.drawRectangle({
    x: xSello + 10,
    y: firmaY + 8,
    width: colSelloW - 20,
    height: firmaH - 16,
    borderColor: colorVerdeSuiza,
    borderWidth: 1.1,
  });
  centrarEnCelda('IESTP "SUIZA" PUCALLPA', xSello + 10, colSelloW - 20, firmaY + 42, 6.5, fontBold, colorAzulSuiza);
  centrarEnCelda('DOCUMENTO AUTÉNTICO', xSello + 10, colSelloW - 20, firmaY + 31, 6.8, fontBold, colorVerdeSuiza);
  centrarEnCelda('VISADO Y VERIFICADO', xSello + 10, colSelloW - 20, firmaY + 20, 7.2, fontBold, colorVerdeSuiza);
  centrarEnCelda('TUPA 2026 · SIGD', xSello + 10, colSelloW - 20, firmaY + 11, 6, font, colorTextoSecundario);

  // Celda Firmante 2
  const xF2 = xSello + colSelloW;
  page.drawRectangle({
    x: xF2,
    y: firmaY,
    width: colF2W,
    height: firmaH,
    color: colorBlanco,
    borderColor: colorBorde,
    borderWidth: 0.7,
  });
  dibujarEstampaFirmaEnCelda(xF2, colF2W, plantilla.firmante2.nombre, plantilla.firmante2.cargo, 'Doy Visto Bueno (V°B°)');

  // 11. Recuadro Inferior Cuadrado de Sello QR y Verificación Móvil en Red Local
  const qrBoxY = 48;
  const qrBoxH = 70;
  page.drawRectangle({
    x: margenX,
    y: qrBoxY,
    width: anchoUtil,
    height: qrBoxH,
    color: colorFondoEncabezado,
    borderColor: colorAzulSuiza,
    borderWidth: 0.9,
  });
  page.drawRectangle({
    x: margenX,
    y: qrBoxY,
    width: 4.5,
    height: qrBoxH,
    color: colorVerdeSuiza,
  });
  page.drawLine({
    start: { x: margenX + 74, y: qrBoxY },
    end: { x: margenX + 74, y: qrBoxY + qrBoxH },
    thickness: 0.6,
    color: colorBorde,
  });

  const urlVerificacionQr = `http://192.168.1.50:5173/verificar-recibo/${encodeURIComponent(plantilla.numeroRegistro)}?exp=${encodeURIComponent(plantilla.codigoProcedimiento)}`;
  const qrPngBuffer = await QRCode.toBuffer(urlVerificacionQr, {
    errorCorrectionLevel: 'M',
    width: 240,
    margin: 1,
  });
  const qrImg = await pdfDoc.embedPng(qrPngBuffer);
  page.drawImage(qrImg, {
    x: margenX + 10,
    y: qrBoxY + 6,
    width: 58,
    height: 58,
  });

  const qrTx = margenX + 82;
  const maxQrW = anchoUtil - 90;
  page.drawText('IESTP "SUIZA" DE PUCALLPA · SELLO DE AUTENTICIDAD Y VERIFICACIÓN DIGITAL (SIGD 2026)', {
    x: qrTx,
    y: qrBoxY + 54,
    size: 7.6,
    font: fontBold,
    color: colorAzulSuiza,
  });
  page.drawText(
    ajustarTexto(
      `Registro Oficial N° ${plantilla.numeroRegistro} · Procedimiento TUPA: ${plantilla.codigoProcedimiento} (${plantilla.procedimientoDenominacion})`,
      fontBold,
      7,
      maxQrW,
    ),
    {
      x: qrTx,
      y: qrBoxY + 41,
      size: 7,
      font: fontBold,
      color: colorVerdeSuiza,
    },
  );
  page.drawText(ajustarTexto(`Verificación móvil directa: ${urlVerificacionQr}`, font, 6.8, maxQrW), {
    x: qrTx,
    y: qrBoxY + 29,
    size: 6.8,
    font,
    color: colorTextoPrincipal,
  });
  page.drawText(
    ajustarTexto(
      'Documento oficial estructurado conforme al TUPA 2026 del IESTP "Suiza" (RUC 20496155601), Ley N° 30512 y D.S. N° 010-2017-MINEDU.',
      font,
      6.5,
      maxQrW,
    ),
    {
      x: qrTx,
      y: qrBoxY + 18,
      size: 6.5,
      font,
      color: colorTextoSecundario,
    },
  );
  page.drawText(
    ajustarTexto(
      'Posee huella criptográfica SHA-256 única para su radicación y foliación continua en la Mesa de Partes Digital.',
      font,
      6.5,
      maxQrW,
    ),
    {
      x: qrTx,
      y: qrBoxY + 7,
      size: 6.5,
      font,
      color: colorTextoSecundario,
    },
  );

  // 12. Pie de página institucional dentro del marco
  page.drawText('IESTP «Suiza» de Pucallpa — Av. Túpac Amaru Km. 4.200, Coronel Portillo – Ucayali · RUC: 20496155601', {
    x: margenX,
    y: 33,
    size: 6.8,
    font: fontBold,
    color: colorTextoSecundario,
  });
  page.drawText('Página 1 de 1', {
    x: width - margenX - 48,
    y: 33,
    size: 6.8,
    font: fontBold,
    color: colorAzulSuiza,
  });

  const pdfBytes = await pdfDoc.save();
  const buffer = Buffer.from(pdfBytes);
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  return { buffer, sha256 };
}

export async function generarColeccionPdfsRequisitosSuiza(): Promise<void> {
  const carpetasCandidatas = [
    path.resolve(process.cwd(), '../frontend/public'),
    path.resolve(process.cwd(), '../../PDFS_OFICIALES_REQUISITOS_TUPA_SUIZA'),
  ];

  const logoPngBuffer = obtenerLogoSuizaPngBuffer();
  const generados: Array<{ nombreArchivo: string; codigoTupa: string; buffer: Buffer; sha256: string }> = [];

  for (let i = 0; i < PLANTILLAS_REQUISITOS_SUIZA.length; i++) {
    const plantilla = PLANTILLAS_REQUISITOS_SUIZA[i];
    const { buffer, sha256 } = await generarPdfOficialRequisito(plantilla, logoPngBuffer, i);
    generados.push({
      nombreArchivo: plantilla.nombreArchivo,
      codigoTupa: plantilla.codigoProcedimiento,
      buffer,
      sha256,
    });
  }

  for (const carpeta of carpetasCandidatas) {
    try {
      if (!fs.existsSync(carpeta)) {
        fs.mkdirSync(carpeta, { recursive: true });
      }
      for (const item of generados) {
        fs.writeFileSync(path.join(carpeta, item.nombreArchivo), item.buffer);
      }
      console.log(`Generados ${generados.length} PDFs oficiales del IESTP "Suiza" en: ${carpeta}`);
    } catch {
      // Continuar con la siguiente carpeta disponible
    }
  }
}

if (process.argv[1] && process.argv[1].includes('generar-pdfs-requisitos-suiza')) {
  generarColeccionPdfsRequisitosSuiza().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
