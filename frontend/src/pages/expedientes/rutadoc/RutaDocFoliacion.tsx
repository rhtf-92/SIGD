import type { Folios } from "./rutadoc.dto";

export default function RutaDocFoliacion({ datos }: { datos: Folios }) {
  if (!datos.length) return <p className="text-xs text-slate-600">Sin documentos foliados.</p>;
  return (
    <ul className="space-y-2">
      {datos.map((f) => (
        <li key={f.idDocumento} className="rounded-xl border border-slate-200 bg-white p-3.5 text-xs space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-semibold text-slate-900 break-words">{f.nombre ?? "Documento sin nombre registrado"}</p>
            <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 shrink-0">
              {f.rango} · {f.cantidadFolios} {f.cantidadFolios === 1 ? "folio" : "folios"}
            </span>
          </div>
          <p className="text-slate-600">
            Tipo documental: <span className="font-medium text-slate-800">{f.tipo ?? "Documento del expediente"}</span>
          </p>
          {f.checksumSha256 && (
            <details className="pt-0.5 text-[11px] text-slate-500">
              <summary className="cursor-pointer font-medium text-slate-600 hover:text-slate-900">
                Ver huella de integridad (SHA-256)
              </summary>
              <code className="mt-1 block break-all rounded bg-slate-50 border border-slate-200 p-1.5 font-mono text-[10px] text-slate-700">
                {f.checksumSha256}
              </code>
            </details>
          )}
        </li>
      ))}
    </ul>
  );
}
