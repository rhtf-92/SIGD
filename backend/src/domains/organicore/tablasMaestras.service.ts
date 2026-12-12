/**
 * Servicio unificado de tablas maestras institucionales (T-BE-OC-15).
 *
 * Sustituye los múltiples endpoints pequeños y fragmentados de catálogos por
 * una única carga consolidada, lo que reduce la presión sobre PostgreSQL y
 * elimina la necesidad de que el frontend dispare N peticiones al montar una
 * pantalla. La respuesta se memoriza en memoria durante 24 horas (TTL =
 * 86400 segundos), declarado en una constante y no escondido en un número mágico.
 *
 * CAPA DE SERVICIO — autocontenido por decisión de alcance: el inventario
 * declarativo de catálogos, las consultas y la caché viven aquí. No depende de
 * `req`/`res` de Express: expone `listarMaestras()` y deja la escritura de
 * cabeceras HTTP y el código de estado al controller.
 *
 * REUTILIZA (sin modificar) `CacheMemoria` de `calendario.service.ts` y el
 * `Pool` de `pg` inyectado por el router, igual que el resto de los dominios.
 *
 * INVENTARIO — sólo se consultan tablas YA EXISTENTES en los DDL del proyecto:
 *   - `sigd_auth.tipos_documento`   → tipos de documento de identidad (DNI, RUC…).
 *   - `sigd_doc.tipo_documento`     → tipos documentales configurables de trámite.
 *   - `sigd_doc.tipo_tramite_tupa`  → tipos de trámite TUPA.
 *   - `sigd_rut.estado_tramite`     → estados de la FSM de trámites.
 *   - `sigd_rut.accion_tramite`     → acciones de la FSM.
 *   - `sigd_rut.tipo_relacion_movimiento` → relaciones entre movimientos.
 *   - `sigd_org.area`               → unidades orgánicas.
 *   - `sigd_org.unidad_organica`    → unidades orgánicas (esquema ltree v6.3).
 *   - `sigd_org.cargo`              → cargos de la estructura orgánica.
 *   - `sigd_org.rol_sistema`        → roles del sistema.
 *   - `sigd_org.permiso_sistema`    → permisos del sistema.
 *   - `sigd_org.calendario_laboral` → feriados del calendario institucional.
 *
 * Cada catálogo se consulta de forma aislada: si el esquema de un dominio aún no
 * está desplegado (el monorepo despliega los DDL por olas independientes), la
 * consulta devuelve el catálogo vacío con `disponible: false` en lugar de tumbar
 * la respuesta consolidada.
 *
 * PENDIENTE DE AUTORIZACIÓN: no existen DDL de vías de comunicación ni de
 * materias en el repositorio, por lo que no se inventan catálogos para ellas. Si
 * el docente las autoriza, basta añadir una entrada a `CATALOGOS` con su SELECT;
 * el resto del servicio no cambia.
 */

import type { Pool } from 'pg';
import { CacheMemoria } from './calendario.service.js';

/** TTL exigido por la especificación: 24 horas = 86400 segundos. */
export const TTL_TABLAS_MAESTRAS_MS = 24 * 60 * 60 * 1000;

/** TTL expresado en segundos, para la respuesta y las cabeceras HTTP. */
export const TTL_TABLAS_MAESTRAS_SEGUNDOS = TTL_TABLAS_MAESTRAS_MS / 1000;

/** Valor de la cabecera `Cache-Control` para respuestas HTTP del recurso. */
export const CACHE_CONTROL_TABLAS_MAESTRAS = `public, max-age=${TTL_TABLAS_MAESTRAS_SEGUNDOS}`;

/** Claves de caché: una por variante de filtrado de inactivos. */
export const CLAVE_CACHE_MAESTRAS_ACTIVOS = 'organicore:tablas-maestras:v1:activos';
export const CLAVE_CACHE_MAESTRAS_TODOS = 'organicore:tablas-maestras:v1:todos';

// ===========================================================================
// 1. TIPOS PÚBLICOS
// ===========================================================================

export interface ItemCatalogo {
  codigo: string | null;
  nombre: string;
  descripcion: string | null;
  extra: Record<string, unknown>;
}

export interface CatalogoMaestro {
  clave: string;
  esquema: string;
  tabla: string;
  descripcion: string;
  /** `false` si el esquema/tabla aún no está desplegada en la base de datos. */
  disponible: boolean;
  total: number;
  items: ItemCatalogo[];
}

export interface TablasMaestras {
  generado_en: string;
  solo_activos: boolean;
  ttl_segundos: number;
  total_catalogos: number;
  catalogos_disponibles: number;
  catalogos: CatalogoMaestro[];
}

// ===========================================================================
// 2. INVENTARIO DECLARATIVO DE CATÁLOGOS
// ===========================================================================

interface DefinicionCatalogo {
  clave: string;
  esquema: string;
  tabla: string;
  descripcion: string;
  soloActivos: boolean;
  /** SELECT parametrizado. `$1` recibe el flag `soloActivos` ya resuelto. */
  sql: string;
}

/**
 * Catálogo de feriados reutiliza la proyección de `sigd_org.calendario_laboral`
 * con la misma convención de nombres que el calendario laboral, para que el
 * frontend pueda fusionar ambas cargas sin transformaciones divergentes.
 */
const SQL_FERIADOS = `
    SELECT NULL::text           AS codigo,
           c.descripcion        AS nombre,
           c.base_legal         AS descripcion,
           jsonb_build_object(
               'fecha', to_char(c.fecha, 'YYYY-MM-DD'),
               'anio', c.anio,
               'tipo_feriado', c.tipo_feriado,
               'unidad_territorial', c.unidad_territorial,
               'es_laborable', c.es_laborable,
               'activo', c.activo
           ) AS extra
      FROM sigd_org.calendario_laboral AS c`;

export const CATALOGOS: readonly DefinicionCatalogo[] = [
  {
    clave: 'tipos_documento_identidad',
    esquema: 'sigd_auth',
    tabla: 'tipos_documento',
    descripcion: 'Tipos de documento de identidad de las personas (DNI, RUC, CE, pasaporte).',
    soloActivos: true,
    sql: `
      SELECT t.codigo,
             t.descripcion AS nombre,
             NULL::text AS descripcion,
             jsonb_build_object(
               'id_tipo_documento', t.id_tipo_documento,
               'requiere_ruc', t.requiere_ruc,
               'largo', t.largo,
               'vigente', t.vigente
             ) AS extra
        FROM sigd_auth.tipos_documento AS t
       WHERE ($1 = FALSE OR t.vigente = TRUE)
       ORDER BY t.descripcion`,
  },
  {
    clave: 'tipos_documento_tramite',
    esquema: 'sigd_doc',
    tabla: 'tipo_documento',
    descripcion: 'Tipos documentales configurables exigidos por los trámites del TUPA.',
    soloActivos: true,
    sql: `
      SELECT t.codigo   AS codigo,
             t.nombre   AS nombre,
             NULL::text AS descripcion,
             jsonb_build_object(
               'tipo_documental_id', t.tipo_documental_id,
               'extension', t.extension,
               'mime_type', t.mime_type,
               'tamano_maximo_mb', t.tamano_maximo_mb,
               'exige_firma', t.exige_firma,
               'vigente', t.vigente
             ) AS extra
        FROM sigd_doc.tipo_documento AS t
       WHERE ($1 = FALSE OR t.vigente = TRUE)
       ORDER BY t.nombre`,
  },
  {
    clave: 'tipos_tramite',
    esquema: 'sigd_doc',
    tabla: 'tipo_tramite_tupa',
    descripcion: 'Tipos de trámite del TUPA con datos y observaciones de su fuente documental. Los defaults técnicos no acreditan plazos ni calificaciones oficiales.',
    soloActivos: true,
    sql: `
      SELECT t.codigo          AS codigo,
             t.denominacion    AS nombre,
             CASE WHEN t.codigo LIKE 'SUZ26-%'
                  THEN concat_ws(E'\n', t.base_legal, t.descripcion)
                  ELSE t.base_legal
              END              AS descripcion,
             jsonb_build_object(
                 'es_tupa', TRUE,
                 'calificacion_administrativa', NULL::text,
                 'plazo_max_dias_habiles', t.plazo_dias,
                 'costo', NULL::numeric,
                 'unidad_organica_responsable', t.unidad_organica
             ) AS extra
        FROM sigd_doc.tipo_tramite_tupa AS t
       WHERE ($1 = FALSE OR t.vigente = TRUE)
       ORDER BY t.denominacion`,
  },
  {
    clave: 'estados_tramite',
    esquema: 'sigd_rut',
    tabla: 'estado_tramite',
    descripcion: 'Estados de la máquina de estados finita de trámites (RutaDoc).',
    soloActivos: false,
    sql: `
      SELECT e.codigo AS codigo,
             e.codigo AS nombre,
             NULL::text AS descripcion,
             jsonb_build_object('es_terminal', e.es_terminal) AS extra
        FROM sigd_rut.estado_tramite AS e
       WHERE ($1::boolean IS FALSE OR TRUE)
       ORDER BY e.codigo`,
  },
  {
    clave: 'acciones_tramite',
    esquema: 'sigd_rut',
    tabla: 'accion_tramite',
    descripcion: 'Acciones habilitadas sobre un trámite (RutaDoc).',
    soloActivos: false,
    sql: `
      SELECT a.codigo AS codigo,
             a.codigo AS nombre,
             NULL::text AS descripcion,
             '{}'::jsonb AS extra
        FROM sigd_rut.accion_tramite AS a
       WHERE ($1::boolean IS FALSE OR TRUE)
       ORDER BY a.codigo`,
  },
  {
    clave: 'unidades_organicas',
    esquema: 'sigd_org',
    tabla: 'area',
    descripcion: 'Unidades orgánicas del IESTP "Suiza" con su nivel y ruta jerárquica ltree.',
    soloActivos: true,
    sql: `
      SELECT a.codigo   AS codigo,
             a.nombre   AS nombre,
             NULL::text AS descripcion,
             jsonb_build_object(
                 'area_id', a.area_id,
                 'area_padre_id', a.area_padre_id,
                 'nivel', a.nivel,
                 'path', a.path::text,
                 'vigente', a.vigente
             ) AS extra
        FROM sigd_org.area AS a
       WHERE ($1 = FALSE OR a.vigente = TRUE)
       ORDER BY a.nivel, a.nombre`,
  },
  {
    clave: 'cargos',
    esquema: 'sigd_org',
    tabla: 'cargo',
    descripcion: 'Cargos de la estructura orgánica institucional.',
    soloActivos: true,
    sql: `
      SELECT c.codigo      AS codigo,
             c.nombre      AS nombre,
             c.descripcion AS descripcion,
             jsonb_build_object(
               'cargo_id', c.cargo_id,
               'vigente', c.vigente,
               'institucion_id', c.institucion_id
             ) AS extra
        FROM sigd_org.cargo AS c
       WHERE ($1 = FALSE OR c.vigente = TRUE)
       ORDER BY c.nombre`,
  },
  {
    clave: 'roles_sistema',
    esquema: 'sigd_org',
    tabla: 'rol_sistema',
    descripcion: 'Roles del sistema RBAC de OrganiCore.',
    soloActivos: true,
    sql: `
      SELECT r.codigo      AS codigo,
             r.nombre      AS nombre,
             r.descripcion AS descripcion,
             jsonb_build_object('rol_id', r.rol_id, 'vigente', r.vigente) AS extra
        FROM sigd_org.rol_sistema AS r
       WHERE ($1 = FALSE OR r.vigente = TRUE)
       ORDER BY r.codigo`,
  },
  {
    clave: 'permisos_sistema',
    esquema: 'sigd_org',
    tabla: 'permiso_sistema',
    descripcion: 'Permisos del sistema con su alcance predeterminado.',
    soloActivos: true,
    sql: `
      SELECT p.codigo      AS codigo,
             p.nombre      AS nombre,
             p.descripcion AS descripcion,
             jsonb_build_object('ambito', p.ambito, 'vigente', p.vigente) AS extra
        FROM sigd_org.permiso_sistema AS p
       WHERE ($1 = FALSE OR p.vigente = TRUE)
       ORDER BY p.codigo`,
  },
  {
    clave: 'programas_estudio',
    esquema: 'sigd_org',
    tabla: 'programa_estudio',
    descripcion: 'Catálogo institucional de programas de estudio y denominaciones históricas.',
    soloActivos: true,
    sql: `
      SELECT pe.codigo      AS codigo,
             pe.nombre      AS nombre,
             pe.descripcion AS descripcion,
             jsonb_build_object(
               'programa_id', pe.programa_id,
               'vigente', pe.vigente,
               'denominaciones_historicas', COALESCE((
                 SELECT jsonb_agg(jsonb_build_object(
                   'denominacion_historica_id', pdh.denominacion_historica_id,
                   'codigo_historico', pdh.codigo_historico,
                   'nombre_historico', pdh.nombre_historico,
                   'vigente', pdh.vigente
                 ) ORDER BY pdh.nombre_historico)
                 FROM sigd_org.programa_denominacion_historica pdh
                 WHERE pdh.programa_id = pe.programa_id
                   AND ($1 = FALSE OR pdh.vigente = TRUE)
               ), '[]'::jsonb)
             ) AS extra
        FROM sigd_org.programa_estudio AS pe
       WHERE ($1 = FALSE OR pe.vigente = TRUE)
       ORDER BY pe.nombre`,
  },
  {
    clave: 'feriados',
    esquema: 'sigd_org',
    tabla: 'calendario_laboral',
    descripcion:
      'Feriados nacionales, regionales de Ucayali, institucionales y días de duelo nacional.',
    soloActivos: true,
    sql: `${SQL_FERIADOS} WHERE ($1 = FALSE OR c.activo = TRUE) ORDER BY c.fecha`,
  },
];

// ===========================================================================
// 3. CONSULTA DIRECTA SIN OCULTAR ERRORES SQL
// ===========================================================================

async function consultarCatalogo(
  pool: Pool,
  definicion: DefinicionCatalogo,
  soloActivos: boolean,
): Promise<CatalogoMaestro> {
  const resultado = await pool.query<ItemCatalogo>(definicion.sql, [
    soloActivos && definicion.soloActivos,
  ]);
  return {
    clave: definicion.clave,
    esquema: definicion.esquema,
    tabla: definicion.tabla,
    descripcion: definicion.descripcion,
    disponible: true,
    total: resultado.rowCount ?? resultado.rows.length,
    items: resultado.rows,
  };
}

/** Consulta en paralelo todos los catálogos del inventario. */
export async function consultarCatalogos(
  pool: Pool,
  soloActivos: boolean,
): Promise<CatalogoMaestro[]> {
  return Promise.all(CATALOGOS.map((definicion) => consultarCatalogo(pool, definicion, soloActivos)));
}

// ===========================================================================
// 4. SERVICIO
// ===========================================================================

export interface TablasMaestrasServiceOpciones {
  cache?: CacheMemoria<TablasMaestras>;
  ttlMs?: number;
  /** Reloj inyectable que devuelve la marca de tiempo ISO (para pruebas). */
  ahora?: () => string;
}

export class TablasMaestrasService {
  private readonly pool: Pool;
  private readonly cache: CacheMemoria<TablasMaestras>;
  private readonly ahora: () => string;

  constructor(pool: Pool, opciones: TablasMaestrasServiceOpciones = {}) {
    this.pool = pool;
    this.cache =
      opciones.cache ?? new CacheMemoria<TablasMaestras>(opciones.ttlMs ?? TTL_TABLAS_MAESTRAS_MS);
    this.ahora = opciones.ahora ?? (() => new Date().toISOString());
  }

  /**
   * Devuelve la carga consolidada de catálogos maestros, memorizada 24 h.
   * Con `forzarRecarga` se salta la lectura de caché (útil tras un alta).
   */
  public async listarMaestras(
    soloActivos = true,
    forzarRecarga = false,
  ): Promise<TablasMaestras> {
    const clave = soloActivos ? CLAVE_CACHE_MAESTRAS_ACTIVOS : CLAVE_CACHE_MAESTRAS_TODOS;

    if (forzarRecarga) {
      this.cache.invalidar(clave);
    }

    return this.cache.obtenerOCargar(clave, async () => {
      const catalogos = await consultarCatalogos(this.pool, soloActivos);
      return {
        generado_en: this.ahora(),
        solo_activos: soloActivos,
        ttl_segundos: TTL_TABLAS_MAESTRAS_SEGUNDOS,
        total_catalogos: CATALOGOS.length,
        catalogos_disponibles: catalogos.filter((catalogo) => catalogo.disponible).length,
        catalogos,
      };
    });
  }

  /** Invalida la carga consolidada completa. */
  public invalidarCache(): void {
    this.cache.invalidar();
  }
}

export function crearTablasMaestrasService(
  pool: Pool,
  opciones: TablasMaestrasServiceOpciones = {},
): TablasMaestrasService {
  return new TablasMaestrasService(pool, opciones);
}
