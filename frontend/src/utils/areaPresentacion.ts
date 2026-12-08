export interface InfoAreaPresentacion {
  codigo: string;
  nombre: string;
  badgeClase: string;
  descripcion: string;
}

export const AREA_ID_SDA = 'a0000000-0000-0000-0000-000000000001';
export const AREA_ID_DIR = 'a0000000-0000-0000-0000-000000000002';
export const AREA_ID_MP = 'a0000000-0000-0000-0000-000000000010';
export const AREA_ID_TES = 'a0000000-0000-0000-0000-000000000011';
export const AREA_ID_SEC_ACAD = 'a0000000-0000-0000-0000-000000000012';
export const AREA_ID_CI = 'a0000000-0000-0000-0000-000000000013';
export const AREA_ID_ADM = 'a0000000-0000-0000-0000-000000000009';
export const AREA_ID_PROD = 'a0000000-0000-0000-0000-000000000014';
export const AREA_ID_ABAST = 'a0000000-0000-0000-0000-000000000016';
export const AREA_ID_VIG = 'a0000000-0000-0000-0000-000000000017';
export const AREA_ID_COORD_ADE = 'a0000000-0000-0000-0000-000000000021';
export const AREA_ID_COORD_AOT = 'a0000000-0000-0000-0000-000000000022';
export const AREA_ID_COORD_ASAD = 'a0000000-0000-0000-0000-000000000023';
export const AREA_ID_COORD_CONT = 'a0000000-0000-0000-0000-000000000024';
export const AREA_ID_COORD_CCIV = 'a0000000-0000-0000-0000-000000000025';
export const AREA_ID_COORD_DSI = 'a0000000-0000-0000-0000-000000000026';
export const AREA_ID_COORD_EIND = 'a0000000-0000-0000-0000-000000000027';
export const AREA_ID_COORD_ENF = 'a0000000-0000-0000-0000-000000000028';
export const AREA_ID_COORD_MFOR = 'a0000000-0000-0000-0000-000000000029';
export const AREA_ID_COORD_MAUT = 'a0000000-0000-0000-0000-00000000002a';
export const AREA_ID_COORD_PAGR = 'a0000000-0000-0000-0000-00000000002b';
export const AREA_ID_PE_AGRO = AREA_ID_COORD_PAGR;

export const CARRERAS_IESTP_SUIZA = [
  { id: AREA_ID_COORD_PAGR, codigo: 'COORD_PAGR', nombre: 'Coordinación de Producción Agropecuaria' },
  { id: AREA_ID_COORD_DSI, codigo: 'COORD_DSI', nombre: 'Coordinación de Desarrollo de Sistemas de Información' },
  { id: AREA_ID_COORD_ENF, codigo: 'COORD_ENF', nombre: 'Coordinación de Enfermería Técnica' },
  { id: AREA_ID_COORD_CONT, codigo: 'COORD_CONT', nombre: 'Coordinación de Contabilidad' },
  { id: AREA_ID_COORD_ADE, codigo: 'COORD_ADE', nombre: 'Coordinación de Administración de Empresas' },
  { id: AREA_ID_COORD_MFOR, codigo: 'COORD_MFOR', nombre: 'Coordinación de Manejo Forestal' },
  { id: AREA_ID_COORD_CCIV, codigo: 'COORD_CCIV', nombre: 'Coordinación de Construcción Civil' },
  { id: AREA_ID_COORD_MAUT, codigo: 'COORD_MAUT', nombre: 'Coordinación de Mecatrónica Automotriz' },
  { id: AREA_ID_COORD_EIND, codigo: 'COORD_EIND', nombre: 'Coordinación de Electricidad Industrial' },
  { id: AREA_ID_COORD_AOT, codigo: 'COORD_AOT', nombre: 'Coordinación de Administración de Operaciones Turísticas' },
  { id: AREA_ID_COORD_ASAD, codigo: 'COORD_ASAD', nombre: 'Coordinación de Asistencia Administrativa' },
] as const;

export const AREAS_INSTITUCIONALES = [
  { id: AREA_ID_SDA, codigo: 'SDA', nombre: 'Subdirección Académica' },
  { id: AREA_ID_DIR, codigo: 'DIR', nombre: 'Dirección General' },
  { id: AREA_ID_MP, codigo: 'MP', nombre: 'Mesa de Partes' },
  { id: AREA_ID_TES, codigo: 'TES', nombre: 'Tesorería' },
  { id: AREA_ID_SEC_ACAD, codigo: 'SEC_ACAD', nombre: 'Secretaría Académica' },
  { id: AREA_ID_CI, codigo: 'CI', nombre: 'Centro de Idiomas' },
  { id: AREA_ID_ADM, codigo: 'ADM', nombre: 'Área de Administración' },
  { id: AREA_ID_ABAST, codigo: 'ABAST', nombre: 'Unidad de Abastecimiento y Patrimonio' },
  { id: AREA_ID_PROD, codigo: 'PROD', nombre: 'Área de Proyectos Productivos y Servicios TUPA' },
  { id: AREA_ID_VIG, codigo: 'VIG', nombre: 'Área de Seguridad y Vigilancia Institucional' },
  ...CARRERAS_IESTP_SUIZA,
] as const;

const AREAS_M54_MAPA: Record<string, InfoAreaPresentacion> = {
  [AREA_ID_MP]: {
    codigo: 'MESA',
    nombre: 'Mesa de Partes',
    badgeClase: 'bg-blue-50 text-blue-800 border-blue-300',
    descripcion: 'Mesa de Partes — Recepción y despacho inicial de trámites.',
  },
  [AREA_ID_TES]: {
    codigo: 'TES',
    nombre: 'Tesorería',
    badgeClase: 'bg-emerald-50 text-emerald-800 border-emerald-300',
    descripcion: 'Tesorería — Control de pagos y recaudación institucional.',
  },
  [AREA_ID_SEC_ACAD]: {
    codigo: 'SEC_ACAD',
    nombre: 'Secretaría Académica',
    badgeClase: 'bg-violet-50 text-violet-800 border-violet-300',
    descripcion: 'Secretaría Académica — Certificados, títulos y registros académicos.',
  },
  [AREA_ID_CI]: {
    codigo: 'CI',
    nombre: 'Centro de Idiomas',
    badgeClase: 'bg-purple-50 text-purple-800 border-purple-300',
    descripcion: 'Centro de Idiomas — Evaluación y certificación de dominio de idiomas.',
  },
  [AREA_ID_ADM]: {
    codigo: 'ADM',
    nombre: 'Área de Administración',
    badgeClase: 'bg-slate-50 text-slate-800 border-slate-300',
    descripcion: 'Área de Administración — Gestión administrativa y financiera.',
  },
  [AREA_ID_ABAST]: {
    codigo: 'ABAST',
    nombre: 'Unidad de Abastecimiento y Patrimonio',
    badgeClase: 'bg-orange-50 text-orange-800 border-orange-300',
    descripcion: 'Unidad de Abastecimiento — Logística y bienes institucionales.',
  },
  [AREA_ID_PROD]: {
    codigo: 'PROD',
    nombre: 'Área de Proyectos Productivos y Servicios TUPA',
    badgeClase: 'bg-teal-50 text-teal-800 border-teal-300',
    descripcion: 'Área de Producción — Proyectos productivos y bienes/servicios TUPA.',
  },
  [AREA_ID_VIG]: {
    codigo: 'VIG',
    nombre: 'Área de Seguridad y Vigilancia Institucional',
    badgeClase: 'bg-zinc-100 text-zinc-800 border-zinc-300',
    descripcion: 'Seguridad y Vigilancia — Custodia y control de accesos.',
  },
};

export function obtenerInfoArea(
  areaId?: string | null,
  areaNombre?: string | null,
  rol?: string | null,
): InfoAreaPresentacion {
  const normalizado = (areaId ?? '').trim().toLowerCase();

  if (normalizado === AREA_ID_COORD_PAGR || normalizado === 'coord_pagr') {
    return {
      codigo: 'COORD_PAGR',
      nombre: areaNombre?.trim() || 'Coordinación de Producción Agropecuaria',
      badgeClase: 'bg-emerald-50 text-emerald-800 border-emerald-300',
      descripcion: 'Coordinación de Producción Agropecuaria — Ventas agropecuarias y pecuarias (p2-fila-10, p3-fila-01 a p3-fila-07).',
    };
  }

  if (normalizado === AREA_ID_COORD_MFOR || normalizado === 'coord_mfor') {
    return {
      codigo: 'COORD_MFOR',
      nombre: areaNombre?.trim() || 'Coordinación de Manejo Forestal',
      badgeClase: 'bg-amber-50 text-amber-800 border-amber-300',
      descripcion: 'Coordinación de Manejo Forestal — Atención comercial de Mangos (p2-fila-09).',
    };
  }

  const areaFijaM54 = AREAS_M54_MAPA[normalizado];
  if (areaFijaM54) {
    return {
      ...areaFijaM54,
      nombre: areaNombre?.trim() || areaFijaM54.nombre,
    };
  }

  const coordMatch = CARRERAS_IESTP_SUIZA.find(
    (c) => c.id === normalizado || c.codigo.toLowerCase() === normalizado,
  );
  if (coordMatch) {
    return {
      codigo: coordMatch.codigo,
      nombre: areaNombre?.trim() || coordMatch.nombre,
      badgeClase: 'bg-cyan-50 text-cyan-800 border-cyan-300',
      descripcion: `${coordMatch.nombre} — Coordinación de Programa de Estudios.`,
    };
  }

  // Si coincide con Subdirección Académica
  if (normalizado === AREA_ID_SDA || normalizado === 'sda' || areaNombre?.toLowerCase().includes('acad')) {
    return {
      codigo: 'SDA',
      nombre: areaNombre?.trim() || 'Subdirección Académica',
      badgeClase: 'bg-sky-50 text-sky-800 border-sky-300',
      descripcion: 'Subdirección Académica (SDA) — Gestión académica, planes y evaluación.',
    };
  }

  // Si coincide con Dirección General o áreas asociadas a DIR
  if (normalizado === AREA_ID_DIR || normalizado === 'dir' || areaNombre?.toLowerCase().includes('direcc')) {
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
      descripcion: 'Dirección General (DIR) — Conducción y supervisión institucional.',
    };
  }

  // Si no hay área asignada o es nula (trámite en radicación inicial / Mesa de Partes)
  if (!areaId) {
    return {
      codigo: 'MESA',
      nombre: 'Mesa de Partes',
      badgeClase: 'bg-blue-50 text-blue-700 border-blue-200',
      descripcion: 'Mesa de Partes — En radicación o calificación inicial.',
    };
  }

  // Si vino un nombre explicito desde base de datos
  if (areaNombre && areaNombre.trim().length > 0) {
    return {
      codigo: 'AREA',
      nombre: areaNombre.trim(),
      badgeClase: 'bg-slate-100 text-slate-800 border-slate-300',
      descripcion: `Área institucional: ${areaNombre.trim()}`,
    };
  }

  // Fallback si es un UUID desconocido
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
