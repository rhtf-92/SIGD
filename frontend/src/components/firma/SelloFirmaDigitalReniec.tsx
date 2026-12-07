import React from 'react';
import logoSuiza from '../../assets/sigd/logo-suiza.webp';

export interface SelloFirmaDigitalReniecProps {
  firmanteNombre: string;
  firmanteDni?: string;
  fechaTexto?: string;
  motivo?: string;
  entidad?: string;
  cvd?: string;
  mostrarBarraAdobe?: boolean;
}

/**
 * Representación gráfica oficial de Firma Digital estilo RENIEC / IOFE / Adobe Acrobat
 * con el Logo Oficial del IESTP "Suiza" de Pucallpa y marco institucional (Ley N° 27269).
 */
export const SelloFirmaDigitalReniec: React.FC<SelloFirmaDigitalReniecProps> = ({
  firmanteNombre,
  firmanteDni,
  fechaTexto,
  motivo = 'Soy el autor del documento',
  entidad = 'IESTP "Suiza" · RENIEC',
  cvd,
  mostrarBarraAdobe = true,
}) => {
  const fechaMostrada =
    fechaTexto ||
    `${new Date().toLocaleString('es-PE', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    })} -0500`;

  return (
    <div className="space-y-2.5">
      {mostrarBarraAdobe && (
        <div className="flex items-center justify-between gap-2 rounded-md border border-emerald-300 bg-[#e8f5e9] px-3 py-1.5 text-[11.5px] text-emerald-950 shadow-2xs">
          <div className="flex items-center gap-2 font-semibold">
            <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-emerald-600 text-[10px] font-bold text-white">
              ✓
            </span>
            <span>Firmado digitalmente y todas las firmas son válidas.</span>
          </div>
          <span className="font-mono text-[10.5px] font-bold text-emerald-800">
            IOFE · Ley N° 27269
          </span>
        </div>
      )}

      {/* Sello rectangular oficial con borde institucional azul/carmesí y Logo Oficial IESTP "Suiza" */}
      <div className="mx-auto flex max-w-[420px] items-stretch overflow-hidden rounded-sm border-2 border-[#052c65] bg-white shadow-sm">
        <div className="w-1.5 shrink-0 bg-[#a3141c]" aria-hidden="true" />
        <div className="w-0.5 shrink-0 bg-[#eab308]" aria-hidden="true" />

        <div className="flex flex-1 items-center gap-3 px-3 py-2.5">
          <div className="flex h-[74px] w-[74px] shrink-0 items-center justify-center rounded border border-slate-200 bg-slate-50 p-1">
            <img
              src={logoSuiza}
              alt='Logo Oficial IESTP "Suiza" de Pucallpa'
              className="h-full w-full object-contain"
            />
          </div>

          <div className="h-[68px] w-px shrink-0 bg-slate-200" aria-hidden="true" />

          {/* Glosa oficial de Firma Digital */}
          <div className="min-w-0 flex-1 leading-tight text-slate-900">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[12.5px] font-black tracking-tight text-[#052c65] uppercase">
                FIRMA DIGITAL
              </span>
              <span className="rounded border border-emerald-400 bg-emerald-50 px-1.5 py-0.5 text-[8.5px] font-bold text-emerald-800">
                LEY 27269
              </span>
            </div>
            <div className="mt-0.5 text-[10px] text-slate-600">
              Firmado digitalmente por:
            </div>
            <div className="text-[10.8px] font-extrabold leading-snug text-slate-950 uppercase break-words">
              {firmanteNombre || 'TITULAR DNIE'}
            </div>
            {firmanteDni && (
              <div className="text-[10px] font-bold text-[#052c65]">
                DNI: {firmanteDni}
              </div>
            )}
            <div className="text-[9.6px] text-slate-700">
              Fecha: {fechaMostrada}
            </div>
            <div className="text-[9.6px] text-slate-700">
              Motivo: {motivo}
            </div>
            <div className="text-[10px] font-bold text-[#a3141c]">
              Entidad: {entidad}
            </div>
          </div>
        </div>
      </div>

      {cvd && (
        <div className="text-center text-[10.5px] text-emerald-900">
          Código de Verificación Digital (CVD): <strong className="font-mono">{cvd}</strong> · Evidencia inmutable registrada en PDF y base de datos.
        </div>
      )}
    </div>
  );
};

export default SelloFirmaDigitalReniec;
