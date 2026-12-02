import { useRef } from "react";

import type { Usuario } from "../../types/usuarioAdmin";

interface Props {
  usuario: Usuario;
  isDeleting: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}

export default function UserDeleteConfirmModal({
  usuario,
  isDeleting,
  onClose,
  onConfirm,
}: Props) {
  const enviandoRef = useRef(false);

  async function manejarConfirmacion() {
    if (isDeleting || enviandoRef.current) return;
    enviandoRef.current = true;
    try {
      await onConfirm();
    } finally {
      enviandoRef.current = false;
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Eliminar cuenta de ${usuario.nombre}`}
    >
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
        <div className="mb-4 flex items-start justify-between">
          <div>
            <h2 className="text-xl font-bold">Eliminar usuario</h2>
            <p className="text-sm text-slate-500">{usuario.nombre}</p>
          </div>
        </div>

        <p className="text-sm text-slate-700">
          ¿Estás seguro de que deseas eliminar a este usuario? Esta acción no se puede deshacer.
        </p>

        <div className="mt-6 flex justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={isDeleting}
            className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-60"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={() => void manejarConfirmacion()}
            disabled={isDeleting}
            className="rounded-lg bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-60"
          >
            {isDeleting ? "Eliminando..." : "Eliminar"}
          </button>
        </div>
      </div>
    </div>
  );
}
