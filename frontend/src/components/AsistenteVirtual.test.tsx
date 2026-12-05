import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AsistenteVirtual } from "./AsistenteVirtual";
import { tupaApi, type TupaTramite } from "../services/tupaApi";
import { useAuthStore, type RolSistema } from "../stores/authStore";

function RutaActual() {
  const location = useLocation();
  return <output data-testid="ruta-actual">{location.pathname}{location.search}</output>;
}

function autenticarComo(rol: RolSistema, nombreCompleto = "Usuario Prueba") {
  useAuthStore.setState({
    accessToken: "token-prueba",
    refreshToken: "refresh-prueba",
    isAuthenticated: true,
    usuario: {
      id: `user-${rol.toLowerCase()}`,
      nombreCompleto,
      correo: `${rol.toLowerCase()}@iestpsuiza.edu.pe`,
      rol,
    },
  });
}

function renderAsistente(rutaInicial = "/") {
  return render(
    <MemoryRouter initialEntries={[rutaInicial]}>
      <AsistenteVirtual />
      <RutaActual />
    </MemoryRouter>,
  );
}

describe("AsistenteVirtual", () => {
  beforeEach(() => {
    useAuthStore.setState({
      accessToken: null,
      refreshToken: null,
      usuario: null,
      isAuthenticated: false,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("muestra un botón flotante con icono en lugar del texto '¿Necesitas ayuda?'", () => {
    renderAsistente("/");

    expect(screen.queryByText("¿Necesitas ayuda?")).not.toBeInTheDocument();
    const boton = screen.getByRole("button", { name: /Abrir asistente virtual/i });
    expect(boton).toHaveClass("sigd-assistant-trigger");
    expect(boton.querySelector("svg")).not.toBeNull();
  });

  it("adapta saludo, accesos y restricciones RBAC para usuario anónimo", async () => {
    renderAsistente("/");

    fireEvent.click(screen.getByRole("button", { name: /Abrir asistente virtual/i }));

    expect(screen.getByTestId("assistant-role-badge")).toHaveTextContent("Visitante");
    expect(screen.getByRole("button", { name: "Ver TUPA vigente" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mesa de Partes Virtual" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Firma con DNIe" })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Consulta al Asistente/i), {
      target: { value: "¿Cómo firmo con DNIe y veo auditoría?" },
    });
    fireEvent.submit(screen.getByRole("button", { name: "Enviar" }).closest("form")!);

    await waitFor(() => {
      expect(screen.getByText(/uso interno para autoridades y especialistas/i)).toBeInTheDocument();
    });
    expect(screen.queryByRole("button", { name: /Abrir Firma con DNIe/i })).not.toBeInTheDocument();
  });

  it("se adapta al rol MESA_PARTES con accesos a ventanilla y sin caja de tesorería", () => {
    autenticarComo("MESA_PARTES", "Lucía Pérez");
    renderAsistente("/");

    fireEvent.click(screen.getByRole("button", { name: /Abrir asistente virtual/i }));

    expect(screen.getByTestId("assistant-role-badge")).toHaveTextContent("Mesa de Partes");
    expect(screen.getByText(/Hola, Lucía\./)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ventanilla Presencial" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Atención ciudadana" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Caja y Tesorería" })).not.toBeInTheDocument();
  });

  it("se adapta al rol TESORERO con accesos exclusivos a Caja y Configuración de Tesorería", async () => {
    autenticarComo("TESORERO", "Marcos Ruiz");
    renderAsistente("/");

    fireEvent.click(screen.getByRole("button", { name: /Abrir asistente virtual/i }));

    expect(screen.getByTestId("assistant-role-badge")).toHaveTextContent("Tesorero");
    expect(screen.getByText(/Hola, Marcos\./)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Caja y Pagos" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Configurar Tesorería" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Caja y Pagos" }));
    expect(screen.getByTestId("ruta-actual")).toHaveTextContent("/administracion/tesoreria/caja");
  });

  it("se adapta al rol DIRECTOR y orienta sobre firma con DNIe", async () => {
    autenticarComo("DIRECTOR", "Carlos Mendoza");
    renderAsistente("/expedientes");

    fireEvent.click(screen.getByRole("button", { name: /Abrir asistente virtual/i }));

    expect(screen.getByTestId("assistant-role-badge")).toHaveTextContent("Dirección General");
    expect(screen.getByTestId("assistant-context-tip")).toHaveTextContent(/Estás en Expedientes/i);
    expect(screen.getByRole("button", { name: "Reportes y Dashboard" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "¿Cómo firmo resoluciones con DNIe?" }));

    await waitFor(() => {
      expect(screen.getByText(/iniciar-agente-dnie\.bat/i)).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: /Abrir Firma con DNIe/i })).toBeInTheDocument();
  });

  it("se adapta al rol ADMINISTRADOR y permite navegar a usuarios", () => {
    autenticarComo("ADMINISTRADOR", "Rosa Torres");
    renderAsistente("/");

    fireEvent.click(screen.getByRole("button", { name: /Abrir asistente virtual/i }));

    expect(screen.getByTestId("assistant-role-badge")).toHaveTextContent("Administrador SIGD");
    expect(screen.getByRole("button", { name: "Panel Admin" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Usuarios" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Gestión TUPA" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Usuarios" }));
    expect(screen.getByTestId("ruta-actual")).toHaveTextContent("/administracion/usuarios");
  });

  it("consulta trámites del TUPA, muestra detalle y cierra con Escape", async () => {
    const tramiteEjemplo: TupaTramite = {
      tramite_version_id: "tv-1",
      codigo: "TUPA-01",
      denominacion: "Certificado de Estudios",
      rubro: "Académico",
      descripcion: "Emisión oficial",
      derecho_monto: 25,
      derecho_porcentaje_uit: null,
      derecho_texto: null,
      cuenta_pago: null,
      plazo_texto: "5 días hábiles",
      plazo_dias_habiles: 5,
      calificacion: "Evaluación previa",
      silencio_administrativo: "Negativo",
      unidad_recibe: "Mesa de Partes",
      autoridad_resuelve: "Secretaría Académica",
      recursos: null,
      base_legal: null,
      observaciones: null,
      requisitos: [{ requisito_id: "req-1", orden: 1, texto: "Recibo de pago" }],
    };

    vi.spyOn(tupaApi, "listarVigente").mockResolvedValue({
      tramites: [tramiteEjemplo],
      total: 1,
      pagina: 1,
      porPagina: 10,
      rubros: ["Académico"],
    });
    vi.spyOn(tupaApi, "detalle").mockResolvedValue(tramiteEjemplo);

    renderAsistente("/");
    fireEvent.click(screen.getByRole("button", { name: /Abrir asistente virtual/i }));

    fireEvent.click(screen.getByRole("button", { name: "¿Cuánto cuesta un certificado de estudios?" }));

    await waitFor(() => {
      expect(screen.getByText(/Certificado de Estudios/)).toBeInTheDocument();
    });
    expect(screen.getByText("S/ 25.00")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Certificado de Estudios/ }));

    await waitFor(() => {
      expect(screen.getByRole("link", { name: "Ver ficha completa" })).toHaveAttribute(
        "href",
        "/tupa?codigo=TUPA-01",
      );
    });

    fireEvent.click(screen.getByRole("button", { name: "Reiniciar conversación" }));
    expect(screen.queryByRole("link", { name: "Ver ficha completa" })).not.toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
