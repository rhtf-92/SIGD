import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import RolesPermisosPage from "../../../src/pages/administracion/RolesPermisosPage";
import { useAuthStore } from "../../../src/stores/authStore";
import * as rbacAdminService from "../../../src/services/rbacAdminService";
import * as adminUsuariosService from "../../../src/services/adminUsuariosService";

vi.mock("../../../src/services/rbacAdminService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/services/rbacAdminService")>();
  return {
    ...actual,
    listarOrganigramaDetallado: vi.fn(),
    listarPerfilesDetalle: vi.fn(),
    listarCatalogoPermisos: vi.fn(),
    listarCargosOrganizacion: vi.fn(),
    listarResponsabilidadesTemporalesOrg: vi.fn(),
    listarAuditoriaRbac: vi.fn(),
    listarUsuariosDePerfil: vi.fn(),
    duplicarPerfilOperativo: vi.fn(),
    ejecutarComparacionPermisosExplicita: vi.fn(),
  };
});

vi.mock("../../../src/services/adminUsuariosService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/services/adminUsuariosService")>();
  return {
    ...actual,
    listarUsuarios: vi.fn(),
  };
});

const UNIDADES_MOCK: rbacAdminService.UnidadOrganicaDetalleItem[] = [
  {
    areaId: "a0000000-0000-0000-0000-000000000002",
    codigo: "DIR",
    nombre: "Dirección General",
    tipoUnidad: "DIRECCION",
    areaPadreId: null,
    areaPadreCodigo: null,
    areaPadreNombre: null,
    path: "DIR",
    nivel: 1,
    vigente: true,
    cargosJefatura: [{ cargoCodigo: "DIRECTOR", cargoNombre: "Director General", titularNombre: "Director Lab", idUsuario: "u-dir" }],
    personalAsignado: [{ idAsignacion: "ap-1", idUsuario: "u-dir", nombreCompleto: "Director Lab", cargoCodigo: "DIRECTOR", cargoNombre: "Director General", vigenteDesde: "2026-01-01", vigenteHasta: null }],
    perfilesVigentes: [{ idAsignacionPerfil: "pf-1", idUsuario: "u-dir", usuarioNombre: "Director Lab", perfilCodigo: "DIRECTOR_GENERAL", perfilNombre: "Director General", scope: "INSTITUCIONAL", vigenteDesde: "2026-01-01", vigenteHasta: null }],
    encargaturasActivas: [],
    competenciasDocumentales: {
      siglaDocumental: "DG-IESTP",
      siglaAprobadaOficial: true,
      facultadesDespacho: [{ usuarioId: "u-dir", nombreCompleto: "Director Lab", cargoNombre: "Director General", tipoResolucion: "DIRECTORAL", vigente: true }],
      politicasActivasCount: 1,
    },
  },
  {
    areaId: "a0000000-0000-0000-0000-000000000008",
    codigo: "COORD_DSI",
    nombre: "Coordinación DSI",
    tipoUnidad: "COORDINACION",
    areaPadreId: "a0000000-0000-0000-0000-000000000002",
    areaPadreCodigo: "DIR",
    areaPadreNombre: "Dirección General",
    path: "DIR.COORD_DSI",
    nivel: 2,
    vigente: true,
    cargosJefatura: [],
    personalAsignado: [],
    perfilesVigentes: [],
    encargaturasActivas: [],
    competenciasDocumentales: {
      siglaDocumental: "DSI",
      siglaAprobadaOficial: true,
      facultadesDespacho: [],
      politicasActivasCount: 0,
    },
  },
];

const PERMISOS_MOCK: rbacAdminService.PermisoCatalogoItem[] = [
  {
    permisoId: "1",
    codigo: "EXPEDIENTE_VER",
    nombre: "Ver expedientes",
    ambito: "AREA",
    categoriaBd: "EXPEDIENTES",
    categoriaUi: "Expedientes",
    estadoCatalogo: "ACTIVO",
    codigoReemplazo: null,
    esPrivilegioCritico: false,
    restringidoEnArbol: false,
    esHeredadoCompatibilidad: false,
    motivoRestriccion: null,
    descripcion: "Permite ver expedientes.",
  },
  {
    permisoId: "2",
    codigo: "EXPEDIENTE_LEER",
    nombre: "Leer expediente (legacy)",
    ambito: "AREA",
    categoriaBd: "EXPEDIENTES",
    categoriaUi: "Expedientes",
    estadoCatalogo: "COMPATIBILIDAD",
    codigoReemplazo: "EXPEDIENTE_VER",
    esPrivilegioCritico: false,
    restringidoEnArbol: true,
    esHeredadoCompatibilidad: true,
    motivoRestriccion: "Heredado COMPATIBILIDAD.",
    descripcion: "Alias legacy.",
  },
  {
    permisoId: "3",
    codigo: "DOCUMENTO_REDACTAR",
    nombre: "Redactar documentos",
    ambito: "AREA",
    categoriaBd: "DOCUCORE",
    categoriaUi: "Documentos",
    estadoCatalogo: "ACTIVO",
    codigoReemplazo: null,
    esPrivilegioCritico: false,
    restringidoEnArbol: false,
    esHeredadoCompatibilidad: false,
    motivoRestriccion: null,
    descripcion: "Redacción DocuCore.",
  },
  {
    permisoId: "4",
    codigo: "DOCUMENTO_FIRMAR",
    nombre: "Firmar documentos",
    ambito: "AREA",
    categoriaBd: "DOCUCORE",
    categoriaUi: "Firma",
    estadoCatalogo: "ACTIVO",
    codigoReemplazo: null,
    esPrivilegioCritico: true,
    restringidoEnArbol: true,
    esHeredadoCompatibilidad: false,
    motivoRestriccion: "Privilegio crítico de firma digital.",
    descripcion: "Firma PAdES.",
  },
  {
    permisoId: "5",
    codigo: "PAGO_VER",
    nombre: "Ver pagos",
    ambito: "AREA",
    categoriaBd: "TESORERIA",
    categoriaUi: "Tesorería",
    estadoCatalogo: "ACTIVO",
    codigoReemplazo: null,
    esPrivilegioCritico: false,
    restringidoEnArbol: false,
    esHeredadoCompatibilidad: false,
    motivoRestriccion: null,
    descripcion: "Consulta tesorería.",
  },
  {
    permisoId: "6",
    codigo: "AUDITORIA_VER",
    nombre: "Ver auditoría",
    ambito: "INSTITUCIONAL",
    categoriaBd: "AUDITORIA",
    categoriaUi: "Auditoría",
    estadoCatalogo: "ACTIVO",
    codigoReemplazo: null,
    esPrivilegioCritico: false,
    restringidoEnArbol: false,
    esHeredadoCompatibilidad: false,
    motivoRestriccion: null,
    descripcion: "Consulta bitácora.",
  },
  {
    permisoId: "7",
    codigo: "PERFIL_ADMINISTRAR",
    nombre: "Administrar perfiles",
    ambito: "GLOBAL",
    categoriaBd: "ADMINISTRACION",
    categoriaUi: "Administración",
    estadoCatalogo: "ACTIVO",
    codigoReemplazo: null,
    esPrivilegioCritico: true,
    restringidoEnArbol: true,
    esHeredadoCompatibilidad: false,
    motivoRestriccion: "Privilegio crítico de gobierno.",
    descripcion: "Gobierno RBAC.",
  },
  {
    permisoId: "8",
    codigo: "PORTAL_SOLICITUD_CREAR",
    nombre: "Crear solicitud ciudadana",
    ambito: "PROPIO",
    categoriaBd: "PORTAL_CIUDADANO",
    categoriaUi: "Portal ciudadano",
    estadoCatalogo: "ACTIVO",
    codigoReemplazo: null,
    esPrivilegioCritico: false,
    restringidoEnArbol: false,
    esHeredadoCompatibilidad: false,
    motivoRestriccion: null,
    descripcion: "Portal externo.",
  },
];

const PERFILES_MOCK: rbacAdminService.PerfilOperativoItem[] = [
  {
    perfilId: 4,
    codigo: "GESTOR_AREA_ACADEMICA",
    nombre: "Gestor de Área Académica",
    descripcion: "Atiende expedientes de su coordinación.",
    vigente: true,
    categoriaFuncional: "OPERATIVO",
    soloLectura: false,
    esAdministracionTecnica: false,
    esSistema: true,
    creadoEn: "2026-01-01T00:00:00Z",
    permisos: ["EXPEDIENTE_VER", "DOCUMENTO_REDACTAR"],
    usuariosActivosCount: 1,
  },
];

describe("RolesPermisosPage (RBAC-03)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({
      usuario: {
        id: "admin-lab-1",
        nombreCompleto: "Admin Técnico Lab",
        correo: "admin_tech@sigd-lab.local",
        rol: "ADMINISTRADOR",
        perfiles: ["ADMINISTRADOR_SIGD"],
      },
      isAuthenticated: true,
      accessToken: "fake-token",
    });

    vi.mocked(rbacAdminService.listarOrganigramaDetallado).mockResolvedValue(UNIDADES_MOCK);
    vi.mocked(rbacAdminService.listarPerfilesDetalle).mockResolvedValue(PERFILES_MOCK);
    vi.mocked(rbacAdminService.listarCatalogoPermisos).mockResolvedValue(PERMISOS_MOCK);
    vi.mocked(rbacAdminService.listarCargosOrganizacion).mockResolvedValue([]);
    vi.mocked(rbacAdminService.listarResponsabilidadesTemporalesOrg).mockResolvedValue([]);
    vi.mocked(rbacAdminService.listarAuditoriaRbac).mockResolvedValue([]);
    vi.mocked(rbacAdminService.listarUsuariosDePerfil).mockResolvedValue([]);
    vi.mocked(adminUsuariosService.listarUsuarios).mockResolvedValue([
      {
        id: "u-esp",
        dni: "40000003",
        nombre: "Especialista Lab",
        correo: "esp@sigd-lab.local",
        sede: "Principal",
        area: "Coordinación DSI",
        cargo: "Especialista",
        rol: "ESPECIALISTA",
        estado: "Activo",
        ultimoAcceso: "2026-11-23",
      },
    ]);
  });

  it("1. Renderiza árbol institucional buscable sin disparar el comparador RBAC automáticamente", async () => {
    render(
      <MemoryRouter>
        <RolesPermisosPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getAllByText("Dirección General").length).toBeGreaterThan(0);
    });

    expect(screen.getByText("Coordinación DSI")).toBeInTheDocument();
    expect(rbacAdminService.ejecutarComparacionPermisosExplicita).not.toHaveBeenCalled();

    const searchInput = screen.getByLabelText("Buscar unidad en árbol organizacional");
    fireEvent.change(searchInput, { target: { value: "COORD_DSI" } });
    expect(screen.getByText("Coordinación DSI")).toBeInTheDocument();
  });

  it("2. Muestra los perfiles operativos, las 7 categorías UI de permisos y permite comparación solo bajo clic explícito", async () => {
    vi.mocked(rbacAdminService.ejecutarComparacionPermisosExplicita).mockResolvedValue({
      accion: "EXPEDIENTE_VER",
      contextoOperacion: "INSTITUCIONAL",
      recursoTipo: null,
      areaId: null,
      decisionNueva: { autorizado: true, perfilAplicado: "GESTOR_AREA_ACADEMICA", scopeAplicado: "AREA" },
      decisionAntigua: { autorizado: true, perfilAplicado: "RBAC_BRIDGE:ESPECIALISTA", scopeAplicado: "AREA" },
      hayDiscrepancia: false,
      resumenDiscrepanciaSinPii: "SIN_DISCREPANCIA · accion=EXPEDIENTE_VER",
    });

    render(
      <MemoryRouter>
        <RolesPermisosPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getAllByText("Dirección General").length).toBeGreaterThan(0);
    });

    fireEvent.click(screen.getByRole("button", { name: /Árbol de Permisos/i }));
    await waitFor(() => {
      expect(screen.getByText(/Árbol Maestro de Permisos por Categoría/i)).toBeInTheDocument();
    });

    expect(screen.getByText(/Heredado · COMPATIBILIDAD/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Restringido \(Crítico\)/i).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: /Auditoría y Comparador/i }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Ejecutar comparación RBAC/i })).toBeInTheDocument();
    });

    expect(rbacAdminService.ejecutarComparacionPermisosExplicita).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Usuario a comparar"), { target: { value: "u-esp" } });
    fireEvent.click(screen.getByRole("button", { name: /Ejecutar comparación RBAC/i }));

    await waitFor(() => {
      expect(rbacAdminService.ejecutarComparacionPermisosExplicita).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByText(/GESTOR_AREA_ACADEMICA/i)).toBeInTheDocument();
  });

  it("3. En modo AUDITOR_INSTITUCIONAL mantiene la consola en solo lectura sin botones de edición", async () => {
    useAuthStore.setState({
      usuario: {
        id: "aud-lab-1",
        nombreCompleto: "Auditor Lab",
        correo: "auditor@sigd-lab.local",
        rol: "ESPECIALISTA",
        perfiles: ["AUDITOR_INSTITUCIONAL"],
      },
      isAuthenticated: true,
      accessToken: "fake-token",
    });

    render(
      <MemoryRouter>
        <RolesPermisosPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText(/Modo inspección de solo lectura/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Perfiles Operativos/i }));
    expect(screen.queryByRole("button", { name: /Nuevo perfil/i })).not.toBeInTheDocument();
  });
});
