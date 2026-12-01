import { normalizarTexto } from "./normalizarTexto";

export type RolAsistente =
  | "ANONIMO"
  | "CIUDADANO"
  | "MESA_PARTES"
  | "TESORERO"
  | "SECRETARIO"
  | "ESPECIALISTA"
  | "DIRECTOR"
  | "ADMINISTRADOR";

export interface AccionRapidaAsistente {
  id: string;
  label: string;
  ruta?: string;
  consulta?: string;
}

export interface PerfilAsistenteRol {
  rol: RolAsistente;
  etiquetaRol: string;
  subtitulo: string;
  avisoLegal: string;
  bienvenida: (nombre?: string) => string;
  sugerenciasIniciales: string[];
  accionesRapidas: AccionRapidaAsistente[];
}

export interface SugerenciaContextual {
  texto: string;
  consulta?: string;
  ruta?: string;
  etiquetaAccion?: string;
}

export interface GuiaOperativaRol {
  mensaje: string;
  acciones: { label: string; ruta: string }[];
}

const ROLES_VALIDOS: ReadonlySet<RolAsistente> = new Set([
  "ANONIMO",
  "CIUDADANO",
  "MESA_PARTES",
  "TESORERO",
  "SECRETARIO",
  "ESPECIALISTA",
  "DIRECTOR",
  "ADMINISTRADOR",
]);

const ROLES_INTERNOS: ReadonlySet<RolAsistente> = new Set([
  "MESA_PARTES",
  "SECRETARIO",
  "ESPECIALISTA",
  "DIRECTOR",
  "ADMINISTRADOR",
]);

const ROLES_FIRMA_DNIE: ReadonlySet<RolAsistente> = new Set([
  "ADMINISTRADOR",
  "DIRECTOR",
  "SECRETARIO",
  "ESPECIALISTA",
]);

const ROLES_GESTION_REPORTES: ReadonlySet<RolAsistente> = new Set([
  "ADMINISTRADOR",
  "DIRECTOR",
]);

const ROLES_CAJA_TESORERIA: ReadonlySet<RolAsistente> = new Set([
  "ADMINISTRADOR",
  "TESORERO",
]);

function primerNombre(nombre?: string): string {
  const limpio = (nombre ?? "").trim();
  if (!limpio) return "";
  return limpio.split(/\s+/)[0] ?? "";
}

function saludoConNombre(nombre: string | undefined, cuerpo: string): string {
  const primero = primerNombre(nombre);
  return primero ? `Hola, ${primero}. ${cuerpo}` : `Hola. ${cuerpo}`;
}

export function resolverRolAsistente(rolUsuario?: string | null): RolAsistente {
  const normalizado = (rolUsuario ?? "").trim().toUpperCase() as RolAsistente;
  return ROLES_VALIDOS.has(normalizado) ? normalizado : "ANONIMO";
}

const PERFILES_POR_ROL: Record<RolAsistente, PerfilAsistenteRol> = {
  ANONIMO: {
    rol: "ANONIMO",
    etiquetaRol: "Visitante",
    subtitulo: "Orientación ciudadana, TUPA y consultas públicas",
    avisoLegal:
      "Orientación informativa para público general. Para iniciar trámites con identidad digital y recibir resoluciones, inicia sesión o regístrate.",
    bienvenida: () =>
      "Hola, soy el Asistente Virtual del IESTP Suiza. Puedo ayudarte a consultar requisitos y costos del TUPA, seguir un expediente por su código CUT, validar un CVD o iniciar un trámite en Mesa de Partes Virtual.",
    sugerenciasIniciales: [
      "¿Cuánto cuesta un certificado de estudios?",
      "¿Cómo inicio un trámite virtual?",
      "¿Cómo consulto mi expediente por CUT?",
      "¿Cómo valido un documento con CVD?",
    ],
    accionesRapidas: [
      { id: "tupa", label: "Ver TUPA vigente", ruta: "/tupa" },
      { id: "mpv", label: "Mesa de Partes Virtual", ruta: "/tramite/mesa-partes-virtual" },
      { id: "cut", label: "Consultar CUT", ruta: "/consulta" },
      { id: "cvd", label: "Validar CVD", ruta: "/validador-cvd" },
      { id: "login", label: "Iniciar sesión", ruta: "/login" },
    ],
  },
  CIUDADANO: {
    rol: "CIUDADANO",
    etiquetaRol: "Ciudadano / Estudiante",
    subtitulo: "Tus trámites, casilla electrónica y seguimiento CUT",
    avisoLegal:
      "Las respuestas orientan sobre tus trámites y notificaciones en el SIGD. La resolución formal siempre se emite en tu Casilla Electrónica.",
    bienvenida: (nombre) =>
      saludoConNombre(
        nombre,
        "Estoy listo para ayudarte con tus trámites. Puedes revisar tu Casilla Electrónica, consultar tasas TUPA, iniciar una solicitud virtual o verificar tus documentos con CVD.",
      ),
    sugerenciasIniciales: [
      "Abrir mi Casilla Electrónica",
      "¿Cómo inicio un nuevo trámite virtual?",
      "¿Cuánto cuesta duplicado de título?",
      "¿Cómo consulto el estado de mi expediente?",
    ],
    accionesRapidas: [
      { id: "casilla", label: "Mi Casilla Electrónica", ruta: "/casilla" },
      { id: "mpv", label: "Nuevo trámite virtual", ruta: "/tramite/mesa-partes-virtual" },
      { id: "cut", label: "Seguir mi CUT", ruta: "/consulta" },
      { id: "tupa", label: "Consultar TUPA", ruta: "/tupa" },
    ],
  },
  MESA_PARTES: {
    rol: "MESA_PARTES",
    etiquetaRol: "Mesa de Partes",
    subtitulo: "Recepción presencial, CUT y derivación",
    avisoLegal:
      "Modo operativo de Mesa de Partes. Verifica identidad y requisitos TUPA; la validación de cobros corresponde exclusivamente a Tesorería.",
    bienvenida: (nombre) =>
      saludoConNombre(
        nombre,
        "Estás en modo Mesa de Partes. Puedo guiarte rápidamente hacia Ventanilla Presencial, bandeja de expedientes, atención ciudadana o catálogo TUPA.",
      ),
    sugerenciasIniciales: [
      "¿Cómo registro un trámite en Ventanilla Presencial?",
      "Ir a bandeja de expedientes",
      "¿Quién valida los pagos en Caja?",
      "¿Cuánto cuesta una constancia de estudios?",
    ],
    accionesRapidas: [
      { id: "ventanilla", label: "Ventanilla Presencial", ruta: "/tramite/ventanilla-presencial" },
      { id: "expedientes", label: "Expedientes", ruta: "/expedientes" },
      { id: "atencion", label: "Atención ciudadana", ruta: "/administracion/atencion" },
      { id: "tupa", label: "TUPA vigente", ruta: "/tupa" },
    ],
  },
  TESORERO: {
    rol: "TESORERO",
    etiquetaRol: "Tesorero",
    subtitulo: "Caja, validación de pagos, medios y tarifas TUPA",
    avisoLegal:
      "Modo exclusivo de Tesorería. Todo comprobante validado, rechazado o medio configurado queda auditado en la bitácora financiera.",
    bienvenida: (nombre) =>
      saludoConNombre(
        nombre,
        "Estás en modo Tesorero. Puedes abrir Caja y Validación de Pagos, administrar medios de pago (Caja, Banco, Yape), ajustar tarifas o consultar órdenes por CUT.",
      ),
    sugerenciasIniciales: [
      "Abrir Caja y Validación de Pagos",
      "Configurar medios de pago y tarifas",
      "Abrir Portal de Tesorería",
      "Ver tarifas en TUPA vigente",
    ],
    accionesRapidas: [
      { id: "caja", label: "Caja y Pagos", ruta: "/administracion/tesoreria/caja" },
      { id: "config", label: "Configurar Tesorería", ruta: "/administracion/tesoreria" },
      { id: "portal", label: "Portal Tesorería", ruta: "/tesoreria" },
      { id: "tupa", label: "TUPA vigente", ruta: "/tupa" },
    ],
  },
  SECRETARIO: {
    rol: "SECRETARIO",
    etiquetaRol: "Secretario Académico",
    subtitulo: "Tramitación, emisión CVD y firma con DNIe",
    avisoLegal:
      "Modo Secretaría Académica. La emisión con valor legal requiere verificación documental y firma digital con certificado vigente.",
    bienvenida: (nombre) =>
      saludoConNombre(
        nombre,
        "Estás en modo Secretario Académico. Te ayudo a gestionar expedientes, emitir certificados con CVD, firmar documentos con DNIe o notificar por Casilla Electrónica.",
      ),
    sugerenciasIniciales: [
      "¿Cómo firmo un PDF con DNIe?",
      "Ir a emisión y gestión de CVD",
      "Abrir bandeja de expedientes",
      "¿Cómo verifico un documento oficial?",
    ],
    accionesRapidas: [
      { id: "expedientes", label: "Expedientes", ruta: "/expedientes" },
      { id: "dnie", label: "Firma con DNIe", ruta: "/administracion/firma-dnie" },
      { id: "cvd", label: "Emisión CVD", ruta: "/administracion/cvd" },
      { id: "casilla", label: "Casilla Electrónica", ruta: "/casilla" },
    ],
  },
  ESPECIALISTA: {
    rol: "ESPECIALISTA",
    etiquetaRol: "Especialista",
    subtitulo: "Evaluación técnica, dictámenes y firma DNIe",
    avisoLegal:
      "Modo Especialista. Revisa el historial del expediente y requisitos TUPA antes de emitir informe técnico o firma digital.",
    bienvenida: (nombre) =>
      saludoConNombre(
        nombre,
        "Estás en modo Especialista. Puedo llevarte directo a tus expedientes asignados, firma digital con DNIe, módulo CVD o normativa TUPA vigente.",
      ),
    sugerenciasIniciales: [
      "Ir a mi bandeja de expedientes",
      "¿Cómo uso el lector USB para firmar con DNIe?",
      "Ir al módulo de emisión CVD",
      "Buscar requisitos en el TUPA",
    ],
    accionesRapidas: [
      { id: "expedientes", label: "Expedientes", ruta: "/expedientes" },
      { id: "dnie", label: "Firma con DNIe", ruta: "/administracion/firma-dnie" },
      { id: "cvd", label: "Módulo CVD", ruta: "/administracion/cvd" },
      { id: "tupa", label: "TUPA vigente", ruta: "/tupa" },
    ],
  },
  DIRECTOR: {
    rol: "DIRECTOR",
    etiquetaRol: "Dirección General",
    subtitulo: "Supervisión gerencial, reportes, firma DNIe y administración",
    avisoLegal:
      "Modo Dirección. Puedes supervisar indicadores SLA, aprobar resoluciones con firma DNIe y auditar la trazabilidad institucional.",
    bienvenida: (nombre) =>
      saludoConNombre(
        nombre,
        "Estás en modo Dirección. Puedo abrir el panel gerencial y reportes, firma con DNIe, bandeja de expedientes o auditoría del sistema.",
      ),
    sugerenciasIniciales: [
      "Abrir Dashboard y Reportes SLA",
      "¿Cómo firmo resoluciones con DNIe?",
      "Ir al módulo de Auditoría",
      "Revisar bandeja de expedientes",
    ],
    accionesRapidas: [
      { id: "reportes", label: "Reportes y Dashboard", ruta: "/reportes/dashboard" },
      { id: "expedientes", label: "Expedientes", ruta: "/expedientes" },
      { id: "dnie", label: "Firma con DNIe", ruta: "/administracion/firma-dnie" },
      { id: "auditoria", label: "Auditoría", ruta: "/administracion/auditoria" },
    ],
  },
  ADMINISTRADOR: {
    rol: "ADMINISTRADOR",
    etiquetaRol: "Administrador SIGD",
    subtitulo: "Configuración integral, usuarios, TUPA, seguridad y auditoría",
    avisoLegal:
      "Modo Administrador. Los cambios en usuarios, roles, TUPA o tablas maestras quedan registrados en la bitácora de auditoría.",
    bienvenida: (nombre) =>
      saludoConNombre(
        nombre,
        "Estás en modo Administrador. Tengo accesos directos para gestión de usuarios, roles y permisos, catálogo TUPA, auditoría, seguridad y firma con DNIe.",
      ),
    sugerenciasIniciales: [
      "Gestionar usuarios y cuentas",
      "Configurar roles y permisos",
      "Administrar procedimientos TUPA",
      "Revisar auditoría y seguridad",
    ],
    accionesRapidas: [
      { id: "admin", label: "Panel Admin", ruta: "/administracion" },
      { id: "usuarios", label: "Usuarios", ruta: "/administracion/usuarios" },
      { id: "tupaGestion", label: "Gestión TUPA", ruta: "/tupa/gestion" },
      { id: "auditoria", label: "Auditoría", ruta: "/administracion/auditoria" },
      { id: "reportes", label: "Reportes", ruta: "/reportes/dashboard" },
    ],
  },
};

export function obtenerPerfilAsistente(rol: RolAsistente): PerfilAsistenteRol {
  return PERFILES_POR_ROL[rol];
}

export function obtenerSugerenciaContextual(
  pathname: string,
  rol: RolAsistente,
): SugerenciaContextual | null {
  const ruta = pathname.toLowerCase();

  if (ruta.startsWith("/expedientes")) {
    return {
      texto: ROLES_FIRMA_DNIE.has(rol)
        ? "Estás en Expedientes: abre 'Ver' para revisar adjuntos, derivar o emitir firma."
        : "Estás en Expedientes: puedes filtrar por código CUT o revisar pendientes de Mesa de Partes.",
      consulta: ROLES_FIRMA_DNIE.has(rol)
        ? "¿Cómo firmo un PDF con DNIe?"
        : "¿Cómo consulto el estado de un expediente?",
    };
  }

  if (ruta.startsWith("/casilla")) {
    return {
      texto:
        "En tu Casilla Electrónica recibes notificaciones oficiales, resoluciones y constancias con validez legal.",
      ruta: "/validador-cvd",
      etiquetaAccion: "Validar un CVD",
    };
  }

  if (ruta.startsWith("/tupa")) {
    return {
      texto:
        rol === "ADMINISTRADOR"
          ? "Puedes consultar el TUPA público o editar tasas y plazos desde Gestión TUPA."
          : "Escríbeme el trámite que buscas (ej. 'certificado de estudios' o 'título') y te muestro costos y requisitos.",
      ...(rol === "ADMINISTRADOR"
        ? { ruta: "/tupa/gestion", etiquetaAccion: "Ir a Gestión TUPA" }
        : { consulta: "¿Cuánto cuesta certificado de estudios?" }),
    };
  }

  if (ruta.startsWith("/tramite/mesa-partes-virtual")) {
    return {
      texto:
        "Antes de enviar tu solicitud en Mesa de Partes Virtual, verifica el código TUPA y los anexos PDF solicitados.",
      ruta: "/tupa",
      etiquetaAccion: "Consultar TUPA",
    };
  }

  if (ruta.startsWith("/administracion/firma-dnie") && ROLES_FIRMA_DNIE.has(rol)) {
    return {
      texto:
        "Para firmar con DNIe físico, asegúrate de tener abierto el Agente Local USB y tu PIN activo.",
      consulta: "¿Cómo firmo un PDF con DNIe?",
    };
  }

  if (ruta.startsWith("/validador-cvd")) {
    return {
      texto:
        "Ingresa el Código de Verificación Digital (CVD) impreso en el documento para comprobar su autenticidad.",
      ruta: "/flujo-validez-legal",
      etiquetaAccion: "Ver flujo de validez legal",
    };
  }

  if (ruta === "/login") {
    return {
      texto:
        "Si aún no tienes cuenta ciudadana, puedes registrarte en línea o consultar tu CUT sin iniciar sesión.",
      ruta: "/registro",
      etiquetaAccion: "Crear cuenta",
    };
  }

  return null;
}

function contieneAlguno(textoNormalizado: string, terminos: string[]): boolean {
  return terminos.some((termino) => textoNormalizado.includes(termino));
}

export function resolverIntencionOperativaPorRol(
  texto: string,
  rol: RolAsistente,
): GuiaOperativaRol | null {
  const q = normalizarTexto(texto);
  if (!q) return null;

  // 1. Firma digital / DNIe / lector USB
  if (contieneAlguno(q, ["dnie", "firma digital", "firmar", "lector usb", "pades", "agente local"])) {
    if (ROLES_FIRMA_DNIE.has(rol)) {
      return {
        mensaje:
          "Para firmar documentos con DNIe electrónico: 1) Conecta tu lector USB con el DNIe insertado, 2) Ejecuta `dnie-agent\\iniciar-agente-dnie.bat` en Windows, 3) Ingresa al módulo Firma con DNIe, selecciona el certificado e introduce tu PIN.",
        acciones: [
          { label: "Abrir Firma con DNIe", ruta: "/administracion/firma-dnie" },
          { label: "Flujo de validez legal", ruta: "/flujo-validez-legal" },
        ],
      };
    }
    return {
      mensaje:
        "La firma digital PAdES con DNIe es de uso interno para autoridades y especialistas autorizados. Como usuario externo puedes verificar la autenticidad de documentos firmados ingresando su código CVD.",
      acciones: [
        { label: "Validar documento con CVD", ruta: "/validador-cvd" },
        { label: "Ver flujo de validez legal", ruta: "/flujo-validez-legal" },
      ],
    };
  }

  // 2. Validador CVD / emisión CVD
  if (contieneAlguno(q, ["cvd", "validar documento", "verificar documento", "validez legal", "autenticidad"])) {
    const acciones = [
      { label: "Ir al Validador CVD", ruta: "/validador-cvd" },
      { label: "Ver flujo de validez legal", ruta: "/flujo-validez-legal" },
    ];
    if (ROLES_FIRMA_DNIE.has(rol) && contieneAlguno(q, ["emitir", "emision", "generar", "gestion"])) {
      acciones.unshift({ label: "Módulo de emisión CVD", ruta: "/administracion/cvd" });
    }
    return {
      mensaje: ROLES_FIRMA_DNIE.has(rol)
        ? "Puedes verificar cualquier documento en el Validador CVD público o emitir/administrar códigos CVD desde el módulo interno correspondiente."
        : "Puedes comprobar la autenticidad de cualquier constancia o resolución emitida por el IESTP Suiza en el Validador CVD usando el código impreso en el documento.",
      acciones,
    };
  }

  // 3. Administración de usuarios, roles, auditoría y seguridad
  if (
    contieneAlguno(q, [
      "usuario",
      "usuarios",
      "roles",
      "permisos",
      "auditoria",
      "seguridad",
      "tablas maestras",
      "calendario laboral",
      "gestion tupa",
      "administrar tupa",
    ])
  ) {
    if (rol === "ADMINISTRADOR") {
      return {
        mensaje:
          "Como Administrador tienes acceso completo al panel de configuración institucional: gestión de cuentas, matriz de roles y permisos, catálogo TUPA, tablas maestras, calendario laboral, seguridad y auditoría.",
        acciones: [
          { label: "Panel de Administración", ruta: "/administracion" },
          { label: "Gestión de Usuarios", ruta: "/administracion/usuarios" },
          { label: "Roles y Permisos", ruta: "/administracion/roles-permisos" },
          { label: "Auditoría", ruta: "/administracion/auditoria" },
          { label: "Gestión TUPA", ruta: "/tupa/gestion" },
        ],
      };
    }
    if (rol === "DIRECTOR") {
      return {
        mensaje:
          "Desde Dirección puedes acceder al Panel Administrativo, Auditoría, Seguridad, Tablas Maestras y Calendario Laboral. La edición de usuarios y permisos corresponde al rol Administrador.",
        acciones: [
          { label: "Panel de Administración", ruta: "/administracion" },
          { label: "Auditoría", ruta: "/administracion/auditoria" },
          { label: "Seguridad", ruta: "/administracion/seguridad" },
        ],
      };
    }
    return {
      mensaje:
        "Las herramientas de administración, usuarios, roles y auditoría están restringidas al personal directivo o administrador. Puedo ayudarte con tus trámites o consultas públicas.",
      acciones: [
        { label: "Consultar TUPA", ruta: "/tupa" },
        { label: "Consultar expediente CUT", ruta: "/consulta" },
      ],
    };
  }

  // 4. Reportes, dashboard, estadísticas SLA
  if (contieneAlguno(q, ["reporte", "reportes", "dashboard", "indicador", "estadistica", "sla"])) {
    if (ROLES_GESTION_REPORTES.has(rol)) {
      return {
        mensaje:
          "Puedes consultar métricas operativas, cumplimiento de plazos TUPA (SLA) y volúmenes de expedientes en el Dashboard de Reportes.",
        acciones: [
          { label: "Abrir Dashboard y Reportes", ruta: "/reportes/dashboard" },
          { label: "Panel de Administración", ruta: "/administracion" },
        ],
      };
    }
    return {
      mensaje:
        "El Dashboard gerencial y reportes SLA están habilitados únicamente para Dirección y Administración.",
      acciones: [
        ROLES_INTERNOS.has(rol)
          ? { label: "Ir a Expedientes", ruta: "/expedientes" }
          : { label: "Consultar mi expediente", ruta: "/consulta" },
      ],
    };
  }

  // 5. Caja / Tesorería / Pagos internos
  if (contieneAlguno(q, ["caja", "tesoreria", "recibo", "pago", "comprobante", "tasa"])) {
    if (ROLES_CAJA_TESORERIA.has(rol)) {
      const acciones = [
        { label: "Abrir Caja y Validación de Pagos", ruta: "/administracion/tesoreria/caja" },
        { label: "Configurar Medios de Pago y Tarifas", ruta: "/administracion/tesoreria" },
        { label: "Ver tasas en TUPA", ruta: "/tupa" },
      ];
      return {
        mensaje:
          "Tienes acceso completo al módulo de Tesorería para validar comprobantes en Caja, configurar medios de pago (Caja, Banco, Yape) y actualizar tarifas TUPA.",
        acciones,
      };
    }
    return {
      mensaje:
        "Puedes revisar los canales habilitados y registrar tu comprobante de pago por código CUT en Tesorería y Pagos, o consultar las tarifas en el catálogo TUPA.",
      acciones: [
        { label: "Ir a Tesorería y Pagos", ruta: "/tesoreria" },
        { label: "Ver tarifas en TUPA", ruta: "/tupa" },
        { label: "Mesa de Partes Virtual", ruta: "/tramite/mesa-partes-virtual" },
      ],
    };
  }

  // 6. Ventanilla presencial / Mesa de Partes Virtual / Nuevo trámite
  if (contieneAlguno(q, ["ventanilla", "mesa de partes", "iniciar tramite", "nuevo tramite", "solicitud", "presencial"])) {
    if (ROLES_INTERNOS.has(rol) && contieneAlguno(q, ["ventanilla", "presencial", "atencion"])) {
      return {
        mensaje:
          "Para registrar atenciones presenciales o derivar documentos recibidos en físico, ingresa a Ventanilla Presencial o al módulo de Atención Ciudadana.",
        acciones: [
          { label: "Ventanilla Presencial", ruta: "/tramite/ventanilla-presencial" },
          { label: "Atención Ciudadana", ruta: "/administracion/atencion" },
          { label: "Bandeja de Expedientes", ruta: "/expedientes" },
        ],
      };
    }
    return {
      mensaje:
        "Para iniciar un trámite en línea, revisa primero los requisitos en el TUPA y registra tu solicitud en Mesa de Partes Virtual para obtener tu Código Único de Trámite (CUT).",
      acciones: [
        { label: "Abrir Mesa de Partes Virtual", ruta: "/tramite/mesa-partes-virtual" },
        { label: "Consultar TUPA vigente", ruta: "/tupa" },
      ],
    };
  }

  // 7. Login / Ayuda general de acceso
  if (contieneAlguno(q, ["iniciar sesion", "login", "acceder", "mi cuenta", "contrasena"])) {
    if (rol === "ANONIMO") {
      return {
        mensaje:
          "Puedes iniciar sesión con tu cuenta institucional o ciudadana para revisar tu Casilla Electrónica y gestionar trámites.",
        acciones: [
          { label: "Ir a Iniciar Sesión", ruta: "/login" },
          { label: "Crear cuenta ciudadana", ruta: "/registro" },
        ],
      };
    }
    return {
      mensaje:
        "Ya tienes una sesión activa en el sistema. Si necesitas ver tus notificaciones oficiales, entra a tu Casilla Electrónica.",
      acciones: [{ label: "Mi Casilla Electrónica", ruta: "/casilla" }],
    };
  }

  return null;
}
