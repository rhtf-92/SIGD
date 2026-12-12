import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useNavigate } from "react-router-dom";

import { apiClient } from "../../api/client";
import type { EstadoRecurso } from "../../types/ccdArchivistica";
import type {
  ModalAccionProps,
  ResultadoDerivacion,
  SolicitudDerivacion,
  TipoDocumentoSustentoUI,
  UnidadDestino,
} from "../../types/expedienteActions";
import { normalizarMotivo, validarDerivacion } from "../../utils/expedienteActions";
import { useFormularioExpediente } from "../../hooks/useFormularioExpediente";
import AccionModal from "./AccionModal";

export interface DerivacionSugerida {
  areaId: string;
  proveido?: string;
}

export interface DerivacionModalProps extends ModalAccionProps<SolicitudDerivacion, ResultadoDerivacion> {
  unidades: EstadoRecurso<readonly UnidadDestino[]>;
  destinoSugerido?: DerivacionSugerida | null;
  onAbrirDigitalizacion?: () => void;
}

interface DocumentoSustentoDisponible {
  id: string;
  origen: "INSTITUCIONAL" | "FISICO_DIGITALIZADO";
  tipoCodigo: string;
  tipoNombre: string;
  correlativoONombre: string;
  asuntoOProcedencia: string;
  estado: string;
  areaEmisoraCodigo?: string;
  puedeVerPdf: boolean;
}

const TIPOS_EXCLUIDOS_SUSTENTO = new Set([
  "COMPROBANTE_PAGO",
  "ACUSE_RECEPCION",
  "FUT",
  "SUSTENTO_DEVOLUCION",
  "PAPELETA_ENTREGA",
  "REQUERIMIENTO_MATERIALES",
]);

function inferirTipoSustentoDesdeCodigo(codigo: string, origen: "INSTITUCIONAL" | "FISICO_DIGITALIZADO"): TipoDocumentoSustentoUI {
  if (origen === "FISICO_DIGITALIZADO") return "DOCUMENTO_DIGITALIZADO";
  const up = codigo.toUpperCase();
  if (up.startsWith("MEMORANDUM")) return "MEMORANDO";
  if (up.startsWith("INFORME")) return "INFORME";
  if (up.startsWith("OFICIO")) return "OFICIO";
  if (up === "DICTAMEN") return "DICTAMEN";
  if (up === "ACTA_CIERRE_ARCHIVO") return "DOCUMENTO_CIERRE";
  if (up === "ACTA") return "ACTA";
  if (up.startsWith("CONSTANCIA")) return "CONSTANCIA";
  if (up.startsWith("RESOLUCION")) return "RESOLUCION";
  if (up.startsWith("AUTORIZACION")) return "AUTORIZACION";
  if (up === "OBSERVACION_DOCUMENTAL") return "OBSERVACION";
  if (up === "SUBSANACION_DOCUMENTAL") return "SUBSANACION";
  return "PROVEIDO";
}

export default function DerivacionModal(props: DerivacionModalProps) {
  return props.open ? (
    <FormularioDerivacion
      key={`${props.expediente.id}-${props.destinoSugerido?.areaId ?? ""}`}
      {...props}
    />
  ) : null;
}

function FormularioDerivacion({
  expediente,
  unidades,
  accion,
  onClose,
  destinoSugerido,
  onAbrirDigitalizacion,
}: DerivacionModalProps) {
  const id = useId();
  const navigate = useNavigate();
  const [destino, setDestino] = useState(destinoSugerido?.areaId ?? "");
  const [proveido, setProveido] = useState(destinoSugerido?.proveido ?? "");
  const [modoSustento, setModoSustento] = useState<"DOCUMENTO_EXISTENTE" | "PROVEIDO_PERSISTIDO">("DOCUMENTO_EXISTENTE");
  const [documentoSustentoId, setDocumentoSustentoId] = useState("");
  const [tipoNuevoDoc, setTipoNuevoDoc] = useState<string>("MEMORANDUM");
  const [prioridad, setPrioridad] = useState<"NORMAL" | "URGENTE" | "MUY_URGENTE">("NORMAL");
  const [plazoDias, setPlazoDias] = useState<string>("");
  const [instrucciones, setInstrucciones] = useState("");
  const [documentosDisponibles, setDocumentosDisponibles] = useState<DocumentoSustentoDisponible[]>([]);
  const [cargandoDocs, setCargandoDocs] = useState(true);
  const [errorPdf, setErrorPdf] = useState("");
  const [errores, setErrores] = useState({ unidadDestinoId: "", proveido: "", sustento: "" });

  const idempotencyKeyRef = useRef<string>(
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `der-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );
  const destinoRef = useRef<HTMLSelectElement>(null);
  const proveidoRef = useRef<HTMLTextAreaElement>(null);
  const formulario = useFormularioExpediente(accion);
  const opciones = unidades.estado === "listo" ? unidades.datos : [];

  useEffect(() => {
    let activo = true;
    setCargandoDocs(true);
    Promise.all([
      apiClient
        .get<{
          documentos?: Array<{
            documentoId: string;
            tipoCodigo: string;
            tipoNombre: string;
            numeroOficial: string | null;
            asunto: string;
            estadoDocumento: string;
            areaEmisoraCodigo: string;
            esBorrador: boolean;
            accionesPermitidas?: { descargarPdf?: boolean };
          }>;
        }>(`/api/v1/docucore/expedientes/${encodeURIComponent(expediente.id)}/trazabilidad-documental`)
        .catch(() => ({ data: { documentos: [] } })),
      apiClient
        .get<{
          documentos?: Array<{
            documentoAdjuntoId: string;
            nombreArchivo: string;
            categoriaFisica: string;
            procedencia: string;
            estadoRevision: string;
          }>;
        }>(`/api/v1/docucore/expedientes/${encodeURIComponent(expediente.id)}/documentos-digitalizados`)
        .catch(() => ({ data: { documentos: [] } })),
    ])
      .then(([resInst, resDig]) => {
        if (!activo) return;
        const lista: DocumentoSustentoDisponible[] = [];
        for (const d of resInst.data.documentos ?? []) {
          const estadoUp = (d.estadoDocumento || "").toUpperCase();
          if (
            d.esBorrador ||
            !d.numeroOficial ||
            !["APROBADO", "EMITIDO", "EMITIDO_FIRMADO", "FIRMADO", "NOTIFICADO"].includes(estadoUp) ||
            TIPOS_EXCLUIDOS_SUSTENTO.has((d.tipoCodigo || "").toUpperCase())
          ) {
            continue;
          }
          lista.push({
            id: d.documentoId,
            origen: "INSTITUCIONAL",
            tipoCodigo: d.tipoCodigo,
            tipoNombre: d.tipoNombre,
            correlativoONombre: d.numeroOficial,
            asuntoOProcedencia: d.asunto,
            estado: d.estadoDocumento,
            areaEmisoraCodigo: d.areaEmisoraCodigo,
            puedeVerPdf: Boolean(d.accionesPermitidas?.descargarPdf),
          });
        }
        for (const dig of resDig.data.documentos ?? []) {
          if (dig.estadoRevision === "OBSERVADO") continue;
          lista.push({
            id: dig.documentoAdjuntoId,
            origen: "FISICO_DIGITALIZADO",
            tipoCodigo: dig.categoriaFisica,
            tipoNombre: `Físico digitalizado (${dig.categoriaFisica})`,
            correlativoONombre: dig.nombreArchivo,
            asuntoOProcedencia: `${dig.procedencia} · Estado: ${dig.estadoRevision}`,
            estado: dig.estadoRevision,
            puedeVerPdf: true,
          });
        }
        setDocumentosDisponibles(lista);
        if (lista.length > 0) {
          setDocumentoSustentoId((prev) => (prev && lista.some((x) => x.id === prev) ? prev : lista[0].id));
          setModoSustento("DOCUMENTO_EXISTENTE");
        } else {
          setModoSustento("PROVEIDO_PERSISTIDO");
        }
      })
      .finally(() => {
        if (activo) setCargandoDocs(false);
      });
    return () => {
      activo = false;
    };
  }, [expediente.id]);

  const docSeleccionado = documentosDisponibles.find((d) => d.id === documentoSustentoId) ?? null;

  async function previsualizarPdfDocumento(doc: DocumentoSustentoDisponible) {
    setErrorPdf("");
    try {
      if (doc.origen === "INSTITUCIONAL") {
        const res = await apiClient.get<Blob>(
          `/api/v1/docucore/documentos/${encodeURIComponent(doc.id)}/pdf`,
          { responseType: "blob" },
        );
        const url = URL.createObjectURL(new Blob([res.data], { type: "application/pdf" }));
        window.open(url, "_blank", "noopener,noreferrer");
        window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      } else {
        const res = await apiClient.get<{ downloadUrl: string }>(
          `/api/v1/storage/documentos/${encodeURIComponent(doc.id)}/download`,
        );
        window.open(res.data.downloadUrl, "_blank", "noopener,noreferrer");
      }
    } catch {
      setErrorPdf("No se pudo abrir la vista previa del PDF seleccionado.");
    }
  }

  function irAElaborarNuevoDocumento() {
    const returnUrl = new URLSearchParams({ abrirDerivacion: "1" });
    if (destino) returnUrl.set("destinoAreaId", destino);
    const qs = new URLSearchParams({
      contexto: "VINCULADO_TRAMITE",
      expedienteId: expediente.id,
      cut: expediente.codigo,
      tipoCodigo: tipoNuevoDoc,
      returnTo: `/expedientes/${encodeURIComponent(expediente.id)}?${returnUrl.toString()}`,
    });
    onClose();
    navigate(`/documentos/editor?${qs.toString()}`);
  }

  function cerrar() {
    if (!formulario.pending) {
      accion.restablecer();
      onClose();
    }
  }

  function enviar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (formulario.pending) return;
    const validacion = validarDerivacion(destino, proveido, expediente, opciones);
    let errorSustento = "";
    if (modoSustento === "DOCUMENTO_EXISTENTE" && !docSeleccionado) {
      errorSustento =
        "Debe seleccionar un documento real emitido/digitalizado del expediente, elaborar uno nuevo o generar un Proveído institucional persistido.";
    }
    setErrores({ ...validacion, sustento: errorSustento });
    if (validacion.unidadDestinoId) {
      destinoRef.current?.focus();
      return;
    }
    if (validacion.proveido) {
      proveidoRef.current?.focus();
      return;
    }
    if (errorSustento) return;

    const payload: SolicitudDerivacion = {
      expediente,
      unidadDestinoId: destino,
      proveido: normalizarMotivo(proveido),
      tipoDocumentoSustento:
        modoSustento === "PROVEIDO_PERSISTIDO"
          ? "PROVEIDO"
          : inferirTipoSustentoDesdeCodigo(docSeleccionado!.tipoCodigo, docSeleccionado!.origen),
      ...(modoSustento === "DOCUMENTO_EXISTENTE" && docSeleccionado
        ? {
            documentoSustentoId: docSeleccionado.id,
            numeroDocumentoSustento: docSeleccionado.correlativoONombre,
          }
        : {
            generarProveidoAutomatico: true,
          }),
      idempotencyKey: idempotencyKeyRef.current,
      ...(prioridad !== "NORMAL" ? { prioridad } : {}),
      ...(plazoDias ? { plazoDias: parseInt(plazoDias, 10) } : {}),
      ...(instrucciones.trim() ? { instrucciones: normalizarMotivo(instrucciones) } : {}),
    };

    void formulario.enviar(payload, () => {
      setDestino("");
      setProveido("");
      setPlazoDias("");
      setInstrucciones("");
      onClose();
    });
  }

  return (
    <AccionModal
      titulo="Derivar expediente con sustento documental"
      descripcion={`Expediente ${expediente.codigo}. Toda derivación entre áreas exige un documento real verificable o un proveído institucional persistido.`}
      pending={formulario.pending}
      onClose={cerrar}
    >
      <form noValidate onSubmit={enviar} className="space-y-3">
        <div className="m03-field">
          <label htmlFor={`${id}-destino`}>Unidad de destino (obligatoria)</label>
          <select
            id={`${id}-destino`}
            ref={destinoRef}
            data-foco-inicial
            className="input-sigd"
            value={destino}
            onChange={(event) => setDestino(event.target.value)}
            required
            disabled={formulario.pending || unidades.estado !== "listo"}
            aria-invalid={Boolean(errores.unidadDestinoId)}
            aria-describedby={errores.unidadDestinoId ? `${id}-destino-error` : undefined}
          >
            <option value="">Seleccione una unidad</option>
            {opciones.map((unidad) => (
              <option
                key={unidad.id}
                value={unidad.id}
                disabled={!unidad.habilitada || unidad.id === expediente.unidadOrigenId}
              >
                {unidad.nombre}
                {unidad.id === expediente.unidadOrigenId ? " (unidad de origen)" : ""}
              </option>
            ))}
          </select>
          {errores.unidadDestinoId ? (
            <p id={`${id}-destino-error`} className="m03-error">
              {errores.unidadDestinoId}
            </p>
          ) : null}
        </div>

        {/* Selector OBLIGATORIO de sustento documental real (Brecha 2) */}
        <fieldset className="rounded-xl border border-blue-200 bg-blue-50/40 p-3 space-y-2.5 text-xs">
          <legend className="px-1 font-bold text-blue-950">
            Sustento documental obligatorio (sin correlativos manuales ficticios)
          </legend>

          <div className="flex flex-wrap gap-3">
            <label className="inline-flex items-center gap-1.5 font-semibold text-slate-800 cursor-pointer">
              <input
                type="radio"
                name={`${id}-modo-sustento`}
                checked={modoSustento === "DOCUMENTO_EXISTENTE"}
                onChange={() => setModoSustento("DOCUMENTO_EXISTENTE")}
                disabled={formulario.pending}
              />
              A. Seleccionar documento emitido / escaneado ({documentosDisponibles.length})
            </label>
            <label className="inline-flex items-center gap-1.5 font-semibold text-slate-800 cursor-pointer">
              <input
                type="radio"
                name={`${id}-modo-sustento`}
                checked={modoSustento === "PROVEIDO_PERSISTIDO"}
                onChange={() => setModoSustento("PROVEIDO_PERSISTIDO")}
                disabled={formulario.pending}
              />
              Generar Proveído de Derivación persistido (con correlativo y PDF)
            </label>
          </div>

          {modoSustento === "DOCUMENTO_EXISTENTE" ? (
            cargandoDocs ? (
              <p className="text-slate-500">Consultando documentos emitidos y digitalizados del expediente…</p>
            ) : documentosDisponibles.length === 0 ? (
              <p className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-amber-900">
                Este expediente aún no tiene documentos emitidos o físicos digitalizados válidos para seleccionar. Puede elaborar uno nuevo, digitalizar un documento físico o generar un Proveído persistido.
              </p>
            ) : (
              <div className="space-y-2">
                <select
                  aria-label="Documento real de sustento"
                  className="input-sigd text-xs bg-white"
                  value={documentoSustentoId}
                  onChange={(e) => setDocumentoSustentoId(e.target.value)}
                  disabled={formulario.pending}
                >
                  <option value="">-- Seleccione un documento verificado del expediente --</option>
                  {documentosDisponibles.map((doc) => (
                    <option key={doc.id} value={doc.id}>
                      {doc.correlativoONombre} · {doc.tipoNombre} — {doc.asuntoOProcedencia.slice(0, 65)}
                    </option>
                  ))}
                </select>
                {docSeleccionado && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-2">
                    <div>
                      <span className="font-mono font-bold text-blue-900">{docSeleccionado.correlativoONombre}</span>
                      <span className="ml-2 text-slate-600">{docSeleccionado.tipoNombre}</span>
                      {docSeleccionado.origen === "FISICO_DIGITALIZADO" && (
                        <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                          Se enviará para revisión del receptor
                        </span>
                      )}
                    </div>
                    {docSeleccionado.puedeVerPdf && (
                      <button
                        type="button"
                        onClick={() => void previsualizarPdfDocumento(docSeleccionado)}
                        className="rounded border border-blue-300 bg-blue-50 px-2.5 py-1 text-[11px] font-bold text-blue-800 hover:bg-blue-100 cursor-pointer"
                      >
                        Ver PDF antes de enviar
                      </button>
                    )}
                  </div>
                )}
              </div>
            )
          ) : (
            <p className="rounded-lg border border-sky-200 bg-sky-50 p-2 text-sky-900">
              Al confirmar, el sistema generará y persistirá un <strong>Proveído de Derivación</strong> real con correlativo oficial, PDF A4 íntegro (SHA-256) y foliación en el expediente.
            </p>
          )}

          {/* Alternativas B y C: Elaborar nuevo documento o digitalizar físico */}
          <div className="flex flex-wrap items-center gap-2 border-t border-blue-100 pt-2">
            <span className="font-semibold text-slate-700">Alternativas:</span>
            <select
              aria-label="Tipo de nuevo documento institucional"
              value={tipoNuevoDoc}
              onChange={(e) => setTipoNuevoDoc(e.target.value)}
              className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
              disabled={formulario.pending}
            >
              <option value="MEMORANDUM">Memorando</option>
              <option value="INFORME">Informe Técnico</option>
              <option value="PROVEIDO_DERIVACION">Proveído</option>
              <option value="DICTAMEN">Dictamen</option>
              <option value="OFICIO">Oficio</option>
              <option value="OBSERVACION_DOCUMENTAL">Observación</option>
              <option value="ACTA_CIERRE_ARCHIVO">Acta / Cierre</option>
            </select>
            <button
              type="button"
              onClick={irAElaborarNuevoDocumento}
              disabled={formulario.pending}
              className="rounded-lg border border-[#006EC7] bg-white px-2.5 py-1 text-[11px] font-bold text-[#006EC7] hover:bg-blue-50 cursor-pointer"
            >
              B. Elaborar nuevo documento →
            </button>
            {onAbrirDigitalizacion && (
              <button
                type="button"
                onClick={onAbrirDigitalizacion}
                disabled={formulario.pending}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                C. Incorporar documento físico escaneado
              </button>
            )}
          </div>

          {errorPdf && <p role="alert" className="text-rose-700 font-semibold">{errorPdf}</p>}
          {errores.sustento && <p role="alert" className="m03-error">{errores.sustento}</p>}
        </fieldset>

        <div className="m03-field">
          <label htmlFor={`${id}-proveido`}>Proveído / motivación de la derivación (obligatorio)</label>
          <textarea
            id={`${id}-proveido`}
            ref={proveidoRef}
            className="input-sigd"
            value={proveido}
            onChange={(event) => setProveido(event.target.value)}
            required
            disabled={formulario.pending}
            aria-invalid={Boolean(errores.proveido)}
            aria-describedby={errores.proveido ? `${id}-proveido-error` : undefined}
          />
          {errores.proveido ? (
            <p id={`${id}-proveido-error`} className="m03-error">
              {errores.proveido}
            </p>
          ) : null}
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
          <div className="m03-field" style={{ margin: 0 }}>
            <label htmlFor={`${id}-prioridad`} style={{ fontSize: "12px" }}>
              Prioridad del Despacho
            </label>
            <select
              id={`${id}-prioridad`}
              className="input-sigd text-xs"
              value={prioridad}
              onChange={(e) => setPrioridad(e.target.value as "NORMAL" | "URGENTE" | "MUY_URGENTE")}
              disabled={formulario.pending}
            >
              <option value="NORMAL">Normal (Ordinaria)</option>
              <option value="URGENTE">Urgente</option>
              <option value="MUY_URGENTE">Muy Urgente (Atención Prioritaria)</option>
            </select>
          </div>

          <div className="m03-field" style={{ margin: 0 }}>
            <label htmlFor={`${id}-plazo`} style={{ fontSize: "12px" }}>
              Plazo de Atención (Días hábiles)
            </label>
            <input
              id={`${id}-plazo`}
              type="number"
              min={1}
              max={120}
              className="input-sigd text-xs"
              placeholder="Ej: 5"
              value={plazoDias}
              onChange={(e) => setPlazoDias(e.target.value)}
              disabled={formulario.pending}
            />
          </div>
        </div>

        <div className="m03-field" style={{ margin: 0 }}>
          <label htmlFor={`${id}-instrucciones`} style={{ fontSize: "12px" }}>
            Instrucciones Procesales Adicionales (opcional)
          </label>
          <textarea
            id={`${id}-instrucciones`}
            rows={2}
            className="input-sigd text-xs"
            placeholder="Indicaciones específicas para la unidad destinataria..."
            value={instrucciones}
            onChange={(e) => setInstrucciones(e.target.value)}
            disabled={formulario.pending}
            maxLength={1000}
          />
        </div>

        {formulario.error ? (
          <p role="alert" className="m03-alert">
            {formulario.error}
          </p>
        ) : null}

        <div className="m03-actions">
          <button type="button" className="btn-sigd-secondary" onClick={cerrar} disabled={formulario.pending}>
            Cancelar
          </button>
          <button
            type="submit"
            className="btn-sigd-primary"
            disabled={
              formulario.pending ||
              unidades.estado !== "listo" ||
              (modoSustento === "DOCUMENTO_EXISTENTE" && !docSeleccionado)
            }
          >
            {formulario.pending ? "Enviando y derivando…" : "Confirmar derivación"}
          </button>
        </div>
      </form>
    </AccionModal>
  );
}
