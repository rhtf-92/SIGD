import { useCallback, useEffect, useState } from 'react';
import { apiClient } from '../../api/client';

type Solicitud={id:string;codigo:string;estado:string;motivo:string;sustento:string;importe:string;cut:string|null;
  administrado:string|null;id_documento:string|null;numero_recibo:string|null;recibo:string|null;fecha_operacion:string|null;
  recibo_documento_id:string|null;recibo_nombre:string|null;recibo_paginas:number|null;sustento_documento:string|null;sustento_nombre:string|null;sustento_paginas:number|null;orden_devolucion:string|null};
type DocumentoSustento={documentoId:string;nombre:string;paginas:number;folioInicio:number;folioFin:number;etapa:string};
const acciones:Record<string,string[]>={SOLICITADA:['EN_EVALUACION'],EN_EVALUACION:['OBSERVADA','PENDIENTE_APROBACION','RECHAZADA'],OBSERVADA:['EN_EVALUACION'],PENDIENTE_APROBACION:['APROBADA','RECHAZADA']};
function describirErrorBandejaDevoluciones(err: unknown): string {
 const e = err as { status?: number; response?: { status?: number; data?: { detail?: string; message?: string; problemDetails?: { detail?: string } } }; message?: string };
 const status = e?.status ?? e?.response?.status;
 if (status === 401 || status === 403) {
  return 'Acceso no autorizado: su cuenta o contexto activo no cuenta con facultades para revisar la bandeja de devoluciones.';
 }
 if (typeof status === 'number' && status >= 500) {
  return 'Error del servidor institucional al cargar la bandeja de devoluciones. Intente nuevamente.';
 }
 if (typeof status === 'number' && status >= 400) {
  return e?.response?.data?.problemDetails?.detail || e?.response?.data?.detail || e?.response?.data?.message || 'No se pudo cargar la bandeja de devoluciones.';
 }
 return 'Error de comunicación con el servidor al cargar la bandeja de devoluciones. Verifique la conexión e intente nuevamente.';
}

export default function DevolucionesMesaPartes(){
 const [items,setItems]=useState<Solicitud[]>([]),[cargando,setCargando]=useState(true),[error,setError]=useState(''),[motivos,setMotivos]=useState<Record<string,string>>({}),[aviso,setAviso]=useState('');
 const cargar=useCallback(async()=>{setCargando(true);setError('');try{const r=await apiClient.get<Solicitud[]>('/api/v1/tramites/devoluciones');setItems(Array.isArray(r.data)?r.data:[]);}catch(err){setError(describirErrorBandejaDevoluciones(err));}finally{setCargando(false);}},[]);
 useEffect(()=>{void cargar();},[cargar]);
 async function resolver(s:Solicitud,estado:string){const motivo=motivos[s.id]?.trim()??'';if(motivo.length<10){setAviso('Escriba un fundamento de al menos 10 caracteres.');return;}setAviso('');try{await apiClient.post(`/api/v1/tramites/devoluciones/${s.id}/revision`,{estado,motivo});setAviso(`Solicitud ${s.codigo}: ${estado.replaceAll('_',' ').toLowerCase()}.`);await cargar();}catch{setAviso('No se pudo registrar la actuación. Verifique el estado y su autorización.');}}
 async function abrirDocumento(s:Solicitud,id:string){try{const r=await apiClient.get<{url:string}>(`/api/v1/tramites/devoluciones/${s.id}/documentos/${id}`);window.open(r.data.url,'_blank','noopener,noreferrer');}catch{setAviso('No se pudo abrir el documento asociado.');}}
 return <section className="mx-auto my-6 max-w-5xl rounded-xl border border-slate-200 bg-white p-5 shadow-sm" aria-labelledby="devoluciones-mp-title">
  <div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-wide text-blue-700">Mesa de Partes</p><h2 id="devoluciones-mp-title" className="text-lg font-bold text-slate-900">Revisión de solicitudes de devolución</h2></div><button type="button" onClick={()=>void cargar()} disabled={cargando} className="rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-50 cursor-pointer">Actualizar bandeja</button></div>
  {aviso&&<p role="status" className="mt-3 rounded-lg bg-blue-50 p-3 text-sm text-blue-900">{aviso}</p>}{error&&<p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}{cargando&&<p className="mt-4 text-sm text-slate-600">Cargando solicitudes…</p>}
  {!cargando&&!error&&items.length===0&&<p className="mt-4 text-sm text-slate-600">No hay solicitudes de devolución pendientes.</p>}
  <div className="mt-4 space-y-4">{items.map(s=><article key={s.id} className="rounded-lg border border-slate-200 p-4">
   <div className="flex flex-wrap justify-between gap-2"><h3 className="font-bold">{s.codigo} · {s.estado.replaceAll('_',' ')}</h3><span className="font-semibold">S/ {s.importe}</span></div>
   <dl className="mt-2 grid gap-2 text-sm sm:grid-cols-2"><div><dt className="text-slate-500">CUT / expediente</dt><dd>{s.cut??'No vinculado'}</dd></div><div><dt className="text-slate-500">Administrado</dt><dd>{s.administrado??'No disponible'}{s.id_documento?` · ${s.id_documento}`:''}</dd></div><div><dt className="text-slate-500">Motivo</dt><dd>{s.motivo}</dd></div><div><dt className="text-slate-500">Sustento</dt><dd>{s.sustento}</dd></div><div><dt className="text-slate-500">Recibo original</dt><dd>{s.recibo??'No disponible'}{s.numero_recibo?` · N.° ${s.numero_recibo}`:''}{s.fecha_operacion?` · ${new Date(s.fecha_operacion).toLocaleString('es-PE')}`:''}</dd></div></dl>
  <div className="mt-3 flex flex-wrap gap-2">{s.recibo_documento_id&&<button className="rounded border px-3 py-2 text-sm" onClick={()=>void abrirDocumento(s,s.recibo_documento_id!)}>Ver recibo {s.recibo_paginas?`(${s.recibo_paginas} pág.)`:''}</button>}{(s as Solicitud&{documentos_sustento?:DocumentoSustento[]}).documentos_sustento?.map(doc=><button key={doc.documentoId} className="rounded border px-3 py-2 text-sm" onClick={()=>void abrirDocumento(s,doc.documentoId)}>Ver {doc.etapa==='SUBSANACION'?'subsanación':'sustento'}: {doc.nombre} · {doc.paginas} págs. · folios {doc.folioInicio}–{doc.folioFin}</button>)}</div>
   {acciones[s.estado]&&<div className="mt-4 grid gap-2 sm:grid-cols-[1fr_auto]" ><textarea aria-label={`Fundamento ${s.codigo}`} value={motivos[s.id]??''} onChange={e=>setMotivos(x=>({...x,[s.id]:e.target.value}))} className="rounded border p-2 text-sm" minLength={10} placeholder="Fundamento de evaluación, observación, rechazo o aprobación"/><div className="flex flex-wrap gap-2">{acciones[s.estado].map(a=><button key={a} onClick={()=>void resolver(s,a)} className={`rounded-lg px-3 py-2 text-sm font-semibold ${a==='RECHAZADA'?'bg-red-700 text-white':'bg-blue-700 text-white'}`}>{a.replaceAll('_',' ')}</button>)}</div></div>}
   {s.orden_devolucion&&<p className="mt-3 text-sm font-semibold text-emerald-800">Orden autorizada: {s.orden_devolucion} · Tesorería puede ejecutar la devolución.</p>}
  </article>)}</div>
 </section>;
}
