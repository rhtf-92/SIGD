import { useState, useEffect, useMemo, useCallback } from "react";
import {
  descargarArchivoBlob,
  exportarCatalogoExcel,
  exportarCatalogoPdf,
  listarAuditoriaCatalogo,
  listarCatalogoAdministrativo,
  listarPublicacionesCatalogo,
  obtenerPublicacionDetalle,
  obtenerPublicacionVigente,
  crearEdicionAnual,
  crearNuevaVersion,
  listarEdicionesYVersiones,
  obtenerBorrador,
  agregarConceptoBorrador,
  editarConceptoBorrador,
  retirarConceptoBorrador,
  restaurarConceptoBorrador,
  prepararPublicacionBorrador,
  publicarConResolucion,
  descartarBorrador,
  type CatalogoAuditoriaRegistro,
  type CatalogoInstitucional,
  type CatalogoPublicacion,
  type CatalogoPublicacionItem,
  type CatalogoBorrador,
  type CatalogoBorradorItem,
  type PreparacionBorradorResponse,
} from "../../services/catalogoInstitucionalService";
import { ApiHttpError } from "../../types/api";
import { CatalogoMarcoLegal } from "./catalogo/CatalogoMarcoLegal";
import { CatalogoModalEdicion } from "./catalogo/CatalogoModalEdicion";
import { CatalogoModalPrepararPublicacion } from "./catalogo/CatalogoModalPrepararPublicacion";
import { CatalogoModalPublicarResolucion } from "./catalogo/CatalogoModalPublicarResolucion";
import { CatalogoModalHistorial } from "./catalogo/CatalogoModalHistorial";
import { CatalogoModalComparador } from "./catalogo/CatalogoModalComparador";
import { CatalogoModalConcepto } from "./catalogo/CatalogoModalConcepto";
import { CatalogoModalDescartarBorrador } from "./catalogo/CatalogoModalDescartarBorrador";

// --- UTILIDADES DE FORMATO ROBUSTO (ERRADICAN [object Object]) ---

export function extraerTextoRequisito(r: unknown): string {
  if (!r) return "";
  if (typeof r === "string") return r;
  if (typeof r === "object") {
    const obj = r as Record<string, unknown>;
    return (
      (obj.descripcion as string) ||
      (obj.requisito as string) ||
      (obj.denominacion as string) ||
      (obj.nombre as string) ||
      (obj.texto as string) ||
      (obj.detalle as string) ||
      JSON.stringify(r)
    );
  }
  return String(r);
}

export function extraerTextoTarifa(t: unknown): string {
  if (!t) return "";
  if (typeof t === "string") return t;
  if (typeof t === "number") return `S/. ${t.toFixed(2)}`;
  if (typeof t === "object") {
    const obj = t as Record<string, unknown>;
    const monto = obj.monto !== undefined ? Number(obj.monto) : undefined;
    const desc = (obj.descripcion || obj.nombre || obj.concepto || obj.tipo || "") as string;
    const unidad = (obj.unidad || obj.unidad_medida || "") as string;
    if (monto !== undefined && !isNaN(monto)) {
      const montoFormateado = `S/. ${monto.toFixed(2)}`;
      if (desc && unidad) return `${desc}: ${montoFormateado} (${unidad})`;
      if (desc) return `${desc}: ${montoFormateado}`;
      if (unidad) return `${montoFormateado} / ${unidad}`;
      return montoFormateado;
    }
    return desc || JSON.stringify(t);
  }
  return String(t);
}

function limpiarTextoUtf8(texto?: string | null): string {
  if (!texto) return "";
  return texto.normalize("NFC");
}

function formatearError(error: unknown): string {
  if (error instanceof ApiHttpError) {
    return error.problemDetails?.detail || error.message;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return "Ocurrió un error inesperado al procesar la operación en PostgreSQL.";
}

export default function CatalogoTupaCompleto() {
  // --- Estados de Datos de PostgreSQL ---
  const [catalogo, setCatalogo] = useState<CatalogoInstitucional[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [mensaje, setMensaje] = useState<string | null>(null);

  // --- Filtros Operativos y Paginación de Tabla ---
  const [busqueda, setBusqueda] = useState("");
  const [filtroTipoConcepto, setFiltroTipoConcepto] = useState<
    "TODOS" | "PROCEDIMIENTO_ADMINISTRATIVO" | "BIEN_SERVICIO_PRODUCTIVO" | "RETIRADOS"
  >("TODOS");
  const [paginaTabla, setPaginaTabla] = useState(1);
  const [tamanioPagina, setTamanioPagina] = useState(25);

  // --- Estados de Publicación Vigente y Versiones ---
  const [publicacionVigente, setPublicacionVigente] = useState<CatalogoPublicacion | null>(null);
  const [publicaciones, setPublicaciones] = useState<CatalogoPublicacion[]>([]);

  // --- Estados de Versionado Anual y Revisiones Continuas (Borradores) ---
  const [edicionesData, setEdicionesData] = useState<{
    publicaciones: CatalogoPublicacion[];
    borradores: CatalogoBorrador[];
    tiene_borrador_activo: boolean;
  }>({ publicaciones: [], borradores: [], tiene_borrador_activo: false });
  const [borradorSeleccionado, setBorradorSeleccionado] = useState<CatalogoBorrador | null>(null);
  const [itemsBorrador, setItemsBorrador] = useState<CatalogoBorradorItem[]>([]);

  // Vista activa: si se está viendo la publicación oficial o un borrador
  const [vistaModo, setVistaModo] = useState<"PUBLICACION_VIGENTE" | "BORRADOR" | "HISTORICO">("PUBLICACION_VIGENTE");
  const [publicacionHistoricaDetalle, setPublicacionHistoricaDetalle] = useState<{
    publicacion: CatalogoPublicacion;
    items: CatalogoPublicacionItem[];
  } | null>(null);

  // --- Modales ---
  const [modalNuevaEdicion, setModalNuevaEdicion] = useState(false);
  const [modalNuevaRevision, setModalNuevaRevision] = useState(false);
  const [modalPrepararBorrador, setModalPrepararBorrador] = useState(false);
  const [preparacionBorrador, setPreparacionBorrador] = useState<PreparacionBorradorResponse | null>(null);
  const [modalPublicarResolucion, setModalPublicarResolucion] = useState(false);
  const [modalHistorialEdiciones, setModalHistorialEdiciones] = useState(false);
  const [modalComparadorAvanzado, setModalComparadorAvanzado] = useState(false);
  const [modalConceptoBorrador, setModalConceptoBorrador] = useState(false);
  const [modalConfirmarAperturaV2, setModalConfirmarAperturaV2] = useState(false);
  const [modoConceptoBorrador, setModoConceptoBorrador] = useState<"CREAR" | "EDITAR">("CREAR");
  const [conceptoBorradorEditar, setConceptoBorradorEditar] = useState<CatalogoBorradorItem | null>(null);

  // Modal de Retiro Institucional de Concepto
  const [modalRetiroConcepto, setModalRetiroConcepto] = useState(false);
  const [conceptoARetirar, setConceptoARetirar] = useState<CatalogoBorradorItem | null>(null);
  const [motivoRetiro, setMotivoRetiro] = useState("");
  const [retirando, setRetirando] = useState(false);
  const [errorRetiro, setErrorRetiro] = useState<string | null>(null);

  // Modal de Descarte Lógico de Borradores
  const [menuVersionAbiertoId, setMenuVersionAbiertoId] = useState<string | null>(null);
  const [borradorADescartar, setBorradorADescartar] = useState<CatalogoBorrador | null>(null);

  // Modal Trazabilidad y Auditoría
  const [modalAuditoria, setModalAuditoria] = useState(false);
  const [auditorias, setAuditorias] = useState<CatalogoAuditoriaRegistro[]>([]);
  const [cargandoAuditoria, setCargandoAuditoria] = useState(false);
  const auditoriaLimite = 50;

  // --- Estados de Exportación Documental ---
  const [exportandoPdf, setExportandoPdf] = useState(false);
  const [exportandoExcel, setExportandoExcel] = useState(false);
  const [mensajeExitoExportacion, setMensajeExitoExportacion] = useState<string | null>(null);

  // --- Carga de Ediciones y Borradores desde Backend ---
  const cargarEdiciones = useCallback(async () => {
    try {
      const resp = await listarEdicionesYVersiones("TUPA");
      if (resp && Array.isArray(resp.publicaciones)) {
        setEdicionesData(resp);
        if (resp.borradores && resp.borradores.length > 0) {
          const activo = resp.borradores.find(
            (b) => b.estado !== "PUBLICADO" && b.estado !== "DESCARTADO"
          );
          if (activo) {
            setBorradorSeleccionado(activo);
            const bDetalle = await obtenerBorrador(activo.borrador_id);
            if (bDetalle?.items) {
              setItemsBorrador(bDetalle.items);
            }
          } else {
            setBorradorSeleccionado(null);
            setItemsBorrador([]);
          }
        } else {
          setBorradorSeleccionado(null);
          setItemsBorrador([]);
        }
      }
    } catch (e) {
      console.warn("No se pudieron cargar borradores:", e);
    }
  }, []);

  // --- Carga Inicial de Datos de PostgreSQL ---
  const cargarTodo = useCallback(async () => {
    setCargando(true);
    setError(null);
    try {
      const [registros, vigente, listaPubs] = await Promise.all([
        listarCatalogoAdministrativo(),
        obtenerPublicacionVigente("TUPA").catch(() => null),
        listarPublicacionesCatalogo("TUPA").catch(() => []),
      ]);
      setCatalogo(registros);
      setPublicacionVigente(vigente);
      setPublicaciones(listaPubs);
      await cargarEdiciones();
    } catch (e) {
      setError(formatearError(e));
    } finally {
      setCargando(false);
    }
  }, [cargarEdiciones]);

  useEffect(() => {
    void cargarTodo();
  }, [cargarTodo]);

  useEffect(() => {
    if (!menuVersionAbiertoId) return;
    const cerrarMenu = () => setMenuVersionAbiertoId(null);
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuVersionAbiertoId(null);
    };
    window.addEventListener("click", cerrarMenu);
    window.addEventListener("keydown", handleKey);
    return () => {
      window.removeEventListener("click", cerrarMenu);
      window.removeEventListener("keydown", handleKey);
    };
  }, [menuVersionAbiertoId]);

  const seleccionarBorradorSidebar = async (bItem: CatalogoBorrador) => {
    setBorradorSeleccionado(bItem);
    setVistaModo("BORRADOR");
    setPublicacionHistoricaDetalle(null);
    try {
      const bDetalle = await obtenerBorrador(bItem.borrador_id);
      if (bDetalle?.items) {
        setItemsBorrador(bDetalle.items);
      }
    } catch (e) {
      setError(formatearError(e));
    }
  };

  const handleConfirmarDescarteBorrador = async (borradorId: string, motivo: string) => {
    const descartado = await descartarBorrador(borradorId, motivo);
    await cargarEdiciones();
    if (borradorSeleccionado?.borrador_id === borradorId) {
      setVistaModo("PUBLICACION_VIGENTE");
      setPublicacionHistoricaDetalle(null);
    }
    setBorradorADescartar(null);
    setMensaje(
      `El borrador ${descartado.codigo_catalogo || "TUPA"} ${descartado.anio}-V${descartado.numero_version} ha sido descartado y conservado en auditoría.`
    );
    setTimeout(() => setMensaje(null), 6000);
  };

  // --- Manejadores de Versionado y Borradores ---
  const handleCrearEdicion = async (data: any) => {
    await crearEdicionAnual({ ...data, codigo_catalogo: "TUPA" });
    await cargarEdiciones();
    await cargarTodo();
    setVistaModo("BORRADOR");
    setMensaje("Nueva edición anual creada exitosamente en estado BORRADOR.");
  };

  const handleCrearRevision = async (data: any) => {
    await crearNuevaVersion({ ...data, codigo_catalogo: "TUPA" });
    await cargarEdiciones();
    await cargarTodo();
    setVistaModo("BORRADOR");
    setMensaje("Nueva revisión creada exitosamente en estado BORRADOR.");
  };

  const handlePrepararBorrador = async () => {
    if (!borradorSeleccionado) return;
    try {
      const prep = await prepararPublicacionBorrador(borradorSeleccionado.borrador_id);
      setPreparacionBorrador(prep);
      setModalPrepararBorrador(true);
    } catch (e: any) {
      setMensaje(formatearError(e));
    }
  };

  const handlePublicarResolucion = async (data: any) => {
    await publicarConResolucion({ ...data, codigo_catalogo: "TUPA" });
    await cargarEdiciones();
    await cargarTodo();
    setVistaModo("PUBLICACION_VIGENTE");
    setMensaje("Publicación oficial formal con Resolución Directoral realizada exitosamente. Snapshot inmutable generado.");
  };

  // --- Control de Creación de Nueva Versión (Apertura de modal de revisión) ---
  const handleClicCrearNuevaVersion = () => {
    setModalNuevaRevision(true);
  };

  // --- Control de Flujo de AGREGAR CONCEPTO y Versionado Obligatorio ---
  const handleClicBotonAgregarConcepto = () => {
    // 1. Si ya estamos visualizando un borrador editable activo
    if (vistaModo === "BORRADOR" && borradorSeleccionado) {
      setModoConceptoBorrador("CREAR");
      setConceptoBorradorEditar(null);
      setModalConceptoBorrador(true);
      return;
    }

    // 2. Si estamos en modo PUBLICACION_VIGENTE o HISTORICO, verificar si ya existe un borrador editable en curso
    const borradorActivo = edicionesData.borradores.find(
      (b) => b.estado !== "PUBLICADO" && b.estado !== "DESCARTADO"
    );

    if (borradorActivo) {
      // Si ya existe un borrador editable, seleccionarlo y permitir agregar concepto directamente en él
      setBorradorSeleccionado(borradorActivo);
      void obtenerBorrador(borradorActivo.borrador_id).then((bDetalle) => {
        if (bDetalle?.items) setItemsBorrador(bDetalle.items);
      });
      setVistaModo("BORRADOR");
      setModoConceptoBorrador("CREAR");
      setConceptoBorradorEditar(null);
      setModalConceptoBorrador(true);
    } else {
      // 3. No existe borrador: OFRECER CREAR TUPA 2026-V2 COMO BORRADOR
      setModalConfirmarAperturaV2(true);
    }
  };

  const handleConfirmarAperturaV2 = async () => {
    setCargando(true);
    setError(null);
    try {
      const anioTarget = publicacionVigente?.anio ?? (publicaciones.length > 0 ? publicaciones[0].anio : 2026);
      const nuevoBorrador = await crearNuevaVersion({
        codigo_catalogo: "TUPA",
        anio: anioTarget,
        motivo: "Apertura de revisión para incorporación de nuevos conceptos institucionales",
      });
      await cargarEdiciones();
      setBorradorSeleccionado(nuevoBorrador);
      const bDetalle = await obtenerBorrador(nuevoBorrador.borrador_id);
      if (bDetalle?.items) {
        setItemsBorrador(bDetalle.items);
      }
      setVistaModo("BORRADOR");
      setModalConfirmarAperturaV2(false);
      setModoConceptoBorrador("CREAR");
      setConceptoBorradorEditar(null);
      setModalConceptoBorrador(true);
      setMensaje(`Borrador ${nuevoBorrador.codigo_catalogo || "TUPA"} ${nuevoBorrador.anio}-V${nuevoBorrador.numero_version} aperturado exitosamente. Ingrese los datos del nuevo concepto.`);
    } catch (err: any) {
      setError(formatearError(err));
    } finally {
      setCargando(false);
    }
  };

  const handleGuardarConceptoBorrador = async (data: any) => {
    let targetBorrador = borradorSeleccionado;
    if (!targetBorrador) {
      const activo = edicionesData.borradores.find(
        (b) => b.estado !== "PUBLICADO" && b.estado !== "DESCARTADO"
      );
      if (activo) {
        targetBorrador = activo;
        setBorradorSeleccionado(activo);
      } else {
        const anioTarget = publicacionVigente?.anio ?? (publicaciones.length > 0 ? publicaciones[0].anio : 2026);
        const nuevoBorrador = await crearNuevaVersion({
          codigo_catalogo: "TUPA",
          anio: anioTarget,
          motivo: "Apertura de revisión para incorporación de nuevos conceptos institucionales",
        });
        targetBorrador = nuevoBorrador;
        setBorradorSeleccionado(nuevoBorrador);
      }
    }

    if (modoConceptoBorrador === "CREAR") {
      await agregarConceptoBorrador(targetBorrador.borrador_id, data);
      setMensaje(`Concepto ${data.codigo} agregado exitosamente al borrador ${targetBorrador.codigo_catalogo || "TUPA"} ${targetBorrador.anio}-V${targetBorrador.numero_version}.`);
    } else if (conceptoBorradorEditar) {
      await editarConceptoBorrador(targetBorrador.borrador_id, conceptoBorradorEditar.item_id, data);
      setMensaje(`Concepto ${data.codigo} modificado exitosamente en el borrador.`);
    }

    const bDetalle = await obtenerBorrador(targetBorrador.borrador_id);
    if (bDetalle?.items) {
      setItemsBorrador(bDetalle.items);
    }
    await cargarEdiciones();
    setVistaModo("BORRADOR");
    setModalConceptoBorrador(false);
    setConceptoBorradorEditar(null);
    setTimeout(() => setMensaje(null), 6000);
  };

  const abrirModalRetiro = (item: CatalogoBorradorItem) => {
    setConceptoARetirar(item);
    setMotivoRetiro("");
    setErrorRetiro(null);
    setModalRetiroConcepto(true);
  };

  const handleConfirmarRetiro = async () => {
    if (!borradorSeleccionado || !conceptoARetirar) return;
    if (!motivoRetiro.trim()) {
      setErrorRetiro("Debe ingresar obligatoriamente la justificación o motivo administrativo del retiro.");
      return;
    }
    try {
      setRetirando(true);
      setErrorRetiro(null);
      await retirarConceptoBorrador(
        borradorSeleccionado.borrador_id,
        conceptoARetirar.item_id,
        motivoRetiro.trim()
      );
      const bDetalle = await obtenerBorrador(borradorSeleccionado.borrador_id);
      if (bDetalle?.items) setItemsBorrador(bDetalle.items);
      await cargarEdiciones();
      setModalRetiroConcepto(false);
      setConceptoARetirar(null);
      setMensaje(`El concepto ${conceptoARetirar.codigo} ha sido retirado administrativamente del borrador.`);
      setTimeout(() => setMensaje(null), 6000);
    } catch (e) {
      setErrorRetiro(formatearError(e));
    } finally {
      setRetirando(false);
    }
  };

  const handleRestaurarConceptoBorrador = async (item: CatalogoBorradorItem) => {
    if (!borradorSeleccionado) return;
    try {
      setCargando(true);
      await restaurarConceptoBorrador(borradorSeleccionado.borrador_id, item.item_id);
      const bDetalle = await obtenerBorrador(borradorSeleccionado.borrador_id);
      if (bDetalle?.items) setItemsBorrador(bDetalle.items);
      await cargarEdiciones();
      setMensaje(`El concepto ${item.codigo} ha sido restaurado exitosamente en el borrador.`);
      setTimeout(() => setMensaje(null), 6000);
    } catch (e) {
      setError(formatearError(e));
    } finally {
      setCargando(false);
    }
  };

  const handleClicBotonEditarOficial = async (item: CatalogoInstitucional) => {
    const borradorActivo = edicionesData.borradores.find(
      (b) => b.estado !== "PUBLICADO" && b.estado !== "DESCARTADO"
    );

    if (borradorActivo) {
      setBorradorSeleccionado(borradorActivo);
      setVistaModo("BORRADOR");
      const bDetalle = await obtenerBorrador(borradorActivo.borrador_id);
      if (bDetalle?.items) {
        setItemsBorrador(bDetalle.items);
        const bItem = bDetalle.items.find((bi) => bi.codigo === item.codigo);
        if (bItem) {
          setConceptoBorradorEditar(bItem);
          setModoConceptoBorrador("EDITAR");
          setModalConceptoBorrador(true);
          return;
        }
      }
    } else {
      setModalConfirmarAperturaV2(true);
    }
  };

  // --- Exportaciones Institucionales PDF y Excel ---
  const ejecutarExportacionPdf = async (publicacionId?: string) => {
    try {
      setExportandoPdf(true);
      setError(null);
      const pubId =
        publicacionId ||
        (vistaModo === "HISTORICO" ? publicacionHistoricaDetalle?.publicacion?.publicacion_id : undefined);
      const borId = !publicacionId && vistaModo === "BORRADOR" ? borradorSeleccionado?.borrador_id : undefined;
      const { blob, filename } = borId
        ? await exportarCatalogoPdf("TUPA", pubId, borId)
        : await exportarCatalogoPdf("TUPA", pubId);
      descargarArchivoBlob(blob, filename);
      setMensajeExitoExportacion(`Documento PDF institucional descargado: ${filename}`);
      setTimeout(() => setMensajeExitoExportacion(null), 6000);
    } catch (err) {
      console.error("Error al exportar PDF:", err);
      setError("No se pudo generar el documento PDF del TUPA institucional.");
    } finally {
      setExportandoPdf(false);
    }
  };

  const ejecutarExportacionExcel = async (publicacionId?: string) => {
    try {
      setExportandoExcel(true);
      setError(null);
      const pubId =
        publicacionId ||
        (vistaModo === "HISTORICO" ? publicacionHistoricaDetalle?.publicacion?.publicacion_id : undefined);
      const borId = !publicacionId && vistaModo === "BORRADOR" ? borradorSeleccionado?.borrador_id : undefined;
      const { blob, filename } = borId
        ? await exportarCatalogoExcel("TUPA", pubId, borId)
        : await exportarCatalogoExcel("TUPA", pubId);
      descargarArchivoBlob(blob, filename);
      setMensajeExitoExportacion(`Libro Excel institucional descargado: ${filename}`);
      setTimeout(() => setMensajeExitoExportacion(null), 6000);
    } catch (err) {
      console.error("Error al exportar Excel:", err);
      setError("No se pudo generar el libro Excel del TUPA institucional.");
    } finally {
      setExportandoExcel(false);
    }
  };

  // --- Auditoría ---
  const abrirAuditoria = async () => {
    setModalAuditoria(true);
    setCargandoAuditoria(true);
    try {
      const resp = await listarAuditoriaCatalogo({
        catalogo: "TUPA",
        pagina: 1,
        limite: auditoriaLimite,
      });
      setAuditorias(resp.auditoria);
    } catch (e) {
      setError(formatearError(e));
    } finally {
      setCargandoAuditoria(false);
    }
  };

  // --- Selección de Publicación Histórica ---
  const seleccionarPublicacionHistorica = async (pub: CatalogoPublicacion) => {
    if (pub.vigente) {
      setVistaModo("PUBLICACION_VIGENTE");
      setPublicacionHistoricaDetalle(null);
      setModalHistorialEdiciones(false);
      return;
    }
    try {
      setCargando(true);
      const det = await obtenerPublicacionDetalle(pub.publicacion_id);
      setPublicacionHistoricaDetalle(det);
      setVistaModo("HISTORICO");
      setModalHistorialEdiciones(false);
    } catch (e) {
      setError(formatearError(e));
    } finally {
      setCargando(false);
    }
  };

  // --- Conceptos Activos Según Modo de Vista ---
  const itemsActivos = useMemo(() => {
    if (vistaModo === "BORRADOR" && itemsBorrador.length > 0) {
      return itemsBorrador.map((it) => ({
        catalogo_id: it.catalogo_id || it.item_id,
        codigo: it.codigo,
        nombre: it.nombre,
        tipo_catalogo: it.tipo_catalogo,
        pagina_origen: it.pagina_origen ?? null,
        rubro: it.rubro,
        sub_rubro: it.sub_rubro,
        dependencia: it.dependencia,
        autoridad: it.autoridad,
        vigente: it.estado_concepto === "ACTIVO",
        version_publicada_id: null,
        version_publicada_numero: null,
        version_numero: it.numero_version_concepto,
        requisitos: it.requisitos,
        tarifas: it.tarifas,
        monto_texto: it.monto_texto,
        base_legal: it.base_legal,
        fuente: it.fuente,
        vigente_desde: null,
        vigente_hasta: null,
      })) as CatalogoInstitucional[];
    }
    if (vistaModo === "HISTORICO" && publicacionHistoricaDetalle) {
      return publicacionHistoricaDetalle.items.map((it) => ({
        catalogo_id: it.catalogo_id || it.item_id,
        codigo: it.codigo,
        nombre: it.nombre,
        tipo_catalogo: it.tipo_catalogo,
        pagina_origen: it.pagina_origen ?? null,
        rubro: it.rubro,
        sub_rubro: it.sub_rubro,
        dependencia: it.dependencia,
        autoridad: it.autoridad,
        vigente: it.estado_en_catalogo === "ACTIVO",
        version_publicada_id: it.publicacion_id,
        version_publicada_numero: it.numero_version_concepto,
        version_numero: it.numero_version_concepto,
        requisitos: it.requisitos,
        tarifas: it.tarifas,
        monto_texto: it.monto_texto,
        base_legal: it.base_legal,
        fuente: it.fuente,
        vigente_desde: null,
        vigente_hasta: null,
      })) as CatalogoInstitucional[];
    }
    return catalogo.filter((c) => c.vigente === true);
  }, [vistaModo, itemsBorrador, publicacionHistoricaDetalle, catalogo]);

  // --- Conteos por Tipo de Concepto y Estado ---
  const conceptosActivosBorrador = useMemo(
    () => itemsBorrador.filter((it) => it.estado_concepto === "ACTIVO").length,
    [itemsBorrador]
  );
  const conceptosRetiradosBorrador = useMemo(
    () => itemsBorrador.filter((it) => it.estado_concepto === "RETIRADO").length,
    [itemsBorrador]
  );

  const totalGeneral = useMemo(() => {
    if (vistaModo === "BORRADOR") return conceptosActivosBorrador;
    return itemsActivos.filter((i) => i.vigente).length;
  }, [vistaModo, conceptosActivosBorrador, itemsActivos]);

  const totalProcedimientos = useMemo(
    () => itemsActivos.filter((i) => i.vigente && i.tipo_catalogo === "PROCEDIMIENTO_ADMINISTRATIVO").length,
    [itemsActivos]
  );
  const totalBienesServicios = useMemo(
    () => itemsActivos.filter((i) => i.vigente && i.tipo_catalogo === "BIEN_SERVICIO_PRODUCTIVO").length,
    [itemsActivos]
  );

  // --- Filtrado Operativo de Conceptos ---
  const conceptosFiltrados = useMemo(() => {
    return itemsActivos.filter((item) => {
      // Filtro por Estado Retirado o Tipo de Concepto
      if (filtroTipoConcepto === "RETIRADOS") {
        if (item.vigente) return false;
      } else {
        // En cualquier otra pestaña, mostrar únicamente conceptos activos
        if (!item.vigente) return false;
        if (filtroTipoConcepto !== "TODOS" && item.tipo_catalogo !== filtroTipoConcepto) {
          return false;
        }
      }
      // Filtro por Búsqueda de Texto
      const q = busqueda.trim().toLowerCase();
      if (q) {
        const cod = (item.codigo || "").toLowerCase();
        const nom = (item.nombre || "").toLowerCase();
        const rub = (item.rubro || "").toLowerCase();
        const dep = (item.dependencia || "").toLowerCase();
        const aut = (item.autoridad || "").toLowerCase();
        const pre = (item.monto_texto || "").toLowerCase();
        if (!cod.includes(q) && !nom.includes(q) && !rub.includes(q) && !dep.includes(q) && !aut.includes(q) && !pre.includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [itemsActivos, filtroTipoConcepto, busqueda]);

  // --- Paginación Interna de la Tabla ---
  const totalPaginas = useMemo(() => {
    if (tamanioPagina === 0) return 1;
    return Math.max(1, Math.ceil(conceptosFiltrados.length / tamanioPagina));
  }, [conceptosFiltrados.length, tamanioPagina]);

  const conceptosPaginados = useMemo(() => {
    if (tamanioPagina === 0) return conceptosFiltrados;
    const inicio = (paginaTabla - 1) * tamanioPagina;
    return conceptosFiltrados.slice(inicio, inicio + tamanioPagina);
  }, [conceptosFiltrados, paginaTabla, tamanioPagina]);

  // --- Agrupación Dinámica de Ediciones y Revisiones por Año ---
  const aniosDisponibles = useMemo(() => {
    const setAnios = new Set<number>();
    publicaciones.forEach((p) => setAnios.add(p.anio));
    edicionesData.borradores
      .filter((b) => b.estado !== "PUBLICADO" && b.estado !== "DESCARTADO")
      .forEach((b) => setAnios.add(b.anio));
    if (setAnios.size === 0) setAnios.add(new Date().getFullYear());
    return Array.from(setAnios).sort((a, b) => b - a);
  }, [publicaciones, edicionesData.borradores]);

  return (
    <section className="space-y-6">
      {/* Mensajes y Alertas */}
      {error && (
        <div className="flex items-center justify-between rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <span>{error}</span>
          <button className="font-semibold underline hover:no-underline" onClick={cargarTodo}>
            Reintentar
          </button>
        </div>
      )}
      {mensaje && (
        <div className="flex items-center justify-between rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-800">
          <span>{mensaje}</span>
          <button className="font-semibold text-blue-600 hover:text-blue-800" onClick={() => setMensaje(null)}>
            Cerrar
          </button>
        </div>
      )}
      {mensajeExitoExportacion && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
          <span>{mensajeExitoExportacion}</span>
          <button className="font-semibold text-emerald-600 hover:text-emerald-800" onClick={() => setMensajeExitoExportacion(null)}>
            Cerrar
          </button>
        </div>
      )}

      {/* CONTENEDOR MODULAR: PANEL LATERAL Y PANEL PRINCIPAL */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* PANEL LATERAL IZQUIERDO: TUPA - VERSIONES */}
        <aside className="lg:col-span-3 space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sticky top-6">
            <div className="border-b border-slate-100 pb-3 mb-3">
              <span className="text-[10px] font-extrabold uppercase tracking-widest text-blue-700 block">
                CATÁLOGO INSTITUCIONAL
              </span>
              <h3 className="text-sm font-bold text-slate-900">TUPA – Versiones</h3>
              <p className="text-[11px] text-slate-500">Versiones oficiales y revisiones técnicas</p>
            </div>

            {/* LISTA DE VERSIONES REALES AGRUPADAS POR AÑO */}
            <nav className="space-y-4">
              {aniosDisponibles.map((anio) => {
                const borradoresDelAnio = edicionesData.borradores
                  .filter((b) => b.anio === anio && b.estado !== "PUBLICADO" && b.estado !== "DESCARTADO")
                  .sort((a, b) => b.numero_version - a.numero_version);
                const pubsDelAnio = publicaciones
                  .filter((p) => p.anio === anio)
                  .sort((a, b) => b.numero_version - a.numero_version);

                return (
                  <div key={anio} className="space-y-1.5 pt-2 border-t first:border-t-0 border-slate-100">
                    <div className="flex items-center justify-between px-1">
                      <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                        TUPA {anio}
                      </span>
                      <span className="text-[9px] text-slate-400 font-semibold">
                        {pubsDelAnio.length} pub{pubsDelAnio.length === 1 ? '' : 's'}{borradoresDelAnio.length > 0 ? ` · ${borradoresDelAnio.length} borrador${borradoresDelAnio.length === 1 ? '' : 'es'}` : ''}
                      </span>
                    </div>

                    {/* Borradores activos en elaboración para este año */}
                    {borradoresDelAnio.map((bItem) => {
                      const puedeDescartarse = bItem.estado === "BORRADOR" || bItem.estado === "EN_REVISION";
                      const menuAbierto = menuVersionAbiertoId === bItem.borrador_id;
                      const versionNombre = `${bItem.codigo_catalogo || "TUPA"} ${bItem.anio}-V${bItem.numero_version}`;

                      return (
                        <div
                          key={bItem.borrador_id}
                          className={`relative rounded-xl border transition ${
                            menuAbierto ? "z-20" : ""
                          } ${
                            vistaModo === "BORRADOR" && borradorSeleccionado?.borrador_id === bItem.borrador_id
                              ? "border-amber-500 bg-amber-50/90 text-amber-950 shadow-sm ring-1 ring-amber-500/20"
                              : "border-amber-200 bg-white text-slate-700 hover:bg-amber-50/50"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-1.5 p-3">
                            <button
                              type="button"
                              onClick={() => void seleccionarBorradorSidebar(bItem)}
                              className="flex-1 min-w-0 text-left cursor-pointer"
                            >
                              <div className="flex items-center justify-between gap-1.5 flex-wrap">
                                <div className="flex items-center gap-2 min-w-0">
                                  <span className="h-2.5 w-2.5 rounded-full bg-amber-500 animate-pulse shrink-0" />
                                  <span className="text-xs font-bold truncate">
                                    {versionNombre}
                                  </span>
                                </div>
                                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800 shrink-0">
                                  {bItem.estado === "EN_REVISION" ? "En Revisión" : "En elaboración"}
                                </span>
                              </div>
                              <p className="mt-1 pl-4.5 text-[11px] text-slate-600 font-medium truncate">
                                {bItem.denominacion || `Borrador ${bItem.anio}-V${bItem.numero_version}`}
                              </p>
                              <div className="mt-1 pl-4.5 text-[10px] font-semibold text-amber-700">
                                [{bItem.total_conceptos ?? 0} conceptos en edición]
                              </div>
                            </button>

                            <div className="relative shrink-0" onClick={(e) => e.stopPropagation()}>
                              <button
                                type="button"
                                aria-label={`Acciones para ${versionNombre}`}
                                aria-expanded={menuAbierto}
                                onClick={() =>
                                  setMenuVersionAbiertoId(menuAbierto ? null : bItem.borrador_id)
                                }
                                className="rounded-lg p-1.5 text-slate-500 hover:bg-amber-200/70 hover:text-slate-900 transition cursor-pointer"
                                title="Acciones de versión"
                              >
                                <span className="text-sm font-black leading-none block">⋮</span>
                              </button>

                              {menuAbierto && (
                                <div
                                  role="menu"
                                  className="absolute right-0 top-8 w-48 rounded-xl border border-slate-200 bg-white py-1.5 shadow-xl z-30 text-xs"
                                >
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setMenuVersionAbiertoId(null);
                                      void seleccionarBorradorSidebar(bItem);
                                    }}
                                    className="w-full px-3.5 py-2 text-left font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                                  >
                                    <span>✏️</span>
                                    <span>Abrir borrador</span>
                                  </button>
                                  {puedeDescartarse && (
                                    <>
                                      <div className="my-1 border-t border-slate-100" />
                                      <button
                                        type="button"
                                        role="menuitem"
                                        onClick={() => {
                                          setMenuVersionAbiertoId(null);
                                          setBorradorADescartar(bItem);
                                        }}
                                        className="w-full px-3.5 py-2 text-left font-bold text-rose-700 hover:bg-rose-50 flex items-center gap-2 cursor-pointer"
                                      >
                                        <span>🗑️</span>
                                        <span>Descartar borrador</span>
                                      </button>
                                    </>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}

                    {/* Publicaciones del año */}
                    {pubsDelAnio.map((p) => {
                      const esVigente = p.vigente;
                      const esSeleccionada =
                        (esVigente && vistaModo === "PUBLICACION_VIGENTE") ||
                        (vistaModo === "HISTORICO" && publicacionHistoricaDetalle?.publicacion.publicacion_id === p.publicacion_id);
                      const menuAbierto = menuVersionAbiertoId === p.publicacion_id;
                      const versionNombre = `${p.codigo_catalogo || "TUPA"} ${p.anio}-V${p.numero_version}`;

                      return (
                        <div
                          key={p.publicacion_id}
                          className={`relative rounded-xl border transition ${
                            menuAbierto ? "z-20" : ""
                          } ${
                            esSeleccionada
                              ? esVigente
                                ? "border-blue-600 bg-blue-50/90 text-blue-900 shadow-sm ring-1 ring-blue-500/20"
                                : "border-indigo-600 bg-indigo-50/90 text-indigo-900 shadow-sm ring-1 ring-indigo-500/20"
                              : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:border-slate-300"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-1.5 p-3">
                            <button
                              type="button"
                              onClick={() => {
                                if (esVigente) {
                                  setVistaModo("PUBLICACION_VIGENTE");
                                  setPublicacionHistoricaDetalle(null);
                                } else {
                                  seleccionarPublicacionHistorica(p);
                                }
                              }}
                              className="flex-1 min-w-0 text-left cursor-pointer"
                            >
                              <div className="flex items-center justify-between gap-1.5 flex-wrap">
                                <div className="flex items-center gap-2 min-w-0">
                                  <span
                                    className={`h-2.5 w-2.5 rounded-full shrink-0 ${
                                      esVigente ? "bg-emerald-600" : "bg-slate-400"
                                    }`}
                                  />
                                  <span className="text-xs font-bold truncate">
                                    {versionNombre}
                                  </span>
                                </div>
                                <span
                                  className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold shrink-0 ${
                                    esVigente
                                      ? "bg-emerald-100 text-emerald-800"
                                      : "bg-slate-100 text-slate-600"
                                  }`}
                                >
                                  {esVigente ? "Publicado (vigente)" : "Histórico"}
                                </span>
                              </div>
                              <p className="mt-1 pl-4.5 text-[11px] text-slate-600 font-medium truncate">
                                {p.resolucion || "Sin Resolución"}
                              </p>
                              <div className="mt-1 pl-4.5 flex items-center justify-between text-[10px]">
                                <span className={`font-semibold ${esVigente ? "text-blue-700" : "text-slate-500"}`}>
                                  {p.total_conceptos} conceptos oficiales
                                </span>
                              </div>
                            </button>

                            <div className="relative shrink-0" onClick={(e) => e.stopPropagation()}>
                              <button
                                type="button"
                                aria-label={`Acciones para ${versionNombre}`}
                                aria-expanded={menuAbierto}
                                onClick={() =>
                                  setMenuVersionAbiertoId(menuAbierto ? null : p.publicacion_id)
                                }
                                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200/80 hover:text-slate-800 transition cursor-pointer"
                                title="Acciones de versión oficial"
                              >
                                <span className="text-sm font-black leading-none block">⋮</span>
                              </button>

                              {menuAbierto && (
                                <div
                                  role="menu"
                                  className="absolute right-0 top-8 w-52 rounded-xl border border-slate-200 bg-white py-1.5 shadow-xl z-30 text-xs"
                                >
                                  <div className="px-3.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-emerald-800 bg-emerald-50/70 border-b border-slate-100 flex items-center gap-1.5">
                                    <span>🔒</span>
                                    <span>Protegida (Solo lectura)</span>
                                  </div>
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setMenuVersionAbiertoId(null);
                                      if (esVigente) {
                                        setVistaModo("PUBLICACION_VIGENTE");
                                        setPublicacionHistoricaDetalle(null);
                                      } else {
                                        void seleccionarPublicacionHistorica(p);
                                      }
                                    }}
                                    className="w-full px-3.5 py-2 text-left font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                                  >
                                    <span>👁️</span>
                                    <span>Ver detalle oficial</span>
                                  </button>
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setMenuVersionAbiertoId(null);
                                      void ejecutarExportacionPdf(p.publicacion_id);
                                    }}
                                    className="w-full px-3.5 py-2 text-left font-semibold text-rose-700 hover:bg-rose-50/60 flex items-center gap-2 cursor-pointer"
                                  >
                                    <span>📄</span>
                                    <span>Descargar PDF</span>
                                  </button>
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setMenuVersionAbiertoId(null);
                                      void ejecutarExportacionExcel(p.publicacion_id);
                                    }}
                                    className="w-full px-3.5 py-2 text-left font-semibold text-emerald-700 hover:bg-emerald-50/60 flex items-center gap-2 cursor-pointer"
                                  >
                                    <span>📊</span>
                                    <span>Descargar Excel</span>
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })}

              {/* ENLACES RÁPIDOS COMPLEMENTARIOS */}
              <div className="pt-3 border-t border-slate-100 space-y-1.5">
                <button
                  type="button"
                  onClick={() => setModalHistorialEdiciones(true)}
                  className="w-full flex items-center justify-between rounded-lg p-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition"
                >
                  <span className="flex items-center gap-2">
                    <span>📚</span>
                    <span>Historial de Publicaciones</span>
                  </span>
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-600">
                    {publicaciones.length}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={abrirAuditoria}
                  className="w-full flex items-center justify-between rounded-lg p-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition"
                >
                  <span className="flex items-center gap-2">
                    <span>🛡️</span>
                    <span>Trazabilidad y Auditoría</span>
                  </span>
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-600">
                    WORM
                  </span>
                </button>
              </div>
            </nav>

            <div className="mt-4 border-t border-slate-100 pt-3">
              <div className="rounded-lg bg-blue-50/70 p-2.5 border border-blue-100 text-[11px] text-blue-900 leading-relaxed">
                <strong className="block font-bold">Catálogo Institucional Unificado</strong>
                {vistaModo === "BORRADOR" && borradorSeleccionado
                  ? `Revisión ${borradorSeleccionado.anio}-V${borradorSeleccionado.numero_version} en edición técnica. Requiere R.D. para su aprobación y publicación oficial.`
                  : "Un solo TUPA oficial que integra procedimientos administrativos y bienes/servicios productivos bajo la R.D. N.° 048-2026."}
              </div>
            </div>
          </div>
        </aside>

        {/* PANEL PRINCIPAL */}
        <div className="lg:col-span-9 space-y-6 min-w-0">
          {/* CABECERA INSTITUCIONAL DINÁMICA */}
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <div className="flex flex-wrap items-center gap-2 mb-1.5">
                  <span className="inline-block rounded-full px-3 py-0.5 text-xs font-bold uppercase tracking-wide bg-blue-100 text-blue-800">
                    IESTP SUIZA – PUCALLPA
                  </span>
                  {vistaModo === "BORRADOR" && borradorSeleccionado ? (
                    <span className="inline-block rounded-full px-3 py-0.5 text-xs font-extrabold uppercase tracking-wide bg-amber-100 text-amber-900 border border-amber-300">
                      BORRADOR EN ELABORACIÓN ({borradorSeleccionado.codigo_catalogo || "TUPA"} {borradorSeleccionado.anio}-V{borradorSeleccionado.numero_version})
                    </span>
                  ) : vistaModo === "HISTORICO" && publicacionHistoricaDetalle ? (
                    <span className="inline-block rounded-full px-3 py-0.5 text-xs font-bold uppercase tracking-wide bg-slate-200 text-slate-800 border border-slate-300">
                      HISTÓRICO ({publicacionHistoricaDetalle.publicacion.codigo_catalogo || "TUPA"} {publicacionHistoricaDetalle.publicacion.anio}-V{publicacionHistoricaDetalle.publicacion.numero_version}) · {publicacionHistoricaDetalle.publicacion.resolucion || "R.D. Archivada"}
                    </span>
                  ) : (
                    <span className="inline-block rounded-full px-3 py-0.5 text-xs font-bold uppercase tracking-wide bg-emerald-100 text-emerald-800 border border-emerald-300">
                      PUBLICADO VIGENTE ({publicacionVigente ? `${publicacionVigente.codigo_catalogo || "TUPA"} ${publicacionVigente.anio}-V${publicacionVigente.numero_version}` : 'TUPA VIGENTE'}) · {publicacionVigente?.resolucion || "R.D. Oficial"}
                    </span>
                  )}
                  <span className="inline-block rounded-full px-3 py-0.5 text-xs font-bold uppercase tracking-wide bg-slate-100 text-slate-700 border border-slate-200">
                    UIT: S/. 5,500.00
                  </span>
                </div>
                <h2 className="text-2xl font-black text-slate-900 tracking-tight">
                  TUPA – INSTITUTO DE EDUCACIÓN SUPERIOR TECNOLÓGICO PÚBLICO SUIZA
                </h2>
                <p className="mt-1 text-sm text-slate-600">
                  {vistaModo === "BORRADOR" && borradorSeleccionado
                    ? `Documento de trabajo institucional en formulación (${borradorSeleccionado.codigo_catalogo || "TUPA"} ${borradorSeleccionado.anio}-V${borradorSeleccionado.numero_version}) — Pendiente de Aprobación por Resolución Directoral.`
                    : vistaModo === "HISTORICO" && publicacionHistoricaDetalle
                      ? `Edición histórica de catálogo archivada (${publicacionHistoricaDetalle.publicacion.codigo_catalogo || "TUPA"} ${publicacionHistoricaDetalle.publicacion.anio}-V${publicacionHistoricaDetalle.publicacion.numero_version}) con respaldo documental oficial (${publicacionHistoricaDetalle.publicacion.resolucion || 'Sin R.D.'}).`
                      : `Texto Único de Procedimientos Administrativos y Tarifario Institucional Oficial Vigente (${publicacionVigente?.total_conceptos ?? 72} conceptos bajo ${publicacionVigente?.resolucion || 'R.D. Oficial'}).`}
                </p>
              </div>

              {/* BOTONES PRINCIPALES DE EXPORTACIÓN */}
              <div className="flex flex-wrap items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => void ejecutarExportacionPdf()}
                  disabled={exportandoPdf}
                  className="inline-flex items-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-4 py-2.5 text-xs font-bold text-rose-800 shadow-xs transition hover:bg-rose-100 active:bg-rose-200 disabled:opacity-50 cursor-pointer"
                  title={
                    vistaModo === "BORRADOR" && borradorSeleccionado
                      ? `Descargar borrador ${borradorSeleccionado.anio}-V${borradorSeleccionado.numero_version} en PDF`
                      : vistaModo === "HISTORICO" && publicacionHistoricaDetalle
                        ? `Descargar versión histórica ${publicacionHistoricaDetalle.publicacion.anio}-V${publicacionHistoricaDetalle.publicacion.numero_version} en PDF`
                        : `Descargar versión oficial vigente ${publicacionVigente ? `${publicacionVigente.anio}-V${publicacionVigente.numero_version}` : 'TUPA'} en PDF`
                  }
                >
                  <span>📄</span>
                  <span>{exportandoPdf ? "Descargando PDF..." : "Descargar PDF"}</span>
                </button>

                <button
                  type="button"
                  onClick={() => void ejecutarExportacionExcel()}
                  disabled={exportandoExcel}
                  className="inline-flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-xs font-bold text-emerald-800 shadow-xs transition hover:bg-emerald-100 active:bg-emerald-200 disabled:opacity-50 cursor-pointer"
                  title={
                    vistaModo === "BORRADOR" && borradorSeleccionado
                      ? `Descargar borrador ${borradorSeleccionado.anio}-V${borradorSeleccionado.numero_version} en Excel`
                      : vistaModo === "HISTORICO" && publicacionHistoricaDetalle
                        ? `Descargar versión histórica ${publicacionHistoricaDetalle.publicacion.anio}-V${publicacionHistoricaDetalle.publicacion.numero_version} en Excel`
                        : `Descargar versión oficial vigente ${publicacionVigente ? `${publicacionVigente.anio}-V${publicacionVigente.numero_version}` : 'TUPA'} en Excel`
                  }
                >
                  <span>📊</span>
                  <span>{exportandoExcel ? "Descargando Excel..." : "Descargar Excel"}</span>
                </button>
              </div>
            </div>

            {/* BARRA DE ACCIONES DE GOBERNANZA Y VERSIONADO */}
            <div className="mt-4 pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold text-slate-700 flex items-center gap-1.5 mr-1">
                  <span>⚙️</span> Acciones:
                </span>

                {/* Botón de Versionado Adaptativo */}
                {vistaModo === "BORRADOR" && borradorSeleccionado ? (
                  <button
                    type="button"
                    disabled
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 font-bold text-amber-800 opacity-90 cursor-not-allowed shadow-2xs"
                    title={`Borrador ${borradorSeleccionado.anio}-V${borradorSeleccionado.numero_version} en elaboración. Publique formalmente con Resolución Directoral antes de aperturar una versión posterior.`}
                  >
                    <span>⏳</span>
                    <span>Borrador {borradorSeleccionado.anio}-V{borradorSeleccionado.numero_version} en elaboración</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleClicCrearNuevaVersion}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 px-3 py-1.5 font-bold text-blue-700 hover:bg-blue-100 transition shadow-2xs cursor-pointer"
                    title={`Crear nueva versión (V${(publicacionVigente?.numero_version ?? 1) + 1}) para el TUPA institucional`}
                  >
                    <span>🔄</span>
                    <span>Crear nueva versión (V{(publicacionVigente?.numero_version ?? 1) + 1})</span>
                  </button>
                )}

                {/* Botón Nueva Edición Anual (2027) */}
                <button
                  type="button"
                  onClick={() => setModalNuevaEdicion(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-300 bg-indigo-50 px-3 py-1.5 font-bold text-indigo-700 hover:bg-indigo-100 transition shadow-2xs"
                  title="Aperturar el catálogo institucional para un nuevo año fiscal"
                >
                  <span>📅</span>
                  <span>Nueva Edición Anual</span>
                </button>

                {/* Botón Comparar Versiones */}
                <button
                  type="button"
                  onClick={() => setModalComparadorAvanzado(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-bold text-slate-700 hover:bg-slate-50 transition shadow-2xs"
                  title="Comparar diferencias entre versiones del TUPA"
                >
                  <span>⚖️</span>
                  <span>Comparar Versiones</span>
                </button>
              </div>

              {/* Si estamos en modo Borrador, mostrar acciones de publicación */}
              {vistaModo === "BORRADOR" && borradorSeleccionado && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handlePrepararBorrador}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 font-bold text-white hover:bg-indigo-700 transition shadow-2xs"
                  >
                    <span>🔐</span>
                    <span>Preparar Publicación</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setModalPublicarResolucion(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 font-bold text-white hover:bg-emerald-700 transition shadow-2xs"
                  >
                    <span>📜</span>
                    <span>Publicar con Resolución</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* BANNER INFORMATIVO SI SE ESTÁ VIENDO UN BORRADOR O VERSIÓN HISTÓRICA */}
          {vistaModo === "BORRADOR" && borradorSeleccionado && (
            <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <span className="text-xl">⚠️</span>
                <div>
                  <strong className="block text-sm font-bold">
                    Estás visualizando el Borrador de Revisión: {borradorSeleccionado.anio}-V{borradorSeleccionado.numero_version}
                  </strong>
                  <span>
                    Los cambios realizados en conceptos, tarifas o requisitos se guardarán en este borrador sin afectar el TUPA oficial vigente hasta que se publique formalmente con Resolución Directoral.
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setVistaModo("PUBLICACION_VIGENTE")}
                className="shrink-0 rounded-lg bg-amber-200/80 px-3 py-1.5 font-bold text-amber-900 hover:bg-amber-300 transition"
              >
                Volver a TUPA Vigente
              </button>
            </div>
          )}

          {vistaModo === "HISTORICO" && publicacionHistoricaDetalle && (
            <div className="rounded-2xl border border-indigo-300 bg-indigo-50 p-4 text-xs text-indigo-950 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <span className="text-xl">📚</span>
                <div>
                  <strong className="block text-sm font-bold">
                    Visualizando Versión Histórica Inmutable: {publicacionHistoricaDetalle.publicacion.denominacion}
                  </strong>
                  <span>
                    Resolución: {publicacionHistoricaDetalle.publicacion.resolucion ?? "No registrada"} · Publicada el {new Date(publicacionHistoricaDetalle.publicacion.fecha_publicacion).toLocaleDateString()}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setVistaModo("PUBLICACION_VIGENTE")}
                className="shrink-0 rounded-lg bg-indigo-200/80 px-3 py-1.5 font-bold text-indigo-900 hover:bg-indigo-300 transition"
              >
                Volver a TUPA Vigente
              </button>
            </div>
          )}

          {/* MARCO LEGAL INSTITUCIONAL (PLEGABLE / ACORDEÓN) */}
          <CatalogoMarcoLegal catalogoActivo="TUPA" />

          {/* TABLA PRINCIPAL DE CONCEPTOS */}
          <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
            {/* FILA 1: INFORMACIÓN DE LA VERSIÓN Y TOTALES */}
            <div className="border-b border-slate-200 px-6 py-4 bg-slate-50 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                    {vistaModo === "BORRADOR" ? "Borrador de Trabajo" : vistaModo === "HISTORICO" ? "Versión Histórica" : "Versión Vigente"}
                  </span>
                  <span className="text-slate-300">•</span>
                  <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-bold text-blue-800">
                    Total: {totalGeneral} conceptos
                  </span>
                </div>
                <h3 className="text-base font-bold text-slate-900">
                  Conceptos Institucionales TUPA
                </h3>
                <p className="text-xs text-slate-500">
                  Mostrando {conceptosFiltrados.length} conceptos según los filtros aplicados.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3 shrink-0">
                <span className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-1.5 text-xs font-bold text-emerald-800">
                  {totalProcedimientos} Procedimientos
                </span>
                <span className="rounded-lg bg-blue-50 border border-blue-200 px-3 py-1.5 text-xs font-bold text-blue-800">
                  {totalBienesServicios} Bienes y Servicios
                </span>

                {/* ÚNICO BOTÓN PRINCIPAL AGREGAR CONCEPTO */}
                <button
                  type="button"
                  onClick={handleClicBotonAgregarConcepto}
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-black uppercase tracking-wider text-white shadow-md hover:bg-emerald-700 active:bg-emerald-800 transition cursor-pointer ring-2 ring-emerald-500/20"
                  title="Agregar un nuevo concepto o procedimiento al catálogo institucional"
                >
                  <span className="text-base font-black leading-none">+</span>
                  <span>AGREGAR CONCEPTO</span>
                </button>
              </div>
            </div>

            {/* FILA 2: BARRA DE FILTROS Y BÚSQUEDA */}
            <div className="border-b border-slate-200 p-4 bg-white space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
                {/* BUSCADOR POR TEXTO */}
                <div className="md:col-span-7 relative">
                  <span className="absolute inset-y-0 left-0 flex items-center pl-3 pointer-events-none text-slate-400 text-xs">
                    🔍
                  </span>
                  <input
                    type="text"
                    value={busqueda}
                    onChange={(e) => {
                      setBusqueda(e.target.value);
                      setPaginaTabla(1);
                    }}
                    placeholder="Buscar por código, denominación, rubro o precio..."
                    className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-xs text-slate-900 outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
                  />
                </div>

                {/* FILTRO POR TIPO DE CONCEPTO */}
                <div className="md:col-span-5">
                  <select
                    value={filtroTipoConcepto}
                    onChange={(e) => {
                      setFiltroTipoConcepto(e.target.value as any);
                      setPaginaTabla(1);
                    }}
                    aria-label="Filtro Tipo de Concepto"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-800 outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
                  >
                    <option value="TODOS">Todos los conceptos ({totalGeneral})</option>
                    <option value="PROCEDIMIENTO_ADMINISTRATIVO">
                      Procedimientos Administrativos ({totalProcedimientos})
                    </option>
                    <option value="BIEN_SERVICIO_PRODUCTIVO">
                      Bienes y Servicios Productivos ({totalBienesServicios})
                    </option>
                    {vistaModo === "BORRADOR" && conceptosRetiradosBorrador > 0 && (
                      <option value="RETIRADOS">
                        Conceptos Retirados ({conceptosRetiradosBorrador})
                      </option>
                    )}
                  </select>
                </div>
              </div>

              {/* PESTAÑAS RÁPIDAS DE FILTRO POR TIPO */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setFiltroTipoConcepto("TODOS");
                    setPaginaTabla(1);
                  }}
                  className={`rounded-lg px-3 py-1 text-xs font-bold transition ${
                    filtroTipoConcepto === "TODOS"
                      ? "bg-slate-900 text-white"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  Todos ({totalGeneral})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFiltroTipoConcepto("PROCEDIMIENTO_ADMINISTRATIVO");
                    setPaginaTabla(1);
                  }}
                  className={`rounded-lg px-3 py-1 text-xs font-bold transition ${
                    filtroTipoConcepto === "PROCEDIMIENTO_ADMINISTRATIVO"
                      ? "bg-emerald-700 text-white"
                      : "bg-emerald-50 text-emerald-800 hover:bg-emerald-100 border border-emerald-200"
                  }`}
                >
                  Procedimientos Administrativos ({totalProcedimientos})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFiltroTipoConcepto("BIEN_SERVICIO_PRODUCTIVO");
                    setPaginaTabla(1);
                  }}
                  className={`rounded-lg px-3 py-1 text-xs font-bold transition ${
                    filtroTipoConcepto === "BIEN_SERVICIO_PRODUCTIVO"
                      ? "bg-blue-700 text-white"
                      : "bg-blue-50 text-blue-800 hover:bg-blue-100 border border-blue-200"
                  }`}
                >
                  Bienes y Servicios ({totalBienesServicios})
                </button>
                {vistaModo === "BORRADOR" && conceptosRetiradosBorrador > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setFiltroTipoConcepto("RETIRADOS");
                      setPaginaTabla(1);
                    }}
                    className={`rounded-lg px-3 py-1 text-xs font-bold transition ${
                      filtroTipoConcepto === "RETIRADOS"
                        ? "bg-rose-700 text-white"
                        : "bg-rose-50 text-rose-800 hover:bg-rose-100 border border-rose-200"
                    }`}
                  >
                    Retirados ({conceptosRetiradosBorrador})
                  </button>
                )}
              </div>
            </div>

            {/* TABLA DE CONCEPTOS */}
            {cargando ? (
              <div className="p-12 text-center text-sm text-slate-500">
                Cargando conceptos del TUPA oficial desde PostgreSQL...
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[950px] text-left text-xs">
                  <thead className="bg-slate-100/70 text-slate-600 uppercase font-bold border-b border-slate-200">
                    <tr>
                      <th className="p-3 w-32">Código</th>
                      <th className="p-3">Denominación del Concepto</th>
                      <th className="p-3 w-36">Tipo de Concepto</th>
                      <th className="p-3 w-44">Rubro / Área</th>
                      <th className="p-3 w-36">Tarifa</th>
                      <th className="p-3 w-64">Requisitos</th>
                      <th className="p-3 w-24 text-center">Estado</th>
                      <th className="p-3 w-28 text-right">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {conceptosFiltrados.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="p-8 text-center text-slate-500">
                          No se encontraron conceptos que coincidan con los filtros aplicados.
                        </td>
                      </tr>
                    ) : (
                      conceptosPaginados.map((item) => {
                        const esBienServicio = item.tipo_catalogo === "BIEN_SERVICIO_PRODUCTIVO";

                        return (
                          <tr key={item.catalogo_id} className="hover:bg-slate-50/80 transition">
                            {/* CÓDIGO */}
                            <td className="p-3 align-top font-mono font-bold text-slate-800">
                              <span className="inline-block rounded bg-slate-100 px-2 py-0.5 border border-slate-200">
                                {item.codigo}
                              </span>
                            </td>

                            {/* DENOMINACIÓN */}
                            <td className="p-3 align-top">
                              <strong className="block text-slate-900 font-bold leading-snug">
                                {limpiarTextoUtf8(item.nombre)}
                              </strong>
                              {item.dependencia && (
                                <span className="text-[11px] text-slate-500 block mt-0.5">
                                  {limpiarTextoUtf8(item.dependencia)}
                                </span>
                              )}
                            </td>

                            {/* TIPO DE CONCEPTO */}
                            <td className="p-3 align-top">
                              <span
                                className={`inline-block rounded-full px-2.5 py-0.5 text-[10px] font-extrabold border ${
                                  esBienServicio
                                    ? "bg-blue-50 text-blue-800 border-blue-200"
                                    : "bg-emerald-50 text-emerald-800 border-emerald-200"
                                }`}
                              >
                                {esBienServicio ? "Bien o servicio" : "Procedimiento"}
                              </span>
                            </td>

                            {/* RUBRO / ÁREA */}
                            <td className="p-3 align-top text-slate-600">
                              <span className="font-semibold block">{limpiarTextoUtf8(item.rubro) || "General"}</span>
                              {item.sub_rubro && (
                                <span className="text-[10px] text-slate-400 block">{limpiarTextoUtf8(item.sub_rubro)}</span>
                              )}
                            </td>

                            {/* TARIFA / MONTO (SIN [object Object]) */}
                            <td className="p-3 align-top">
                              <strong className="text-slate-900 font-bold block">
                                {item.monto_texto ? limpiarTextoUtf8(item.monto_texto) : "Gratuito"}
                              </strong>
                              {Array.isArray(item.tarifas) && item.tarifas.length > 1 && (
                                <span className="text-[10px] text-blue-700 font-semibold block mt-0.5">
                                  {item.tarifas.length} tarifas registradas
                                </span>
                              )}
                            </td>

                            {/* REQUISITOS (SIN [object Object]) */}
                            <td className="p-3 align-top text-slate-600">
                              {Array.isArray(item.requisitos) && item.requisitos.length > 0 ? (
                                <ul className="list-disc pl-4 space-y-0.5 leading-relaxed">
                                  {item.requisitos.slice(0, 2).map((r, i) => (
                                    <li key={i}>{extraerTextoRequisito(r)}</li>
                                  ))}
                                  {item.requisitos.length > 2 && (
                                    <li className="text-slate-400 italic">
                                      +{item.requisitos.length - 2} requisitos adicionales...
                                    </li>
                                  )}
                                </ul>
                              ) : (
                                <span className="text-slate-400 italic">Sin requisitos específicos</span>
                              )}
                            </td>

                            {/* ESTADO */}
                            <td className="p-3 align-top text-center">
                              <span
                                className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-bold border ${
                                  item.vigente
                                    ? "bg-emerald-50 text-emerald-800 border-emerald-300"
                                    : "bg-slate-100 text-slate-600 border-slate-300"
                                }`}
                              >
                                {item.vigente ? "Activo" : "Inactivo"}
                              </span>
                            </td>

                            {/* ACCIONES */}
                            <td className="p-3 align-top text-right">
                              {vistaModo === "BORRADOR" ? (
                                (() => {
                                  const bItem = itemsBorrador.find(
                                    (bi) => bi.codigo === item.codigo || bi.catalogo_id === item.catalogo_id
                                  );
                                  if (!bItem) return null;
                                  if (bItem.estado_concepto === "RETIRADO") {
                                    return (
                                      <div className="flex items-center justify-end gap-2">
                                        <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-800">
                                          Retirado
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => void handleRestaurarConceptoBorrador(bItem)}
                                          className="font-bold text-emerald-700 hover:text-emerald-900 hover:underline cursor-pointer"
                                          title="Restaurar este concepto en el borrador"
                                        >
                                          Restaurar
                                        </button>
                                      </div>
                                    );
                                  }
                                  return (
                                    <div className="flex items-center justify-end gap-2">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setConceptoBorradorEditar(bItem);
                                          setModoConceptoBorrador("EDITAR");
                                          setModalConceptoBorrador(true);
                                        }}
                                        className="font-bold text-blue-700 hover:text-blue-900 hover:underline cursor-pointer"
                                        title="Editar datos, tarifas o requisitos"
                                      >
                                        Editar
                                      </button>
                                      <span className="text-slate-300">|</span>
                                      <button
                                        type="button"
                                        onClick={() => abrirModalRetiro(bItem)}
                                        className="font-bold text-rose-600 hover:text-rose-800 hover:underline cursor-pointer"
                                        title="Retirar este concepto administrativamente del borrador"
                                      >
                                        Retirar
                                      </button>
                                    </div>
                                  );
                                })()
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => void handleClicBotonEditarOficial(item)}
                                  className="font-bold text-slate-700 hover:text-blue-700 hover:underline cursor-pointer"
                                  title="Ver detalle o modificar mediante apertura de borrador"
                                >
                                  Detalle / Editar
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            )}

            {/* PAGINACIÓN DE LA TABLA */}
            {!cargando && conceptosFiltrados.length > 0 && (
              <div className="flex flex-col sm:flex-row items-center justify-between gap-4 border-t border-slate-200 px-4 py-3 bg-slate-50/50 rounded-b-2xl text-xs text-slate-600">
                <div className="flex items-center gap-2">
                  <span>Filas por página:</span>
                  <select
                    value={tamanioPagina}
                    onChange={(e) => {
                      setTamanioPagina(Number(e.target.value));
                      setPaginaTabla(1);
                    }}
                    aria-label="Filas por página"
                    className="rounded-md border border-slate-300 bg-white px-2 py-1 font-semibold text-slate-700 outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
                  >
                    <option value={25}>25</option>
                    <option value={50}>50</option>
                    <option value={100}>100</option>
                    <option value={0}>Todos ({conceptosFiltrados.length})</option>
                  </select>
                  <span className="text-slate-400">|</span>
                  <span>
                    Mostrando {tamanioPagina === 0 ? 1 : Math.min((paginaTabla - 1) * tamanioPagina + 1, conceptosFiltrados.length)} -{" "}
                    {tamanioPagina === 0 ? conceptosFiltrados.length : Math.min(paginaTabla * tamanioPagina, conceptosFiltrados.length)} de{" "}
                    {conceptosFiltrados.length} conceptos
                  </span>
                </div>

                {tamanioPagina > 0 && totalPaginas > 1 && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={paginaTabla === 1}
                      onClick={() => setPaginaTabla((p) => Math.max(1, p - 1))}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer"
                      aria-label="Página anterior"
                    >
                      ← Anterior
                    </button>
                    {Array.from({ length: totalPaginas }, (_, i) => i + 1).map((num) => (
                      <button
                        key={num}
                        type="button"
                        onClick={() => setPaginaTabla(num)}
                        className={`min-w-[28px] rounded-lg px-2 py-1 font-bold transition cursor-pointer ${
                          paginaTabla === num
                            ? "bg-blue-600 text-white"
                            : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                        }`}
                      >
                        {num}
                      </button>
                    ))}
                    <button
                      type="button"
                      disabled={paginaTabla === totalPaginas}
                      onClick={() => setPaginaTabla((p) => Math.min(totalPaginas, p + 1))}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer"
                      aria-label="Página siguiente"
                    >
                      Siguiente →
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* MODALES DEL SISTEMA */}

      {/* MODAL 1: NUEVA EDICIÓN ANUAL O REVISIÓN */}
      {(modalNuevaEdicion || modalNuevaRevision) && (
        <CatalogoModalEdicion
          tipo={modalNuevaEdicion ? "EDICION" : "REVISION"}
          codigoCatalogo="TUPA"
          anioActual={2026}
          publicacionesPrevias={publicaciones}
          borradoresPrevios={edicionesData.borradores}
          onCerrar={() => {
            setModalNuevaEdicion(false);
            setModalNuevaRevision(false);
          }}
          onCrear={modalNuevaEdicion ? handleCrearEdicion : handleCrearRevision}
        />
      )}

      {/* MODAL 2: CREAR O EDITAR CONCEPTO */}
      {modalConceptoBorrador && (
        <CatalogoModalConcepto
          modo={modoConceptoBorrador}
          codigoCatalogo="TUPA"
          item={conceptoBorradorEditar}
          borradorVersion={
            borradorSeleccionado
              ? `${borradorSeleccionado.codigo_catalogo || "TUPA"} ${borradorSeleccionado.anio}-V${borradorSeleccionado.numero_version} (Borrador)`
              : "TUPA 2026-V2 (Borrador)"
          }
          codigosExistentes={itemsActivos.map((i) => i.codigo.toUpperCase())}
          onCerrar={() => {
            setModalConceptoBorrador(false);
            setConceptoBorradorEditar(null);
          }}
          onGuardar={handleGuardarConceptoBorrador}
        />
      )}

      {/* MODAL DE CONFIRMACIÓN: APERTURA DE REVISIÓN DINÁMICA */}
      {modalConfirmarAperturaV2 && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
          <div className="flex max-h-[90vh] w-full max-w-lg flex-col rounded-2xl bg-white shadow-2xl overflow-hidden border border-slate-200">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 bg-emerald-50/70">
              <div className="flex items-center gap-2.5">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-600 text-white text-lg font-bold shadow-xs">
                  🛡️
                </span>
                <div>
                  <h3 className="text-base font-extrabold text-slate-900">
                    Apertura de Versión de Trabajo: TUPA {publicacionVigente?.anio ?? 2026}-V{(publicacionVigente?.numero_version ?? 1) + 1}
                  </h3>
                  <p className="text-xs text-emerald-800 font-semibold">
                    Gobernanza y Protección de Publicación Vigente
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModalConfirmarAperturaV2(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 transition"
              >
                ✕
              </button>
            </div>

            <div className="p-6 space-y-4 text-xs text-slate-700">
              <div className="rounded-xl border border-blue-200 bg-blue-50/80 p-3.5 space-y-1.5">
                <div className="font-bold text-blue-950 flex items-center gap-1.5 text-xs">
                  <span>📜</span>
                  <span>TUPA {publicacionVigente?.anio ?? 2026}-V{publicacionVigente?.numero_version ?? 1} es una versión oficial publicada</span>
                </div>
                <p className="text-blue-800 text-[11px] leading-relaxed">
                  Cuenta con <strong>{publicacionVigente?.resolucion || "Resolución Directoral"}</strong> y sus <strong>{publicacionVigente?.total_conceptos ?? 72} conceptos oficiales</strong> son legalmente inmutables y no pueden modificarse de forma directa.
                </p>
              </div>

              <div className="space-y-2.5 bg-slate-50 p-4 rounded-xl border border-slate-200">
                <span className="font-extrabold uppercase tracking-wide text-slate-900 block text-[11px]">
                  Flujo de Versionado Institucional:
                </span>
                <ul className="space-y-2 text-slate-700 text-xs">
                  <li className="flex items-start gap-2">
                    <span className="text-emerald-600 font-bold">✓</span>
                    <span>Se creará el borrador de revisión <strong>TUPA {publicacionVigente?.anio ?? 2026}-V{(publicacionVigente?.numero_version ?? 1) + 1}</strong>.</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="text-emerald-600 font-bold">✓</span>
                    <span>Se heredarán íntegramente los <strong>{publicacionVigente?.total_conceptos ?? 72} conceptos oficiales</strong> de V{publicacionVigente?.numero_version ?? 1}.</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="text-emerald-600 font-bold">✓</span>
                    <span>El nuevo concepto se agregará dentro de este borrador V{(publicacionVigente?.numero_version ?? 1) + 1}.</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="text-emerald-600 font-bold">✓</span>
                    <span><strong>No se creará una nueva versión por cada concepto</strong>; los siguientes cambios se conservarán en este borrador hasta su publicación formal.</span>
                  </li>
                </ul>
              </div>
            </div>

            <div className="border-t border-slate-200 px-6 py-4 bg-slate-50 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setModalConfirmarAperturaV2(false)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-200 transition"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmarAperturaV2}
                disabled={cargando}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-xs font-black uppercase tracking-wider text-white hover:bg-emerald-700 active:bg-emerald-800 transition shadow-md cursor-pointer disabled:opacity-50"
              >
                <span>➕</span>
                <span>{cargando ? "Aperturando nueva versión..." : `Crear TUPA ${publicacionVigente?.anio ?? 2026}-V${(publicacionVigente?.numero_version ?? 1) + 1} y Agregar Concepto`}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL INSTITUCIONAL: RETIRAR CONCEPTO CON MOTIVO ADMINISTRATIVO */}
      {modalRetiroConcepto && conceptoARetirar && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
          <div className="flex max-h-[90vh] w-full max-w-lg flex-col rounded-2xl bg-white shadow-2xl overflow-hidden border border-slate-200">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 bg-rose-50/80">
              <div className="flex items-center gap-2.5">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-rose-600 text-white text-lg font-bold shadow-xs">
                  ⚠️
                </span>
                <div>
                  <h3 className="text-base font-extrabold text-slate-900">
                    Retiro Administrativo de Concepto
                  </h3>
                  <p className="text-xs font-semibold text-rose-800">
                    {conceptoARetirar.codigo} — {conceptoARetirar.nombre}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setModalRetiroConcepto(false);
                  setConceptoARetirar(null);
                }}
                className="rounded-lg p-2 text-slate-400 hover:bg-slate-200 hover:text-slate-700 transition cursor-pointer"
                title="Cerrar"
              >
                ✕
              </button>
            </div>

            <div className="p-6 space-y-4 text-xs">
              <div className="rounded-xl bg-amber-50 border border-amber-200 p-3.5 text-amber-900 leading-relaxed">
                <strong>Retiro Lógico Institucional:</strong> El concepto será marcado como <code>RETIRADO</code> en este borrador de revisión y no formará parte de la publicación final. Se preserva íntegramente el registro de auditoría WORM para fines de trazabilidad.
              </div>

              {errorRetiro && (
                <div className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-rose-800 font-bold">
                  ⚠️ {errorRetiro}
                </div>
              )}

              <div className="space-y-1.5">
                <label className="block font-black text-slate-800 uppercase tracking-wider text-[11px]">
                  Justificación o Motivo Administrativo <span className="text-rose-600">*</span>
                </label>
                <textarea
                  rows={3}
                  value={motivoRetiro}
                  onChange={(e) => setMotivoRetiro(e.target.value)}
                  placeholder="Ej.: Retiro por supresión del procedimiento según nueva normativa institucional / Error material en edición previa..."
                  className="w-full rounded-xl border border-slate-300 p-3 text-xs text-slate-800 outline-none focus:border-rose-600 focus:ring-1 focus:ring-rose-600"
                />
                <p className="text-[10px] text-slate-500">
                  Este motivo quedará registrado en la auditoría inmutable y se mostrará en el comparador de versiones.
                </p>
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setModalRetiroConcepto(false);
                    setConceptoARetirar(null);
                  }}
                  disabled={retirando}
                  className="rounded-xl border border-slate-300 bg-white px-4 py-2 font-bold text-slate-700 hover:bg-slate-100 transition cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmarRetiro()}
                  disabled={retirando || !motivoRetiro.trim()}
                  className="rounded-xl bg-rose-600 px-4 py-2 font-bold text-white shadow-xs hover:bg-rose-700 disabled:opacity-50 transition cursor-pointer"
                >
                  {retirando ? "Retirando..." : "Confirmar Retiro Institucional"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 3: PREPARAR PUBLICACIÓN (INTEGRIDAD SHA-256) */}
      {modalPrepararBorrador && preparacionBorrador && (
        <CatalogoModalPrepararPublicacion
          preparacion={preparacionBorrador}
          onCerrar={() => setModalPrepararBorrador(false)}
          onContinuarPublicacion={() => {
            setModalPrepararBorrador(false);
            setModalPublicarResolucion(true);
          }}
        />
      )}

      {/* MODAL 4: PUBLICAR CON RESOLUCIÓN DIRECTORAL */}
      {modalPublicarResolucion && (
        <CatalogoModalPublicarResolucion
          codigoCatalogo="TUPA"
          anio={borradorSeleccionado?.anio ?? 2026}
          numeroVersion={borradorSeleccionado?.numero_version ?? 2}
          preparacion={preparacionBorrador}
          onCerrar={() => setModalPublicarResolucion(false)}
          onPublicar={handlePublicarResolucion}
        />
      )}

      {/* MODAL 5: HISTORIAL DE VERSIONES Y PUBLICACIONES */}
      {modalHistorialEdiciones && (
        <CatalogoModalHistorial
          codigoCatalogo="TUPA"
          publicaciones={publicaciones}
          borradores={edicionesData.borradores}
          onCerrar={() => setModalHistorialEdiciones(false)}
          onSeleccionarPublicacion={(pub) => void seleccionarPublicacionHistorica(pub)}
          onSeleccionarBorrador={(b) => {
            void seleccionarBorradorSidebar(b);
            setModalHistorialEdiciones(false);
          }}
        />
      )}

      {/* MODAL 5B: CONFIRMACIÓN DE DESCARTE DE BORRADOR */}
      {borradorADescartar && (
        <CatalogoModalDescartarBorrador
          borrador={borradorADescartar}
          onCerrar={() => setBorradorADescartar(null)}
          onConfirmarDescarte={handleConfirmarDescarteBorrador}
        />
      )}

      {/* MODAL 6: COMPARADOR AVANZADO */}
      {modalComparadorAvanzado && (
        <CatalogoModalComparador
          codigoCatalogo="TUPA"
          publicaciones={publicaciones}
          borradores={edicionesData.borradores}
          onCerrar={() => setModalComparadorAvanzado(false)}
        />
      )}

      {/* MODAL 7: TRAZABILIDAD Y AUDITORÍA WORM */}
      {modalAuditoria && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
          <div className="flex max-h-[90vh] w-full max-w-4xl flex-col rounded-2xl bg-white shadow-2xl overflow-hidden border border-slate-200">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 bg-slate-50">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-200 text-slate-800 text-base font-bold">
                  🛡️
                </span>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Bitácora Institucional Inmutable (Auditoría WORM)
                  </h3>
                  <p className="text-xs text-slate-500">
                    Trazabilidad criptográfica y registro legal de operaciones sobre el TUPA
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModalAuditoria(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700 transition"
              >
                ✕
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-4 text-xs">
              {cargandoAuditoria ? (
                <div className="p-8 text-center text-slate-500">Cargando registros de auditoría...</div>
              ) : auditorias.length === 0 ? (
                <div className="p-8 text-center text-slate-500">No se encontraron eventos de auditoría registrados.</div>
              ) : (
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                  {auditorias.map((aud) => (
                    <div key={aud.auditoria_id} className="p-3.5 hover:bg-slate-50 transition space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-slate-900">{aud.operacion}</span>
                        <span className="text-[10px] text-slate-400">
                          {new Date(aud.fecha_hora).toLocaleString()}
                        </span>
                      </div>
                      <p className="text-slate-600">{aud.motivo}</p>
                      <div className="text-[10px] text-slate-500 flex items-center gap-3 pt-1">
                        <span>Usuario: <strong>{aud.usuario}</strong></span>
                        {aud.concepto_codigo && <span>Concepto: <strong>{aud.concepto_codigo}</strong></span>}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="border-t border-slate-200 px-6 py-3 bg-slate-50 flex justify-end">
              <button
                type="button"
                onClick={() => setModalAuditoria(false)}
                className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-900 transition"
              >
                Cerrar Auditoría
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
