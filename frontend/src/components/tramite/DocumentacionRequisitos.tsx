import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import type { DocumentacionTramite, ClasificacionAdjunto } from '../../types/documentacionTramite';
import type { ArchivoTramite } from '../../types/tramiteWizardState';
import {
  autoAsociarArchivosRequisitos,
  esRequisitoDni,
  evaluarRequisitosTramite,
  sinRequisitoFut,
} from '../../services/documentacionTramiteService';

export interface DestinoCarga {
  clasificacion: ClasificacionAdjunto;
  requisitoId?: string;
  sustituir?: string;
  caraDocumento?: 'AMBAS_CARAS' | 'FRONTAL' | 'POSTERIOR';
}

interface Props {
  detalle: DocumentacionTramite;
  archivos: ArchivoTramite[];
  disabled: boolean;
  adjuntar: (e: ChangeEvent<HTMLInputElement>, destino: DestinoCarga) => void;
  adjuntarArchivos?: (files: File[], destino: DestinoCarga) => void;
  eliminarArchivo?: (storageUrl: string) => void;
  vistas?: Record<string, string>;
}

export function DocumentacionRequisitos({
  detalle: detalleOriginal,
  archivos,
  disabled,
  adjuntar,
  adjuntarArchivos,
  eliminarArchivo,
  vistas = {},
}: Props) {
  const detalle = sinRequisitoFut(detalleOriginal);
  const [modalInfoAbierto, setModalInfoAbierto] = useState(false);
  const [arrastrandoId, setArrastrandoId] = useState<string | null>(null);
  const [modoDniPorReq, setModoDniPorReq] = useState<Record<string, 'UN_PDF' | 'DOS_CARAS'>>({});
  const dniInputRef = useRef<HTMLInputElement | null>(null);
  const dniFrontalInputRef = useRef<HTMLInputElement | null>(null);
  const dniPosteriorInputRef = useRef<HTMLInputElement | null>(null);
  const esCertificadoEstudios =
    detalle.codigo === 'SUZ26-035' ||
    /certificado\s+de\s+estudios\s+superiores/i.test(detalle.denominacion);
  const archivosAsociados = autoAsociarArchivosRequisitos(detalle, archivos);
  const evaluaciones = evaluarRequisitosTramite(detalle, archivosAsociados);

  useEffect(() => {
    if (!modalInfoAbierto) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setModalInfoAbierto(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modalInfoAbierto]);

  const seccionesRequisitos = esCertificadoEstudios
    ? ([['Requisitos documentales', detalle.requisitos, 'EXPEDIENTE']] as const)
    : ([
        ['Requisitos documentales', detalle.requisitos, 'EXPEDIENTE'],
        ['Anexos específicos', detalle.anexos, 'ANEXO'],
      ] as const);

  return (
    <section className="mt-3 space-y-3 text-sm" aria-label="Requisitos y tarifa del procedimiento">
      {esCertificadoEstudios ? (
        <>
          {/* Encabezado compacto para Certificado de Estudios Superiores (SUZ26-035 / Ítem 034) */}
          <div className="rounded-lg border border-blue-200 bg-blue-50/70 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5">
              <p className="font-bold text-blue-950 text-sm">
                {detalle.numeroVisible ? `${detalle.numeroVisible} — ` : '034 — '}{detalle.denominacion}
              </p>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700">
                <span className="font-semibold text-slate-900">
                  {detalle.tarifa ? `S/ ${Number(detalle.tarifa.importe).toFixed(2)}` : 'S/ 124.00'}
                </span>
                <span aria-hidden="true" className="text-slate-400">—</span>
                <button
                  type="button"
                  onClick={() => setModalInfoAbierto(true)}
                  aria-haspopup="dialog"
                  aria-expanded={modalInfoAbierto}
                  className="inline-flex items-center gap-1 rounded-md border border-blue-300 bg-white px-2.5 py-0.5 text-xs font-semibold text-blue-800 hover:bg-blue-100/70 cursor-pointer transition"
                >
                  <span aria-hidden="true" className="text-sm leading-none">ⓘ</span>
                  <span>Ver información del trámite</span>
                </button>
              </div>
            </div>
            <span className="text-[11px] font-medium text-blue-900 bg-white/80 border border-blue-200 rounded px-2 py-0.5">
              Orden de pago automática en Tesorería
            </span>
          </div>

          {/* Modal de Información del Trámite */}
          {modalInfoAbierto && (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="modal-info-tramite-titulo"
              className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
              onClick={() => setModalInfoAbierto(false)}
            >
              <div
                className="w-full max-w-2xl max-h-[88vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-xl"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="sticky top-0 flex items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-5 py-3.5 rounded-t-2xl">
                  <div className="flex items-center gap-2">
                    <span aria-hidden="true" className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-blue-100 text-blue-800 text-sm font-bold">ⓘ</span>
                    <h2 id="modal-info-tramite-titulo" className="text-sm sm:text-base font-bold text-slate-900">
                      Información del Trámite
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setModalInfoAbierto(false)}
                    aria-label="Cerrar información del trámite"
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    ✕ Cerrar
                  </button>
                </div>

                <div className="p-5 space-y-4 text-xs text-slate-700">
                  <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-3.5">
                    <p className="text-sm font-bold text-blue-950">{detalle.denominacion}</p>
                    <p className="mt-1 text-slate-700">
                      Emisión del Certificado Oficial de Estudios Superiores correspondiente a los 6 semestres culminados y aprobados en el programa de estudios del IESTP Suiza.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="rounded-lg border border-slate-200 p-3">
                      <span className="block font-bold text-slate-900">Código TUPA</span>
                      <span>{detalle.codigo} (Ítem visible {detalle.numeroVisible || '034'} — {detalle.codigoVisible || 'SUZ26-034'})</span>
                    </div>
                    <div className="rounded-lg border border-slate-200 p-3">
                      <span className="block font-bold text-slate-900">Costo</span>
                      <span className="font-semibold text-slate-900">
                        {detalle.tarifa ? `S/ ${Number(detalle.tarifa.importe).toFixed(2)}` : 'S/ 124.00'}
                      </span>
                    </div>
                    <div className="rounded-lg border border-slate-200 p-3 sm:col-span-2">
                      <span className="block font-bold text-slate-900">Modalidad de pago</span>
                      <span>
                        Al radicar la solicitud, SIGD genera automáticamente la Orden de Pago. Tesorería registra, verifica y emite el comprobante; no es necesario adjuntar comprobante de pago en este formulario.
                      </span>
                    </div>
                    <div className="rounded-lg border border-slate-200 p-3">
                      <span className="block font-bold text-slate-900">Unidad de presentación</span>
                      <span>{detalle.unidadRecepcion || 'Mesa de Partes (MP)'}</span>
                    </div>
                    <div className="rounded-lg border border-slate-200 p-3">
                      <span className="block font-bold text-slate-900">Unidad responsable</span>
                      <span>{detalle.unidadResponsable || 'Secretaría Académica (SEC)'} y Coordinación Académica de la carrera</span>
                    </div>
                    <div className="rounded-lg border border-slate-200 p-3">
                      <span className="block font-bold text-slate-900">Autoridad resolutiva</span>
                      <span>{detalle.autoridadResolutiva || 'Dirección General (DG)'}</span>
                    </div>
                    <div className="rounded-lg border border-slate-200 p-3">
                      <span className="block font-bold text-slate-900">Versión del TUPA institucional</span>
                      <span>{detalle.versionTupa || 'TUPA-2026-V1'} (IESTP Suiza — TUPA 2026)</span>
                    </div>
                    <div className="rounded-lg border border-slate-200 p-3">
                      <span className="block font-bold text-slate-900">Plazo de atención</span>
                      <span>{detalle.plazoVisible || '30 días hábiles'}</span>
                    </div>
                    <div className="rounded-lg border border-slate-200 p-3">
                      <span className="block font-bold text-slate-900">Unidad responsable</span>
                      <span>{detalle.unidadResponsable || 'Secretaría Académica'}</span>
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 p-3.5 space-y-1.5">
                    <span className="block font-bold text-slate-900">Requisitos</span>
                    <ul className="list-disc pl-4 space-y-1 text-slate-700">
                      <li><strong>Solicitud digital:</strong> se completa en este formulario (el FUT se genera automáticamente).</li>
                      <li><strong>DNI (ambas caras):</strong> adjunta un PDF con ambas caras o dos archivos (frontal y posterior en PDF, JPG o PNG).</li>
                      <li><strong>Pago en Tesorería (S/ 124.00):</strong> se genera la orden automáticamente tras presentar la solicitud; no requiere voucher manual.</li>
                      <li><strong>Verificación interna:</strong> Secretaría Académica verifica los 6 semestres culminados en el programa seleccionado.</li>
                    </ul>
                  </div>
                </div>

                <div className="flex justify-end border-t border-slate-200 bg-slate-50 px-5 py-3 rounded-b-2xl">
                  <button
                    type="button"
                    onClick={() => setModalInfoAbierto(false)}
                    className="rounded-lg bg-[#006EC7] px-4 py-1.5 text-xs font-bold text-white hover:bg-[#005bb5] cursor-pointer"
                  >
                    Entendido
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      ) : (
        <>
          {/* Tarjeta concisa de información general, tarifa y área responsable */}
          <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-bold text-blue-950">
                {detalle.denominacion}
              </p>
              {detalle.categoriaVisible && (
                <span className="rounded-full border border-blue-200 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-[#003B8B]">
                  {detalle.categoriaVisible}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1.5 border-t border-blue-200/60 text-xs text-slate-700">
              <div>
                <span className="font-bold text-slate-900 block">Área responsable</span>
                <span>{detalle.unidadResponsable || 'Secretaría Académica'}</span>
              </div>
              <div>
                <span className="font-bold text-slate-900 block">Tarifa</span>
                <span className="font-semibold text-slate-900">
                  {detalle.tarifa
                    ? `S/ ${Number(detalle.tarifa.importe).toFixed(2)}`
                    : detalle.tarifaVisible || 'Según evaluación en Tesorería'}
                  {detalle.unidadCobro && detalle.unidadCobro !== 'por trámite' ? ` (${detalle.unidadCobro})` : ''}
                </span>
              </div>
              <div>
                <span className="font-bold text-slate-900 block">Plazo estimado</span>
                <span>
                  {detalle.plazoDias
                    ? `${detalle.plazoDias} ${detalle.plazoDias === 1 ? 'día hábil' : 'días hábiles'}`
                    : detalle.plazoVisible && detalle.plazoVisible !== 'Por confirmar'
                      ? detalle.plazoVisible
                      : 'Hasta 30 días hábiles (LPAG Art. 39)'}
                </span>
              </div>
            </div>

            {detalle.requiereDisponibilidad && (
              <p className="text-xs text-[#003B8B] bg-white/80 rounded px-2.5 py-1.5 border border-blue-100">
                El área responsable confirmará disponibilidad antes de habilitar el pago en Tesorería.
              </p>
            )}
            {detalle.esTarifaVariable && !detalle.requiereDisponibilidad && detalle.observacionInstitucional && (
              <p className="text-xs text-blue-900 bg-white/80 rounded px-2.5 py-1.5 border border-blue-100">
                {detalle.observacionInstitucional}
              </p>
            )}
            {detalle.modalidadAtencion === 'PAGO_DIRECTO_CAJA' && (
              <p className="text-xs text-slate-700 bg-white/80 rounded px-2.5 py-1.5 border border-slate-200">
                Este concepto corresponde a un pago directo en Caja de Tesorería. También puedes registrar tu solicitud aquí para generar tu constancia.
              </p>
            )}
          </div>
        </>
      )}

      {/* Secciones de Documentos y Anexos (solo si existen requisitos/anexos para adjuntar) */}
      {seccionesRequisitos
        .filter(([, lista]) => lista.length > 0)
        .map(([titulo, requisitos, clasificacionDefault]) => (
        <div key={titulo} className="rounded-lg border border-slate-200 bg-white p-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-bold text-slate-900">{titulo === 'Requisitos documentales' ? 'Documentos requeridos' : 'Anexos'}</h3>
              {esCertificadoEstudios && titulo === 'Requisitos documentales' && (
                <p className="text-[11px] text-slate-600 mt-0.5">
                  Adjunta ambas caras de tu DNI en un PDF o en dos archivos (frontal y posterior).
                </p>
              )}
            </div>
          </div>

          {requisitos.map((r) => {
            const adjuntos = archivosAsociados.filter((a) => a.requisitoId === r.id);
            const evaluacion = evaluaciones.find((e) => e.id === r.id);
            const nombre = r.nombre.replace(/\s*\(la fuente no establece obligatoriedad de adjuntarla\)\s*$/i, '');
            const esDni = esRequisitoDni(r);
            const aceptaImagenes = esDni || Boolean(r.formatosAdmitidos?.some((f) => f === 'image/jpeg' || f === 'image/png'));
            const acceptAttr = aceptaImagenes
              ? 'application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png'
              : 'application/pdf,.pdf';
            const formatosTexto = aceptaImagenes ? 'PDF, JPG, JPEG o PNG' : 'Solo PDF';

            if (esDni) {
              const archivoFrontal = adjuntos.find((a) => a.caraDocumento === 'FRONTAL');
              const archivoPosterior = adjuntos.find((a) => a.caraDocumento === 'POSTERIOR');
              const archivoUnico = adjuntos.find((a) => a.caraDocumento === 'AMBAS_CARAS') ?? (!archivoFrontal && !archivoPosterior ? adjuntos[0] : undefined);
              const modoDni: 'UN_PDF' | 'DOS_CARAS' =
                modoDniPorReq[r.id] ?? (archivoFrontal || archivoPosterior ? 'DOS_CARAS' : 'UN_PDF');
              const bloqueado = disabled || r.tipos.length > 1 || r.tipos.some((t) => t.condicion !== null);
              const estaArrastrando = arrastrandoId === r.id;

              const destinoUnico: DestinoCarga = {
                clasificacion: r.clasificacion || clasificacionDefault,
                requisitoId: r.id,
                caraDocumento: 'AMBAS_CARAS',
                ...(archivoUnico?.storageUrl ? { sustituir: archivoUnico.storageUrl } : {}),
              };
              const destinoFrontal: DestinoCarga = {
                clasificacion: r.clasificacion || clasificacionDefault,
                requisitoId: r.id,
                caraDocumento: 'FRONTAL',
                ...(archivoFrontal?.storageUrl ? { sustituir: archivoFrontal.storageUrl } : {}),
              };
              const destinoPosterior: DestinoCarga = {
                clasificacion: r.clasificacion || clasificacionDefault,
                requisitoId: r.id,
                caraDocumento: 'POSTERIOR',
                ...(archivoPosterior?.storageUrl ? { sustituir: archivoPosterior.storageUrl } : {}),
              };

              const onDragOver = (ev: DragEvent<HTMLDivElement>) => {
                ev.preventDefault();
                if (!bloqueado) setArrastrandoId(r.id);
              };
              const onDragLeave = (ev: DragEvent<HTMLDivElement>) => {
                ev.preventDefault();
                if (arrastrandoId === r.id) setArrastrandoId(null);
              };
              const onDropUnico = (ev: DragEvent<HTMLDivElement>) => {
                ev.preventDefault();
                setArrastrandoId(null);
                if (bloqueado) return;
                const dropped = Array.from(ev.dataTransfer.files ?? []);
                if (dropped.length > 0 && adjuntarArchivos) {
                  adjuntarArchivos([dropped[0]], destinoUnico);
                }
              };

              const renderTarjetaCaraDni = (
                tituloCara: string,
                subtituloCara: string,
                archivoCara: ArchivoTramite | undefined,
                destinoCara: DestinoCarga,
                inputRef: React.RefObject<HTMLInputElement | null>,
                inputId: string,
              ) => (
                <div className={`rounded-xl border p-3.5 space-y-2 transition ${archivoCara ? 'border-emerald-300 bg-emerald-50/60' : 'border-slate-200 bg-slate-50/70'}`}>
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-bold text-slate-900">{tituloCara}</p>
                      <p className="text-[11px] text-slate-500">{subtituloCara}</p>
                    </div>
                    <span className={`rounded px-2 py-0.5 text-[10px] font-bold ${archivoCara ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' : 'bg-amber-100 text-amber-900 border border-amber-200'}`}>
                      {archivoCara ? '✓ ADJUNTO' : 'PENDIENTE'}
                    </span>
                  </div>
                  <input
                    ref={inputRef}
                    id={inputId}
                    aria-label={`Adjuntar ${tituloCara}: ${nombre}`}
                    type="file"
                    accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png"
                    disabled={bloqueado}
                    className="sr-only"
                    onChange={(e) => adjuntar(e, destinoCara)}
                  />
                  {archivoCara ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <p className="text-xs font-semibold text-slate-800 truncate max-w-[200px]" title={archivoCara.nombre}>
                        {archivoCara.nombre}
                      </p>
                      <div className="flex items-center gap-1.5">
                        {archivoCara.storageUrl && vistas[archivoCara.storageUrl] && (
                          <a
                            href={vistas[archivoCara.storageUrl]}
                            target="_blank"
                            rel="noreferrer"
                            className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            Ver
                          </a>
                        )}
                        <button
                          type="button"
                          disabled={bloqueado}
                          onClick={() => inputRef.current?.click()}
                          className="rounded-md border border-blue-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-blue-800 hover:bg-blue-50 cursor-pointer disabled:opacity-50"
                        >
                          Sustituir
                        </button>
                        {eliminarArchivo && archivoCara.storageUrl && (
                          <button
                            type="button"
                            disabled={bloqueado}
                            onClick={() => eliminarArchivo(archivoCara.storageUrl!)}
                            className="rounded-md border border-red-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-50 cursor-pointer disabled:opacity-50"
                          >
                            Eliminar
                          </button>
                        )}
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={bloqueado}
                      onClick={() => inputRef.current?.click()}
                      className="w-full rounded-lg border border-dashed border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-[#006EC7] hover:border-[#006EC7] hover:bg-blue-50/40 cursor-pointer disabled:opacity-50 transition"
                    >
                      + Seleccionar archivo (PDF, JPG, JPEG o PNG)
                    </button>
                  )}
                </div>
              );

              return (
                <div key={r.id} className="border-t border-slate-100 pt-3 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-semibold text-slate-900">
                        {nombre}{' '}
                        <span className={r.obligatorio ? 'text-red-700 font-bold' : 'text-slate-500 font-medium'}>
                          ({r.obligatorio ? 'Obligatorio' : 'Opcional'})
                        </span>
                      </p>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Presenta ambas caras de tu DNI. Al subir tu archivo desde aquí se asocia automáticamente a este anexo.
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="inline-flex items-center rounded bg-slate-100 border border-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                        Formatos: PDF, JPG, JPEG, PNG
                      </span>
                      {evaluacion?.estado === 'PRESENTADO' && (
                        <span className="inline-flex items-center gap-1 rounded bg-emerald-100 border border-emerald-300 px-2 py-0.5 text-[11px] font-bold text-emerald-800">
                          ✓ Cumplido
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Selector de modalidad: 1 PDF ambas caras o 2 archivos separados */}
                  <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs" role="tablist" aria-label="Modalidad de presentación del DNI">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={modoDni === 'UN_PDF'}
                      onClick={() => setModoDniPorReq((prev) => ({ ...prev, [r.id]: 'UN_PDF' }))}
                      className={`rounded-md px-3 py-1.5 font-semibold transition cursor-pointer ${
                        modoDni === 'UN_PDF' ? 'bg-white text-[#003B8B] shadow-xs' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Un PDF con ambas caras
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={modoDni === 'DOS_CARAS'}
                      onClick={() => setModoDniPorReq((prev) => ({ ...prev, [r.id]: 'DOS_CARAS' }))}
                      className={`rounded-md px-3 py-1.5 font-semibold transition cursor-pointer ${
                        modoDni === 'DOS_CARAS' ? 'bg-white text-[#003B8B] shadow-xs' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Dos archivos (Frontal y Posterior)
                    </button>
                  </div>

                  {modoDni === 'UN_PDF' ? (
                    <>
                      <input
                        ref={dniInputRef}
                        id={`upload-${r.id}`}
                        aria-label={`Adjuntar PDF: ${nombre}`}
                        type="file"
                        accept="application/pdf,.pdf"
                        disabled={bloqueado}
                        className="sr-only"
                        onChange={(e) => adjuntar(e, destinoUnico)}
                      />

                      {evaluacion?.estado === 'PRESENTADO' && archivoUnico ? (
                        <div
                          role="status"
                          onDragOver={onDragOver}
                          onDragLeave={onDragLeave}
                          onDrop={onDropUnico}
                          className={`rounded-xl border-2 border-dashed p-4 transition ${
                            estaArrastrando ? 'border-[#006EC7] bg-blue-50/70' : 'border-emerald-300 bg-emerald-50/60'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-white shadow-xs">
                                <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5} aria-hidden="true">
                                  <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                                </svg>
                              </div>
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="inline-flex items-center rounded bg-emerald-100 border border-emerald-300 px-2 py-0.5 text-[11px] font-bold text-emerald-800">
                                    Anexo adjunto · Cumplido
                                  </span>
                                  <span className="text-[11px] font-semibold text-emerald-900">
                                    {archivoUnico.paginas ?? 1} {(archivoUnico.paginas ?? 1) === 1 ? 'página (1 folio)' : `páginas (${archivoUnico.paginas} folios)`}
                                  </span>
                                </div>
                                <p className="mt-1 text-xs font-bold text-slate-900 truncate" title={archivoUnico.nombre}>
                                  {archivoUnico.nombre}
                                </p>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              {archivoUnico.storageUrl && vistas[archivoUnico.storageUrl] && (
                                <a
                                  href={vistas[archivoUnico.storageUrl]}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition"
                                >
                                  Visualizar
                                </a>
                              )}
                              <button
                                type="button"
                                disabled={bloqueado}
                                onClick={() => dniInputRef.current?.click()}
                                className="rounded-lg border border-blue-300 bg-white px-3 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-50 disabled:opacity-50 cursor-pointer transition"
                              >
                                Sustituir
                              </button>
                              {eliminarArchivo && archivoUnico.storageUrl && (
                                <button
                                  type="button"
                                  disabled={bloqueado}
                                  onClick={() => eliminarArchivo(archivoUnico.storageUrl!)}
                                  className="rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50 cursor-pointer transition"
                                >
                                  Eliminar
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div
                          role="button"
                          tabIndex={bloqueado ? -1 : 0}
                          aria-label="Arrastre su PDF aquí o haga clic para adjuntarlo"
                          onClick={() => { if (!bloqueado) dniInputRef.current?.click(); }}
                          onKeyDown={(ev) => {
                            if (!bloqueado && (ev.key === 'Enter' || ev.key === ' ')) {
                              ev.preventDefault();
                              dniInputRef.current?.click();
                            }
                          }}
                          onDragOver={onDragOver}
                          onDragLeave={onDragLeave}
                          onDrop={onDropUnico}
                          className={`rounded-xl border-2 border-dashed p-5 text-center transition select-none ${
                            bloqueado
                              ? 'border-slate-200 bg-slate-50 cursor-not-allowed opacity-60'
                              : estaArrastrando
                              ? 'border-[#006EC7] bg-blue-50/70 cursor-pointer'
                              : 'border-slate-300 bg-slate-50/50 hover:border-[#006EC7] hover:bg-blue-50/30 cursor-pointer'
                          }`}
                        >
                          <p className="text-sm font-bold text-[#006EC7]">
                            Arrastra tu PDF del DNI aquí o haz clic para adjuntarlo
                          </p>
                          <p className="mt-1 text-xs text-slate-600">
                            Un archivo PDF (máx. 20 MB) que incluya la cara frontal y posterior de tu DNI.
                          </p>
                          {evaluacion?.estado === 'OBSERVADO' && evaluacion.motivoObservacion && (
                            <p role="alert" className="mt-2.5 text-xs font-semibold text-amber-800">
                              ⚠️ {evaluacion.motivoObservacion}
                            </p>
                          )}
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="space-y-2.5">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {renderTarjetaCaraDni(
                          'Cara frontal del DNI',
                          'Lado con fotografía y datos',
                          archivoFrontal,
                          destinoFrontal,
                          dniFrontalInputRef,
                          `upload-${r.id}-frontal`,
                        )}
                        {renderTarjetaCaraDni(
                          'Cara posterior del DNI',
                          'Lado con dirección y huella',
                          archivoPosterior,
                          destinoPosterior,
                          dniPosteriorInputRef,
                          `upload-${r.id}-posterior`,
                        )}
                      </div>
                      {evaluacion?.estado === 'OBSERVADO' && evaluacion.motivoObservacion && (
                        <p role="alert" className="text-xs font-semibold text-amber-800">
                          ⚠️ {evaluacion.motivoObservacion}
                        </p>
                      )}
                    </div>
                  )}

                  <p className="text-[11px] text-slate-500">
                    La presentación de este archivo no equivale a verificación automática de identidad; la conformidad documental será comprobada por el responsable institucional.
                  </p>
                </div>
              );
            }

            return (
              <div key={r.id} className="border-t border-slate-100 pt-3 space-y-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <p className="font-semibold text-slate-900">
                      {nombre}{' '}
                      <span className={r.obligatorio ? 'text-red-700 font-bold' : 'text-slate-500 font-medium'}>
                        ({r.obligatorio ? 'Obligatorio' : 'Opcional'})
                      </span>
                    </p>
                    {r.descripcion && (
                      <p className="text-xs text-slate-600 mt-0.5">{r.descripcion}</p>
                    )}
                  </div>
                  <span className="inline-flex items-center rounded bg-slate-100 border border-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                    Formato: {formatosTexto}
                  </span>
                </div>

                {r.observaciones && (
                  <p className="text-[11px] italic text-slate-500">
                    {r.observaciones}
                  </p>
                )}

                <div role="status">
                  {evaluacion?.estado === 'PRESENTADO' && (
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-2.5 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1 rounded bg-emerald-100 border border-emerald-300 px-2 py-0.5 text-[11px] font-bold text-emerald-800">
                          ✓ Adjunto cumplido
                        </span>
                        <span className="text-[11px] text-emerald-900 font-medium">
                          {adjuntos.reduce((acc, a) => acc + (a.paginas ?? 1), 0)} folio(s) preliminar(es)
                        </span>
                      </div>
                      <ul className="space-y-1.5">
                        {adjuntos.map((adj) => (
                          <li key={adj.storageUrl ?? adj.nombre} className="flex flex-wrap items-center justify-between gap-2 rounded bg-white px-2.5 py-1.5 border border-emerald-100 text-xs">
                            <span className="font-medium text-slate-900 truncate max-w-[260px]" title={adj.nombre}>
                              {adj.nombre} <span className="text-slate-400">({(adj.peso / 1024).toFixed(1)} KB)</span>
                            </span>
                            <div className="flex items-center gap-2">
                              {adj.storageUrl && vistas[adj.storageUrl] && (
                                <a href={vistas[adj.storageUrl]} target="_blank" rel="noreferrer" className="text-blue-800 underline font-semibold text-[11px]">
                                  Visualizar
                                </a>
                              )}
                              <label className="text-blue-800 font-semibold text-[11px] cursor-pointer hover:underline">
                                Sustituir
                                <input
                                  type="file"
                                  accept={acceptAttr}
                                  aria-label={`Sustituir ${adj.nombre}`}
                                  disabled={disabled}
                                  className="sr-only"
                                  onChange={(e) => adjuntar(e, { clasificacion: r.clasificacion || clasificacionDefault, requisitoId: r.id, sustituir: adj.storageUrl })}
                                />
                              </label>
                              {eliminarArchivo && adj.storageUrl && (
                                <button
                                  type="button"
                                  disabled={disabled}
                                  onClick={() => eliminarArchivo(adj.storageUrl!)}
                                  className="text-red-700 font-semibold text-[11px] hover:underline cursor-pointer"
                                >
                                  Eliminar
                                </button>
                              )}
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {evaluacion?.estado === 'OBSERVADO' && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">
                      <span className="font-bold">⚠️ Revisar anexo:</span> {evaluacion.motivoObservacion}
                    </div>
                  )}

                  {evaluacion?.estado === 'PENDIENTE' && (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`inline-flex items-center rounded px-2 py-0.5 text-[11px] font-bold ${
                        r.obligatorio
                          ? 'bg-amber-100 border border-amber-300 text-amber-900'
                          : 'bg-slate-100 border border-slate-200 text-slate-600'
                      }`}>
                        {r.obligatorio ? 'Pendiente de adjuntar' : 'Opcional (sin archivo)'}
                      </span>
                    </div>
                  )}
                </div>

                {adjuntos.length === 0 && (
                  <label className="inline-flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50/50 px-3 py-2 text-xs font-semibold text-[#003B8B] hover:bg-blue-100/70 cursor-pointer transition">
                    <span>+ Adjuntar {nombre}</span>
                    <input
                      aria-label={`Adjuntar PDF: ${nombre}`}
                      type="file"
                      accept={acceptAttr}
                      disabled={disabled || r.tipos.length > 1 || r.tipos.some((t) => t.condicion !== null)}
                      className="sr-only"
                      onChange={(e) => adjuntar(e, { clasificacion: r.clasificacion || clasificacionDefault, requisitoId: r.id })}
                    />
                  </label>
                )}

                {(r.tipos.length > 1 || r.tipos.some((t) => t.condicion !== null)) && (
                  <p className="text-xs text-amber-800">
                    Comuníquese con Mesa de Partes para presentar este documento.
                  </p>
                )}
              </div>
            );
          })}
        </div>
      ))}

      {/* Requerimientos del procedimiento (etiquetas claras y concisas, sin jerga interna) */}
      {detalle.requerimientosProcedimiento && detalle.requerimientosProcedimiento.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
            <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
              Requerimientos del procedimiento
            </h4>
            {detalle.anexosProcedimiento && detalle.anexosProcedimiento.length === 0 && (
              <span className="rounded-full bg-slate-100 border border-slate-300 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
                No requiere anexos
              </span>
            )}
          </div>

          <ul className="space-y-1.5">
            {detalle.requerimientosProcedimiento.map((req) => {
              const adjuntoAcreditado =
                req.requiereArchivoAdjunto &&
                req.anexosRelacionadosIds.some((anxId) =>
                  archivosAsociados.some((a) => a.requisitoId === anxId),
                );
              const etiquetaEstado = adjuntoAcreditado
                ? 'Adjunto listo'
                : req.estadoCumplimiento === 'CUMPLIDO_CON_FORMULARIO'
                  ? 'Solicitud digital'
                  : req.estadoCumplimiento === 'PENDIENTE_PAGO_TESORERIA'
                    ? 'Pago en Tesorería'
                    : req.estadoCumplimiento === 'PENDIENTE_VERIFICACION_INSTITUCIONAL'
                      ? 'Verificación interna'
                      : req.obligatorio
                        ? 'Documento obligatorio'
                        : 'Documento opcional';

              return (
                <li
                  key={req.id}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-1.5"
                >
                  <div className="min-w-0">
                    <span className="font-semibold text-slate-900">{req.denominacion}</span>
                    <p className="text-[11px] text-slate-500 leading-snug">{req.descripcion}</p>
                  </div>
                  <span
                    className={`shrink-0 self-start sm:self-center rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                      adjuntoAcreditado || req.estadoCumplimiento === 'CUMPLIDO_CON_FORMULARIO'
                        ? 'bg-slate-100 text-slate-700 border border-slate-300'
                        : req.estadoCumplimiento === 'PENDIENTE_PAGO_TESORERIA'
                          ? 'bg-slate-100 text-slate-800 border border-slate-300'
                          : req.estadoCumplimiento === 'PENDIENTE_VERIFICACION_INSTITUCIONAL'
                            ? 'bg-slate-100 text-slate-800 border border-slate-300'
                            : req.obligatorio
                              ? 'bg-amber-50 text-amber-900 border border-amber-200'
                              : 'bg-slate-100 text-slate-600 border border-slate-200'
                    }`}
                  >
                    {etiquetaEstado}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
