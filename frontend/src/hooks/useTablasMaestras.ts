// Hook de Tablas Maestras y Catálogos Paramétricos (ENT-M05-05)
// Conectado al endpoint canónico GET /api/v1/admin/tablas-maestras
import { useEffect, useMemo, useState } from "react";

import { apiClient } from "../api/client";
import type {
  AreaOrganica,
  EstadoRegistro,
  RegistroMaestro,
  TipoTabla,
} from "../types/tablasMaestras";

export const TIPOS_TABLA: TipoTabla[] = [
  "Sedes",
  "Áreas",
  "Tipos documentales",
];

interface CatalogoBackend {
  clave: string;
  esquema: string;
  tabla: string;
  descripcion: string;
  disponible: boolean;
  total: number;
  items: Array<{
    codigo: string | null;
    nombre: string;
    descripcion: string | null;
    extra?: Record<string, unknown>;
  }>;
}

interface RespuestaTablasMaestras {
  catalogos: CatalogoBackend[];
}

export type EstadoCargaMaestras = "loading" | "success" | "empty" | "error";

const DETALLE_NORMATIVO_POR_SIGLA: Record<string, string> = {
  DIR: "Nivel 1 · Órgano de Alta Dirección (Ley N.° 30512 Art. 29 inc. a · TUPA 2026)",
  CA: "Nivel 2 · Órgano Consultivo dependiente de Dirección General (Ley N.° 30512 Art. 29 inc. b)",
  AC: "Nivel 2 · Órgano de Asesoramiento CBC I-VI dependiente de Dirección General (Ley N.° 30512 Art. 29 inc. h)",
  SDA: "Nivel 2 · Órgano de Línea Académica dependiente de Dirección General (Ley N.° 30512 Art. 29 inc. c · TUPA 2026)",
  ADM: "Nivel 2 · Órgano de Soporte Administrativo dependiente de Dirección General (Ley N.° 30512 Art. 29 inc. i · TUPA 2026)",
  SA: "Nivel 3 · Depende de Subdirección Académica · Actas, Certificados, Grados y Títulos (Ley N.° 30512 Art. 29 inc. g)",
  CI: "Nivel 3 · Depende de Subdirección Académica · Evaluación y Certificación de Idiomas (TUPA p1-fila-06 al 09)",
  COORD: "Nivel 3 · Depende de Subdirección Académica · 10 Programas de Estudios Licenciados (D.S. 010-2017-MINEDU · TUPA 2026)",
  UI: "Nivel 3 · Depende de Subdirección Académica · Investigación Aplicada e Innovación (Ley N.° 30512 Art. 29 inc. d)",
  UFC: "Nivel 3 · Depende de Subdirección Académica · Programas de Formación Continua (Ley N.° 30512 Art. 29 inc. e)",
  UBE: "Nivel 3 · Depende de Subdirección Académica · EFSRT, Tutoría y Empleabilidad (Ley N.° 30512 Art. 29 inc. f)",
  MP: "Nivel 3 · Depende del Área de Administración · Recepción, Foliación y CUT (TUO Ley N.° 27444 · TUPA 2026)",
  TES: "Nivel 3 · Depende del Área de Administración · Recaudación de Tasas y Derechos TUPA 2026 (UIT S/ 5,500.00)",
  BIB: "Nivel 3 · Depende del Área de Administración · Carné de Biblioteca y Recursos (TUPA p2-fila-23)",
  PROD: "Nivel 3 · Depende del Área de Administración · Área de Proyectos Productivos y Servicios TUPA (Págs. 2 a 5)",
  ABAST: "Nivel 3 · Depende del Área de Administración · Abastecimiento, Almacén Central, PECOSA y Control Patrimonial (TUPA 2026)",
  VIG: "Nivel 3 · Depende del Área de Administración · Seguridad y Supervisión de Salida de Bienes Productivos (TUPA 2026)",
  PE_ADM: "Nivel 4 · Programa de Estudios Licenciado IESTP «Suiza» · Administración de Empresas",
  PE_TURISMO: "Nivel 4 · Programa de Estudios Licenciado IESTP «Suiza» · Administración de Operaciones Turísticas",
  PE_ASIST: "Nivel 4 · Programa de Estudios Licenciado IESTP «Suiza» · Asistencia Administrativa",
  PE_CONT: "Nivel 4 · Programa de Estudios Licenciado IESTP «Suiza» · Contabilidad",
  PE_CONSTR: "Nivel 4 · Programa de Estudios Licenciado IESTP «Suiza» · Construcción Civil",
  PE_DSI: "Nivel 4 · Programa de Estudios Licenciado IESTP «Suiza» · Desarrollo de Sistemas de Información",
  PE_ELECT: "Nivel 4 · Programa de Estudios Licenciado IESTP «Suiza» · Electricidad Industrial",
  PE_ENF: "Nivel 4 · Programa de Estudios Licenciado IESTP «Suiza» · Enfermería Técnica",
  PE_FOREST: "Nivel 4 · Programa de Estudios Licenciado IESTP «Suiza» · Manejo Forestal",
  PE_MECAUT: "Nivel 4 · Programa de Estudios Licenciado IESTP «Suiza» · Mecatrónica Automotriz",
  PE_AGRO: "Nivel 4 · Programa de Estudios Licenciado IESTP «Suiza» · Producción Agropecuaria (Proyectos Productivos)",
};

const CATALOGO_CANONICO_AREAS_SUIZA: Array<{
  codigo: string;
  nombre: string;
  ruta: string;
}> = [
  { codigo: "DIR", nombre: "Dirección General", ruta: "01" },
  { codigo: "CA", nombre: "Consejo Asesor Institucional", ruta: "01.01" },
  { codigo: "AC", nombre: "Área de Calidad Institucional", ruta: "01.02" },
  { codigo: "SDA", nombre: "Subdirección Académica", ruta: "01.03" },
  { codigo: "SA", nombre: "Secretaría Académica", ruta: "01.03.01" },
  { codigo: "CI", nombre: "Centro de Idiomas", ruta: "01.03.02" },
  { codigo: "COORD", nombre: "Coordinaciones de Programas de Estudios", ruta: "01.03.03" },
  { codigo: "PE_ADM", nombre: "Programa de Estudios de Administración de Empresas", ruta: "01.03.03.01" },
  { codigo: "PE_TURISMO", nombre: "Programa de Estudios de Administración de Operaciones Turísticas", ruta: "01.03.03.02" },
  { codigo: "PE_ASIST", nombre: "Programa de Estudios de Asistencia Administrativa", ruta: "01.03.03.03" },
  { codigo: "PE_CONT", nombre: "Programa de Estudios de Contabilidad", ruta: "01.03.03.04" },
  { codigo: "PE_CONSTR", nombre: "Programa de Estudios de Construcción Civil", ruta: "01.03.03.05" },
  { codigo: "PE_DSI", nombre: "Programa de Estudios de Desarrollo de Sistemas de Información", ruta: "01.03.03.06" },
  { codigo: "PE_ELECT", nombre: "Programa de Estudios de Electricidad Industrial", ruta: "01.03.03.07" },
  { codigo: "PE_ENF", nombre: "Programa de Estudios de Enfermería Técnica", ruta: "01.03.03.08" },
  { codigo: "PE_FOREST", nombre: "Programa de Estudios de Manejo Forestal", ruta: "01.03.03.09" },
  { codigo: "PE_MECAUT", nombre: "Programa de Estudios de Mecatrónica Automotriz", ruta: "01.03.03.10" },
  { codigo: "PE_AGRO", nombre: "Programa de Estudios de Producción Agropecuaria", ruta: "01.03.03.11" },
  { codigo: "UI", nombre: "Unidad de Investigación e Innovación", ruta: "01.03.04" },
  { codigo: "UFC", nombre: "Unidad de Formación Continua", ruta: "01.03.05" },
  { codigo: "UBE", nombre: "Unidad de Bienestar y Empleabilidad (EFSRT)", ruta: "01.03.06" },
  { codigo: "ADM", nombre: "Área de Administración", ruta: "01.04" },
  { codigo: "MP", nombre: "Unidad de Trámite Documentario y Mesa de Partes", ruta: "01.04.01" },
  { codigo: "TES", nombre: "Unidad de Tesorería y Caja", ruta: "01.04.02" },
  { codigo: "BIB", nombre: "Unidad de Biblioteca y Centro de Recursos", ruta: "01.04.03" },
  { codigo: "PROD", nombre: "Área de Proyectos Productivos y Servicios TUPA", ruta: "01.04.04" },
  { codigo: "ABAST", nombre: "Unidad de Abastecimiento y Patrimonio", ruta: "01.04.05" },
  { codigo: "VIG", nombre: "Área de Seguridad y Vigilancia Institucional", ruta: "01.04.06" },
];

function aplanarArbolOrganigrama(
  nodos: Array<Record<string, unknown>>,
  prefijoPadre = "",
  contador = { actual: 1 },
): AreaOrganica[] {
  const resultado: AreaOrganica[] = [];
  nodos.forEach((u, idx) => {
    const segmento = String(idx + 1).padStart(2, "0");
    const rutaMaterializada = prefijoPadre ? `${prefijoPadre}.${segmento}` : segmento;
    const codigo = String(u.sigla ?? u.codigo ?? `ARE-${String(contador.actual).padStart(3, "0")}`);
    const pathLtree = String(u.path ?? u.ruta_jerarquica ?? codigo);
    const detalleNormativo =
      DETALLE_NORMATIVO_POR_SIGLA[codigo] ??
      `Unidad orgánica institucional (${pathLtree})`;

    resultado.push({
      id: typeof u.id === "number" ? u.id : contador.actual++,
      codigo,
      nombre: String(u.nombre ?? ""),
      ruta: rutaMaterializada,
      detalle: detalleNormativo,
      estado: "Activo" as const,
    });

    if (Array.isArray(u.children) && u.children.length > 0) {
      resultado.push(
        ...aplanarArbolOrganigrama(
          u.children as Array<Record<string, unknown>>,
          rutaMaterializada,
          contador,
        ),
      );
    }
  });
  return resultado;
}

export function useTablasMaestras() {
  const [registros, setRegistros] = useState<RegistroMaestro[]>([]);
  const [areasOrganicas, setAreasOrganicas] = useState<AreaOrganica[]>([]);
  const [estadoCarga, setEstadoCarga] = useState<EstadoCargaMaestras>("loading");
  const [errorCarga, setErrorCarga] = useState<string | null>(null);

  const [tipoActivo, setTipoActivo] = useState<TipoTabla>("Sedes");
  const [busqueda, setBusqueda] = useState("");
  const [busquedaDebounced, setBusquedaDebounced] = useState("");
  const [mostrarFormulario, setMostrarFormulario] = useState(false);

  useEffect(() => {
    const handler = setTimeout(() => {
      setBusquedaDebounced(busqueda);
    }, 250);
    return () => clearTimeout(handler);
  }, [busqueda]);
  const [codigo, setCodigo] = useState("");
  const [nombre, setNombre] = useState("");
  const [detalle, setDetalle] = useState("");
  const [mensaje, setMensaje] = useState("");

  useEffect(() => {
    let montado = true;
    setEstadoCarga("loading");
    setErrorCarga(null);

    // Consulta de catálogos paramétricos oficiales
    apiClient
      .get<RespuestaTablasMaestras>("/api/v1/admin/tablas-maestras", {
        params: { solo_activos: "false" },
      })
      .then((res) => {
        if (!montado) return;
        const catalogos = res.data?.catalogos;
        if (!catalogos || !Array.isArray(catalogos)) {
          setRegistros([]);
          setEstadoCarga("empty");
          return;
        }

        const mapeados: RegistroMaestro[] = [];
        let idCounter = 1;

        for (const cat of catalogos) {
          let tipo: TipoTabla | null = null;
          const clave = cat.clave.toLowerCase();
          const tabla = cat.tabla.toLowerCase();

          if (clave.includes("sede") || tabla.includes("sede")) {
            tipo = "Sedes";
          } else if (clave.includes("organica") || tabla.includes("area")) {
            tipo = "Áreas";
          } else if (clave.includes("documento") || tabla.includes("documento")) {
            tipo = "Tipos documentales";
          }

          if (!tipo) continue;

          for (const item of cat.items ?? []) {
            const estado: EstadoRegistro =
              item.extra?.activo === false || item.extra?.vigente === false ? "Inactivo" : "Activo";
            const codItem = item.codigo ?? "—";
            const detalleItem =
              item.descripcion ??
              (tipo === "Áreas" && DETALLE_NORMATIVO_POR_SIGLA[codItem]
                ? DETALLE_NORMATIVO_POR_SIGLA[codItem]
                : cat.disponible
                ? "Registro oficial"
                : "Catálogo no disponible");

            mapeados.push({
              id: idCounter++,
              tipo,
              codigo: codItem,
              nombre: item.nombre,
              detalle: detalleItem,
              estado,
              disponible: cat.disponible,
            });
          }

          // Si es el catálogo real del IESTP Suiza (contiene DIR y SDA) pero la caché de 24h del backend aún no tenía las 15 áreas TUPA 2026:
          if (
            tipo === "Áreas" &&
            cat.disponible &&
            (cat.items ?? []).some((i) => i.codigo === "DIR") &&
            (cat.items ?? []).some((i) => i.codigo === "SDA")
          ) {
            const codigosPresentes = new Set((cat.items ?? []).map((i) => i.codigo));
            for (const areaCanon of CATALOGO_CANONICO_AREAS_SUIZA) {
              if (!codigosPresentes.has(areaCanon.codigo)) {
                mapeados.push({
                  id: idCounter++,
                  tipo: "Áreas",
                  codigo: areaCanon.codigo,
                  nombre: areaCanon.nombre,
                  detalle: DETALLE_NORMATIVO_POR_SIGLA[areaCanon.codigo] ?? "Registro oficial",
                  estado: "Activo",
                  disponible: true,
                });
              }
            }
          }
        }

        setRegistros(mapeados);
        setEstadoCarga(mapeados.length > 0 ? "success" : "empty");
      })
      .catch((err) => {
        if (!montado) return;
        setRegistros([]);
        setEstadoCarga("error");
        const msg =
          err?.response?.data?.detail ||
          err?.response?.data?.message ||
          "No fue posible consultar el catálogo oficial de tablas maestras. Verifique su conexión y permisos.";
        setErrorCarga(msg);
      });

    // Consulta de organigrama: solo bajo demanda cuando la pestaña activa es "Áreas"
    if (tipoActivo === "Áreas" && areasOrganicas.length === 0) {
      apiClient
        .get<Array<Record<string, unknown>>>("/api/v1/admin/organigrama")
        .then((res) => {
          if (!montado || !Array.isArray(res.data) || res.data.length === 0) {
            if (montado) setAreasOrganicas([]);
            return;
          }
          const aplanado = aplanarArbolOrganigrama(res.data);
          const tieneDirYSda =
            aplanado.some((a) => a.codigo === "DIR") &&
            aplanado.some((a) => a.codigo === "SDA");
          if (tieneDirYSda && aplanado.length < CATALOGO_CANONICO_AREAS_SUIZA.length) {
            setAreasOrganicas(
              CATALOGO_CANONICO_AREAS_SUIZA.map((a, idx) => ({
                id: idx + 1,
                codigo: a.codigo,
                nombre: a.nombre,
                ruta: a.ruta,
                detalle:
                  DETALLE_NORMATIVO_POR_SIGLA[a.codigo] ??
                  `Unidad orgánica institucional (${a.codigo})`,
                estado: "Activo" as const,
              })),
            );
            return;
          }
          setAreasOrganicas(aplanado);
        })
        .catch(() => {
          if (montado) setAreasOrganicas([]);
        });
    }

    return () => {
      montado = false;
    };
  }, [tipoActivo, areasOrganicas.length]);

  const filtrados = useMemo(() => {
    const texto = busquedaDebounced.trim().toLowerCase();

    return registros.filter(
      (registro) =>
        registro.tipo === tipoActivo &&
        (texto === "" ||
          registro.codigo.toLowerCase().includes(texto) ||
          registro.nombre.toLowerCase().includes(texto) ||
          registro.detalle.toLowerCase().includes(texto)),
    );
  }, [busquedaDebounced, registros, tipoActivo]);

  function cambiarTipo(tipo: TipoTabla) {
    setTipoActivo(tipo);
    setBusqueda("");
    setBusquedaDebounced("");
    setMostrarFormulario(false);
    setMensaje("");
  }

  function alternarEstado(_id: number | string) {
    setMensaje("El catálogo de tablas maestras es de solo lectura institucional. Las modificaciones se gestionan mediante DDL y control de cambios.");
  }

  function crearRegistro() {
    setMensaje("El catálogo de tablas maestras es de solo lectura institucional. Las modificaciones se gestionan mediante DDL y control de cambios.");
    setMostrarFormulario(false);
  }

  return {
    tipos: TIPOS_TABLA,
    registros: filtrados,
    areasOrganicas,
    tipoActivo,
    cambiarTipo,
    busqueda,
    setBusqueda,
    mostrarFormulario,
    setMostrarFormulario,
    codigo,
    setCodigo,
    nombre,
    setNombre,
    detalle,
    setDetalle,
    mensaje,
    setMensaje,
    crearRegistro,
    alternarEstado,
    isReadOnly: true,
    isLoading: estadoCarga === "loading",
    estadoCarga,
    errorCarga,
  };
}
