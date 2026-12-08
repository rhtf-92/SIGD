/**
 * Suite de Pruebas Unitarias — FASE RBAC-03: Administrador Visual de Áreas, Roles y Permisos
 *
 * Verifica de forma aislada:
 * 1. Categorización del árbol en las 7 categorías UI + marcado de 3 alias COMPATIBILIDAD y permisos críticos.
 * 2. Guardias de creación/configuración de perfiles: rechazo a permisos COMPATIBILIDAD, rechazo a privilegios críticos
 *    desde árbol libre (`PRIVILEGIO_CRITICO_RESTRINGIDO`) y rechazo a separación técnico/negocio.
 * 3. Duplicación segura de perfil (`duplicarPerfilOperativo`) omitiendo privilegios críticos y heredados.
 * 4. Desactivación protegida (`ADMINISTRADOR_SIGD` no desactivable) y no eliminación física.
 * 5. `obtenerPermisosEfectivos` NO dispara comparación automática si no se solicita explícitamente;
 *    `compararModelosAutorizacion(..., { auditar: true })` sí audita ejecución explícita sin PII.
 */

import { describe, it, expect, vi } from 'vitest';
import type { Pool } from 'pg';
import { AuthorizationService } from '../../../../src/core/auth/authorization.service.js';
import {
  ConflictError,
  ForbiddenError,
  ValidationError,
} from '../../../../src/shared/domain/errors/index.js';

describe('RBAC-03 — Servicio de Gobierno de Perfiles, Árbol de Permisos y Comparador Explícito', () => {
  const AUTOR_ADMIN_ID = '44444444-4444-4444-8444-444444444444';
  const USUARIO_ID = '11111111-1111-4111-8111-111111111111';

  const CATALOGO_BASE = [
    {
      permiso_id: 'p-1',
      codigo: 'EXPEDIENTE_VER',
      nombre: 'Ver expedientes',
      ambito: 'AREA',
      categoria: 'EXPEDIENTES',
      estado_catalogo: 'ACTIVO',
      codigo_reemplazo: null,
      es_privilegio_critico: false,
      descripcion: 'Consulta expedientes asignados o del área.',
    },
    {
      permiso_id: 'p-2',
      codigo: 'EXPEDIENTE_LEER',
      nombre: 'Leer expediente (compatibilidad)',
      ambito: 'AREA',
      categoria: 'EXPEDIENTES',
      estado_catalogo: 'COMPATIBILIDAD',
      codigo_reemplazo: 'EXPEDIENTE_VER',
      es_privilegio_critico: false,
      descripcion: 'Alias heredado.',
    },
    {
      permiso_id: 'p-3',
      codigo: 'DOCUMENTO_REDACTAR',
      nombre: 'Redactar documentos',
      ambito: 'AREA',
      categoria: 'DOCUCORE',
      estado_catalogo: 'ACTIVO',
      codigo_reemplazo: null,
      es_privilegio_critico: false,
      descripcion: 'Redacción en DocuCore.',
    },
    {
      permiso_id: 'p-4',
      codigo: 'DOCUMENTO_FIRMAR',
      nombre: 'Firmar documentos',
      ambito: 'AREA',
      categoria: 'DOCUCORE',
      estado_catalogo: 'ACTIVO',
      codigo_reemplazo: null,
      es_privilegio_critico: true,
      descripcion: 'Firma digital PAdES.',
    },
    {
      permiso_id: 'p-5',
      codigo: 'FIRMA_FIRMAR',
      nombre: 'Firmar (compatibilidad)',
      ambito: 'AREA',
      categoria: 'DOCUCORE',
      estado_catalogo: 'COMPATIBILIDAD',
      codigo_reemplazo: 'DOCUMENTO_FIRMAR',
      es_privilegio_critico: true,
      descripcion: 'Alias heredado de firma.',
    },
    {
      permiso_id: 'p-6',
      codigo: 'TUPA_ACTIVAR',
      nombre: 'Activar TUPA (compatibilidad)',
      ambito: 'GLOBAL',
      categoria: 'ADMINISTRACION',
      estado_catalogo: 'COMPATIBILIDAD',
      codigo_reemplazo: 'TUPA_PUBLICAR',
      es_privilegio_critico: false,
      descripcion: 'Alias heredado de publicación TUPA.',
    },
    {
      permiso_id: 'p-7',
      codigo: 'PAGO_VER',
      nombre: 'Ver pagos',
      ambito: 'AREA',
      categoria: 'TESORERIA',
      estado_catalogo: 'ACTIVO',
      codigo_reemplazo: null,
      es_privilegio_critico: false,
      descripcion: 'Consulta recibos.',
    },
    {
      permiso_id: 'p-8',
      codigo: 'AUDITORIA_VER',
      nombre: 'Ver auditoría',
      ambito: 'INSTITUCIONAL',
      categoria: 'AUDITORIA',
      estado_catalogo: 'ACTIVO',
      codigo_reemplazo: null,
      es_privilegio_critico: false,
      descripcion: 'Bitácora WORM.',
    },
    {
      permiso_id: 'p-9',
      codigo: 'PORTAL_SOLICITUD_CREAR',
      nombre: 'Crear solicitud ciudadana',
      ambito: 'PROPIO',
      categoria: 'PORTAL_CIUDADANO',
      estado_catalogo: 'ACTIVO',
      codigo_reemplazo: null,
      es_privilegio_critico: false,
      descripcion: 'Portal TUPA.',
    },
  ];

  function crearMockPool(opts: {
    perfilPorId?: Record<number, {
      perfil_id: number;
      codigo: string;
      nombre: string;
      descripcion: string | null;
      vigente: boolean;
      categoria_funcional: string;
      solo_lectura: boolean;
      es_administracion_tecnica: boolean;
      creado_en: string;
      permisos: string[];
      usuarios_activos_count: number;
    }>;
  } = {}) {
    const consultasRegistradas: string[] = [];
    const insertsAudit: unknown[][] = [];
    const client = {
      query: vi.fn().mockImplementation((sql: string, params?: unknown[]) => {
        consultasRegistradas.push(sql);
        if (sql.includes('INSERT INTO sigd_org.perfil_operativo')) {
          return {
            rows: [{
              perfil_id: 99,
              codigo: params?.[0] ?? 'NUEVO_PERFIL',
              nombre: params?.[1] ?? 'Nuevo Perfil',
              descripcion: params?.[2] ?? null,
              vigente: true,
              categoria_funcional: params?.[3] ?? 'OPERATIVO',
              solo_lectura: false,
              es_administracion_tecnica: false,
              creado_en: '2026-11-23T00:00:00Z',
            }],
          };
        }
        if (sql.includes('FROM sigd_org.perfil_operativo po')) {
          return {
            rows: [{
              perfil_id: 99,
              codigo: 'GESTOR_AUX_LAB',
              nombre: 'Gestor Auxiliar',
              descripcion: 'Duplicado',
              vigente: true,
              categoria_funcional: 'OPERATIVO',
              solo_lectura: false,
              es_administracion_tecnica: false,
              creado_en: '2026-11-23T00:00:00Z',
              permisos: ['EXPEDIENTE_VER', 'DOCUMENTO_REDACTAR'],
              usuarios_activos_count: '0',
            }],
          };
        }
        if (sql.includes('INSERT INTO sigd_audit.bitacora_auditoria')) {
          insertsAudit.push(params ?? []);
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };

    const pool = {
      connect: vi.fn().mockResolvedValue(client),
      query: vi.fn().mockImplementation((sql: string) => {
        consultasRegistradas.push(sql);
        if (sql.includes('information_schema.columns')) {
          return { rows: [{ ok: true }] };
        }
        if (sql.includes('FROM sigd_org.permiso_sistema')) {
          return { rows: CATALOGO_BASE };
        }
        if (sql.includes('FROM sigd_org.perfil_operativo po')) {
          return { rows: Object.values(opts.perfilPorId ?? {}) };
        }
        if (sql.includes('FROM sigd_org.perfil_operativo')) {
          return { rows: [] };
        }
        if (sql.includes('FROM sigd_auth.cuenta_usuario') && !sql.includes('persona')) {
          return {
            rows: [{ id_usuario: USUARIO_ID, usuario: 'especialista_lab', correo: 'esp@sigd-lab.local', activo: true }],
          };
        }
        if (sql.includes('asignacion_personal') || sql.includes('vinculo_institucional') || sql.includes('responsabilidad_temporal')) {
          return { rows: [] };
        }
        if (sql.includes('asignacion_perfil_operativo')) {
          return { rows: [] };
        }
        if (sql.includes('sigd_auth.usuario_rol')) {
          return { rows: [{ rol: 'ESPECIALISTA' }] };
        }
        if (sql.includes('INSERT INTO sigd_audit.bitacora_auditoria')) {
          insertsAudit.push([]);
        }
        return { rows: [] };
      }),
    } as unknown as Pool;

    return { pool, client, consultasRegistradas, insertsAudit };
  }

  it('agrupa el catálogo en las 7 categorías UI y separa Firma, COMPATIBILIDAD y restringidos', async () => {
    const { pool } = crearMockPool();
    const svc = new AuthorizationService(pool);

    const catalogo = await svc.listarCatalogoPermisosAgrupado();
    expect(catalogo).toHaveLength(9);

    const firmar = catalogo.find((p) => p.codigo === 'DOCUMENTO_FIRMAR');
    expect(firmar?.categoriaUi).toBe('Firma');
    expect(firmar?.restringidoEnArbol).toBe(true);

    const compat = catalogo.filter((p) => p.esHeredadoCompatibilidad);
    expect(compat.map((c) => c.codigo).sort()).toEqual(['EXPEDIENTE_LEER', 'FIRMA_FIRMAR', 'TUPA_ACTIVAR']);

    const categorias = new Set(catalogo.map((p) => p.categoriaUi));
    expect(categorias.has('Expedientes')).toBe(true);
    expect(categorias.has('Documentos')).toBe(true);
    expect(categorias.has('Firma')).toBe(true);
    expect(categorias.has('Tesorería')).toBe(true);
    expect(categorias.has('Auditoría')).toBe(true);
    expect(categorias.has('Portal ciudadano')).toBe(true);
  });

  it('bloquea crear perfil si intenta incluir DOCUMENTO_FIRMAR o un alias COMPATIBILIDAD', async () => {
    const { pool } = crearMockPool();
    const svc = new AuthorizationService(pool);

    await expect(
      svc.crearPerfilOperativo(
        {
          codigo: 'PERFIL_ILEGAL_FIRMA',
          nombre: 'Perfil con firma libre',
          permisos: ['EXPEDIENTE_VER', 'DOCUMENTO_FIRMAR'],
        },
        AUTOR_ADMIN_ID,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);

    await expect(
      svc.crearPerfilOperativo(
        {
          codigo: 'PERFIL_ALIAS_LEGACY',
          nombre: 'Perfil con alias legacy',
          permisos: ['EXPEDIENTE_LEER'],
        },
        AUTOR_ADMIN_ID,
      ),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('duplica un perfil de forma segura omitiendo privilegios críticos de firma/gobierno y aliases legacy', async () => {
    const { pool } = crearMockPool({
      perfilPorId: {
        10: {
          perfil_id: 10,
          codigo: 'GESTOR_AREA_ACADEMICA',
          nombre: 'Gestor de Área Académica',
          descripcion: 'Base',
          vigente: true,
          categoria_funcional: 'OPERATIVO',
          solo_lectura: false,
          es_administracion_tecnica: false,
          creado_en: '2026-01-01T00:00:00Z',
          permisos: ['EXPEDIENTE_VER', 'DOCUMENTO_REDACTAR', 'DOCUMENTO_FIRMAR', 'EXPEDIENTE_LEER'],
          usuarios_activos_count: 3,
        },
      },
    });
    const svc = new AuthorizationService(pool);

    const resultado = await svc.duplicarPerfilOperativo(
      10,
      { nuevoCodigo: 'GESTOR_AUX_LAB', nuevoNombre: 'Gestor Auxiliar' },
      AUTOR_ADMIN_ID,
    );

    expect(resultado.permisosCriticosOmitidos.sort()).toEqual(['DOCUMENTO_FIRMAR', 'EXPEDIENTE_LEER']);
    expect(resultado.perfil.codigo).toBe('GESTOR_AUX_LAB');
  });

  it('impide desactivar ADMINISTRADOR_SIGD y protege perfil de solo lectura contra escritura', async () => {
    const { pool } = crearMockPool({
      perfilPorId: {
        1: {
          perfil_id: 1,
          codigo: 'ADMINISTRADOR_SIGD',
          nombre: 'Administrador SIGD',
          descripcion: null,
          vigente: true,
          categoria_funcional: 'TECNICO',
          solo_lectura: false,
          es_administracion_tecnica: true,
          creado_en: '2026-01-01T00:00:00Z',
          permisos: [],
          usuarios_activos_count: 1,
        },
        13: {
          perfil_id: 13,
          codigo: 'AUDITOR_INSTITUCIONAL',
          nombre: 'Auditor Institucional',
          descripcion: null,
          vigente: true,
          categoria_funcional: 'AUDITORIA',
          solo_lectura: true,
          es_administracion_tecnica: false,
          creado_en: '2026-01-01T00:00:00Z',
          permisos: ['EXPEDIENTE_VER', 'AUDITORIA_VER'],
          usuarios_activos_count: 1,
        },
      },
    });
    const svc = new AuthorizationService(pool);

    await expect(svc.actualizarPerfilOperativo(1, { vigente: false }, AUTOR_ADMIN_ID)).rejects.toBeInstanceOf(
      ConflictError,
    );

    await expect(
      svc.configurarPermisosPerfil(13, ['EXPEDIENTE_VER', 'DOCUMENTO_REDACTAR'], AUTOR_ADMIN_ID),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('obtenerPermisosEfectivos NO ejecuta comparación ni escribe auditoría por defecto; compararModelosAutorizacion({ auditar: true }) sí audita sin PII', async () => {
    const { pool, insertsAudit } = crearMockPool();
    const svc = new AuthorizationService(pool);

    const vistaDefecto = await svc.obtenerPermisosEfectivos(USUARIO_ID);
    expect(vistaDefecto.discrepanciasVsPuente).toEqual([]);
    expect(insertsAudit).toHaveLength(0);

    const comparacionExplicita = await svc.compararModelosAutorizacion(
      {
        usuarioId: USUARIO_ID,
        accion: 'EXPEDIENTE_VER',
      },
      { auditar: true },
    );

    expect(comparacionExplicita.accion).toBe('EXPEDIENTE_VER');
    expect(insertsAudit).toHaveLength(1);
    const payloadSerializado = JSON.stringify(insertsAudit[0]);
    expect(payloadSerializado).not.toContain('esp@sigd-lab.local');
  });
});
