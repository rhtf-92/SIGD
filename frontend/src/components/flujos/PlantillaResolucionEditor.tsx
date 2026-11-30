import { useState, type ChangeEvent } from "react";
import type {
  ArticuloResolucion,
  ResolucionDirectoral,
  TipoResolucion,
} from "../../types/resolucionAcademica";

interface PlantillaResolucionEditorProps {
  resolucionInicial?: ResolucionDirectoral;
  onGuardarBorrador: (resolucion: ResolucionDirectoral) => void;
  onProcederFirma: (resolucion: ResolucionDirectoral) => void;
  modoEdicion?: boolean;
}

const PLANTILLA_TITULACION_DEFAULT: ResolucionDirectoral = {
  id: "RD-TMP-2026-001",
  numeroResolucion: "RD N.° 0412-2026-DG-IESTP-SUIZA",
  anio: 2026,
  tipo: "TITULACION",
  asunto: "Conferir Título Profesional Técnico en Desarrollo de Sistemas de Información",
  unidadOrganica: "Dirección General",
  fechaEmision: new Date().toISOString(),
  expedienteRelacionado: "EXP-2026-000155",
  administradoNombre: "Carlos Enrique Mendoza Ríos",
  administradoDocumento: "74561238",
  programaEstudios: "Desarrollo de Sistemas de Información",
  visto:
    "El Expediente N.° EXP-2026-000155, que contiene el Informe Técnico Favorable N.° 045-2026-SA-IESTP-SUIZA emitido por la Secretaría Académica, respecto al cumplimiento satisfactorio de los requisitos para la obtención del Título Profesional Técnico.",
  considerandos: [
    "Que, la Ley N.° 30512, Ley de Institutos y Escuelas de Educación Superior y de la Carrera Pública de sus Docentes, establece las condiciones y procedimientos para el otorgamiento de títulos profesionales técnicos.",
    "Que, mediante Acta de Titulación N.° 018-2026-DSI-IESTP-SUIZA de fecha 28 de febrero de 2026, el jurado calificador aprobó por unanimidad la sustentación del proyecto de titulación presentado por el egresado.",
    "Que, de la revisión del legajo académico se verifica el cumplimiento de las 120 horas lectivas, créditos reglamentarios y prácticas pre-profesionales acreditadas ante la coordinación de la carrera.",
    "Que, estando a lo opinado por la Secretaría Académica y de conformidad con las facultades conferidas al Director General por el Reglamento Institucional.",
  ],
  articulos: [
    {
      id: "art-1",
      numero: 1,
      texto:
        "CONFERIR el TÍTULO PROFESIONAL TÉCNICO en DESARROLLO DE SISTEMAS DE INFORMACIÓN a don CARLOS ENRIQUE MENDOZA RÍOS, identificado con DNI N.° 74561238, por haber cumplido con los requisitos de ley.",
    },
    {
      id: "art-2",
      numero: 2,
      texto:
        "DISPONER la inscripción del referido Título en el Registro Institucional de Títulos y su posterior remisión al Ministerio de Educación para los fines pertinentes.",
    },
    {
      id: "art-3",
      numero: 3,
      texto:
        "NOTIFICAR la presente Resolución Directoral a la Secretaría Académica, Coordinación de Informática y al interesado para su conocimiento y fines.",
    },
  ],
  firmanteCargo: "Director General",
  firmanteNombre: "Lic. Julio César Mori Paredes",
  estado: "BORRADOR",
};

const PLANTILLAS_POR_TIPO: Readonly<Record<TipoResolucion, Pick<ResolucionDirectoral, "asunto" | "visto" | "considerandos" | "articulos">>> = {
  TITULACION: {
    asunto: PLANTILLA_TITULACION_DEFAULT.asunto,
    visto: PLANTILLA_TITULACION_DEFAULT.visto,
    considerandos: PLANTILLA_TITULACION_DEFAULT.considerandos,
    articulos: PLANTILLA_TITULACION_DEFAULT.articulos,
  },
  GRADO_ACADEMICO: {
    asunto: "Otorgar el Grado de Bachiller Técnico en Desarrollo de Sistemas de Información",
    visto:
      "El Expediente N.° EXP-2026-000155 y el Informe Técnico N.° 052-2026-SA-IESTP-SUIZA emitido por la Secretaría Académica, sobre otorgamiento del Grado de Bachiller Técnico.",
    considerandos: [
      "Que, el artículo 15 numeral 15.1 literal a) de la Ley N.° 30512 y el artículo 32 literal a) de su Reglamento aprobado por D.S. N.° 010-2017-MINEDU establecen que los IES otorgan el Grado de Bachiller Técnico al aprobar un programa formativo con un mínimo de ciento veinte (120) créditos y acreditar el conocimiento de un idioma extranjero o lengua originaria.",
      "Que, conforme a los artículos 37 y 89 del D.S. N.° 010-2017-MINEDU y al Manual de Procesos Académicos (MPA - RVM N.° 103-2022-MINEDU CBC I MV5), se ha verificado el certificado de estudios de los seis semestres académicos y el Certificado Oficial de Suficiencia de Idioma Inglés.",
    ],
    articulos: [
      {
        id: "art-1",
        numero: 1,
        texto:
          "OTORGAR el GRADO DE BACHILLER TÉCNICO en DESARROLLO DE SISTEMAS DE INFORMACIÓN al administrado solicitante, por haber cumplido los requisitos establecidos en el artículo 15 de la Ley N.° 30512.",
      },
      {
        id: "art-2",
        numero: 2,
        texto:
          "DISPONER que la Secretaría Académica gestione la inscripción del Grado de Bachiller Técnico ante el Registro Nacional de Certificados, Grados y Títulos del Ministerio de Educación conforme a los artículos 88 y 89 del D.S. N.° 010-2017-MINEDU.",
      },
    ],
  },
  CONVALIDACION: {
    asunto: "Aprobar la Convalidación de Unidades Didácticas conforme al Art. 29.4 del D.S. N.° 010-2017-MINEDU",
    visto:
      "El Expediente N.° EXP-2026-000155, los sílabos y el certificado de estudios presentados antes del inicio de la matrícula, y el Dictamen Técnico de la Coordinación del Programa de Estudios y Unidad Académica.",
    considerandos: [
      "Que, los artículos 29 y 41 del Reglamento de la Ley N.° 30512, aprobado por D.S. N.° 010-2017-MINEDU, y el Manual de Procesos Académicos (MPA - RVM N.° 103-2022-MINEDU CBC I MV5) regulan la convalidación de estudios previa evaluación de certificados de estudios y sílabos.",
      "Que, el numeral 29.4 del artículo 29 del D.S. N.° 010-2017-MINEDU dispone expresamente que la convalidación es aprobada mediante una Resolución Directoral emitida y registrada por el IES.",
    ],
    articulos: [
      {
        id: "art-1",
        numero: 1,
        texto:
          "APROBAR la CONVALIDACIÓN de las unidades didácticas detalladas en el Dictamen Técnico de la Unidad Académica a favor del estudiante solicitante, ubicándolo en el ciclo académico correspondiente.",
      },
      {
        id: "art-2",
        numero: 2,
        texto:
          "ENCARGAR a la Secretaría Académica el registro de la presente Resolución Directoral en el Sistema de Registro de Información Académica auditable conforme al artículo 39 de la Ley N.° 30512.",
      },
    ],
  },
  RECTIFICACION_NOTA: {
    asunto: "Autorizar Rectificación en Registro Académico / Certificado conforme al D.S. N.° 010-2017-MINEDU",
    visto:
      "El Expediente N.° EXP-2026-000155 y el Informe de Verificación de Actas emitido por la Secretaría Académica.",
    considerandos: [
      "Que, conforme al artículo 39 de la Ley N.° 30512 y los artículos 45, 83 y 85 del D.S. N.° 010-2017-MINEDU, el IES custodia el acervo documentario oficial de evaluación y matrícula en sistemas auditables por el MINEDU.",
    ],
    articulos: [
      {
        id: "art-1",
        numero: 1,
        texto:
          "AUTORIZAR a la Secretaría Académica la rectificación solicitada en el registro académico oficial, dejando constancia auditable del acto resolutivo.",
      },
    ],
  },
  RESERVA_LICENCIA: {
    asunto: "Otorgar Reserva de Matrícula / Licencia de Estudios conforme al Art. 27.5 y 27.6 del D.S. N.° 010-2017-MINEDU",
    visto:
      "El Expediente N.° EXP-2026-000155 y el Informe de la Secretaría Académica sobre solicitud de Reserva de Matrícula / Licencia de Estudios.",
    considerandos: [
      "Que, los numerales 27.5 y 27.6 del artículo 27 y el artículo 40 del D.S. N.° 010-2017-MINEDU establecen que el IES puede reservar la matrícula antes de finalizar el proceso de matrícula u otorgar licencia de estudios por causas justificadas señaladas en el Reglamento Interno (RI).",
      "Que, en los IES públicos, la reserva de matrícula y/o licencia de estudios, en conjunto, no puede exceder a cuatro (4) ciclos o periodos académicos.",
    ],
    articulos: [
      {
        id: "art-1",
        numero: 1,
        texto:
          "OTORGAR la RESERVA DE MATRÍCULA / LICENCIA DE ESTUDIOS al estudiante solicitante, computándose dentro del límite legal máximo de cuatro (4) periodos académicos previsto en el artículo 27.6 del D.S. N.° 010-2017-MINEDU.",
      },
    ],
  },
  REINCORPORACION: {
    asunto: "Autorizar la Reincorporación de Estudios conforme al Art. 28 y 40 del D.S. N.° 010-2017-MINEDU",
    visto:
      "El Expediente N.° EXP-2026-000155 presentado antes del inicio del proceso de matrícula y el Informe de Vacantes de la Secretaría Académica.",
    considerandos: [
      "Que, los artículos 28 y 40 del D.S. N.° 010-2017-MINEDU regulan el retorno del estudiante una vez concluido su plazo de reserva de matrícula o licencia de estudios, sujeto a la vigencia del programa de estudios, existencia de vacante y convalidación si existiera variación en el plan de estudios.",
    ],
    articulos: [
      {
        id: "art-1",
        numero: 1,
        texto:
          "AUTORIZAR la REINCORPORACIÓN del estudiante solicitante al Programa de Estudios correspondiente, disponiendo su matrícula regular por Secretaría Académica.",
      },
    ],
  },
  TRASLADO: {
    asunto: "Aprobar Traslado Interno / Externo conforme a los Arts. 30 y 43 del D.S. N.° 010-2017-MINEDU",
    visto:
      "El Expediente N.° EXP-2026-000155 y el Informe de Verificación de Ciclo Culminado y Vacante Disponible emitido por la Unidad Académica y Secretaría Académica.",
    considerandos: [
      "Que, los artículos 30 y 43 del D.S. N.° 010-2017-MINEDU establecen que el traslado interno o externo procede antes de culminado el proceso de matrícula, previa verificación por el IES de que el estudiante ha concluido como mínimo el primer (1) ciclo académico y de que existe vacante disponible.",
    ],
    articulos: [
      {
        id: "art-1",
        numero: 1,
        texto:
          "APROBAR el TRASLADO del estudiante solicitante al Programa de Estudios destino, disponiendo la convalidación de unidades didácticas y su registro en Secretaría Académica.",
      },
    ],
  },
  DUPLICADO_RECTIFICACION_TITULO: {
    asunto: "Autorizar Rectificación de Nombres/Apellidos o Duplicado de Título (Arts. 45, 46 y 93 D.S. N.° 010-2017-MINEDU)",
    visto:
      "El Expediente N.° EXP-2026-000155 y el Informe Técnico de la Secretaría Académica.",
    considerandos: [
      "Que, los artículos 45, 46 y 93 del D.S. N.° 010-2017-MINEDU regulan los requisitos para la rectificación de nombres o apellidos (exonerada de pago si el error fue del IES) y para la emisión de duplicados de títulos por pérdida, robo o deterioro.",
      "Que, conforme al numeral 93.4 del artículo 93 del D.S. N.° 010-2017-MINEDU, el IES está obligado a informar al Ministerio de Educación la emisión de grados y títulos duplicados o corregidos dentro de los quince (15) días hábiles siguientes a dicha emisión.",
    ],
    articulos: [
      {
        id: "art-1",
        numero: 1,
        texto:
          "APROBAR la emisión del título rectificado / duplicado a favor del solicitante, dejando constancia en el Registro Institucional.",
      },
      {
        id: "art-2",
        numero: 2,
        texto:
          "DISPONER la remisión de los documentos sustentatorios al Ministerio de Educación dentro del plazo máximo de quince (15) días hábiles conforme al artículo 93.4 del D.S. N.° 010-2017-MINEDU.",
      },
    ],
  },
  INSTRUMENTO_GESTION_CBC: {
    asunto: "Aprobar y Actualizar Instrumentos de Gestión Institucional (PEI, PAT, RI, MPP y MPA — Art. 137 D.S. 011-2012-ED y RVM 103-2022-MINEDU CBC I)",
    visto:
      "El Informe del Consejo Asesor y del Área de Calidad proponiendo la aprobación de los Instrumentos de Gestión Institucional en el marco de la CBC I de la RVM N.° 103-2022-MINEDU.",
    considerandos: [
      "Que, el artículo 137 del Reglamento de la Ley N.° 28044, Ley General de Educación, aprobado por D.S. N.° 011-2012-ED, establece que los instrumentos que orientan la gestión de la institución educativa son el Proyecto Educativo Institucional (PEI), el Proyecto Curricular (PCI), el Reglamento Interno (RI) y el Plan Anual de Trabajo (PAT).",
      "Que, la RVM N.° 103-2022-MINEDU (páginas 11, 22 y 23, Anexos I, II y V) desarrolla la Condición Básica de Calidad I (Gestión Institucional), exigiendo que el Director General apruebe el PEI (MV1, vigencia mínima de 6 años), el PAT (MV2), el RI (MV3), el Manual de Perfil de Puestos — MPP (MV4, alineado al artículo 29 de la Ley N.° 30512), el Manual de Procesos Académicos — MPA (MV5), el Manual del Sistema de Registro de Información Académica (MV6) y el Plan de Seguridad y Vigilancia Institucional (MV9).",
      "Que, contando con la opinión del Consejo Asesor conforme al artículo 30 de la Ley N.° 30512 y en uso de las atribuciones conferidas por el artículo 33 de la citada Ley.",
    ],
    articulos: [
      {
        id: "art-1",
        numero: 1,
        texto:
          "APROBAR los Instrumentos de Gestión Institucional del IESTP \"Suiza\" (PEI, PAT, RI, MPP, MPA, Manual del Sistema de Registro Académico y Plan de Seguridad y Vigilancia), en estricto cumplimiento del artículo 137 del D.S. N.° 011-2012-ED y la CBC I de la RVM N.° 103-2022-MINEDU.",
      },
      {
        id: "art-2",
        numero: 2,
        texto:
          "DISPONER su publicación y difusión permanente en el Portal Institucional conforme al artículo 42 de la Ley N.° 30512 y al Componente 3 de la CBC I de la RVM N.° 103-2022-MINEDU.",
      },
    ],
  },
  DISPOSICION_GENERAL: {
    asunto: "Disposición General de Gestión Institucional — Ley N.° 30512",
    visto:
      "El Informe Técnico de la Dirección General y unidades orgánicas del IESTP \"Suiza\".",
    considerandos: [
      "Que, conforme a los artículos 8, 29 y 33 de la Ley N.° 30512, los IES cuentan con autonomía económica, administrativa y académica dentro del marco legal vigente, correspondiendo al Director General conducir y evaluar el funcionamiento institucional.",
    ],
    articulos: [
      {
        id: "art-1",
        numero: 1,
        texto:
          "DISPONER la ejecución de las medidas administrativas e institucionales contenidas en el expediente de vistos.",
      },
    ],
  },
};

export default function PlantillaResolucionEditor({
  resolucionInicial = PLANTILLA_TITULACION_DEFAULT,
  onGuardarBorrador,
  onProcederFirma,
}: PlantillaResolucionEditorProps) {
  const [resolucion, setResolucion] = useState<ResolucionDirectoral>(resolucionInicial);
  const [vistaPrevia, setVistaPrevia] = useState(true);

  function handleCampoChange(
    campo: keyof ResolucionDirectoral,
    valor: string | number,
  ) {
    if (campo === "tipo") {
      const nuevoTipo = valor as TipoResolucion;
      const plantilla = PLANTILLAS_POR_TIPO[nuevoTipo];
      if (plantilla) {
        setResolucion((prev) => ({
          ...prev,
          tipo: nuevoTipo,
          asunto: plantilla.asunto,
          visto: plantilla.visto,
          considerandos: [...plantilla.considerandos],
          articulos: plantilla.articulos.map((a) => ({ ...a })),
        }));
        return;
      }
    }
    setResolucion((prev) => ({
      ...prev,
      [campo]: valor,
    }));
  }

  function handleConsiderandoChange(index: number, nuevoTexto: string) {
    setResolucion((prev) => {
      const actualizados = [...prev.considerandos];
      actualizados[index] = nuevoTexto;
      return { ...prev, considerandos: actualizados };
    });
  }

  function agregarConsiderando() {
    setResolucion((prev) => ({
      ...prev,
      considerandos: [
        ...prev.considerandos,
        "Que, mediante informe complementario se ratifica la procedencia del acto administrativo.",
      ],
    }));
  }

  function quitarConsiderando(index: number) {
    setResolucion((prev) => ({
      ...prev,
      considerandos: prev.considerandos.filter((_, i) => i !== index),
    }));
  }

  function handleArticuloChange(index: number, nuevoTexto: string) {
    setResolucion((prev) => {
      const actualizados = [...prev.articulos];
      actualizados[index] = { ...actualizados[index], texto: nuevoTexto };
      return { ...prev, articulos: actualizados };
    });
  }

  function agregarArticulo() {
    setResolucion((prev) => {
      const nuevoNumero = prev.articulos.length + 1;
      const nuevoArticulo: ArticuloResolucion = {
        id: `art-${Date.now()}`,
        numero: nuevoNumero,
        texto: `ARTÍCULO ${nuevoNumero}°. DISPONER el cumplimiento de las acciones complementarias.`,
      };
      return {
        ...prev,
        articulos: [...prev.articulos, nuevoArticulo],
      };
    });
  }

  function quitarArticulo(index: number) {
    setResolucion((prev) => {
      const filtrados = prev.articulos.filter((_, i) => i !== index);
      const renumerados = filtrados.map((art, i) => ({
        ...art,
        numero: i + 1,
      }));
      return { ...prev, articulos: renumerados };
    });
  }

  return (
    <div className="space-y-6">
      {/* Barra de control superior */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex items-center gap-3">
          <span className="rounded-lg bg-blue-50 px-3 py-1 font-mono text-xs font-bold text-blue-700">
            {resolucion.numeroResolucion}
          </span>
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
            Estado: {resolucion.estado}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setVistaPrevia(!vistaPrevia)}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
          >
            {vistaPrevia ? "Ocultar Vista Previa" : "Ver Vista Previa A4"}
          </button>
          <button
            type="button"
            onClick={() => onGuardarBorrador(resolucion)}
            className="rounded-lg border border-blue-600 bg-white px-3 py-1.5 text-xs font-semibold text-blue-600 transition hover:bg-blue-50"
          >
            Guardar Borrador
          </button>
          <button
            type="button"
            onClick={() => onProcederFirma(resolucion)}
            className="rounded-lg bg-blue-700 px-4 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-blue-800"
          >
            Aprobar y Pasar a Firma Digital →
          </button>
        </div>
      </div>

      <div className={`grid gap-6 ${vistaPrevia ? "lg:grid-cols-2" : "grid-cols-1"}`}>
        {/* Panel Izquierdo: Formulario Estructurado */}
        <div className="space-y-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-lg font-bold text-slate-900 border-b border-slate-200 pb-3">
            Datos del Acto Administrativo
          </h2>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="tipo-resolucion" className="block text-xs font-semibold text-slate-700 mb-1">
                Tipo de Resolución *
              </label>
              <select
                id="tipo-resolucion"
                value={resolucion.tipo}
                onChange={(e: ChangeEvent<HTMLSelectElement>) =>
                  handleCampoChange("tipo", e.target.value as TipoResolucion)
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-blue-600 focus:outline-none"
              >
                <option value="TITULACION">Titulación Profesional Técnica (Ley 30512 Art. 16 / D.S. 010-2017 Art. 33)</option>
                <option value="GRADO_ACADEMICO">Grado de Bachiller Técnico (Ley 30512 Art. 15 / D.S. 010-2017 Art. 32 y 89)</option>
                <option value="CONVALIDACION">Convalidación de Estudios (D.S. 010-2017 Art. 29.4 y 41 — RD Obligatoria)</option>
                <option value="RESERVA_LICENCIA">Reserva de Matrícula / Licencia de Estudios (D.S. 010-2017 Art. 27.6 y 40)</option>
                <option value="REINCORPORACION">Reincorporación de Estudios (D.S. 010-2017 Art. 28 y 40)</option>
                <option value="TRASLADO">Traslado Interno / Externo (D.S. 010-2017 Art. 30 y 43)</option>
                <option value="DUPLICADO_RECTIFICACION_TITULO">Duplicado o Rectificación de Título (D.S. 010-2017 Art. 45, 46 y 93.4)</option>
                <option value="INSTRUMENTO_GESTION_CBC">Aprobación PEI / PAT / RI / MPP / MPA (Art. 137 D.S. 011-2012-ED y RVM 103-2022 CBC I)</option>
                <option value="RECTIFICACION_NOTA">Rectificación de Calificaciones / Actas (Ley 30512 Art. 39)</option>
                <option value="DISPOSICION_GENERAL">Disposición General Institucional (Ley 30512 Art. 29 y 33)</option>
              </select>
            </div>

            <div>
              <label htmlFor="exp-relacionado" className="block text-xs font-semibold text-slate-700 mb-1">
                CUT de Expediente Vinculado *
              </label>
              <input
                id="exp-relacionado"
                type="text"
                value={resolucion.expedienteRelacionado || ""}
                onChange={(e) => handleCampoChange("expedienteRelacionado", e.target.value)}
                placeholder="EXP-2026-XXXXXX"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-800 focus:border-blue-600 focus:outline-none font-mono"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="adm-nombre" className="block text-xs font-semibold text-slate-700 mb-1">
                Nombre del Administrado *
              </label>
              <input
                id="adm-nombre"
                type="text"
                value={resolucion.administradoNombre}
                onChange={(e) => handleCampoChange("administradoNombre", e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-800 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="adm-doc" className="block text-xs font-semibold text-slate-700 mb-1">
                DNI / Documento Identidad *
              </label>
              <input
                id="adm-doc"
                type="text"
                maxLength={8}
                value={resolucion.administradoDocumento}
                onChange={(e) => handleCampoChange("administradoDocumento", e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-800 focus:border-blue-600 focus:outline-none font-mono"
              />
            </div>
          </div>

          <div>
            <label htmlFor="adm-programa" className="block text-xs font-semibold text-slate-700 mb-1">
              Programa de Estudios
            </label>
            <input
              id="adm-programa"
              type="text"
              value={resolucion.programaEstudios}
              onChange={(e) => handleCampoChange("programaEstudios", e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-800 focus:border-blue-600 focus:outline-none"
            />
          </div>

          {/* VISTO */}
          <div>
            <label htmlFor="visto-text" className="block text-xs font-semibold text-slate-700 mb-1">
              Visto (Expedientes y Actuados Previos) *
            </label>
            <textarea
              id="visto-text"
              rows={3}
              value={resolucion.visto}
              onChange={(e) => handleCampoChange("visto", e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-800 focus:border-blue-600 focus:outline-none leading-relaxed"
            />
          </div>

          {/* CONSIDERANDOS */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="block text-xs font-semibold text-slate-700">
                Considerandos (Fundamentos de Hecho y Derecho)
              </label>
              <button
                type="button"
                onClick={agregarConsiderando}
                className="text-xs font-semibold text-blue-600 hover:text-blue-700"
              >
                + Añadir Considerando
              </button>
            </div>
            <div className="space-y-2">
              {resolucion.considerandos.map((item, idx) => (
                <div key={idx} className="flex gap-2 items-start">
                  <span className="text-xs font-bold text-slate-400 mt-2">{idx + 1}.</span>
                  <textarea
                    rows={2}
                    value={item}
                    onChange={(e) => handleConsiderandoChange(idx, e.target.value)}
                    className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-800 focus:border-blue-600 focus:outline-none"
                  />
                  {resolucion.considerandos.length > 1 && (
                    <button
                      type="button"
                      onClick={() => quitarConsiderando(idx)}
                      className="text-xs text-red-500 hover:text-red-700 p-1"
                      title="Eliminar considerando"
                    >
                      ✕
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* SE RESUELVE */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="block text-xs font-semibold text-slate-700">
                Parte Resolutiva (Artículos)
              </label>
              <button
                type="button"
                onClick={agregarArticulo}
                className="text-xs font-semibold text-blue-600 hover:text-blue-700"
              >
                + Añadir Artículo
              </button>
            </div>
            <div className="space-y-2">
              {resolucion.articulos.map((art, idx) => (
                <div key={art.id} className="flex gap-2 items-start">
                  <span className="text-xs font-bold text-slate-500 mt-2 whitespace-nowrap">
                    Art. {art.numero}°
                  </span>
                  <textarea
                    rows={2}
                    value={art.texto}
                    onChange={(e) => handleArticuloChange(idx, e.target.value)}
                    className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-800 focus:border-blue-600 focus:outline-none"
                  />
                  {resolucion.articulos.length > 1 && (
                    <button
                      type="button"
                      onClick={() => quitarArticulo(idx)}
                      className="text-xs text-red-500 hover:text-red-700 p-1"
                      title="Eliminar artículo"
                    >
                      ✕
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Panel Derecho: Previsualización WYSIWYG Hoja A4 Oficial */}
        {vistaPrevia && (
          <div className="rounded-2xl border border-slate-300 bg-white p-8 shadow-md">
            {/* Hoja A4 simulada */}
            <div className="mx-auto max-w-[595px] space-y-5 text-slate-900 font-serif leading-relaxed text-xs">
              {/* Membrete Oficial */}
              <div className="text-center border-b-2 border-slate-800 pb-3">
                <p className="font-sans font-bold text-xs uppercase tracking-wide text-slate-700">
                  Gobierno Regional de Ucayali · Dirección Regional de Educación
                </p>
                <h3 className="font-sans font-extrabold text-sm uppercase tracking-wider text-slate-900 mt-1">
                  Instituto de Educación Superior Tecnológico Público "Suiza"
                </h3>
                <p className="text-[10px] text-slate-500 font-sans">
                  Pucallpa — Ucayali · Creado por D.S. N.° 017-80-ED · Revalidado R.D. N.° 0192-2006-ED
                </p>
              </div>

              {/* Título de Resolución */}
              <div className="text-center py-2">
                <h4 className="font-bold text-sm underline tracking-wide">
                  {resolucion.numeroResolucion}
                </h4>
                <p className="text-[11px] text-slate-600 mt-1 italic">
                  Pucallpa, {new Date(resolucion.fechaEmision).toLocaleDateString("es-PE", { day: "2-digit", month: "long", year: "numeric" })}
                </p>
              </div>

              {/* VISTO */}
              <div>
                <p className="text-justify indent-6">
                  <span className="font-bold">VISTO: </span>
                  {resolucion.visto}
                </p>
              </div>

              {/* CONSIDERANDO */}
              <div className="space-y-2">
                <p className="font-bold uppercase tracking-wider">Considerando:</p>
                {resolucion.considerandos.map((item, idx) => (
                  <p key={idx} className="text-justify indent-6">
                    {item}
                  </p>
                ))}
              </div>

              {/* SE RESUELVE */}
              <div className="space-y-2.5 pt-2">
                <p className="font-bold uppercase tracking-wider text-center">Se Resuelve:</p>
                {resolucion.articulos.map((art) => (
                  <p key={art.id} className="text-justify">
                    <span className="font-bold">ARTÍCULO {art.numero}°.- </span>
                    {art.texto.replace(/^ARTÍCULO\s+\d+°\.\s*/i, "")}
                  </p>
                ))}
              </div>

              {/* Espacio de Firma */}
              <div className="pt-12 text-center">
                <div className="mx-auto w-56 border-t border-slate-700 pt-1">
                  <p className="font-sans font-bold text-xs uppercase">{resolucion.firmanteNombre}</p>
                  <p className="font-sans text-[11px] text-slate-600">{resolucion.firmanteCargo}</p>
                  <p className="font-sans text-[10px] text-slate-500">IESTP "Suiza" — Pucallpa</p>
                  <div className="mt-2 inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 font-mono text-[9px] text-slate-600">
                    <span>[Pendiente de Firma Digital Refirma RENIEC]</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
