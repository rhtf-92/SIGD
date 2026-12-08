export type RolCanonica =
  | 'SUPERADMINISTRADOR'
  | 'ADMINISTRADOR'
  | 'CIUDADANO'
  | 'DIRECTOR'
  | 'ESPECIALISTA'
  | 'MESA_PARTES'
  | 'SECRETARIO'
  | 'TESORERIA';

export interface NavItem {
  etiqueta: string;
  ruta: string;
}

/**
 * Destino canónico tras autenticación exitosa por rol.
 */
export const DESTINO_POR_ROL: Record<RolCanonica, string> = {
  SUPERADMINISTRADOR: '/administracion',
  CIUDADANO: '/mesa-partes',
  MESA_PARTES: '/tramite/ventanilla-presencial',
  ESPECIALISTA: '/expedientes',
  SECRETARIO: '/expedientes',
  DIRECTOR: '/reportes/dashboard',
  ADMINISTRADOR: '/administracion',
  TESORERIA: '/tesoreria',
};

export const ROLES_INSTITUCIONALES: readonly RolCanonica[] = [
  'SUPERADMINISTRADOR', 'MESA_PARTES', 'ESPECIALISTA', 'SECRETARIO', 'DIRECTOR', 'ADMINISTRADOR', 'TESORERIA',
];

/** Roles autorizados por backend RutaDoc para operar la Bandeja de Expedientes (/expedientes). */
export const ROLES_BANDEJA_EXPEDIENTES: readonly RolCanonica[] = [
  'SUPERADMINISTRADOR', 'ADMINISTRADOR', 'DIRECTOR', 'SECRETARIO', 'ESPECIALISTA', 'MESA_PARTES',
];

export const ROLES_VENTANILLA: readonly RolCanonica[] = ROLES_INSTITUCIONALES;
export const ROLES_REPORTES: readonly RolCanonica[] = ['DIRECTOR', 'ADMINISTRADOR', 'SUPERADMINISTRADOR'];
export const ROLES_ADMIN: readonly RolCanonica[] = ['ADMINISTRADOR', 'SUPERADMINISTRADOR'];
export const ROLES_SUPERADMIN: readonly RolCanonica[] = ['SUPERADMINISTRADOR'];
export const ROLES_CIUDADANO: readonly RolCanonica[] = ['CIUDADANO'];
export const ROLES_TESORERIA: readonly RolCanonica[] = ['TESORERIA'];

export const RUTAS_PERSONALES_CIUDADANO = [
  '/mi-perfil',
  '/mis-expedientes',
  '/casilla',
  '/casilla-electronica',
] as const;

export function normalizarRuta(pathname: string): string {
  if (!pathname) return '/';
  const sinQuery = pathname.split('?')[0].split('#')[0];
  const normalizada = sinQuery.replace(/\/+$/, '');
  return normalizada.length === 0 ? '/' : normalizada;
}

export function esRutaPersonalCiudadano(pathname: string): boolean {
  const ruta = normalizarRuta(pathname);
  return (
    ruta === '/mi-perfil' ||
    ruta === '/mis-expedientes' || ruta.startsWith('/mis-expedientes/') ||
    ruta === '/casilla' || ruta.startsWith('/casilla/') ||
    ruta === '/casilla-electronica' || ruta.startsWith('/casilla-electronica/')
  );
}

/** Las rutas privadas comparten estas reglas con AppRouter y el redirect de login. */
export function rolesPermitidosParaRuta(pathname: string): readonly RolCanonica[] | null {
  const ruta = normalizarRuta(pathname);
  if (ruta === '/tramite/ventanilla-presencial' || ruta === '/ventanilla') return ROLES_VENTANILLA;
  if (
    esRutaPersonalCiudadano(ruta) ||
    ruta === '/tramite' ||
    ruta === '/tramite/nuevo' ||
    ruta === '/tramite/mesa-partes-virtual'
  ) {
    return ROLES_CIUDADANO;
  }
  if (ruta === '/expedientes') return ROLES_BANDEJA_EXPEDIENTES;
  if (ruta === '/bandeja-comercial') return ROLES_INSTITUCIONALES;
  if (ruta === '/entregas-presenciales') return ROLES_BANDEJA_EXPEDIENTES;
  if (ruta.startsWith('/expedientes/')) return ROLES_INSTITUCIONALES;
  if (
    ruta === '/documentos/memorandos' ||
    ruta.startsWith('/documentos/memorandos/') ||
    ruta === '/documentos/institucionales' ||
    ruta.startsWith('/documentos/institucionales/') ||
    ruta === '/requerimientos-internos' ||
    ruta.startsWith('/requerimientos-internos/')
  ) {
    return ROLES_INSTITUCIONALES;
  }
  if (ruta === '/tesoreria' || ruta.startsWith('/tesoreria/')) return ROLES_TESORERIA;
  if (ruta === '/reportes' || ruta.startsWith('/reportes/')) return ROLES_REPORTES;
  if (
    ruta === '/administracion' ||
    ruta.startsWith('/administracion/') ||
    ruta === '/admin' ||
    ruta === '/calendarizacion-institucional' ||
    ruta === '/institucional/calendarizacion'
  ) {
    return ROLES_ADMIN;
  }
  return null;
}

export type ContextoOperativo = 'PERSONAL' | 'INSTITUCIONAL';

export interface AccesoRouteOptions {
  contexto?: ContextoOperativo;
  perfiles?: string[];
  permisos?: string[];
}

export function canAccessRoute(
  rol: RolCanonica,
  pathname: string,
  contextoOrOptions?: ContextoOperativo | AccesoRouteOptions,
  perfilesLegacy?: string[]
): boolean {
  const ruta = normalizarRuta(pathname);

  const options: AccesoRouteOptions =
    typeof contextoOrOptions === 'object' && contextoOrOptions !== null
      ? contextoOrOptions
      : {
          contexto: contextoOrOptions,
          perfiles: perfilesLegacy,
        };

  const { contexto, perfiles } = options;

  // 1. Si se evalúa explícitamente bajo contexto PERSONAL (Regla 8 y 9 Fase 5H)
  if (contexto === 'PERSONAL') {
    // Permite rutas públicas y personales ciudadanas
    if (
      esRutaPersonalCiudadano(ruta) ||
      ruta === '/tramite' ||
      ruta === '/tramite/nuevo' ||
      ruta === '/tramite/mesa-partes-virtual' ||
      ruta === '/mesa-partes' ||
      ruta === '/' ||
      ruta === '/tupa' ||
      ruta === '/consulta' ||
      ruta.startsWith('/consulta/') ||
      ruta === '/consulta-comercial' ||
      ruta.startsWith('/consulta-comercial/') ||
      ruta === '/validador-cvd' ||
      ruta.startsWith('/entrega-segura/') ||
      ruta === '/flujo-validez-legal' ||
      ruta === '/solicitud-acceso-tupa' ||
      ruta === '/login' ||
      ruta === '/registro' ||
      ruta === '/acceso-denegado'
    ) {
      return true;
    }
    // Bloqueo estricto de cualquier módulo institucional en contexto PERSONAL
    return false;
  }

  // 2. Si se evalúa explícitamente bajo contexto INSTITUCIONAL (Regla 10 Fase 5H)
  if (contexto === 'INSTITUCIONAL') {
    // Excluido de la creación ciudadana en /tramite
    if (ruta === '/tramite' || ruta === '/tramite/nuevo' || ruta === '/tramite/mesa-partes-virtual') {
      return false;
    }
    // Aislamiento estricto de vistas personales ciudadanas (debe cambiar a PERSONAL)
    if (esRutaPersonalCiudadano(ruta)) {
      return false;
    }

    // Regla PM-5H-21 / PM-5H-22: Módulo de Tesorería requiere capacidad explícita
    if (ruta === '/tesoreria' || ruta.startsWith('/tesoreria/')) {
      if (perfiles?.includes('GESTOR_TESORERIA')) return true;
      return rol === 'TESORERIA';
    }

    if (rol === 'ADMINISTRADOR' || rol === 'SUPERADMINISTRADOR') {
      return true;
    }
    const permitidos = rolesPermitidosParaRuta(ruta);
    if (permitidos === null) return true;
    return permitidos.includes(rol);
  }

  // 3. Fallback canónico sin contexto explícito (compatibilidad total)
  // Aislamiento estricto de vistas personales ciudadanas
  if (esRutaPersonalCiudadano(ruta)) {
    return rol === 'CIUDADANO';
  }

  // Módulo de Tesorería en fallback: requiere GESTOR_TESORERIA o rol TESORERIA
  if (ruta === '/tesoreria' || ruta.startsWith('/tesoreria/')) {
    if (perfiles?.includes('GESTOR_TESORERIA')) return true;
    return rol === 'TESORERIA';
  }

  // ADMINISTRADOR / SUPERADMINISTRADOR: roles institucionales superiores técnicos
  if (rol === 'ADMINISTRADOR' || rol === 'SUPERADMINISTRADOR') {
    if (ruta === '/tramite' || ruta === '/tramite/nuevo' || ruta === '/tramite/mesa-partes-virtual') {
      return false;
    }
    return true;
  }

  // Demás roles: verificar lista canónica de permitidos
  const permitidos = rolesPermitidosParaRuta(ruta);
  if (permitidos === null) return true;
  return permitidos.includes(rol);
}

/**
 * Menú de navegación pública para usuarios no autenticados (Diseño Aprobado SIGD).
 */
export const NAV_ITEMS_PUBLICOS: readonly NavItem[] = [
  { etiqueta: 'Inicio', ruta: '/' },
  { etiqueta: 'Trámites', ruta: '/mesa-partes' },
  { etiqueta: 'Consultar CUT', ruta: '/consulta' },
  { etiqueta: 'Ayuda', ruta: '/transparencia/normativa' },
  { etiqueta: 'Ingresar', ruta: '/login' },
];

/**
 * Menú de navegación segmentado por cada rol canónico autenticado.
 */
export const NAV_ITEMS_POR_ROL: Record<RolCanonica, readonly NavItem[]> = {
  SUPERADMINISTRADOR: [
    { etiqueta: 'Inicio', ruta: '/' },
    { etiqueta: 'Panel de Administración', ruta: '/administracion' },
    { etiqueta: 'Directorio de Usuarios', ruta: '/administracion/usuarios' },
    { etiqueta: 'Roles y Permisos', ruta: '/administracion/roles-permisos' },
    { etiqueta: 'Auditoría Técnica', ruta: '/administracion/auditoria' },
    { etiqueta: 'Gestión TUPA', ruta: '/administracion/tupa' },
    { etiqueta: 'Tablas Maestras', ruta: '/administracion/tablas-maestras' },
    { etiqueta: 'Calendario Laboral', ruta: '/calendarizacion-institucional' },
    { etiqueta: 'Reportes Directivos', ruta: '/reportes/dashboard' },
    { etiqueta: 'Catálogo TUPA', ruta: '/tupa' },
  ],
  CIUDADANO: [
    { etiqueta: 'Inicio', ruta: '/' },
    { etiqueta: 'Nuevo Trámite', ruta: '/mesa-partes' },
    { etiqueta: 'Mis Expedientes', ruta: '/mis-expedientes' },
    { etiqueta: 'Casilla Electrónica', ruta: '/casilla' },
    { etiqueta: 'Consulta CUT', ruta: '/consulta' },
  ],
  MESA_PARTES: [
    { etiqueta: 'Inicio', ruta: '/' },
    { etiqueta: 'Ventanilla Presencial', ruta: '/tramite/ventanilla-presencial' },
    { etiqueta: 'Entregas Presenciales', ruta: '/entregas-presenciales' },
    { etiqueta: 'Bandeja de Expedientes', ruta: '/expedientes' },
    { etiqueta: 'Catálogo TUPA', ruta: '/tupa' },
    { etiqueta: 'Consulta CUT', ruta: '/consulta' },
  ],
  ESPECIALISTA: [
    { etiqueta: 'Inicio', ruta: '/' },
    { etiqueta: 'Bandeja de Expedientes', ruta: '/expedientes' },
    { etiqueta: 'Documentos Institucionales', ruta: '/documentos/institucionales' },
    { etiqueta: 'Requerimientos Internos', ruta: '/requerimientos-internos' },
    { etiqueta: 'Catálogo TUPA', ruta: '/tupa' },
    { etiqueta: 'Consulta CUT', ruta: '/consulta' },
  ],
  SECRETARIO: [
    { etiqueta: 'Inicio', ruta: '/' },
    { etiqueta: 'Bandeja de Expedientes', ruta: '/expedientes' },
    { etiqueta: 'Documentos Institucionales', ruta: '/documentos/institucionales' },
    { etiqueta: 'Requerimientos Internos', ruta: '/requerimientos-internos' },
    { etiqueta: 'Catálogo TUPA', ruta: '/tupa' },
    { etiqueta: 'Consulta CUT', ruta: '/consulta' },
  ],
  DIRECTOR: [
    { etiqueta: 'Inicio', ruta: '/' },
    { etiqueta: 'Reportes y Tableros', ruta: '/reportes/dashboard' },
    { etiqueta: 'Bandeja de Expedientes', ruta: '/expedientes' },
    { etiqueta: 'Documentos Institucionales', ruta: '/documentos/institucionales' },
    { etiqueta: 'Requerimientos Internos', ruta: '/requerimientos-internos' },
    { etiqueta: 'Catálogo TUPA', ruta: '/tupa' },
    { etiqueta: 'Validador CVD', ruta: '/validador-cvd' },
  ],
  ADMINISTRADOR: [
    { etiqueta: 'Inicio', ruta: '/' },
    { etiqueta: 'Administración', ruta: '/administracion' },
    { etiqueta: 'Bandeja de Expedientes', ruta: '/expedientes' },
    { etiqueta: 'Documentos Institucionales', ruta: '/documentos/institucionales' },
    { etiqueta: 'Requerimientos Internos', ruta: '/requerimientos-internos' },
    { etiqueta: 'Ventanilla Presencial', ruta: '/tramite/ventanilla-presencial' },
    { etiqueta: 'Reportes', ruta: '/reportes/dashboard' },
    { etiqueta: 'Calendario Laboral', ruta: '/calendarizacion-institucional' },
    { etiqueta: 'Catálogo TUPA', ruta: '/tupa' },
  ],
  TESORERIA: [
    { etiqueta: 'Inicio', ruta: '/' },
    { etiqueta: 'Módulo Tesorería', ruta: '/tesoreria' },
    { etiqueta: 'Catálogo TUPA', ruta: '/tupa' },
    { etiqueta: 'Consulta CUT', ruta: '/consulta' },
  ],
};

/**
 * Categorías de segmentación de módulos en la página principal.
 */
export type CategoriaModulo = 'PUBLICO' | 'CIUDADANO' | 'INSTITUCIONAL';

export interface ModuloHomeItem {
  id: string;
  titulo: string;
  subtitulo: string;
  descripcion: string;
  ruta: string;
  categoria: CategoriaModulo;
  badge: 'Público' | 'Requiere login' | 'Requiere rol institucional';
  ctaPublico: string;
  ctaAutenticado?: string;
  rolesPermitidos?: readonly RolCanonica[];
}

/**
 * 1. Módulos Públicos: Servicios abiertos a la ciudadanía sin login previo.
 */
export const MODULOS_HOME_PUBLICOS: readonly ModuloHomeItem[] = [
  {
    id: 'consulta-cut',
    titulo: 'Consulta Pública por CUT',
    subtitulo: 'Seguimiento 24x7',
    descripcion:
      'Consulta el estado procesal y trazabilidad de tu trámite en tiempo real sin requerir inicio de sesión.',
    ruta: '/consulta',
    categoria: 'PUBLICO',
    badge: 'Público',
    ctaPublico: 'Consultar trámite',
  },
  {
    id: 'registro-ciudadano',
    titulo: 'Registro Ciudadano',
    subtitulo: 'Registro de Usuario Externo',
    descripcion:
      'Registro de personas naturales y jurídicas con validación RENIEC / SUNAT y Ubigeo Ucayali.',
    ruta: '/registro',
    categoria: 'PUBLICO',
    badge: 'Público',
    ctaPublico: 'Registrar cuenta',
  },
  {
    id: 'validador-cvd',
    titulo: 'Validador CVD',
    subtitulo: 'Verificación de Autenticidad',
    descripcion:
      'Valida la autenticidad e integridad de documentos firmados digitalmente mediante el Código de Verificación.',
    ruta: '/validador-cvd',
    categoria: 'PUBLICO',
    badge: 'Público',
    ctaPublico: 'Verificar documento',
  },
  {
    id: 'flujo-validez-legal',
    titulo: 'Flujo y Validez Legal',
    subtitulo: 'Firma Digital e Integridad',
    descripcion:
      'Demostración técnica del flujo de firma digital e integridad criptográfica.',
    ruta: '/flujo-validez-legal',
    categoria: 'PUBLICO',
    badge: 'Público',
    ctaPublico: 'Ver flujo y validez',
  },
  {
    id: 'iniciar-sesion',
    titulo: 'Iniciar Sesión',
    subtitulo: 'Acceso Institucional y Ciudadano',
    descripcion:
      'Ingreso al sistema SIGD con credenciales y verificación de perfil asignado.',
    ruta: '/login',
    categoria: 'PUBLICO',
    badge: 'Público',
    ctaPublico: 'Iniciar sesión',
  },
];

/**
 * 2. Módulos de Cuenta Ciudadana: Requieren autenticación con rol CIUDADANO.
 */
export const MODULOS_HOME_CIUDADANO: readonly ModuloHomeItem[] = [
  {
    id: 'mesa-partes-virtual',
    titulo: 'Mesa de Partes Virtual',
    subtitulo: 'ENT-M02 / TUPA',
    descripcion:
      'Presentación y radicación de trámites digitales, requisitos TUPA y anexos documentales.',
    ruta: '/tramite',
    categoria: 'CIUDADANO',
    badge: 'Requiere login',
    ctaPublico: 'Iniciar sesión para acceder',
    ctaAutenticado: 'Acceder a Mesa de Partes',
    rolesPermitidos: ['CIUDADANO'],
  },
  {
    id: 'mis-expedientes',
    titulo: 'Mis Expedientes',
    subtitulo: 'Portal Ciudadano',
    descripcion:
      'Consulta centralizada y seguimiento exclusivo de los trámites y expedientes de tu autoría.',
    ruta: '/mis-expedientes',
    categoria: 'CIUDADANO',
    badge: 'Requiere login',
    ctaPublico: 'Iniciar sesión para acceder',
    ctaAutenticado: 'Ver mis expedientes',
    rolesPermitidos: ['CIUDADANO'],
  },
  {
    id: 'casilla-electronica',
    titulo: 'Casilla Electrónica',
    subtitulo: 'ENT-M01-03',
    descripcion:
      'Consulta y recepción de notificaciones electrónicas institucionales con plena validez legal.',
    ruta: '/casilla',
    categoria: 'CIUDADANO',
    badge: 'Requiere login',
    ctaPublico: 'Iniciar sesión para acceder',
    ctaAutenticado: 'Abrir casilla electrónica',
    rolesPermitidos: ['CIUDADANO'],
  },
];

/**
 * 3. Módulos Institucionales: Requieren rol institucional asignado.
 */
export const MODULOS_HOME_INSTITUCIONAL: readonly ModuloHomeItem[] = [
  {
    id: 'bandeja-expedientes',
    titulo: 'Bandeja de Expedientes',
    subtitulo: 'ENT-M05 / Institucional',
    descripcion:
      'Gestiona y consulta el estado, trazabilidad, providencias y foliado de expedientes institucionales.',
    ruta: '/expedientes',
    categoria: 'INSTITUCIONAL',
    badge: 'Requiere rol institucional',
    ctaPublico: 'Acceso con rol asignado',
    ctaAutenticado: 'Ir a bandeja institucional',
    rolesPermitidos: [
      'MESA_PARTES',
      'ESPECIALISTA',
      'SECRETARIO',
      'DIRECTOR',
      'ADMINISTRADOR',
    ],
  },
  {
    id: 'ventanilla-presencial',
    titulo: 'Ventanilla Presencial',
    subtitulo: 'Mesa de Partes Física',
    descripcion:
      'Recepción física de documentos en ventanilla y emisión de ticket térmico correlativo.',
    ruta: '/tramite/ventanilla-presencial',
    categoria: 'INSTITUCIONAL',
    badge: 'Requiere rol institucional',
    ctaPublico: 'Acceso con rol asignado',
    ctaAutenticado: 'Abrir ventanilla presencial',
    rolesPermitidos: ROLES_VENTANILLA,
  },
  {
    id: 'panel-administracion',
    titulo: 'Panel de Administración',
    subtitulo: 'ENT-M05-01 / RBAC',
    descripcion:
      'Gestión de usuarios, roles, permisos, auditoría, tablas maestras y calendario laboral.',
    ruta: '/administracion',
    categoria: 'INSTITUCIONAL',
    badge: 'Requiere rol institucional',
    ctaPublico: 'Acceso con rol asignado',
    ctaAutenticado: 'Ingresar a administración',
    rolesPermitidos: ['ADMINISTRADOR', 'SUPERADMINISTRADOR'],
  },
  {
    id: 'reportes-tableros',
    titulo: 'Reportes y Tableros',
    subtitulo: '06_reportes-tablero-control',
    descripcion:
      'Consulta indicadores ejecutivos, tendencias, distribución de expedientes y cuellos de botella.',
    ruta: '/reportes/dashboard',
    categoria: 'INSTITUCIONAL',
    badge: 'Requiere rol institucional',
    ctaPublico: 'Acceso con rol asignado',
    ctaAutenticado: 'Ver tablero directivo',
    rolesPermitidos: ['DIRECTOR', 'ADMINISTRADOR', 'SUPERADMINISTRADOR'],
  },
];
