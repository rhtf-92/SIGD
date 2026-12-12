import { Navigate, Route, Routes } from "react-router-dom";

import AccesoDenegadoPage from "../pages/AccesoDenegadoPage";
import HomePage from "../pages/HomePage";

import DashboardEjecutivoPage from "../pages/DashboardEjecutivoPage";
import FlujoValidezLegalPage from "../pages/flujos/FlujoValidezLegalPage";
import PasarelaFirmaPage from "../pages/flujos/PasarelaFirmaPage";
import VisorCvdPage from "../pages/flujos/VisorCvdPage";
import WorkflowAcademicoPage from "../pages/flujos/WorkflowAcademicoPage";
import ValidadorPublicoCvdPage from "../pages/validador/ValidadorPublicoCvdPage";
import LoginPage from "../pages/LoginPage";
import CasillaLoginPage from "../pages/casilla/CasillaLoginPage";
import CasillaElectronicaPage from "../pages/casilla/CasillaElectronicaPage";
import RegistroCiudadanoPage from "../pages/registro/RegistroCiudadanoPage";
import ActivarCuentaPage from "../pages/registro/ActivarCuentaPage";
import BandejaExpedientesPage from "../pages/expedientes/BandejaExpedientesPage";
import BandejaDocentePage from "../pages/expedientes/BandejaDocentePage";
import SupervisionAreaPage from "../pages/expedientes/SupervisionAreaPage";
import ExpedienteDetallePage from "../pages/expedientes/ExpedienteDetallePage";
import VentanillaPresencialPage from "../pages/tramite/VentanillaPresencialPage";
import TramitePage from "../pages/tramite/TramitePage";
import CatalogoTupaPublicoPage from "../pages/tramite/CatalogoTupaPublicoPage";
import ConsultaPublicaPage from "../pages/tramite/ConsultaPublicaPage";
import ProyectorResolucionesPage from "../pages/flujos/ProyectorResolucionesPage";
import EditorDocumentalPage from "../pages/docucore/EditorDocumentalPage";
import DocumentosInstitucionalesPage from "../pages/docucore/DocumentosInstitucionalesPage";
import AdminRoutes from "./AdminRoutes";
import ProtectedRoute from "./ProtectedRoute";
import TesoreriaPage from '../pages/tesoreria/TesoreriaPage';
import MisExpedientesPage from '../pages/tramite/MisExpedientesPage';
import ValidacionVinculosPage from '../pages/administracion/ValidacionVinculosPage';

export default function AppRouter() {
  return (
    <Routes>
      <Route path="/" element={<HomePage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/acceso-denegado" element={<AccesoDenegadoPage />} />

      {/* Consulta pública ciudadana (acceso libre) */}
      <Route path="/tupa" element={<CatalogoTupaPublicoPage />} />
      <Route path="/consulta" element={<ConsultaPublicaPage />} />
      <Route path="/consulta/:cut" element={<ConsultaPublicaPage />} />
      <Route path="/tramites/consulta-publica" element={<ConsultaPublicaPage />} />
      <Route path="/tramites/consulta-publica/:cut" element={<ConsultaPublicaPage />} />
      <Route path="/tramites/mis-expedientes" element={<Navigate to="/mis-expedientes" replace />} />

      {/* Casilla electrónica ciudadana / interno validado */}
      <Route path="/casilla/login" element={<CasillaLoginPage />} />
      <Route
        path="/casilla"
        element={
          <ProtectedRoute allowCasillaPortal redirectTo="/casilla/login">
            <CasillaElectronicaPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/casilla-electronica"
        element={<Navigate to="/casilla" replace />}
      />

      {/* Registro ciudadano público y activación (incluye postulantes como ciudadanos externos) */}
      <Route path="/registro" element={<RegistroCiudadanoPage />} />
      <Route path="/activar-cuenta" element={<ActivarCuentaPage />} />
      <Route path="/mis-expedientes" element={<ProtectedRoute allowPersonalPortal><MisExpedientesPage /></ProtectedRoute>} />
      <Route
        path="/tesoreria"
        element={
          <ProtectedRoute
            requiredRoles={["TESORERO", "CIUDADANO", "ESTUDIANTE", "DOCENTE"]}
            requiredPermissions={[
              "TESORERIA_LEER",
              "TESORERIA_PAGO_REGISTRAR",
              "TESORERIA_PAGO_VERIFICAR",
              "TESORERIA_REPORTES",
              "TESORERIA_TARIFA_PROPONER",
              "TESORERIA_TARIFA_VALIDAR",
              "TESORERIA_DEVOLUCION_EVALUAR",
              "TESORERIA_DEVOLUCION_APROBAR",
              "TESORERIA_DEVOLUCION_EJECUTAR",
            ]}
            allowWhenPersonalContext
          >
            <TesoreriaPage />
          </ProtectedRoute>
        }
      />

      {/* Mesa de partes virtual pública */}
      <Route path="/tramite" element={<TramitePage />} />
      <Route
        path="/tramite/mesa-partes-virtual"
        element={<TramitePage />}
      />
      <Route
        path="/tramite/mesa-partes"
        element={<Navigate to="/tramite/mesa-partes-virtual" replace />}
      />
      <Route
        path="/mesa-partes"
        element={<TramitePage />}
      />

      {/* Ventanilla presencial (restringido a MESA_PARTES o roles con facultad de registro/recepción) */}
      <Route
        path="/tramite/ventanilla-presencial"
        element={
          <ProtectedRoute requiredRoles={["MESA_PARTES"]} requiredPermissions={["EXPEDIENTE_REGISTRAR", "EXPEDIENTE_RECEPCIONAR"]}>
            <VentanillaPresencialPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/ventanilla"
        element={
          <ProtectedRoute requiredRoles={["MESA_PARTES"]} requiredPermissions={["EXPEDIENTE_REGISTRAR", "EXPEDIENTE_RECEPCIONAR"]}>
            <VentanillaPresencialPage />
          </ProtectedRoute>
        }
      />

      {/* Flujos documentales y de validez legal protegidos */}
      <Route
        path="/flujo-validez-legal"
        element={
          <ProtectedRoute
            requiredRoles={[
              "DIRECTOR",
              "JEFE_UNIDAD_ACADEMICA",
              "COORDINADOR_AREA",
              "SECRETARIO",
              "DOCENTE",
            ]}
          >
            <FlujoValidezLegalPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/flujos/titulacion"
        element={
          <ProtectedRoute
            requiredRoles={[
              "SECRETARIO",
              "COORDINADOR_AREA",
              "JEFE_UNIDAD_ACADEMICA",
              "DIRECTOR",
              "DOCENTE",
            ]}
          >
            <WorkflowAcademicoPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/flujos/proyector-resoluciones"
        element={
          <ProtectedRoute
            requiredRoles={["SECRETARIO", "COORDINADOR_AREA", "JEFE_UNIDAD_ACADEMICA", "DIRECTOR"]}
            requiredPermissions={["EXPEDIENTE_RESOLVER"]}
          >
            <ProyectorResolucionesPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/documentos"
        element={
          <ProtectedRoute
            requiredRoles={[
              "ADMINISTRADOR",
              "SUPER_ADMIN",
              "SECRETARIO",
              "COORDINADOR_AREA",
              "JEFE_UNIDAD_ACADEMICA",
              "DIRECTOR",
              "MESA_PARTES",
            ]}
            requiredPermissions={["EXPEDIENTE_LEER", "EXPEDIENTE_RESOLVER", "FIRMA_FIRMAR", "ADMIN_SISTEMA"]}
          >
            <DocumentosInstitucionalesPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/documentos/editor"
        element={
          <ProtectedRoute
            requiredRoles={[
              "SECRETARIO",
              "COORDINADOR_AREA",
              "JEFE_UNIDAD_ACADEMICA",
              "DIRECTOR",
              "MESA_PARTES",
            ]}
            requiredPermissions={["EXPEDIENTE_RESOLVER", "FIRMA_FIRMAR"]}
          >
            <EditorDocumentalPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/flujo-validez-legal/firma"
        element={
          <ProtectedRoute requiredRoles={["DIRECTOR"]} requiredPermissions={["FIRMA_FIRMAR"]}>
            <PasarelaFirmaPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/flujo-validez-legal/visor-cvd"
        element={
          <ProtectedRoute
            requiredRoles={[
              "DIRECTOR",
              "JEFE_UNIDAD_ACADEMICA",
              "COORDINADOR_AREA",
              "SECRETARIO",
            ]}
          >
            <VisorCvdPage />
          </ProtectedRoute>
        }
      />

      {/* Validador CVD público (acceso libre conforme a normativa) */}
      <Route path="/validador-cvd" element={<ValidadorPublicoCvdPage />} />
      <Route path="/validador-cvd/:cvd" element={<ValidadorPublicoCvdPage />} />

      {/* Hub de Administración (protegido por módulo Administración) */}
      <Route
        path="/validacion-vinculos"
        element={
          <ProtectedRoute
            requiredCapacidades={[
              "VALIDADOR_VINCULOS_ACADEMICOS",
              "VALIDADOR_VINCULOS_LABORALES",
              "VALIDADOR_VINCULOS_DIRECTIVOS",
            ]}
          >
            <ValidacionVinculosPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/administracion"
        element={
          <ProtectedRoute
            requiredModule="Administración"
            requiredAction="ver"
          />
        }
      >
        {AdminRoutes()}
      </Route>
      <Route
        path="/admin"
        element={<Navigate to="/administracion" replace />}
      />

      {/* Bandeja y detalle de expedientes (RutaDoc — restringido a personal institucional operativo) */}
      <Route path="/bandeja" element={<Navigate to="/expedientes" replace />} />
      <Route
        path="/expedientes/mis-evaluaciones"
        element={
          <ProtectedRoute requiredRoles={["DOCENTE"]}>
            <BandejaDocentePage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/expedientes/supervision"
        element={
          <ProtectedRoute requiredRoles={[
            "COORDINADOR_AREA",
            "JEFE_UNIDAD_ACADEMICA",
            "DIRECTOR"
          ]}>
            <SupervisionAreaPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/expedientes"
        element={
          <ProtectedRoute
            requiredRoles={[
              "DIRECTOR",
              "JEFE_UNIDAD_ACADEMICA",
              "COORDINADOR_AREA",
              "SECRETARIO",
              "MESA_PARTES"
            ]}
            requiredCapacidades={[
              "GESTOR_APOYO_AREA"
            ]}
            requiredPermissions={[
              "EXPEDIENTE_LEER",
              "EXPEDIENTE_DERIVAR",
              "EXPEDIENTE_RESOLVER"
            ]}
          >
            <BandejaExpedientesPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/expedientes/:id"
        element={
          <ProtectedRoute
            requiredRoles={[
              "DIRECTOR",
              "JEFE_UNIDAD_ACADEMICA",
              "COORDINADOR_AREA",
              "SECRETARIO",
              "DOCENTE",
              "MESA_PARTES"
            ]}
            requiredCapacidades={[
              "GESTOR_APOYO_AREA"
            ]}
            requiredPermissions={[
              "EXPEDIENTE_LEER",
              "EXPEDIENTE_DERIVAR",
              "EXPEDIENTE_RESOLVER"
            ]}
          >
            <ExpedienteDetallePage />
          </ProtectedRoute>
        }
      />

      {/* Reportes gerenciales (protegido por módulo Reportes) */}
      <Route
        path="/reportes"
        element={
          <ProtectedRoute requiredModule="Reportes" requiredAction="ver">
            <DashboardEjecutivoPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/reportes/dashboard"
        element={
          <ProtectedRoute requiredModule="Reportes" requiredAction="ver">
            <DashboardEjecutivoPage />
          </ProtectedRoute>
        }
      />

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
