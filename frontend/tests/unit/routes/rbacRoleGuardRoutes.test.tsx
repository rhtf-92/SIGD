import { render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AppRouter from "../../../src/routes/AppRouter";
import { useAuthStore } from "../../../src/stores/authStore";

vi.mock("../../../src/pages/HomePage", () => ({ default: () => <p>Inicio público</p> }));
vi.mock("../../../src/pages/LoginPage", () => ({ default: () => <p>Login requerido</p> }));
vi.mock("../../../src/pages/AccesoDenegadoPage", () => ({ default: () => <p>Acceso denegado</p> }));
vi.mock("../../../src/pages/expedientes/BandejaExpedientesPage", () => ({ default: () => <p>Bandeja expedientes</p> }));
vi.mock("../../../src/pages/expedientes/ExpedienteDetallePage", () => ({ default: () => <p>Detalle expediente</p> }));
vi.mock("../../../src/pages/flujos/ProyectorResolucionesPage", () => ({ default: () => <p>Proyector resoluciones</p> }));
vi.mock("../../../src/pages/flujos/PasarelaFirmaPage", () => ({ default: () => <p>Pasarela firma digital</p> }));
vi.mock("../../../src/pages/tramite/VentanillaPresencialPage", () => ({ default: () => <p>Ventanilla presencial</p> }));
vi.mock("../../../src/pages/casilla/CasillaElectronicaPage", () => ({ default: () => <p>Casilla electrónica</p> }));
vi.mock("../../../src/pages/administracion/AdministracionPage", () => ({ default: () => <p>Panel administracion</p> }));
vi.mock("../../../src/pages/tesoreria/TesoreriaPage", () => ({ default: () => <p>Panel Tesorería</p> }));
vi.mock("../../../src/pages/flujos/WorkflowAcademicoPage", () => ({ default: () => <p>Workflow titulación</p> }));
vi.mock("../../../src/pages/flujos/FlujoValidezLegalPage", () => ({ default: () => <p>Flujo validez legal</p> }));
vi.mock("../../../src/pages/flujos/VisorCvdPage", () => ({ default: () => <p>Visor CVD interno</p> }));
vi.mock("../../../src/pages/tramite/MisExpedientesPage", () => ({ default: () => <p>Mis expedientes</p> }));
vi.mock("../../../src/pages/tramite/ConsultaPublicaPage", () => ({ default: () => <p>Consulta pública</p> }));
vi.mock("../../../src/pages/validador/ValidadorPublicoCvdPage", () => ({ default: () => <p>Validador público CVD</p> }));

function Ubicacion() {
  const location = useLocation();
  return <p data-testid="ruta-actual">{location.pathname}</p>;
}

function montar(ruta: string) {
  return render(
    <MemoryRouter initialEntries={[ruta]}>
      <AppRouter />
      <Ubicacion />
    </MemoryRouter>,
  );
}

function sesion(rol: string, permisos: Array<{ codigo: string; ambito: string; areaId: string | null }> = []) {
  localStorage.setItem("sigd_token", "jwt-de-prueba");
  localStorage.setItem("sigd_rol", rol);
  localStorage.setItem("sigd_roles", JSON.stringify([rol]));
  localStorage.removeItem("sigd_capacidad");
  localStorage.setItem("sigd_facultades", JSON.stringify(permisos));
  useAuthStore.setState({
    accessToken: "jwt-de-prueba",
    refreshToken: "ref-de-prueba",
    isAuthenticated: true,
    usuario: {
      id: "usr-unit-test",
      nombreCompleto: `Usuario ${rol}`,
      correo: `${rol.toLowerCase()}@iestp.edu.pe`,
      rol,
      roles: [rol],
      permisos: permisos as any,
    },
  });
}

function sesionCapacidad(
  capacidad: string,
  permisos: Array<{ codigo: string; ambito: string; areaId: string | null }> = [
    { codigo: "EXPEDIENTE_LEER", ambito: "GLOBAL", areaId: null },
    { codigo: "EXPEDIENTE_RECEPCIONAR", ambito: "AREA", areaId: "area-test-uuid" },
    { codigo: "EXPEDIENTE_DERIVAR", ambito: "AREA", areaId: "area-test-uuid" },
    { codigo: "EXPEDIENTE_ADJUNTAR", ambito: "AREA", areaId: "area-test-uuid" },
  ]
) {
  localStorage.setItem("sigd_token", "jwt-de-prueba");
  localStorage.setItem("sigd_capacidad", capacidad);
  localStorage.setItem("sigd_roles", "[]");
  localStorage.removeItem("sigd_rol");
  localStorage.setItem("sigd_facultades", JSON.stringify(permisos));
  useAuthStore.setState({
    accessToken: "jwt-de-prueba",
    refreshToken: "ref-de-prueba",
    isAuthenticated: true,
    usuario: {
      id: "usr-unit-test-capacidad",
      nombreCompleto: `Personal de Apoyo (${capacidad})`,
      correo: "apoyo@iestp.edu.pe",
      rol: "",
      roles: [],
      capacidadActiva: capacidad,
      capacidades: [capacidad],
      permisos: permisos as any,
      contextoActivo: {
        idAsignacion: "asig-cap-test",
        tipo: "CAPACIDAD",
        codigo: capacidad,
        nombre: "Apoyo de Área",
        areaId: "area-test-uuid",
        areaNombre: "Desarrollo de Sistemas",
        permisos: permisos as any,
        vigenteDesde: "2026-01-01T00:00:00Z",
        vigenteHasta: null,
        activo: true,
      },
    },
  });
}

describe("Matriz de Guardias de Rutas y Autorización por Rol (ENT-M05-01 / AppRouter)", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    useAuthStore.setState({ accessToken: null, refreshToken: null, usuario: null, isAuthenticated: false });
  });

  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    useAuthStore.setState({ accessToken: null, refreshToken: null, usuario: null, isAuthenticated: false });
  });

  describe("Usuarios no autenticados", () => {
    it.each([
      ["/expedientes", "Login requerido"],
      ["/flujos/proyector-resoluciones", "Login requerido"],
      ["/flujo-validez-legal/firma", "Login requerido"],
      ["/tramite/ventanilla-presencial", "Login requerido"],
      ["/administracion", "Login requerido"],
    ])("redirige %s a /login", (ruta, textoEsperado) => {
      montar(ruta);
      expect(screen.getByText(textoEsperado)).toBeInTheDocument();
      expect(screen.getByTestId("ruta-actual")).toHaveTextContent(/^\/login$/);
    });
  });

  describe("Rol CIUDADANO", () => {
    it("es rechazado de /casilla sin vínculo institucional verificado (IMP-01A.4)", () => {
      sesion("CIUDADANO");
      montar("/casilla");
      expect(screen.getByText("Acceso denegado")).toBeInTheDocument();
      expect(screen.getByTestId("ruta-actual")).toHaveTextContent(/^\/acceso-denegado$/);
    });

    it.each([
      "/expedientes",
      "/flujos/proyector-resoluciones",
      "/flujo-validez-legal/firma",
      "/tramite/ventanilla-presencial",
      "/administracion",
    ])("deniega acceso a %s y redirige a /acceso-denegado", (ruta) => {
      sesion("CIUDADANO");
      montar(ruta);
      expect(screen.getByText("Acceso denegado")).toBeInTheDocument();
      expect(screen.getByTestId("ruta-actual")).toHaveTextContent(/^\/acceso-denegado$/);
    });
  });

  describe("Acceso a M10 Tesorería", () => {
    it.each(["TESORERO", "CIUDADANO"])("permite la ruta autorizada a %s", (rol) => {
      sesion(rol);
      montar("/tesoreria");
      expect(screen.getByText("Panel Tesorería")).toBeInTheDocument();
    });

    it.each(["MESA_PARTES", "ADMINISTRADOR", "SUPER_ADMIN"])("deniega el acceso operativo a %s en M10", (rol) => {
      sesion(rol, [{ codigo: "ADMIN_USUARIOS", ambito: "GLOBAL", areaId: null }]);
      montar("/tesoreria");
      expect(screen.getByText("Acceso denegado")).toBeInTheDocument();
    });
  });

  describe("Rol MESA_PARTES", () => {
    it("accede a ventanilla presencial y bandeja de expedientes", () => {
      sesion("MESA_PARTES");
      montar("/tramite/ventanilla-presencial");
      expect(screen.getByText("Ventanilla presencial")).toBeInTheDocument();

      montar("/expedientes");
      expect(screen.getByText("Bandeja expedientes")).toBeInTheDocument();
    });

    it.each([
      "/flujos/proyector-resoluciones",
      "/flujo-validez-legal/firma",
      "/administracion",
    ])("deniega acceso a %s", (ruta) => {
      sesion("MESA_PARTES");
      montar(ruta);
      expect(screen.getByText("Acceso denegado")).toBeInTheDocument();
    });
  });

  describe("Rol SECRETARIO", () => {
    it("accede a proyector de resoluciones y bandeja", () => {
      sesion("SECRETARIO");
      montar("/flujos/proyector-resoluciones");
      expect(screen.getByText("Proyector resoluciones")).toBeInTheDocument();

      montar("/expedientes");
      expect(screen.getByText("Bandeja expedientes")).toBeInTheDocument();
    });

    it.each([
      "/flujo-validez-legal/firma",
      "/tramite/ventanilla-presencial",
      "/administracion",
    ])("deniega firma, ventanilla y administración a SECRETARIO", (ruta) => {
      sesion("SECRETARIO");
      montar(ruta);
      expect(screen.getByText("Acceso denegado")).toBeInTheDocument();
    });
  });

  describe("Rol ESPECIALISTA (Descontinuado)", () => {
    it.each([
      "/flujos/proyector-resoluciones",
      "/expedientes",
      "/flujo-validez-legal/firma",
      "/tramite/ventanilla-presencial",
      "/administracion",
    ])("deniega acceso a %s a rol descontinuado ESPECIALISTA", (ruta) => {
      sesion("ESPECIALISTA");
      montar(ruta);
      expect(screen.getByText("Acceso denegado")).toBeInTheDocument();
    });
  });

  describe("Rol JEFE_UNIDAD_ACADEMICA", () => {
    it("accede a proyector de resoluciones y bandeja", () => {
      sesion("JEFE_UNIDAD_ACADEMICA");
      montar("/flujos/proyector-resoluciones");
      expect(screen.getByText("Proyector resoluciones")).toBeInTheDocument();

      montar("/expedientes");
      expect(screen.getByText("Bandeja expedientes")).toBeInTheDocument();
    });
  });

  describe("Rol DIRECTOR", () => {
    it("accede a pasarela de firma, proyector y bandeja", () => {
      sesion("DIRECTOR", [{ codigo: "FIRMA_FIRMAR", ambito: "GLOBAL", areaId: null }]);
      montar("/flujo-validez-legal/firma");
      expect(screen.getByText("Pasarela firma digital")).toBeInTheDocument();

      montar("/flujos/proyector-resoluciones");
      expect(screen.getByText("Proyector resoluciones")).toBeInTheDocument();

      montar("/expedientes");
      expect(screen.getByText("Bandeja expedientes")).toBeInTheDocument();
    });

    it("deniega administración institucional a DIRECTOR sin ADMIN_USUARIOS", () => {
      sesion("DIRECTOR", [{ codigo: "FIRMA_FIRMAR", ambito: "GLOBAL", areaId: null }]);
      montar("/administracion");
      expect(screen.getByText("Acceso denegado")).toBeInTheDocument();
    });
  });

  describe("Rol ADMINISTRADOR", () => {
    it("accede a administración con permiso ADMIN_USUARIOS GLOBAL", () => {
      sesion("ADMINISTRADOR", [{ codigo: "ADMIN_USUARIOS", ambito: "GLOBAL", areaId: null }]);
      montar("/administracion");
      expect(screen.getByText("Panel administracion")).toBeInTheDocument();
    });

    it.each([
      "/tramite/ventanilla-presencial",
      "/ventanilla",
      "/flujos/proyector-resoluciones",
      "/flujo-validez-legal/firma",
      "/flujo-validez-legal",
      "/flujo-validez-legal/visor-cvd",
      "/flujos/titulacion",
      "/expedientes",
      "/tesoreria",
      "/mis-expedientes",
    ])("retira acceso a ADMINISTRADOR en ruta operativa %s", (ruta) => {
      sesion("ADMINISTRADOR", [{ codigo: "ADMIN_USUARIOS", ambito: "GLOBAL", areaId: null }]);
      montar(ruta);
      expect(screen.getByText("Acceso denegado")).toBeInTheDocument();
    });
  });

  describe("Bloqueo explícito de flujos protegidos y anti-tampering de localStorage", () => {
    it.each([
      "/flujos/titulacion",
      "/flujo-validez-legal",
      "/flujo-validez-legal/visor-cvd",
      "/mis-expedientes",
    ])("rechaza acceso sin sesión en %s", (ruta) => {
      montar(ruta);
      expect(screen.getByText("Login requerido")).toBeInTheDocument();
    });

    it.each([
      "/flujos/titulacion",
      "/flujo-validez-legal",
      "/flujo-validez-legal/visor-cvd",
    ])("rechaza a CIUDADANO en flujo interno %s", (ruta) => {
      sesion("CIUDADANO");
      montar(ruta);
      expect(screen.getByText("Acceso denegado")).toBeInTheDocument();
    });

    it("rechaza escalación manipulada en localStorage sin sesión verificada por /auth/me", () => {
      localStorage.setItem("sigd_token", "jwt-ciudadano");
      localStorage.setItem("sigd_rol", "ADMINISTRADOR");
      localStorage.setItem("sigd_roles", JSON.stringify(["ADMINISTRADOR", "DIRECTOR"]));
      localStorage.setItem("sigd_facultades", JSON.stringify([{ codigo: "ADMIN_USUARIOS", ambito: "GLOBAL", areaId: null }]));
      montar("/administracion");
      expect(screen.queryByText("Panel administracion")).not.toBeInTheDocument();
      expect(screen.getByText("Login requerido")).toBeInTheDocument();
    });

    it("mantiene públicas únicamente las rutas ciudadanas de consulta pública y validador público de CVD", () => {
      montar("/consulta");
      expect(screen.getByText("Consulta pública")).toBeInTheDocument();
      montar("/validador-cvd");
      expect(screen.getByText("Validador público CVD")).toBeInTheDocument();
    });
  });

  describe("Capacidad Operativa Delegada GESTOR_APOYO_AREA (Secretaría de Apoyo)", () => {
    it("accede a bandeja de expedientes (/expedientes) mediante requiredCapacidades", () => {
      sesionCapacidad("GESTOR_APOYO_AREA");
      montar("/expedientes");
      expect(screen.getByText("Bandeja expedientes")).toBeInTheDocument();
      expect(screen.getByTestId("ruta-actual")).toHaveTextContent(/^\/expedientes$/);
    });

    it("accede al detalle de expediente (/expedientes/:id) mediante requiredCapacidades", () => {
      sesionCapacidad("GESTOR_APOYO_AREA");
      montar("/expedientes/exp-123-uuid");
      expect(screen.getByText("Detalle expediente")).toBeInTheDocument();
    });

    it.each([
      "/administracion",
      "/flujos/proyector-resoluciones",
      "/flujo-validez-legal/firma",
      "/tramite/ventanilla-presencial",
      "/expedientes/supervision",
      "/expedientes/mis-evaluaciones",
    ])("deniega acceso a ruta exclusiva institucional %s y redirige a /acceso-denegado", (ruta) => {
      sesionCapacidad("GESTOR_APOYO_AREA");
      montar(ruta);
      expect(screen.getByText("Acceso denegado")).toBeInTheDocument();
      expect(screen.getByTestId("ruta-actual")).toHaveTextContent(/^\/acceso-denegado$/);
    });
  });
});
