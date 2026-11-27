import { useSyncExternalStore } from "react";
import { apiClient } from "../api/client";
import { notificarCambioSesion } from "../config/accesoModulos";
import { permisosIniciales } from "../hooks/useRbacConfig";
import { ApiHttpError } from "../types/api";

export interface UsuarioPerfil {
  id: string;
  nombreCompleto: string;
  correo: string;
  rol: 'SUPER_ADMIN' | 'DIRECTOR' | 'DOCENTE' | 'MESA_PARTES' | 'ESTUDIANTE';
  areaId?: string;
  dni?: string;
  numeroDocumento?: string;
}

interface LoginCredentials {
  identificador: string;
  password: string;
}

const ROL_CANONICO: Record<string, UsuarioPerfil['rol']> = {
  ADMINISTRADOR: 'SUPER_ADMIN',
  SUPER_ADMIN: 'SUPER_ADMIN',
  DIRECTOR: 'DIRECTOR',
  DOCENTE: 'DOCENTE',
  SECRETARIO: 'DOCENTE',
  ESPECIALISTA: 'DOCENTE',
  MESA_PARTES: 'MESA_PARTES',
  ESTUDIANTE: 'ESTUDIANTE',
  CIUDADANO: 'ESTUDIANTE',
  OTROS: 'ESTUDIANTE',
  INVITADO: 'ESTUDIANTE',
};

function normalizarRol(rol: string): UsuarioPerfil['rol'] {
  const canonico = ROL_CANONICO[rol?.toUpperCase()];
  if (!canonico && import.meta.env.DEV) {
    console.warn("Rol desconocido recibido del backend:", rol);
  }
  return canonico ?? 'ESTUDIANTE';
}

/* Decodifica el JWT con padding; un token sin `exp` se considera vencido */
function tokenVencido(token: string | null): boolean {
  if (!token) return true;
  try {
    const base64 = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const relleno = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    const payload = JSON.parse(atob(relleno));
    if (typeof payload.exp !== "number") return true;
    return payload.exp * 1000 < Date.now();
  } catch {
    return true;
  }
}

/* Correlation ID con respaldo para contextos sin crypto.randomUUID (HTTP sobre IP, tests) */
function generarCorrelationId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `login-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

const CLAVES_SESION = ["sigd_token", "token", "sigd_rol", "sigd_permisos"];

function limpiarStorage(storage: Storage | undefined, extra?: string) {
  if (!storage) return;
  [...CLAVES_SESION, ...(extra ? [extra] : [])].forEach((k) => storage.removeItem(k));
}

const esTokenDemo = (valor: unknown) => String(valor ?? "").startsWith("demo-jwt-");

export interface AuthState {
  accessToken: string | null;
  refreshToken: string | null;
  usuario: UsuarioPerfil | null;
  isAuthenticated: boolean;
  login: (credentials: LoginCredentials) => Promise<void>;
  logout: () => void;
  setToken: (accessToken: string, refreshToken?: string | null) => void;
}

type SetStateFn = (
  updater: Partial<AuthState> | ((state: AuthState) => Partial<AuthState>)
) => void;

function createStore() {
  const STORAGE_KEY = "sigd_auth";

  const loadInitialState = (): {
    accessToken: string | null;
    refreshToken: string | null;
    usuario: UsuarioPerfil | null;
    isAuthenticated: boolean;
  } => {
    try {
      if (typeof window !== "undefined" && window.localStorage) {
        const item = window.localStorage.getItem(STORAGE_KEY);
        const parsed = item ? JSON.parse(item) : null;
        const guardado = parsed?.state ?? parsed;

        /* Limpieza de sesiones demo sin borrar una sesión legítima */
        const demoEnAuth = esTokenDemo(guardado?.accessToken);
        const demoEnStorage = ["sigd_token", "token"].some(
          (k) =>
            esTokenDemo(window.localStorage.getItem(k)) ||
            esTokenDemo(window.sessionStorage?.getItem(k))
        );

        if (demoEnAuth || demoEnStorage) {
          limpiarStorage(window.sessionStorage);
          ["sigd_token", "token"].forEach((k) => {
            if (esTokenDemo(window.localStorage.getItem(k))) {
              window.localStorage.removeItem(k);
            }
          });
          if (demoEnAuth) {
            limpiarStorage(window.localStorage, STORAGE_KEY);
          }
        }

        if (!demoEnAuth && guardado) {
          const tieneToken = Boolean(guardado.accessToken && guardado.usuario);
          const accessVencido = tokenVencido(guardado.accessToken ?? null);
          const puedeRenovar = Boolean(guardado.refreshToken);
          const valido = tieneToken && (!accessVencido || puedeRenovar);

          return {
            accessToken: valido ? guardado.accessToken : null,
            refreshToken: valido ? guardado.refreshToken ?? null : null,
            usuario: valido ? guardado.usuario : null,
            isAuthenticated: valido,
          };
        }
      }
    } catch {
      // Fallback
    }
    return {
      accessToken: null,
      refreshToken: null,
      usuario: null,
      isAuthenticated: false,
    };
  };

  const persistState = (state: AuthState) => {
    try {
      if (typeof window !== "undefined" && window.localStorage) {
        window.localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({
            state: {
              accessToken: state.accessToken,
              refreshToken: state.refreshToken,
              usuario: state.usuario,
              isAuthenticated: state.isAuthenticated,
            },
            version: 0,
          })
        );
      }
    } catch {
      // Ignore
    }
  };

  const initialPersisted = loadInitialState();

  let state: AuthState = {
    ...initialPersisted,
    login: async (credentials: LoginCredentials) => {
      const { data } = await apiClient.post("/api/v1/auth/login", credentials);

      /* Respuesta inválida del backend: ApiHttpError 502 completo */
      if (!data?.accessToken || !data?.usuario) {
        throw new ApiHttpError({
          type: "about:blank",
          title: "Respuesta de login inválida",
          status: 502,
          detail: "El servidor respondió con un formato inesperado.",
          instance: "/api/v1/auth/login",
          code: "LOGIN_RESPUESTA_INVALIDA",
          category: "System",
          correlationId: generarCorrelationId(),
          retryable: false,
        });
      }

      const usuarioCanonico: UsuarioPerfil = {
        ...(data.usuario as UsuarioPerfil),
        rol: normalizarRol(data.usuario.rol),
      };
      set({
        accessToken: data.accessToken,
        refreshToken: data.refreshToken,
        usuario: usuarioCanonico,
        isAuthenticated: true,
      });
      try {
        if (typeof window !== "undefined" && window.localStorage) {
          window.localStorage.setItem("sigd_token", data.accessToken);
          window.localStorage.setItem("token", data.accessToken);
          window.localStorage.setItem("sigd_rol", usuarioCanonico.rol);
          window.localStorage.setItem("sigd_permisos", JSON.stringify(permisosIniciales));
        }
      } catch {
        // Ignore storage errors
      }
      notificarCambioSesion();
    },
    logout: () => {
      set({ accessToken: null, refreshToken: null, usuario: null, isAuthenticated: false });
      try {
        if (typeof window !== "undefined") {
          limpiarStorage(window.localStorage, STORAGE_KEY);
          limpiarStorage(window.sessionStorage);
        }
      } catch {
        // Ignore storage errors
      }
      notificarCambioSesion();
    },
    setToken: (accessToken: string, refreshToken: string | null = null) => {
      set((s) => ({
        accessToken,
        refreshToken: refreshToken ?? s.refreshToken,
        isAuthenticated: true,
      }));
      /* Tras un refresh, mantener rol y permisos sincronizados */
      try {
        if (typeof window !== "undefined" && window.localStorage) {
          window.localStorage.setItem("sigd_token", accessToken);
          window.localStorage.setItem("token", accessToken);
          const rol = state.usuario?.rol;
          if (rol) {
            window.localStorage.setItem("sigd_rol", rol);
            if (!window.localStorage.getItem("sigd_permisos")) {
              window.localStorage.setItem("sigd_permisos", JSON.stringify(permisosIniciales));
            }
          }
        }
      } catch {
        // Ignore storage errors
      }
      notificarCambioSesion();
    },
  };

  const listeners = new Set<() => void>();

  const getState = (): AuthState => state;

  const set: SetStateFn = (updater) => {
    const nextPartial = typeof updater === "function" ? updater(state) : updater;
    state = Object.assign({}, state, nextPartial);
    persistState(state);
    listeners.forEach((listener) => listener());
  };

  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  function useStore(): AuthState;
  function useStore<U>(selector: (state: AuthState) => U): U;
  function useStore<U>(selector?: (state: AuthState) => U): U | AuthState {
    const slice = useSyncExternalStore(
      subscribe,
      () => (selector ? selector(state) : state),
      () => (selector ? selector(state) : state)
    );
    return slice;
  }

  useStore.getState = getState;
  useStore.setState = set;
  useStore.subscribe = subscribe;

  return useStore;
}

export const useAuthStore = createStore();