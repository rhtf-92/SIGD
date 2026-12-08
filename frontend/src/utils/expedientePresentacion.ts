const etiquetas: Readonly<Record<string, string>> = {
  IESTP_SUIZA: "IESTP Suiza",
  SECRETARIA_ACADEMICA: "Secretaría Académica",
  UNIDAD_ACADEMICA: "Unidad Académica",
  DIRECCION_GENERAL: "Dirección General",
  MESA_DE_PARTES: "Mesa de Partes",
  ARCHIVO_CENTRAL: "Archivo Central",
  MATRICULA_Y_ACTAS: "Matrícula y Actas",
  PRACTICAS_PREPROFESIONALES: "Prácticas Preprofesionales",
  CONVALIDACIONES: "Convalidaciones",
  TITULACION_PROFESIONAL: "Titulación Profesional",
  RESOLUCION_DIRECTORAL: "Resolución directoral",
  MESA_DE_PARTES_VIRTUAL: "Mesa de Partes Virtual",
  MESA_VIRTUAL: "Mesa de Partes Virtual",
  VENTANILLA_PRESENCIAL: "Ventanilla presencial",
  MESA_PRESENCIAL: "Ventanilla presencial",
  RECOJO_PRESENCIAL: "Recojo presencial con ticket",
  DIGITAL_EMAIL: "Entrega digital por correo",
  CASILLA_CUENTA: "Casilla Electrónica SIGD",
  MUY_URGENTE: "Muy urgente",
  PROV: "Proveído",
  MEM: "Memorando",
  INF: "Informe",
  OFI: "Oficio",
  RES: "Resolución",
  CONST: "Constancia",
  CERT_ESTUDIOS: "Certificado de estudios",
  REGISTRADO: "Registrado",
  RECEPCIONADO: "Recepcionado",
  EN_CALIFICACION: "En calificación",
  EN_REVISION: "En revisión",
  OBSERVADO: "Observado",
  SUBSANADO: "Subsanado",
  DERIVADO: "Derivado",
  EN_FIRMA: "En firma",
  RESUELTO: "Resuelto",
  ARCHIVADO: "Archivado",
  BORRADOR: "Borrador",
  EMITIDO: "Emitido",
  PENDIENTE_FIRMA: "Pendiente de firma",
  FIRMADO: "Firmado",
  ANULADO: "Anulado",
  CONFIRMADO: "Confirmado",
  PENDIENTE: "Pendiente",
  RECHAZADO: "Rechazado",
  REVISION_CONFORME: "Revisión conforme",
  APROBADO: "Aprobado",
  FINALIZADO: "Finalizado",
  PENDIENTE_VALIDACION_INSTITUCIONAL: "Pendiente de validación institucional",
};

export function etiquetaExpediente(valor: string): string {
  return etiquetas[valor] ?? valor.charAt(0).toLocaleUpperCase("es") + valor.slice(1).toLocaleLowerCase("es").replaceAll("_", " ");
}

const formatoCortoLima = new Intl.DateTimeFormat("es-PE", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  timeZone: "America/Lima",
});
const formatoLargoLima24 = new Intl.DateTimeFormat("es-PE", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "America/Lima",
});

/**
 * Formatea fechas civiles (YYYY-MM-DD sin desplazamiento UTC-5) o marcas ISO
 * de manera uniforme en hora oficial America/Lima (formato 24h consistente).
 */
export function formatearFechaLima(valor?: string | null, conHora = true): string {
  if (!valor) return "No disponible";
  const civil = /^(\d{4})-(\d{2})-(\d{2})$/.exec(valor.trim());
  if (civil) {
    const dtCivil = new Date(Date.UTC(Number(civil[1]), Number(civil[2]) - 1, Number(civil[3]), 17, 0, 0));
    return formatoCortoLima.format(dtCivil);
  }
  const fecha = new Date(valor);
  if (Number.isNaN(fecha.getTime())) return valor;
  return (conHora ? formatoLargoLima24 : formatoCortoLima).format(fecha);
}

const formatoFecha = new Intl.DateTimeFormat("es-PE", {
  day: "2-digit", month: "2-digit", year: "numeric", timeZone: "America/Lima",
});
const formatoFechaHora = new Intl.DateTimeFormat("es-PE", {
  day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
  hourCycle: "h23", timeZone: "America/Lima",
});

export function fechaExpediente(valor: string, conHora = false): string {
  const fecha = new Date(valor);
  return Number.isNaN(fecha.getTime()) ? "Fecha no disponible" : (conHora ? formatoFechaHora : formatoFecha).format(fecha);
}

/**
 * Formato legible local para fechas institucionales del ciudadano:
 * "28 oct 2026 · 08:00" en huso horario America/Lima.
 * Preserva el timestamp original inalterado en almacenamiento.
 */
export function formatearFechaHoraLegible(valor: string): string {
  if (!valor) return '';
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) return valor;
  try {
    const formatter = new Intl.DateTimeFormat('es-PE', {
      timeZone: 'America/Lima',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const parts = formatter.formatToParts(d);
    const day = parts.find((p) => p.type === 'day')?.value ?? '';
    const month = (parts.find((p) => p.type === 'month')?.value ?? '').replace('.', '').toLowerCase();
    const year = parts.find((p) => p.type === 'year')?.value ?? '';
    const hour = parts.find((p) => p.type === 'hour')?.value ?? '';
    const minute = parts.find((p) => p.type === 'minute')?.value ?? '';
    return `${day} ${month} ${year} · ${hour}:${minute}`;
  } catch {
    return valor;
  }
}

/** Referencia visual en días calendario; no reemplaza el cómputo oficial de SLA. */
export function plazoExpediente(limite: string, ahora = Date.now()): string {
  const diferencia = new Date(limite).getTime() - ahora;
  if (!Number.isFinite(diferencia)) return "Plazo no disponible";
  if (diferencia < 0) {
    const dias = Math.ceil(-diferencia / 86_400_000);
    return `Vencido hace ${dias} ${dias === 1 ? "día" : "días"}`;
  }
  const dias = Math.ceil(diferencia / 86_400_000);
  return dias === 0 ? "Vence ahora" : `${dias} ${dias === 1 ? "día restante" : "días restantes"}`;
}
