import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  useListarMemorandosRecibidos,
  type EstadoEntregaMemorando,
  type MemorandoInstitucional,
} from '../../services/memorandos.service';
import {
  useCatalogoDocumentos,
  useListarDocumentosInstitucionales,
} from '../../services/motorDocumental.service';
import { ModalVistaPreviaPdf } from '../../components/documentos/ModalVistaPreviaPdf';

export const BandejaMemorandosPage: React.FC = () => {
  const navigate = useNavigate();
  const [modoBandeja, setModoBandeja] = useState<'UNIDAD' | 'RECIBIDOS'>('UNIDAD');
  const [filtroEstado, setFiltroEstado] = useState<string>('BORRADOR');
  const [filtroTipo, setFiltroTipo] = useState<string>('');
  const [filtroAlcance, setFiltroAlcance] = useState<'TODOS' | 'AUTONOMOS' | 'EXPEDIENTE'>('TODOS');
  const [busqueda, setBusqueda] = useState<string>('');
  const [filtroEntrega, setFiltroEntrega] = useState<EstadoEntregaMemorando | ''>('');
  const [documentoPrevisualizar, setDocumentoPrevisualizar] =
    useState<MemorandoInstitucional | null>(null);

  const { data: catalogoData } = useCatalogoDocumentos();
  const tiposOperativos = (catalogoData?.tipos ?? []).filter((t) => t.es_operativo);
  const tiposEnDiseno = (catalogoData?.tipos ?? []).filter((t) => t.estado_implementacion === 'EN_DISENO');

  const queryUnidad = useListarDocumentosInstitucionales(
    {
      ...(filtroEstado ? { estado: filtroEstado } : {}),
      ...(filtroTipo ? { tipo_documental_codigo: filtroTipo } : {}),
      ...(filtroAlcance !== 'TODOS' ? { alcance: filtroAlcance } : {}),
      ...(busqueda.trim() ? { q: busqueda.trim() } : {}),
    },
    modoBandeja === 'UNIDAD',
  );
  const queryRecibidos = useListarMemorandosRecibidos(
    filtroEntrega ? { estado_entrega: filtroEntrega } : undefined,
    modoBandeja === 'RECIBIDOS',
  );

  const activeQuery = modoBandeja === 'RECIBIDOS' ? queryRecibidos : queryUnidad;
  const { data, isLoading, isError, error, refetch } = activeQuery;
  const memorandos = data?.registros ?? [];

  const renderBadgeEstado = (estado: string) => {
    switch (estado) {
      case 'BORRADOR':
        return 'bg-amber-100 text-amber-900 border border-amber-200';
      case 'PENDIENTE_REVISION':
        return 'bg-orange-100 text-orange-900 border border-orange-200';
      case 'PENDIENTE_FIRMA':
        return 'bg-indigo-100 text-indigo-900 border border-indigo-200';
      case 'FIRMADO':
        return 'bg-sky-100 text-sky-900 border border-sky-200';
      case 'EMITIDO':
        return 'bg-emerald-100 text-emerald-900 border border-emerald-200';
      case 'ANULADO':
        return 'bg-red-100 text-red-900 border border-red-200';
      default:
        return 'bg-slate-100 text-slate-800 border border-slate-200';
    }
  };

  const renderBadgeEntrega = (estadoEntrega?: EstadoEntregaMemorando | null) => {
    switch (estadoEntrega) {
      case 'PUESTO_A_DISPOSICION':
        return 'bg-amber-50 text-amber-800 border border-amber-200';
      case 'RECIBIDO':
        return 'bg-sky-50 text-sky-800 border border-sky-200';
      case 'ACUSADO':
        return 'bg-emerald-50 text-emerald-800 border border-emerald-200';
      default:
        return 'bg-slate-50 text-slate-500 border border-slate-200';
    }
  };

  return (
    <div className="w-full max-w-7xl min-w-0 mx-auto px-4 sm:px-6 lg:px-8 py-8 pb-24">
      {/* Encabezado Principal */}
      <div className="sm:flex sm:items-center sm:justify-between mb-6 gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-blue-100 text-blue-800">
              DocuCore · Motor Documental Institucional
            </span>
            <span className="text-xs text-slate-500">Ejercicio Fiscal 2026</span>
          </div>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">Documentos Institucionales</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Emisión autónoma y documentos de sustento de expedientes (Memorandos, Informes, Proveídos, Oficios, Constancias y Resoluciones institucionales).
          </p>
        </div>
        <div className="mt-4 sm:mt-0 flex items-center space-x-3">
          <button
            type="button"
            onClick={() => refetch()}
            className="inline-flex items-center px-3 py-2 border border-slate-300 shadow-sm text-xs font-medium rounded-lg text-slate-700 bg-white hover:bg-slate-50 transition"
            title="Actualizar bandeja"
          >
            <svg className="w-4 h-4 mr-1 text-slate-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
            Actualizar
          </button>
          <button
            type="button"
            onClick={() => navigate('/documentos/institucionales/nuevo')}
            className="inline-flex items-center px-4 py-2 border border-transparent shadow-sm text-xs font-semibold rounded-lg text-white bg-blue-700 hover:bg-blue-800 transition"
          >
            <svg className="w-4 h-4 mr-1.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
            </svg>
            Nuevo Documento
          </button>
        </div>
      </div>

      {/* Filtros tipológicos, alcance y estado de implementación */}
      {modoBandeja === 'UNIDAD' && (
        <div className="mb-4 grid grid-cols-1 sm:grid-cols-4 gap-3 bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs">
          <div>
            <label htmlFor="filtro-tipo-doc" className="block text-[11px] font-semibold text-slate-600 mb-1">
              Tipo Documental
            </label>
            <select
              id="filtro-tipo-doc"
              value={filtroTipo}
              onChange={(e) => setFiltroTipo(e.target.value)}
              className="w-full text-xs rounded-lg border border-slate-300 px-2.5 py-1.5 text-slate-800"
            >
              <option value="">Todos los operativos</option>
              {tiposOperativos.length > 0 ? (
                tiposOperativos.map((t) => (
                  <option key={t.codigo} value={t.codigo}>
                    {t.codigo} — {t.nombre}
                  </option>
                ))
              ) : (
                <>
                  <option value="MEM">MEM — Memorando Institucional</option>
                  <option value="INF">INF — Informe Institucional</option>
                  <option value="PROV">PROV — Proveído Institucional</option>
                </>
              )}
            </select>
          </div>

          <div>
            <label htmlFor="filtro-alcance-doc" className="block text-[11px] font-semibold text-slate-600 mb-1">
              Vínculo / Origen
            </label>
            <select
              id="filtro-alcance-doc"
              value={filtroAlcance}
              onChange={(e) => setFiltroAlcance(e.target.value as 'TODOS' | 'AUTONOMOS' | 'EXPEDIENTE')}
              className="w-full text-xs rounded-lg border border-slate-300 px-2.5 py-1.5 text-slate-800"
            >
              <option value="TODOS">Autónomos y vinculados a expediente</option>
              <option value="AUTONOMOS">Solo documentos autónomos</option>
              <option value="EXPEDIENTE">Solo vinculados a expediente</option>
            </select>
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="buscar-doc-input" className="block text-[11px] font-semibold text-slate-600 mb-1">
              Buscar por CUT, N.º o Asunto
            </label>
            <input
              id="buscar-doc-input"
              type="text"
              placeholder="Ej. EXP-2026-599002, MEMORANDO N.º..."
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              className="w-full text-xs rounded-lg border border-slate-300 px-3 py-1.5 text-slate-800"
            />
          </div>
        </div>
      )}

      {tiposEnDiseno.length > 0 && (
        <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-[11px] text-slate-600 flex flex-wrap items-center gap-1.5">
          <span className="font-semibold text-slate-700">
            Tipos disponibles técnicamente:
          </span>
          {tiposOperativos.map((t) => (
            <span
              key={t.codigo}
              className="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-900 font-mono font-semibold"
              title={`${t.nombre} (${t.aprobado_oficial ? 'Aprobado oficial' : 'Habilitación técnica pendiente de aprobación oficial'})`}
            >
              {t.codigo}
            </span>
          ))}
          <span className="text-slate-400 mx-1">·</span>
          <span className="font-semibold text-slate-700">
            En diseño (bloqueados para creación/emisión):
          </span>
          {tiposEnDiseno.map((t) => (
            <span key={t.codigo} className="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-500 font-mono">
              {t.codigo}
            </span>
          ))}
        </div>
      )}

      {/* Selector de Bandeja: Gestión de Unidad vs Recepción Institucional */}
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <button
          type="button"
          onClick={() => setModoBandeja('UNIDAD')}
          className={`px-4 py-2 text-xs font-semibold rounded-lg border transition ${
            modoBandeja === 'UNIDAD'
              ? 'bg-slate-900 text-white border-slate-900 shadow-sm'
              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
          }`}
        >
          Gestión y Emisión (Mi Unidad)
        </button>
        <button
          type="button"
          onClick={() => setModoBandeja('RECIBIDOS')}
          className={`px-4 py-2 text-xs font-semibold rounded-lg border transition ${
            modoBandeja === 'RECIBIDOS'
              ? 'bg-emerald-800 text-white border-emerald-800 shadow-sm'
              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
          }`}
        >
          Bandeja de Recepción Institucional (Recibidos)
        </button>
      </div>

      {/* Filtros de Pestañas */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 mb-6 pb-2">
        {modoBandeja === 'UNIDAD' ? (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setFiltroEstado('BORRADOR')}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition ${
                filtroEstado === 'BORRADOR'
                  ? 'bg-amber-100 text-amber-900 font-bold'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              Borradores en Elaboración
            </button>
            <button
              type="button"
              onClick={() => setFiltroEstado('PENDIENTE_REVISION')}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition ${
                filtroEstado === 'PENDIENTE_REVISION'
                  ? 'bg-orange-100 text-orange-900 font-bold'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              Pendientes de Revisión
            </button>
            <button
              type="button"
              onClick={() => setFiltroEstado('PENDIENTE_FIRMA')}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition ${
                filtroEstado === 'PENDIENTE_FIRMA'
                  ? 'bg-indigo-100 text-indigo-900 font-bold'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              Pendientes de Firma
            </button>
            <button
              type="button"
              onClick={() => setFiltroEstado('FIRMADO')}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition ${
                filtroEstado === 'FIRMADO'
                  ? 'bg-sky-100 text-sky-900 font-bold'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              Firmados (Pend. Emisión)
            </button>
            <button
              type="button"
              onClick={() => setFiltroEstado('EMITIDO')}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition ${
                filtroEstado === 'EMITIDO'
                  ? 'bg-emerald-100 text-emerald-900 font-bold'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              Emitidos
            </button>
            <button
              type="button"
              onClick={() => setFiltroEstado('ANULADO')}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition ${
                filtroEstado === 'ANULADO'
                  ? 'bg-red-100 text-red-900 font-bold'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              Anulados
            </button>
            <button
              type="button"
              onClick={() => setFiltroEstado('')}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition ${
                filtroEstado === ''
                  ? 'bg-blue-100 text-blue-900 font-bold'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              Todos los Documentos
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setFiltroEntrega('')}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition ${
                filtroEntrega === ''
                  ? 'bg-emerald-100 text-emerald-900 font-bold'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              Todos los Recibidos
            </button>
            <button
              type="button"
              onClick={() => setFiltroEntrega('PUESTO_A_DISPOSICION')}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition ${
                filtroEntrega === 'PUESTO_A_DISPOSICION'
                  ? 'bg-amber-100 text-amber-900 font-bold'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              Puestos a Disposición
            </button>
            <button
              type="button"
              onClick={() => setFiltroEntrega('RECIBIDO')}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition ${
                filtroEntrega === 'RECIBIDO'
                  ? 'bg-sky-100 text-sky-900 font-bold'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              Recepción Confirmada
            </button>
            <button
              type="button"
              onClick={() => setFiltroEntrega('ACUSADO')}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition ${
                filtroEntrega === 'ACUSADO'
                  ? 'bg-emerald-100 text-emerald-900 font-bold'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              Con Acuse Formal
            </button>
          </div>
        )}
        <div className="text-xs text-slate-500">
          Total registros: <span className="font-semibold text-slate-800">{data?.total ?? 0}</span>
        </div>
      </div>

      {/* Estado de Carga y Errores */}
      {isLoading && (
        <div className="p-12 text-center bg-white rounded-xl border border-slate-200 shadow-sm">
          <div className="w-8 h-8 border-3 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-xs text-slate-600">
            {modoBandeja === 'RECIBIDOS'
              ? 'Cargando bandeja de recepción institucional...'
              : 'Cargando documentos institucionales de la unidad...'}
          </p>
        </div>
      )}

      {isError && (
        <div className="p-6 bg-red-50 border border-red-200 rounded-xl text-red-800 text-sm">
          <p className="font-semibold">Error al cargar documentos institucionales</p>
          <p className="text-xs mt-1">{error?.message || 'Error de conexión con el servidor.'}</p>
        </div>
      )}

      {/* Tabla de Documentos */}
      {!isLoading && !isError && (
        <div className="w-full min-w-0 bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          {memorandos.length === 0 ? (
            <div className="p-12 text-center">
              <svg
                className="w-12 h-12 text-slate-300 mx-auto mb-3"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={1.5}
                  d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
                />
              </svg>
              {modoBandeja === 'RECIBIDOS' ? (
                <>
                  <h3 className="text-sm font-semibold text-slate-700">
                    No hay documentos institucionales recibidos
                  </h3>
                  <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                    {filtroEntrega
                      ? `No existen documentos emitidos hacia su unidad en estado de entrega ${filtroEntrega}.`
                      : 'Solo aparecen aquí los documentos oficiales emitidos cuyo destinatario sea alguna unidad donde usted posee adscripción vigente.'}
                  </p>
                </>
              ) : (
                <>
                  <h3 className="text-sm font-semibold text-slate-700">
                    No hay documentos institucionales registrados
                  </h3>
                  <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
                    No se encontraron documentos {filtroTipo ? `de tipo ${filtroTipo} ` : ''}en estado {filtroEstado || 'cualquiera'} asociados a su unidad.
                  </p>
                  <div className="mt-4">
                    <button
                      type="button"
                      onClick={() => navigate('/documentos/institucionales/nuevo')}
                      className="inline-flex items-center px-3.5 py-2 text-xs font-semibold rounded-lg text-white bg-blue-700 hover:bg-blue-800 transition"
                    >
                      Crear primer documento
                    </button>
                  </div>
                </>
              )}
            </div>
          ) : (
            <div className="w-full overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 font-semibold uppercase tracking-wider text-[11px]">
                  <tr>
                    <th scope="col" className="px-5 py-3">Estado y Número</th>
                    <th scope="col" className="px-5 py-3">Emisor → Destino</th>
                    <th scope="col" className="px-5 py-3">Asunto / Referencia</th>
                    <th scope="col" className="px-5 py-3">Expediente CUT</th>
                    <th scope="col" className="px-5 py-3">Última Actualización</th>
                    <th scope="col" className="px-5 py-3 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 bg-white">
                  {memorandos.map((doc) => (
                    <tr key={doc.documento_interno_id} className="hover:bg-slate-50/70 transition">
                      <td className="px-5 py-3.5 whitespace-nowrap">
                        <div className="flex flex-wrap items-center gap-1">
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold bg-slate-800 text-white">
                            {doc.tipo_documental_codigo}
                          </span>
                          {(doc.plantilla_codigo === 'MEMORANDO_A4_V2' ||
                            doc.plantilla_codigo === 'MEMORANDO_NSP_A4_V1') && (
                            <span
                              title={`Plantilla ${doc.plantilla_codigo} v${doc.plantilla_version ?? 1}`}
                              className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-100 text-amber-800 border border-amber-200"
                            >
                              {doc.plantilla_codigo === 'MEMORANDO_NSP_A4_V1' ? 'NSP v1' : 'Ricardo v2'}
                            </span>
                          )}
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold ${renderBadgeEstado(doc.estado)}`}
                          >
                            {doc.estado}
                          </span>
                          {doc.estado_entrega && (
                            <span
                              className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold ${renderBadgeEntrega(doc.estado_entrega)}`}
                            >
                              {doc.estado_entrega}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] mt-1">
                          {doc.numero_documento ? (
                            <span className="font-mono font-semibold text-indigo-800">
                              {doc.numero_documento}
                            </span>
                          ) : (
                            <span className="text-slate-400">Sin numerar</span>
                          )}
                        </div>
                      </td>
                      <td className="px-5 py-3.5">
                        <div className="font-semibold text-slate-800">
                          {doc.area_emisora_nombre}
                        </div>
                        <div className="text-slate-500 text-[11px] flex items-center mt-0.5">
                          <span className="text-slate-400 mr-1">Hacia:</span>
                          <span className="font-medium text-slate-700">
                            {doc.area_destinataria_nombre ||
                              (doc.tipo_documental_codigo === 'OFI'
                                ? 'Destinatario externo (Oficio)'
                                : doc.tipo_documental_codigo === 'CONST'
                                  ? 'Solicitante / Beneficiario (Constancia)'
                                  : 'Sin destino asignado')}
                          </span>
                        </div>
                      </td>
                      <td className="px-5 py-3.5 max-w-xs">
                        <div className="font-medium text-slate-800 truncate" title={doc.asunto}>
                          {doc.asunto}
                        </div>
                        {doc.referencia && (
                          <div className="text-[11px] text-slate-500 truncate mt-0.5" title={doc.referencia}>
                            Ref: {doc.referencia}
                          </div>
                        )}
                      </td>
                      <td className="px-5 py-3.5 whitespace-nowrap">
                        {doc.expediente_cut && doc.expediente_id ? (
                          <Link
                            to={`/expedientes/${doc.expediente_id}`}
                            className="font-mono text-xs font-semibold text-blue-700 bg-blue-50 px-2 py-0.5 rounded border border-blue-200 hover:bg-blue-100 transition"
                          >
                            {doc.expediente_cut}
                          </Link>
                        ) : doc.expediente_cut ? (
                          <span className="font-mono text-xs font-semibold text-blue-700 bg-blue-50 px-2 py-0.5 rounded border border-blue-200">
                            {doc.expediente_cut}
                          </span>
                        ) : (
                          <span className="text-slate-400 text-xs">Autónomo</span>
                        )}
                      </td>
                      <td className="px-5 py-3.5 whitespace-nowrap text-slate-500 text-[11px]">
                        <div>{new Date(doc.actualizado_en).toLocaleDateString('es-PE')}</div>
                        <div className="text-slate-400 text-[10px]">
                          {new Date(doc.actualizado_en).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })}
                        </div>
                      </td>
                      <td className="px-5 py-3.5 whitespace-nowrap text-right space-x-2">
                        <button
                          type="button"
                          onClick={() => setDocumentoPrevisualizar(doc)}
                          className={`inline-flex items-center px-2.5 py-1 text-xs font-medium border rounded transition shadow-sm ${
                            doc.estado === 'BORRADOR'
                              ? 'text-slate-700 bg-white border-slate-300 hover:bg-slate-50'
                              : doc.estado === 'FIRMADO' || doc.estado === 'EMITIDO'
                                ? 'text-emerald-700 bg-emerald-50 border-emerald-200 hover:bg-emerald-100'
                                : 'text-indigo-700 bg-indigo-50 border-indigo-200 hover:bg-indigo-100'
                          }`}
                          title={
                            doc.estado === 'BORRADOR'
                              ? 'Vista previa PDF institucional A4'
                              : doc.estado === 'FIRMADO' || doc.estado === 'EMITIDO'
                                ? 'Ver PDF firmado PAdES A4'
                                : 'Ver PDF preparado congelado'
                          }
                        >
                          {doc.estado === 'BORRADOR'
                            ? 'Vista previa'
                            : doc.estado === 'FIRMADO' || doc.estado === 'EMITIDO'
                              ? 'Ver PDF firmado'
                              : 'Ver PDF preparado'}
                        </button>
                        {doc.estado === 'BORRADOR' ? (
                          <button
                            type="button"
                            onClick={() => navigate(`/documentos/institucionales/${doc.documento_interno_id}`)}
                            className="inline-flex items-center px-2.5 py-1 text-xs font-semibold text-slate-900 bg-slate-100 border border-slate-300 rounded hover:bg-slate-200 transition cursor-pointer"
                          >
                            Editar
                          </button>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => navigate(`/documentos/institucionales/${doc.documento_interno_id}`)}
                              className="inline-flex items-center px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 border border-slate-200 rounded hover:bg-slate-200 transition cursor-pointer"
                            >
                              Consultar
                            </button>
                            {(doc.estado === 'EMITIDO' || doc.estado === 'FIRMADO') && (
                              <button
                                type="button"
                                onClick={() =>
                                  navigate(
                                    `/documentos/institucionales/nuevo?responderA=${encodeURIComponent(doc.documento_interno_id)}`,
                                  )
                                }
                                className="inline-flex items-center px-2.5 py-1 text-xs font-semibold text-slate-900 bg-white border border-slate-400 rounded hover:bg-slate-100 transition cursor-pointer"
                              >
                                Responder
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Modal de Vista Previa o PDF Preparado */}
      <ModalVistaPreviaPdf
        documentoId={documentoPrevisualizar?.documento_interno_id ?? null}
        asunto={documentoPrevisualizar?.asunto}
        estado={documentoPrevisualizar?.estado}
        numeroDocumento={documentoPrevisualizar?.numero_documento}
        isOpen={Boolean(documentoPrevisualizar)}
        onClose={() => setDocumentoPrevisualizar(null)}
      />
    </div>
  );
};

export default BandejaMemorandosPage;
