import { useEffect, useState } from 'react';
import { apiClient } from '../../api/client';
import { useAuthStore } from '../../stores/authStore';

interface VersionPlantilla {
  version: number;
  estado: 'BORRADOR_PROPUESTA' | 'VIGENTE_TECNICA_DEMO' | 'HISTORICA' | 'DESCARTADA';
  oficial: false;
  nombre: string;
  descripcion: string;
  patronNomenclatura: string;
  prefijoSerie: string;
  encabezadoPrincipal: string;
  subtitulo: string;
  motivoCambio: string;
  creadoEn: string;
  activadoEn: string | null;
  campos: Array<{ clave: string; etiqueta: string; obligatorio: boolean; tipo: string }>;
}

interface PlantillaAdmin {
  codigo: string;
  nombre: string;
  categoria: string;
  esOficial: false;
  estadoAprobacion: string;
  versionVigente: number;
  totalVersiones: number;
  tieneBorradorPropuesta: boolean;
  patronNomenclatura: string;
  prefijoSerie: string;
  descripcion: string;
  camposVigentes: Array<{ clave: string; etiqueta: string; obligatorio: boolean; tipo: string }>;
  versiones: VersionPlantilla[];
  avisoRatificacion: string;
}

export default function PlantillasVersionesPanel() {
  const token = useAuthStore((s) => s.accessToken);
  const [plantillas, setPlantillas] = useState<PlantillaAdmin[]>([]);
  const [codigoSel, setCodigoSel] = useState('MEMORANDUM');
  const [cargando, setCargando] = useState(true);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');

  // Propuesta de nueva versión
  const [motivoCambio, setMotivoCambio] = useState('');
  const [nuevoSubtitulo, setNuevoSubtitulo] = useState('');
  const [nuevaDescripcion, setNuevaDescripcion] = useState('');
  const [editandoVersion, setEditandoVersion] = useState<number | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);

  const cargar = async () => {
    setCargando(true);
    setError('');
    try {
      const res = await apiClient.get<{ plantillas: PlantillaAdmin[] }>('/api/v1/docucore/plantillas-admin');
      setPlantillas(res.data.plantillas);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo cargar el catálogo versionado.');
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => {
    void cargar();
    return () => {
      if (pdfUrl) URL.revokeObjectURL(pdfUrl);
    };
  }, []);

  const seleccionada = plantillas.find((p) => p.codigo === codigoSel) ?? plantillas[0] ?? null;

  const crearPropuesta = async () => {
    if (!seleccionada || motivoCambio.trim().length < 5) return;
    setOcupado(true);
    setError('');
    setAviso('');
    try {
      await apiClient.post(`/api/v1/docucore/plantillas/${seleccionada.codigo}/versiones`, {
        motivoCambio: motivoCambio.trim(),
        ...(nuevoSubtitulo.trim() ? { subtitulo: nuevoSubtitulo.trim() } : {}),
        ...(nuevaDescripcion.trim() ? { descripcion: nuevaDescripcion.trim() } : {}),
      });
      setMotivoCambio('');
      setNuevoSubtitulo('');
      setNuevaDescripcion('');
      setAviso('Propuesta de nueva versión creada en BORRADOR_PROPUESTA (sin alterar versiones vigentes ni históricas).');
      await cargar();
    } catch (e: unknown) {
      const errResp = (e as { response?: { data?: { detail?: string; message?: string } } })?.response?.data;
      setError(errResp?.detail || errResp?.message || 'No se pudo crear la propuesta de versión.');
    } finally {
      setOcupado(false);
    }
  };

  const guardarEdicionBorrador = async () => {
    if (!seleccionada || !editandoVersion || motivoCambio.trim().length < 5) return;
    setOcupado(true);
    setError('');
    setAviso('');
    try {
      await apiClient.patch(`/api/v1/docucore/plantillas/${seleccionada.codigo}/versiones/${editandoVersion}`, {
        motivoCambio: motivoCambio.trim(),
        ...(nuevoSubtitulo.trim() ? { subtitulo: nuevoSubtitulo.trim() } : {}),
        ...(nuevaDescripcion.trim() ? { descripcion: nuevaDescripcion.trim() } : {}),
      });
      setEditandoVersion(null);
      setMotivoCambio('');
      setNuevoSubtitulo('');
      setNuevaDescripcion('');
      setAviso(`Propuesta borrador v${editandoVersion} actualizada correctamente.`);
      await cargar();
    } catch (e: unknown) {
      const errResp = (e as { response?: { data?: { detail?: string; message?: string } } })?.response?.data;
      setError(errResp?.detail || errResp?.message || 'No se pudo editar la propuesta.');
    } finally {
      setOcupado(false);
    }
  };

  const activarTecnica = async (versionNum: number) => {
    if (!seleccionada) return;
    setOcupado(true);
    setError('');
    setAviso('');
    try {
      await apiClient.post(`/api/v1/docucore/plantillas/${seleccionada.codigo}/versiones/${versionNum}/activar-tecnica`, {});
      setAviso(`Versión v${versionNum} activada como VIGENTE_TECNICA_DEMO (es_oficial permanece FALSE; versión previa conservada como HISTORICA).`);
      await cargar();
    } catch (e: unknown) {
      const errResp = (e as { response?: { data?: { detail?: string; message?: string } } })?.response?.data;
      setError(errResp?.detail || errResp?.message || 'No se pudo activar la versión técnica.');
    } finally {
      setOcupado(false);
    }
  };

  const descartarPropuesta = async (versionNum: number) => {
    if (!seleccionada) return;
    setOcupado(true);
    setError('');
    setAviso('');
    try {
      await apiClient.post(`/api/v1/docucore/plantillas/${seleccionada.codigo}/versiones/${versionNum}/descartar`, {});
      setAviso(`Propuesta v${versionNum} descartada.`);
      await cargar();
    } catch (e: unknown) {
      const errResp = (e as { response?: { data?: { detail?: string; message?: string } } })?.response?.data;
      setError(errResp?.detail || errResp?.message || 'No se pudo descartar la propuesta.');
    } finally {
      setOcupado(false);
    }
  };

  const verVistaPrevia = async (versionNum: number) => {
    if (!seleccionada) return;
    setOcupado(true);
    setError('');
    try {
      const resp = await fetch(`/api/v1/docucore/plantillas/${seleccionada.codigo}/versiones/${versionNum}/vista-previa`, {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const buf = await resp.arrayBuffer();
      if (pdfUrl) URL.revokeObjectURL(pdfUrl);
      setPdfUrl(URL.createObjectURL(new Blob([buf], { type: 'application/pdf' })));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo generar vista previa de la versión.');
    } finally {
      setOcupado(false);
    }
  };

  return (
    <section className="min-w-0 space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div>
        <h2 className="text-lg font-bold text-slate-900">Administración y Versionado de Plantillas</h2>
        <p className="text-xs text-slate-600">
          Las {plantillas.length} plantillas base permanecen como borrador técnico no oficial (<code>es_oficial = FALSE</code>). Las versiones vigentes e históricas son inmutables y jamás alteran documentos ya emitidos.
        </p>
      </div>

      {error && (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-800">
          {error}
        </p>
      )}
      {aviso && (
        <p role="status" className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-xs font-medium text-blue-900">
          {aviso}
        </p>
      )}

      {cargando ? (
        <p className="text-sm text-slate-500">Cargando catálogo versionado...</p>
      ) : (
        <div className="grid min-w-0 gap-5 lg:grid-cols-12">
          {/* Lista unificada de plantillas */}
          <div className="min-w-0 space-y-1.5 lg:col-span-4 max-h-[520px] overflow-y-auto pr-1">
            {plantillas.map((p) => (
              <button
                key={p.codigo}
                type="button"
                onClick={() => {
                  setCodigoSel(p.codigo);
                  setEditandoVersion(null);
                }}
                className={`block w-full rounded-lg border p-2.5 text-left text-xs cursor-pointer ${
                  seleccionada?.codigo === p.codigo
                    ? 'border-[#006EC7] bg-blue-50'
                    : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-900 truncate">{p.nombre}</span>
                  <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold">
                    v{p.versionVigente} ({p.totalVersiones})
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] text-slate-500 truncate">
                  {p.codigo} · No oficial (técnica DEMO)
                </p>
              </button>
            ))}
          </div>

          {/* Detalle, campos, propuestas e historial de versiones */}
          {seleccionada && (
            <div className="min-w-0 space-y-4 lg:col-span-8">
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
                <strong>{seleccionada.nombre} ({seleccionada.codigo})</strong> · Versión vigente técnica: <strong>v{seleccionada.versionVigente}</strong> · Serie: <code>{seleccionada.patronNomenclatura}</code>
                <p className="mt-1">{seleccionada.avisoRatificacion}</p>
              </div>

              {/* Estructura de campos */}
              <div className="rounded-lg border border-slate-200 p-3">
                <h3 className="text-xs font-bold text-slate-900">
                  Estructura de campos vigentes ({seleccionada.camposVigentes.length})
                </h3>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {seleccionada.camposVigentes.map((c) => (
                    <span key={c.clave} className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-700">
                      {c.etiqueta} {c.obligatorio ? '*' : ''} ({c.tipo})
                    </span>
                  ))}
                </div>
              </div>

              {/* Historial de versiones */}
              <div className="space-y-2">
                <h3 className="text-xs font-bold text-slate-900">
                  Historial de versiones ({seleccionada.versiones.length})
                </h3>
                {seleccionada.versiones.map((v) => (
                  <div key={v.version} className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-slate-900">
                        v{v.version} — {v.nombre}
                      </span>
                      <span className="rounded border border-slate-300 bg-white px-2 py-0.5 font-semibold">
                        {v.estado} · No oficial
                      </span>
                    </div>
                    <p className="mt-1 text-slate-600">{v.subtitulo}</p>
                    <p className="mt-0.5 text-[11px] text-slate-500">Motivo: {v.motivoCambio}</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={ocupado}
                        onClick={() => void verVistaPrevia(v.version)}
                        className="rounded border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                      >
                        Vista previa PDF
                      </button>
                      {v.estado === 'BORRADOR_PROPUESTA' ? (
                        <>
                          <button
                            type="button"
                            disabled={ocupado}
                            onClick={() => {
                              setEditandoVersion(v.version);
                              setMotivoCambio(v.motivoCambio);
                              setNuevoSubtitulo(v.subtitulo);
                              setNuevaDescripcion(v.descripcion);
                            }}
                            className="rounded border border-blue-300 bg-blue-50 px-2.5 py-1 font-semibold text-[#006EC7] cursor-pointer"
                          >
                            Editar borrador
                          </button>
                          <button
                            type="button"
                            disabled={ocupado}
                            onClick={() => void activarTecnica(v.version)}
                            className="rounded border border-emerald-300 bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-800 cursor-pointer"
                          >
                            Activar versión técnica (DEMO)
                          </button>
                          <button
                            type="button"
                            disabled={ocupado}
                            onClick={() => void descartarPropuesta(v.version)}
                            className="rounded border border-rose-300 bg-rose-50 px-2.5 py-1 font-semibold text-rose-800 cursor-pointer"
                          >
                            Descartar propuesta
                          </button>
                        </>
                      ) : (
                        <span className="self-center text-[11px] italic text-slate-500">
                          Versión inmutable (no editable directamente)
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {/* Crear o editar propuesta de nueva versión */}
              <div className="space-y-2 rounded-lg border border-blue-200 bg-blue-50/40 p-3.5 text-xs">
                <h3 className="font-bold text-slate-900">
                  {editandoVersion
                    ? `Editando propuesta borrador v${editandoVersion} de ${seleccionada.codigo}`
                    : `Proponer nueva versión borrador para ${seleccionada.nombre}`}
                </h3>
                <input
                  type="text"
                  value={motivoCambio}
                  onChange={(e) => setMotivoCambio(e.target.value)}
                  placeholder="Motivo técnico del cambio * (mín. 5 caracteres)"
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <input
                  type="text"
                  value={nuevoSubtitulo}
                  onChange={(e) => setNuevoSubtitulo(e.target.value)}
                  placeholder="Nuevo subtítulo institucional (opcional)"
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <input
                  type="text"
                  value={nuevaDescripcion}
                  onChange={(e) => setNuevaDescripcion(e.target.value)}
                  placeholder="Nueva descripción de plantilla (opcional)"
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={ocupado || motivoCambio.trim().length < 5}
                    onClick={() => void (editandoVersion ? guardarEdicionBorrador() : crearPropuesta())}
                    className="rounded bg-[#006EC7] px-3 py-1.5 font-semibold text-white hover:bg-[#005294] disabled:opacity-50 cursor-pointer"
                  >
                    {editandoVersion ? 'Guardar propuesta v' + editandoVersion : 'Crear propuesta de nueva versión'}
                  </button>
                  {editandoVersion && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditandoVersion(null);
                        setMotivoCambio('');
                      }}
                      className="text-slate-600 underline cursor-pointer"
                    >
                      Cancelar edición
                    </button>
                  )}
                </div>
              </div>

              {pdfUrl && (
                <iframe
                  title="Vista previa versión plantilla"
                  src={pdfUrl}
                  className="h-[400px] w-full rounded-lg border border-slate-300 bg-slate-50"
                />
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
