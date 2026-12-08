import { useState, useEffect } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  atencionComercialService,
  type SolicitudComercialDetalleDto,
} from '../../services/atencionComercial.service';

export default function ConsultaComercialPage() {
  const { codigo } = useParams<{ codigo?: string }>();
  const [codigoInput, setCodigoInput] = useState(codigo ?? '');
  const [documentoInput, setDocumentoInput] = useState('');
  const [correoInput, setCorreoInput] = useState('');
  const [verificacionId, setVerificacionId] = useState<string | null>(null);
  const [codigoOtp, setCodigoOtp] = useState('');
  const [tokenSolicitud, setTokenSolicitud] = useState<string | null>(null);
  const [detalle, setDetalle] = useState<SolicitudComercialDetalleDto | null>(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mensaje, setMensaje] = useState<string | null>(null);

  useEffect(() => {
    if (codigo) setCodigoInput(codigo.toUpperCase());
  }, [codigo]);

  const handleSolicitarOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setCargando(true);
    setError(null);
    setMensaje(null);
    try {
      const resp = await atencionComercialService.solicitarAccesoPublicoOtp({
        codigoSolicitud: codigoInput.trim().toUpperCase(),
        numeroDocumento: documentoInput.trim(),
        correo: correoInput.trim(),
      });
      setVerificacionId(resp.verificacionId);
      setMensaje(`Se envió un código OTP de 6 dígitos a ${resp.correo}. Válido por ${resp.expiraEnMinutos} minutos.`);
    } catch {
      setError('No fue posible validar el acceso con los datos proporcionados.');
    } finally {
      setCargando(false);
    }
  };

  const handleConfirmarOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verificacionId) return;
    setCargando(true);
    setError(null);
    try {
      const conf = await atencionComercialService.confirmarAccesoPublicoOtp({
        codigoSolicitud: codigoInput.trim().toUpperCase(),
        numeroDocumento: documentoInput.trim(),
        correo: correoInput.trim(),
        verificacionId,
        codigo: codigoOtp.trim(),
      });
      setTokenSolicitud(conf.tokenAcceso);
      const det = await atencionComercialService.obtenerDetalle(conf.codigoSolicitud, conf.tokenAcceso);
      setDetalle(det);
      setMensaje(null);
    } catch (err: any) {
      setError(err?.response?.data?.message || err?.response?.data?.detail || 'Código OTP inválido o expirado.');
    } finally {
      setCargando(false);
    }
  };

  const handleResponderOferta = async (aceptar: boolean) => {
    if (!detalle || !tokenSolicitud) return;
    setCargando(true);
    setError(null);
    setMensaje(null);
    try {
      const updated = await atencionComercialService.confirmarDisponibilidadCiudadano(
        detalle.codigoSolicitud,
        { aceptar, versionEsperada: detalle.versionConcurrencia },
        tokenSolicitud,
      );
      setDetalle(updated);
      setMensaje(
        aceptar
          ? `Oferta confirmada (${updated.estado}).${updated.ordenPago ? ` Orden generada: ${updated.ordenPago.codigoPago}` : ''}`
          : 'La solicitud fue cancelada conforme a su decisión.',
      );
    } catch (err: any) {
      setError(err?.response?.data?.detail || err?.response?.data?.message || 'No se pudo procesar su respuesta.');
    } finally {
      setCargando(false);
    }
  };

  const puedeConfirmar = Boolean(
    detalle &&
    (detalle.estado === 'DISPONIBILIDAD_CONFIRMADA' || detalle.estado === 'PENDIENTE_CONFIRMACION_CIUDADANO'),
  );

  return (
    <div className="min-h-screen bg-slate-50">
      <main className="mx-auto max-w-3xl px-4 py-8 space-y-6">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-sky-800">
                Solicitudes Comerciales TUPA (SOL)
              </span>
              <h1 className="text-xl font-bold text-slate-900">
                Consulta Segura de Solicitud Comercial
              </h1>
            </div>
            <Link to="/consulta" className="text-xs font-semibold text-blue-700 hover:underline">
              ← Consulta de Expedientes CUT
            </Link>
          </div>

          {!detalle && (
            <form onSubmit={(e) => void (verificacionId ? handleConfirmarOtp(e) : handleSolicitarOtp(e))} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Código SOL *</label>
                  <input
                    type="text"
                    required
                    value={codigoInput}
                    onChange={(e) => setCodigoInput(e.target.value)}
                    placeholder="SOL-2026-000001"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">DNI / RUC / CE *</label>
                  <input
                    type="text"
                    required
                    value={documentoInput}
                    onChange={(e) => setDocumentoInput(e.target.value)}
                    placeholder="Número de documento"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Correo registrado *</label>
                  <input
                    type="email"
                    required
                    value={correoInput}
                    onChange={(e) => setCorreoInput(e.target.value)}
                    placeholder="correo@ejemplo.com"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
              </div>

              {verificacionId && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Código OTP de 6 dígitos *</label>
                  <input
                    type="text"
                    required
                    maxLength={6}
                    value={codigoOtp}
                    onChange={(e) => setCodigoOtp(e.target.value)}
                    placeholder="123456"
                    className="w-48 rounded-lg border border-slate-300 px-3 py-2 font-mono text-center tracking-widest"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={cargando}
                className="rounded-lg bg-blue-700 hover:bg-blue-800 text-white px-4 py-2 font-bold disabled:opacity-50"
              >
                {cargando ? 'Procesando...' : verificacionId ? 'Confirmar OTP y Abrir Solicitud' : 'Solicitar Código OTP'}
              </button>
            </form>
          )}

          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800" role="alert">
              {error}
            </div>
          )}
          {mensaje && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800 font-semibold">
              {mensaje}
            </div>
          )}

          {detalle && (
            <div className="space-y-4 text-xs border-t border-slate-100 pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-mono text-sm font-black text-blue-900">{detalle.codigoSolicitud}</span>
                  <h2 className="text-base font-bold text-slate-900">{detalle.denominacion}</h2>
                  <p className="text-slate-500">Área productiva: {detalle.areaAsignadaNombre ?? detalle.areaAsignadaCodigo}</p>
                </div>
                <span className="rounded-full border border-sky-300 bg-sky-50 px-3 py-1 font-bold text-sky-900">
                  {detalle.estado}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {[
                  { k: 'Solicitada', v: detalle.cantidadSolicitada },
                  { k: 'Disponible', v: detalle.cantidadDisponible },
                  { k: 'Ofrecida', v: detalle.cantidadOfrecida },
                  { k: 'Aceptada', v: detalle.cantidadAceptada },
                  { k: 'Entregada', v: detalle.cantidadEntregada },
                ].map((c) => (
                  <div key={c.k} className="rounded-lg border border-slate-200 bg-slate-50 p-2 text-center">
                    <span className="text-[10px] font-bold uppercase text-slate-400 block">{c.k}</span>
                    <span className="font-mono text-sm font-bold text-slate-900">{c.v ?? '—'}</span>
                  </div>
                ))}
              </div>

              {detalle.observacionOperativa && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <strong className="block text-slate-800">Respuesta del área productiva:</strong>
                  <p className="text-slate-600 mt-0.5">{detalle.observacionOperativa}</p>
                </div>
              )}

              {puedeConfirmar && (
                <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-4 space-y-3">
                  <p className="font-semibold text-indigo-950">
                    Confirme si acepta adquirir <strong>{detalle.cantidadOfrecida} {detalle.unidadMedida}</strong> por{' '}
                    <strong>S/ {detalle.montoTotal.toFixed(2)}</strong> para generar su orden de pago en Tesorería.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={cargando}
                      onClick={() => void handleResponderOferta(true)}
                      className="rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white px-4 py-2 font-bold"
                    >
                      Aceptar Cantidad y Generar Orden de Pago
                    </button>
                    <button
                      type="button"
                      disabled={cargando}
                      onClick={() => void handleResponderOferta(false)}
                      className="rounded-lg border border-rose-300 bg-white hover:bg-rose-50 text-rose-800 px-4 py-2 font-bold"
                    >
                      Rechazar y Cancelar
                    </button>
                  </div>
                </div>
              )}

              {detalle.ordenPago && (
                <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3.5 space-y-1">
                  <p className="font-bold text-amber-950">
                    Orden de Pago: <span className="font-mono">{detalle.ordenPago.codigoPago}</span> ({detalle.ordenPago.estado})
                  </p>
                  <p className="text-amber-900">
                    Importe: S/ {detalle.ordenPago.monto.toFixed(2)}
                    {detalle.ordenPago.codigoRecibo ? ` · Recibo Oficial: ${detalle.ordenPago.codigoRecibo}` : ' · Cancelar en Tesorería'}
                  </p>
                </div>
              )}

              <div>
                <h3 className="font-bold text-slate-800 uppercase text-[11px] mb-1.5">Historial</h3>
                <div className="space-y-1.5">
                  {detalle.historial.map((h) => (
                    <div key={h.historialId} className="rounded-lg border border-slate-200 px-3 py-2 bg-white">
                      <span className="font-bold text-slate-800">{h.tipoEvento} ({h.estadoPosterior})</span>
                      {h.detalle && <p className="text-slate-600">{h.detalle}</p>}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
