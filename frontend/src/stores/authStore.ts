import { useSyncExternalStore } from "react";
import { apiClient } from "../api/client";
import { queryClient } from "../queryClient";
import { esRutaPublica } from "../utils/rutasPublicas";
import type { CapacidadOperativaId, TipoContextoInstitucional } from "../types/rbacRoles";

export const AUTH_RETURN_TO_STORAGE_KEY = "SIGD_AUTH_RETURN_TO";

export interface ContextoUsuario {
  idAsignacion: string;
  tipo: TipoContextoInstitucional;
  codigo: string;
  nombre: string;
  areaId: string | null;
  areaCodigo?: string | null;
  areaNombre: string | null;
  permisos: { codigo: string; ambito: 'GLOBAL' | 'AREA'; areaId: string | null }[];
  vigenteDesde: string;
  vigenteHasta: string | null;
  activo: boolean;
  esPredeterminado?: boolean;
}

export interface ResumenIdentidadInstitucionalPerfil {
  esquemaMigrado: boolean;
  modeloActivado?: boolean;
  idPersona?: string | null;
  institucionId?: string | null;
  tipoMembresia: 'SIN_CLASIFICAR' | 'EXTERNO_PORTAL' | 'INTERNO_VALIDADO';
  portalRecomendado: 'PORTAL_EXTERNO' | 'PORTAL_PERSONAL' | 'PORTAL_ADMINISTRATIVO';
  casillaElegible: boolean;
  politicaEgresadosPendiente?: boolean;
  vinculosActivos: Array<{
    vinculoId: string;
    tipoVinculo: string;
    estado: string;
    programaCodigo: string | null;
    fechaInicio: string;
    fechaFin: string | null;
    fuenteValidacion: string | null;
  }>;
  vinculosPendientesCount: number;
}

export interface UsuarioPerfil {
  id: string;
  nombreCompleto: string;
  correo: string;
  rol: string;
  roles?: string[];
  capacidadActiva?: CapacidadOperativaId | string;
  capacidades?: (CapacidadOperativaId | string)[];
  permisos?: { codigo: string; ambito: 'GLOBAL' | 'AREA'; areaId: string | null }[];
  areaId?: string;
  contextoActivo?: ContextoUsuario;
  contextosDisponibles?: ContextoUsuario[];
  contextoPersonalDisponible?: ContextoUsuario | null;
  contextoRevocado?: boolean;
  requiereSeleccionContexto?: boolean;
  identidadInstitucional?: ResumenIdentidadInstitucionalPerfil;
}

export function esCapacidadOperativa(codigo?: string | null): boolean {
  return codigo === 'GESTOR_APOYO_AREA';
}

export function normalizarPerfilContexto(perfil: Partial<UsuarioPerfil>): UsuarioPerfil {
  const ctx = perfil.contextoActivo;
  const esContextoCapacidad = ctx
    ? (ctx.tipo === 'CAPACIDAD' || esCapacidadOperativa(ctx.codigo))
    : (esCapacidadOperativa(perfil.rol) || esCapacidadOperativa(perfil.capacidadActiva));

  let rol = perfil.rol ?? '';
  let roles = Array.isArray(perfil.roles)
    ? perfil.roles.filter(r => typeof r === 'string' && !esCapacidadOperativa(r))
    : (rol && !esCapacidadOperativa(rol) ? [rol] : []);

  let capacidadActiva: string | undefined = perfil.capacidadActiva;
  let capacidades: string[] = Array.isArray(perfil.capacidades) ? [...perfil.capacidades] : [];

  if (esContextoCapacidad) {
    const codCapacidad: string =
      (ctx?.codigo && esCapacidadOperativa(ctx.codigo) ? ctx.codigo : null) ??
      (perfil.capacidadActiva && esCapacidadOperativa(perfil.capacidadActiva) ? perfil.capacidadActiva : null) ??
      (perfil.rol && esCapacidadOperativa(perfil.rol) ? perfil.rol : 'GESTOR_APOYO_AREA');

    capacidadActiva = codCapacidad;
    capacidades = [codCapacidad];
    rol = '';
    roles = [];
  } else {
    capacidadActiva = undefined;
    capacidades = [];
    if (ctx?.codigo && !esCapacidadOperativa(ctx.codigo)) {
      rol = ctx.codigo;
      roles = [ctx.codigo];
    } else if (esCapacidadOperativa(rol)) {
      rol = '';
    }
  }

  return {
    id: perfil.id ?? '',
    nombreCompleto: perfil.nombreCompleto ?? '',
    correo: perfil.correo ?? '',
    rol,
    roles,
    capacidadActiva,
    capacidades,
    permisos: Array.isArray(perfil.permisos) ? perfil.permisos : (ctx?.permisos ?? []),
    areaId: ctx?.areaId ?? perfil.areaId,
    contextoActivo: ctx,
    contextosDisponibles: perfil.contextosDisponibles,
  };
}

interface LoginCredentials {
  identificador: string;
  password: string;
}

export interface AuthState {
  accessToken: string | null;
  refreshToken: string | null;
  usuario: UsuarioPerfil | null;
  isAuthenticated: boolean;
  sesionVerificada: boolean;
  login: (credentials: LoginCredentials) => Promise<void>;
  logout: () => void;
  cerrarSesion: () => Promise<void>;
  verificarSesion: () => Promise<void>;
  seleccionarContexto: (idAsignacion: string) => Promise<ContextoUsuario | null>;
  setToken: (accessToken: string, refreshToken?: string | null, autorizacion?: Pick<UsuarioPerfil, 'roles' | 'permisos'>) => void;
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
    sesionVerificada: boolean;
  } => {
    try {
      if (typeof window !== "undefined" && window.localStorage) {
        const item = window.localStorage.getItem(STORAGE_KEY);
        if (item) {
          const parsed = JSON.parse(item);
          const state = parsed.state ?? parsed;
          const accessToken = state.accessToken ?? null;
          // Nunca autorizar roles ni permisos desde localStorage antes de validar contra /api/v1/auth/me.
          return {
            accessToken,
            refreshToken: state.refreshToken ?? null,
            usuario: null,
            isAuthenticated: Boolean(accessToken),
            sesionVerificada: false,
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
      sesionVerificada: false,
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
        if (state.accessToken) {
          window.localStorage.setItem("sigd_token", state.accessToken);
          window.localStorage.setItem("token", state.accessToken);
        } else {
          window.localStorage.removeItem("sigd_token");
          window.localStorage.removeItem("token");
        }
      }
    } catch {
      // Ignore
    }
  };

  const initialPersisted = loadInitialState();
  let cierrePendiente: Promise<void> | null = null;
  let verificacionPendiente: Promise<void> | null = null;

  let state: AuthState = {
    ...initialPersisted,
    cerrarSesion: () => {
      if (cierrePendiente) return cierrePendiente;
      const refreshToken = state.refreshToken;
      cierrePendiente = (async () => {
        if (refreshToken) {
          const respuesta = await apiClient.post('/api/v1/auth/logout', { refreshToken });
          if (respuesta.status !== 200 || respuesta.data?.ok !== true) {
            throw new Error('El servidor no confirmó el cierre de sesión.');
          }
        }
        state.logout();
      })().finally(() => { cierrePendiente = null; });
      return cierrePendiente;
    },
    verificarSesion: async () => {
      if (verificacionPendiente) return verificacionPendiente;
      const token = state.accessToken;
      if (!token) {
        set({ sesionVerificada: false, usuario: null, isAuthenticated: false });
        return;
      }
      verificacionPendiente = (async () => {
        try {
          const respuesta = await apiClient.get<{
            id: string;
            nombreCompleto: string;
            correo: string;
            rol: string;
            roles?: string[];
            permisos?: { codigo: string; ambito: 'GLOBAL' | 'AREA'; areaId: string | null }[];
            areaId?: string;
            contextoActivo?: ContextoUsuario;
            contextosDisponibles?: ContextoUsuario[];
            contextoPersonalDisponible?: ContextoUsuario;
            contextoRevocado?: boolean;
            requiereSeleccionContexto?: boolean;
            identidadInstitucional?: ResumenIdentidadInstitucionalPerfil;
          }>('/api/v1/auth/me');
          if (respuesta.status === 200 && respuesta.data) {
            const d = respuesta.data;
            const ctx = d.contextoRevocado ? undefined : d.contextoActivo;
            const esCapacidad = !d.contextoRevocado && (ctx?.tipo === 'CAPACIDAD' || esCapacidadOperativa(ctx?.codigo) || esCapacidadOperativa(d.rol));

            const rolFinal = d.contextoRevocado ? '' : (esCapacidad ? '' : (ctx?.codigo || d.rol || ''));
            const rolesFinales = d.contextoRevocado
              ? []
              : esCapacidad
                ? []
                : (Array.isArray(d.roles) ? d.roles.filter(r => !esCapacidadOperativa(r)) : (rolFinal ? [rolFinal] : []));
            const capacidadActivaFinal = !d.contextoRevocado && esCapacidad ? (ctx?.codigo || d.rol || 'GESTOR_APOYO_AREA') : undefined;
            const capacidadesFinales = !d.contextoRevocado && esCapacidad ? [capacidadActivaFinal!] : [];

            const usuarioActualizado: UsuarioPerfil = {
              id: d.id,
              nombreCompleto: d.nombreCompleto,
              correo: d.correo,
              rol: rolFinal,
              roles: rolesFinales,
              capacidadActiva: capacidadActivaFinal,
              capacidades: capacidadesFinales,
              permisos: d.contextoRevocado ? [] : (Array.isArray(d.permisos) ? d.permisos : (ctx?.permisos ?? [])),
              areaId: ctx?.areaId ?? d.areaId,
              contextoActivo: ctx,
              contextosDisponibles: d.contextosDisponibles,
              contextoPersonalDisponible: d.contextoPersonalDisponible,
              contextoRevocado: Boolean(d.contextoRevocado),
              requiereSeleccionContexto: Boolean(d.requiereSeleccionContexto),
              identidadInstitucional: d.identidadInstitucional,
            };

            set((s) => ({
              ...s,
              usuario: usuarioActualizado,
              isAuthenticated: true,
              sesionVerificada: true,
            }));

            try {
              if (typeof window !== "undefined" && window.localStorage) {
                if (rolFinal) {
                  window.localStorage.setItem("sigd_rol", rolFinal);
                  window.localStorage.removeItem("sigd_capacidad");
                } else if (capacidadActivaFinal) {
                  window.localStorage.removeItem("sigd_rol");
                  window.localStorage.setItem("sigd_capacidad", capacidadActivaFinal);
                } else {
                  window.localStorage.removeItem("sigd_rol");
                  window.localStorage.removeItem("sigd_capacidad");
                }

                if (Array.isArray(d.roles)) {
                  window.localStorage.setItem("sigd_roles", JSON.stringify(rolesFinales));
                } else {
                  window.localStorage.removeItem("sigd_roles");
                }

                window.localStorage.setItem("sigd_facultades", JSON.stringify(usuarioActualizado.permisos ?? []));
                if (usuarioActualizado.contextoActivo) {
                  window.localStorage.setItem("sigd_contexto_activo", JSON.stringify(usuarioActualizado.contextoActivo));
                } else {
                  window.localStorage.removeItem("sigd_contexto_activo");
                }
              }
            } catch {
              // Ignorar errores de almacenamiento local
            }
          }
        } catch (err: any) {
          const status = err?.status ?? err?.response?.status;
          if (status === 401 || status === 403) {
            state.logout();
          } else {
            set((s) => ({ ...s, sesionVerificada: false }));
          }
        }
      })().finally(() => { verificacionPendiente = null; });
      return verificacionPendiente;
    },
    seleccionarContexto: async (idAsignacion: string) => {
      const { data } = await apiClient.post<{
        ok: boolean;
        contextoActivo: ContextoUsuario;
        accessToken: string;
        mensaje: string;
      }>('/api/v1/auth/seleccionar-contexto', { idAsignacion });

      if (data?.ok && data.contextoActivo) {
        const nuevoCtx = data.contextoActivo;
        const esPersonal = nuevoCtx.tipo === 'PERSONAL' || nuevoCtx.codigo === 'PERSONAL';
        const esCapacidad = !esPersonal && (nuevoCtx.tipo === 'CAPACIDAD' || esCapacidadOperativa(nuevoCtx.codigo));

        const rolActualizado = esCapacidad ? '' : (esPersonal ? 'PERSONAL' : nuevoCtx.codigo);
        const rolesActualizados = esCapacidad ? [] : [esPersonal ? 'PERSONAL' : nuevoCtx.codigo];
        const capacidadActivaActualizada = esCapacidad ? nuevoCtx.codigo : undefined;
        const capacidadesActualizadas = esCapacidad ? [nuevoCtx.codigo] : [];

        set((s) => {
          const baseUsuario = s.usuario ?? {
            id: '',
            nombreCompleto: '',
            correo: '',
            rol: '',
          };

          const usuarioActualizado: UsuarioPerfil = {
            ...baseUsuario,
            rol: rolActualizado,
            roles: rolesActualizados,
            capacidadActiva: capacidadActivaActualizada,
            capacidades: capacidadesActualizadas,
            permisos: nuevoCtx.permisos,
            areaId: nuevoCtx.areaId ?? undefined,
            contextoActivo: nuevoCtx,
            requiereSeleccionContexto: false,
            contextoRevocado: false,
          };

          return {
            ...s,
            accessToken: data.accessToken,
            usuario: usuarioActualizado,
            sesionVerificada: true,
          };
        });

        try {
          if (typeof window !== 'undefined' && window.localStorage) {
            window.localStorage.setItem('sigd_token', data.accessToken);
            window.localStorage.setItem('token', data.accessToken);
            if (!esCapacidad) {
              window.localStorage.setItem('sigd_rol', nuevoCtx.codigo);
              window.localStorage.setItem('sigd_roles', JSON.stringify([nuevoCtx.codigo]));
              window.localStorage.removeItem('sigd_capacidad');
            } else {
              window.localStorage.removeItem('sigd_rol');
              window.localStorage.setItem('sigd_roles', '[]');
              window.localStorage.setItem('sigd_capacidad', nuevoCtx.codigo);
            }
            window.localStorage.setItem('sigd_facultades', JSON.stringify(nuevoCtx.permisos));
            window.localStorage.setItem('sigd_contexto_activo', JSON.stringify(nuevoCtx));
          }
        } catch {
          // ignore
        }

        // Regla A2: limpiar caché de consultas para no exponer información del contexto anterior
        queryClient.clear();
        return nuevoCtx;
      }
      return null;
    },
    login: async (credentials: LoginCredentials) => {
      const { data } = await apiClient.post("/api/v1/auth/login", credentials);
      const rawUser = data.usuario ? { ...data.usuario } : null;

      let usuarioFinal = rawUser;
      if (rawUser) {
        const esCapacidad =
          rawUser.contextoActivo?.tipo === 'CAPACIDAD' ||
          esCapacidadOperativa(rawUser.contextoActivo?.codigo) ||
          esCapacidadOperativa(rawUser.rol);

        if (esCapacidad) {
          const codCapacidad =
            rawUser.contextoActivo?.codigo ||
            (esCapacidadOperativa(rawUser.rol) ? rawUser.rol : 'GESTOR_APOYO_AREA');
          usuarioFinal = {
            ...rawUser,
            rol: '',
            roles: Array.isArray(rawUser.roles) ? rawUser.roles.filter((r: string) => !esCapacidadOperativa(r)) : [],
            capacidadActiva: codCapacidad,
            capacidades: [codCapacidad],
          };
        } else if (rawUser.contextoActivo?.tipo === 'PERSONAL') {
          usuarioFinal = {
            ...rawUser,
            rol: 'PERSONAL',
            roles: ['PERSONAL'],
            capacidadActiva: undefined,
            capacidades: [],
          };
        } else if (rawUser.contextoActivo?.tipo === 'ROL') {
          usuarioFinal = {
            ...rawUser,
            rol: rawUser.contextoActivo.codigo,
            roles: Array.isArray(rawUser.roles)
              ? rawUser.roles.filter((r: string) => !esCapacidadOperativa(r))
              : [rawUser.contextoActivo.codigo],
            capacidadActiva: undefined,
            capacidades: [],
          };
        }
      }

      set({
        accessToken: data.accessToken,
        refreshToken: data.refreshToken,
        usuario: usuarioFinal,
        isAuthenticated: true,
        sesionVerificada: true,
      });

      try {
        if (typeof window !== "undefined" && window.localStorage) {
          window.localStorage.setItem("sigd_token", data.accessToken);
          window.localStorage.setItem("token", data.accessToken);

          if (usuarioFinal?.rol) {
            window.localStorage.setItem("sigd_rol", usuarioFinal.rol);
            window.localStorage.removeItem("sigd_capacidad");
          } else if (usuarioFinal?.capacidadActiva) {
            window.localStorage.removeItem("sigd_rol");
            window.localStorage.setItem("sigd_capacidad", usuarioFinal.capacidadActiva);
          } else {
            window.localStorage.removeItem("sigd_rol");
            window.localStorage.removeItem("sigd_capacidad");
          }

          if (Array.isArray(usuarioFinal?.roles)) {
            window.localStorage.setItem("sigd_roles", JSON.stringify(usuarioFinal.roles.filter((r: string) => !esCapacidadOperativa(r))));
          } else {
            window.localStorage.removeItem("sigd_roles");
          }

          window.localStorage.setItem("sigd_facultades", JSON.stringify(usuarioFinal?.permisos ?? []));
          if (usuarioFinal?.contextoActivo) {
            window.localStorage.setItem("sigd_contexto_activo", JSON.stringify(usuarioFinal.contextoActivo));
          } else {
            window.localStorage.removeItem("sigd_contexto_activo");
          }
          window.localStorage.removeItem("sigd_permisos");
        }
      } catch {
        // Ignore storage errors
      }
    },
    logout: () => {
      set({ accessToken: null, refreshToken: null, usuario: null, isAuthenticated: false, sesionVerificada: false });
      try {
        queryClient.cancelQueries();
        queryClient.clear();
      } catch (err) {
        console.warn("[AUTH] Error al limpiar React Query cache en logout:", err);
      }
      try {
        window.sessionStorage.removeItem("sigd_token");
        window.sessionStorage.removeItem("token");
        window.sessionStorage.removeItem(AUTH_RETURN_TO_STORAGE_KEY);
        window.sessionStorage.removeItem("SIGD_TRAMITE_WIZARD_DRAFT");
        window.sessionStorage.removeItem("sigd_tramite_wizard_borrador_v1");
        window.sessionStorage.removeItem("SIGD_PUBLIC_FORM_OWNER");
        window.sessionStorage.removeItem("SIGD_PUBLIC_FORM_SESSION");
        window.sessionStorage.removeItem("SIGD_PUBLIC_LAST_RECEIPT");
      } catch {
        // El cierre local también funciona cuando el navegador restringe el almacenamiento.
      }
      try {
        if (typeof window !== "undefined" && window.localStorage) {
          window.localStorage.removeItem("sigd_token");
          window.localStorage.removeItem("token");
          window.localStorage.removeItem("sigd_rol");
          window.localStorage.removeItem("sigd_capacidad");
          window.localStorage.removeItem("sigd_permisos");
          window.localStorage.removeItem("sigd_facultades");
          window.localStorage.removeItem("sigd_roles");
          window.localStorage.removeItem("sigd_contexto_activo");
          window.localStorage.removeItem(STORAGE_KEY);
        }
      } catch {
        // Ignore storage errors
      }
      try {
        if (typeof window !== "undefined" && window.location && !esRutaPublica(window.location.pathname)) {
          if (typeof window.location.replace === "function") {
            window.location.replace("/");
          } else {
            window.location.href = "/";
          }
        }
      } catch {
        // Ignore navigation error in test environments
      }
    },
    setToken: (accessToken: string, refreshToken: string | null = null, autorizacion?: Pick<UsuarioPerfil, 'roles' | 'permisos'>) => {
      let filteredRoles: string[] = [];
      let detectedCapacidad: string | undefined = undefined;

      if (autorizacion?.roles) {
        filteredRoles = autorizacion.roles.filter(r => !esCapacidadOperativa(r));
        if (autorizacion.roles.some(r => esCapacidadOperativa(r))) {
          detectedCapacidad = 'GESTOR_APOYO_AREA';
        }
      }

      if (typeof window !== 'undefined') {
        window.localStorage.setItem('sigd_token', accessToken);
        window.localStorage.setItem('token', accessToken);
        window.localStorage.setItem('sigd_facultades', JSON.stringify(autorizacion?.permisos ?? []));
        if (autorizacion?.roles) {
          window.localStorage.setItem('sigd_roles', JSON.stringify(filteredRoles));
        }
        if (detectedCapacidad) {
          window.localStorage.setItem('sigd_capacidad', detectedCapacidad);
          window.localStorage.removeItem('sigd_rol');
        }
      }

      set((s) => {
        const baseUsuario = s.usuario;
        const usuarioActualizado = baseUsuario
          ? {
              ...baseUsuario,
              ...(autorizacion ? {
                roles: filteredRoles,
                permisos: autorizacion.permisos,
                ...(detectedCapacidad ? { capacidadActiva: detectedCapacidad, capacidades: [detectedCapacidad], rol: '' } : {})
              } : {})
            }
          : null;

        return {
          accessToken,
          refreshToken: refreshToken ?? s.refreshToken,
          isAuthenticated: true,
          sesionVerificada: Boolean(usuarioActualizado),
          usuario: usuarioActualizado,
        };
      });

      try {
        if (typeof window !== "undefined" && window.localStorage) {
          window.localStorage.setItem("sigd_token", accessToken);
          window.localStorage.setItem("token", accessToken);
        }
      } catch {
        // Ignore storage errors
      }
    },
  };

  const listeners = new Set<() => void>();

  const getState = (): AuthState => state;

  const set: SetStateFn = (updater) => {
    const nextPartial = typeof updater === "function" ? updater(state) : updater;
    const extraVerificada =
      nextPartial.sesionVerificada === undefined &&
      Object.prototype.hasOwnProperty.call(nextPartial, "usuario")
        ? { sesionVerificada: Boolean(nextPartial.usuario) }
        : {};
    state = Object.assign({}, state, nextPartial, extraVerificada);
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
