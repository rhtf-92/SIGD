import type { ContextoTupa } from "./tupa.dto";
import { FechaRutaDoc } from "./RutaDocEstado";
import { etiquetaExpediente } from "../../../utils/expedientePresentacion";

function ValorTexto({ valor }: { valor: string | null }) {
  return valor ? <span>{valor}</span> : <span>No disponible</span>;
}

function Requisitos({ requisitos }: { requisitos: ContextoTupa["requisitos"] }) {
  if (!requisitos || requisitos.length === 0) return <span>No disponible</span>;
  return <ul className="list-disc space-y-1 pl-5">
    {requisitos.map((requisito, indice) => <li key={indice}>
      {typeof requisito === "string" || typeof requisito === "number"
        ? String(requisito)
        : JSON.stringify(requisito)}
    </li>)}
  </ul>;
}

/**
 * Contexto TUPA de solo lectura. Muestra únicamente los datos institucionales
 * persistidos del vínculo raíz sin exponer UUIDs internos.
 */
export default function RutaDocTupa({ datos }: { datos: ContextoTupa }) {
  return <>
    <dl aria-label="Contexto TUPA del expediente" className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 rounded-xl border border-slate-200 bg-white p-4 text-xs">
      <div><dt className="font-semibold text-slate-500">Código</dt>
        <dd className="font-semibold text-slate-900">{datos.codigo ? <ValorTexto valor={datos.codigo} /> : <span>No disponible</span>}</dd></div>
      <div><dt className="font-semibold text-slate-500">Versión</dt>
        <dd className="text-slate-800"><ValorTexto valor={datos.version} /></dd></div>
      <div className="sm:col-span-2"><dt className="font-semibold text-slate-500">Denominación</dt>
        <dd className="font-medium text-slate-900">{datos.denominacion}</dd></div>
      <div><dt className="font-semibold text-slate-500">Monto</dt>
        <dd className="text-slate-800"><ValorTexto valor={datos.monto} /></dd></div>
      <div><dt className="font-semibold text-slate-500">Fuente</dt>
        <dd className="text-slate-800">{datos.fuente}</dd></div>
      <div><dt className="font-semibold text-slate-500">Página</dt>
        <dd className="text-slate-800">{datos.pagina}</dd></div>
      <div><dt className="font-semibold text-slate-500">Revisión</dt>
        <dd className="text-slate-800">{datos.revision}</dd></div>
      <div><dt className="font-semibold text-slate-500">Estado de validación</dt>
        <dd className="text-slate-800">{etiquetaExpediente(datos.estadoValidacion)}</dd></div>
      <div><dt className="font-semibold text-slate-500">Vinculado en</dt>
        <dd className="text-slate-800"><FechaRutaDoc valor={datos.vinculadoEn} /></dd></div>
      <div className="sm:col-span-2"><dt className="font-semibold text-slate-500">Requisitos</dt>
        <dd className="text-slate-800"><Requisitos requisitos={datos.requisitos} /></dd></div>
    </dl>
  </>;
}
