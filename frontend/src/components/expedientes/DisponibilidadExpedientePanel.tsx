import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../../api/client";

interface VarianteTarifariaDTO {
  codigo: string;
  etiqueta: string;
  importeUnitario: string;
  unidadCobroTipo: string;
  unidadCobroEtiqueta: string;
  requierePesoReal?: boolean;
}

interface DisponibilidadResponse {
  aplicaDisponibilidad: boolean;
  id?: string;
  expediente_id?: string;
  tipo_operacion?: "VENTA_BIEN" | "ALQUILER_ESPACIO";
  area_codigo?: string;
  area_nombre?: string;
  recurso_solicitado?: string;
  producto_nombre?: string | null;
  variante_tarifaria?: string | null;
  cantidad_solicitada?: string | number | null;
  peso_estimado_kg?: string | number | null;
  peso_confirmado_kg?: string | number | null;
  recurso_individual_codigo?: string | null;
  fecha_solicitada?: string | null;
  hora_inicio?: string | null;
  hora_fin?: string | null;
  duracion_horas?: string | number | null;
  unidad_cobro?: string | null;
  estado_disponibilidad?: string;
  cantidad_confirmada?: string | number | null;
  precio_unitario_confirmado?: string | number | null;
  importe_liquidado?: string | number | null;
  motivo_rechazo?: string | null;
  motivo_decision?: string | null;
  codigoExpediente?: string;
  tipoTramiteCodigo?: string;
  esTitularSolicitud?: boolean;
  requiereContrato?: boolean;
  requiereVerificacionHorariosSec?: boolean;
  horarios_sec_verificados?: boolean;
  horarios_sec_verificado_en?: string | null;
  horarios_sec_observacion?: string | null;
  variantesTarifarias?: VarianteTarifariaDTO[];
  pagoEstado?: string | null;
  ordenPagoCodigo?: string | null;
  reservaActiva?: {
    reserva_id: string;
    estado: string;
    cantidad_reservada: string;
    expira_en: string | null;
    recurso_codigo?: string | null;
    recurso_nombre?: string | null;
    pago_verificado: boolean;
  } | null;
  ofertaParcialActual?: {
    oferta_id: string;
    cantidad_solicitada: string;
    cantidad_ofrecida: string;
    variante_ofrecida: string | null;
    precio_unitario_ofrecido: string;
    importe_total_ofrecido: string;
    unidad_cobro: string;
    condiciones: string;
    estado: string;
  } | null;
  contratoAlquiler?: {
    contrato_id: string;
    numero_contrato: string;
    estado: string;
    fecha_inicio: string;
    fecha_fin: string | null;
    monto_pactado: string;
    autorizacion_horarios_sec_verificada: boolean;
    autorizacion_dg_emitida: boolean;
  } | null;
  entregasYDevoluciones?: Array<{
    entrega_id: string;
    tipo_evento: string;
    cantidad_entregada: string | null;
    estado_recurso_devolucion: string | null;
    observaciones: string | null;
    creado_en: string;
  }>;
}

interface InventarioProductoDTO {
  producto_id: string;
  tipo_tramite_codigo: string;
  area_codigo: string;
  nombre: string;
  variante_codigo: string;
  variante_etiqueta: string | null;
  unidad_medida: string;
  cantidad_existente: number;
  cantidad_reservada: number;
  cantidad_disponible: number;
  precio_unitario_tupa: string;
}

interface RecursoCalendarioDTO {
  recurso_id: string;
  codigo: string;
  nombre: string;
  tipo_tramite_codigo: string;
  area_codigo: string;
  requiere_contrato: boolean;
  requiere_verificacion_horarios_sec?: boolean;
  unidad_cobro_tipo: string;
  tarifa_unitaria: string;
  origen_registro?: "INSTITUCIONAL_CONFIRMADO" | "CATALOGO_BASE_PRUEBA";
  observaciones?: string | null;
}

interface ReservaCalendarioDTO {
  reserva_id: string;
  recurso_codigo: string;
  recurso_nombre: string;
  codigo_expediente: string;
  fecha_inicio: string | null;
  hora_inicio: string | null;
  hora_fin: string | null;
  estado: string;
}

interface MovimientoKardexDTO {
  movimiento_id: string;
  producto_nombre: string;
  variante_codigo: string;
  tipo_movimiento: string;
  cantidad: number;
  saldo_existente_despues: number;
  saldo_reservado_despues: number;
  justificacion: string;
  codigo_expediente?: string | null;
  creado_en: string;
}

export interface DisponibilidadExpedientePanelProps {
  expedienteId: string;
  areaUsuarioCodigo?: string | null;
  rolesUsuario?: readonly string[];
}

function extraerMensaje(err: unknown, fallback: string): string {
  if (err && typeof err === "object") {
    const e = err as { response?: { data?: { detail?: string; message?: string } }; message?: string };
    return e.response?.data?.detail || e.response?.data?.message || e.message || fallback;
  }
  return fallback;
}

export function DisponibilidadExpedientePanel({
  expedienteId,
  areaUsuarioCodigo,
  rolesUsuario = [],
}: DisponibilidadExpedientePanelProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [estadoDecision, setEstadoDecision] = useState<"DISPONIBLE" | "PARCIAL" | "NO_DISPONIBLE">("DISPONIBLE");
  const [varianteCodigo, setVarianteCodigo] = useState("");
  const [cantidadConfirmada, setCantidadConfirmada] = useState("");
  const [pesoConfirmadoKg, setPesoConfirmadoKg] = useState("");
  const [recursoCodigo, setRecursoCodigo] = useState("");
  const [fechaReservada, setFechaReservada] = useState("");
  const [horaInicio, setHoraInicio] = useState("");
  const [horaFin, setHoraFin] = useState("");
  const [cantidadEquipos, setCantidadEquipos] = useState("");
  const [motivoDecision, setMotivoDecision] = useState("");
  const [mostrarInventario, setMostrarInventario] = useState(false);
  const [mostrarCalendario, setMostrarCalendario] = useState(false);
  const [prodMovId, setProdMovId] = useState("");
  const [tipoMov, setTipoMov] = useState<"INGRESO" | "SALIDA" | "AJUSTE_POSITIVO" | "AJUSTE_NEGATIVO">("INGRESO");
  const [cantMov, setCantMov] = useState("");
  const [justMov, setJustMov] = useState("");
  const [obsCiudadano, setObsCiudadano] = useState("");
  const [obsEntrega, setObsEntrega] = useState("");
  const [obsHorariosSec, setObsHorariosSec] = useState("");
  const [sinCruceSec, setSinCruceSec] = useState(true);
  const [mensaje, setMensaje] = useState<{ tipo: "ok" | "err"; texto: string } | null>(null);

  const esCiudadano = rolesUsuario.includes("CIUDADANO");
  const esSec = !esCiudadano && areaUsuarioCodigo?.toUpperCase() === "SEC";

  const { data, isLoading } = useQuery<DisponibilidadResponse>({
    queryKey: ["disponibilidad-expediente", expedienteId],
    queryFn: async () => {
      const res = await apiClient.get<DisponibilidadResponse>(
        `/api/v1/tramites/expedientes/${encodeURIComponent(expedienteId)}/disponibilidad`
      );
      return res.data;
    },
    retry: false,
  });

  const esAreaCompetente = Boolean(
    !esCiudadano &&
      data?.area_codigo &&
      areaUsuarioCodigo &&
      data.area_codigo.toUpperCase() === areaUsuarioCodigo.toUpperCase()
  );

  const { data: invData } = useQuery<{ productos: InventarioProductoDTO[] }>({
    queryKey: ["inventario-operativo", data?.area_codigo],
    enabled: Boolean(esAreaCompetente && data?.tipo_operacion === "VENTA_BIEN" && mostrarInventario),
    queryFn: async () => {
      const res = await apiClient.get<{ productos: InventarioProductoDTO[] }>(
        `/api/v1/tramites/inventario?areaCodigo=${encodeURIComponent(data?.area_codigo ?? "")}`
      );
      return res.data;
    },
  });

  const { data: kardexData } = useQuery<{ movimientos: MovimientoKardexDTO[] }>({
    queryKey: ["inventario-kardex", data?.area_codigo],
    enabled: Boolean(esAreaCompetente && data?.tipo_operacion === "VENTA_BIEN" && mostrarInventario),
    queryFn: async () => {
      const res = await apiClient.get<{ movimientos: MovimientoKardexDTO[] }>(`/api/v1/tramites/inventario/kardex?limite=15`);
      return res.data;
    },
  });

  const { data: calData } = useQuery<{ recursos: RecursoCalendarioDTO[]; reservasActivas: ReservaCalendarioDTO[] }>({
    queryKey: ["calendario-alquileres", data?.tipoTramiteCodigo],
    enabled: Boolean((esAreaCompetente || esSec) && data?.tipo_operacion === "ALQUILER_ESPACIO" && data?.tipoTramiteCodigo),
    queryFn: async () => {
      const res = await apiClient.get<{ recursos: RecursoCalendarioDTO[]; reservasActivas: ReservaCalendarioDTO[] }>(
        `/api/v1/tramites/alquileres/calendario?tipoTramiteCodigo=${encodeURIComponent(data?.tipoTramiteCodigo ?? "")}`
      );
      return res.data;
    },
  });

  const invalidar = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["disponibilidad-expediente", expedienteId] }),
      queryClient.invalidateQueries({ queryKey: ["inventario-operativo"] }),
      queryClient.invalidateQueries({ queryKey: ["inventario-kardex"] }),
      queryClient.invalidateQueries({ queryKey: ["calendario-alquileres"] }),
      queryClient.invalidateQueries({ queryKey: ["expediente"] }),
    ]);
  };

  const horariosSecMutation = useMutation({
    mutationFn: async () => {
      const res = await apiClient.post(
        `/api/v1/tramites/expedientes/${encodeURIComponent(expedienteId)}/horarios-academicos`,
        { sinCruceAcademico: sinCruceSec, observacion: obsHorariosSec.trim() }
      );
      return res.data as { mensaje?: string };
    },
    onSuccess: async (resp) => {
      setObsHorariosSec("");
      setMensaje({ tipo: "ok", texto: resp.mensaje || "Verificación de horarios académicos registrada." });
      await invalidar();
    },
    onError: (err) => setMensaje({ tipo: "err", texto: extraerMensaje(err, "No se pudo registrar la verificación de horarios académicos.") }),
  });

  const abrirEditorDocucore = (tipoCodigo: string) => {
    const qs = new URLSearchParams({ expedienteId, tipoCodigo });
    if (data?.codigoExpediente) qs.set("cut", data.codigoExpediente);
    navigate(`/documentos/editor?${qs.toString()}`);
  };

  const decisionMutation = useMutation({
    mutationFn: async () => {
      const payload: Record<string, unknown> = { estado: estadoDecision };
      if (varianteCodigo.trim()) payload.varianteCodigo = varianteCodigo.trim();
      if (cantidadConfirmada.trim()) payload.cantidadConfirmada = Number(cantidadConfirmada);
      if (pesoConfirmadoKg.trim()) payload.pesoConfirmadoKg = Number(pesoConfirmadoKg);
      if (recursoCodigo.trim()) payload.recursoCodigo = recursoCodigo.trim();
      if (fechaReservada.trim()) payload.fechaReservada = fechaReservada.trim();
      if (horaInicio.trim()) payload.horaInicio = horaInicio.trim();
      if (horaFin.trim()) payload.horaFin = horaFin.trim();
      if (cantidadEquipos.trim() && data?.tipoTramiteCodigo === "SUZ26-017") {
        payload.cantidadEquipos = Number(cantidadEquipos);
      }
      if (motivoDecision.trim()) {
        if (estadoDecision === "NO_DISPONIBLE") payload.motivoRechazo = motivoDecision.trim();
        else payload.condicionesOferta = motivoDecision.trim();
      }
      const res = await apiClient.post(
        `/api/v1/tramites/expedientes/${encodeURIComponent(expedienteId)}/disponibilidad`,
        payload
      );
      return res.data as { mensaje?: string };
    },
    onSuccess: async (resp) => {
      setMensaje({ tipo: "ok", texto: resp.mensaje || "Disponibilidad registrada correctamente." });
      await invalidar();
    },
    onError: (err) => setMensaje({ tipo: "err", texto: extraerMensaje(err, "No se pudo registrar la disponibilidad.") }),
  });

  const movMutation = useMutation({
    mutationFn: async () => {
      const res = await apiClient.post(`/api/v1/tramites/inventario/movimientos`, {
        productoId: prodMovId,
        tipoMovimiento: tipoMov,
        cantidad: Number(cantMov),
        justificacion: justMov.trim(),
      });
      return res.data;
    },
    onSuccess: async () => {
      setCantMov("");
      setJustMov("");
      setMensaje({ tipo: "ok", texto: "Movimiento de inventario registrado con trazabilidad." });
      await invalidar();
    },
    onError: (err) => setMensaje({ tipo: "err", texto: extraerMensaje(err, "No se pudo registrar el movimiento.") }),
  });

  const respuestaCiudadanoMutation = useMutation({
    mutationFn: async (decision: "ACEPTAR" | "RECHAZAR") => {
      const res = await apiClient.post(
        `/api/v1/tramites/expedientes/${encodeURIComponent(expedienteId)}/disponibilidad/respuesta-parcial`,
        { decision, observacion: obsCiudadano.trim() || undefined }
      );
      return res.data as { mensaje?: string };
    },
    onSuccess: async (resp) => {
      setMensaje({ tipo: "ok", texto: resp.mensaje || "Respuesta registrada correctamente." });
      await invalidar();
    },
    onError: (err) => setMensaje({ tipo: "err", texto: extraerMensaje(err, "No se pudo registrar su respuesta.") }),
  });

  const contratoMutation = useMutation({
    mutationFn: async () => {
      const fechaIni = data?.fecha_solicitada || new Date().toISOString().slice(0, 10);
      const res = await apiClient.post(
        `/api/v1/tramites/expedientes/${encodeURIComponent(expedienteId)}/contrato-alquiler`,
        {
          fechaInicio: fechaIni,
          condicionesEspeciales: motivoDecision.trim() || "Contrato en borrador sujeto a suscripción institucional.",
        }
      );
      return res.data;
    },
    onSuccess: async () => {
      setMensaje({ tipo: "ok", texto: "Borrador de Contrato de Alquiler registrado (pendiente de firma formal)." });
      await invalidar();
    },
    onError: (err) => setMensaje({ tipo: "err", texto: extraerMensaje(err, "No se pudo registrar el contrato.") }),
  });

  const entregaMutation = useMutation({
    mutationFn: async (tipoEvento: "AUTORIZACION_ENTREGA" | "ENTREGA_REALIZADA" | "DEVOLUCION_RECURSO" | "CONFORMIDAD_CIERRE") => {
      const res = await apiClient.post(
        `/api/v1/tramites/expedientes/${encodeURIComponent(expedienteId)}/entrega-devolucion`,
        { tipoEvento, observaciones: obsEntrega.trim() || undefined }
      );
      return res.data;
    },
    onSuccess: async () => {
      setObsEntrega("");
      setMensaje({ tipo: "ok", texto: "Actuación de entrega/devolución registrada correctamente." });
      await invalidar();
    },
    onError: (err) => setMensaje({ tipo: "err", texto: extraerMensaje(err, "No se pudo registrar la actuación.") }),
  });

  if (isLoading || !data || !data.aplicaDisponibilidad) {
    return null;
  }

  const esVenta = data.tipo_operacion === "VENTA_BIEN";
  const pagoVerificado = data.pagoEstado === "VERIFICADO";
  const tieneOfertaPendiente =
    data.estado_disponibilidad === "PARCIAL_PENDIENTE_ACEPTACION" &&
    data.ofertaParcialActual?.estado === "PENDIENTE_RESPUESTA";

  return (
    <section
      aria-label="Verificación de disponibilidad, reserva y entrega"
      className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            {esVenta ? "Verificación de Stock, Reserva y Entrega" : "Disponibilidad de Recurso, Reserva y Alquiler"}
          </h2>
          <p className="text-xs text-slate-500">
            Área responsable: <strong>{data.area_nombre} ({data.area_codigo})</strong> · Recurso: <strong>{data.producto_nombre || data.recurso_solicitado}</strong>
          </p>
        </div>
        <span className="rounded-full border border-slate-300 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-800">
          Estado: {data.estado_disponibilidad}
        </span>
      </div>

      {mensaje && (
        <div
          className={`rounded-lg border px-3.5 py-2.5 text-xs font-medium ${
            mensaje.tipo === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-rose-200 bg-rose-50 text-rose-900"
          }`}
        >
          {mensaje.texto}
        </div>
      )}

      {/* Resumen estructurado */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 text-xs">
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
          <span className="block text-[10px] font-semibold uppercase text-slate-500">Solicitado</span>
          <span className="mt-0.5 block font-bold text-slate-900">
            {data.cantidad_solicitada ?? 1} ({data.unidad_cobro || "UNIDAD"})
            {data.variante_tarifaria ? ` · ${data.variante_tarifaria}` : ""}
          </span>
        </div>
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
          <span className="block text-[10px] font-semibold uppercase text-slate-500">Confirmado / Liquidado</span>
          <span className="mt-0.5 block font-bold text-slate-900">
            {data.importe_liquidado
              ? `S/ ${data.importe_liquidado} (${data.cantidad_confirmada ?? 1} x S/ ${data.precio_unitario_confirmado ?? "—"})`
              : "Pendiente de confirmación"}
          </span>
        </div>
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
          <span className="block text-[10px] font-semibold uppercase text-slate-500">Reserva Activa</span>
          <span className="mt-0.5 block font-bold text-slate-900">
            {data.reservaActiva
              ? `${data.reservaActiva.estado}${data.reservaActiva.recurso_codigo ? ` (${data.reservaActiva.recurso_codigo})` : ""}`
              : "Sin reserva"}
          </span>
        </div>
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
          <span className="block text-[10px] font-semibold uppercase text-slate-500">Pago en Tesorería</span>
          <span className="mt-0.5 block font-bold text-slate-900">
            {pagoVerificado
              ? "VERIFICADO"
              : data.pagoEstado
                ? `${data.pagoEstado}${data.ordenPagoCodigo ? ` (${data.ordenPagoCodigo})` : ""}`
                : "No habilitado / Pendiente"}
          </span>
        </div>
      </div>

      {/* Aceptación / Rechazo ciudadano (externo o usuario interno titular) de disponibilidad parcial */}
      {tieneOfertaPendiente && (data.esTitularSolicitud || esCiudadano) && data.ofertaParcialActual && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-3 text-xs">
          <h3 className="font-bold text-amber-950 uppercase tracking-wider">
            Propuesta de Disponibilidad Parcial — Requiere su Confirmación
          </h3>
          <p className="text-amber-900">
            El área competente ofrece <strong>{data.ofertaParcialActual.cantidad_ofrecida} ({data.ofertaParcialActual.unidad_cobro})</strong>{" "}
            a <strong>S/ {data.ofertaParcialActual.precio_unitario_ofrecido}</strong> (Total: <strong>S/ {data.ofertaParcialActual.importe_total_ofrecido}</strong>).{" "}
            {data.ofertaParcialActual.condiciones}
          </p>
          <p className="text-[11px] text-amber-800">
            Su FUT original no se modifica. La orden de pago solo se habilitará si acepta expresamente esta propuesta.
          </p>
          <input
            type="text"
            value={obsCiudadano}
            onChange={(e) => setObsCiudadano(e.target.value)}
            placeholder="Observación opcional..."
            className="w-full rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs"
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={respuestaCiudadanoMutation.isPending}
              onClick={() => respuestaCiudadanoMutation.mutate("ACEPTAR")}
              className="rounded-lg bg-emerald-700 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-800 cursor-pointer"
            >
              Aceptar oferta parcial y reservar
            </button>
            <button
              type="button"
              disabled={respuestaCiudadanoMutation.isPending}
              onClick={() => respuestaCiudadanoMutation.mutate("RECHAZAR")}
              className="rounded-lg border border-rose-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 cursor-pointer"
            >
              Rechazar oferta
            </button>
          </div>
        </div>
      )}

      {/* Verificación de Horarios Académicos por Secretaría Académica (Aulas, Auditorio, Laboratorios) */}
      {!esVenta && data.requiereVerificacionHorariosSec && (
        <div className="rounded-xl border border-sky-200 bg-sky-50/50 p-4 space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-bold uppercase tracking-wider text-sky-950">
              Verificación de Horarios Académicos (Secretaría Académica)
            </h3>
            <span className={`rounded-full px-2.5 py-0.5 font-bold ${data.horarios_sec_verificados ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-900"}`}>
              {data.horarios_sec_verificados ? "VERIFICADO SIN CRUCE (SEC)" : "PENDIENTE VERIFICACIÓN SEC"}
            </span>
          </div>
          {data.horarios_sec_observacion && (
            <p className="text-sky-900">
              <strong>Último dictamen SEC:</strong> {data.horarios_sec_observacion}
            </p>
          )}
          {esSec && (
            <div className="space-y-2 pt-1">
              <label className="flex items-center gap-2 font-medium text-slate-800">
                <input
                  type="checkbox"
                  checked={sinCruceSec}
                  onChange={(e) => setSinCruceSec(e.target.checked)}
                />
                Confirmar que el horario solicitado NO cruza con clases ni evaluaciones programadas
              </label>
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={obsHorariosSec}
                  onChange={(e) => setObsHorariosSec(e.target.value)}
                  placeholder="Sustento de verificación de horarios académicos (mín. 5 caracteres)..."
                  className="flex-1 min-w-[220px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                />
                <button
                  type="button"
                  disabled={horariosSecMutation.isPending || obsHorariosSec.trim().length < 5}
                  onClick={() => horariosSecMutation.mutate()}
                  className="rounded-lg bg-sky-700 px-3.5 py-1.5 font-bold text-white hover:bg-sky-800 disabled:opacity-50 cursor-pointer"
                >
                  Registrar verificación SEC
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Panel de decisión exclusivo para el área competente */}
      {esAreaCompetente && !pagoVerificado && (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-bold uppercase tracking-wider text-indigo-950">
              Evaluación de Disponibilidad — {data.area_codigo}
            </h3>
            {esVenta ? (
              <button
                type="button"
                onClick={() => setMostrarInventario((v) => !v)}
                className="rounded-lg border border-indigo-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-indigo-800 hover:bg-indigo-50 cursor-pointer"
              >
                {mostrarInventario ? "Ocultar Inventario y Kardex" : "Ver / Registrar Stock del Área"}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setMostrarCalendario((v) => !v)}
                className="rounded-lg border border-indigo-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-indigo-800 hover:bg-indigo-50 cursor-pointer"
              >
                {mostrarCalendario ? "Ocultar Calendario de Reservas" : `Ver Calendario y Recursos (${calData?.reservasActivas?.length ?? 0} reservas activas)`}
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <label className="block font-semibold text-slate-700">
              Decisión
              <select
                value={estadoDecision}
                onChange={(e) => setEstadoDecision(e.target.value as "DISPONIBLE" | "PARCIAL" | "NO_DISPONIBLE")}
                className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="DISPONIBLE">DISPONIBLE (Reservar y habilitar pago)</option>
                {esVenta && <option value="PARCIAL">PARCIAL (Emitir oferta sujeta a aceptación ciudadana)</option>}
                <option value="NO_DISPONIBLE">NO_DISPONIBLE (Sin stock / horario ocupado)</option>
              </select>
            </label>

            {data.variantesTarifarias && data.variantesTarifarias.length > 0 && (
              <label className="block font-semibold text-slate-700">
                Variante tarifaria TUPA
                <select
                  value={varianteCodigo}
                  onChange={(e) => setVarianteCodigo(e.target.value)}
                  className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="">Seleccione variante autorizada</option>
                  {data.variantesTarifarias.map((v) => (
                    <option key={v.codigo} value={v.codigo}>
                      {v.etiqueta}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {esVenta && (
              <label className="block font-semibold text-slate-700">
                {data.unidad_cobro === "KILOGRAMO" ? "Peso real confirmado (kg)" : "Cantidad confirmada / ofrecida"}
                <input
                  type="number"
                  step="any"
                  min="0.01"
                  value={data.unidad_cobro === "KILOGRAMO" ? pesoConfirmadoKg : cantidadConfirmada}
                  onChange={(e) =>
                    data.unidad_cobro === "KILOGRAMO"
                      ? setPesoConfirmadoKg(e.target.value)
                      : setCantidadConfirmada(e.target.value)
                  }
                  placeholder={String(data.cantidad_solicitada ?? 1)}
                  className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
              </label>
            )}

            {!esVenta && calData && (
              <label className="block font-semibold text-slate-700">
                Recurso individual
                <select
                  value={recursoCodigo}
                  onChange={(e) => setRecursoCodigo(e.target.value)}
                  className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="">Automático según disponibilidad</option>
                  {calData.recursos.map((r) => (
                    <option key={r.recurso_id} value={r.codigo}>
                      {r.codigo} — {r.nombre} (S/ {r.tarifa_unitaria})
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          {!esVenta && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <label className="block font-semibold text-slate-700">
                Fecha reserva
                <input
                  type="date"
                  value={fechaReservada}
                  onChange={(e) => setFechaReservada(e.target.value)}
                  className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
              </label>
              <label className="block font-semibold text-slate-700">
                Hora inicio
                <input
                  type="time"
                  value={horaInicio}
                  onChange={(e) => setHoraInicio(e.target.value)}
                  className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
              </label>
              <label className="block font-semibold text-slate-700">
                Hora fin
                <input
                  type="time"
                  value={horaFin}
                  onChange={(e) => setHoraFin(e.target.value)}
                  className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
              </label>
              {data.tipoTramiteCodigo === "SUZ26-017" && (
                <label className="block font-semibold text-slate-700">
                  Cantidad de equipos (horas × equipos × S/ 20.00)
                  <input
                    type="number"
                    min="1"
                    max="200"
                    step="1"
                    value={cantidadEquipos}
                    onChange={(e) => setCantidadEquipos(e.target.value)}
                    placeholder="1"
                    className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </label>
              )}
            </div>
          )}

          <input
            type="text"
            value={motivoDecision}
            onChange={(e) => setMotivoDecision(e.target.value)}
            placeholder="Condiciones, sustento o motivo de rechazo..."
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
          />

          <button
            type="button"
            disabled={decisionMutation.isPending}
            onClick={() => decisionMutation.mutate()}
            className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-bold text-white hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
          >
            {decisionMutation.isPending ? "Guardando..." : "Registrar decisión de disponibilidad"}
          </button>
        </div>
      )}

      {/* Inventario ligero del área */}
      {esAreaCompetente && esVenta && mostrarInventario && invData && (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3 text-xs">
          <h3 className="font-bold uppercase tracking-wider text-slate-700">Inventario del Área ({data.area_codigo})</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-1.5 pr-2">Producto / Variante</th>
                  <th className="py-1.5 pr-2">Unidad</th>
                  <th className="py-1.5 pr-2">Existente</th>
                  <th className="py-1.5 pr-2">Reservado</th>
                  <th className="py-1.5 pr-2">Disponible</th>
                  <th className="py-1.5">Tarifa TUPA</th>
                </tr>
              </thead>
              <tbody>
                {invData.productos.map((p) => (
                  <tr key={p.producto_id} className="border-b border-slate-100">
                    <td className="py-1.5 pr-2 font-medium text-slate-900">{p.nombre} ({p.variante_codigo})</td>
                    <td className="py-1.5 pr-2">{p.unidad_medida}</td>
                    <td className="py-1.5 pr-2">{p.cantidad_existente}</td>
                    <td className="py-1.5 pr-2">{p.cantidad_reservada}</td>
                    <td className="py-1.5 pr-2 font-bold text-emerald-700">{p.cantidad_disponible}</td>
                    <td className="py-1.5">S/ {p.precio_unitario_tupa}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-2 pt-2 border-t border-slate-200">
            <select
              value={prodMovId}
              onChange={(e) => setProdMovId(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
            >
              <option value="">Producto para movimiento...</option>
              {invData.productos.map((p) => (
                <option key={p.producto_id} value={p.producto_id}>
                  {p.nombre} ({p.variante_codigo})
                </option>
              ))}
            </select>
            <select
              value={tipoMov}
              onChange={(e) => setTipoMov(e.target.value as "INGRESO" | "SALIDA" | "AJUSTE_POSITIVO" | "AJUSTE_NEGATIVO")}
              className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
            >
              <option value="INGRESO">INGRESO</option>
              <option value="SALIDA">SALIDA</option>
              <option value="AJUSTE_POSITIVO">AJUSTE (+)</option>
              <option value="AJUSTE_NEGATIVO">AJUSTE (-)</option>
            </select>
            <input
              type="number"
              step="any"
              min="0.01"
              value={cantMov}
              onChange={(e) => setCantMov(e.target.value)}
              placeholder="Cantidad"
              className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
            />
            <input
              type="text"
              value={justMov}
              onChange={(e) => setJustMov(e.target.value)}
              placeholder="Justificación del movimiento..."
              className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
            />
          </div>
          <button
            type="button"
            disabled={movMutation.isPending || !prodMovId || !cantMov || justMov.trim().length < 5}
            onClick={() => movMutation.mutate()}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
          >
            Registrar movimiento de inventario
          </button>

          {kardexData && kardexData.movimientos.length > 0 && (
            <div className="pt-3 border-t border-slate-200 space-y-1.5">
              <h4 className="font-bold uppercase tracking-wider text-slate-600 text-[11px]">Últimos movimientos de Kardex</h4>
              <div className="max-h-40 overflow-y-auto space-y-1">
                {kardexData.movimientos.map((m) => (
                  <div key={m.movimiento_id} className="flex flex-wrap justify-between gap-2 rounded bg-white px-2.5 py-1.5 border border-slate-200 text-[11px]">
                    <span>
                      <strong>{m.tipo_movimiento}</strong> · {m.producto_nombre} ({m.variante_codigo}): <strong>{m.cantidad}</strong>
                      {m.codigo_expediente ? ` · ${m.codigo_expediente}` : ""} — {m.justificacion}
                    </span>
                    <span className="text-slate-500">
                      Exist: {m.saldo_existente_despues} · Res: {m.saldo_reservado_despues}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Calendario de reservas activas y catálogo de recursos alquilables */}
      {(esAreaCompetente || esSec) && !esVenta && mostrarCalendario && calData && (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3 text-xs">
          <h3 className="font-bold uppercase tracking-wider text-slate-700">
            Recursos Individuales y Calendario de Reservas Activas
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-1.5 pr-2">Código / Recurso</th>
                  <th className="py-1.5 pr-2">Unidad / Tarifa</th>
                  <th className="py-1.5 pr-2">Horarios SEC</th>
                  <th className="py-1.5">Origen del registro</th>
                </tr>
              </thead>
              <tbody>
                {calData.recursos.map((r) => (
                  <tr key={r.recurso_id} className="border-b border-slate-100">
                    <td className="py-1.5 pr-2 font-medium text-slate-900">{r.codigo} — {r.nombre}</td>
                    <td className="py-1.5 pr-2">{r.unidad_cobro_tipo} · S/ {r.tarifa_unitaria}</td>
                    <td className="py-1.5 pr-2">{r.requiere_verificacion_horarios_sec ? "Requerida" : "No aplica"}</td>
                    <td className="py-1.5">
                      <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${r.origen_registro === "INSTITUCIONAL_CONFIRMADO" ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-900"}`}>
                        {r.origen_registro === "INSTITUCIONAL_CONFIRMADO" ? "CONFIRMADO" : "CATÁLOGO BASE / PRUEBA"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {calData.reservasActivas.length > 0 ? (
            <div className="space-y-1 pt-2 border-t border-slate-200">
              <h4 className="font-bold uppercase tracking-wider text-slate-600 text-[11px]">Horarios y fechas ocupadas</h4>
              {calData.reservasActivas.map((rv) => (
                <div key={rv.reserva_id} className="flex flex-wrap justify-between gap-2 rounded bg-white px-2.5 py-1.5 border border-slate-200 text-[11px]">
                  <span>
                    <strong>{rv.recurso_codigo}</strong> · {rv.fecha_inicio || "Sin fecha"} {rv.hora_inicio ? `(${rv.hora_inicio.slice(0, 5)}–${(rv.hora_fin || "").slice(0, 5)})` : ""} · {rv.codigo_expediente}
                  </span>
                  <span className="font-semibold text-indigo-800">{rv.estado}</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-[11px] text-slate-500">No existen reservas activas que bloqueen este recurso actualmente.</p>
          )}
        </div>
      )}

      {/* Contrato formal para SUZ26-011 y SUZ26-015 + Entrega / Devolución */}
      {esAreaCompetente && (data.requiereContrato || pagoVerificado) && (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3 text-xs">
          <h3 className="font-bold uppercase tracking-wider text-slate-700">
            {esVenta ? "Autorización y Registro de Entrega" : "Contrato, Autorización, Uso y Devolución"}
          </h3>

          {data.requiereContrato && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white p-3">
              <div>
                <span className="font-semibold text-slate-800">Contrato de Alquiler: </span>
                {data.contratoAlquiler ? (
                  <span className="font-mono font-bold text-blue-800">
                    {data.contratoAlquiler.numero_contrato} ({data.contratoAlquiler.estado})
                  </span>
                ) : (
                  <span className="text-amber-700">Pendiente de generación (requerido antes de uso)</span>
                )}
              </div>
              {!data.contratoAlquiler && (
                <button
                  type="button"
                  disabled={contratoMutation.isPending}
                  onClick={() => contratoMutation.mutate()}
                  className="rounded-lg border border-blue-300 bg-white px-3 py-1 text-xs font-semibold text-blue-800 hover:bg-blue-50 cursor-pointer"
                >
                  Generar borrador de contrato
                </button>
              )}
            </div>
          )}

          {pagoVerificado && (
            <div className="space-y-2">
              <input
                type="text"
                value={obsEntrega}
                onChange={(e) => setObsEntrega(e.target.value)}
                placeholder="Observaciones de entrega, estado del recurso o cierre..."
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={entregaMutation.isPending}
                  onClick={() => entregaMutation.mutate("AUTORIZACION_ENTREGA")}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
                >
                  Autorizar entrega / uso
                </button>
                <button
                  type="button"
                  disabled={entregaMutation.isPending}
                  onClick={() => entregaMutation.mutate("ENTREGA_REALIZADA")}
                  className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-800 cursor-pointer"
                >
                  Registrar entrega realizada
                </button>
                {!esVenta && (
                  <button
                    type="button"
                    disabled={entregaMutation.isPending}
                    onClick={() => entregaMutation.mutate("DEVOLUCION_RECURSO")}
                    className="rounded-lg border border-indigo-300 bg-white px-3 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-50 cursor-pointer"
                  >
                    Registrar devolución del recurso
                  </button>
                )}
                <button
                  type="button"
                  disabled={entregaMutation.isPending}
                  onClick={() => entregaMutation.mutate("CONFORMIDAD_CIERRE")}
                  className="rounded-lg border border-slate-400 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 hover:bg-slate-100 cursor-pointer"
                >
                  Conformidad de cierre
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200">
                <span className="text-[11px] font-semibold text-slate-600">Emitir documento institucional (DocuCore):</span>
                {esVenta ? (
                  <button
                    type="button"
                    onClick={() => abrirEditorDocucore("PAPELETA_ENTREGA")}
                    className="rounded-lg border border-blue-300 bg-blue-50 px-2.5 py-1 text-[11px] font-bold text-blue-800 hover:bg-blue-100 cursor-pointer"
                  >
                    Emitir Papeleta de Entrega
                  </button>
                ) : (
                  <>
                    {data.requiereContrato ? (
                      <button
                        type="button"
                        onClick={() => abrirEditorDocucore("CONTRATO_ALQUILER")}
                        className="rounded-lg border border-blue-300 bg-blue-50 px-2.5 py-1 text-[11px] font-bold text-blue-800 hover:bg-blue-100 cursor-pointer"
                      >
                        Emitir Contrato de Alquiler
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => abrirEditorDocucore("AUTORIZACION_ALQUILER")}
                        className="rounded-lg border border-blue-300 bg-blue-50 px-2.5 py-1 text-[11px] font-bold text-blue-800 hover:bg-blue-100 cursor-pointer"
                      >
                        Emitir Autorización de Alquiler
                      </button>
                    )}
                  </>
                )}
                <button
                  type="button"
                  onClick={() => abrirEditorDocucore("ACTA_CIERRE_ARCHIVO")}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  Emitir Acta de Cierre
                </button>
              </div>
            </div>
          )}

          {data.entregasYDevoluciones && data.entregasYDevoluciones.length > 0 && (
            <ul className="space-y-1 pt-2 border-t border-slate-200 text-[11px] text-slate-700">
              {data.entregasYDevoluciones.map((ev) => (
                <li key={ev.entrega_id}>
                  <strong>{ev.tipo_evento}</strong> — {new Date(ev.creado_en).toLocaleString("es-PE")}
                  {ev.observaciones ? ` · ${ev.observaciones}` : ""}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
