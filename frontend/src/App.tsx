import { useEffect } from "react";
import SplashScreen from "./components/common/SplashScreen";
import MainLayout from "./layouts/MainLayout";
import AppRouter from "./routes/AppRouter";
import { useAuthStore } from "./stores/authStore";

export default function App() {
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const isSessionValidated = useAuthStore((state) => state.isSessionValidated);

  useEffect(() => {
    if (isAuthenticated && !isSessionValidated) {
      void useAuthStore.getState().revalidarSesion();
    }
  }, [isAuthenticated, isSessionValidated]);

  return (
    <MainLayout>
      <SplashScreen />
      <AppRouter />
    </MainLayout>
  );
}
