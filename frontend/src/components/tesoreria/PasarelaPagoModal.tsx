import { useState } from 'react';
import { CreditCard, QrCode, ShieldCheck, CheckCircle2, AlertCircle, Download, X, ArrowRight } from 'lucide-react';
import { publicRequest } from '../../services/radicacionPublicaService';
import { apiClient } from '../../api/client';

export interface PasarelaPagoModalProps {
  isOpen: boolean;
  onClose: () => void;
  ordenId: string;
  codigoOrden: string;
  cut: string;
  concepto: string;
  importe: string | number;
  moneda?: string;
  procedimiento?: string;
  titularInicial?: string;
  correoInicial?: string;
  tokenSeguimiento?: string;
  esPublico?: boolean;
  onPagoExitoso?: (resultado: {
    pagoId: string;
    numeroRecibo: string;
    referencia: string;
    documentoId?: string;
  }) => void;
}

export default function PasarelaPagoModal({
  isOpen,
  onClose,
  ordenId,
  codigoOrden,
  cut,
  concepto,
  importe,
  moneda = 'PEN',
  procedimiento,
  titularInicial = '',
  correoInicial = '',
  tokenSeguimiento,
  esPublico = true,
  onPagoExitoso,
}: PasarelaPagoModalProps) {
  const [metodo, setMetodo] = useState<'TARJETA' | 'YAPE'>('TARJETA');
  const [titular, setTitular] = useState(titularInicial);
  const [numeroTarjeta, setNumeroTarjeta] = useState('');
  const [expiracion, setExpiracion] = useState('');
  const [cvv, setCvv] = useState('');
  const [numeroYape, setNumeroYape] = useState('');
  const [codigoAprobacion, setCodigoAprobacion] = useState('');
  const [correo, setCorreo] = useState(correoInicial);

  const [procesando, setProcesando] = useState(false);
  const [error, setError] = useState('');
  const [exito, setExito] = useState<{
    pagoId: string;
    numeroRecibo: string;
    referencia: string;
    mensaje: string;
  } | null>(null);

  if (!isOpen) return null;

  const importeFormateado = Number(importe).toFixed(2);

  // Formateador de tarjeta con espacios cada 4 dígitos
  const handleNumeroTarjetaChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value.replace(/\D/g, '').slice(0, 16);
    const formatted = raw.replace(/(\d{4})(?=\d)/g, '$1 ');
    setNumeroTarjeta(formatted);
  };

  const handleExpiracionChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value.replace(/\D/g, '').slice(0, 4);
    if (raw.length >= 3) {
      setExpiracion(`${raw.slice(0, 2)}/${raw.slice(2)}`);
    } else {
      setExpiracion(raw);
    }
  };

  const handlePagar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (procesando) return;

    setError('');
    setProcesando(true);

    try {
      const payload = {
        ordenId,
        metodo,
        titular: titular.trim(),
        numeroTarjetaOYape: metodo === 'TARJETA' ? numeroTarjeta.replace(/\s/g, '') : numeroYape.trim(),
        codigoAprobacion: codigoAprobacion.trim() || undefined,
        correoNotificacion: correo.trim() || undefined,
      };

      const url = esPublico
        ? '/pasarela/procesar'
        : '/api/v1/tesoreria/pasarela/procesar';

      const respuesta = esPublico
        ? await publicRequest<{
            ok: boolean;
            pagoId: string;
            numeroRecibo: string;
            referencia: string;
            documentoId?: string;
            mensaje: string;
          }>(url, {
            method: 'POST',
            body: JSON.stringify(payload),
          })
        : await apiClient.post<{
            ok: boolean;
            pagoId: string;
            numeroRecibo: string;
            referencia: string;
            documentoId?: string;
            mensaje: string;
          }>(url, payload);

      const data = respuesta.data;
      setExito({
        pagoId: data.pagoId,
        numeroRecibo: data.numeroRecibo,
        referencia: data.referencia,
        mensaje: data.mensaje,
      });

      if (onPagoExitoso) {
        onPagoExitoso(data);
      }
    } catch (err: any) {
      console.error('[PasarelaPago] Error al procesar pago:', err);
      const msg =
        err?.problemDetails?.detail ||
        err?.response?.data?.detail ||
        err?.message ||
        'No se pudo procesar el pago. Verifique los datos ingresados e intente nuevamente.';
      setError(msg);
    } finally {
      setProcesando(false);
    }
  };

  const handleDescargarComprobante = async () => {
    const { descargarDocumentoSeguro } = await import('../../services/descargaDocumentoService');
    const url = esPublico
      ? `/api/v1/tramites/publico/expedientes/${encodeURIComponent(cut)}/comprobante/pdf`
      : `/api/v1/tesoreria/pasarela/expedientes/${encodeURIComponent(cut)}/comprobante/pdf`;
    const res = await descargarDocumentoSeguro(url, `Recibo_Oficial_${cut}.pdf`, {
      tokenSeguimiento,
      abrirEnPestaña: true,
    });
    if (!res.ok) {
      setError(`${res.mensaje}. ${res.detalle}`);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="titulo-pasarela-modal"
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/60 p-4 backdrop-blur-sm"
    >
      <div className="relative w-full max-w-lg rounded-2xl bg-white shadow-2xl overflow-hidden border border-slate-100">
        {/* Cabecera de la Pasarela */}
        <div className="border-b border-slate-200 bg-gradient-to-r from-blue-900 to-[#004D9E] px-6 py-4 text-white">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="w-6 h-6 text-emerald-400 shrink-0" />
              <div>
                <h3 id="titulo-pasarela-modal" className="text-base font-bold leading-tight">
                  Pasarela de Pago Electrónico Institucional
                </h3>
                <p className="text-xs text-blue-100">IESTP "Suiza" · Conexión Cifrada SSL / TLS</p>
              </div>
            </div>
            {!procesando && (
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg p-1.5 text-blue-200 hover:bg-blue-800/60 hover:text-white transition cursor-pointer"
                aria-label="Cerrar pasarela de pago"
              >
                <X className="w-5 h-5" />
              </button>
            )}
          </div>
        </div>

        {/* Indicador Obligatorio de Entorno de Pruebas Sandbox */}
        <div className="bg-amber-50 border-b border-amber-200 px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
          <div className="flex items-center gap-2">
            <span className="inline-block w-2.5 h-2.5 rounded-full bg-amber-500 animate-pulse"></span>
            <span className="font-bold uppercase tracking-wider text-[11px]">Entorno de Pruebas Institucional (Sandbox)</span>
          </div>
          <span className="text-[11px] text-amber-800 font-medium">Modo demostrativo: no genera cargos bancarios reales</span>
        </div>

        {/* Resumen del Trámite y Monto */}
        <div className="bg-slate-50 border-b border-slate-200 px-6 py-3.5 space-y-1.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <span className="text-slate-500 font-semibold block uppercase text-[10px]">Expediente (CUT)</span>
              <span className="font-mono font-bold text-slate-900">{cut}</span>
            </div>
            <div>
              <span className="text-slate-500 font-semibold block uppercase text-[10px]">Orden de Pago</span>
              <span className="font-mono font-bold text-slate-900">{codigoOrden}</span>
            </div>
            <div className="text-right">
              <span className="text-slate-500 font-semibold block uppercase text-[10px]">Monto Total a Pagar</span>
              <span className="text-base font-black text-emerald-700">
                S/ {importeFormateado} {moneda}
              </span>
            </div>
          </div>
          {(procedimiento || concepto) && (
            <p className="text-[11px] text-slate-600 border-t border-slate-200/60 pt-1 leading-snug">
              <strong>Procedimiento / Concepto:</strong> {procedimiento ? `${procedimiento} · ` : ''}{concepto}
            </p>
          )}
        </div>

        {/* Cuerpo del Modal */}
        <div className="p-6 space-y-5">
          {exito ? (
            /* Pantalla de Éxito */
            <div className="space-y-5 text-center py-2">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <div>
                <h4 className="text-lg font-bold text-slate-900">¡Pago Confirmado y Verificado!</h4>
                <p className="mt-1 text-xs text-slate-600 max-w-sm mx-auto leading-relaxed">
                  El pago fue acreditado oficialmente en la cuenta recaudadora del instituto. Su expediente ha sido
                  habilitado de forma inmediata para calificación en Mesa de Partes.
                </p>
              </div>

              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 text-xs space-y-2 text-left">
                <div className="flex justify-between border-b border-emerald-200/80 pb-1.5">
                  <span className="text-emerald-900 font-semibold">Comprobante Oficial:</span>
                  <span className="font-mono font-bold text-emerald-950">{exito.referencia}</span>
                </div>
                <div className="flex justify-between border-b border-emerald-200/80 pb-1.5">
                  <span className="text-emerald-900 font-semibold">Monto Cancelado:</span>
                  <span className="font-bold text-emerald-950">S/ {importeFormateado} {moneda}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-emerald-900 font-semibold">Estado de Habilitación:</span>
                  <span className="font-bold text-emerald-700">Habilitado para Mesa de Partes</span>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={handleDescargarComprobante}
                  className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-blue-800 transition cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  Descargar Recibo Oficial (PDF)
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition cursor-pointer"
                >
                  Finalizar
                </button>
              </div>
            </div>
          ) : (
            /* Formulario de Pago */
            <form onSubmit={handlePagar} className="space-y-4">
              {error && (
                <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              {/* Selector de Método de Pago */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-2">Seleccione el Medio de Pago:</label>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setMetodo('TARJETA')}
                    className={`flex items-center justify-center gap-2 rounded-xl border p-3 text-xs font-bold transition cursor-pointer ${
                      metodo === 'TARJETA'
                        ? 'border-blue-600 bg-blue-50 text-blue-900 shadow-xs'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <CreditCard className="w-4 h-4" />
                    Tarjeta Débito / Crédito
                  </button>
                  <button
                    type="button"
                    onClick={() => setMetodo('YAPE')}
                    className={`flex items-center justify-center gap-2 rounded-xl border p-3 text-xs font-bold transition cursor-pointer ${
                      metodo === 'YAPE'
                        ? 'border-purple-600 bg-purple-50 text-purple-900 shadow-xs'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <QrCode className="w-4 h-4" />
                    Billetera Yape / Plin
                  </button>
                </div>
              </div>

              {/* Campos para Tarjeta */}
              {metodo === 'TARJETA' ? (
                <div className="space-y-3 pt-1">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Nombre del Titular (como figura en la tarjeta):</label>
                    <input
                      type="text"
                      required
                      value={titular}
                      onChange={(e) => setTitular(e.target.value)}
                      placeholder="JUAN PEREZ GARCIA"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs uppercase focus:border-blue-500 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Número de Tarjeta (Visa / Mastercard):</label>
                    <div className="relative">
                      <input
                        type="text"
                        required
                        inputMode="numeric"
                        value={numeroTarjeta}
                        onChange={handleNumeroTarjetaChange}
                        placeholder="4557 0000 0000 0000"
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono focus:border-blue-500 focus:outline-none"
                      />
                      <span className="absolute right-3 top-2 text-[10px] font-bold text-slate-400 uppercase">
                        {numeroTarjeta.startsWith('4') ? 'VISA' : numeroTarjeta.startsWith('5') ? 'MC' : 'DÉBITO/CRÉDITO'}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Vencimiento (MM/AA):</label>
                      <input
                        type="text"
                        required
                        inputMode="numeric"
                        value={expiracion}
                        onChange={handleExpiracionChange}
                        placeholder="12/28"
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono text-center focus:border-blue-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">CVV / CVC (3 dígitos):</label>
                      <input
                        type="password"
                        required
                        maxLength={4}
                        inputMode="numeric"
                        value={cvv}
                        onChange={(e) => setCvv(e.target.value.replace(/\D/g, ''))}
                        placeholder="•••"
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono text-center focus:border-blue-500 focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
              ) : (
                /* Campos para Yape / Plin */
                <div className="space-y-3 pt-1">
                  <div className="rounded-xl border border-purple-200 bg-purple-50/60 p-3.5 text-center space-y-2">
                    <p className="text-xs font-bold text-purple-900">Escanee el código QR institucional de Yape:</p>
                    <div className="mx-auto flex h-28 w-28 items-center justify-center rounded-lg bg-white p-2 border border-purple-200 shadow-xs">
                      {/* Representación visual institucional QR */}
                      <div className="text-[9px] font-mono font-bold text-purple-900 text-center leading-tight">
                        <QrCode className="w-16 h-16 mx-auto text-purple-800 mb-1" />
                        <span>IESTP SUIZA</span>
                      </div>
                    </div>
                    <p className="text-[11px] text-purple-800">
                      Número Institucional: <strong className="font-mono">961 000 123</strong>
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Número de Celular que emitió el Yape:</label>
                    <input
                      type="text"
                      required
                      inputMode="numeric"
                      maxLength={9}
                      value={numeroYape}
                      onChange={(e) => setNumeroYape(e.target.value.replace(/\D/g, ''))}
                      placeholder="987654321"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono focus:border-purple-500 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Código de Aprobación de la App (Opcional):</label>
                    <input
                      type="text"
                      value={codigoAprobacion}
                      onChange={(e) => setCodigoAprobacion(e.target.value.toUpperCase())}
                      placeholder="Ej. YP-849201"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono uppercase focus:border-purple-500 focus:outline-none"
                    />
                  </div>
                </div>
              )}

              {/* Correo de Notificación */}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Correo para Envío del Recibo Oficial:</label>
                <input
                  type="email"
                  value={correo}
                  onChange={(e) => setCorreo(e.target.value)}
                  placeholder="ciudadano@ejemplo.com"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-blue-500 focus:outline-none"
                />
              </div>

              {/* Botón de Confirmación */}
              <div className="pt-2">
                <button
                  type="submit"
                  disabled={procesando}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-3 text-xs font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50 transition cursor-pointer"
                >
                  {procesando ? (
                    <>
                      <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-white border-t-transparent" />
                      <span>Procesando pago seguro…</span>
                    </>
                  ) : (
                    <>
                      <span>Confirmar y Pagar S/ {importeFormateado} {moneda}</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </div>

              <p className="text-[10px] text-center text-slate-500 leading-snug">
                🔒 Pago procesado en tiempo real. Se emite el Recibo Oficial con Código de Verificación Digital (CVD).
              </p>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
