import { useState } from 'react';

export interface ItemSolicitudUI {
  numeroItem: number;
  codigoBien: string;
  descripcion: string;
  unidadMedida: string;
  cantidadSolicitada: number;
  justificacion: string;
  observaciones: string;
}

interface Props {
  items: ItemSolicitudUI[];
  onChange: (items: ItemSolicitudUI[]) => void;
  soloLectura?: boolean;
  obligatorio?: boolean;
}

const UNIDADES_SUGERIDAS = ['Unidad', 'Bidón', 'Paquete', 'Caja', 'Resma', 'Metro', 'Juego', 'Litro'];

export function ItemsSolicitudEditorPanel({
  items,
  onChange,
  soloLectura = false,
  obligatorio = false,
}: Props) {
  const [borradoresCantidad, setBorradoresCantidad] = useState<Record<number, string>>({});

  const agregarItem = () => {
    const siguiente = items.length > 0 ? Math.max(...items.map((i) => i.numeroItem)) + 1 : 1;
    onChange([
      ...items,
      {
        numeroItem: siguiente,
        codigoBien: '',
        descripcion: '',
        unidadMedida: 'Unidad',
        cantidadSolicitada: 1,
        justificacion: '',
        observaciones: '',
      },
    ]);
  };

  const actualizarItem = (idx: number, patch: Partial<ItemSolicitudUI>) => {
    onChange(items.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  };

  const retirarItem = (idx: number) => {
    const restantes = items.filter((_, i) => i !== idx).map((it, i) => ({ ...it, numeroItem: i + 1 }));
    setBorradoresCantidad({});
    onChange(restantes);
  };

  const manejarCambioCantidad = (idx: number, numeroItem: number, valorCrudo: string) => {
    setBorradoresCantidad((prev) => ({ ...prev, [numeroItem]: valorCrudo }));
    const normalizado = valorCrudo.replace(',', '.').trim();
    if (normalizado === '') {
      actualizarItem(idx, { cantidadSolicitada: 0 });
      return;
    }
    const parsed = Number(normalizado);
    if (Number.isFinite(parsed) && parsed >= 0) {
      actualizarItem(idx, { cantidadSolicitada: parsed });
    }
  };

  const manejarBlurCantidad = (numeroItem: number, cantidadActual: number) => {
    setBorradoresCantidad((prev) => {
      const next = { ...prev };
      if (cantidadActual > 0) {
        delete next[numeroItem];
      }
      return next;
    });
  };

  return (
    <section
      aria-label="Bienes o materiales solicitados"
      className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-slate-900">
            Bienes o materiales solicitados {obligatorio ? <span className="text-rose-600">*</span> : '(opcional)'}
          </h3>
          <p className="text-xs text-slate-600">
            Detalle cada bien, cantidad y justificación. Una vez confirmado o firmado el documento, el pedido original queda protegido.
          </p>
        </div>
        {!soloLectura && (
          <button
            type="button"
            onClick={agregarItem}
            className="rounded-lg bg-[#006EC7] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#005294] cursor-pointer"
          >
            + Agregar ítem
          </button>
        )}
      </div>

      {items.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 bg-white p-4 text-center text-xs text-slate-600">
          {obligatorio
            ? 'Aún no ha registrado bienes solicitados. Haga clic en «+ Agregar ítem» (por ejemplo: Bidón de agua — 2 unidades).'
            : 'Sin ítems estructurados agregados.'}
        </div>
      ) : (
        <div className="space-y-2.5">
          {items.map((it, idx) => (
            <div
              key={`${it.numeroItem}-${idx}`}
              className="grid gap-2 rounded-lg border border-slate-200 bg-white p-3 text-xs sm:grid-cols-12"
            >
              <div className="flex items-center justify-between sm:col-span-12">
                <span className="font-bold text-slate-800">Ítem {it.numeroItem}</span>
                {!soloLectura && (
                  <button
                    type="button"
                    onClick={() => retirarItem(idx)}
                    className="text-xs font-semibold text-rose-700 hover:underline cursor-pointer"
                  >
                    Retirar
                  </button>
                )}
              </div>

              <label className="sm:col-span-5">
                <span className="font-medium text-slate-700">Descripción del bien *</span>
                <input
                  type="text"
                  disabled={soloLectura}
                  value={it.descripcion}
                  onChange={(e) => actualizarItem(idx, { descripcion: e.target.value })}
                  placeholder="Ej. Bidón de agua de mesa 20 L"
                  className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs disabled:bg-slate-100"
                />
              </label>

              <label className="sm:col-span-2">
                <span className="font-medium text-slate-700">Código (opc.)</span>
                <input
                  type="text"
                  disabled={soloLectura}
                  value={it.codigoBien}
                  onChange={(e) => actualizarItem(idx, { codigoBien: e.target.value })}
                  placeholder="Ej. MAT-01"
                  className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs disabled:bg-slate-100"
                />
              </label>

              <label className="sm:col-span-3">
                <span className="font-medium text-slate-700">Unidad de medida *</span>
                <input
                  type="text"
                  list="unidades-medida-sigd"
                  disabled={soloLectura}
                  value={it.unidadMedida}
                  onChange={(e) => actualizarItem(idx, { unidadMedida: e.target.value })}
                  placeholder="Unidad"
                  className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs disabled:bg-slate-100"
                />
              </label>

              <label className="sm:col-span-2">
                <span className="font-medium text-slate-700">Cantidad *</span>
                <input
                  type="number"
                  min={0.001}
                  step="any"
                  inputMode="decimal"
                  disabled={soloLectura}
                  value={
                    borradoresCantidad[it.numeroItem] !== undefined
                      ? borradoresCantidad[it.numeroItem]
                      : it.cantidadSolicitada > 0
                        ? String(it.cantidadSolicitada)
                        : ''
                  }
                  onChange={(e) => manejarCambioCantidad(idx, it.numeroItem, e.target.value)}
                  onBlur={() => manejarBlurCantidad(it.numeroItem, it.cantidadSolicitada)}
                  className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs disabled:bg-slate-100"
                />
              </label>

              <label className="sm:col-span-7">
                <span className="font-medium text-slate-700">Justificación *</span>
                <input
                  type="text"
                  disabled={soloLectura}
                  value={it.justificacion}
                  onChange={(e) => actualizarItem(idx, { justificacion: e.target.value })}
                  placeholder="Ej. Abastecimiento para oficina de Coordinación DSI"
                  className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs disabled:bg-slate-100"
                />
              </label>

              <label className="sm:col-span-5">
                <span className="font-medium text-slate-700">Observaciones (opcional)</span>
                <input
                  type="text"
                  disabled={soloLectura}
                  value={it.observaciones}
                  onChange={(e) => actualizarItem(idx, { observaciones: e.target.value })}
                  placeholder="Ej. Se entregan 2 bidones vacíos"
                  className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs disabled:bg-slate-100"
                />
              </label>
            </div>
          ))}
          <datalist id="unidades-medida-sigd">
            {UNIDADES_SUGERIDAS.map((u) => (
              <option key={u} value={u} />
            ))}
          </datalist>
        </div>
      )}
    </section>
  );
}
