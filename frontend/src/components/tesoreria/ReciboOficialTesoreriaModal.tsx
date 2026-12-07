import React, { useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import logoSuiza from '../../assets/sigd/logo-suiza.webp';
import { formatearSoles, montoEnLetras } from '../../utils/monedaUtils';
import { obtenerUrlBaseQr } from '../../utils/urlVerificacionQr';
import { descargarBoletaPagoA5Pdf } from '../../utils/generarBoletaPagoA5Pdf';

export interface DatosReciboOficial {
  codigoRecibo?: string | null;
  codigoPago: string;
  codigoExpediente: string;
  solicitanteNombre: string;
  documentoEnmascarado: string;
  concepto: string;
  codigoTupa?: string | null;
  monto: number;
  metodoPago?: string | null;
  referenciaOperacion?: string | null;
  paymentProvider?: string | null;
  montoRecibido?: number | null;
  vuelto?: number | null;
  tesoreroNombre?: string | null;
  fechaPago?: string | null;
  fechaCreacion?: string | null;
}

interface ReciboOficialTesoreriaModalProps {
  abierto: boolean;
  onCerrar: () => void;
  datos: DatosReciboOficial | null;
}

export const ReciboOficialTesoreriaModal: React.FC<ReciboOficialTesoreriaModalProps> = ({
  abierto,
  onCerrar,
  datos,
}) => {
  const [descargandoPdf, setDescargandoPdf] = useState(false);
  const [mensajeDescarga, setMensajeDescarga] = useState<{ tipo: 'ok' | 'error'; texto: string } | null>(null);

  if (!abierto || !datos) return null;

  const fechaMostrar = datos.fechaPago || datos.fechaCreacion || new Date().toISOString();
  const fechaFormateada = new Date(fechaMostrar).toLocaleString('es-PE', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  const textoEnLetras = montoEnLetras(datos.monto);
  const montoFormateado = formatearSoles(datos.monto);
  const numRecibo = datos.codigoRecibo || 'REC-2026-OFICIAL';
  const codigoTupaLimpio = (datos.codigoTupa || 'TUPA-2026')
    .replace(/^p\d+-fila-(\d+)$/i, 'TUPA-$1')
    .toUpperCase();
  const qrValidationUrl = `${obtenerUrlBaseQr()}/verificar-recibo/${encodeURIComponent(numRecibo)}?exp=${encodeURIComponent(datos.codigoExpediente)}&monto=${encodeURIComponent(datos.monto.toFixed(2))}&orden=${encodeURIComponent(datos.codigoPago)}`;

  const metodoPagoTexto =
    datos.metodoPago === 'EFECTIVO'
      ? 'Efectivo en Ventanilla'
      : datos.metodoPago === 'YAPE'
        ? `Yape (Op. ${datos.referenciaOperacion || datos.codigoPago})`
        : datos.paymentProvider === 'DEMO_QR'
          ? 'QR Automático (Sandbox)'
          : 'QR Digital';

  const handleDescargarPdfA5 = async () => {
    setDescargandoPdf(true);
    setMensajeDescarga(null);
    try {
      await descargarBoletaPagoA5Pdf(datos);
      setMensajeDescarga({
        tipo: 'ok',
        texto: 'Boleta de pago A5 (PDF) generada y descargada correctamente.',
      });
    } catch (err) {
      const detalle = err instanceof Error ? err.message : 'Error inesperado al generar el PDF.';
      setMensajeDescarga({
        tipo: 'error',
        texto: `No se pudo descargar el PDF: ${detalle}`,
      });
    } finally {
      setDescargandoPdf(false);
    }
  };

  return (
    <div
      data-print-target="recibo-voucher"
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/65 backdrop-blur-xs p-3 sm:p-4 print:static print:inset-auto print:bg-transparent print:p-0 print:block"
      role="dialog"
      aria-modal="true"
      aria-labelledby="recibo-titulo-modal"
    >
      {/* Regla de impresión para Hoja A5 exacta (148 mm x 210 mm) */}
      <style>{`
        @media print {
          @page {
            size: A5 portrait;
            margin: 6mm;
          }
        }
      `}</style>

      {/* Contenedor Hoja A5 (148 mm de ancho proporcional = 559px en pantalla, 148mm exactos en impresión) */}
      <div
        data-print-target="recibo-card"
        className="relative w-full max-w-[560px] rounded-xl border-2 border-[#052c65] bg-white shadow-2xl overflow-hidden print:w-[136mm] print:max-w-[136mm] print:mx-auto print:rounded-none print:border-2 print:border-slate-900 print:shadow-none break-inside-avoid text-slate-900"
      >
        {/* Cinta Tricolor Institucional Superior IESTP "Suiza" */}
        <div className="h-1.5 w-full bg-gradient-to-r from-[#052c65] via-[#d60d70] to-[#eab308]" />

        {/* Marca de Agua Institucional Central Sutil */}
        <img
          src={logoSuiza}
          alt=""
          aria-hidden="true"
          className="pointer-events-none select-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-52 h-52 object-contain opacity-[0.04]"
        />

        <div className="relative p-4 sm:p-5 space-y-3 print:p-3 print:space-y-2.5">
          {/* Etiqueta superior del comprobante */}
          <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-slate-500 border-b border-slate-200 pb-1.5 print:hidden">
            <span>Comprobante Oficial de Tesorería · IESTP «Suiza» de Pucallpa</span>
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[10px] font-extrabold text-emerald-800 border border-emerald-300">
              ✓ Pago Confirmado
            </span>
          </div>

          {/* 1. CABECERA OFICIAL CUADRADA EN 2 BLOQUES SIMÉTRICOS */}
          <div className="grid grid-cols-12 border border-slate-300 rounded-lg overflow-hidden bg-white">
            {/* Bloque Izquierdo: Escudo + Membrete Institucional */}
            <div className="col-span-12 sm:col-span-8 flex items-center gap-2.5 p-2.5 border-b sm:border-b-0 sm:border-r border-slate-300">
              <img
                src={logoSuiza}
                alt="Escudo Oficial IESTP Suiza"
                className="w-13 h-13 object-contain shrink-0 rounded-lg border border-slate-200 bg-slate-50 p-1"
              />
              <div className="min-w-0 space-y-0.5 leading-tight">
                <p className="text-[9px] uppercase font-extrabold text-slate-500 tracking-wide">
                  Gobierno Regional de Ucayali · DRE Ucayali
                </p>
                <h1 className="text-xs sm:text-[13px] font-black text-[#052c65] tracking-tight">
                  IESTP «SUIZA» — PUCALLPA
                </h1>
                <p className="text-[10px] font-bold text-emerald-800">
                  Unidad de Tesorería y Caja · R.D. N° 0778-2006-ED
                </p>
                <p className="text-[9px] text-slate-500 font-medium truncate">
                  Av. Túpac Amaru Km. 4.200, Coronel Portillo — Ucayali
                </p>
              </div>
            </div>

            {/* Bloque Derecho: Recuadro Oficial R.U.C. y N° de Boleta/Recibo */}
            <div className="col-span-12 sm:col-span-4 flex flex-col justify-between bg-slate-50 text-center">
              <div className="py-1 px-2 border-b border-slate-300">
                <p className="text-[11px] font-mono font-black text-[#052c65]">
                  R.U.C. 20496155601
                </p>
              </div>
              <div className="bg-[#052c65] py-1 px-2 text-white">
                <p
                  id="recibo-titulo-modal"
                  className="text-[10px] font-black uppercase tracking-wider"
                >
                  RECIBO DE CAJA
                </p>
              </div>
              <div className="py-1 px-2 border-t border-slate-300 bg-white">
                <p className="text-[11px] font-mono font-black text-slate-900">
                  N° {numRecibo}
                </p>
              </div>
            </div>
          </div>

          {/* 2. CUADRÍCULA DE DATOS DEL ADMINISTRADO Y EXPEDIENTE (100% CUADRADA) */}
          <div className="border border-slate-300 rounded-lg overflow-hidden text-xs">
            <div className="bg-[#052c65] px-3 py-1 text-[10px] font-extrabold uppercase tracking-wider text-white">
              I. Datos del Administrado y Operación de Recaudación
            </div>
            <div className="grid grid-cols-2 divide-x divide-y divide-slate-300 bg-white">
              <div className="p-2">
                <span className="block text-[9px] font-bold uppercase text-slate-500">
                  Fecha y Hora de Emisión
                </span>
                <span className="font-semibold text-[11px] text-slate-900">
                  {fechaFormateada}
                </span>
              </div>
              <div className="p-2">
                <span className="block text-[9px] font-bold uppercase text-slate-500">
                  N° Orden de Pago
                </span>
                <span className="font-mono font-extrabold text-[11px] text-[#052c65]">
                  {datos.codigoPago}
                </span>
              </div>
              <div className="p-2 bg-slate-50/60">
                <span className="block text-[9px] font-bold uppercase text-slate-500">
                  Expediente Vinculado (CUT)
                </span>
                <span className="font-mono font-extrabold text-[11px] text-slate-900">
                  {datos.codigoExpediente}
                </span>
              </div>
              <div className="p-2 bg-slate-50/60">
                <span className="block text-[9px] font-bold uppercase text-slate-500">
                  Doc. Identidad (DNI / RUC)
                </span>
                <span className="font-mono font-bold text-[11px] text-slate-800">
                  {datos.documentoEnmascarado}
                </span>
              </div>
              <div className="p-2">
                <span className="block text-[9px] font-bold uppercase text-slate-500">
                  Administrado(a) / Solicitante
                </span>
                <span className="font-extrabold text-[11px] text-slate-900 uppercase block truncate">
                  {datos.solicitanteNombre}
                </span>
              </div>
              <div className="p-2">
                <span className="block text-[9px] font-bold uppercase text-slate-500">
                  Modalidad / Canal de Pago
                </span>
                <span className="font-bold text-[11px] text-emerald-800">
                  {metodoPagoTexto}
                </span>
              </div>
            </div>
          </div>

          {/* 3. TABLA CUADRADA DE LIQUIDACIÓN TUPA 2026 */}
          <div className="border border-slate-300 rounded-lg overflow-hidden text-xs">
            <div className="bg-[#052c65] px-3 py-1 text-[10px] font-extrabold uppercase tracking-wider text-white">
              II. Detalle de Liquidación de Tasa / Derecho de Trámite (TUPA 2026)
            </div>
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-100 border-b border-slate-300 text-[#052c65] font-extrabold text-[10px] uppercase divide-x divide-slate-300">
                  <th className="py-1.5 px-2 w-12 text-center">Cant.</th>
                  <th className="py-1.5 px-2.5 w-24 text-center">Cód. TUPA</th>
                  <th className="py-1.5 px-2.5">Concepto / Procedimiento TUPA</th>
                  <th className="py-1.5 px-2.5 text-right w-24">Importe</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-300 bg-white">
                <tr className="divide-x divide-slate-300">
                  <td className="py-2.5 px-2 text-center font-mono font-bold text-slate-900">
                    01
                  </td>
                  <td className="py-2.5 px-2.5 text-center font-mono font-extrabold text-[#052c65] text-[11px]">
                    {codigoTupaLimpio}
                  </td>
                  <td className="py-2.5 px-2.5">
                    <p className="font-bold text-slate-900 text-[11px] leading-snug">
                      {datos.concepto}
                    </p>
                    <p className="text-[9px] text-slate-500 mt-0.5">
                      Inafecto / Exonerado de IGV (Art. 19 Constitución Política del Perú)
                    </p>
                  </td>
                  <td className="py-2.5 px-2.5 text-right font-mono font-black text-slate-900 text-xs">
                    {montoFormateado}
                  </td>
                </tr>
              </tbody>
              <tfoot>
                <tr className="border-t border-slate-300 divide-x divide-slate-300">
                  <td
                    colSpan={3}
                    className="py-2 px-2.5 text-[10px] font-extrabold text-slate-700 uppercase bg-slate-50"
                  >
                    {textoEnLetras}
                  </td>
                  <td className="py-2 px-2.5 text-right font-mono font-black text-sm bg-[#052c65] text-white whitespace-nowrap">
                    {montoFormateado}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          {/* 4. FRANJA CUADRADA DE CONCILIACIÓN DE CAJA (3 COLUMNAS) */}
          <div className="grid grid-cols-3 divide-x divide-slate-300 border border-slate-300 rounded-lg bg-slate-50 text-[10px] font-mono font-bold text-center">
            <div className="py-1.5 px-2 text-slate-700">
              {datos.metodoPago === 'EFECTIVO' && datos.montoRecibido
                ? `Efectivo: ${formatearSoles(datos.montoRecibido)}`
                : 'Moneda: Soles (PEN)'}
            </div>
            <div className="py-1.5 px-2 text-slate-700">
              {datos.metodoPago === 'EFECTIVO' && datos.montoRecibido
                ? `Vuelto: ${formatearSoles(datos.vuelto || 0)}`
                : 'Tasa Oficial TUPA 2026'}
            </div>
            <div className="py-1.5 px-2 text-emerald-800 bg-emerald-50/70">
              ESTADO: CANCELADO ✓
            </div>
          </div>

          {/* 5. PIE CUADRADO DE BOLETA A5: QR + SELLO DE CAJA + FIRMA TESORERÍA */}
          <div className="grid grid-cols-12 divide-y sm:divide-y-0 sm:divide-x divide-slate-300 border border-slate-300 rounded-lg bg-white overflow-hidden">
            {/* Celda 1: Código QR y Verificación Móvil */}
            <div className="col-span-12 sm:col-span-5 flex items-center gap-2.5 p-2.5">
              <div
                data-qr-boleta-sigd="true"
                className="border border-slate-300 p-1 rounded bg-white shrink-0"
              >
                <QRCodeSVG value={qrValidationUrl} size={56} level="M" />
              </div>
              <div className="text-[9px] text-slate-600 leading-tight space-y-0.5">
                <p className="font-extrabold text-[#052c65] uppercase">
                  Constancia Digital SIGD
                </p>
                <p>Escanee con su celular para validar autenticidad.</p>
                <p className="font-mono font-bold text-emerald-800">
                  TUO Ley N° 27444 · LPAG
                </p>
              </div>
            </div>

            {/* Celda 2: Sello Institucional de Caja "CANCELADO" */}
            <div className="col-span-6 sm:col-span-3 flex items-center justify-center p-2 bg-slate-50/50">
              <div className="w-full rounded border-2 border-emerald-700 px-2 py-1 text-center leading-tight">
                <p className="text-[8px] font-black uppercase text-emerald-800">
                  IESTP «SUIZA»
                </p>
                <p className="text-[8px] font-bold uppercase text-[#052c65]">
                  Tesorería y Caja
                </p>
                <p className="text-[10px] font-black uppercase tracking-wider text-emerald-700 my-0.5">
                  CANCELADO
                </p>
                <p className="text-[8px] font-mono text-slate-500">
                  {fechaFormateada.split(',')[0]}
                </p>
              </div>
            </div>

            {/* Celda 3: Sello Oficial de Firma Digital Institucional con Logo Oficial IESTP "Suiza" (Ley N° 27269 / IOFE RENIEC) */}
            <div className="col-span-6 sm:col-span-4 flex flex-col justify-center p-2 bg-white">
              <div className="flex items-stretch overflow-hidden rounded-xs border-[1.5px] border-[#052c65] bg-white shadow-2xs">
                <div className="w-1 shrink-0 bg-[#a3141c]" aria-hidden="true" />
                <div className="w-0.5 shrink-0 bg-[#eab308]" aria-hidden="true" />
                <div className="flex flex-1 items-center gap-2 px-2 py-1.5 min-w-0">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded border border-slate-200 bg-slate-50 p-0.5">
                    <img
                      src={logoSuiza}
                      alt='Logo Oficial IESTP "Suiza"'
                      className="h-full w-full object-contain"
                    />
                  </div>

                  <div className="min-w-0 flex-1 text-left leading-[1.18]">
                    <p className="text-[8.5px] font-black tracking-tight text-[#052c65] uppercase">
                      FIRMA DIGITAL
                    </p>
                    <p className="text-[6.6px] text-slate-600">
                      Firmado digitalmente por:
                    </p>
                    <p className="text-[7.2px] font-extrabold text-slate-950 uppercase truncate">
                      {(datos.tesoreroNombre || 'UNIDAD DE TESORERÍA Y CAJA').toUpperCase()}
                    </p>
                    <p className="text-[6.5px] font-bold text-[#052c65]">
                      RUC: 20496155601
                    </p>
                    <p className="text-[6.3px] text-slate-600 truncate">
                      Fecha: {fechaFormateada}
                    </p>
                    <p className="text-[6.3px] text-slate-600">
                      Motivo: Conformidad de recaudación
                    </p>
                    <p className="text-[6.5px] font-bold text-[#a3141c]">
                      Entidad: IESTP «Suiza» · RENIEC
                    </p>
                  </div>
                </div>
              </div>
              <p className="mt-1 text-[7.5px] text-slate-500 font-semibold text-center">
                Sello Electrónico de Caja · Ley N° 27269
              </p>
            </div>
          </div>

          <p className="text-[8.5px] text-slate-500 text-center font-medium">
            Comprobante oficial de recaudación válido para tramitación académica y administrativa · IESTP «Suiza» de Pucallpa.
          </p>

          {mensajeDescarga && (
            <div
              role="status"
              className={`rounded-lg border px-3 py-1.5 text-[11px] font-semibold print:hidden ${
                mensajeDescarga.tipo === 'ok'
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                  : 'border-red-300 bg-red-50 text-red-900'
              }`}
            >
              {mensajeDescarga.texto}
            </div>
          )}

          {/* Botones de Acción (ocultos al imprimir) */}
          <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-200 print:hidden">
            <button
              type="button"
              onClick={onCerrar}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition cursor-pointer"
            >
              Cerrar
            </button>
            <button
              type="button"
              disabled={descargandoPdf}
              onClick={() => void handleDescargarPdfA5()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-800 bg-blue-50 px-3.5 py-1.5 text-xs font-bold text-blue-950 hover:bg-blue-100 transition cursor-pointer disabled:opacity-50"
            >
              <span>📥</span>
              <span>{descargandoPdf ? 'Generando PDF...' : 'Descargar Boleta de Pago (PDF)'}</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#052c65] px-4 py-1.5 text-xs font-bold text-white hover:bg-slate-900 transition shadow-xs cursor-pointer"
            >
              <span>🖨️</span>
              <span>Imprimir Comprobante</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ReciboOficialTesoreriaModal;
