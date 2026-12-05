import { Navigate, Route, Routes } from "react-router-dom";

import AccesoDenegadoPage from "../pages/AccesoDenegadoPage";
import HomePage from "../pages/HomePage";
import NotFoundPage from "../pages/NotFoundPage";

import AtencionPage from "../pages/administracion/AtencionPage";
import FirmaDniePage from "../pages/administracion/FirmaDniePage";
import GestionCvdPage from "../pages/administracion/GestionCvdPage";
import TesoreriaCajaPage from "../pages/administracion/TesoreriaCajaPage";
import TesoreriaConfigPage from "../pages/administracion/TesoreriaConfigPage";
import DashboardEjecutivoPage from "../pages/DashboardEjecutivoPage";
import FlujoValidezLegalPage from "../pages/flujos/FlujoValidezLegalPage";
import PasarelaFirmaPage from "../pages/flujos/PasarelaFirmaPage";
import VisorCvdPage from "../pages/flujos/VisorCvdPage";
import WorkflowAcademicoPage from "../pages/flujos/WorkflowAcademicoPage";
import ValidadorPublicoCvdPage from "../pages/validador/ValidadorPublicoCvdPage";
import LoginPage from "../pages/LoginPage";
import CasillaElectronicaPage from "../pages/casilla/CasillaElectronicaPage";
import RegistroCiudadanoPage from "../pages/registro/RegistroCiudadanoPage";
import BandejaExpedientesPage from "../pages/expedientes/BandejaExpedientesPage";
import ExpedienteDetallePage from "../pages/expedientes/ExpedienteDetallePage";
import MesaPartesVirtualPage from "../pages/MesaPartesVirtualPage";
import VentanillaPresencialPage from "../pages/tramite/VentanillaPresencialPage";
import TramitePage from "../pages/tramite/TramitePage";
import ConsultaPublicaPage from "../pages/tramite/ConsultaPublicaPage";
import PortalTesoreriaPage from "../pages/tramite/PortalTesoreriaPage";
import ProyectorResolucionesPage from "../pages/flujos/ProyectorResolucionesPage";
import AdminRoutes from "./AdminRoutes";
import ProtectedRoute from "./ProtectedRoute";
import TupaVigentePage from "../pages/TupaVigentePage";
import TupaGestionPage from "../pages/TupaGestionPage";

export default function AppRouter() {
  return (
    <Routes>
      <Route path="/" element={<HomePage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/acceso-denegado" element={<AccesoDenegadoPage />} />
      <Route path="/tupa" element={<TupaVigentePage />} />
      <Route path="/tesoreria" element={<PortalTesoreriaPage />} />
            <Route
        path="/tupa/gestion"
        element={
          <ProtectedRoute requiredRoles={["ADMINISTRADOR"]}>
            <TupaGestionPage />
          </ProtectedRoute>
        }
      />

      <Route path="/consulta" element={<ConsultaPublicaPage />} />
      <Route path="/consulta/:cut" element={<ConsultaPublicaPage />} />

      <Route
        path="/casilla"
        element={
          <ProtectedRoute>
            <CasillaElectronicaPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/casilla-electronica"
        element={
          <ProtectedRoute>
            <CasillaElectronicaPage />
          </ProtectedRoute>
        }
      />
      <Route path="/registro" element={<RegistroCiudadanoPage />} />

      <Route path="/tramite" element={<TramitePage />} />
      <Route
        path="/tramite/mesa-partes-virtual"
        element={<MesaPartesVirtualPage />}
      />
      <Route
        path="/tramite/mesa-partes"
        element={<Navigate to="/tramite/mesa-partes-virtual" replace />}
      />
      <Route
        path="/mesa-partes"
        element={<MesaPartesVirtualPage />}
      />
      <Route
        path="/tramite/ventanilla-presencial"
                element={
          <ProtectedRoute
            requiredRoles={["ADMINISTRADOR", "DIRECTOR", "SECRETARIO", "ESPECIALISTA", "MESA_PARTES"]}
          >
            <VentanillaPresencialPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/ventanilla"
                element={
          <ProtectedRoute
            requiredRoles={["ADMINISTRADOR", "DIRECTOR", "SECRETARIO", "ESPECIALISTA", "MESA_PARTES"]}
          >
            <VentanillaPresencialPage />
          </ProtectedRoute>
        }
      />
            <Route
        path="/administracion/atencion"
        element={
          <ProtectedRoute
            requiredRoles={["ADMINISTRADOR", "DIRECTOR", "SECRETARIO", "ESPECIALISTA", "MESA_PARTES"]}
          >
            <AtencionPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/administracion/tesoreria"
        element={
          <ProtectedRoute
            requiredRoles={["ADMINISTRADOR", "TESORERO"]}
          >
            <TesoreriaConfigPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/administracion/tesoreria/caja"
        element={
          <ProtectedRoute
            requiredRoles={["ADMINISTRADOR", "TESORERO"]}
          >
            <TesoreriaCajaPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/administracion/cvd"
        element={
          <ProtectedRoute
            requiredRoles={["ADMINISTRADOR", "DIRECTOR", "SECRETARIO", "ESPECIALISTA"]}
          >
            <GestionCvdPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/administracion/firma-dnie"
        element={
          <ProtectedRoute
            requiredRoles={["ADMINISTRADOR", "DIRECTOR", "SECRETARIO", "ESPECIALISTA"]}
          >
            <FirmaDniePage />
          </ProtectedRoute>
        }
      />
      <Route path="/flujo-validez-legal" element={<FlujoValidezLegalPage />} />
      <Route path="/flujos/titulacion" element={<WorkflowAcademicoPage />} />
      <Route
        path="/flujos/proyector-resoluciones"
        element={<ProyectorResolucionesPage />}
      />
      <Route
        path="/flujo-validez-legal/firma"
        element={<PasarelaFirmaPage />}
      />
      <Route
        path="/flujo-validez-legal/visor-cvd"
        element={<VisorCvdPage />}
      />
      <Route path="/validador-cvd" element={<ValidadorPublicoCvdPage />} />


      <Route
        path="/administracion"
        element={
          <ProtectedRoute requiredRoles={["ADMINISTRADOR", "DIRECTOR"]} />
        }
      >
        {AdminRoutes()}
      </Route>
      <Route
        path="/admin"
        element={<Navigate to="/administracion" replace />}
      />

      <Route
        path="/expedientes"
        element={
          <ProtectedRoute
            requiredRoles={["ADMINISTRADOR", "DIRECTOR", "SECRETARIO", "ESPECIALISTA", "MESA_PARTES"]}
          >
            <BandejaExpedientesPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/expedientes/:id"
        element={
          <ProtectedRoute
            requiredRoles={["ADMINISTRADOR", "DIRECTOR", "SECRETARIO", "ESPECIALISTA", "MESA_PARTES"]}
          >
            <ExpedienteDetallePage />
          </ProtectedRoute>
        }
      />

      <Route
        path="/reportes"
        element={
          <ProtectedRoute requiredRoles={["ADMINISTRADOR", "DIRECTOR"]}>
            <DashboardEjecutivoPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/reportes/dashboard"
        element={
          <ProtectedRoute requiredRoles={["ADMINISTRADOR", "DIRECTOR"]}>
            <DashboardEjecutivoPage />
          </ProtectedRoute>
        }
      />

      <Route path="*" element={<NotFoundPage />} />

    </Routes>
  );
}