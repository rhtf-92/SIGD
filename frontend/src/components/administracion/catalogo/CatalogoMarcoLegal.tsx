import { useState } from 'react';

interface CatalogoMarcoLegalProps {
  catalogoActivo: 'SUIZA-BSP' | 'TUPA';
}

export function CatalogoMarcoLegal({ catalogoActivo }: CatalogoMarcoLegalProps) {
  const [expandido, setExpandido] = useState(false);

  return (
    <div className="rounded-xl border border-slate-200 bg-white/95 shadow-2xs overflow-hidden transition-all">
      <div
        onClick={() => setExpandido(prev => !prev)}
        className="flex cursor-pointer items-center justify-between px-4 py-2.5 bg-slate-50/80 hover:bg-slate-100/80 transition"
      >
        <div className="flex items-center gap-2">
          <span className="text-sm">⚖️</span>
          <span className="text-xs font-semibold text-slate-800">
            Marco legal y sustento normativo institucional
          </span>
          <span className="rounded-full bg-slate-200/80 px-2 py-0.5 text-[10px] font-medium text-slate-600">
            {catalogoActivo === 'SUIZA-BSP' ? 'SUIZA-BSP' : 'TUPA'}
          </span>
        </div>
        <button
          type="button"
          className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-900"
          onClick={(e) => {
            e.stopPropagation();
            setExpandido(prev => !prev);
          }}
        >
          <span>{expandido ? 'Ocultar detalle' : 'Ver detalle'}</span>
          <span className="text-[10px]">{expandido ? '▲' : '▼'}</span>
        </button>
      </div>

      {expandido && (
        <div className="border-t border-slate-200 p-4">
          {catalogoActivo === 'SUIZA-BSP' ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div className="rounded-lg bg-slate-50 p-3 border border-slate-200">
                <strong className="text-blue-900 font-bold block mb-1">
                  1. Ley N.° 28693 – Ley General del Sistema Nacional de Tesorería
                </strong>
                <p className="text-slate-600 leading-relaxed">
                  Principio de Unidad de Caja y Directiva de Tesorería. La recaudación institucional se centraliza de manera exclusiva en la <strong>Cuenta Corriente N.° 0512-039170 del Banco de la Nación</strong>.
                </p>
              </div>

              <div className="rounded-lg bg-slate-50 p-3 border border-slate-200">
                <strong className="text-blue-900 font-bold block mb-1">
                  2. D.S. N.° 028-2007-ED – Reglamento de Recursos Propios
                </strong>
                <p className="text-slate-600 leading-relaxed">
                  Reglamento de Gestión de Recursos Propios y Actividades Productivas y Empresariales en Instituciones Educativas Públicas. Ampara la oferta y venta de bienes y servicios generados por las áreas formativas.
                </p>
              </div>

              <div className="rounded-lg bg-slate-50 p-3 border border-slate-200">
                <strong className="text-blue-900 font-bold block mb-1">
                  3. Ley N.° 30512 – Ley de Institutos y Escuelas de Educación Superior
                </strong>
                <p className="text-slate-600 leading-relaxed">
                  Marco legal de la educación superior tecnológica que faculta al IESTP Suiza a prestar servicios formativo-productivos y disponer de ingresos complementarios para reinversión institucional.
                </p>
              </div>

              <div className="rounded-lg bg-amber-50 p-3 border border-amber-200">
                <strong className="text-amber-900 font-bold block mb-1">
                  4. Aprobación y Publicación Formal del Tarifario
                </strong>
                <p className="text-amber-800 leading-relaxed">
                  La publicación de cualquier edición anual o revisión continua de este catálogo requiere de manera indispensable la <strong>Resolución Directoral</strong> de aprobación emitida por la Dirección General del IESTP Suiza.
                </p>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div className="rounded-lg bg-emerald-50 p-3 border border-emerald-200">
                <strong className="text-emerald-950 font-bold block mb-1">
                  1. Resolución Directoral N.° 048-2026-IESTP-SUIZA
                </strong>
                <p className="text-emerald-900 leading-relaxed">
                  Acto resolutivo oficial que aprueba el Texto Único de Procedimientos Administrativos (TUPA 2026-V1) del Instituto de Educación Superior Tecnológico Público &quot;Suiza&quot;.
                </p>
              </div>

              <div className="rounded-lg bg-slate-50 p-3 border border-slate-200">
                <strong className="text-blue-900 font-bold block mb-1">
                  2. D.S. N.° 004-2019-JUS – T.U.O. de la Ley N.° 27444
                </strong>
                <p className="text-slate-600 leading-relaxed">
                  Ley del Procedimiento Administrativo General. Regula los procedimientos, plazos máximos, requisitos formales y calificación de procedimientos administrativos institucionales.
                </p>
              </div>

              <div className="rounded-lg bg-slate-50 p-3 border border-slate-200">
                <strong className="text-blue-900 font-bold block mb-1">
                  3. Ley N.° 30512 – Ley de Institutos y Escuelas de Educación Superior
                </strong>
                <p className="text-slate-600 leading-relaxed">
                  Norma matriz que rige el régimen académico, administrativo y de titulación de los estudiantes del IESTP Suiza.
                </p>
              </div>

              <div className="rounded-lg bg-slate-50 p-3 border border-slate-200">
                <strong className="text-blue-900 font-bold block mb-1">
                  4. D.S. N.° 064-2010-PCM – Metodología de Determinación de Costos
                </strong>
                <p className="text-slate-600 leading-relaxed">
                  Cálculo de derechos de tramitación en función de costos directos e indirectos sin fines de lucro.
                </p>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
