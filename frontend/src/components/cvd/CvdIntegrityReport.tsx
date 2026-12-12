import type { EstadoDocumentalPublico, ValidacionCVDResult } from "../../types/validadorCvd";

interface CvdIntegrityReportProps {
  resultado: ValidacionCVDResult;
}

function formatearFecha(valor: string | null | undefined): string {
  if (!valor) return "No registrada";
  const soloFecha = /^\d{4}-\d{2}-\d{2}$/.test(valor.trim());
  const d = new Date(soloFecha ? `${valor.trim()}T12:00:00-05:00` : valor);
  if (!Number.isFinite(d.getTime())) return valor;
  if (soloFecha) {
    return d.toLocaleDateString("es-PE", { timeZone: "America/Lima", dateStyle: "long" });
  }
  return d.toLocaleString("es-PE", { timeZone: "America/Lima" });
}

function descargaSegura(valor: string | undefined): string | null {
  if (!valor) return null;
  try {
    const url = new URL(valor);
    return url.protocol === "https:" || (url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname))
      ? url.href
      : null;
  } catch {
    return null;
  }
}

interface ResumenVisualEstado {
  borde: string;
  headerBg: string;
  badgeBg: string;
  badgeTexto: string;
  titulo: string;
  resumen: string;
}

function resolverResumenVisual(
  estado: EstadoDocumentalPublico | undefined,
  esValido: boolean,
  integridadComprometida: boolean,
): ResumenVisualEstado {
  if (integridadComprometida) {
    return {
      borde: "border-red-600",
      headerBg: "bg-red-700",
      badgeBg: "bg-red-100 text-red-900",
      badgeTexto: "Inconsistencia detectada",
      titulo: "No se pudo confirmar la integridad del documento",
      resumen: "El archivo registrado presenta una inconsistencia con la copia almacenada.",
    };
  }
  switch (estado) {
    case "EMITIDO_OFICIAL":
      return {
        borde: "border-emerald-700",
        headerBg: "bg-emerald-800",
        badgeBg: "bg-emerald-100 text-emerald-900",
        badgeTexto: "Documento oficial",
        titulo: "Documento oficial verificado",
        resumen: "El documento se encuentra registrado e íntegro en SIGD.",
      };
    case "FIRMADO_TECNICAMENTE_DEMO":
      return {
        borde: "border-amber-600",
        headerBg: "bg-amber-700",
        badgeBg: "bg-amber-100 text-amber-950",
        badgeTexto: "Demostración académica",
        titulo: "Documento de demostración académica",
        resumen: "Documento de demostración académica. Sin emisión oficial.",
      };
    case "DOCUMENTO_FISICO_DIGITALIZADO":
      return esValido
        ? {
            borde: "border-amber-600",
            headerBg: "bg-amber-700",
            badgeBg: "bg-amber-100 text-amber-950",
            badgeTexto: "Físico digitalizado en custodia",
            titulo: "Documento físico digitalizado en custodia SIGD",
            resumen:
              "Copia escaneada íntegra en custodia. Firmas manuscritas y sellos obran en el original físico; sin firma digital electrónica.",
          }
        : {
            borde: "border-slate-500",
            headerBg: "bg-slate-700",
            badgeBg: "bg-slate-100 text-slate-900",
            badgeTexto: "En revisión documental",
            titulo: "Documento físico digitalizado en revisión documental",
            resumen:
              "El documento físico digitalizado se encuentra registrado en SIGD y pendiente de conformidad de Secretaría Académica.",
          };
    case "PENDIENTE_DE_FIRMA":
      return {
        borde: "border-slate-500",
        headerBg: "bg-slate-700",
        badgeBg: "bg-slate-100 text-slate-900",
        badgeTexto: "Pendiente de firma",
        titulo: "Documento pendiente de firma digital",
        resumen: "El código está registrado, pero el documento aún no completa su firma.",
      };
    case "ANULADO":
      return {
        borde: "border-red-700",
        headerBg: "bg-red-800",
        badgeBg: "bg-red-100 text-red-900",
        badgeTexto: "Anulado",
        titulo: "Documento anulado",
        resumen: "Este documento fue anulado y no tiene vigencia.",
      };
    case "SUSTITUIDO":
      return {
        borde: "border-amber-600",
        headerBg: "bg-amber-700",
        badgeBg: "bg-amber-100 text-amber-950",
        badgeTexto: "Sustituido",
        titulo: "Documento sustituido",
        resumen: "Este documento fue reemplazado por una versión posterior.",
      };
    default:
      return esValido
        ? {
            borde: "border-emerald-700",
            headerBg: "bg-emerald-800",
            badgeBg: "bg-emerald-100 text-emerald-900",
            badgeTexto: "Verificado",
            titulo: "Documento verificado",
            resumen: "El documento coincide con el registro institucional.",
          }
        : {
            borde: "border-red-600",
            headerBg: "bg-red-700",
            badgeBg: "bg-red-100 text-red-900",
            badgeTexto: "No verificable",
            titulo: "Documento no verificable",
            resumen: "No se pudo confirmar la validez de este registro.",
          };
  }
}

function resumenFirmaNatural(
  estado: EstadoDocumentalPublico | undefined,
  cantidadFirmantes: number,
  hayDiscrepancia: boolean,
): string {
  if (estado === "ANULADO") return "Documento anulado sin vigencia.";
  if (estado === "SUSTITUIDO") return "Documento reemplazado por una versión posterior.";
  if (estado === "DOCUMENTO_FISICO_DIGITALIZADO") {
    return "Sin firma digital electrónica. Firmas manuscritas y sellos constan en el documento físico original escaneado.";
  }
  if (estado === "PENDIENTE_DE_FIRMA") {
    return cantidadFirmantes > 0
      ? `Firma en proceso (${cantidadFirmantes} registrada/s).`
      : "Pendiente de firma digital.";
  }
  if (estado === "EMITIDO_OFICIAL") {
    return `Firmado digitalmente (${cantidadFirmantes || 1} firma/s registrada/s).`;
  }
  if (hayDiscrepancia) {
    return "Firmado digitalmente en modo de demostración (sin emisión oficial por discrepancia de cuenta).";
  }
  return "Firmado digitalmente en modo de demostración académica (sin emisión oficial).";
}

function estadoIntegridadNatural(estado: string | undefined): {
  etiqueta: string;
  clase: string;
  descripcion: string;
} {
  switch (estado) {
    case "VERIFICADA_EN_CUSTODIA":
      return {
        etiqueta: "Documento íntegro",
        clase: "bg-emerald-100 text-emerald-900 border border-emerald-200",
        descripcion: "Conservado sin alteraciones en almacenamiento seguro.",
      };
    case "COMPROMETIDA":
      return {
        etiqueta: "Archivo alterado",
        clase: "bg-red-100 text-red-900 border border-red-200",
        descripcion: "El archivo almacenado no coincide con el registro original.",
      };
    case "PENDIENTE_DE_FIRMA":
      return {
        etiqueta: "Pendiente de firma",
        clase: "bg-slate-100 text-slate-800 border border-slate-200",
        descripcion: "Aún no cuenta con versión final firmada en almacenamiento seguro.",
      };
    default:
      return {
        etiqueta: "No disponible",
        clase: "bg-amber-100 text-amber-900 border border-amber-200",
        descripcion: "No fue posible comprobar el archivo en almacenamiento seguro en este momento.",
      };
  }
}

function limpiarEmisorNatural(valor: string | null | undefined): string | null {
  if (!valor) return null;
  if (/PKI/i.test(valor)) return "Certificado digital DNIe";
  return valor;
}

export default function CvdIntegrityReport({ resultado }: CvdIntegrityReportProps) {
  const esFisicoDigitalizado =
    resultado.origen === "FISICO_DIGITALIZADO" ||
    resultado.estadoDocumental === "DOCUMENTO_FISICO_DIGITALIZADO";
  const esDocuCore = resultado.origen === "DOCUCORE_INSTITUCIONAL" || esFisicoDigitalizado;
  const documento = esDocuCore ? resultado.documento : (resultado.esValido ? resultado.documento : null);
  const integridadComprometida = resultado.integridadCustodia?.estado === "COMPROMETIDA";
  const estilo = resolverResumenVisual(resultado.estadoDocumental, resultado.esValido, integridadComprometida);

  if (!documento) {
    return (
      <section
        role="alert"
        aria-live="assertive"
        className="overflow-hidden rounded-xl border border-red-300 bg-white shadow-sm"
      >
        <header className="bg-red-700 px-5 py-3.5 text-white">
          <h2 className="text-lg font-bold">Documento no verificable</h2>
          <p className="font-mono text-xs opacity-90">Código: {resultado.cvd}</p>
        </header>
        <div className="p-5 text-sm text-slate-700">
          No fue posible confirmar la autenticidad de este documento en el registro institucional.
        </div>
      </section>
    );
  }

  const urlDescarga = esDocuCore ? null : descargaSegura(documento.urlDescargaAutentica);
  const integridad = resultado.integridadCustodia;
  const integridadUi = estadoIntegridadNatural(integridad?.estado);
  const sha256Ref = integridad?.sha256Referencia ?? (documento.hashIntegridadSha256 || null);
  const hayDiscrepancia = documento.firmantes.some((f) => f.discrepanciaIdentidad);

  return (
    <section
      aria-live="polite"
      aria-label={`Resultado del código ${resultado.cvd}`}
      className={`overflow-hidden rounded-xl border ${estilo.borde} bg-white shadow-sm`}
    >
      <header className={`${estilo.headerBg} px-5 py-3.5 text-white`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold leading-snug">{estilo.titulo}</h2>
            <p className="text-xs text-white/90">{estilo.resumen}</p>
          </div>
          <div className="flex flex-col items-start gap-1 sm:items-end">
            <span className={`rounded-full px-3 py-0.5 text-xs font-bold ${estilo.badgeBg}`}>
              {estilo.badgeTexto}
            </span>
            <span className="font-mono text-xs text-white/90">{resultado.cvd}</span>
          </div>
        </div>
      </header>

      {resultado.esDemostracionAcademica && resultado.estadoDocumental !== "FIRMADO_TECNICAMENTE_DEMO" && (
        <div
          role="note"
          className="border-b border-amber-200 bg-amber-50 px-5 py-2.5 text-sm font-medium text-amber-950"
        >
          Documento de demostración académica. Sin emisión oficial.
        </div>
      )}

      <div className="grid gap-5 p-5 md:grid-cols-2">
        {/* Columna izquierda: Datos del documento */}
        <div className="space-y-3">
          <h3 className="border-b border-slate-100 pb-1.5 text-xs font-bold uppercase tracking-wide text-slate-500">
            Datos del documento
          </h3>
          <dl className="grid grid-cols-1 gap-x-4 gap-y-2.5 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs font-medium text-slate-500">Tipo de documento</dt>
              <dd className="font-semibold text-slate-900">
                {documento.tipoDocumento ?? documento.tipo ?? "Documento institucional"}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500">Número / Correlativo</dt>
              <dd className="font-mono text-sm font-semibold text-slate-900">
                {documento.correlativo ?? documento.numeroDocumento ?? "No asignado"}
              </dd>
            </div>
            {documento.referenciaDocumentoFisico && (
              <div>
                <dt className="text-xs font-medium text-slate-500">Referencia documento físico</dt>
                <dd className="font-mono text-sm font-medium text-slate-800">
                  {documento.referenciaDocumentoFisico}
                </dd>
              </div>
            )}
            <div>
              <dt className="text-xs font-medium text-slate-500">Fecha</dt>
              <dd className="text-slate-800">
                {formatearFecha(documento.fechaDocumento ?? documento.fechaEmision)}
              </dd>
            </div>
            {documento.dependenciaEmisora && (
              <div>
                <dt className="text-xs font-medium text-slate-500">Dependencia emisora</dt>
                <dd className="text-slate-800">{documento.dependenciaEmisora}</dd>
              </div>
            )}
            {!esDocuCore && documento.asunto && (
              <div className="sm:col-span-2">
                <dt className="text-xs font-medium text-slate-500">Asunto</dt>
                <dd className="text-slate-800">{documento.asunto}</dd>
              </div>
            )}
            <div className="sm:col-span-2">
              <dt className="text-xs font-medium text-slate-500">Estado de la firma</dt>
              <dd className="text-slate-800">
                {resumenFirmaNatural(resultado.estadoDocumental, documento.firmantes.length, hayDiscrepancia)}
              </dd>
            </div>
            {integridad && (
              <div className="sm:col-span-2">
                <dt className="text-xs font-medium text-slate-500">Integridad del documento</dt>
                <dd className="mt-1 flex flex-wrap items-center gap-2">
                  <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-bold ${integridadUi.clase}`}>
                    {integridadUi.etiqueta}
                  </span>
                  <span className="text-xs text-slate-600">{integridadUi.descripcion}</span>
                </dd>
              </div>
            )}
          </dl>
        </div>

        {/* Columna derecha: Información de la firma digital o custodia documental */}
        <div className="space-y-3">
          <h3 className="border-b border-slate-100 pb-1.5 text-xs font-bold uppercase tracking-wide text-slate-500">
            {esFisicoDigitalizado ? "Custodia y naturaleza del documento" : "Información de la firma digital"}
          </h3>
          {esFisicoDigitalizado ? (
            <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-950">
              <p className="font-semibold">
                Documento físico digitalizado (sin firma digital electrónica)
              </p>
              <p className="text-xs leading-relaxed text-amber-900">
                Este archivo PDF corresponde a la digitalización de un certificado físico firmado
                manuscritamente y sellado fuera de SIGD. La verificación comprueba únicamente la
                integridad de la copia custodiada en SIGD y no constituye validación criptográfica
                de las firmas manuscritas del original.
              </p>
            </div>
          ) : documento.firmantes.length > 0 ? (
            <ul className="space-y-2.5">
              {documento.firmantes.map((firmante, indice) => {
                const emisorLimpio = limpiarEmisorNatural(firmante.entidadCertificadora);
                return (
                  <li
                    key={indice}
                    className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-sm"
                  >
                    <p className="text-xs font-medium text-slate-500">Titular del certificado digital</p>
                    <p className="font-bold text-slate-900">
                      {firmante.titularCertificado ?? firmante.nombre}
                    </p>
                    <div className="mt-1.5 space-y-0.5 text-xs text-slate-600">
                      {firmante.cargo && <p>Cargo institucional: {firmante.cargo}</p>}
                      {firmante.cuentaInstitucional && (
                        <p>Cuenta registrada en SIGD: {firmante.cuentaInstitucional}</p>
                      )}
                      <p>Fecha de firma: {formatearFecha(firmante.fechaFirma)}</p>
                      {emisorLimpio && <p>Certificado: {emisorLimpio}</p>}
                    </div>
                    {firmante.discrepanciaIdentidad && (
                      <p
                        role="note"
                        className="mt-2.5 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900"
                      >
                        El nombre de la cuenta institucional registrada no coincide con el titular del
                        certificado digital. Por este motivo el documento no cuenta con emisión oficial.
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-3.5 text-sm text-slate-600">
              Este documento aún no registra firmas digitales completadas.
            </p>
          )}

          {!esFisicoDigitalizado && urlDescarga && (
            <a
              href={urlDescarga}
              target="_blank"
              rel="noopener noreferrer"
              referrerPolicy="no-referrer"
              className="inline-block rounded-lg border border-blue-200 bg-blue-50 px-4 py-2 text-sm font-semibold text-blue-800 hover:bg-blue-100"
            >
              Abrir copia certificada
            </a>
          )}
        </div>
      </div>

      {/* Sección técnica plegable, cerrada por defecto, sin exponer datos personales */}
      <div className="border-t border-slate-200 bg-slate-50 px-5 py-3">
        <details className="group text-xs text-slate-600">
          <summary className="cursor-pointer select-none font-semibold text-slate-700 hover:text-blue-800">
            Detalles técnicos
          </summary>
          <div className="mt-2.5 space-y-2 border-t border-slate-200 pt-2.5">
            <p>
              <span className="font-semibold text-slate-700">Estado registrado: </span>
              {resultado.estadoDocumental ?? resultado.estado ?? "No especificado"}
              {resultado.emisionOficial ? " · Emisión oficial activa" : " · Sin emisión oficial"}
            </p>
            {resultado.estadoFirmaDigital && (
              <p>
                <span className="font-semibold text-slate-700">Verificación técnica: </span>
                {resultado.estadoFirmaDigital}
              </p>
            )}
            {integridad?.detalle && (
              <p>
                <span className="font-semibold text-slate-700">Almacenamiento: </span>
                {integridad.detalle}
              </p>
            )}
            {sha256Ref && (
              <div>
                <span className="font-semibold text-slate-700">Huella SHA-256 registrada:</span>
                <p className="mt-0.5 break-all rounded bg-white px-2.5 py-1.5 font-mono text-[11px] text-slate-800">
                  {sha256Ref}
                </p>
              </div>
            )}
            <p className="text-[11px] text-slate-500">
              {resultado.mensajeSeguridad} Esta verificación no expone contenido interno, datos
              personales sensibles ni descarga pública de documentos internos.
            </p>
          </div>
        </details>
      </div>
    </section>
  );
}
