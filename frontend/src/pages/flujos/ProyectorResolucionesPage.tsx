import { useState, useMemo, useEffect, useContext } from "react";
import { QueryClientContext } from "@tanstack/react-query";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import PlantillaResolucionEditor from "../../components/flujos/PlantillaResolucionEditor";
import {
  validarResolucionDirectoralBorrador,
  type ResolucionDirectoral,
  type TipoResolucion,
} from "../../types/resolucionAcademica";
import { useAuthStore } from "../../stores/authStore";
import { apiClient } from "../../api/client";

/**
 * Obtiene la clave de almacenamiento canónica aislada por identidad de usuario (BJ-01).
 * Evita la exposición de borradores entre diferentes usuarios del mismo navegador.
 */
export function obtenerClaveBorrador(
  usuarioId: string | null | undefined,
  resolucionId: string
): string {
  const prefijo =
    usuarioId && usuarioId.trim()
      ? `sigd_rd_borrador_usr_${usuarioId.trim()}`
      : "sigd_rd_borrador_anonimo";
  return `${prefijo}_${resolucionId}`;
}

/**
 * Recupera y valida un borrador local comprobando estricta titularidad y contrato (BJ-01 / BJ-02).
 */
export function recuperarBorradorSeguro(
  usuarioId: string | null | undefined,
  resolucionId: string
): ResolucionDirectoral | undefined {
  if (typeof window === "undefined" || !window.localStorage) {
    return undefined;
  }

  try {
    const claveCanonica = obtenerClaveBorrador(usuarioId, resolucionId);
    const guardado = window.localStorage.getItem(claveCanonica);
    if (guardado) {
      const parsed = JSON.parse(guardado);
      const validado = validarResolucionDirectoralBorrador(parsed);
      if (validado) {
        return {
          ...validado,
          estado: "BORRADOR",
          hashBorradorSha256: undefined,
        };
      }
    }
  } catch {
    // En caso de JSON corrupto o fallo de storage, rechazo seguro sin romper React
  }

  return undefined;
}

export default function ProyectorResolucionesPage() {
  const navigate = useNavigate();
  const queryClient = useContext(QueryClientContext);
  const [elevandoAFirma, setElevandoAFirma] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const usuario = useAuthStore((state) => state.usuario);
  const usuarioId = usuario?.id || null;
  const puedeAccederPasarelaFirma = useMemo(() => {
    if (!usuario) return false;
    const baseRoles = Array.isArray(usuario.roles) ? usuario.roles : [];
    const roles = [usuario.contextoActivo?.codigo, ...baseRoles, usuario.rol].filter(
      (r): r is string => typeof r === "string",
    );
    const permisos = Array.isArray(usuario.contextoActivo?.permisos)
      ? usuario.contextoActivo.permisos
      : Array.isArray(usuario.permisos)
        ? usuario.permisos
        : [];
    return roles.includes("DIRECTOR") || permisos.some((p) => p?.codigo === "FIRMA_FIRMAR");
  }, [usuario]);

  const [alerta, setAlerta] = useState<{ tipo: "exito" | "error"; mensaje: string } | null>(null);
  const [resolucionCargada, setResolucionCargada] = useState<ResolucionDirectoral | null>(null);
  const [cargandoResolucion, setCargandoResolucion] = useState(false);

  const borradorLocal = useMemo(() => {
    return recuperarBorradorSeguro(usuarioId, "RD-BORRADOR-NUEVO");
  }, [usuarioId]);

  // Carga reactiva de resolución persistida en PostgreSQL desde backend canónico
  useEffect(() => {
    const idParam = searchParams.get("id");
    if (!idParam) return;

    let activo = true;
    setCargandoResolucion(true);

    apiClient
      .get<{
        resolucionId: string;
        numero: string;
        tipoResolucion: string;
        expedienteId: string;
        cut?: string | null;
        administradoNombre?: string | null;
        administradoDocumento?: string | null;
        programaEstudios?: string | null;
        firmanteNombre?: string | null;
        estado: string;
        visto: string;
        considerandos: string[];
        articulos: Array<{ numero: number; texto: string }>;
        distribucion: string[];
        creadoEn: string;
      }>(`/api/v1/resoluciones/${encodeURIComponent(idParam)}`)
      .then((res) => {
        if (!activo || !res) return;
        const d = res.data;
        let tipoFront: TipoResolucion = "TITULACION";
        if (d.tipoResolucion === "DIRECTORAL_CONVALIDACION") tipoFront = "CONVALIDACION";
        else if (d.tipoResolucion === "DIRECTORAL_ADMINISTRATIVA") tipoFront = "DISPOSICION_GENERAL";

        const nombreSolicitante = (d.administradoNombre || "").trim() || "Administrado según expediente";
        const docSolicitante = (d.administradoDocumento || "").trim() || "No especificado";
        const programa = (d.programaEstudios || "").trim() || "Institucional";
        const refExp = (d.cut || d.expedienteId || "").trim();

        setResolucionCargada({
          id: d.resolucionId,
          numeroResolucion: d.numero,
          anio: new Date().getFullYear(),
          tipo: tipoFront,
          asunto: d.visto.slice(0, 100),
          unidadOrganica: "Dirección General",
          fechaEmision: d.creadoEn || new Date().toISOString(),
          expedienteRelacionado: refExp,
          administradoNombre: nombreSolicitante,
          administradoDocumento: docSolicitante,
          programaEstudios: programa,
          visto: d.visto,
          considerandos: Array.isArray(d.considerandos) ? d.considerandos : [],
          articulos: Array.isArray(d.articulos)
            ? d.articulos.map((art, idx) => ({
                id: `art-${idx + 1}`,
                numero: art.numero,
                texto: art.texto,
              }))
            : [],
          firmanteCargo: "Director General",
          firmanteNombre: (d.firmanteNombre || "").trim() || "Director(a) General — IESTP «Suiza»",
          estado: (d.estado === "FIRMADA" ? "FIRMADA" : d.estado === "EN_FIRMA" ? "EN_FIRMA" : "BORRADOR") as any,
        });
      })
      .catch((err) => {
        if (!activo) return;
        setAlerta({
          tipo: "error",
          mensaje: err instanceof Error ? err.message : "No se pudo recuperar la resolución desde PostgreSQL.",
        });
      })
      .finally(() => {
        if (activo) setCargandoResolucion(false);
      });

    return () => {
      activo = false;
    };
  }, [searchParams]);

  // Carga reactiva del expediente para pre-llenado de la plantilla al proyectar
  useEffect(() => {
    const idParam = searchParams.get("id");
    const expParam = searchParams.get("expedienteId");
    if (idParam || !expParam) return;

    let activo = true;
    setCargandoResolucion(true);

    apiClient
      .get<{ ok: boolean; resolucion: { resolucionId: string; estado: string; numero: string } | null }>(
        `/api/v1/resoluciones/expediente/${encodeURIComponent(expParam)}`
      )
      .then((resExp) => {
        if (!activo) return null;
        if (resExp.data?.resolucion?.resolucionId) {
          setSearchParams({ id: resExp.data.resolucion.resolucionId, expedienteId: expParam }, { replace: true });
          return null;
        }
        return apiClient.get<{
          idExpediente: string;
          cut: string;
          asunto: string;
          tipoTramiteCodigo?: string | null;
          tipoTramiteDenominacion?: string | null;
          solicitanteNombre?: string | null;
          solicitanteDocumento?: string | null;
        }>(`/api/v1/expedientes/${encodeURIComponent(expParam)}`);
      })
      .then((res) => {
        if (!activo || !res || !res.data) return;
        const d = res.data;
        const cutReal = (d.cut || "").trim() || d.idExpediente;
        const solicitanteReal = (d.solicitanteNombre || "").trim() || "Administrado solicitante";
        const documentoReal = (d.solicitanteDocumento || "").trim() || "No registrado";
        const tramiteNombre = (d.tipoTramiteDenominacion || d.asunto || "Procedimiento Administrativo").trim();
        const tupaCod = (d.tipoTramiteCodigo || "").trim();

        setResolucionCargada({
          id: `RD-TMP-${cutReal}`,
          numeroResolucion: "RD-PENDIENTE-PROYECCION",
          anio: new Date().getFullYear(),
          tipo: "DISPOSICION_GENERAL",
          asunto: d.asunto || `Resolver solicitud sobre ${tramiteNombre}`,
          unidadOrganica: "Secretaría Académica",
          fechaEmision: new Date().toISOString(),
          expedienteRelacionado: cutReal,
          administradoNombre: solicitanteReal,
          administradoDocumento: documentoReal,
          programaEstudios: "IESTP «Suiza»",
          visto: `El Expediente N.° ${cutReal}, presentado por ${solicitanteReal}${documentoReal !== "No registrado" ? ` (DNI/Doc: ${documentoReal})` : ""}, sobre ${tramiteNombre}.`,
          considerandos: [
            `Que, mediante solicitud registrada con CUT ${cutReal}, se peticiona atención respecto al procedimiento: ${tramiteNombre}${tupaCod ? ` (Código TUPA ${tupaCod})` : ""}.`,
            "Que, Secretaría Académica ha evaluado los actuados del expediente y verificado el cumplimiento de los requisitos reglamentarios.",
            "Que, de conformidad con el TUO de la Ley N.° 27444 y las atribuciones conferidas a Dirección General.",
          ],
          articulos: [
            {
              id: "art-1",
              numero: 1,
              texto: `APROBAR la solicitud contenida en el Expediente N.° ${cutReal} a favor de ${solicitanteReal}, correspondiente a ${tramiteNombre}.`,
            },
            {
              id: "art-2",
              numero: 2,
              texto: "NOTIFICAR la presente resolución al administrado mediante su Casilla Electrónica institucional y remitir copia a Secretaría Académica.",
            },
          ],
          firmanteCargo: "Director General",
          firmanteNombre: "Director(a) General — IESTP «Suiza»",
          estado: "BORRADOR",
        });
      })
      .catch(() => {
        // En caso de fallo o modo offline, se conserva el borrador local seguro
      })
      .finally(() => {
        if (activo) setCargandoResolucion(false);
      });

    return () => {
      activo = false;
    };
  }, [searchParams]);

  const resolucionActiva = resolucionCargada || borradorLocal;

  async function handleGuardarBorrador(resolucion: ResolucionDirectoral) {
    if ((resolucionCargada?.estado as string) === "EN_FIRMA" || (resolucionCargada?.estado as string) === "FIRMADA") {
      setAlerta({
        tipo: "error",
        mensaje: "No es posible modificar una resolución en estado " + (resolucionCargada?.estado || "bloqueado") + ".",
      });
      return;
    }
    try {
      // 1. Guardar localmente como resguardo inmediato
      const clave = obtenerClaveBorrador(usuarioId, resolucion.id);
      const borradorNormalizado: ResolucionDirectoral = {
        ...resolucion,
        estado: "BORRADOR",
        hashBorradorSha256: undefined,
      };

      try {
        window.localStorage.setItem(clave, JSON.stringify(borradorNormalizado));
      } catch {
        setAlerta({
          tipo: "error",
          mensaje: "No fue posible guardar el borrador en el almacenamiento local del navegador, pero permanece visible en pantalla.",
        });
        return;
      }

      // 2. Persistir institucionalmente en PostgreSQL mediante el contrato canónico #32
      const esUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const resolucionUuid = esUuid.test(resolucion.id) ? resolucion.id : undefined;

      let expId = searchParams.get("expedienteId") || undefined;
      if (!expId || !esUuid.test(expId)) {
        const expLookup = (resolucion.expedienteRelacionado || "").trim();
        if (expLookup && esUuid.test(expLookup)) {
          expId = expLookup;
        } else {
          try {
            const urlExp = expLookup
              ? `/api/v1/expedientes?terminoBusqueda=${encodeURIComponent(expLookup)}&limite=1`
              : "/api/v1/expedientes?limite=1";
            const expRes = await apiClient.get<{ elementos?: Array<{ idExpediente: string; cut?: string }> }>(urlExp);
            expId = expRes.data?.elementos?.[0]?.idExpediente;
          } catch {
            // Se valida abajo si no existe expediente asociado
          }
        }
      }
      if (!expId || !esUuid.test(expId)) {
        setAlerta({
          tipo: "error",
          mensaje: "Seleccione o abra el Proyector desde un expediente válido para registrar la resolución en PostgreSQL.",
        });
        return;
      }

      let tipoBack: "DIRECTORAL_TITULACION" | "DIRECTORAL_CONVALIDACION" | "DIRECTORAL_ADMINISTRATIVA" = "DIRECTORAL_ADMINISTRATIVA";
      if (resolucion.tipo === "TITULACION") tipoBack = "DIRECTORAL_TITULACION";
      else if (resolucion.tipo === "CONVALIDACION") tipoBack = "DIRECTORAL_CONVALIDACION";

      const payload = {
        resolucionId: resolucionUuid,
        expedienteId: expId,
        tipoResolucion: tipoBack,
        visto: resolucion.visto.length >= 10 ? resolucion.visto : resolucion.visto.padEnd(10, "."),
        considerandos: resolucion.considerandos.filter((c) => c.trim().length >= 10),
        articulos: resolucion.articulos.map((a, idx) => ({
          numero: a.numero || idx + 1,
          texto: a.texto.length >= 10 ? a.texto : a.texto.padEnd(10, "."),
        })),
        distribucion: ["Dirección General", "Secretaría Académica"],
      };

      const respuesta = await apiClient.post<{ resolucionId: string; numeroBorrador: string }>(
        "/api/v1/resoluciones/proyectar",
        payload,
      );

      if (respuesta?.data?.resolucionId) {
        const idPersistido = respuesta.data.resolucionId;
        setSearchParams({ id: idPersistido, expedienteId: expId }, { replace: true });
        setResolucionCargada({
          ...resolucion,
          id: idPersistido,
          numeroResolucion: respuesta.data.numeroBorrador || resolucion.numeroResolucion,
          estado: "BORRADOR",
        });
        setAlerta({
          tipo: "exito",
          mensaje: `Resolución guardada institucionalmente en PostgreSQL (${respuesta.data.numeroBorrador || "borrador"}).`,
        });
      }
      setTimeout(() => setAlerta(null), 5000);
    } catch (err: unknown) {
      setAlerta({
        tipo: "error",
        mensaje: err instanceof Error ? err.message : "No fue posible persistir la resolución.",
      });
    }
  }

  async function handleProcederFirma(resolucion: ResolucionDirectoral) {
    if (elevandoAFirma) return;
    if ((resolucionCargada?.estado as string) === "EN_FIRMA" || (resolucionCargada?.estado as string) === "FIRMADA") {
      setAlerta({
        tipo: "error",
        mensaje: "La resolución ya ha sido elevada a Despacho o firmada.",
      });
      return;
    }

    const esUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const resolucionPersistidaId = searchParams.get("id") || (esUuid.test(resolucion.id) ? resolucion.id : undefined);

    // 1. Validar que la resolución esté efectivamente guardada / generada en backend
    if (!resolucionPersistidaId || !esUuid.test(resolucionPersistidaId)) {
      setAlerta({
        tipo: "error",
        mensaje: "Debe guardar y generar la resolución institucional en base de datos antes de proceder a la firma digital.",
      });
      return;
    }

    // 2. Obtener el ID canónico del expediente
    let expId = searchParams.get("expedienteId") || undefined;
    if (!expId || !esUuid.test(expId)) {
      if (resolucion.expedienteRelacionado && esUuid.test(resolucion.expedienteRelacionado)) {
        expId = resolucion.expedienteRelacionado;
      }
    }

    if (!expId || !esUuid.test(expId)) {
      setAlerta({
        tipo: "error",
        mensaje: "No se identificó un expediente institucional asociado válido para registrar la elevación a firma.",
      });
      return;
    }

    setElevandoAFirma(true);
    try {
      // 3. Reservar correlativo oficial pre-firma y PDF en PostgreSQL + elevar expediente RutaDoc -> EN_FIRMA
      const respPrep = await apiClient.post<{ numeroResolucion?: string }>(
        `/api/v1/resoluciones/${encodeURIComponent(resolucionPersistidaId)}/preparar-firma`,
        {},
      );
      const numRes = respPrep?.data?.numeroResolucion || resolucion.numeroResolucion;
      const numResTxt = numRes && numRes !== "RD-PENDIENTE-PROYECCION" ? ` ${numRes}` : "";

      await apiClient.post(`/api/v1/expedientes/${encodeURIComponent(expId)}/atender`, {
        resultado_resumen: `Proyecto de Resolución Directoral${numResTxt} elevado a Despacho de Dirección General para firma digital con SIGD Signer.`,
      });

      setResolucionCargada((prev) =>
        prev
          ? {
              ...prev,
              numeroResolucion: numRes || prev.numeroResolucion,
              estado: "EN_FIRMA",
            }
          : prev,
      );

      // 4. Invalidar consultas si hay QueryClient disponible
      try {
        if (queryClient) {
          queryClient.invalidateQueries({ queryKey: ["expedientes", "detalle", expId] });
          queryClient.invalidateQueries({ queryKey: ["expedientes", "detalle", expId] });
          queryClient.invalidateQueries({ queryKey: ["trazabilidad", expId] });
          queryClient.invalidateQueries({ queryKey: ["expedientes"] });
        }
      } catch {
        // En entornos sin QueryClientProvider
      }

      setAlerta({
        tipo: "exito",
        mensaje: `Resolución${numResTxt} elevada exitosamente a Dirección General. Disponible en «Pendientes de mi firma» del Director General para firma con SIGD Signer.`,
      });

      // 5. Redireccionar solo si el usuario conectado tiene facultad de firma (Director General); nunca enviar al operador a 403
      if (puedeAccederPasarelaFirma) {
        navigate("/flujo-validez-legal/firma");
      }
    } catch (err: unknown) {
      let mensajeError = "No fue posible registrar el pase a firma digital.";
      if (err && typeof err === "object") {
        const errorAxios = err as {
          response?: { data?: { detail?: string; message?: string } };
          message?: string;
        };
        mensajeError =
          errorAxios.response?.data?.detail ||
          errorAxios.response?.data?.message ||
          errorAxios.message ||
          mensajeError;
      }
      setAlerta({
        tipo: "error",
        mensaje: mensajeError,
      });
    } finally {
      setElevandoAFirma(false);
    }
  }

  return (
    <main className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-7xl px-4 py-5 sm:px-6">
          <nav className="mb-2 flex items-center gap-2 text-xs font-semibold text-slate-500">
            <Link to="/" className="hover:text-blue-700">Inicio</Link>
            <span>/</span>
            <Link to="/flujo-validez-legal" className="hover:text-blue-700">Flujo de Validez Legal</Link>
            <span>/</span>
            <span className="text-slate-800">Proyector de Resoluciones</span>
          </nav>

          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-blue-700">
                Módulo 04 · Validez Legal y Firma Digital
              </p>
              <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                Proyector de Resoluciones Directorales y Actas
              </h1>
              <p className="mt-1 text-sm text-slate-500">
                Redacción estructurada, generación de correlativo institucional y previsualización WYSIWYG oficial.
              </p>
            </div>

            <div className="flex items-center gap-2">
              {puedeAccederPasarelaFirma && (
                <Link
                  to="/flujo-validez-legal/firma"
                  className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Ir a Bandeja de Firma (SIGD Signer) →
                </Link>
              )}
            </div>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {alerta && (
          <div
            role={alerta.tipo === "error" ? "alert" : "status"}
            className={`mb-6 rounded-xl border p-4 text-sm font-semibold shadow-sm ${
              alerta.tipo === "error"
                ? "border-rose-300 bg-rose-50 text-rose-800"
                : "border-emerald-300 bg-emerald-50 text-emerald-800"
            }`}
          >
            {alerta.tipo === "error" ? "⚠ " : "✓ "}
            {alerta.mensaje}
          </div>
        )}

        {cargandoResolucion && (
          <p className="mb-4 text-xs font-semibold text-blue-700">Cargando resolución desde base de datos...</p>
        )}

        <PlantillaResolucionEditor
          key={resolucionActiva?.id || "inicial"}
          resolucionInicial={resolucionActiva}
          onGuardarBorrador={handleGuardarBorrador}
          onProcederFirma={handleProcederFirma}
          deshabilitarPaseFirma={elevandoAFirma}
        />
      </div>
    </main>
  );
}
