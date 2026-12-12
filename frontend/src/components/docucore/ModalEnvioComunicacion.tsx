import { useEffect, useMemo, useRef, useState } from 'react';
import { apiClient } from '../../api/client';

interface DependenciaDisponible {
  areaId: string;
  codigo: string;
  nombre: string;
  areaPadreId: string | null;
  areaPadreCodigo: string | null;
  areaPadreNombre: string | null;
  personalActivoCount: number;
  esVacante: boolean;
  esUnipersonal: boolean;
  tieneTitularOEncargado: boolean;
  estadoOperativo: string;
  puedeRecibirOperativo: boolean;
  alertaEstado: string | null;
}

interface PersonalOperativoDisponible {
  usuarioId: string;
  nombre: string;
  cargoNombre: string;
  areaId: string;
  areaCodigo: string;
  areaNombre: string;
}

interface DestinatarioSeleccionado {
  areaId: string;
  areaCodigo: string;
  areaNombre: string;
  usuarioDestinoId: string | null;
  usuarioDestinoNombre: string | null;
  rolDestinatario: 'PRINCIPAL' | 'COPIA';
  finalidad: string;
  fechaLimite: string;
  esVacante: boolean;
  superiorSugerido: string | null;
}

export interface DistribucionPersistidaUI {
  comunicacionId: string;
  versionDocumento: number;
  areaEmisoraNombre: string;
  enviadoPorNombre: string;
  enviadoPorCargo: string;
  estadoComunicacionEtiqueta: string;
  esDemostracionAcademica: boolean;
  emisionOficial: boolean;
  observacionEnvio: string | null;
  enviadoEn: string;
  cantidadAdjuntos: number;
  entregas: Array<{
    entregaId: string;
    areaDestinoCodigo: string;
    areaDestinoNombre: string;
    usuarioDestinoNombre: string | null;
    rolDestinatario: 'PRINCIPAL' | 'COPIA';
    finalidadEtiqueta: string;
    estadoDestinatarioEtiqueta: string;
    fechaLimite: string | null;
  }>;
}

interface Props {
  documento: {
    documentoId: string;
    tipoCodigo: string;
    tipoNombre: string;
    asunto: string;
    estado: string;
    version: number;
    destinatarioAreaCodigo?: string | null;
    firmaTecnicaCompletada?: boolean;
    expedienteId?: string | null;
    cutReferencia?: string | null;
  };
  onCerrar: () => void;
  onEnviado: (dist: DistribucionPersistidaUI) => void;
}

const FINALIDADES = [
  { valor: 'PARA_ATENCION', etiqueta: 'Para atención' },
  { valor: 'PARA_CONOCIMIENTO', etiqueta: 'Para conocimiento' },
  { valor: 'PARA_RESPUESTA', etiqueta: 'Para respuesta formal' },
  { valor: 'PARA_APROBACION', etiqueta: 'Para aprobación' },
  { valor: 'PARA_COORDINACION', etiqueta: 'Para coordinación' },
  { valor: 'PARA_CUMPLIMIENTO', etiqueta: 'Para cumplimiento' },
];

const TIPOS_OPERATIVOS_CONFIRMACION = new Set([
  'REQUERIMIENTO_MATERIALES',
  'SOLICITUD_INTERNA',
  'DOCUMENTO_ENTREGA',
  'PAPELETA_ENTREGA',
  'PROVEIDO_DERIVACION',
  'ACUSE_RECEPCION',
  'OBSERVACION_DOCUMENTAL',
  'SUBSANACION_DOCUMENTAL',
]);

function formatearFechaPeru(iso: string): string {
  try {
    return new Intl.DateTimeFormat('es-PE', {
      timeZone: 'America/Lima',
      dateStyle: 'short',
      timeStyle: 'short',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function ModalEnvioComunicacion({ documento, onCerrar, onEnviado }: Props) {
  const [dependencias, setDependencias] = useState<DependenciaDisponible[]>([]);
  const [personal, setPersonal] = useState<PersonalOperativoDisponible[]>([]);
  const [coordinacionesActivas, setCoordinacionesActivas] = useState(0);
  const [coordinacionesTotal, setCoordinacionesTotal] = useState(0);
  const [distribucionesPrevias, setDistribucionesPrevias] = useState<DistribucionPersistidaUI[]>([]);

  const [areaSeleccionadaId, setAreaSeleccionadaId] = useState('');
  const [usuarioSeleccionadoId, setUsuarioSeleccionadoId] = useState('');
  const [rolSel, setRolSel] = useState<'PRINCIPAL' | 'COPIA'>('PRINCIPAL');
  const [finalidadSel, setFinalidadSel] = useState('PARA_ATENCION');
  const [fechaLimiteSel, setFechaLimiteSel] = useState('');
  const [incluirTodasCoordinaciones, setIncluirTodasCoordinaciones] = useState(false);
  const [observacionEnvio, setObservacionEnvio] = useState('');
  const [confirmacionExplicita, setConfirmacionExplicita] = useState(false);
  const [derivarTambienExpediente, setDerivarTambienExpediente] = useState(false);
  const [proveidoDerivacion, setProveidoDerivacion] = useState('');

  const [destinatarios, setDestinatarios] = useState<DestinatarioSeleccionado[]>([]);
  const [cargando, setCargando] = useState(true);
  const [procesando, setProcesando] = useState(false);
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');
  const [resultadoEnvio, setResultadoEnvio] = useState<DistribucionPersistidaUI | null>(null);
  const [confirmadoOperativo, setConfirmadoOperativo] = useState(false);

  const idempotencyKeyRef = useRef<string>(
    `env-${documento.documentoId.slice(0, 8)}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  );

  const esTipoOperativo = TIPOS_OPERATIVOS_CONFIRMACION.has(documento.tipoCodigo);

  useEffect(() => {
    let activo = true;
    const cargar = async () => {
      setCargando(true);
      setError('');
      try {
        const [dirRes, comRes] = await Promise.all([
          apiClient.get('/api/v1/docucore/destinatarios-disponibles'),
          apiClient.get(`/api/v1/docucore/documentos/${documento.documentoId}/comunicaciones`).catch(() => ({
            data: { comunicaciones: [] },
          })),
        ]);
        if (!activo) return;
        const deps: DependenciaDisponible[] = dirRes.data?.dependencias ?? [];
        const pers: PersonalOperativoDisponible[] = dirRes.data?.personalOperativo ?? [];
        const coords: Array<{ esVacante: boolean }> = dirRes.data?.coordinacionesPrograma ?? [];
        setDependencias(deps);
        setPersonal(pers);
        setCoordinacionesTotal(coords.length);
        setCoordinacionesActivas(coords.filter((c) => !c.esVacante).length);
        setDistribucionesPrevias(comRes.data?.comunicaciones ?? []);

        // Preseleccionar dependencia declarada en el documento si existe
        if (documento.destinatarioAreaCodigo) {
          const match = deps.find(
            (d) => d.codigo.toUpperCase() === documento.destinatarioAreaCodigo?.toUpperCase(),
          );
          if (match) {
            setAreaSeleccionadaId(match.areaId);
          }
        }
      } catch {
        if (activo) setError('No se pudo cargar el directorio de dependencias disponibles.');
      } finally {
        if (activo) setCargando(false);
      }
    };
    void cargar();
    return () => {
      activo = false;
    };
  }, [documento.documentoId, documento.destinatarioAreaCodigo]);

  const depActual = useMemo(
    () => dependencias.find((d) => d.areaId === areaSeleccionadaId) ?? null,
    [dependencias, areaSeleccionadaId],
  );

  const personalDeAreaActual = useMemo(
    () => personal.filter((p) => p.areaId === areaSeleccionadaId),
    [personal, areaSeleccionadaId],
  );

  const encontrarSuperiorActivo = (dep: DependenciaDisponible): string | null => {
    let padreId = dep.areaPadreId;
    let saltos = 0;
    while (padreId && saltos < 10) {
      const padre = dependencias.find((d) => d.areaId === padreId);
      if (!padre) break;
      if (!padre.esVacante) return `${padre.nombre} (${padre.codigo})`;
      padreId = padre.areaPadreId;
      saltos += 1;
    }
    return null;
  };

  const agregarDestinatario = () => {
    if (!depActual) return;
    setError('');
    const persona = personal.find((p) => p.usuarioId === usuarioSeleccionadoId) ?? null;
    const finalidadFinal = rolSel === 'COPIA' ? 'PARA_CONOCIMIENTO' : finalidadSel;

    const yaExiste = destinatarios.some(
      (d) => d.areaId === depActual.areaId && (d.usuarioDestinoId ?? '') === (persona?.usuarioId ?? ''),
    );
    if (yaExiste) {
      setError('Este destinatario ya fue agregado a la lista de envío.');
      return;
    }

    setDestinatarios((prev) => [
      ...prev,
      {
        areaId: depActual.areaId,
        areaCodigo: depActual.codigo,
        areaNombre: depActual.nombre,
        usuarioDestinoId: persona?.usuarioId ?? null,
        usuarioDestinoNombre: persona ? `${persona.nombre} (${persona.cargoNombre})` : null,
        rolDestinatario: rolSel,
        finalidad: finalidadFinal,
        fechaLimite: fechaLimiteSel,
        esVacante: depActual.esVacante,
        superiorSugerido: depActual.esVacante ? encontrarSuperiorActivo(depActual) : null,
      },
    ]);
    setUsuarioSeleccionadoId('');
  };

  const confirmarVersionOperativa = async () => {
    if (procesando) return;
    setProcesando(true);
    setError('');
    setAviso('');
    try {
      await apiClient.post(`/api/v1/docucore/documentos/${documento.documentoId}/confirmar-operativo`, {
        confirmacionExplicita: true,
        versionEsperada: documento.version,
      });
      setConfirmadoOperativo(true);
      setAviso('Versión definitiva confirmada con su cuenta autenticada (no constituye firma digital ni emisión oficial). Ya puede enviar el documento.');
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { message?: string; detail?: string } } })?.response?.data?.message ||
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        'No se pudo confirmar la versión operativa.';
      setError(msg);
    } finally {
      setProcesando(false);
    }
  };

  const ejecutarEnvio = async () => {
    if (procesando) return;
    if (!confirmacionExplicita) {
      setError('Marque la casilla de confirmación antes de enviar el documento.');
      return;
    }
    if (destinatarios.length === 0 && !incluirTodasCoordinaciones) {
      setError('Agregue al menos una dependencia destinataria antes de enviar.');
      return;
    }

    const destinoPrincipalParaDerivar = destinatarios.find((d) => d.rolDestinatario === 'PRINCIPAL') ?? null;
    if (derivarTambienExpediente && documento.expedienteId) {
      if (!destinoPrincipalParaDerivar) {
        setError('Para enviar y derivar el expediente debe existir al menos un destinatario principal.');
        return;
      }
      if ((proveidoDerivacion.trim() || observacionEnvio.trim()).length < 5) {
        setError('Ingrese un proveído de derivación de al menos 5 caracteres para derivar el expediente.');
        return;
      }
    }

    setProcesando(true);
    setError('');
    setAviso('');
    try {
      const res = await apiClient.post(`/api/v1/docucore/documentos/${documento.documentoId}/enviar`, {
        idempotencyKey: idempotencyKeyRef.current,
        destinatarios: destinatarios.map((d) => ({
          areaId: d.areaId,
          usuarioDestinoId: d.usuarioDestinoId,
          rolDestinatario: d.rolDestinatario,
          finalidad: d.finalidad,
          fechaLimite: d.fechaLimite ? new Date(`${d.fechaLimite}T23:59:59-05:00`).toISOString() : null,
        })),
        incluirTodasCoordinaciones,
        rolCoordinaciones: 'PRINCIPAL',
        finalidadCoordinaciones: finalidadSel,
        observacionEnvio: observacionEnvio.trim() || null,
        versionEsperada: documento.version,
        confirmacionExplicita: true,
        ...(derivarTambienExpediente && documento.expedienteId && destinoPrincipalParaDerivar
          ? {
              derivarExpedienteConEnvio: {
                areaDestinoId: destinoPrincipalParaDerivar.areaId,
                proveido: proveidoDerivacion.trim() || observacionEnvio.trim() || documento.asunto,
              },
            }
          : {}),
      });
      const dist: DistribucionPersistidaUI = res.data;
      setResultadoEnvio(dist);
      setDistribucionesPrevias((prev) => [dist, ...prev.filter((p) => p.comunicacionId !== dist.comunicacionId)]);
      setAviso(
        derivarTambienExpediente && documento.expedienteId
          ? 'Documento enviado y expediente derivado transaccionalmente. Los destinatarios figuran en estado «Pendiente de recepción».'
          : 'Documento enviado correctamente. Los destinatarios figuran en estado «Pendiente de recepción».',
      );
      onEnviado(dist);
    } catch (err: unknown) {
      const data = (err as { response?: { data?: { message?: string; detail?: string } } })?.response?.data;
      setError([data?.message, data?.detail].filter(Boolean).join(' ') || 'No se pudo completar el envío.');
    } finally {
      setProcesando(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Enviar documento institucional"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
    >
      <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-xl space-y-4">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">Enviar documento</h3>
            <p className="text-xs text-slate-600">
              {documento.tipoNombre} · {documento.asunto || 'Sin asunto'}
            </p>
          </div>
          <button
            type="button"
            onClick={onCerrar}
            className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            Cerrar
          </button>
        </div>

        <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-950">
          <strong>Modo de demostración académica:</strong> El envío registra entregas reales y trazables sin habilitar emisión oficial.
        </div>

        {esTipoOperativo && !confirmadoOperativo && !documento.firmaTecnicaCompletada && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
            <div>
              <strong>Paso previo para requerimiento operativo:</strong> Confirme la versión definitiva con su cuenta autenticada (no constituye firma digital).
            </div>
            <button
              type="button"
              disabled={procesando}
              onClick={() => void confirmarVersionOperativa()}
              className="rounded-lg bg-amber-700 px-3 py-1.5 font-semibold text-white hover:bg-amber-800 disabled:opacity-50 cursor-pointer"
            >
              {procesando ? 'Confirmando...' : 'Confirmar versión operativa'}
            </button>
          </div>
        )}

        {cargando ? (
          <p className="py-6 text-center text-xs text-slate-500">Cargando áreas destinatarias...</p>
        ) : (
          <>
            {/* Selector de destinatarios */}
            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs">
              <p className="font-bold text-slate-900">Seleccionar área destinataria y finalidad</p>

              <div className="grid gap-2 sm:grid-cols-12">
                <label className="sm:col-span-5">
                  <span className="font-medium text-slate-700">Área destinataria</span>
                  <select
                    aria-label="Área destinataria"
                    value={areaSeleccionadaId}
                    onChange={(e) => {
                      setAreaSeleccionadaId(e.target.value);
                      setUsuarioSeleccionadoId('');
                    }}
                    className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="">Seleccione una dependencia...</option>
                    {dependencias.map((d) => (
                      <option key={d.areaId} value={d.areaId}>
                        {d.nombre} ({d.codigo}) {d.esVacante ? '— Sin personal vigente' : ''}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="sm:col-span-4">
                  <span className="font-medium text-slate-700">Personal específico (opcional)</span>
                  <select
                    aria-label="Personal específico"
                    value={usuarioSeleccionadoId}
                    disabled={!areaSeleccionadaId || personalDeAreaActual.length === 0}
                    onChange={(e) => setUsuarioSeleccionadoId(e.target.value)}
                    className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs disabled:bg-slate-100"
                  >
                    <option value="">Toda la dependencia</option>
                    {personalDeAreaActual.map((p) => (
                      <option key={p.usuarioId} value={p.usuarioId}>
                        {p.nombre} — {p.cargoNombre}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="sm:col-span-3">
                  <span className="font-medium text-slate-700">Tipo de destinatario</span>
                  <select
                    aria-label="Tipo de destinatario"
                    value={rolSel}
                    onChange={(e) => {
                      const val = e.target.value as 'PRINCIPAL' | 'COPIA';
                      setRolSel(val);
                      if (val === 'COPIA') setFinalidadSel('PARA_CONOCIMIENTO');
                    }}
                    className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="PRINCIPAL">Destinatario principal</option>
                    <option value="COPIA">En copia</option>
                  </select>
                </label>

                <label className="sm:col-span-5">
                  <span className="font-medium text-slate-700">Finalidad</span>
                  <select
                    aria-label="Finalidad"
                    disabled={rolSel === 'COPIA'}
                    value={rolSel === 'COPIA' ? 'PARA_CONOCIMIENTO' : finalidadSel}
                    onChange={(e) => setFinalidadSel(e.target.value)}
                    className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs disabled:bg-slate-100"
                  >
                    {FINALIDADES.map((f) => (
                      <option key={f.valor} value={f.valor}>
                        {f.etiqueta}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="sm:col-span-4">
                  <span className="font-medium text-slate-700">Plazo sugerido (opcional)</span>
                  <input
                    type="date"
                    value={fechaLimiteSel}
                    onChange={(e) => setFechaLimiteSel(e.target.value)}
                    className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </label>

                <div className="flex items-end sm:col-span-3">
                  <button
                    type="button"
                    disabled={!depActual}
                    onClick={agregarDestinatario}
                    className="w-full rounded-lg border border-[#006EC7] bg-white px-3 py-1.5 font-semibold text-[#006EC7] hover:bg-blue-50 disabled:opacity-40 cursor-pointer"
                  >
                    + Agregar destino
                  </button>
                </div>
              </div>

              {depActual?.esVacante && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
                  <strong>Dependencia sin personal operativo vigente:</strong> {depActual.nombre} ({depActual.codigo}) no podrá recibir envíos principales.
                  {encontrarSuperiorActivo(depActual) && (
                    <span>
                      {' '}
                      Superior jerárquico vigente disponible si corresponde: <strong>{encontrarSuperiorActivo(depActual)}</strong>.
                    </span>
                  )}
                </div>
              )}

              {depActual && !depActual.esVacante && !depActual.tieneTitularOEncargado && (
                <div className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900">
                  <strong>Dependencia operativa sin titular designado:</strong> cuenta con {depActual.personalActivoCount} integrante(s) activo(s) habilitados para recibir comunicaciones operativas.
                </div>
              )}

              <label className="flex items-center gap-2 pt-1 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={incluirTodasCoordinaciones}
                  onChange={(e) => setIncluirTodasCoordinaciones(e.target.checked)}
                />
                <span>
                  Incluir todas las coordinaciones de programas con personal activo ({coordinacionesActivas} activas de {coordinacionesTotal})
                </span>
              </label>
            </div>

            {/* Vista previa de destinatarios */}
            {destinatarios.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs font-bold text-slate-900">
                  Destinatarios seleccionados ({destinatarios.length})
                </p>
                <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white text-xs">
                  {destinatarios.map((d, idx) => (
                    <li key={`${d.areaId}-${d.usuarioDestinoId ?? idx}`} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                      <div>
                        <span className="font-semibold text-slate-900">
                          {d.areaNombre} ({d.areaCodigo})
                        </span>
                        {d.usuarioDestinoNombre && (
                          <span className="text-slate-600"> · {d.usuarioDestinoNombre}</span>
                        )}
                        <div className="mt-0.5 flex flex-wrap gap-1.5 text-[11px]">
                          <span
                            className={`rounded-full px-2 py-0.5 font-semibold ${
                              d.rolDestinatario === 'PRINCIPAL'
                                ? 'bg-blue-100 text-blue-900'
                                : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            {d.rolDestinatario === 'PRINCIPAL' ? 'Principal' : 'En copia'}
                          </span>
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-700">
                            {FINALIDADES.find((f) => f.valor === d.finalidad)?.etiqueta ?? d.finalidad}
                          </span>
                          {d.fechaLimite && (
                            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-800">
                              Plazo: {d.fechaLimite}
                            </span>
                          )}
                          {d.esVacante && (
                            <span className="rounded-full bg-rose-100 px-2 py-0.5 font-semibold text-rose-800">
                              Sin personal vigente
                            </span>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setDestinatarios((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-xs font-semibold text-rose-700 hover:underline cursor-pointer"
                      >
                        Quitar
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <label className="block text-xs text-slate-700">
              <span className="font-medium">Indicación o nota de envío (opcional)</span>
              <input
                type="text"
                value={observacionEnvio}
                onChange={(e) => setObservacionEnvio(e.target.value)}
                placeholder="Ej. Se entregan dos bidones vacíos al recoger el pedido."
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
            </label>

            {documento.expedienteId && (
              <div className="rounded-lg border border-blue-200 bg-blue-50/60 p-3 space-y-2 text-xs">
                <label className="flex items-start gap-2 font-semibold text-blue-950 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={derivarTambienExpediente}
                    onChange={(e) => setDerivarTambienExpediente(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    Derivar también el expediente {documento.cutReferencia ? `(${documento.cutReferencia})` : ''} al destinatario principal en la misma operación transaccional
                  </span>
                </label>
                {derivarTambienExpediente && (
                  <input
                    type="text"
                    value={proveidoDerivacion}
                    onChange={(e) => setProveidoDerivacion(e.target.value)}
                    placeholder="Proveído motivado de derivación del expediente (mín. 5 caracteres)..."
                    className="w-full rounded-lg border border-blue-300 bg-white px-3 py-1.5 text-xs"
                  />
                )}
              </div>
            )}

            <label className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-800">
              <input
                type="checkbox"
                checked={confirmacionExplicita}
                onChange={(e) => setConfirmacionExplicita(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                Confirmo que los destinatarios, la finalidad y los archivos adjuntos corresponden a la versión definitiva que deseo enviar.
              </span>
            </label>

            {error && (
              <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                {error}
              </p>
            )}
            {aviso && (
              <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
                {aviso}
              </p>
            )}

            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={onCerrar}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={procesando || !confirmacionExplicita || Boolean(resultadoEnvio)}
                onClick={() => void ejecutarEnvio()}
                className="rounded-lg bg-[#006EC7] px-4 py-2 text-xs font-semibold text-white hover:bg-[#005294] disabled:opacity-50 cursor-pointer"
              >
                {procesando
                  ? derivarTambienExpediente
                    ? 'Enviando y derivando...'
                    : 'Enviando documento...'
                  : resultadoEnvio
                  ? derivarTambienExpediente
                    ? 'Enviado y derivado'
                    : 'Documento enviado'
                  : derivarTambienExpediente && documento.expedienteId
                  ? 'Enviar y derivar'
                  : 'Enviar documento'}
              </button>
            </div>

            {/* Registro real de distribuciones efectuadas */}
            {distribucionesPrevias.length > 0 && (
              <div className="space-y-2 border-t border-slate-200 pt-3">
                <h4 className="text-xs font-bold text-slate-900">
                  Envíos registrados ({distribucionesPrevias.length})
                </h4>
                {distribucionesPrevias.map((dist) => (
                  <div key={dist.comunicacionId} className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">
                        Enviado por {dist.enviadoPorNombre} ({dist.enviadoPorCargo}) · {formatearFechaPeru(dist.enviadoEn)}
                      </span>
                      <span className="rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-900">
                        Documento enviado · {dist.estadoComunicacionEtiqueta}
                      </span>
                    </div>
                    <ul className="space-y-1">
                      {dist.entregas.map((e) => (
                        <li key={e.entregaId} className="flex flex-wrap items-center justify-between gap-2 rounded bg-white px-2.5 py-1.5 border border-slate-200">
                          <span>
                            <strong>{e.areaDestinoNombre}</strong> ({e.rolDestinatario === 'PRINCIPAL' ? 'Principal' : 'En copia'} · {e.finalidadEtiqueta})
                            {e.usuarioDestinoNombre ? ` — ${e.usuarioDestinoNombre}` : ''}
                          </span>
                          <span className="rounded bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                            Pendiente de recepción
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
