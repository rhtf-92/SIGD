import React, { useState, useMemo } from 'react';
import type {
  CatalogoBorradorItem,
  TipoCatalogoInstitucional,
} from '../../../services/catalogoInstitucionalService';

export interface TarifaItemForm {
  id?: string;
  concepto: string;
  moneda: string;
  monto: number | string;
  descripcion: string;
}

interface CatalogoModalConceptoProps {
  modo: 'CREAR' | 'EDITAR';
  codigoCatalogo: 'TUPA' | 'SUIZA-BSP';
  item?: CatalogoBorradorItem | null;
  borradorVersion?: string;
  codigosExistentes?: string[];
  onCerrar: () => void;
  onGuardar: (data: any) => Promise<void>;
}

export function CatalogoModalConcepto({
  modo,
  codigoCatalogo: _codigoCatalogo,
  item,
  borradorVersion = 'TUPA 2026-V2 (Borrador)',
  codigosExistentes = [],
  onCerrar,
  onGuardar,
}: CatalogoModalConceptoProps) {
  // 1. Tipo de concepto (obligatoriamente 2 opciones institucionales)
  const [tipoConcepto, setTipoConcepto] = useState<TipoCatalogoInstitucional>(() => {
    if (
      item?.tipo_catalogo === 'BIEN_SERVICIO_PRODUCTIVO' ||
      (item as any)?.tipo === 'BIEN_SERVICIO_PRODUCTIVO' ||
      (item?.codigo && (item.codigo.startsWith('SUIZA-BSP') || item.codigo.startsWith('BSP')))
    ) {
      return 'BIEN_SERVICIO_PRODUCTIVO';
    }
    return 'PROCEDIMIENTO_ADMINISTRATIVO';
  });

  // Generador de código sugerido según el tipo y códigos existentes
  const calcularCodigoSugerido = (tipo: TipoCatalogoInstitucional): string => {
    if (tipo === 'PROCEDIMIENTO_ADMINISTRATIVO') {
      const tupaNums = codigosExistentes
        .map((c) => {
          const m = c.match(/^TUPA-(\d+)$/i);
          return m ? parseInt(m[1], 10) : 0;
        })
        .filter((n) => n > 0);
      const maxN = tupaNums.length > 0 ? Math.max(...tupaNums) : 39;
      return `TUPA-${String(maxN + 1).padStart(2, '0')}`;
    } else {
      const bspNums = codigosExistentes
        .map((c) => {
          const m = c.match(/^(?:SUIZA-)?BSP-(\d+)(?:-\d+)?$/i);
          return m ? parseInt(m[1], 10) : 0;
        })
        .filter((n) => n > 0);
      const maxN = bspNums.length > 0 ? Math.max(...bspNums) : 33;
      return `BSP-${String(maxN + 1).padStart(2, '0')}`;
    }
  };

  // 2. Metadatos principales (SIN DATOS PREDETERMINADOS EN MODO CREAR)
  const [codigo, setCodigo] = useState<string>(item?.codigo || '');

  const [nombre, setNombre] = useState<string>(item?.nombre || '');
  const [dependencia, setDependencia] = useState<string>(item?.dependencia || '');
  const [autoridad, setAutoridad] = useState<string>(item?.autoridad || '');
  const [rubro, setRubro] = useState<string>(item?.rubro || '');
  const [subRubro, setSubRubro] = useState<string>(item?.sub_rubro || '');
  const [plazo, setPlazo] = useState<string>(item?.plazo || '');
  const [unidadCobro, setUnidadCobro] = useState<string>(item?.unidad_cobro || '');
  const [descripcion, setDescripcion] = useState<string>(item?.observaciones || '');

  // 3. Múltiples Requisitos dinámicos (inicia vacío en modo crear)
  const [requisitos, setRequisitos] = useState<string[]>(() => {
    if (Array.isArray(item?.requisitos) && item!.requisitos.length > 0) {
      return item!.requisitos.map((r: any) =>
        typeof r === 'string' ? r : r?.denominacion || r?.descripcion || JSON.stringify(r)
      );
    }
    return [];
  });

  // 4. Múltiples Bases Legales dinámicas (inicia vacío en modo crear)
  const [basesLegales, setBasesLegales] = useState<string[]>(() => {
    if (item?.base_legal) {
      return item.base_legal
        .split(/;|\n/)
        .map((b) => b.trim())
        .filter((b) => b.length > 0);
    }
    return [];
  });

  // 5. Múltiples Tarifas dinámicas (inicia vacío en modo crear)
  const [tarifas, setTarifas] = useState<TarifaItemForm[]>(() => {
    if (Array.isArray(item?.tarifas) && item!.tarifas.length > 0) {
      return item!.tarifas.map((t: any) => ({
        concepto: t?.concepto || t?.tipo || t?.nombre || '',
        moneda: t?.moneda || 'PEN',
        monto: t?.monto !== undefined ? t.monto : (t?.monto_original ?? ''),
        descripcion: t?.descripcion || '',
      }));
    }
    return [];
  });

  const [montoTextoManual, setMontoTextoManual] = useState<string>(item?.monto_texto || '');
  const [usarMontoManual, setUsarMontoManual] = useState<boolean>(Boolean(item?.monto_texto && (!item?.tarifas || item.tarifas.length === 0)));

  const [uitPorcentajeInput, setUitPorcentajeInput] = useState<string>('');
  const VALOR_UIT_2026 = 5500.0;
  const montoCalculadoUit = useMemo(() => {
    const p = parseFloat(uitPorcentajeInput);
    if (isNaN(p) || p <= 0) return null;
    return ((p / 100) * VALOR_UIT_2026).toFixed(2);
  }, [uitPorcentajeInput]);

  const handleAplicarUitCalculada = () => {
    if (!montoCalculadoUit) return;
    const p = parseFloat(uitPorcentajeInput);
    setTarifas((prev) => [
      ...prev,
      {
        concepto: prev.length === 0 ? 'Derecho de tramitación' : `Tasa ${p}% UIT`,
        monto: montoCalculadoUit,
        moneda: 'PEN',
        descripcion: `${p}% UIT (S/. 5,500.00)`,
      },
    ]);
    setUitPorcentajeInput('');
  };

  const [enviando, setEnviando] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // Manejo de cambio de tipo de concepto
  const handleCambiarTipo = (nuevoTipo: TipoCatalogoInstitucional) => {
    setTipoConcepto(nuevoTipo);
    if (modo === 'CREAR') {
      // Si el código actual estaba vacío o coincidía con una sugerencia previa, actualizar al nuevo formato
      if (!codigo.trim() || codigo.startsWith('TUPA-') || codigo.startsWith('BSP-')) {
        setCodigo(calcularCodigoSugerido(nuevoTipo));
      }
    }
  };

  // Manejo de requisitos dinámicos
  const handleAgregarRequisito = () => {
    setRequisitos((prev) => [...prev, '']);
  };

  const handleModificarRequisito = (index: number, valor: string) => {
    setRequisitos((prev) => {
      const nuevo = [...prev];
      nuevo[index] = valor;
      return nuevo;
    });
  };

  const handleEliminarRequisito = (index: number) => {
    setRequisitos((prev) => prev.filter((_, i) => i !== index));
  };

  const handleMoverRequisito = (index: number, direccion: 'ARRIBA' | 'ABAJO') => {
    setRequisitos((prev) => {
      const nuevo = [...prev];
      const targetIndex = direccion === 'ARRIBA' ? index - 1 : index + 1;
      if (targetIndex < 0 || targetIndex >= nuevo.length) return prev;
      const temp = nuevo[index];
      nuevo[index] = nuevo[targetIndex];
      nuevo[targetIndex] = temp;
      return nuevo;
    });
  };

  // Manejo de bases legales dinámicas
  const handleAgregarBaseLegal = () => {
    setBasesLegales((prev) => [...prev, '']);
  };

  const handleModificarBaseLegal = (index: number, valor: string) => {
    setBasesLegales((prev) => {
      const nuevo = [...prev];
      nuevo[index] = valor;
      return nuevo;
    });
  };

  const handleEliminarBaseLegal = (index: number) => {
    setBasesLegales((prev) => prev.filter((_, i) => i !== index));
  };

  // Manejo de tarifas dinámicas
  const handleAgregarTarifa = () => {
    setTarifas((prev) => [
      ...prev,
      {
        concepto: '',
        moneda: 'PEN',
        monto: '',
        descripcion: '',
      },
    ]);
  };

  const handleModificarTarifa = (index: number, campo: keyof TarifaItemForm, valor: string | number) => {
    setTarifas((prev) => {
      const nuevo = [...prev];
      nuevo[index] = { ...nuevo[index], [campo]: valor };
      return nuevo;
    });
  };

  const handleEliminarTarifa = (index: number) => {
    setTarifas((prev) => prev.filter((_, i) => i !== index));
  };

  // Calcular texto de tarifa resumen
  const calcularMontoTextoCalculado = (): string => {
    if (tarifas.length === 0) return 'Gratuito';
    const tarifasConMonto = tarifas.filter((t) => t.monto !== '' && !isNaN(Number(t.monto)));
    if (tarifasConMonto.length === 0) return 'Gratuito';
    if (tarifasConMonto.length === 1) {
      const t = tarifasConMonto[0];
      const m = Number(t.monto);
      if (m === 0) return 'Gratuito';
      const sim = t.moneda === 'USD' ? '$' : 'S/.';
      return `${sim} ${m.toFixed(2)}${t.descripcion ? ` (${t.descripcion})` : ''}`;
    }
    const montos = tarifasConMonto.map((t) => {
      const sim = t.moneda === 'USD' ? '$' : 'S/.';
      return `${sim} ${(Number(t.monto) || 0).toFixed(2)}`;
    });
    return `${montos.join(' / ')} (Tarifas diferenciadas)`;
  };

  const montoTextoFinal = useMemo(() => {
    if (usarMontoManual && montoTextoManual.trim()) {
      return montoTextoManual.trim();
    }
    return calcularMontoTextoCalculado();
  }, [usarMontoManual, montoTextoManual, tarifas]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    // 1. Validaciones de campos obligatorios universales
    if (!codigo.trim()) {
      setError('El código del concepto es obligatorio.');
      return;
    }
    if (!nombre.trim()) {
      setError('La denominación oficial del concepto es obligatoria.');
      return;
    }

    // 2. Validación de código duplicado en la misma versión
    const codigoNormalizado = codigo.trim().toUpperCase();
    const codigoOriginal = item?.codigo?.trim().toUpperCase();
    if ((modo === 'CREAR' || codigoNormalizado !== codigoOriginal) && codigosExistentes.includes(codigoNormalizado)) {
      setError(`El código "${codigoNormalizado}" ya existe en este catálogo. Ingrese un código único.`);
      return;
    }

    // 3. Validación de tarifas negativas
    for (let idx = 0; idx < tarifas.length; idx++) {
      const t = tarifas[idx];
      if (t.monto !== '' && !isNaN(Number(t.monto))) {
        if (Number(t.monto) < 0) {
          setError(`La tarifa "${t.concepto || `#${idx + 1}`}" no puede tener un monto negativo.`);
          return;
        }
      }
    }

    // 4. Procesar lista de requisitos limpios
    const reqLimpios = requisitos
      .map((r) => r.trim())
      .filter((r) => r.length > 0);

    // 5. Procesar lista de bases legales limpias
    const baseLegalFinal = basesLegales
      .map((b) => b.trim())
      .filter((b) => b.length > 0)
      .join('; ');

    // 6. Procesar lista de tarifas limpias
    const tarifasLimpias = tarifas
      .filter((t) => t.concepto.trim() || t.monto !== '')
      .map((t) => ({
        concepto: t.concepto.trim() || 'Tarifa general',
        moneda: t.moneda || 'PEN',
        monto: t.monto !== '' ? Number(t.monto) : 0,
        descripcion: t.descripcion.trim(),
      }));

    const data: any = {
      codigo: codigoNormalizado,
      nombre: nombre.trim(),
      tipo_catalogo: tipoConcepto,
      rubro: rubro.trim() || null,
      sub_rubro: subRubro.trim() || null,
      dependencia: dependencia.trim() || null,
      autoridad: tipoConcepto === 'PROCEDIMIENTO_ADMINISTRATIVO' ? (autoridad.trim() || null) : null,
      plazo: tipoConcepto === 'PROCEDIMIENTO_ADMINISTRATIVO' ? (plazo.trim() || null) : null,
      unidad_cobro: unidadCobro.trim() || null,
      monto_texto: montoTextoFinal,
      tarifas: tarifasLimpias,
      requisitos: reqLimpios,
      base_legal: baseLegalFinal || null,
      observaciones: descripcion.trim() || null,
      fuente: 'TUPA Institucional IESTP Suiza',
    };

    setError(null);
    setEnviando(true);
    try {
      await onGuardar(data);
      onCerrar();
    } catch (err: any) {
      setError(err?.response?.data?.message || err?.message || 'Error al guardar el concepto en PostgreSQL.');
    } finally {
      setEnviando(false);
    }
  };

  const esProcedimiento = tipoConcepto === 'PROCEDIMIENTO_ADMINISTRATIVO';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col rounded-2xl bg-white shadow-2xl overflow-hidden border border-slate-200">
        {/* CABECERA DEL MODAL */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 bg-emerald-50/80">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-600 text-white text-xl font-bold shadow-xs">
              {modo === 'CREAR' ? '➕' : '✏️'}
            </span>
            <div>
              <h3 className="text-lg font-black text-slate-900">
                {modo === 'CREAR' ? 'AGREGAR CONCEPTO INSTITUCIONAL' : 'Editar Concepto en Borrador'}
              </h3>
              <p className="text-xs font-semibold text-emerald-800">
                Destino: {borradorVersion}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCerrar}
            className="rounded-lg p-2 text-slate-400 hover:bg-slate-200 hover:text-slate-700 transition cursor-pointer"
            title="Cerrar ventana"
          >
            ✕
          </button>
        </div>

        {/* ALERTA DE GOBERNANZA Y VERSIONADO */}
        <div className="bg-blue-50 border-b border-blue-200 px-6 py-2.5 text-xs text-blue-900 flex items-center gap-2">
          <span>🛡️</span>
          <span>
            <strong>Gobernanza Institucional:</strong> TUPA 2026-V1 permanece inmutable. El concepto se registrará directamente en este borrador de trabajo en PostgreSQL.
          </span>
        </div>

        {/* FORMULARIO ADAPTATIVO */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-5 text-xs">
          {error && (
            <div className="rounded-xl border border-rose-300 bg-rose-50 p-3.5 text-xs text-rose-800 font-bold">
              ⚠️ {error}
            </div>
          )}

          {/* 1. SELECCIÓN OBLIGATORIA DEL TIPO DE CONCEPTO */}
          <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-2.5">
            <label className="block font-black uppercase tracking-wider text-slate-800 text-xs">
              1. TIPO DE CONCEPTO <span className="text-red-500">*</span>
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label
                className={`flex items-start gap-3 p-3.5 rounded-xl border-2 cursor-pointer transition ${
                  esProcedimiento
                    ? 'border-emerald-600 bg-emerald-50 text-emerald-950 font-bold shadow-xs'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                }`}
              >
                <input
                  type="radio"
                  name="tipoConcepto"
                  value="PROCEDIMIENTO_ADMINISTRATIVO"
                  checked={esProcedimiento}
                  onChange={() => handleCambiarTipo('PROCEDIMIENTO_ADMINISTRATIVO')}
                  className="mt-1 text-emerald-600 focus:ring-emerald-500 h-4 w-4"
                />
                <div>
                  <span className="block text-sm font-black text-slate-900">Procedimiento Administrativo</span>
                  <span className="block text-[11px] text-slate-600 font-normal mt-0.5">
                    Trámites formales del TUPA oficial (FUT, constancias, certificaciones modulares, traslados, convalidación, titulación).
                  </span>
                </div>
              </label>

              <label
                className={`flex items-start gap-3 p-3.5 rounded-xl border-2 cursor-pointer transition ${
                  !esProcedimiento
                    ? 'border-blue-600 bg-blue-50 text-blue-950 font-bold shadow-xs'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                }`}
              >
                <input
                  type="radio"
                  name="tipoConcepto"
                  value="BIEN_SERVICIO_PRODUCTIVO"
                  checked={!esProcedimiento}
                  onChange={() => handleCambiarTipo('BIEN_SERVICIO_PRODUCTIVO')}
                  className="mt-1 text-blue-600 focus:ring-blue-500 h-4 w-4"
                />
                <div>
                  <span className="block text-sm font-black text-slate-900">Bien o Servicio Productivo</span>
                  <span className="block text-[11px] text-slate-600 font-normal mt-0.5">
                    Bienes producidos y servicios prestados por centros de producción institucional (agropecuarios, mecánica, alquileres, ensayos).
                  </span>
                </div>
              </label>
            </div>
          </div>

          {/* 2. CÓDIGO Y DENOMINACIÓN OFICIAL */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block font-bold text-slate-800">
                  Código del concepto <span className="text-red-500">*</span>
                </label>
                {modo === 'CREAR' && (
                  <button
                    type="button"
                    onClick={() => setCodigo(calcularCodigoSugerido(tipoConcepto))}
                    className="text-[10px] text-blue-700 font-bold hover:underline"
                    title="Generar código sugerido automático"
                  >
                    Sugerir código
                  </button>
                )}
              </div>
              <input
                type="text"
                value={codigo}
                onChange={(e) => setCodigo(e.target.value)}
                placeholder={esProcedimiento ? 'Ej.: TUPA-40' : 'Ej.: BSP-34'}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 font-mono font-bold uppercase focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                required
              />
              <span className="text-[10px] text-slate-500 mt-0.5 block">Identificador institucional único</span>
            </div>

            <div className="md:col-span-2">
              <label className="block font-bold text-slate-800 mb-1">
                Denominación oficial {esProcedimiento ? 'del procedimiento' : 'del bien o servicio'} <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                value={nombre}
                onChange={(e) => setNombre(e.target.value)}
                placeholder={
                  esProcedimiento
                    ? 'Nombre formal del procedimiento institucional...'
                    : 'Nombre formal del bien o servicio institucional...'
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 font-semibold focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                required
              />
            </div>
          </div>

          {/* 3. CAMPOS ADAPTATIVOS: ESTRUCTURA SEGÚN TIPO */}
          {esProcedimiento ? (
            /* ESTRUCTURA PARA PROCEDIMIENTO ADMINISTRATIVO */
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block font-bold text-slate-800 mb-1">
                    Dependencia o unidad responsable
                  </label>
                  <input
                    type="text"
                    value={dependencia}
                    onChange={(e) => setDependencia(e.target.value)}
                    placeholder="Ej.: Secretaría Académica, Tesorería, Dirección de Unidad..."
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-800 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-800 mb-1">
                    Autoridad competente que resuelve
                  </label>
                  <input
                    type="text"
                    value={autoridad}
                    onChange={(e) => setAutoridad(e.target.value)}
                    placeholder="Ej.: Dirección General, Jefatura de Unidad Académica..."
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-800 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block font-bold text-slate-800 mb-1">
                    Rubro institucional
                  </label>
                  <input
                    type="text"
                    value={rubro}
                    onChange={(e) => setRubro(e.target.value)}
                    placeholder="Ej.: Venta de Servicios, Proceso de Titulación, Certificaciones..."
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-800 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-800 mb-1">
                    Subrubro institucional (opcional)
                  </label>
                  <input
                    type="text"
                    value={subRubro}
                    onChange={(e) => setSubRubro(e.target.value)}
                    placeholder="Ej.: Certificaciones Modulares, Duplicados..."
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-800 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block font-bold text-slate-800 mb-1">
                    Plazo de atención
                  </label>
                  <input
                    type="text"
                    value={plazo}
                    onChange={(e) => setPlazo(e.target.value)}
                    placeholder="Ej.: 3 días hábiles, Inmediato, 7 días útiles..."
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-800 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-800 mb-1">
                    Unidad de cobro (cuando corresponda)
                  </label>
                  <input
                    type="text"
                    value={unidadCobro}
                    onChange={(e) => setUnidadCobro(e.target.value)}
                    placeholder="Ej.: Trámite, Expediente, Solicitud..."
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-800 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                  />
                </div>
              </div>
            </div>
          ) : (
            /* ESTRUCTURA PARA BIEN O SERVICIO PRODUCTIVO */
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block font-bold text-slate-800 mb-1">
                    Área o centro de producción responsable
                  </label>
                  <input
                    type="text"
                    value={dependencia}
                    onChange={(e) => setDependencia(e.target.value)}
                    placeholder="Ej.: Área de Producción Agropecuaria, Taller de Mecánica..."
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-800 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-800 mb-1">
                    Unidad de medida (cuando corresponda)
                  </label>
                  <input
                    type="text"
                    value={unidadCobro}
                    onChange={(e) => setUnidadCobro(e.target.value)}
                    placeholder="Ej.: Unidad, Litro, Kilo, Módulo, Hora, Jornal..."
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-800 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block font-bold text-slate-800 mb-1">
                    Categoría productiva
                  </label>
                  <input
                    type="text"
                    value={rubro}
                    onChange={(e) => setRubro(e.target.value)}
                    placeholder="Ej.: Gestión de Recursos Propios, Producción Agropecuaria, Alquileres..."
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-800 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-800 mb-1">
                    Subcategoría productiva (opcional)
                  </label>
                  <input
                    type="text"
                    value={subRubro}
                    onChange={(e) => setSubRubro(e.target.value)}
                    placeholder="Ej.: Módulo Bovinos, Maquinaria Pesada, Insumos..."
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-800 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                  />
                </div>
              </div>
            </div>
          )}

          {/* 4. TARIFAS Y PRECIOS OFICIALES (MÚLTIPLES TARIFAS SIN PRECARGA) */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <label className="block font-black text-slate-900 text-xs">
                  {esProcedimiento ? 'DERECHOS DE TRAMITACIÓN Y TARIFAS' : 'PRECIOS Y TARIFAS PRODUCTIVAS'}
                </label>
                <p className="text-[11px] text-slate-500">
                  {esProcedimiento
                    ? 'Registre las tarifas del procedimiento (pueden ser gratuitas o con montos diferenciados).'
                    : 'Registre los precios o tarifas de venta del bien o prestación del servicio.'}
                </p>
              </div>
              <button
                type="button"
                onClick={handleAgregarTarifa}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-800 transition cursor-pointer shadow-2xs"
              >
                <span>➕</span>
                <span>{tarifas.length === 0 ? 'Agregar tarifa' : 'Agregar otra tarifa'}</span>
              </button>
            </div>

            {esProcedimiento && (
              <div className="rounded-lg bg-blue-50/90 p-3 border border-blue-200 text-xs text-blue-900 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-extrabold text-blue-800">UIT Institucional 2026: S/. 5,500.00</span>
                    <span className="text-blue-400">•</span>
                    <span className="text-[11px] text-blue-700">Calculadora interactiva de tasas reglamentarias sobre UIT</span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 bg-white/80 p-2 rounded-md border border-blue-100">
                  <label className="text-[11px] font-bold text-slate-700">Calcular % UIT:</label>
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      max="100"
                      value={uitPorcentajeInput}
                      onChange={(e) => setUitPorcentajeInput(e.target.value)}
                      placeholder="Ej.: 0.64"
                      className="w-20 rounded border border-blue-300 px-2 py-1 text-xs font-bold text-blue-950 bg-white"
                    />
                    <span className="font-bold text-blue-900">%</span>
                  </div>
                  {montoCalculadoUit && (
                    <span className="text-xs font-extrabold text-emerald-700 bg-emerald-50 px-2 py-1 rounded border border-emerald-200">
                      = S/. {montoCalculadoUit} ({uitPorcentajeInput}% × S/. 5,500.00)
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={!montoCalculadoUit}
                    onClick={handleAplicarUitCalculada}
                    className="rounded bg-blue-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-40 transition cursor-pointer"
                  >
                    + Aplicar como tarifa
                  </button>
                </div>
              </div>
            )}

            {tarifas.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-300 p-3.5 text-center text-slate-500 bg-white/60">
                <p className="text-xs">No hay tarifas específicas agregadas (se consignará como <strong>Gratuito</strong> por defecto).</p>
                <button
                  type="button"
                  onClick={handleAgregarTarifa}
                  className="mt-1 text-xs text-emerald-700 font-bold hover:underline cursor-pointer"
                >
                  + Agregar tarifa o precio
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                {tarifas.map((t, idx) => (
                  <div key={idx} className="flex flex-col sm:flex-row items-center gap-2 bg-white p-2.5 rounded-lg border border-slate-200">
                    {/* Denominación de la tarifa */}
                    <div className="flex-1 w-full">
                      <input
                        type="text"
                        value={t.concepto}
                        onChange={(e) => handleModificarTarifa(idx, 'concepto', e.target.value)}
                        placeholder="Denominación (Ej.: Tarifa general, Por mayor, Módulo)..."
                        className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs text-slate-800"
                      />
                    </div>

                    {/* Selector de moneda */}
                    <div className="w-full sm:w-24">
                      <select
                        value={t.moneda}
                        onChange={(e) => handleModificarTarifa(idx, 'moneda', e.target.value)}
                        className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs text-slate-800 font-bold"
                      >
                        <option value="PEN">S/. (PEN)</option>
                        <option value="USD">$ (USD)</option>
                      </select>
                    </div>

                    {/* Monto */}
                    <div className="w-full sm:w-32">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={t.monto}
                        onChange={(e) => handleModificarTarifa(idx, 'monto', e.target.value)}
                        placeholder="0.00"
                        className="w-full px-2.5 py-1.5 rounded border border-slate-300 text-xs font-extrabold text-slate-900 text-right"
                      />
                    </div>

                    {/* Descripción o % UIT */}
                    <div className="flex-1 w-full">
                      <input
                        type="text"
                        value={t.descripcion}
                        onChange={(e) => handleModificarTarifa(idx, 'descripcion', e.target.value)}
                        placeholder="Descripción o sustento (Ej.: 0.64% UIT, Boleta)..."
                        className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs text-slate-700"
                      />
                    </div>

                    {/* Botón eliminar tarifa */}
                    <button
                      type="button"
                      onClick={() => handleEliminarTarifa(idx)}
                      className="rounded p-1.5 text-rose-600 hover:bg-rose-50 transition cursor-pointer"
                      title="Eliminar esta tarifa"
                    >
                      🗑️
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Resumen o personalización de tarifa texto */}
            <div className="pt-2 border-t border-slate-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
              <div className="text-xs text-slate-700">
                <span className="font-bold">Tarifa formateada oficial: </span>
                <span className="font-extrabold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                  {montoTextoFinal}
                </span>
              </div>
              <label className="flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={usarMontoManual}
                  onChange={(e) => setUsarMontoManual(e.target.checked)}
                  className="rounded text-emerald-600 focus:ring-emerald-500"
                />
                <span>Personalizar texto descriptivo de tarifa</span>
              </label>
            </div>

            {usarMontoManual && (
              <div className="mt-2">
                <input
                  type="text"
                  value={montoTextoManual}
                  onChange={(e) => setMontoTextoManual(e.target.value)}
                  placeholder="Texto oficial personalizado de tarifa (Ej.: S/. 25.00 / 0.45% UIT / Según tasación)"
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-900 font-bold"
                />
              </div>
            )}
          </div>

          {/* 5. REQUISITOS O CONDICIONES DE PRESTACIÓN (ORDENABLES ↑ / ↓) */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <label className="block font-black text-slate-900 text-xs">
                  {esProcedimiento ? 'REQUISITOS DEL PROCEDIMIENTO' : 'REQUISITOS O CONDICIONES DE PRESTACIÓN (OPCIONAL)'}
                </label>
                <p className="text-[11px] text-slate-500">
                  {esProcedimiento
                    ? 'Agregue cada requisito formal exigido al administrado.'
                    : 'Condiciones de entrega, reserva o requisitos para adquirir el bien o servicio.'}
                </p>
              </div>
              <button
                type="button"
                onClick={handleAgregarRequisito}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-800 transition cursor-pointer shadow-2xs"
              >
                <span>➕</span>
                <span>{requisitos.length === 0 ? 'Agregar requisito' : 'Agregar otro requisito'}</span>
              </button>
            </div>

            {requisitos.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-300 p-3.5 text-center text-slate-500 bg-white/60">
                <p className="text-xs">No hay requisitos registrados. Pulse «+ Agregar requisito» para registrar uno nuevo.</p>
              </div>
            ) : (
              <div className="space-y-2">
                {requisitos.map((req, idx) => (
                  <div key={idx} className="flex items-center gap-2 bg-white p-2 rounded-lg border border-slate-200">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-100 text-[11px] font-bold text-slate-600">
                      {idx + 1}
                    </span>
                    <input
                      type="text"
                      value={req}
                      onChange={(e) => handleModificarRequisito(idx, e.target.value)}
                      placeholder="Descripción formal del requisito..."
                      className="flex-1 rounded border border-slate-300 px-3 py-1.5 text-xs text-slate-800 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                    />

                    {/* Botones de ordenamiento (↑ / ↓) */}
                    <div className="flex items-center gap-0.5">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => handleMoverRequisito(idx, 'ARRIBA')}
                        className="p-1 text-slate-500 hover:text-slate-800 disabled:opacity-30 disabled:cursor-not-allowed"
                        title="Mover arriba"
                      >
                        ▲
                      </button>
                      <button
                        type="button"
                        disabled={idx === requisitos.length - 1}
                        onClick={() => handleMoverRequisito(idx, 'ABAJO')}
                        className="p-1 text-slate-500 hover:text-slate-800 disabled:opacity-30 disabled:cursor-not-allowed"
                        title="Mover abajo"
                      >
                        ▼
                      </button>
                    </div>

                    {/* Botón eliminar */}
                    <button
                      type="button"
                      onClick={() => handleEliminarRequisito(idx)}
                      className="rounded p-1.5 text-rose-600 hover:bg-rose-50 transition cursor-pointer"
                      title="Eliminar este requisito"
                    >
                      🗑️
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 6. BASE LEGAL Y SUSTENTO NORMATIVO (MÚLTIPLES REFERENCIAS SIN NORMAS INVENTADAS) */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <label className="block font-black text-slate-900 text-xs">
                  {esProcedimiento ? 'BASE LEGAL DE SUSTENTO' : 'SUSTENTO NORMATIVO INSTITUCIONAL (OPCIONAL)'}
                </label>
                <p className="text-[11px] text-slate-500">
                  {esProcedimiento
                    ? 'Leyes, decretos, reglamentos o resoluciones que sustentan este procedimiento.'
                    : 'Resoluciones o normas institucionales que habilitan la producción o comercialización.'}
                </p>
              </div>
              <button
                type="button"
                onClick={handleAgregarBaseLegal}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-800 transition cursor-pointer shadow-2xs"
              >
                <span>➕</span>
                <span>{basesLegales.length === 0 ? 'Agregar base legal' : 'Agregar otra norma'}</span>
              </button>
            </div>

            {basesLegales.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-300 p-3.5 text-center text-slate-500 bg-white/60">
                <p className="text-xs">Sin base legal registrada. Pulse «+ Agregar base legal» para incorporar normas específicas.</p>
              </div>
            ) : (
              <div className="space-y-2">
                {basesLegales.map((base, idx) => (
                  <div key={idx} className="flex items-center gap-2 bg-white p-2 rounded-lg border border-slate-200">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-100 text-[11px] font-bold text-slate-600">
                      § {idx + 1}
                    </span>
                    <input
                      type="text"
                      value={base}
                      onChange={(e) => handleModificarBaseLegal(idx, e.target.value)}
                      placeholder="Ej.: Ley N.° 30512, Ley N.° 27444, R.D. N.° 048-2026-IESTP-SUIZA..."
                      className="flex-1 rounded border border-slate-300 px-3 py-1.5 text-xs text-slate-800 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                    />
                    <button
                      type="button"
                      onClick={() => handleEliminarBaseLegal(idx)}
                      className="rounded p-1.5 text-rose-600 hover:bg-rose-50 transition cursor-pointer"
                      title="Eliminar esta base legal"
                    >
                      🗑️
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 7. DESCRIPCIÓN O ALCANCES ADICIONALES */}
          <div>
            <label className="block font-bold text-slate-800 mb-1">
              {esProcedimiento ? 'Descripción o alcances adicionales del procedimiento' : 'Descripción y especificaciones técnicas del bien o servicio'}
            </label>
            <textarea
              rows={2}
              value={descripcion}
              onChange={(e) => setDescripcion(e.target.value)}
              placeholder={
                esProcedimiento
                  ? 'Observaciones sobre la tramitación, horarios de atención, canales digitales o presenciales...'
                  : 'Especificaciones de calidad, presentación, características de producción o modalidades de entrega...'
              }
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-800 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
            />
          </div>

          {/* BOTONES DE ACCIÓN */}
          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
            <button
              type="button"
              onClick={onCerrar}
              disabled={enviando}
              className="rounded-xl border border-slate-300 px-5 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-100 transition cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={enviando}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-6 py-2.5 text-xs font-black uppercase tracking-wider text-white hover:bg-emerald-700 active:bg-emerald-800 transition shadow-md disabled:opacity-50 cursor-pointer ring-2 ring-emerald-500/20"
            >
              <span>{modo === 'CREAR' ? '➕' : '💾'}</span>
              <span>
                {enviando
                  ? 'Guardando en PostgreSQL...'
                  : modo === 'CREAR'
                  ? 'Guardar Concepto en Borrador'
                  : 'Guardar Cambios en Borrador'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
