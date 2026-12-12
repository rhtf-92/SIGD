import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { apiClient } from '../../api/client';
import { useAuthStore } from '../../stores/authStore';
import {
  esAdministradorUsuario,
  esContextoPersonalUsuario,
  obtenerRolesActivosUsuario,
} from '../../utils/portales';
import BandejaDocumentalPanel, {
  type DocumentoBandejaItem,
} from '../../components/docucore/BandejaDocumentalPanel';

export default function DocumentosInstitucionalesPage() {
  const navigate = useNavigate();
  const usuario = useAuthStore((s) => s.usuario);
  const [plantillas, setPlantillas] = useState<Array<{ codigo: string; nombre: string }>>([]);

  const roles = obtenerRolesActivosUsuario(usuario);
  const modoPersonal = esContextoPersonalUsuario(usuario);
  const esAdmin = !modoPersonal && esAdministradorUsuario(usuario);
  const puedeFirmar =
    !modoPersonal &&
    (roles.includes('DIRECTOR') ||
      Boolean(
        usuario?.permisos?.some(
          (p) => (p.codigo === 'FIRMA_FIRMAR' || p.codigo === 'RESOLUCION_FIRMAR') && p.ambito === 'GLOBAL' && p.areaId === null,
        ),
      ));

  useEffect(() => {
    void apiClient
      .get<{ plantillas: Array<{ codigo: string; nombre: string }> }>('/api/v1/docucore/plantillas')
      .then((res) => setPlantillas(res.data.plantillas ?? []))
      .catch(() => setPlantillas([]));
  }, []);

  const abrirEditorNuevo = (contexto: 'COMUNICACION_INTERNA' | 'COMUNICACION_EXTERNA' = 'COMUNICACION_INTERNA') => {
    navigate(`/documentos/editor?contexto=${contexto}&returnTo=${encodeURIComponent('/documentos')}`);
  };

  const abrirEditorExistente = (doc: DocumentoBandejaItem) => {
    navigate(
      `/documentos/editor?documentoId=${encodeURIComponent(doc.documentoId)}&returnTo=${encodeURIComponent('/documentos')}`,
      { state: { documentoParaEditar: doc } },
    );
  };

  return (
    <main className="mx-auto w-full max-w-[1440px] space-y-5 px-4 py-6 sm:px-6">
      <header className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <Link to="/" className="font-semibold text-[#004D9E] hover:underline">
                ← Panel principal
              </Link>
              <span>/</span>
              <span>DocuCore</span>
            </div>
            <h1 className="text-2xl font-bold text-slate-900">Documentos Institucionales</h1>
            <p className="text-sm text-slate-600">
              Bandeja institucional de comunicaciones internas, documentos vinculados a trámites y comunicaciones externas dentro de su alcance autorizado.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => abrirEditorNuevo('COMUNICACION_INTERNA')}
              className="rounded-lg bg-[#004D9E] px-4 py-2 text-sm font-bold text-white shadow-sm hover:bg-[#003B7A] cursor-pointer"
            >
              + Nuevo documento
            </button>
            {puedeFirmar && (
              <Link
                to="/flujo-validez-legal/firma"
                className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
              >
                Firma Digital
              </Link>
            )}
            {esAdmin && (
              <Link
                to="/administracion/plantillas-documentales"
                className="rounded-lg border border-slate-300 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                Administración de plantillas
              </Link>
            )}
          </div>
        </div>
      </header>

      <BandejaDocumentalPanel
        plantillas={plantillas}
        onEditarDocumento={abrirEditorExistente}
      />
    </main>
  );
}
