export interface InfoAreaPresentacion {
  codigo: string;
  nombre: string;
  badgeClase: string;
  descripcion: string;
}

export const AREA_ID_SDA = 'a0000000-0000-0000-0000-000000000001';
export const AREA_ID_DIR = 'a0000000-0000-0000-0000-000000000002';
export const AREA_ID_CI = 'a0000000-0000-0000-0000-000000000003';
export const AREA_ID_SA = 'a0000000-0000-0000-0000-000000000004';
export const AREA_ID_UI = 'a0000000-0000-0000-0000-000000000005';
export const AREA_ID_UFC = 'a0000000-0000-0000-0000-000000000006';
export const AREA_ID_UBE = 'a0000000-0000-0000-0000-000000000007';
export const AREA_ID_AC = 'a0000000-0000-0000-0000-000000000008';
export const AREA_ID_ADM = 'a0000000-0000-0000-0000-000000000009';
export const AREA_ID_CA = 'a0000000-0000-0000-0000-000000000010';
export const AREA_ID_MP = 'a0000000-0000-0000-0000-000000000011';
export const AREA_ID_TES = 'a0000000-0000-0000-0000-000000000012';
export const AREA_ID_BIB = 'a0000000-0000-0000-0000-000000000013';
export const AREA_ID_PROD = 'a0000000-0000-0000-0000-000000000014';
export const AREA_ID_COORD = 'a0000000-0000-0000-0000-000000000015';
export const AREA_ID_ABAST = 'a0000000-0000-0000-0000-000000000016';
export const AREA_ID_VIG = 'a0000000-0000-0000-0000-000000000017';

// Programas de Estudios Oficiales del IESTP "Suiza" de Pucallpa
export const AREA_ID_PE_ADM = 'a0000000-0000-0000-0000-000000000021';
export const AREA_ID_PE_TURISMO = 'a0000000-0000-0000-0000-000000000022';
export const AREA_ID_PE_ASIST = 'a0000000-0000-0000-0000-000000000023';
export const AREA_ID_PE_CONT = 'a0000000-0000-0000-0000-000000000024';
export const AREA_ID_PE_CONSTR = 'a0000000-0000-0000-0000-000000000025';
export const AREA_ID_PE_DSI = 'a0000000-0000-0000-0000-000000000026';
export const AREA_ID_PE_ELECT = 'a0000000-0000-0000-0000-000000000027';
export const AREA_ID_PE_ENF = 'a0000000-0000-0000-0000-000000000028';
export const AREA_ID_PE_FOREST = 'a0000000-0000-0000-0000-000000000029';
export const AREA_ID_PE_MECAUT = 'a0000000-0000-0000-0000-000000000030';
export const AREA_ID_PE_AGRO = 'a0000000-0000-0000-0000-000000000031';

export const CARRERAS_IESTP_SUIZA = [
  { id: AREA_ID_PE_AGRO, codigo: 'PE_AGRO', nombre: 'Programa de Estudios de Producción Agropecuaria' },
  { id: AREA_ID_PE_DSI, codigo: 'PE_DSI', nombre: 'Programa de Estudios de Desarrollo de Sistemas de Información' },
  { id: AREA_ID_PE_ENF, codigo: 'PE_ENF', nombre: 'Programa de Estudios de Enfermería Técnica' },
  { id: AREA_ID_PE_CONT, codigo: 'PE_CONT', nombre: 'Programa de Estudios de Contabilidad' },
  { id: AREA_ID_PE_ADM, codigo: 'PE_ADM', nombre: 'Programa de Estudios de Administración de Empresas' },
  { id: AREA_ID_PE_FOREST, codigo: 'PE_FOREST', nombre: 'Programa de Estudios de Manejo Forestal' },
  { id: AREA_ID_PE_CONSTR, codigo: 'PE_CONSTR', nombre: 'Programa de Estudios de Construcción Civil' },
  { id: AREA_ID_PE_MECAUT, codigo: 'PE_MECAUT', nombre: 'Programa de Estudios de Mecatrónica Automotriz' },
  { id: AREA_ID_PE_ELECT, codigo: 'PE_ELECT', nombre: 'Programa de Estudios de Electricidad Industrial' },
  { id: AREA_ID_PE_TURISMO, codigo: 'PE_TURISMO', nombre: 'Programa de Estudios de Administración de Operaciones Turísticas' },
  { id: AREA_ID_PE_ASIST, codigo: 'PE_ASIST', nombre: 'Programa de Estudios de Asistencia Administrativa' },
] as const;

export const AREAS_INSTITUCIONALES = [
  { id: AREA_ID_DIR, codigo: 'DIR', nombre: 'Dirección General' },
  { id: AREA_ID_SDA, codigo: 'SDA', nombre: 'Subdirección Académica' },
  { id: AREA_ID_ADM, codigo: 'ADM', nombre: 'Área de Administración' },
  { id: AREA_ID_ABAST, codigo: 'ABAST', nombre: 'Unidad de Abastecimiento y Patrimonio' },
  { id: AREA_ID_PROD, codigo: 'PROD', nombre: 'Área de Proyectos Productivos y Servicios TUPA' },
  { id: AREA_ID_VIG, codigo: 'VIG', nombre: 'Área de Seguridad y Vigilancia Institucional' },
  { id: AREA_ID_TES, codigo: 'TES', nombre: 'Unidad de Tesorería y Caja' },
  { id: AREA_ID_SA, codigo: 'SA', nombre: 'Secretaría Académica' },
  { id: AREA_ID_CI, codigo: 'CI', nombre: 'Centro de Idiomas' },
  ...CARRERAS_IESTP_SUIZA,
] as const;

const MAPA_CARRERAS_POR_ID_O_CODIGO: Record<string, { codigo: string; nombre: string; descripcion: string }> = {
  [AREA_ID_PE_AGRO]: {
    codigo: 'PE_AGRO',
    nombre: 'Programa de Estudios de Producción Agropecuaria',
    descripcion: 'Carrera Profesional Técnica IESTP "Suiza" — Producción agrícola, pecuaria y módulos productivos.',
  },
  pe_agro: {
    codigo: 'PE_AGRO',
    nombre: 'Programa de Estudios de Producción Agropecuaria',
    descripcion: 'Carrera Profesional Técnica IESTP "Suiza" — Producción agrícola, pecuaria y módulos productivos.',
  },
  [AREA_ID_PE_DSI]: {
    codigo: 'PE_DSI',
    nombre: 'Programa de Estudios de Desarrollo de Sistemas de Información',
    descripcion: 'Carrera Profesional Técnica IESTP "Suiza" — Desarrollo de software, redes y laboratorios de cómputo.',
  },
  pe_dsi: {
    codigo: 'PE_DSI',
    nombre: 'Programa de Estudios de Desarrollo de Sistemas de Información',
    descripcion: 'Carrera Profesional Técnica IESTP "Suiza" — Desarrollo de software, redes y laboratorios de cómputo.',
  },
  [AREA_ID_PE_ENF]: {
    codigo: 'PE_ENF',
    nombre: 'Programa de Estudios de Enfermería Técnica',
    descripcion: 'Carrera Profesional Técnica IESTP "Suiza" — Atención primaria en salud y tópicos asistenciales.',
  },
  pe_enf: {
    codigo: 'PE_ENF',
    nombre: 'Programa de Estudios de Enfermería Técnica',
    descripcion: 'Carrera Profesional Técnica IESTP "Suiza" — Atención primaria en salud y tópicos asistenciales.',
  },
  [AREA_ID_PE_CONT]: {
    codigo: 'PE_CONT',
    nombre: 'Programa de Estudios de Contabilidad',
    descripcion: 'Carrera Profesional Técnica IESTP "Suiza" — Gestión contable, tributaria y gubernamental.',
  },
  pe_cont: {
    codigo: 'PE_CONT',
    nombre: 'Programa de Estudios de Contabilidad',
    descripcion: 'Carrera Profesional Técnica IESTP "Suiza" — Gestión contable, tributaria y gubernamental.',
  },
  [AREA_ID_PE_ADM]: {
    codigo: 'PE_ADM',
    nombre: 'Programa de Estudios de Administración de Empresas',
    descripcion: 'Carrera Profesional Técnica IESTP "Suiza" — Gestión empresarial, comercial y logística.',
  },
  pe_adm: {
    codigo: 'PE_ADM',
    nombre: 'Programa de Estudios de Administración de Empresas',
    descripcion: 'Carrera Profesional Técnica IESTP "Suiza" — Gestión empresarial, comercial y logística.',
  },
  [AREA_ID_PE_FOREST]: {
    codigo: 'PE_FOREST',
    nombre: 'Programa de Estudios de Manejo Forestal',
    descripcion: 'Carrera Profesional Técnica IESTP "Suiza" — Silvicultura amazónica, vivero y recursos forestales.',
  },
  pe_forest: {
    codigo: 'PE_FOREST',
    nombre: 'Programa de Estudios de Manejo Forestal',
    descripcion: 'Carrera Profesional Técnica IESTP "Suiza" — Silvicultura amazónica, vivero y recursos forestales.',
  },
  [AREA_ID_PE_CONSTR]: {
    codigo: 'PE_CONSTR',
    nombre: 'Programa de Estudios de Construcción Civil',
    descripcion: 'Carrera Profesional Técnica IESTP "Suiza" — Topografía, obras civiles y ensayos de materiales.',
  },
  pe_constr: {
    codigo: 'PE_CONSTR',
    nombre: 'Programa de Estudios de Construcción Civil',
    descripcion: 'Carrera Profesional Técnica IESTP "Suiza" — Topografía, obras civiles y ensayos de materiales.',
  },
  [AREA_ID_PE_MECAUT]: {
    codigo: 'PE_MECAUT',
    nombre: 'Programa de Estudios de Mecatrónica Automotriz',
    descripcion: 'Carrera Profesional Técnica IESTP "Suiza" — Maquicentro, diagnóstico electrónico y mantenimiento vehicular.',
  },
  pe_mecaut: {
    codigo: 'PE_MECAUT',
    nombre: 'Programa de Estudios de Mecatrónica Automotriz',
    descripcion: 'Carrera Profesional Técnica IESTP "Suiza" — Maquicentro, diagnóstico electrónico y mantenimiento vehicular.',
  },
  [AREA_ID_PE_ELECT]: {
    codigo: 'PE_ELECT',
    nombre: 'Programa de Estudios de Electricidad Industrial',
    descripcion: 'Carrera Profesional Técnica IESTP "Suiza" — Instalaciones eléctricas, automatización y potencia.',
  },
  pe_elect: {
    codigo: 'PE_ELECT',
    nombre: 'Programa de Estudios de Electricidad Industrial',
    descripcion: 'Carrera Profesional Técnica IESTP "Suiza" — Instalaciones eléctricas, automatización y potencia.',
  },
  [AREA_ID_PE_TURISMO]: {
    codigo: 'PE_TURISMO',
    nombre: 'Programa de Estudios de Administración de Operaciones Turísticas',
    descripcion: 'Carrera Profesional Técnica IESTP "Suiza" — Gestión turística, ecoturismo y hospitalidad.',
  },
  pe_turismo: {
    codigo: 'PE_TURISMO',
    nombre: 'Programa de Estudios de Administración de Operaciones Turísticas',
    descripcion: 'Carrera Profesional Técnica IESTP "Suiza" — Gestión turística, ecoturismo y hospitalidad.',
  },
  [AREA_ID_PE_ASIST]: {
    codigo: 'PE_ASIST',
    nombre: 'Programa de Estudios de Asistencia Administrativa',
    descripcion: 'Carrera Profesional Técnica IESTP "Suiza" — Gestión secretarial, archivo y trámite corporativo.',
  },
  pe_asist: {
    codigo: 'PE_ASIST',
    nombre: 'Programa de Estudios de Asistencia Administrativa',
    descripcion: 'Carrera Profesional Técnica IESTP "Suiza" — Gestión secretarial, archivo y trámite corporativo.',
  },
};

export function obtenerInfoArea(
  areaId?: string | null,
  areaNombre?: string | null,
  rol?: string | null,
): InfoAreaPresentacion {
  const normalizado = (areaId ?? '').trim().toLowerCase();
  const nombreBajo = (areaNombre ?? '').trim().toLowerCase();

  // 1. Programas de Estudios (Carreras del IESTP "Suiza")
  const carreraDirecta = MAPA_CARRERAS_POR_ID_O_CODIGO[normalizado];
  if (carreraDirecta) {
    return {
      codigo: carreraDirecta.codigo,
      nombre: areaNombre?.trim() || carreraDirecta.nombre,
      badgeClase: 'bg-lime-50 text-lime-900 border-lime-300',
      descripcion: carreraDirecta.descripcion,
    };
  }
  if (nombreBajo.includes('programa de estudios')) {
    return {
      codigo: 'CARRERA',
      nombre: areaNombre?.trim() || 'Programa de Estudios',
      badgeClase: 'bg-lime-50 text-lime-900 border-lime-300',
      descripcion: `Coordinación de Carrera Profesional Técnica — ${areaNombre?.trim()}`,
    };
  }

  // 2. Unidades Operativas de Abastecimiento, Proyectos Productivos, Vigilancia y Tesorería
  if (normalizado === AREA_ID_ABAST || normalizado === 'abast' || nombreBajo.includes('abastecimiento')) {
    return {
      codigo: 'ABAST',
      nombre: areaNombre?.trim() || 'Unidad de Abastecimiento y Patrimonio',
      badgeClase: 'bg-amber-50 text-amber-900 border-amber-300',
      descripcion: 'Unidad de Abastecimiento y Patrimonio — Almacén central, PECOSA, control patrimonial y autorización de salida de bienes.',
    };
  }
  if (normalizado === AREA_ID_PROD || normalizado === 'prod' || nombreBajo.includes('proyectos productivos') || nombreBajo.includes('producción de bienes')) {
    return {
      codigo: 'PROD',
      nombre: areaNombre?.trim() || 'Área de Proyectos Productivos y Servicios TUPA',
      badgeClase: 'bg-orange-50 text-orange-900 border-orange-300',
      descripcion: 'Área de Proyectos Productivos (TUPA 2026) — Gestión y entrega de bienes productivos (mangos, aves, ganado, alquileres).',
    };
  }
  if (normalizado === AREA_ID_VIG || normalizado === 'vig' || nombreBajo.includes('vigilancia')) {
    return {
      codigo: 'VIG',
      nombre: areaNombre?.trim() || 'Área de Seguridad y Vigilancia Institucional',
      badgeClase: 'bg-stone-100 text-stone-800 border-stone-300',
      descripcion: 'Seguridad y Vigilancia — Supervisión física y conformidad de salida de bienes con papeleta autorizada.',
    };
  }
  if (normalizado === AREA_ID_TES || normalizado === 'tes' || nombreBajo.includes('tesorer')) {
    return {
      codigo: 'TES',
      nombre: areaNombre?.trim() || 'Unidad de Tesorería y Caja',
      badgeClase: 'bg-emerald-50 text-emerald-800 border-emerald-300',
      descripcion: 'Unidad de Tesorería y Caja — Recaudación TUPA 2026 y emisión de Boleta / Recibo de Caja.',
    };
  }
  if (normalizado === AREA_ID_MP || normalizado === 'mp' || nombreBajo.includes('mesa de partes') || nombreBajo.includes('trámite documentario')) {
    return {
      codigo: 'MP',
      nombre: areaNombre?.trim() || 'Unidad de Trámite Documentario y Mesa de Partes',
      badgeClase: 'bg-blue-50 text-blue-800 border-blue-300',
      descripcion: 'Mesa de Partes — Recepción, foliación y despacho inicial de trámites.',
    };
  }
  if (normalizado === AREA_ID_BIB || normalizado === 'bib' || nombreBajo.includes('biblioteca')) {
    return {
      codigo: 'BIB',
      nombre: areaNombre?.trim() || 'Unidad de Biblioteca y Centro de Recursos',
      badgeClase: 'bg-violet-50 text-violet-800 border-violet-300',
      descripcion: 'Unidad de Biblioteca — Servicios bibliográficos y carné institucional.',
    };
  }
  if (normalizado === AREA_ID_COORD || normalizado === 'coord' || nombreBajo.includes('coordinaciones de programas')) {
    return {
      codigo: 'COORD',
      nombre: areaNombre?.trim() || 'Coordinaciones de Programas de Estudios',
      badgeClase: 'bg-sky-50 text-sky-900 border-sky-300',
      descripcion: 'Coordinaciones Académicas — Articulación de las carreras profesionales licenciadas del IESTP "Suiza".',
    };
  }

  // 3. Unidades orgánicas del Art. 29 de la Ley N.° 30512
  if (normalizado === AREA_ID_SA || normalizado === 'sa' || nombreBajo.includes('secretar')) {
    return {
      codigo: 'SA',
      nombre: areaNombre?.trim() || 'Secretaría Académica',
      badgeClase: 'bg-cyan-50 text-cyan-800 border-cyan-300',
      descripcion: 'Secretaría Académica (Art. 29.i Ley 30512) — Registro académico, certificados, grados y títulos.',
    };
  }
  if (normalizado === AREA_ID_UI || normalizado === 'ui' || nombreBajo.includes('investigac')) {
    return {
      codigo: 'UI',
      nombre: areaNombre?.trim() || 'Unidad de Investigación',
      badgeClase: 'bg-purple-50 text-purple-800 border-purple-300',
      descripcion: 'Unidad de Investigación (Art. 29.d Ley 30512) — Investigación aplicada e innovación tecnológica.',
    };
  }
  if (normalizado === AREA_ID_UFC || normalizado === 'ufc' || nombreBajo.includes('formación continua')) {
    return {
      codigo: 'UFC',
      nombre: areaNombre?.trim() || 'Unidad de Formación Continua',
      badgeClase: 'bg-teal-50 text-teal-800 border-teal-300',
      descripcion: 'Unidad de Formación Continua (Art. 29.e Ley 30512) — Programas de capacitación y actualización.',
    };
  }
  if (normalizado === AREA_ID_UBE || normalizado === 'ube' || nombreBajo.includes('bienestar')) {
    return {
      codigo: 'UBE',
      nombre: areaNombre?.trim() || 'Unidad de Bienestar y Empleabilidad',
      badgeClase: 'bg-rose-50 text-rose-800 border-rose-300',
      descripcion: 'Unidad de Bienestar y Empleabilidad (Art. 29.f Ley 30512) — Tutoría, becas, EFSRT y empleabilidad.',
    };
  }
  if (normalizado === AREA_ID_AC || normalizado === 'ac' || nombreBajo.includes('calidad')) {
    return {
      codigo: 'AC',
      nombre: areaNombre?.trim() || 'Área de Calidad',
      badgeClase: 'bg-amber-50 text-amber-800 border-amber-300',
      descripcion: 'Área de Calidad (Art. 29.h Ley 30512) — Aseguramiento de las Condiciones Básicas de Calidad (CBC).',
    };
  }
  if (normalizado === AREA_ID_ADM || normalizado === 'adm' || nombreBajo.includes('área de administración') || nombreBajo === 'administración') {
    return {
      codigo: 'ADM',
      nombre: areaNombre?.trim() || 'Área de Administración',
      badgeClase: 'bg-slate-100 text-slate-800 border-slate-300',
      descripcion: 'Área de Administración (Art. 29.g Ley 30512) — Recursos económicos, abastecimiento, infraestructura y personal.',
    };
  }
  if (normalizado === AREA_ID_CA || normalizado === 'ca' || nombreBajo.includes('consejo asesor')) {
    return {
      codigo: 'CA',
      nombre: areaNombre?.trim() || 'Consejo Asesor',
      badgeClase: 'bg-indigo-50 text-indigo-800 border-indigo-300',
      descripcion: 'Consejo Asesor (Art. 29.b y 30 Ley 30512) — Órgano consultivo del PEI y documentos de gestión.',
    };
  }

  // Centro de Idiomas
  if (normalizado === AREA_ID_CI || normalizado === 'ci' || nombreBajo.includes('idioma')) {
    return {
      codigo: 'CI',
      nombre: areaNombre?.trim() || 'Centro de Idiomas',
      badgeClase: 'bg-emerald-50 text-emerald-800 border-emerald-300',
      descripcion: 'Centro de Idiomas (CI) — Evaluación de suficiencia de lenguas extranjeras y certificación.',
    };
  }

  // Subdirección Académica
  if (normalizado === AREA_ID_SDA || normalizado === 'sda' || nombreBajo.includes('subdirecci')) {
    return {
      codigo: 'SDA',
      nombre: areaNombre?.trim() || 'Subdirección Académica',
      badgeClase: 'bg-sky-50 text-sky-800 border-sky-300',
      descripcion: 'Subdirección Académica (SDA) — Gestión académica, planes y supervisión de programas de estudios.',
    };
  }

  // Dirección General o áreas asociadas a DIR
  if (normalizado === AREA_ID_DIR || normalizado === 'dir' || nombreBajo.includes('direcc')) {
    if (rol === 'MESA_PARTES') {
      return {
        codigo: 'MESA',
        nombre: 'Mesa de Partes',
        badgeClase: 'bg-blue-50 text-blue-800 border-blue-300',
        descripcion: 'Mesa de Partes — Recepción y despacho inicial de trámites.',
      };
    }
    if (rol === 'TESORERIA') {
      return {
        codigo: 'TES',
        nombre: 'Tesorería',
        badgeClase: 'bg-emerald-50 text-emerald-800 border-emerald-300',
        descripcion: 'Tesorería — Control de pagos y recaudación institucional.',
      };
    }
    return {
      codigo: 'DIR',
      nombre: areaNombre?.trim() || 'Dirección General',
      badgeClase: 'bg-indigo-50 text-indigo-800 border-indigo-300',
      descripcion: 'Dirección General (DIR) — Conducción y suscripción resolutiva institucional.',
    };
  }

  if (!areaId) {
    return {
      codigo: 'MESA',
      nombre: 'Mesa de Partes',
      badgeClase: 'bg-blue-50 text-blue-700 border-blue-200',
      descripcion: 'Mesa de Partes — En radicación o calificación inicial.',
    };
  }

  if (areaNombre && areaNombre.trim().length > 0) {
    return {
      codigo: 'AREA',
      nombre: areaNombre.trim(),
      badgeClase: 'bg-slate-100 text-slate-800 border-slate-300',
      descripcion: `Área institucional: ${areaNombre.trim()}`,
    };
  }

  return {
    codigo: 'INST',
    nombre: 'Área Institucional',
    badgeClase: 'bg-slate-100 text-slate-800 border-slate-300',
    descripcion: `Área institucional asignada: ${areaId}`,
  };
}

export function formatearNombreArea(areaId?: string | null, areaNombre?: string | null): string {
  return obtenerInfoArea(areaId, areaNombre).nombre;
}

export function formatearCodigoArea(areaId?: string | null, rol?: string | null): string {
  return obtenerInfoArea(areaId, null, rol).codigo;
}
