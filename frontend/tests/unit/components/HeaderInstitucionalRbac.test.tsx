import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import HeaderInstitucional from "@/components/HeaderInstitucional";
import { useAuthStore, type UsuarioPerfil } from "@/stores/authStore";

function montarHeader(usuario: UsuarioPerfil) {
  useAuthStore.setState({
    accessToken: "token-prueba",
    isAuthenticated: true,
    sesionVerificada: true,
    usuario,
  });
  return render(
    <MemoryRouter initialEntries={["/expedientes"]}>
      <HeaderInstitucional />
    </MemoryRouter>,
  );
}

afterEach(() => {
  useAuthStore.setState({
    accessToken: null,
    refreshToken: null,
    isAuthenticated: false,
    sesionVerificada: false,
    usuario: null,
  });
});

describe("HeaderInstitucional — Visibilidad estricta según permisos RBAC", () => {
  it("SECRETARIO no ve Ventanilla, Firma Digital, Reportes, Administración ni Tesorería aunque tenga permisos auxiliares", () => {
    montarHeader({
      id: "sec-1",
      nombreCompleto: "Secretario Académico",
      correo: "operador.demo@iestp-suiza.edu.pe",
      rol: "SECRETARIO",
      roles: ["SECRETARIO"],
      permisos: [
        { codigo: "EXPEDIENTE_REGISTRAR", ambito: "GLOBAL", areaId: null },
        { codigo: "EXPEDIENTE_RESOLVER", ambito: "GLOBAL", areaId: null },
        { codigo: "FIRMA_FIRMAR", ambito: "AREA", areaId: "sec" },
        { codigo: "TESORERIA_LEER", ambito: "GLOBAL", areaId: null },
      ],
    });

    expect(screen.getByRole("button", { name: "Documentos" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Resoluciones" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Expedientes" })).toBeInTheDocument();

    expect(screen.queryByRole("button", { name: "Ventanilla" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Firma Digital" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reportes" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Administración" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tesorería" })).not.toBeInTheDocument();
  });

  it("MESA_PARTES ve Ventanilla, Documentos y Expedientes, y no ve Resoluciones ni Firma Digital", () => {
    montarHeader({
      id: "mp-1",
      nombreCompleto: "Ventanilla Mesa de Partes",
      correo: "ventanilla.demo@iestp-suiza.edu.pe",
      rol: "MESA_PARTES",
      roles: ["MESA_PARTES"],
      permisos: [
        { codigo: "EXPEDIENTE_REGISTRAR", ambito: "GLOBAL", areaId: null },
        { codigo: "EXPEDIENTE_LEER", ambito: "GLOBAL", areaId: null },
      ],
    });

    expect(screen.getByRole("button", { name: "Ventanilla" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Documentos" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Expedientes" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Resoluciones" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Firma Digital" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Administración" })).not.toBeInTheDocument();
  });

  it("DIRECTOR ve Firma Digital, Documentos, Expedientes y Supervisión, y Reportes solo si tiene REPORTE_LEER global", () => {
    const { unmount } = montarHeader({
      id: "dir-1",
      nombreCompleto: "Director General",
      correo: "director@iestp-suiza.edu.pe",
      rol: "DIRECTOR",
      roles: ["DIRECTOR"],
      permisos: [{ codigo: "FIRMA_FIRMAR", ambito: "GLOBAL", areaId: null }],
    });

    expect(screen.getByRole("button", { name: "Firma Digital" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Documentos" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Expedientes" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Supervisión" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reportes" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ventanilla" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Resoluciones" })).not.toBeInTheDocument();

    unmount();

    montarHeader({
      id: "dir-2",
      nombreCompleto: "Director General",
      correo: "director@iestp-suiza.edu.pe",
      rol: "DIRECTOR",
      roles: ["DIRECTOR"],
      permisos: [
        { codigo: "FIRMA_FIRMAR", ambito: "GLOBAL", areaId: null },
        { codigo: "REPORTE_LEER", ambito: "GLOBAL", areaId: null },
      ],
    });
    expect(screen.getByRole("button", { name: "Reportes" })).toBeInTheDocument();
  });

  it("TESORERO ve únicamente Tesorería en la barra institucional", () => {
    montarHeader({
      id: "tes-1",
      nombreCompleto: "Tesorero Institucional",
      correo: "tesorero@iestp-suiza.edu.pe",
      rol: "TESORERO",
      roles: ["TESORERO"],
      permisos: [{ codigo: "TESORERIA_LEER", ambito: "GLOBAL", areaId: null }],
    });

    expect(screen.getByRole("button", { name: "Tesorería" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ventanilla" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Documentos" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Expedientes" })).not.toBeInTheDocument();
  });

  it("ADMINISTRADOR con ADMIN_USUARIOS global ve Administración y Documentos, sin Ventanilla ni Expedientes", () => {
    montarHeader({
      id: "adm-1",
      nombreCompleto: "Administrador Sistema",
      correo: "admin@iestp-suiza.edu.pe",
      rol: "ADMINISTRADOR",
      roles: ["ADMINISTRADOR"],
      permisos: [
        { codigo: "ADMIN_USUARIOS", ambito: "GLOBAL", areaId: null },
        { codigo: "REPORTE_LEER", ambito: "GLOBAL", areaId: null },
      ],
    });

    expect(screen.getByRole("button", { name: "Administración" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Documentos" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reportes" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ventanilla" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Expedientes" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Firma Digital" })).not.toBeInTheDocument();
  });
});
