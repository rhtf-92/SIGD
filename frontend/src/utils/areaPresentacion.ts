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

export const AREAS_INSTITUCIONALES = [
  { id: AREA_ID_SDA, codigo: 'SDA', nombre: 'Subdirección Académica' },
  { id: AREA_ID_DIR, codigo: 'DIR', nombre: 'Dirección General' },
  { id: AREA_ID_CI, codigo: 'CI', nombre: 'Centro de Idiomas' },
] as const;

export function obtenerInfoArea(
  areaId?: string | null,
  areaNombre?: string | null,
  rol?: string | null,
): InfoAreaPresentacion {
  const normalizado = (areaId ?? '').trim().toLowerCase();

  // Unidades orgánicas adicionales del Art. 29 de la Ley N.° 30512 y MPP (RVM 103-2022 MV4)
  if (normalizado === AREA_ID_SA || normalizado === 'sa' || areaNombre?.toLowerCase().includes('secretar')) {
    return {
      codigo: 'SA',
      nombre: areaNombre?.trim() || 'Secretaría Académica',
      badgeClase: 'bg-cyan-50 text-cyan-800 border-cyan-300',
      descripcion: 'Secretaría Académica (Art. 29.i Ley 30512) — Registro académico, certificados, grados y títulos.',
    };
  }
  if (normalizado === AREA_ID_UI || normalizado === 'ui' || areaNombre?.toLowerCase().includes('investigac')) {
    return {
      codigo: 'UI',
      nombre: areaNombre?.trim() || 'Unidad de Investigación',
      badgeClase: 'bg-purple-50 text-purple-800 border-purple-300',
      descripcion: 'Unidad de Investigación (Art. 29.d Ley 30512) — Investigación aplicada e innovación tecnológica.',
    };
  }
  if (normalizado === AREA_ID_UFC || normalizado === 'ufc' || areaNombre?.toLowerCase().includes('formación continua')) {
    return {
      codigo: 'UFC',
      nombre: areaNombre?.trim() || 'Unidad de Formación Continua',
      badgeClase: 'bg-teal-50 text-teal-800 border-teal-300',
      descripcion: 'Unidad de Formación Continua (Art. 29.e Ley 30512) — Programas de capacitación y actualización.',
    };
  }
  if (normalizado === AREA_ID_UBE || normalizado === 'ube' || areaNombre?.toLowerCase().includes('bienestar')) {
    return {
      codigo: 'UBE',
      nombre: areaNombre?.trim() || 'Unidad de Bienestar y Empleabilidad',
      badgeClase: 'bg-rose-50 text-rose-800 border-rose-300',
      descripcion: 'Unidad de Bienestar y Empleabilidad (Art. 29.f Ley 30512) — Tutoría, becas, seguimiento de egresados y Comité de Defensa del Estudiante.',
    };
  }
  if (normalizado === AREA_ID_AC || normalizado === 'ac' || areaNombre?.toLowerCase().includes('calidad')) {
    return {
      codigo: 'AC',
      nombre: areaNombre?.trim() || 'Área de Calidad',
      badgeClase: 'bg-amber-50 text-amber-800 border-amber-300',
      descripcion: 'Área de Calidad (Art. 29.h Ley 30512) — Aseguramiento de las Condiciones Básicas de Calidad (CBC).',
    };
  }
  if (normalizado === AREA_ID_ADM || normalizado === 'adm' || areaNombre?.toLowerCase().includes('administraci')) {
    return {
      codigo: 'ADM',
      nombre: areaNombre?.trim() || 'Área de Administración',
      badgeClase: 'bg-slate-100 text-slate-800 border-slate-300',
      descripcion: 'Área de Administración (Art. 29.g Ley 30512) — Recursos económicos, humanos, tesorería e infraestructura.',
    };
  }
  if (normalizado === AREA_ID_CA || normalizado === 'ca' || areaNombre?.toLowerCase().includes('consejo asesor')) {
    return {
      codigo: 'CA',
      nombre: areaNombre?.trim() || 'Consejo Asesor',
      badgeClase: 'bg-indigo-50 text-indigo-800 border-indigo-300',
      descripcion: 'Consejo Asesor (Art. 29.b y 30 Ley 30512) — Órgano consultivo del PEI y documentos de gestión.',
    };
  }

  // Si coincide con Centro de Idiomas
  if (normalizado === AREA_ID_CI || normalizado === 'ci' || areaNombre?.toLowerCase().includes('idioma')) {
    return {
      codigo: 'CI',
      nombre: areaNombre?.trim() || 'Centro de Idiomas',
      badgeClase: 'bg-emerald-50 text-emerald-800 border-emerald-300',
      descripcion: 'Centro de Idiomas (CI) — Evaluación de suficiencia de lenguas extranjeras y certificación.',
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
