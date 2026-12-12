import AdminPageHeader from '../../components/administracion/AdminPageHeader';
import PlantillasVersionesPanel from '../../components/docucore/PlantillasVersionesPanel';

export default function PlantillasDocumentalesAdminPage() {
  return (
    <main className="min-h-screen bg-slate-100 text-slate-900">
      <AdminPageHeader
        title="Administración Documental y Plantillas"
        description="Gestión y versionado técnico del catálogo unificado de plantillas institucionales de DocuCore (sin ratificación automática)."
      />
      <section className="mx-auto max-w-7xl px-6 py-6">
        <PlantillasVersionesPanel />
      </section>
    </main>
  );
}
