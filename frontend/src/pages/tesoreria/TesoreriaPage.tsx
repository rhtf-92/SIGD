import { CajaTesoreria,CobroEfectivo } from '../../components/tesoreria/CajaTesoreria';
import { ModalCobroPresencial } from '../../components/tesoreria/ModalCobroPresencial';
import { ComprobantePreviewModal } from '../../components/tesoreria/ComprobantePreviewModal';
import { PagosDirectosPanel } from '../../components/tesoreria/PagosDirectosPanel';
import { useEffect, useState } from 'react';
import { Link,useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '../../stores/authStore';
import { descargarDocumentoSeguro } from '../../services/descargaDocumentoService';
import { tesGet,tesPost,cargarDocumentoFinanciero,claveSolicitudTesoreria,condicionDeTarifa,saldoDevolucion,descargarConstanciaDevolucion,type CapacidadesFinancieras,type CatalogoFinanciero,type OrdenFinanciera,type TarifaAdministrativa,type DetalleFinanciero,type ReporteFinanciero } from '../../services/tesoreriaService';

const tabs=['Resumen','Pagos','Pagos directos','Comprobantes','Devoluciones','Caja y movimientos','Reportes'] as const;
const estadosPago=['PENDIENTE','REGISTRADO','EN_VERIFICACION','VERIFICADO','OBSERVADO','RECHAZADO','ANULADO'];
const fmt=(value:string)=>new Intl.DateTimeFormat('es-PE',{timeZone:'America/Lima',dateStyle:'short',timeStyle:'short'}).format(new Date(value));
const input='w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm';
const button='rounded-lg bg-[#004D9E] px-4 py-2 text-sm font-semibold text-white hover:bg-[#003B7A] disabled:opacity-50 cursor-pointer';
const card='rounded-xl border border-slate-200 bg-white p-5 shadow-sm';
function campo(form:HTMLFormElement,name:string):string{return String(new FormData(form).get(name)??'').trim();}
async function archivo(form:HTMLFormElement,name='archivo',obligatorio=true):Promise<string|undefined>{
 const file=new FormData(form).get(name);if(file instanceof File&&file.size)return(await cargarDocumentoFinanciero(file)).id;
 if(obligatorio)throw new Error('Adjunte el documento sustentatorio en PDF.');return undefined;
}
function Campo({titulo,name,type='text',required=true,...props}:{titulo:string;name:string;type?:string;required?:boolean;min?:string;step?:string;placeholder?:string}){
 return <label className="block space-y-1 text-sm text-slate-700"><span>{titulo}</span><input className={input} type={type} name={name} required={required} {...props}/></label>;
}
function Pdf({required=true}:{required?:boolean}){return <Campo titulo="Documento sustentatorio PDF (máximo 20 MB)" name="archivo" type="file" required={required}/>;}

function Subsanacion({busy,onEnviar}:{busy:boolean;onEnviar:(form:HTMLFormElement)=>void}){
 return <form className="grid gap-3 rounded border border-amber-200 bg-amber-50 p-3 sm:grid-cols-2" onSubmit={e=>{e.preventDefault();onEnviar(e.currentTarget);}}><h3 className="font-semibold sm:col-span-2">Subsanar observación</h3><p className="text-sm sm:col-span-2">Se conserva el documento original. El nuevo sustento no verifica el pago ni aprueba una devolución.</p><Campo titulo="Explicación de la subsanación (mínimo 15 caracteres)" name="subsanacion"/><Pdf/><button className={button} disabled={busy}>Enviar subsanación</button></form>;
}

export default function TesoreriaPage(){
 const cuenta=useAuthStore(s=>s.usuario?.id);return <TesoreriaContenido key={cuenta??'sin-sesion'}/>;
}
function TesoreriaContenido(){
 const queryClient=useQueryClient();
 const [params]=useSearchParams();const ordenInicial=params.get('orden');
 const [tab,setTab]=useState<typeof tabs[number]>('Resumen'),[caps,setCaps]=useState<CapacidadesFinancieras>({ciudadano:false,permisos:[]});
 const [catalogo,setCatalogo]=useState<CatalogoFinanciero[]>([]),[ordenes,setOrdenes]=useState<OrdenFinanciera[]>([]),[tarifas,setTarifas]=useState<TarifaAdministrativa[]>([]);
 const [detalle,setDetalle]=useState<DetalleFinanciero|null>(null),[error,setError]=useState(''),[aviso,setAviso]=useState(''),[busy,setBusy]=useState(false),[ready,setReady]=useState(false);
 const [continuacionPago,setContinuacionPago]=useState<{ordenId:string;token:string;importe:string;pagos:{id:string;referencia:string;fecha_operacion:string;importe:string;numero_recibo:string;recibo:string|null;estado:string}[];autorizacionId?:string}|null>(null);
 const [ordenACobrar,setOrdenACobrar]=useState<OrdenFinanciera|null>(null);
 const [ordenComprobantePreview,setOrdenComprobantePreview]=useState<OrdenFinanciera|null>(null);
 const [buscar,setBuscar]=useState(''),[estado,setEstado]=useState(''),[pagina,setPagina]=useState(1),[hayMas,setHayMas]=useState(false),[version,setVersion]=useState(0);
 const [movimientos,setMovimientos]=useState<{id:string;codigo:string;accion:string;motivo:string;creado_en:string}[]>([]),[reporte,setReporte]=useState<ReporteFinanciero|null>(null);
 const owner=useAuthStore(s=>s.usuario?.id)??'sin-cuenta';
 const can=(p:string)=>caps.permisos.includes('TESORERIA_'+p);
 useEffect(()=>{let vigente=true;if(ordenInicial&&/^[0-9a-f-]{36}$/i.test(ordenInicial))tesGet<DetalleFinanciero>('/ordenes/'+ordenInicial).then(d=>{if(vigente)setDetalle(d);}).catch(e=>{if(vigente)setError(e instanceof Error?e.message:'No se pudo consultar la orden.');});return()=>{vigente=false;};},[ordenInicial]);
 useEffect(()=>{
  let active=true;
  tesGet<CapacidadesFinancieras>('/capacidades').then(async c=>{
   const [catalog,orders,fees]=await Promise.all([
    tesGet<CatalogoFinanciero[]>('/catalogo'),
    c.ciudadano||c.permisos.includes('TESORERIA_LEER')?tesGet<{items:OrdenFinanciera[];hayMas:boolean}>('/ordenes?'+new URLSearchParams({buscar,pagina:String(pagina),...(estado?{estado}:{})}).toString()):Promise.resolve({items:[],hayMas:false}),
    c.permisos.includes('TESORERIA_LEER')?tesGet<TarifaAdministrativa[]>('/tarifas'):Promise.resolve([]),
   ]);
   if(active){setCaps(c);setCatalogo(catalog);setOrdenes(orders.items);setHayMas(orders.hayMas);setTarifas(fees);setReady(true);}
  }).catch(e=>{if(active){setError(e instanceof Error?e.message:'No se pudo consultar Tesorería.');setReady(true);}});
  return()=>{active=false;};
 },[version,buscar,estado,pagina]);
 const ejecutar=async(fn:()=>Promise<unknown>,mensaje:string,refrescar=true)=>{
  if(busy)return;setBusy(true);setError('');setAviso('');
  try{
   await fn();setAviso(mensaje);setVersion(v=>v+1);
   if(refrescar){
    void queryClient.invalidateQueries({queryKey:['expedientes']});
    void queryClient.invalidateQueries({queryKey:['mesa-partes']});
    if(caps.ciudadano||can('LEER')){
     const orders=await tesGet<{items:OrdenFinanciera[];hayMas:boolean}>('/ordenes?'+new URLSearchParams({buscar,pagina:String(pagina),...(estado?{estado}:{})}).toString());
     setOrdenes(orders.items);setHayMas(orders.hayMas);
    }
   }
   if(detalle&&refrescar)setDetalle(await tesGet<DetalleFinanciero>('/ordenes/'+detalle.orden.id));
  }
  catch(e){setError(e instanceof Error?e.message:'No se pudo completar la operación.');}finally{setBusy(false);}
 };
 const ver=(id:string)=>ejecutar(async()=>setDetalle(await tesGet<DetalleFinanciero>('/ordenes/'+id)),'Detalle actualizado.',false);
 const abrirDocumentoSeguro=(endpoint:string,nombre:string)=>ejecutar(async()=>{
  const r=await descargarDocumentoSeguro(endpoint,nombre,{abrirEnPestaña:true});
  if(!r.ok)throw new Error(r.detalle||r.mensaje||'No se pudo obtener el documento solicitado.');
 },'Documento autorizado disponible.',false);
 const descargar=(id:string)=>ejecutar(async()=>{
  const d=await tesGet<{url:string;nombre:string}>('/documentos/'+id);
  let resp:Response;
  try{resp=await fetch(d.url,{referrerPolicy:'no-referrer'});}
  catch{throw new Error('El almacenamiento institucional no se encuentra disponible temporalmente.');}
  if(!resp.ok){
   if(resp.status===404)throw new Error('El archivo digital no se encuentra disponible en el almacenamiento institucional.');
   if(resp.status===503)throw new Error('El servicio de almacenamiento institucional no se encuentra disponible temporalmente.');
   if(resp.status===403)throw new Error('El enlace temporal de descarga ha expirado o fue rechazado por el almacenamiento.');
   throw new Error(`No se pudo descargar el documento del almacenamiento (HTTP ${resp.status}).`);
  }
  const bytes=await resp.arrayBuffer();
  const sig=String.fromCharCode(...new Uint8Array(bytes,0,Math.min(bytes.byteLength,5)));
  if(sig!=='%PDF-')throw new Error('El archivo obtenido del almacenamiento no corresponde a un documento PDF íntegro.');
  const blobUrl=URL.createObjectURL(new Blob([bytes],{type:'application/pdf'}));
  const link=document.createElement('a');link.href=blobUrl;link.download=d.nombre||'documento.pdf';document.body.appendChild(link);link.click();document.body.removeChild(link);
  setTimeout(()=>URL.revokeObjectURL(blobUrl),10000);
 },'Documento autorizado disponible.',false);
 const abrirModalCobro=async(o:OrdenFinanciera)=>{
  setOrdenACobrar(o);
  if(!o.nombre_solicitante||!o.cut){
   try{
    const d=await tesGet<DetalleFinanciero>('/ordenes/'+o.id);
    if(d?.orden)setOrdenACobrar(prev=>(prev?.id===o.id?{...prev,...d.orden}:prev));
   }catch{/* conserva o */}
  }
 };
 return <main className="mx-auto max-w-7xl space-y-5 px-4 py-8 sm:px-6">
  <header className={card}><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs font-semibold uppercase text-[#004D9E]">M10 · Gestión económica institucional</p><h1 className="text-2xl font-bold text-slate-900">{caps.ciudadano&&!can('LEER')?'Mis pagos y devoluciones':'Tesorería'}</h1></div><Link to="/consulta" className="text-sm font-semibold text-[#004D9E] hover:underline">Mis trámites</Link></div><p className="mt-2 text-sm text-slate-600">Pagos exclusivamente en efectivo en la caja del Instituto. Una devolución aprobada no acredita la entrega del dinero.</p></header>
  <nav aria-label="Opciones de Tesorería" className="flex flex-wrap gap-2">{tabs.filter(t=>(t!=='Reportes'||can('REPORTES'))&&(t!=='Caja y movimientos'||can('LEER'))&&(t!=='Pagos directos'||can('LEER')||can('PAGO_REGISTRAR'))).map(t=><button key={t} type="button" aria-pressed={tab===t} onClick={()=>setTab(t)} className={`rounded-lg border px-4 py-2 text-sm font-medium cursor-pointer transition ${tab===t?'border-[#004D9E] bg-[#004D9E] text-white':'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}>{t}</button>)}</nav>
  {error&&<p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</p>}
  {aviso&&<p role="status" className="rounded-lg bg-blue-50 p-3 text-sm text-blue-900">{aviso}</p>}
  {!ready&&<p role="status">Consultando Tesorería…</p>}
  {ready&&tab==='Resumen'&&<>
   <section className={card}><h2 className="font-semibold">Condición financiera del catálogo TUPA</h2><p className="my-2 text-sm text-slate-600">Una tarifa pendiente no acredita gratuidad ni autoriza cobros. El catálogo y sus importes proceden del servidor.</p><div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr><th className="p-2">Procedimiento</th><th className="p-2">Condición</th><th className="p-2">Concepto / importe</th></tr></thead><tbody>{catalogo.map(t=><tr key={t.id} className="border-t"><td className="p-2">{t.codigo} · {t.denominacion}</td><td className="p-2">{({GRATUITO:'Gratuito',SUJETO_PAGO:'Sujeto a pago',PENDIENTE_VALIDACION:'Pendiente de validación'})[condicionDeTarifa(t)]}</td><td className="p-2">{t.tarifas.length===1?`${t.tarifas[0].concepto} · S/ ${t.tarifas[0].importe}`:'Sin tarifa aprobada'}</td></tr>)}</tbody></table></div></section>
   <section className={card}><h2 className="text-lg font-semibold">Estado de operaciones</h2><p className="mt-2 text-sm">{ordenes.length} órdenes en esta página · {ordenes.filter(o=>o.estado_pago==='VERIFICADO').length} pagos verificados · {ordenes.filter(o=>!o.estado_pago).length} pendientes de registro.</p><p className="mt-2 text-sm text-slate-600">Las tarifas sin validación documental no permiten generar una orden. No se muestran cuentas bancarias ni medios de pago no autorizados.</p></section>
   {can('TARIFA_PROPONER')&&<form className={card+' grid gap-4 sm:grid-cols-2'} onSubmit={e=>{e.preventDefault();const f=e.currentTarget;void ejecutar(async()=>{const documentoId=await archivo(f);await tesPost('/tarifas',{procedimientoId:campo(f,'procedimiento'),importe:campo(f,'importe'),concepto:campo(f,'concepto'),fuente:campo(f,'fuente'),documentoId,vigenteDesde:campo(f,'desde'),...(campo(f,'hasta')?{vigenteHasta:campo(f,'hasta')}:{})});f.reset();},'Tarifa propuesta; requiere validación de otra persona.');}}>
    <h2 className="font-semibold sm:col-span-2">Proponer tarifa documentada</h2><label className="text-sm">Procedimiento<select className={input} name="procedimiento" required><option value="">Seleccione</option>{catalogo.map(t=><option key={t.id} value={t.id}>{t.codigo} · {t.denominacion}</option>)}</select></label><Campo titulo="Importe PEN (dos decimales, 0.00 si gratuidad acreditada)" name="importe" placeholder="80.00"/><Campo titulo="Concepto" name="concepto"/><Campo titulo="Fuente institucional y página" name="fuente"/><Campo titulo="Vigente desde" name="desde" type="date"/><Campo titulo="Vigente hasta" name="hasta" type="date" required={false}/><Pdf/><button className={button} disabled={busy}>Proponer tarifa</button>
   </form>}
   {can('LEER')&&<section className={card}><h2 className="font-semibold">Tarifas documentadas</h2>{tarifas.length===0?<p className="mt-2 text-sm">No hay tarifas propuestas o validadas.</p>:tarifas.map(t=><div key={t.id} className="mt-3 flex flex-wrap items-center gap-3 border-t pt-3 text-sm"><span>{t.codigo} · S/ {t.importe} · {t.estado}</span>{t.evidencia_id?<button className="text-[#006EC7] underline" onClick={()=>void descargar(t.evidencia_id!)}>Fuente documental</button>:<span className="text-xs">Catálogo TUPA importado y contrastado</span>}{t.estado==='PROPUESTA'&&can('TARIFA_VALIDAR')&&<><button className={button} disabled={busy} onClick={()=>void ejecutar(()=>tesPost('/tarifas/'+t.id+'/validar',{aprobar:true}),'Tarifa validada.')}>Validar</button><button disabled={busy} onClick={()=>void ejecutar(()=>tesPost('/tarifas/'+t.id+'/validar',{aprobar:false}),'Tarifa rechazada.')}>Rechazar</button></>}</div>)}</section>}
  </>}
  {tab==='Pagos'&&<>
   {caps.ciudadano&&<section className={card}><h2 className="font-semibold">Órdenes posteriores a la radicación</h2><p>Presente primero su solicitud en Mesa de Partes. Después de recibir el CUT podrá consultar la orden de pago desde la constancia y encontrarla en Mis pagos. La recepción de documentos no exige pago previo.</p><a href="/tramite" className="font-semibold text-blue-800 underline">Ir a Mesa de Partes</a></section>}
   <section className={card}><h2 className="font-semibold">Órdenes y pagos</h2><div className="my-3 flex flex-wrap gap-3"><input aria-label="Buscar operaciones" className={input+' sm:w-80'} placeholder="DNI, CUT, procedimiento o referencia" value={buscar} onChange={e=>{setBuscar(e.target.value);setPagina(1);}}/><select aria-label="Estado del pago" className={input+' sm:w-60'} value={estado} onChange={e=>{setEstado(e.target.value);setPagina(1);}}><option value="">Todos los estados</option>{estadosPago.map(s=><option key={s}>{s}</option>)}</select></div>
    <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>{['Orden / procedimiento','Importe','Estado','Fecha Perú','Acción'].map(h=><th key={h} className="border-b p-2">{h}</th>)}</tr></thead><tbody>{ordenes.map(o=><tr key={o.id}><td className="border-b p-2"><span className="block break-all">{o.codigo}</span>{o.procedimiento}{o.cut&&<span className="block">{o.cut}</span>}</td><td className="border-b p-2 whitespace-nowrap">S/ {o.importe}</td><td className="border-b p-2">{o.estado_pago??'PENDIENTE'}</td><td className="border-b p-2">{fmt(o.creado_en)}</td><td className="border-b p-2 whitespace-nowrap"><div className="flex flex-wrap items-center gap-2">{(o.estado_pago==='VERIFICADO'||o.estado_pago==='PAGADO'||Boolean(o.documento_id)||Boolean(o.pago_id))?(<><button type="button" className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 shadow-2xs hover:bg-slate-50 transition cursor-pointer" onClick={()=>setOrdenComprobantePreview(o)}><span>🧾 Ver / Imprimir comprobante</span></button><button type="button" className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition cursor-pointer" onClick={()=>void (o.cut ? abrirDocumentoSeguro('/api/v1/tesoreria/pasarela/expedientes/'+encodeURIComponent(o.cut)+'/comprobante/pdf?descargar=1', 'Comprobante_80mm_'+o.cut+'.pdf') : abrirDocumentoSeguro('/api/v1/tesoreria/ordenes/'+encodeURIComponent(o.id)+'/comprobante/pdf?descargar=1', 'Comprobante_80mm_'+o.codigo+'.pdf'))}><span>Descargar PDF</span></button></>):can('PAGO_REGISTRAR')?(<button type="button" className="inline-flex items-center gap-1 rounded bg-[#004D9E] px-3 py-1 text-xs font-bold text-white shadow-xs hover:bg-[#003B7A] transition cursor-pointer" onClick={()=>void abrirModalCobro(o)}><span>💵 Cobrar</span></button>):null}<button className="text-[#004D9E] underline text-xs font-medium cursor-pointer" onClick={()=>void ver(o.id)}>Ver operación</button></div></td></tr>)}</tbody></table></div>{!ordenes.length&&<p className="py-4 text-sm text-slate-600">No se encontraron operaciones.</p>}<div className="mt-3 flex gap-4 text-sm"><button disabled={pagina===1} onClick={()=>setPagina(p=>p-1)}>Anterior</button><span>Página {pagina}</span><button disabled={!hayMas} onClick={()=>setPagina(p=>p+1)}>Siguiente</button></div>
   </section>
  </>}
  {tab==='Pagos directos'&&(can('LEER')||can('PAGO_REGISTRAR'))&&<PagosDirectosPanel puedeCobrar={can('PAGO_REGISTRAR')} onCobrarOrden={(o)=>void abrirModalCobro(o)} onVerComprobante={(o)=>setOrdenComprobantePreview(o)} onVerOperacion={(id)=>void ver(id)} onAbrirDocumento={(ep,nom)=>void abrirDocumentoSeguro(ep,nom)} refreshSignal={version}/>}
  {tab==='Comprobantes'&&<section className={card}><h2 className="font-semibold">Comprobantes de operaciones (Formato térmico 80 mm)</h2><p className="my-2 text-sm text-slate-600">Recibos internos de efectivo emitidos sin generar nuevos cobros ni correlativos al reimprimir. No sustituyen una boleta o factura electrónica ni implican integración con SUNAT.</p>{ordenes.filter(o=>o.documento_id||o.estado_pago==='VERIFICADO'||o.estado_pago==='PAGADO').map(o=><div key={o.id} className="flex flex-wrap items-center justify-between gap-3 border-t py-3 text-sm"><span>{o.procedimiento} · {o.referencia ?? o.codigo} · {o.estado_pago ?? 'VERIFICADO'}</span><div className="flex flex-wrap gap-3"><button type="button" className="font-semibold text-[#004D9E] underline cursor-pointer" onClick={()=>setOrdenComprobantePreview(o)}>Vista previa e impresión 80 mm</button><button type="button" className="text-slate-800 underline cursor-pointer" onClick={()=>void (o.cut ? abrirDocumentoSeguro('/api/v1/tesoreria/pasarela/expedientes/'+encodeURIComponent(o.cut)+'/comprobante/pdf?descargar=1', 'Comprobante_80mm_'+o.cut+'.pdf') : abrirDocumentoSeguro('/api/v1/tesoreria/ordenes/'+encodeURIComponent(o.id)+'/comprobante/pdf?descargar=1', 'Comprobante_80mm_'+o.codigo+'.pdf'))}>Descargar PDF</button></div></div>)}</section>}
  {tab==='Devoluciones'&&<section className={card}><h2 className="font-semibold">Solicitudes de devolución</h2><p className="my-2 text-sm">Seleccione una operación para solicitar o evaluar su devolución. No se transfieren pagos a otros procedimientos automáticamente.</p>{ordenes.flatMap(o=>o.devoluciones.map(d=><div key={d.id} className="flex flex-wrap justify-between gap-3 border-t py-3 text-sm"><span>{d.codigo} · S/ {d.importe} · {d.estado}</span><button className="text-[#006EC7] underline" onClick={()=>void ver(o.id)}>Revisar operación</button></div>))}</section>}
  {tab==='Caja y movimientos'&&can('LEER')&&<CajaTesoreria puedeOperar={can('PAGO_REGISTRAR')}/>}
  {tab==='Caja y movimientos'&&<section className={card}><h2 className="font-semibold">Historial financiero</h2><button className={button+' my-3'} disabled={busy} onClick={()=>void ejecutar(async()=>setMovimientos(await tesGet('/movimientos')),'Movimientos actualizados.')}>Consultar movimientos</button>{movimientos.map(m=><div key={m.id} className="border-t py-3 text-sm"><p>{m.accion} · {fmt(m.creado_en)}</p><p className="text-slate-600">{m.codigo} · {m.motivo}</p></div>)}</section>}
  {tab==='Reportes'&&can('REPORTES')&&<section className={card}><form className="flex flex-wrap items-end gap-3" onSubmit={e=>{e.preventDefault();const f=e.currentTarget;void ejecutar(async()=>setReporte(await tesGet('/reportes?'+new URLSearchParams({desde:campo(f,'desde'),hasta:campo(f,'hasta')}))),'Reporte actualizado.');}}><Campo titulo="Desde (Perú)" name="desde" type="date"/><Campo titulo="Hasta (Perú)" name="hasta" type="date"/><button className={button} disabled={busy}>Consultar reporte</button></form>{reporte&&<><p className="my-3 text-sm">{reporte.nota}</p>{reporte.pagos.map(p=><p className="py-1 text-sm" key={p.codigo+p.estado}>{p.codigo} · {p.estado}: {p.operaciones} operaciones · S/ {p.importe}</p>)}{reporte.devoluciones.map(d=><p className="py-1 text-sm" key={d.estado}>{d.estado}: {d.solicitudes} devoluciones · S/ {d.importe}</p>)}</>}</section>}
  {detalle&&<section aria-label="Detalle de operación financiera" className={card+' space-y-4'}><div className="flex flex-wrap justify-between gap-3"><h2 className="text-lg font-semibold">{detalle.orden.codigo}</h2><button onClick={()=>{setDetalle(null);setContinuacionPago(null);}} className="text-sm underline">Cerrar detalle</button></div><p className="text-sm">{detalle.orden.concepto} · S/ {detalle.orden.importe} · {detalle.pago?.estado??'PENDIENTE'}</p>
   <p className="text-sm">{detalle.orden.nombre_solicitante} {detalle.orden.documento_solicitante&&'Documento: '+detalle.orden.documento_solicitante} {detalle.orden.procedimiento} {detalle.orden.cut&&<span className="ml-2 font-mono font-semibold text-blue-800">CUT: {detalle.orden.cut}</span>}</p>
   <div className="flex items-center gap-3 pt-1">
     <button type="button" className="text-sm font-bold text-[#006EC7] hover:underline cursor-pointer inline-flex items-center gap-1.5" onClick={()=>{void abrirDocumentoSeguro('/api/v1/tesoreria/ordenes/'+detalle.orden.id+'/pdf','Orden_'+detalle.orden.codigo+'.pdf');}}>
       <span>📄 Ver Orden de Pago (PDF)</span>
     </button>
   </div>
   {detalle.pago?.estado==='VERIFICADO'&&caps.ciudadano&&<p className="text-sm">Saldo disponible para devolución: S/ {saldoDevolucion(detalle.orden.importe,detalle.devoluciones).importe}. Una solicitud activa reserva su importe.</p>}
   {detalle.pago?.estado==='OBSERVADO'&&caps.ciudadano&&caps.funcionalidades?.subsanacionesVersionadas&&<Subsanacion busy={busy} onEnviar={f=>void ejecutar(async()=>{await tesPost('/ordenes/'+detalle.orden.id+'/subsanaciones',{documentoId:await archivo(f),motivo:campo(f,'subsanacion'),claveSolicitud:claveSolicitudTesoreria(owner,'subsanacion-pago:'+detalle.pago!.id)});claveSolicitudTesoreria(owner,'subsanacion-pago:'+detalle.pago!.id,true);},'Subsanación adjuntada; requiere revisión de Tesorería.')}/>}
   {!detalle.pago&&detalle.orden.importe!=='0.00'&&(can('PAGO_REGISTRAR')?<CobroEfectivo key={detalle.orden.id} importe={detalle.orden.importe} busy={busy} onConfirmar={efectivoRecibido=>void ejecutar(()=>tesPost('/pagos/efectivo',{ordenId:detalle.orden.id,efectivoRecibido,confirmaRecepcion:true}),'Recepción registrada y pago verificado; recibo interno disponible.')}/>:<p className="rounded-lg bg-blue-50 p-3 text-sm">Presente esta orden en la caja del Instituto y pague en efectivo. Solo el TESORERO puede confirmar la recepción.</p>)}
   {(detalle.pagos?.some(p=>p.estado==='VERIFICADO')||detalle.pago?.estado==='VERIFICADO')&&<section className="space-y-3 rounded-lg border border-slate-300 bg-slate-50 p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h3 className="text-sm font-bold text-slate-900">Pago confirmado previamente — comprobante recuperable sin nuevo cobro</h3>
        <p className="text-xs text-slate-700">Esta operación ya cuenta con un recibo emitido ({detalle.pago?.referencia ?? detalle.orden.referencia ?? 'verificado'}). Puede previsualizarlo, descargarlo o reimprimir el mismo comprobante sin generar ningún cobro adicional.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer" onClick={()=>setOrdenComprobantePreview({...detalle.orden,referencia:detalle.pago?.referencia??detalle.orden.referencia,documento_id:detalle.pago?.documento_id??detalle.orden.documento_id,estado_pago:detalle.pago?.estado??'VERIFICADO'})}>Vista previa e impresión 80 mm</button>
        <button type="button" className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer" onClick={()=>void (detalle.orden.cut ? abrirDocumentoSeguro('/api/v1/tesoreria/pasarela/expedientes/'+encodeURIComponent(detalle.orden.cut)+'/comprobante/pdf?reimpresion=1&descargar=1', 'Comprobante_Reimpresion_'+detalle.orden.cut+'.pdf') : abrirDocumentoSeguro('/api/v1/tesoreria/ordenes/'+encodeURIComponent(detalle.orden.id)+'/comprobante/pdf?reimpresion=1&descargar=1', 'Comprobante_Reimpresion_'+detalle.orden.codigo+'.pdf'))}>Reimprimir comprobante existente</button>
      </div>
    </div>
   </section>}
   {(detalle.pagos?.some(p=>p.estado==='VERIFICADO')||detalle.pago?.estado==='VERIFICADO')&&can('PAGO_REGISTRAR')&&<section className="space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-4">
    {!continuacionPago&&<><p className="text-sm">Ya existe un pago confirmado. Para registrar un pago adicional excepcional, verifique primero el recibo y confirme la intención.</p><button className={button} disabled={busy} onClick={()=>void ejecutar(async()=>{const r=await tesPost<{requiereConfirmacion:boolean;token?:string;importe?:string;pagos?:{id:string;referencia:string;fecha_operacion:string;importe:string;numero_recibo:string;recibo:string|null;estado:string}[]}>('/ordenes/'+detalle.orden.id+'/pagos-adicionales/advertencia',{});if(!r.requiereConfirmacion||!r.token)throw new Error('No hay un pago confirmado que justifique un pago adicional.');setContinuacionPago({ordenId:detalle.orden.id,token:r.token,importe:r.importe??detalle.orden.importe,pagos:r.pagos??[]});},'Revise el pago anterior y confirme expresamente si desea continuar.',false)}>Revisar pago previo</button></>}
    {continuacionPago?.ordenId===detalle.orden.id&&!continuacionPago.autorizacionId&&<><h3 className="font-bold text-amber-900">POSIBLE PAGO DUPLICADO</h3><p className="text-sm">Este expediente ya registra un pago confirmado. Verifique el recibo y el estado del pago anterior antes de continuar.</p>{continuacionPago.pagos.map(p=><p key={p.id} className="text-sm">Recibo {p.numero_recibo} · {p.referencia} · {fmt(p.fecha_operacion)} · S/ {p.importe} · {p.estado}</p>)}<div className="flex gap-2"><button className="rounded-lg border px-4 py-2 text-sm" disabled={busy} onClick={()=>setContinuacionPago(null)}>Cancelar</button><button className={button} disabled={busy} onClick={()=>void ejecutar(async()=>{const r=await tesPost<{autorizacionId:string}>('/ordenes/'+detalle.orden.id+'/pagos-adicionales/confirmar',{token:continuacionPago.token});setContinuacionPago({...continuacionPago,autorizacionId:r.autorizacionId});},'Confirmación expresa registrada; presente el código al TESORERO para procesar el efectivo.',false)}>Confirmar pago adicional</button></div></>}
    {continuacionPago?.ordenId===detalle.orden.id&&continuacionPago.autorizacionId&&<><p className="text-sm font-semibold">Autorización temporal confirmada. Código: {continuacionPago.autorizacionId}</p><p className="text-xs">El código vence según la autorización y solo permite un cobro por el importe de la orden.</p><CobroEfectivo importe={continuacionPago.importe} busy={busy} onConfirmar={efectivoRecibido=>void ejecutar(async()=>{await tesPost('/pagos/efectivo',{ordenId:detalle.orden.id,efectivoRecibido,confirmaRecepcion:true,autorizacionAdicionalId:continuacionPago.autorizacionId});setContinuacionPago(null);},'Pago adicional registrado con recibo independiente; el pago previo se conservó.')}/></>}
   </section>}
   {detalle.pago&&<div className="flex flex-wrap gap-2 pt-2"><button type="button" className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs sm:text-sm font-bold text-white shadow-xs hover:bg-emerald-700 transition cursor-pointer" onClick={()=>setOrdenComprobantePreview({...detalle.orden,referencia:detalle.pago?.referencia??detalle.orden.referencia,documento_id:detalle.pago?.documento_id??detalle.orden.documento_id,estado_pago:detalle.pago?.estado??'VERIFICADO'})}><span>🧾 Vista previa / Imprimir Comprobante (80 mm)</span></button><button type="button" className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3.5 py-2 text-xs sm:text-sm font-semibold text-emerald-800 hover:bg-emerald-50 transition cursor-pointer" onClick={()=>void (detalle.orden.cut ? abrirDocumentoSeguro('/api/v1/tesoreria/pasarela/expedientes/'+encodeURIComponent(detalle.orden.cut)+'/comprobante/pdf?descargar=1', 'Comprobante_80mm_'+detalle.orden.cut+'.pdf') : abrirDocumentoSeguro('/api/v1/tesoreria/ordenes/'+encodeURIComponent(detalle.orden.id)+'/comprobante/pdf?descargar=1', 'Comprobante_80mm_'+detalle.orden.codigo+'.pdf'))}><span>Descargar Comprobante (PDF)</span></button></div>}
   {detalle.pago&&!detalle.pago.caja_id&&can('PAGO_VERIFICAR')&&<form className="flex flex-wrap items-end gap-3" onSubmit={e=>{e.preventDefault();const f=e.currentTarget;void ejecutar(()=>tesPost('/pagos/'+detalle.pago!.id+'/revision',{estado:campo(f,'estado'),motivo:campo(f,'motivo')}),'Revisión de pago registrada.');}}><label className="text-sm">Resultado de revisión<select className={input} name="estado">{estadosPago.filter(s=>!['PENDIENTE','REGISTRADO'].includes(s)).map(s=><option key={s}>{s}</option>)}</select></label><Campo titulo="Fundamento de la revisión" name="motivo"/><button className={button} disabled={busy}>Registrar revisión</button></form>}
   {detalle.pago?.estado==='VERIFICADO'&&caps.ciudadano&&saldoDevolucion(detalle.orden.importe,detalle.devoluciones).admiteSolicitud&&<form className="grid gap-3 border-t pt-4 sm:grid-cols-2" onSubmit={e=>{e.preventDefault();const f=e.currentTarget;void ejecutar(async()=>{await tesPost('/devoluciones',{pagoId:detalle.pago!.id,importe:campo(f,'importe'),motivo:campo(f,'motivo'),sustento:campo(f,'sustento'),documentoId:await archivo(f,'archivo',false),claveSolicitud:claveSolicitudTesoreria(owner,'devolucion:'+detalle.pago!.id)});setDetalle(await tesGet('/ordenes/'+detalle.orden.id));claveSolicitudTesoreria(owner,'devolucion:'+detalle.pago!.id,true);},'Solicitud de devolución registrada; no implica reembolso ejecutado.',false);}}><h3 className="font-semibold sm:col-span-2">Solicitar devolución</h3><Campo titulo="Importe solicitado (dos decimales)" name="importe"/><label className="text-sm">Motivo<select className={input} name="motivo">{['TRAMITE_EQUIVOCADO','PAGO_DUPLICADO','PAGO_EXCESO','PAGO_INDEBIDO','CANCELACION','ERROR_OPERACION','OTRO'].map(s=><option key={s}>{s}</option>)}</select></label><Campo titulo="Sustento detallado (mínimo 15 caracteres)" name="sustento"/><Pdf required={false}/><button className={button} disabled={busy}>Solicitar devolución</button></form>}
   {detalle.devoluciones.map(d=><article key={d.id} className="space-y-3 rounded-lg border p-4"><h3 className="font-semibold">{d.codigo}</h3><p className="text-sm">{d.estado} · S/ {d.importe} · {d.sustento}</p>{d.documento_id&&<button className="text-sm underline" onClick={()=>void descargar(d.documento_id!)}>Ver sustento</button>}{d.constancia_id&&<button className="ml-3 text-sm underline" onClick={()=>void descargar(d.constancia_id!)}>Ver constancia de ejecución</button>}
   {d.orden_devolucion_codigo&&<p className="text-sm font-semibold text-emerald-800">Orden autorizada: {d.orden_devolucion_codigo}{d.aprobada_en?` · aprobada ${fmt(d.aprobada_en)}`:''}</p>}
   {Boolean(d.acciones?.length)&&<form className="grid gap-3 sm:grid-cols-2" onSubmit={e=>{e.preventDefault();const f=e.currentTarget;void ejecutar(async()=>{const next=campo(f,'estado'),ejecutada=next==='DEVUELTA';await tesPost('/devoluciones/'+d.id+'/revision',{estado:next,motivo:campo(f,'fundamento'),...(ejecutada?{confirmaEntregaEfectivo:new FormData(f).get('confirmacion')==='on'}:{})});},'Transición de devolución registrada.');}}><label className="text-sm">Nuevo estado<select className={input} name="estado">{(d.acciones??[]).map(s=><option key={s}>{s}</option>)}</select></label><Campo titulo="Fundamento (mínimo 10 caracteres)" name="fundamento"/><label className="text-sm sm:col-span-2"><input name="confirmacion" type="checkbox"/> Solo para DEVUELTA: confirmo la entrega efectiva en caja. En demostración es un ensayo identificado sin dinero real.</label><button className={button} disabled={busy}>Registrar transición</button></form>}
   </article>)}
   {detalle.devoluciones.filter(d=>d.estado==='OBSERVADA').map(d=>caps.ciudadano&&caps.funcionalidades?.subsanacionesVersionadas&&<section key={'subsanar-'+d.id}><h3 className="mb-2 text-sm font-semibold">{d.codigo}</h3><Subsanacion busy={busy} onEnviar={f=>void ejecutar(async()=>{await tesPost('/ordenes/'+detalle.orden.id+'/subsanaciones',{devolucionId:d.id,documentoId:await archivo(f),motivo:campo(f,'subsanacion'),claveSolicitud:claveSolicitudTesoreria(owner,'subsanacion-devolucion:'+d.id)});claveSolicitudTesoreria(owner,'subsanacion-devolucion:'+d.id,true);},'Subsanación adjuntada; requiere evaluación de Tesorería.')}/></section>)}
   {caps.funcionalidades?.constanciaRegistro&&detalle.devoluciones.filter(d=>['DEVUELTA','CERRADA'].includes(d.estado)).map(d=><button key={'constancia-'+d.id} className="block text-sm text-[#006EC7] underline" onClick={()=>void ejecutar(()=>descargarConstanciaDevolucion(d.id),'Constancia de registro descargada.')}>Descargar constancia de Tesorería · {d.codigo}</button>)}
   {Boolean(detalle.anexos?.length)&&<section><h3 className="font-semibold">Sustentos adicionales conservados</h3>{detalle.anexos?.map(a=><div key={a.id} className="mt-2 text-sm"><p>{fmt(a.creadoEn)} · {a.motivo}</p><button className="text-[#006EC7] underline" onClick={()=>void descargar(a.documentoId)}>Abrir sustento adicional</button></div>)}</section>}
   <div className="border-t pt-4"><h3 className="font-semibold">Trazabilidad</h3>{detalle.historial.map(h=><p key={h.id} className="mt-2 text-sm">{fmt(h.creado_en)} · {h.accion} · {h.motivo}</p>)}</div>
  </section>}
   {ordenACobrar && (
    <ModalCobroPresencial
      orden={ordenACobrar}
      busy={busy}
      onCerrar={() => setOrdenACobrar(null)}
      onConfirmar={efectivoRecibido => void ejecutar(async () => {
        await tesPost('/pagos/efectivo', {
          ordenId: ordenACobrar.id,
          efectivoRecibido,
          confirmaRecepcion: true,
        });
        setOrdenACobrar(null);
      }, 'Cobro en efectivo registrado y pago verificado exitosamente. Comprobante emitido y expediente habilitado para Mesa de Partes.')}
    />
   )}
   {ordenComprobantePreview && (
    <ComprobantePreviewModal
      orden={ordenComprobantePreview}
      onCerrar={() => setOrdenComprobantePreview(null)}
    />
   )}
 </main>;
}
