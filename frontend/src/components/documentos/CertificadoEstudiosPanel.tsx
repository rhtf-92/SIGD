import { useEffect, useState } from 'react';
import { esModoLaboratorio } from '../../config/env';
import {
  certificadoEstudiosService,
  type ContextoCertificadoExpedienteDto,
} from '../../services/certificadoEstudios.service';

interface Props {
  expedienteId: string;
}

const DEMO_UNIDADES_DEFAULT = [
  { semestre: 'I [DEMO]', unidadDidactica: 'Fundamentos de Programación [DEMO LAB]', creditos: 4, calificacion: '16 [DEMO]' },
  { semestre: 'II [DEMO]', unidadDidactica: 'Base de Datos Relacionales [DEMO LAB]', creditos: 4, calificacion: '17 [DEMO]' },
];

export function CertificadoEstudiosPanel({ expedienteId }: Props) {
  const [ctx, setCtx] = useState<ContextoCertificadoExpedienteDto | null>(null);
  const [cargando, setCargando] = useState(true);
  const [procesando, setProcesando] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [usarDemoLab, setUsarDemoLab] = useState(false);
  const [periodoDemo, setPeriodoDemo] = useState('2024-I a 2026-II [DEMO LAB]');
  const [codigoEstDemo, setCodigoEstDemo] = useState('EST-DEMO-LAB-001');
  const [observaciones, setObservaciones] = useState('');
  const [modalPdfUrl, setModalPdfUrl] = useState<string | null>(null);
  const [modalPdfNombre, setModalPdfNombre] = useState<string>('certificado-provisional.pdf');

  useEffect(() => {
    return () => {
      if (modalPdfUrl) {
        URL.revokeObjectURL(modalPdfUrl);
      }
    };
  }, [modalPdfUrl]);

  const cargar = async () => {
    setCargando(true);
    setErrorMsg(null);
    try {
      const data = await certificadoEstudiosService.obtenerContextoExpediente(expedienteId);
      setCtx(data);
    } catch {
      // Si el usuario pertenece a una unidad sin competencia (o no es p4-fila-06), no exponer el panel
      setCtx(null);
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => {
    void cargar();
  }, [expedienteId]);

  if (cargando || !ctx || !ctx.aplicaCertificadoEstudios) {
    return null;
  }

  const cert = ctx.certificado;
  const esLab = esModoLaboratorio() || ctx.esSoloLaboratorio === true;
  const usarDatosDemo = esLab && usarDemoLab;

  const handlePreparar = async () => {
    setProcesando(true);
    setErrorMsg(null);
    try {
      const nuevo = await certificadoEstudiosService.prepararBorrador(expedienteId, {
        fuenteDatosAcademicos: usarDatosDemo ? 'DEMO_SINTETICA_LAB' : 'NO_INTEGRADO',
        periodoAcademico: usarDatosDemo ? periodoDemo : null,
        semestresCursados: usarDatosDemo ? 'I - VI [DEMO LAB]' : null,
        codigoEstudiante: usarDatosDemo ? codigoEstDemo : null,
        unidadesDidacticas: usarDatosDemo ? DEMO_UNIDADES_DEFAULT : [],
        observaciones: observaciones.trim() || null,
      });
      setCtx(nuevo);
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.message || err?.response?.data?.detail || 'No fue posible preparar el borrador provisional.');
    } finally {
      setProcesando(false);
    }
  };

  const handleVerPdf = async () => {
    if (!cert) return;
    setErrorMsg(null);
    try {
      const blob = await certificadoEstudiosService.descargarPdfBlob(cert.certificadoId);
      const url = URL.createObjectURL(blob);
      const nombre = `CERTIFICADO-PROVISIONAL-${cert.cut}-v${cert.versionDocumental}.pdf`;
      setModalPdfNombre(nombre);
      setModalPdfUrl(url);
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.message || 'No fue posible abrir el PDF provisional.');
    }
  };

  const handleCerrarPdfModal = () => {
    if (modalPdfUrl) {
      URL.revokeObjectURL(modalPdfUrl);
    }
    setModalPdfUrl(null);
  };

  return (
    <section
      aria-label="Preparación de Certificado de Estudios"
      className="rounded-2xl border border-amber-300 bg-white p-5 sm:p-6 shadow-xs space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-amber-100 pb-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-950">
              Preparación documental · TUPA {ctx.tupaCodigoRef} (Provisional)
            </span>
            <h2 className="text-base font-bold text-slate-900">
              Certificado de Estudios Superiores (Preparación Documental)
            </h2>
          </div>
          <p className="text-xs text-slate-600 mt-0.5">
            {esLab
              ? 'Documento académico provisional sin validez oficial. No requiere resolución directoral automática ni habilita firma oficial hasta completar requisitos institucionales.'
              : 'Documento en preparación documental. La emisión oficial requiere validación institucional y firma digital.'}
          </p>
        </div>

        {cert && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-mono font-bold text-amber-950">
              {cert.estadoDocumental} (v{cert.versionDocumental})
            </span>
            <button
              type="button"
              onClick={() => void handleVerPdf()}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
            >
              Ver PDF Provisional A4
            </button>
          </div>
        )}
      </div>

      {/* Datos disponibles verificados */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1">
          <div className="font-bold text-slate-800 uppercase text-[11px]">
            Datos Verificables Disponibles
          </div>
          <div>
            <strong>Estudiante / Solicitante:</strong> {ctx.datosDisponibles.estudianteNombre} (DNI: {ctx.datosDisponibles.estudianteDni ?? 'No consignado'})
          </div>
          <div>
            <strong>Programa de Estudios:</strong>{' '}
            {ctx.datosDisponibles.programaEstudioNombre
              ? `${ctx.datosDisponibles.programaEstudioNombre} (${ctx.datosDisponibles.programaEstudioCodigo}) — ${ctx.datosDisponibles.duracionSemestres ?? 6} semestres`
              : 'Pendiente de vinculación'}
          </div>
          <div>
            <strong>Unidad Emisora:</strong> {ctx.datosDisponibles.unidadEmisoraNombre} ({ctx.datosDisponibles.unidadEmisoraCodigo})
          </div>
          <div>
            <strong>Pago TUPA:</strong> {ctx.pagoValidado ? 'Confirmado en Tesorería' : 'Pendiente de validación'} ·{' '}
            <strong>Custodia actual:</strong> {ctx.datosDisponibles.unidadEmisoraNombre || ctx.areaCustodiaCodigo || 'Sin área'}
          </div>
        </div>

        <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-3 space-y-1">
          <div className="font-bold text-rose-900 uppercase text-[11px]">
            Información Académica y Requisitos Faltantes
          </div>
          <ul className="list-disc pl-4 text-rose-950 space-y-0.5 text-[11px]">
            {ctx.datosFaltantes.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        </div>
      </div>

      {/* Estado actual y trazabilidad si existe borrador */}
      {cert && (
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <strong>Código Documental:</strong>{' '}
              <span className="font-mono font-bold text-slate-900">
                {cert.numeroDocumento ?? 'Borrador en preparación'}
              </span>
            </div>
            <div>
              <strong>Verificación:</strong>{' '}
              <span className="font-mono text-indigo-900">{cert.codigoVerificacion}</span>
            </div>
          </div>
          <details className="text-[11px] text-slate-600">
            <summary className="cursor-pointer hover:text-slate-800 select-none">
              Detalles técnicos del borrador
            </summary>
            <div className="mt-1 break-all">
              <strong>Plantilla:</strong> {cert.plantillaCodigo} v{cert.plantillaVersion} ·{' '}
              <strong>Origen académico:</strong> {cert.fuenteDatosAcademicos} ·{' '}
              <strong>Hash SHA-256:</strong> {cert.sha256Pdf ?? 'Pendiente'}
            </div>
          </details>

          {cert.historial.length > 0 && (
            <div className="pt-1 space-y-1">
              <div className="font-bold text-[11px] text-slate-700">Trazabilidad de versiones:</div>
              <div className="max-h-32 overflow-y-auto space-y-1 text-[11px]">
                {cert.historial.map((h) => (
                  <div key={h.historialId} className="rounded border border-slate-200 bg-white px-2.5 py-1">
                    <strong>v{h.versionDocumental}</strong> · {h.tipoEvento} ·{' '}
                    <span className="font-mono">{h.estadoPosterior}</span>
                    {h.actorNombre && <span> · {h.actorNombre}</span>}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Controles de preparación únicamente para SEC_ACAD */}
      {ctx.capacidades.puedePrepararBorrador ? (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3.5 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-indigo-950">
              {esLab
                ? 'Preparar / Actualizar Borrador Provisional (SIN VALIDEZ OFICIAL)'
                : 'Preparar / Actualizar Borrador'}
            </span>
            {esLab && (
              <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-amber-900 cursor-pointer">
                <input
                  type="checkbox"
                  checked={usarDemoLab}
                  onChange={(e) => setUsarDemoLab(e.target.checked)}
                />
                Usar datos DEMO sintéticos (exclusivo sigd_lab)
              </label>
            )}
          </div>

          {usarDatosDemo && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                value={periodoDemo}
                onChange={(e) => setPeriodoDemo(e.target.value)}
                placeholder="Periodo académico [DEMO LAB]"
                className="rounded border border-amber-300 bg-white px-2.5 py-1.5"
              />
              <input
                type="text"
                value={codigoEstDemo}
                onChange={(e) => setCodigoEstDemo(e.target.value)}
                placeholder="Código estudiante DEMO"
                className="rounded border border-amber-300 bg-white px-2.5 py-1.5"
              />
            </div>
          )}

          <input
            type="text"
            value={observaciones}
            onChange={(e) => setObservaciones(e.target.value)}
            placeholder="Observaciones internas de revisión (opcional)..."
            className="w-full rounded border border-slate-300 bg-white px-3 py-1.5"
          />

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={procesando}
              onClick={() => void handlePreparar()}
              className="rounded-lg bg-indigo-700 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-indigo-800 disabled:opacity-50 cursor-pointer"
            >
              {procesando
                ? 'Generando PDF provisional...'
                : cert
                  ? 'Actualizar Borrador Provisional PDF'
                  : 'Preparar Borrador Provisional PDF'}
            </button>
          </div>
        </div>
      ) : (
        ctx.capacidades.motivoBloqueoPreparacion && (
          <p className="text-[11px] text-slate-600 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
            <strong>Preparación restringida:</strong> {ctx.capacidades.motivoBloqueoPreparacion}
          </p>
        )
      )}

      {/* Bloqueo explícito de emisión/firma oficial — nunca mostrar botón activo sin competencia */}
      <p className="text-[11px] font-medium text-amber-950 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
        <strong>Emisión y Firma Oficial Bloqueadas:</strong> {ctx.capacidades.motivoBloqueoOficial}
      </p>

      {errorMsg && (
        <p className="text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
          {errorMsg}
        </p>
      )}

      {modalPdfUrl && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-3 sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-label="Vista previa PDF provisional del Certificado de Estudios"
        >
          <div className="flex flex-col w-full max-w-4xl h-[88vh] rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-slate-200 bg-slate-50 text-xs">
              <div>
                <span className="font-bold text-slate-900">Vista Previa A4 — {modalPdfNombre}</span>
                {esLab && (
                  <span className="ml-2 rounded bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-900">
                    SIN VALIDEZ OFICIAL — LABORATORIO
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={modalPdfUrl}
                  download={modalPdfNombre}
                  className="rounded-lg bg-indigo-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-800"
                >
                  Descargar PDF
                </a>
                <button
                  type="button"
                  onClick={handleCerrarPdfModal}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
                >
                  Cerrar
                </button>
              </div>
            </div>
            <iframe
              src={modalPdfUrl}
              title={modalPdfNombre}
              className="w-full flex-1 border-0 bg-slate-100"
            />
          </div>
        </div>
      )}
    </section>
  );
}
