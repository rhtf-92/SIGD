import { useEffect } from "react";
import MainLayout from "./layouts/MainLayout";
import AppRouter from "./routes/AppRouter";
import { useAuthStore } from "./stores/authStore";

export default function App() {
  const accessToken = useAuthStore((s) => s.accessToken);
  const sesionVerificada = useAuthStore((s) => s.sesionVerificada);
  const verificarSesion = useAuthStore((s) => s.verificarSesion);

  useEffect(() => {
    if (accessToken && !sesionVerificada) {
      void verificarSesion();
    }
  }, [accessToken, sesionVerificada, verificarSesion]);

  return (
    <MainLayout>
      <AppRouter />
    </MainLayout>
  );
}
