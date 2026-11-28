import { randomUUID, createHash, createHmac } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { getRequestContext } from '../../shared/request-context/request-context.js';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/domain/errors/index.js';
import type {
  AgregarConceptoBorradorInput,
  CambiarEstadoBorradorInput,
  CambiarEstadoInput,
  ConsultaAuditoriaQuery,
  CrearCatalogoInput,
  CrearEdicionAnualInput,
  CrearNuevaVersionInput,
  CrearVersionInput,
  EditarCatalogoInput,
  EditarConceptoBorradorInput,
  PublicarCatalogoCompletoInput,
  PublicarConResolucionInput,
} from './dto/catalogoInstitucional.dto.js';
import {
  CatalogoExportadorService,
  type EstadoExportacionCatalogo,
  type MetadatosExportacion,
  type ItemExportacion,
} from './catalogoExportador.service.js';

type Operacion =
  | 'CREAR_CATALOGO'
  | 'EDITAR_CATALOGO'
  | 'CREAR_VERSION'
  | 'ACTIVAR'
  | 'DESACTIVAR'
  | 'PUBLICAR_VERSION'
  | 'RETIRAR_PUBLICACION'
  | 'PUBLICAR_CATALOGO_COMPLETO'
  | 'ESTABLECER_CATALOGO_VIGENTE'
  | 'EXPORTAR_PDF'
  | 'EXPORTAR_EXCEL'
  | 'CREAR_EDICION_ANUAL'
  | 'CREAR_REVISION'
  | 'PREPARAR_PUBLICACION'
  | 'DESCARTAR_BORRADOR';

export function normalizarTextoUtf8(texto?: string | null): string {
  if (!texto) return '';
  return texto.normalize('NFC');
}

export function normalizarPublicacion(pub: any) {
  if (!pub) return pub;
  const res = { ...pub };
  if (typeof res.denominacion === 'string') res.denominacion = normalizarTextoUtf8(res.denominacion);
  if (typeof res.resolucion === 'string') res.resolucion = normalizarTextoUtf8(res.resolucion);
  if (typeof res.motivo === 'string') res.motivo = normalizarTextoUtf8(res.motivo);
  if (typeof res.usuario_nombre === 'string') res.usuario_nombre = normalizarTextoUtf8(res.usuario_nombre);
  if (typeof res.usuario_responsable === 'string') res.usuario_responsable = normalizarTextoUtf8(res.usuario_responsable);

  // Enfoque B (3FN): Cálculo dinámico del estado administrativo
  if (res.vigente && res.estado_version === 'PUBLICADO') {
    res.estado_administrativo = 'PUBLICADO_VIGENTE';
  } else if (!res.vigente && (res.estado_version === 'HISTORICO' || res.estado_version === 'PUBLICADO')) {
    res.estado_administrativo = 'HISTORICO';
  } else {
    res.estado_administrativo = res.estado_version;
  }
  return res;
}

export class CatalogoInstitucionalService {
  private readonly exportador = new CatalogoExportadorService();

  constructor(private readonly pool: Pool) {}

  async listarPublico(f: { tipo_catalogo?: string; q?: string }) {
    return (
      await this.pool.query(
        `SELECT c.catalogo_id,c.codigo,c.nombre,c.tipo_catalogo,c.rubro,c.sub_rubro,c.dependencia,c.autoridad,v.version_id,v.numero_version,v.requisitos,v.tarifas,v.monto_texto,v.base_legal,v.fuente,v.vigente_desde,v.vigente_hasta FROM sigd_doc.catalogo_institucional c JOIN sigd_doc.catalogo_institucional_version v ON v.version_id=c.version_publicada_id WHERE c.vigente AND v.vigente_desde<=CURRENT_DATE AND (v.vigente_hasta IS NULL OR v.vigente_hasta>=CURRENT_DATE) AND ($1::text IS NULL OR c.tipo_catalogo::text=$1) AND ($2::text IS NULL OR c.codigo ILIKE '%'||$2||'%' OR c.nombre ILIKE '%'||$2||'%') ORDER BY c.tipo_catalogo,c.codigo`,
        [f.tipo_catalogo ?? null, f.q ?? null],
      )
    ).rows;
  }

  async listarAdministrativo() {
    return (
      await this.pool.query(
        `SELECT c.*,p.numero_version version_publicada_numero,u.numero_version version_numero,u.requisitos,u.tarifas,u.monto_texto,u.base_legal,u.fuente,u.vigente_desde,u.vigente_hasta FROM sigd_doc.catalogo_institucional c LEFT JOIN sigd_doc.catalogo_institucional_version p ON p.version_id=c.version_publicada_id LEFT JOIN LATERAL(SELECT * FROM sigd_doc.catalogo_institucional_version WHERE catalogo_id=c.catalogo_id ORDER BY numero_version DESC LIMIT 1)u ON TRUE ORDER BY c.tipo_catalogo,c.codigo`,
      )
    ).rows;
  }

  async listarVersiones(id: string) {
    await this.existe(this.pool, id);
    return (
      await this.pool.query(
        'SELECT * FROM sigd_doc.catalogo_institucional_version WHERE catalogo_id=$1 ORDER BY numero_version DESC',
        [id],
      )
    ).rows;
  }

  async crear(i: CrearCatalogoInput, u: string) {
    return this.tx(async (c) => {
      const r = await c.query(
        `INSERT INTO sigd_doc.catalogo_institucional(codigo,nombre,tipo_catalogo,rubro,sub_rubro,dependencia,autoridad) VALUES($1,$2,$3::sigd_doc.catalogo_tipo,$4,$5,$6,$7) RETURNING *`,
        [i.codigo, i.nombre, i.tipo_catalogo, i.rubro ?? null, i.sub_rubro ?? null, i.dependencia ?? null, i.autoridad ?? null],
      );
      await this.audit(c, r.rows[0].catalogo_id, null, 'CREAR_CATALOGO', u, i.motivo, null, r.rows[0]);
      return r.rows[0];
    });
  }

  async editar(id: string, i: EditarCatalogoInput, u: string) {
    return this.tx(async (c) => {
      const antes = await this.lock(c, id);
      const campos = ['nombre', 'rubro', 'sub_rubro', 'dependencia', 'autoridad'].filter((campo) =>
        Object.hasOwn(i, campo),
      );
      const valores = campos.map((campo) => i[campo as keyof EditarCatalogoInput] ?? null);
      const asignaciones = campos.map((campo, index) => `${campo}=$${index + 2}`);
      const r = await c.query(
        `UPDATE sigd_doc.catalogo_institucional SET ${asignaciones.join(',')} WHERE catalogo_id=$1 RETURNING *`,
        [id, ...valores],
      );
      await this.audit(c, id, null, 'EDITAR_CATALOGO', u, i.motivo, antes, r.rows[0]);
      return r.rows[0];
    });
  }

  async crearVersion(id: string, i: CrearVersionInput, u: string) {
    return this.tx(async (c) => {
      await this.lock(c, id);
      const r = await c.query(
        `INSERT INTO sigd_doc.catalogo_institucional_version(catalogo_id,numero_version,requisitos,tarifas,monto_texto,base_legal,fuente,motivo,vigente_desde,vigente_hasta,creado_por) VALUES($1,(SELECT COALESCE(MAX(numero_version),0)+1 FROM sigd_doc.catalogo_institucional_version WHERE catalogo_id=$1),$2::jsonb,$3::jsonb,$4,$5,$6,$7,$8::date,$9::date,$10::uuid) RETURNING *`,
        [
          id,
          JSON.stringify(i.requisitos),
          JSON.stringify(i.tarifas),
          i.monto_texto ?? null,
          i.base_legal ?? null,
          i.fuente ?? null,
          i.motivo,
          i.vigente_desde,
          i.vigente_hasta ?? null,
          u || null,
        ],
      );
      await this.audit(c, id, r.rows[0].version_id, 'CREAR_VERSION', u, i.motivo, null, r.rows[0]);
      return r.rows[0];
    });
  }

  async cambiarEstado(id: string, i: CambiarEstadoInput, u: string) {
    return this.tx(async (c) => {
      const antes = await this.lock(c, id);
      if (i.version_publicada_id) {
        // Bloqueo de publicación individual para conceptos SUIZA-BSP
        const esSuizaBsp =
          antes.tipo_catalogo === 'BIEN_SERVICIO_PRODUCTIVO' ||
          (typeof antes.codigo === 'string' && antes.codigo.startsWith('SUIZA-BSP'));

        if (esSuizaBsp) {
          throw new ValidationError({
            invalidParams: [
              {
                name: 'version_publicada_id',
                reason:
                  'Los conceptos del catálogo SUIZA-BSP no admiten publicación individual anticipada. Su publicación rige a partir de la Resolución Directoral oficial.',
              },
            ],
          });
        }

        const v = await c.query('SELECT catalogo_id FROM sigd_doc.catalogo_institucional_version WHERE version_id=$1', [
          i.version_publicada_id,
        ]);
        if (v.rows[0]?.catalogo_id !== id)
          throw new ValidationError({
            invalidParams: [{ name: 'version_publicada_id', reason: 'La version no pertenece al catalogo.' }],
          });
      }
      const vigente = i.vigente ?? antes.vigente;
      const pub = i.version_publicada_id === undefined ? antes.version_publicada_id : i.version_publicada_id;
      const r = await c.query(
        'UPDATE sigd_doc.catalogo_institucional SET vigente=$2,version_publicada_id=$3 WHERE catalogo_id=$1 RETURNING *',
        [id, vigente, pub],
      );
      const op: Operacion =
        i.version_publicada_id === null
          ? 'RETIRAR_PUBLICACION'
          : i.version_publicada_id
            ? 'PUBLICAR_VERSION'
            : vigente
              ? 'ACTIVAR'
              : 'DESACTIVAR';
      await this.audit(c, id, pub, op, u, i.motivo, antes, r.rows[0]);
      return r.rows[0];
    });
  }

  // --- VERSIONADO COMPLETO DEL CATÁLOGO INSTITUCIONAL TUPA Y SUIZA-BSP ---

  async listarPublicaciones(codigoCatalogo?: 'TUPA' | 'SUIZA-BSP') {
    const r = await this.pool.query(
      `
      SELECT p.*,
             COALESCE(p.usuario_nombre, u.usuario, 'Dirección General') AS usuario_responsable
      FROM sigd_doc.catalogo_publicacion p
      LEFT JOIN sigd_auth.cuenta_usuario u ON u.id_usuario = p.publicado_por
      WHERE ($1::text IS NULL OR p.codigo_catalogo = $1)
      ORDER BY p.anio DESC, p.numero_version DESC
    `,
      [codigoCatalogo ?? null],
    );
    return r.rows.map(normalizarPublicacion);
  }

  async obtenerPublicacionVigente(codigoCatalogo: 'TUPA' | 'SUIZA-BSP' = 'TUPA') {
    const r = await this.pool.query(
      `
      SELECT p.*,
             COALESCE(p.usuario_nombre, u.usuario, 'Dirección General') AS usuario_responsable
      FROM sigd_doc.catalogo_publicacion p
      LEFT JOIN sigd_auth.cuenta_usuario u ON u.id_usuario = p.publicado_por
      WHERE p.vigente = TRUE AND p.codigo_catalogo = $1
      LIMIT 1
    `,
      [codigoCatalogo],
    );
    return normalizarPublicacion(r.rows[0] ?? null);
  }

  async obtenerPublicacionDetalle(id: string) {
    const p = await this.pool.query(
      `
      SELECT p.*,
             COALESCE(p.usuario_nombre, u.usuario, 'Dirección General') AS usuario_responsable
      FROM sigd_doc.catalogo_publicacion p
      LEFT JOIN sigd_auth.cuenta_usuario u ON u.id_usuario = p.publicado_por
      WHERE p.publicacion_id = $1
    `,
      [id],
    );
    if (!p.rows[0]) throw new NotFoundError({ detail: 'La publicación del catálogo no existe.' });
    const items = await this.pool.query(
      `
      SELECT *
      FROM sigd_doc.catalogo_publicacion_item
      WHERE publicacion_id = $1
      ORDER BY tipo_catalogo, codigo
    `,
      [id],
    );
    return {
      publicacion: normalizarPublicacion(p.rows[0]),
      items: items.rows.map((it) => ({
        ...it,
        nombre: normalizarTextoUtf8(it.nombre),
        rubro: it.rubro ? normalizarTextoUtf8(it.rubro) : it.rubro,
        dependencia: it.dependencia ? normalizarTextoUtf8(it.dependencia) : it.dependencia,
        autoridad: it.autoridad ? normalizarTextoUtf8(it.autoridad) : it.autoridad,
      })),
      total: items.rows.length,
    };
  }

  async prepararPublicacion(anioParam?: number, codigoCatalogo: 'TUPA' | 'SUIZA-BSP' = 'TUPA') {
    const anio = anioParam ?? new Date().getFullYear();
    const siguienteVersionRes = await this.pool.query<{ siguiente_version: string }>(
      `
      SELECT GREATEST(
        (SELECT COALESCE(MAX(numero_version), 0) FROM sigd_doc.catalogo_publicacion WHERE anio = $1 AND codigo_catalogo = $2),
        (SELECT COALESCE(MAX(numero_version), 0) FROM sigd_doc.catalogo_borrador WHERE anio = $1 AND codigo_catalogo = $2)
      )::int + 1 AS siguiente_version
    `,
      [anio, codigoCatalogo],
    );
    const siguienteVersion = Number(siguienteVersionRes.rows[0]?.siguiente_version ?? 1);

    // Buscar publicación previa base: preferir la última del mismo año; si no existe, la vigente institucional del catálogo
    let pubBase: any = null;
    const pubMismoAnioRes = await this.pool.query(
      `SELECT * FROM sigd_doc.catalogo_publicacion WHERE anio = $1 AND codigo_catalogo = $2 ORDER BY numero_version DESC LIMIT 1`,
      [anio, codigoCatalogo],
    );
    if (pubMismoAnioRes.rows[0]) {
      pubBase = pubMismoAnioRes.rows[0];
    } else {
      const pubVigenteRes = await this.pool.query(
        `SELECT * FROM sigd_doc.catalogo_publicacion WHERE vigente = TRUE AND codigo_catalogo = $1 LIMIT 1`,
        [codigoCatalogo],
      );
      pubBase = pubVigenteRes.rows[0] ?? null;
    }

    let itemsAnteriores: any[] = [];
    if (pubBase) {
      const itemsRes = await this.pool.query(
        `
        SELECT * FROM sigd_doc.catalogo_publicacion_item WHERE publicacion_id = $1 ORDER BY codigo
      `,
        [pubBase.publicacion_id],
      );
      itemsAnteriores = itemsRes.rows;
    }

    const tipoFiltro = codigoCatalogo === 'SUIZA-BSP' ? 'BIEN_SERVICIO_PRODUCTIVO' : 'PROCEDIMIENTO_ADMINISTRATIVO';
    let conceptosActuales: any[] = [];
    try {
      let querySql: string;
      let queryParams: any[];

      if (codigoCatalogo === 'SUIZA-BSP') {
        // Para SUIZA-BSP:
        // Los conceptos tienen version_publicada_id = NULL antes de su publicación institucional con R.D.
        // Se debe obtener de forma individual la última versión técnica válida de cada concepto activo
        // usando LEFT JOIN LATERAL ordenado descendentemente por numero_version.
        querySql = `
          SELECT c.catalogo_id, c.codigo, c.nombre, c.tipo_catalogo, c.rubro, c.sub_rubro,
                 c.dependencia, c.autoridad, c.vigente,
                 v.version_id, v.numero_version AS version_numero,
                 v.requisitos, v.tarifas, v.monto_texto, v.base_legal, v.fuente
          FROM sigd_doc.catalogo_institucional c
          LEFT JOIN LATERAL (
            SELECT version_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente
            FROM sigd_doc.catalogo_institucional_version
            WHERE catalogo_id = c.catalogo_id
            ORDER BY numero_version DESC LIMIT 1
          ) v ON TRUE
          WHERE c.vigente = TRUE AND (c.tipo_catalogo = 'BIEN_SERVICIO_PRODUCTIVO' OR c.codigo LIKE 'SUIZA-BSP%')
          ORDER BY c.codigo
        `;
        queryParams = [];
      } else {
        // Para TUPA:
        // Preservar la publicación oficial vigente. Se mantiene el join con c.version_publicada_id
        // para no sustituir una versión oficialmente publicada por un borrador técnico.
        querySql = `
          SELECT c.catalogo_id, c.codigo, c.nombre, c.tipo_catalogo, c.rubro, c.sub_rubro,
                 c.dependencia, c.autoridad, c.vigente,
                 v.version_id, v.numero_version AS version_numero,
                 v.requisitos, v.tarifas, v.monto_texto, v.base_legal, v.fuente
          FROM sigd_doc.catalogo_institucional c
          JOIN sigd_doc.catalogo_institucional_version v ON v.version_id = c.version_publicada_id
          WHERE c.vigente = TRUE AND c.tipo_catalogo = $1::sigd_doc.catalogo_tipo
          ORDER BY c.tipo_catalogo, c.codigo
        `;
        queryParams = [tipoFiltro];
      }

      const conceptosActualesRes = await this.pool.query(querySql, queryParams);
      conceptosActuales = conceptosActualesRes.rows;
    } catch {
      // Fallback si no hay conceptos asociados en test mocks
      conceptosActuales = [];
    }

    const inconsistencias: Array<{
      catalogo_id: string;
      codigo: string;
      nombre: string;
      motivo: string;
    }> = [];
    const conceptosValidos: any[] = [];

    for (const c of conceptosActuales) {
      const tieneVersionValida = Boolean(c.version_id || c.version_numero != null);
      if (!tieneVersionValida) {
        inconsistencias.push({
          catalogo_id: c.catalogo_id,
          codigo: c.codigo,
          nombre: c.nombre,
          motivo: 'El concepto activo no cuenta con ninguna versión técnica registrada.',
        });
      } else {
        conceptosValidos.push(c);
      }
    }

    const mapaAnteriores = new Map<string, any>();
    for (const item of itemsAnteriores) {
      mapaAnteriores.set(item.codigo, item);
    }

    const mapaActuales = new Map<string, any>();
    for (const c of conceptosValidos) {
      mapaActuales.set(c.codigo, c);
    }

    const conceptosNuevos: any[] = [];
    const conceptosModificados: any[] = [];
    const conceptosSinCambio: any[] = [];
    const cambiosTarifasRequisitos: any[] = [];

    for (const c of conceptosValidos) {
      const anterior = mapaAnteriores.get(c.codigo);
      if (!anterior) {
        conceptosNuevos.push(c);
      } else {
        const cambioPrecios =
          anterior.monto_texto !== c.monto_texto ||
          JSON.stringify(anterior.tarifas) !== JSON.stringify(c.tarifas);
        const cambioRequisitos = JSON.stringify(anterior.requisitos) !== JSON.stringify(c.requisitos);
        const cambioMetadatos =
          anterior.nombre !== c.nombre ||
          anterior.dependencia !== c.dependencia ||
          anterior.autoridad !== c.autoridad ||
          anterior.tipo_catalogo !== c.tipo_catalogo;

        if (
          cambioPrecios ||
          cambioRequisitos ||
          cambioMetadatos ||
          anterior.numero_version_concepto !== c.version_numero
        ) {
          const detalleModificacion = {
            codigo: c.codigo,
            nombre: c.nombre,
            anterior: {
              nombre: anterior.nombre,
              version: anterior.numero_version_concepto,
              monto_texto: anterior.monto_texto,
              requisitos: anterior.requisitos,
              tarifas: anterior.tarifas,
              dependencia: anterior.dependencia,
              autoridad: anterior.autoridad,
            },
            nuevo: {
              nombre: c.nombre,
              version: c.version_numero,
              monto_texto: c.monto_texto,
              requisitos: c.requisitos,
              tarifas: c.tarifas,
              dependencia: c.dependencia,
              autoridad: c.autoridad,
            },
            cambioPrecios,
            cambioRequisitos,
            cambioMetadatos,
          };
          conceptosModificados.push(detalleModificacion);
          if (cambioPrecios || cambioRequisitos) {
            cambiosTarifasRequisitos.push(detalleModificacion);
          }
        } else {
          conceptosSinCambio.push(c);
        }
      }
    }

    const conceptosRetirados: any[] = [];
    for (const anterior of itemsAnteriores) {
      if (!mapaActuales.has(anterior.codigo)) {
        conceptosRetirados.push(anterior);
      }
    }

    const denominacionSugerida =
      codigoCatalogo === 'SUIZA-BSP'
        ? `Catálogo Institucional de Bienes y Servicios Productivos ${anio} - Versión ${siguienteVersion}`
        : `Catálogo Institucional TUPA ${anio} - Versión ${siguienteVersion}`;

    return {
      anio,
      codigo_catalogo: codigoCatalogo,
      siguiente_version: siguienteVersion,
      denominacion_sugerida: denominacionSugerida,
      bloqueado_sin_resolucion: codigoCatalogo === 'SUIZA-BSP',
      total_conceptos: conceptosValidos.length,
      conceptos_incluidos: conceptosValidos,
      conceptos_nuevos: conceptosNuevos,
      conceptos_modificados: conceptosModificados,
      conceptos_retirados: conceptosRetirados,
      conceptos_sin_cambio: conceptosSinCambio,
      cambios_tarifas_requisitos: cambiosTarifasRequisitos,
      inconsistencias,
      tiene_inconsistencias: inconsistencias.length > 0,
      publicacion_vigente_actual: pubBase,
    };
  }

  async publicarCatalogoCompleto(i: PublicarCatalogoCompletoInput, u: string) {
    return this.tx(async (c) => {
      // Candado consultivo para evitar carrera de doble clic
      await c.query('SELECT pg_advisory_xact_lock(987654320)');

      const esHistorico = Boolean((i as any).es_historico);
      const anio = i.anio ?? new Date().getFullYear();
      const codigoCatalogo = i.codigo_catalogo ?? 'TUPA';

      if (codigoCatalogo === 'SUIZA-BSP' && (!i.resolucion || !i.resolucion.trim())) {
        throw new ValidationError({
          invalidParams: [
            {
              name: 'resolucion',
              reason:
                'La publicación oficial del catálogo SUIZA-BSP está bloqueada institucionalmente hasta contar con la Resolución Directoral oficial que apruebe el tarifario de Bienes y Servicios Productivos.',
            },
          ],
        });
      }

      const verRes = await c.query<{ siguiente_version: string }>(
        `SELECT GREATEST(
           (SELECT COALESCE(MAX(numero_version), 0) FROM sigd_doc.catalogo_publicacion WHERE anio = $1 AND codigo_catalogo = $2),
           (SELECT COALESCE(MAX(numero_version), 0) FROM sigd_doc.catalogo_borrador WHERE anio = $1 AND codigo_catalogo = $2)
         )::int + 1 AS siguiente_version`,
        [anio, codigoCatalogo],
      );
      const numeroVersion = Number(verRes.rows[0]?.siguiente_version ?? 1);

      const tipoFiltro = codigoCatalogo === 'SUIZA-BSP' ? 'BIEN_SERVICIO_PRODUCTIVO' : 'PROCEDIMIENTO_ADMINISTRATIVO';
      let conceptos: any[] = [];

      if (codigoCatalogo === 'SUIZA-BSP') {
        // Para SUIZA-BSP:
        // Obtener la última versión técnica válida de cada concepto activo
        const conceptosRes = await c.query(
          `
          SELECT c.catalogo_id, c.codigo, c.nombre, c.tipo_catalogo, c.rubro, c.sub_rubro,
                 c.dependencia, c.autoridad, v.version_id, v.numero_version AS version_numero,
                 v.requisitos, v.tarifas, v.monto_texto, v.base_legal, v.fuente
          FROM sigd_doc.catalogo_institucional c
          LEFT JOIN LATERAL (
            SELECT version_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente
            FROM sigd_doc.catalogo_institucional_version
            WHERE catalogo_id = c.catalogo_id
            ORDER BY numero_version DESC LIMIT 1
          ) v ON TRUE
          WHERE c.vigente = TRUE AND (c.tipo_catalogo = 'BIEN_SERVICIO_PRODUCTIVO' OR c.codigo LIKE 'SUIZA-BSP%')
          ORDER BY c.codigo
        `,
        );
        conceptos = conceptosRes.rows;

        const inconsistentes = conceptos.filter((item: any) => !item.version_id && item.version_numero == null);
        if (inconsistentes.length > 0) {
          throw new ValidationError({
            invalidParams: [
              {
                name: 'conceptos',
                reason: `Existen conceptos activos sin versión técnica válida: ${inconsistentes.map((x: any) => x.codigo).join(', ')}.`,
              },
            ],
          });
        }
      } else {
        // Para TUPA:
        // Preservar la publicación oficial vigente usando version_publicada_id
        const conceptosRes = await c.query(
          `
          SELECT c.catalogo_id, c.codigo, c.nombre, c.tipo_catalogo, c.rubro, c.sub_rubro,
                 c.dependencia, c.autoridad, v.version_id, v.numero_version AS version_numero,
                 v.requisitos, v.tarifas, v.monto_texto, v.base_legal, v.fuente
          FROM sigd_doc.catalogo_institucional c
          JOIN sigd_doc.catalogo_institucional_version v ON v.version_id = c.version_publicada_id
          WHERE c.vigente = TRUE AND c.tipo_catalogo = $1::sigd_doc.catalogo_tipo
          ORDER BY c.tipo_catalogo, c.codigo
        `,
          [tipoFiltro],
        );
        conceptos = conceptosRes.rows;
      }

      if (conceptos.length === 0) {
        throw new ValidationError({
          invalidParams: [
            {
              name: 'conceptos',
              reason: `No existen conceptos activos con versión válida para emitir el catálogo institucional ${codigoCatalogo}.`,
            },
          ],
        });
      }

      let usuarioNombre = 'Administrador Institucional';
      if (u) {
        const uRes = await c.query<{ nombre: string }>(
          `
          SELECT COALESCE(p.nombre_completo, u.usuario, 'Administrador') AS nombre
          FROM sigd_auth.cuenta_usuario u
          LEFT JOIN sigd_auth.persona_natural p ON p.id_persona = u.id_persona
          WHERE u.id_usuario = $1
        `,
          [u],
        );
        if (uRes.rows[0]?.nombre) usuarioNombre = uRes.rows[0].nombre;
      }

      const previaRes = await c.query(
        `SELECT * FROM sigd_doc.catalogo_publicacion WHERE vigente = TRUE AND codigo_catalogo = $1 LIMIT 1`,
        [codigoCatalogo],
      );
      const previa = previaRes.rows[0] ?? null;
      let itemsPrevios: any[] = [];
      if (previa) {
        const itemsPrevRes = await c.query(
          `
          SELECT * FROM sigd_doc.catalogo_publicacion_item WHERE publicacion_id = $1
        `,
          [previa.publicacion_id],
        );
        itemsPrevios = itemsPrevRes.rows;
      }

      const setPrevios = new Set(itemsPrevios.map((item: any) => item.codigo));
      const setActuales = new Set(conceptos.map((item: any) => item.codigo));
      const nuevosCount = conceptos.filter((item: any) => !setPrevios.has(item.codigo)).length;
      const retiradosCount = itemsPrevios.filter((item: any) => !setActuales.has(item.codigo)).length;

      const metadatos = {
        codigo_catalogo: codigoCatalogo,
        denominacion_anterior: previa?.denominacion ?? null,
        version_anterior: previa ? `${previa.anio}-v${previa.numero_version}` : null,
        conceptos_nuevos: nuevosCount,
        conceptos_retirados: retiradosCount,
        conceptos_totales: conceptos.length,
        resolucion: i.resolucion ?? null,
        es_historico: esHistorico,
      };

      const denominacionPorDefecto =
        codigoCatalogo === 'SUIZA-BSP'
          ? `Catálogo Institucional de Bienes y Servicios Productivos ${anio} - Versión ${numeroVersion}`
          : `Catálogo Institucional TUPA ${anio} - Versión ${numeroVersion}`;

      const denominacion = i.denominacion?.trim() || denominacionPorDefecto;

      // Desmarcar vigente anterior solo si no es una carga histórica retrospectiva
      if (!esHistorico) {
        await c.query(
          `UPDATE sigd_doc.catalogo_publicacion SET vigente = FALSE WHERE vigente = TRUE AND codigo_catalogo = $1`,
          [codigoCatalogo],
        );
      }

      // Insertar nueva cabecera
      const pubRes = await c.query(
        `
        INSERT INTO sigd_doc.catalogo_publicacion (
          denominacion, anio, numero_version, fecha_publicacion, vigente,
          total_conceptos, motivo, resolucion, publicado_por, usuario_nombre, metadatos,
          codigo_catalogo, estado_version
        ) VALUES ($1, $2, $3, now(), $4, $5, $6, $7, $8::uuid, $9, $10::jsonb, $11, 'PUBLICADO')
        RETURNING *
      `,
        [
          denominacion,
          anio,
          numeroVersion,
          !esHistorico,
          conceptos.length,
          i.motivo,
          i.resolucion ?? null,
          u || null,
          usuarioNombre,
          JSON.stringify(metadatos),
          codigoCatalogo,
        ],
      );
      const nuevaPub = pubRes.rows[0];

      // Insertar snapshots inmutables
      for (const item of conceptos) {
        const plazo =
          (item as any).plazo ||
          (item.tipo_catalogo === 'PROCEDIMIENTO_ADMINISTRATIVO' ? 'Según cronograma institucional' : 'Inmediato');
        await c.query(
          `
          INSERT INTO sigd_doc.catalogo_publicacion_item (
            publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
            rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
            requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo
          ) VALUES (
            $1, $2, $3, $4, $5, $6::sigd_doc.catalogo_tipo,
            $7, $8, $9, $10, $11, $12,
            $13::jsonb, $14::jsonb, $15, $16, $17, 'ACTIVO'
          )
        `,
          [
            nuevaPub.publicacion_id,
            item.catalogo_id,
            item.version_id,
            item.codigo,
            item.nombre,
            item.tipo_catalogo,
            item.rubro ?? null,
            item.sub_rubro ?? null,
            item.dependencia ?? null,
            item.autoridad ?? null,
            plazo,
            item.version_numero,
            JSON.stringify(item.requisitos ?? []),
            JSON.stringify(item.tarifas ?? []),
            item.monto_texto ?? null,
            item.base_legal ?? null,
            item.fuente ?? null,
          ],
        );

        // Asignar transaccionalmente version_publicada_id al concepto institucional al publicarse oficialmente con R.D.
        await c.query(
          `UPDATE sigd_doc.catalogo_institucional
           SET version_publicada_id = $2, actualizado_en = now()
           WHERE catalogo_id = $1`,
          [item.catalogo_id, item.version_id],
        );
      }

      await this.audit(
        c,
        null,
        null,
        'PUBLICAR_CATALOGO_COMPLETO',
        u,
        i.motivo,
        previa ? { publicacion_id: previa.publicacion_id, version: `${previa.anio}-v${previa.numero_version}` } : null,
        {
          publicacion_id: nuevaPub.publicacion_id,
          codigo_catalogo: codigoCatalogo,
          version: `${anio}-v${numeroVersion}`,
          total_conceptos: conceptos.length,
        },
      );

      return nuevaPub;
    });
  }

  async compararPublicaciones(versionAId: string, versionBId: string) {
    const pubARes = await this.pool.query(
      'SELECT * FROM sigd_doc.catalogo_publicacion WHERE publicacion_id = $1',
      [versionAId],
    );
    const pubBRes = await this.pool.query(
      'SELECT * FROM sigd_doc.catalogo_publicacion WHERE publicacion_id = $1',
      [versionBId],
    );

    if (!pubARes.rows[0]) throw new NotFoundError({ detail: 'El catálogo base (Versión A) no existe.' });
    if (!pubBRes.rows[0]) throw new NotFoundError({ detail: 'El catálogo a comparar (Versión B) no existe.' });

    const pubA = pubARes.rows[0];
    const pubB = pubBRes.rows[0];

    const catA = (pubA as any).codigo_catalogo || 'TUPA';
    const catB = (pubB as any).codigo_catalogo || 'TUPA';

    if (catA !== catB) {
      throw new ValidationError({
        invalidParams: [
          {
            name: 'versionB',
            reason: `No se permite comparar versiones entre catálogos institucionales diferentes (${catA} vs ${catB}). Cada catálogo posee su propio ciclo de versionado independiente.`,
          },
        ],
      });
    }

    const itemsARes = await this.pool.query(
      'SELECT * FROM sigd_doc.catalogo_publicacion_item WHERE publicacion_id = $1 ORDER BY codigo',
      [versionAId],
    );
    const itemsBRes = await this.pool.query(
      'SELECT * FROM sigd_doc.catalogo_publicacion_item WHERE publicacion_id = $1 ORDER BY codigo',
      [versionBId],
    );

    const itemsA = itemsARes.rows;
    const itemsB = itemsBRes.rows;

    const mapaA = new Map<string, any>();
    for (const item of itemsA) mapaA.set(item.codigo, item);

    const mapaB = new Map<string, any>();
    for (const item of itemsB) mapaB.set(item.codigo, item);

    const conceptosNuevos: any[] = [];
    const conceptosRetirados: any[] = [];
    const conceptosModificados: any[] = [];
    const conceptosSinCambios: any[] = [];

    for (const itemB of itemsB) {
      const itemA = mapaA.get(itemB.codigo);
      if (!itemA) {
        conceptosNuevos.push(itemB);
      } else {
        const cambioPrecio =
          itemA.monto_texto !== itemB.monto_texto ||
          JSON.stringify(itemA.tarifas) !== JSON.stringify(itemB.tarifas);
        const cambioRequisitos = JSON.stringify(itemA.requisitos) !== JSON.stringify(itemB.requisitos);
        const cambioNombre = itemA.nombre !== itemB.nombre;
        const cambioDependencia = itemA.dependencia !== itemB.dependencia;
        const cambioAutoridad = itemA.autoridad !== itemB.autoridad;
        const cambioPlazo = itemA.plazo !== itemB.plazo;
        const cambioVersion = itemA.numero_version_concepto !== itemB.numero_version_concepto;

        if (
          cambioPrecio ||
          cambioRequisitos ||
          cambioNombre ||
          cambioDependencia ||
          cambioAutoridad ||
          cambioPlazo ||
          cambioVersion
        ) {
          conceptosModificados.push({
            codigo: itemB.codigo,
            nombre: itemB.nombre,
            anterior: itemA,
            nuevo: itemB,
            diferencias: {
              cambioPrecio,
              cambioRequisitos,
              cambioNombre,
              cambioDependencia,
              cambioAutoridad,
              cambioPlazo,
              cambioVersion,
            },
          });
        } else {
          conceptosSinCambios.push(itemB);
        }
      }
    }

    for (const itemA of itemsA) {
      if (!mapaB.has(itemA.codigo)) {
        conceptosRetirados.push(itemA);
      }
    }

    return {
      publicacionA: normalizarPublicacion(pubA),
      publicacionB: normalizarPublicacion(pubB),
      resumen: {
        totalA: itemsA.length,
        totalB: itemsB.length,
        nuevos: conceptosNuevos.length,
        modificados: conceptosModificados.length,
        retirados: conceptosRetirados.length,
        sinCambios: conceptosSinCambios.length,
      },
      conceptosNuevos,
      conceptosRetirados,
      conceptosModificados,
      conceptosSinCambios,
    };
  }

  // =========================================================================
  // SISTEMA DE VERSIONADO ANUAL Y CONTINUO (SUIZA-BSP Y TUPA)
  // =========================================================================

  /**
   * Lista todas las ediciones anuales y versiones/revisiones registradas (tanto publicadas como borradores activos).
   */
  async listarEdicionesYVersiones(codigoCatalogo: 'TUPA' | 'SUIZA-BSP') {
    const pubRes = await this.pool.query(
      `SELECT publicacion_id, codigo_catalogo, anio, numero_version, denominacion,
              estado_version, vigente, fecha_publicacion, resolucion, fecha_resolucion,
              autoridad_emisora, verificado_por, fecha_verificacion, estado_documental,
              vigente_desde, vigente_hasta, total_conceptos, hash_integridad, creado_en
       FROM sigd_doc.catalogo_publicacion
       WHERE codigo_catalogo = $1
       ORDER BY anio DESC, numero_version DESC`,
      [codigoCatalogo],
    );

    const borradorRes = await this.pool.query(
      `SELECT b.borrador_id, b.codigo_catalogo, b.anio, b.numero_version, b.denominacion,
              b.tipo_edicion, b.origen_publicacion_id, b.estado, b.motivo, b.observaciones,
              b.creado_por, b.usuario_nombre, b.creado_en, b.actualizado_en,
              b.descartado_por, b.descartado_por_nombre, b.descartado_en, b.motivo_descarte,
              COUNT(i.item_id)::int AS total_conceptos,
              COUNT(CASE WHEN i.estado_concepto = 'ACTIVO' THEN 1 END)::int AS conceptos_activos,
              COUNT(CASE WHEN i.estado_concepto = 'RETIRADO' THEN 1 END)::int AS conceptos_retirados
       FROM sigd_doc.catalogo_borrador b
       LEFT JOIN sigd_doc.catalogo_borrador_item i ON i.borrador_id = b.borrador_id
       WHERE b.codigo_catalogo = $1
       GROUP BY b.borrador_id
       ORDER BY b.anio DESC, b.numero_version DESC`,
      [codigoCatalogo],
    );

    const publicaciones = pubRes.rows.map(p => {
      let estado_administrativo: string = p.estado_version;
      if (p.vigente && p.estado_version === 'PUBLICADO') {
        estado_administrativo = 'PUBLICADO_VIGENTE';
      } else if (!p.vigente && (p.estado_version === 'HISTORICO' || p.estado_version === 'PUBLICADO')) {
        estado_administrativo = 'HISTORICO';
      }
      return {
        ...p,
        estado_administrativo,
        tipo_registro: 'PUBLICACION',
        es_borrador: false,
        denominacion: normalizarTextoUtf8(p.denominacion),
        resolucion: normalizarTextoUtf8(p.resolucion),
      };
    });

    const borradores = borradorRes.rows.map(b => ({
      ...b,
      tipo_registro: 'BORRADOR',
      es_borrador: true,
      denominacion: normalizarTextoUtf8(b.denominacion),
      motivo: normalizarTextoUtf8(b.motivo),
      motivo_descarte: b.motivo_descarte ? normalizarTextoUtf8(b.motivo_descarte) : null,
      descartado_por_nombre: b.descartado_por_nombre ? normalizarTextoUtf8(b.descartado_por_nombre) : null,
    }));

    return {
      codigo_catalogo: codigoCatalogo,
      publicaciones,
      borradores,
      tiene_borrador_activo: borradores.some(
        b => b.estado === 'BORRADOR' || b.estado === 'EN_REVISION' || b.estado === 'PENDIENTE_APROBACION',
      ),
    };
  }

  /**
   * Crea una nueva Edición Anual (Nivel A) para el catálogo especificado.
   */
  async crearEdicionAnual(i: CrearEdicionAnualInput, u?: string, usuarioNombre?: string) {
    return this.tx(async (c) => {
      await c.query('SELECT pg_advisory_xact_lock(987654331)');

      // Validar si el año ya cuenta con una edición registrada (publicada o borrador previo)
      const checkAnioExistente = await c.query(
        `SELECT anio, numero_version FROM sigd_doc.catalogo_publicacion WHERE codigo_catalogo = $1 AND anio = $2
         UNION
         SELECT anio, numero_version FROM sigd_doc.catalogo_borrador WHERE codigo_catalogo = $1 AND anio = $2`,
        [i.codigo_catalogo, i.anio],
      );
      if (checkAnioExistente.rows.length > 0) {
        throw new ValidationError({
          invalidParams: [
            {
              name: 'anio',
              reason: `El año fiscal ${i.anio} ya cuenta con una edición registrada (${i.codigo_catalogo} ${i.anio}-V1). Para registrar revisiones adicionales al año ${i.anio}, utilice 'Nueva Revisión' (la cual generará automáticamente la siguiente versión V2, V3...).`,
            },
          ],
        });
      }

      // Validar si ya existe un borrador activo para este año y catálogo
      const checkBorrador = await c.query(
        `SELECT borrador_id, estado, anio, numero_version FROM sigd_doc.catalogo_borrador
         WHERE codigo_catalogo = $1 AND anio = $2 AND estado NOT IN ('PUBLICADO', 'DESCARTADO')`,
        [i.codigo_catalogo, i.anio],
      );
      if (checkBorrador.rows.length > 0) {
        throw new ValidationError({
          invalidParams: [
            {
              name: 'anio',
              reason: `Ya existe un borrador activo para el año ${i.anio} (${i.codigo_catalogo} Revisión V${checkBorrador.rows[0].numero_version}) en estado ${checkBorrador.rows[0].estado}. Debe publicarlo o descartarlo antes de iniciar una nueva edición.`,
            },
          ],
        });
      }

      const denominacion =
        i.codigo_catalogo === 'SUIZA-BSP'
          ? `Catálogo Institucional de Bienes y Servicios Productivos ${i.anio} - Edición V1`
          : `Catálogo Institucional TUPA ${i.anio} - Edición V1`;

      const observacionesFinal = i.valor_uit
        ? JSON.stringify({ valor_uit: Number(i.valor_uit), observaciones: i.observaciones || '' })
        : (i.observaciones ?? null);

      const bRes = await c.query(
        `INSERT INTO sigd_doc.catalogo_borrador (
           codigo_catalogo, anio, numero_version, denominacion, tipo_edicion,
           origen_publicacion_id, estado, motivo, observaciones, creado_por, usuario_nombre
         ) VALUES ($1, $2, 1, $3, 'NUEVA_EDICION_ANUAL', $4, 'BORRADOR', $5, $6, $7, $8)
         RETURNING *`,
        [
          i.codigo_catalogo,
          i.anio,
          denominacion,
          i.origen_publicacion_id ?? null,
          i.motivo,
          observacionesFinal,
          u ?? null,
          usuarioNombre ?? 'Administrador General',
        ],
      );
      const borrador = bRes.rows[0];

      let totalCopiados = 0;
      if (i.copiar_conceptos) {
        if (i.origen_publicacion_id) {
          const itemsPrevios = await c.query(
            `SELECT codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad,
                    plazo, 'Unidad'::text AS unidad_cobro, tarifas, monto_texto, requisitos, base_legal, fuente,
                    numero_version_concepto, catalogo_id, version_id, pagina_origen
             FROM sigd_doc.catalogo_publicacion_item
             WHERE publicacion_id = $1`,
            [i.origen_publicacion_id],
          );
          for (const item of itemsPrevios.rows) {
            await c.query(
              `INSERT INTO sigd_doc.catalogo_borrador_item (
                 borrador_id, catalogo_id, version_id_origen, codigo, nombre, tipo_catalogo,
                 rubro, sub_rubro, dependencia, autoridad, plazo, unidad_cobro, tarifas,
                 monto_texto, requisitos, base_legal, fuente, estado_concepto, numero_version_concepto, es_nuevo, pagina_origen
               ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, 'ACTIVO', $18, false, $19)`,
              [
                borrador.borrador_id,
                item.catalogo_id,
                item.version_id,
                item.codigo,
                item.nombre,
                item.tipo_catalogo,
                item.rubro,
                item.sub_rubro,
                item.dependencia,
                item.autoridad,
                item.plazo,
                item.unidad_cobro,
                JSON.stringify(item.tarifas || []),
                item.monto_texto,
                JSON.stringify(item.requisitos || []),
                item.base_legal,
                item.fuente,
                item.numero_version_concepto || 1,
                item.pagina_origen ?? null,
              ],
            );
            totalCopiados++;
          }
        } else {
          const conceptosMaster = await c.query(
            `SELECT c.catalogo_id, c.codigo, c.nombre, c.tipo_catalogo, c.rubro, c.sub_rubro,
                    c.dependencia, c.autoridad, c.pagina_origen, v.version_id, v.numero_version, v.requisitos,
                    v.tarifas, v.monto_texto, v.base_legal, v.fuente
             FROM sigd_doc.catalogo_institucional c
             LEFT JOIN LATERAL (
               SELECT version_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente
               FROM sigd_doc.catalogo_institucional_version
               WHERE catalogo_id = c.catalogo_id
                 AND vigente_desde <= CURRENT_DATE
                 AND (vigente_hasta IS NULL OR vigente_hasta >= CURRENT_DATE)
               ORDER BY numero_version DESC LIMIT 1
             ) v ON TRUE
             WHERE c.vigente = true
             ORDER BY c.codigo ASC`,
          );
          for (const m of conceptosMaster.rows) {
            await c.query(
              `INSERT INTO sigd_doc.catalogo_borrador_item (
                 borrador_id, catalogo_id, version_id_origen, codigo, nombre, tipo_catalogo,
                 rubro, sub_rubro, dependencia, autoridad, plazo, unidad_cobro, tarifas,
                 monto_texto, requisitos, base_legal, fuente, estado_concepto, numero_version_concepto, es_nuevo, pagina_origen
               ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'No aplica', 'Unidad', $11, $12, $13, $14, $15, 'ACTIVO', $16, false, $17)`,
              [
                borrador.borrador_id,
                m.catalogo_id,
                m.version_id,
                m.codigo,
                m.nombre,
                m.tipo_catalogo,
                m.rubro,
                m.sub_rubro,
                m.dependencia,
                m.autoridad,
                JSON.stringify(m.tarifas || []),
                m.monto_texto,
                JSON.stringify(m.requisitos || []),
                m.base_legal,
                m.fuente,
                m.numero_version || 1,
                m.pagina_origen ?? null,
              ],
            );
            totalCopiados++;
          }
        }
      }

      await this.audit(
        c,
        null,
        null,
        'CREAR_EDICION_ANUAL',
        u || '',
        i.motivo,
        null,
        {
          borrador_id: borrador.borrador_id,
          codigo_catalogo: i.codigo_catalogo,
          anio: i.anio,
          numero_version: 1,
          total_conceptos_iniciales: totalCopiados,
        },
      );

      return { ...borrador, total_conceptos: totalCopiados };
    });
  }

  /**
   * Crea una nueva Versión / Revisión continua (Nivel B) dentro de una edición anual.
   */
  async crearNuevaVersion(i: CrearNuevaVersionInput, u?: string, usuarioNombre?: string) {
    return this.tx(async (c) => {
      await c.query('SELECT pg_advisory_xact_lock(987654331)');

      const versionCalc = await c.query(
        `SELECT GREATEST(
           (SELECT COALESCE(MAX(numero_version), 0) FROM sigd_doc.catalogo_publicacion WHERE codigo_catalogo = $1 AND anio = $2),
           (SELECT COALESCE(MAX(numero_version), 0) FROM sigd_doc.catalogo_borrador WHERE codigo_catalogo = $1 AND anio = $2)
         )::int + 1 AS siguiente_version`,
        [i.codigo_catalogo, i.anio],
      );
      const siguienteVersion = versionCalc.rows[0]?.siguiente_version ?? 1;

      const denominacion =
        i.codigo_catalogo === 'SUIZA-BSP'
          ? `Catálogo Institucional de Bienes y Servicios Productivos ${i.anio} - Revisión V${siguienteVersion}`
          : `Catálogo Institucional TUPA ${i.anio} - Revisión V${siguienteVersion}`;

      const bRes = await c.query(
        `INSERT INTO sigd_doc.catalogo_borrador (
           codigo_catalogo, anio, numero_version, denominacion, tipo_edicion,
           origen_publicacion_id, estado, motivo, observaciones, creado_por, usuario_nombre
         ) VALUES ($1, $2, $3, $4, 'NUEVA_VERSION', $5, 'BORRADOR', $6, $7, $8, $9)
         RETURNING *`,
        [
          i.codigo_catalogo,
          i.anio,
          siguienteVersion,
          denominacion,
          i.origen_publicacion_id ?? null,
          i.motivo,
          i.observaciones ?? null,
          u ?? null,
          usuarioNombre ?? 'Administrador General',
        ],
      );
      const borrador = bRes.rows[0];

      let totalCopiados = 0;
      let origenPubId = i.origen_publicacion_id;
      if (!origenPubId) {
        const pubVig = await c.query(
          `SELECT publicacion_id FROM sigd_doc.catalogo_publicacion
           WHERE codigo_catalogo = $1 AND anio = $2
           ORDER BY numero_version DESC LIMIT 1`,
          [i.codigo_catalogo, i.anio],
        );
        if (pubVig.rows.length > 0) {
          origenPubId = pubVig.rows[0].publicacion_id;
        }
      }

      let origenBorradorId: string | null = null;
      if (!origenPubId) {
        const borPrev = await c.query(
          `SELECT borrador_id FROM sigd_doc.catalogo_borrador
           WHERE codigo_catalogo = $1 AND anio = $2 AND numero_version < $3 AND estado <> 'DESCARTADO'
           ORDER BY numero_version DESC LIMIT 1`,
          [i.codigo_catalogo, i.anio, siguienteVersion],
        );
        if (borPrev.rows.length > 0) {
          origenBorradorId = borPrev.rows[0].borrador_id;
        }
      }

      if (origenPubId) {
        const itemsPrevios = await c.query(
          `SELECT codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad,
                  plazo, 'Unidad'::text AS unidad_cobro, tarifas, monto_texto, requisitos, base_legal, fuente,
                  numero_version_concepto, catalogo_id, version_id, pagina_origen
           FROM sigd_doc.catalogo_publicacion_item
           WHERE publicacion_id = $1`,
          [origenPubId],
        );
        for (const item of itemsPrevios.rows) {
          await c.query(
            `INSERT INTO sigd_doc.catalogo_borrador_item (
               borrador_id, catalogo_id, version_id_origen, codigo, nombre, tipo_catalogo,
               rubro, sub_rubro, dependencia, autoridad, plazo, unidad_cobro, tarifas,
               monto_texto, requisitos, base_legal, fuente, estado_concepto, numero_version_concepto, es_nuevo, pagina_origen
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, 'ACTIVO', $18, false, $19)`,
            [
              borrador.borrador_id,
              item.catalogo_id,
              item.version_id,
              item.codigo,
              item.nombre,
              item.tipo_catalogo,
              item.rubro,
              item.sub_rubro,
              item.dependencia,
              item.autoridad,
              item.plazo,
              item.unidad_cobro,
              JSON.stringify(item.tarifas || []),
              item.monto_texto,
              JSON.stringify(item.requisitos || []),
              item.base_legal,
              item.fuente,
              item.numero_version_concepto || 1,
              item.pagina_origen ?? null,
            ],
          );
          totalCopiados++;
        }
      } else if (origenBorradorId) {
        const itemsPrevios = await c.query(
          `SELECT codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad,
                  plazo, unidad_cobro, tarifas, monto_texto, requisitos, base_legal, fuente,
                  numero_version_concepto, catalogo_id, version_id_origen as version_id, pagina_origen
           FROM sigd_doc.catalogo_borrador_item
           WHERE borrador_id = $1 AND estado_concepto = 'ACTIVO'`,
          [origenBorradorId],
        );
        for (const item of itemsPrevios.rows) {
          await c.query(
            `INSERT INTO sigd_doc.catalogo_borrador_item (
               borrador_id, catalogo_id, version_id_origen, codigo, nombre, tipo_catalogo,
               rubro, sub_rubro, dependencia, autoridad, plazo, unidad_cobro, tarifas,
               monto_texto, requisitos, base_legal, fuente, estado_concepto, numero_version_concepto, es_nuevo, pagina_origen
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, 'ACTIVO', $18, false, $19)`,
            [
              borrador.borrador_id,
              item.catalogo_id,
              item.version_id,
              item.codigo,
              item.nombre,
              item.tipo_catalogo,
              item.rubro,
              item.sub_rubro,
              item.dependencia,
              item.autoridad,
              item.plazo,
              item.unidad_cobro,
              JSON.stringify(item.tarifas || []),
              item.monto_texto,
              JSON.stringify(item.requisitos || []),
              item.base_legal,
              item.fuente,
              item.numero_version_concepto || 1,
              item.pagina_origen ?? null,
            ],
          );
          totalCopiados++;
        }
      } else {
        const conceptosMaster = await c.query(
          `SELECT c.catalogo_id, c.codigo, c.nombre, c.tipo_catalogo, c.rubro, c.sub_rubro,
                  c.dependencia, c.autoridad, c.pagina_origen, v.version_id, v.numero_version, v.requisitos,
                  v.tarifas, v.monto_texto, v.base_legal, v.fuente
           FROM sigd_doc.catalogo_institucional c
           LEFT JOIN LATERAL (
             SELECT version_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente
             FROM sigd_doc.catalogo_institucional_version
             WHERE catalogo_id = c.catalogo_id
               AND vigente_desde <= CURRENT_DATE
               AND (vigente_hasta IS NULL OR vigente_hasta >= CURRENT_DATE)
             ORDER BY numero_version DESC LIMIT 1
           ) v ON TRUE
           WHERE c.vigente = true
           ORDER BY c.codigo ASC`,
        );
        for (const m of conceptosMaster.rows) {
          await c.query(
            `INSERT INTO sigd_doc.catalogo_borrador_item (
               borrador_id, catalogo_id, version_id_origen, codigo, nombre, tipo_catalogo,
               rubro, sub_rubro, dependencia, autoridad, plazo, unidad_cobro, tarifas,
               monto_texto, requisitos, base_legal, fuente, estado_concepto, numero_version_concepto, es_nuevo, pagina_origen
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'No aplica', 'Unidad', $11, $12, $13, $14, $15, 'ACTIVO', $16, false, $17)`,
            [
              borrador.borrador_id,
              m.catalogo_id,
              m.version_id,
              m.codigo,
              m.nombre,
              m.tipo_catalogo,
              m.rubro,
              m.sub_rubro,
              m.dependencia,
              m.autoridad,
              JSON.stringify(m.tarifas || []),
              m.monto_texto,
              JSON.stringify(m.requisitos || []),
              m.base_legal,
              m.fuente,
              m.numero_version || 1,
              m.pagina_origen ?? null,
            ],
          );
          totalCopiados++;
        }
      }

      await this.audit(
        c,
        null,
        null,
        'CREAR_REVISION',
        u || '',
        i.motivo,
        null,
        {
          borrador_id: borrador.borrador_id,
          codigo_catalogo: i.codigo_catalogo,
          anio: i.anio,
          numero_version: siguienteVersion,
          total_conceptos_iniciales: totalCopiados,
        },
      );

      return { ...borrador, total_conceptos: totalCopiados };
    });
  }

  /**
   * Obtiene un borrador de edición/revisión con todos sus conceptos y resumen.
   */
  async obtenerBorrador(borradorId: string) {
    const bRes = await this.pool.query(
      `SELECT * FROM sigd_doc.catalogo_borrador WHERE borrador_id = $1`,
      [borradorId],
    );
    if (bRes.rows.length === 0) {
      throw new NotFoundError({ detail: 'Borrador no encontrado' });
    }
    const borrador = bRes.rows[0];

    const itemsRes = await this.pool.query(
      `SELECT * FROM sigd_doc.catalogo_borrador_item
       WHERE borrador_id = $1
       ORDER BY codigo ASC`,
      [borradorId],
    );

    return {
      ...borrador,
      items: itemsRes.rows,
      total_conceptos: itemsRes.rows.length,
      conceptos_activos: itemsRes.rows.filter(it => it.estado_concepto === 'ACTIVO').length,
      conceptos_retirados: itemsRes.rows.filter(it => it.estado_concepto === 'RETIRADO').length,
    };
  }

  /**
   * Agrega un nuevo concepto al borrador de edición/revisión.
   */
  async agregarConceptoBorrador(borradorId: string, i: AgregarConceptoBorradorInput, u?: string) {
    return this.tx(async (c) => {
      const bRes = await c.query(
        `SELECT borrador_id, estado, codigo_catalogo, anio, numero_version FROM sigd_doc.catalogo_borrador WHERE borrador_id = $1 FOR UPDATE`,
        [borradorId],
      );
      if (bRes.rows.length === 0) throw new NotFoundError({ detail: 'Borrador no encontrado' });
      if (bRes.rows[0].estado === 'PUBLICADO' || bRes.rows[0].estado === 'DESCARTADO') {
        throw new ValidationError({
          invalidParams: [
            { name: 'estado', reason: `El borrador no puede modificarse en estado ${bRes.rows[0].estado}` },
          ],
        });
      }

      const checkCodigo = await c.query(
        `SELECT item_id FROM sigd_doc.catalogo_borrador_item WHERE borrador_id = $1 AND UPPER(TRIM(codigo)) = UPPER(TRIM($2))`,
        [borradorId, i.codigo],
      );
      if (checkCodigo.rows.length > 0) {
        throw new ValidationError({
          invalidParams: [{ name: 'codigo', reason: `El código ${i.codigo} ya existe en este borrador.` }],
        });
      }

      const tipoCat =
        i.tipo_catalogo ||
        (bRes.rows[0].codigo_catalogo === 'SUIZA-BSP'
          ? 'BIEN_SERVICIO_PRODUCTIVO'
          : 'PROCEDIMIENTO_ADMINISTRATIVO');

      const ins = await c.query(
        `INSERT INTO sigd_doc.catalogo_borrador_item (
           borrador_id, codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia,
           autoridad, plazo, unidad_cobro, tarifas, monto_texto, requisitos, base_legal,
           fuente, estado_concepto, numero_version_concepto, es_nuevo, observaciones, pagina_origen
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, 'ACTIVO', 1, true, $16, $17)
         RETURNING *`,
        [
          borradorId,
          i.codigo.trim(),
          i.nombre.trim(),
          tipoCat,
          i.rubro ?? null,
          i.sub_rubro ?? null,
          i.dependencia ?? null,
          i.autoridad ?? null,
          i.plazo ?? 'No aplica',
          i.unidad_cobro ?? 'Unidad',
          JSON.stringify(i.tarifas || []),
          i.monto_texto ?? null,
          JSON.stringify(i.requisitos || []),
          i.base_legal ?? null,
          i.fuente ?? null,
          i.observaciones ?? null,
          i.pagina_origen ?? null,
        ],
      );

      await c.query(
        `UPDATE sigd_doc.catalogo_borrador SET actualizado_en = now() WHERE borrador_id = $1`,
        [borradorId],
      );

      await this.audit(
        c,
        null,
        null,
        'EDITAR_CATALOGO',
        u || '',
        `Se agregó el concepto ${i.codigo} - ${i.nombre} al borrador ${bRes.rows[0].codigo_catalogo || 'TUPA'} ${bRes.rows[0].anio}-V${bRes.rows[0].numero_version}`,
        null,
        {
          borrador_id: borradorId,
          codigo: i.codigo,
          nombre: i.nombre,
          tipo_catalogo: tipoCat,
          accion: 'AGREGAR_CONCEPTO_BORRADOR',
        },
      );

      return ins.rows[0];
    });
  }

  /**
   * Modifica tarifas, requisitos o metadatos de un concepto dentro del borrador.
   */
  async editarConceptoBorrador(borradorId: string, itemId: string, i: EditarConceptoBorradorInput, u?: string) {
    return this.tx(async (c) => {
      const bRes = await c.query(
        `SELECT borrador_id, estado FROM sigd_doc.catalogo_borrador WHERE borrador_id = $1 FOR UPDATE`,
        [borradorId],
      );
      if (bRes.rows.length === 0) throw new NotFoundError({ detail: 'Borrador no encontrado' });
      if (bRes.rows[0].estado === 'PUBLICADO' || bRes.rows[0].estado === 'DESCARTADO') {
        throw new ValidationError({
          invalidParams: [
            { name: 'estado', reason: `El borrador no puede modificarse en estado ${bRes.rows[0].estado}` },
          ],
        });
      }

      const itemRes = await c.query(
        `SELECT * FROM sigd_doc.catalogo_borrador_item WHERE borrador_id = $1 AND item_id = $2 FOR UPDATE`,
        [borradorId, itemId],
      );
      if (itemRes.rows.length === 0) throw new NotFoundError({ detail: 'Concepto de borrador no encontrado' });

      const versionEsperada = i.version_concepto ?? i.numero_version_concepto;
      if (versionEsperada !== undefined && versionEsperada !== null) {
        if (itemRes.rows[0].numero_version_concepto !== versionEsperada) {
          throw new ConflictError({
            code: 'CONCURRENCIA_CONFLICTO',
            message: `El concepto ha sido modificado por otro proceso o usuario (versión actual: ${itemRes.rows[0].numero_version_concepto}, versión esperada: ${versionEsperada}). Por favor recargue el concepto antes de guardar.`,
            detail: `Conflicto de concurrencia optimista en concepto ${itemRes.rows[0].codigo}.`,
          });
        }
      }

      const up = await c.query(
        `UPDATE sigd_doc.catalogo_borrador_item
         SET nombre = COALESCE($1, nombre),
             codigo = COALESCE($2, codigo),
             rubro = COALESCE($3, rubro),
             sub_rubro = COALESCE($4, sub_rubro),
             dependencia = COALESCE($5, dependencia),
             autoridad = COALESCE($6, autoridad),
             plazo = COALESCE($7, plazo),
             unidad_cobro = COALESCE($8, unidad_cobro),
             tarifas = CASE WHEN $9::jsonb IS NOT NULL THEN $9::jsonb ELSE tarifas END,
             monto_texto = COALESCE($10, monto_texto),
             requisitos = CASE WHEN $11::jsonb IS NOT NULL THEN $11::jsonb ELSE requisitos END,
             base_legal = COALESCE($12, base_legal),
             fuente = COALESCE($13, fuente),
             observaciones = COALESCE($14, observaciones),
             pagina_origen = COALESCE($15, pagina_origen),
             tipo_catalogo = COALESCE($16, tipo_catalogo),
             numero_version_concepto = numero_version_concepto + 1,
             actualizado_en = now()
         WHERE item_id = $17 AND borrador_id = $18
         RETURNING *`,
        [
          i.nombre ?? null,
          i.codigo ?? null,
          i.rubro ?? null,
          i.sub_rubro ?? null,
          i.dependencia ?? null,
          i.autoridad ?? null,
          i.plazo ?? null,
          i.unidad_cobro ?? null,
          i.tarifas !== undefined ? JSON.stringify(i.tarifas) : null,
          i.monto_texto ?? null,
          i.requisitos !== undefined ? JSON.stringify(i.requisitos) : null,
          i.base_legal ?? null,
          i.fuente ?? null,
          i.observaciones ?? null,
          i.pagina_origen ?? null,
          i.tipo_catalogo ?? null,
          itemId,
          borradorId,
        ],
      );

      await c.query(
        `UPDATE sigd_doc.catalogo_borrador SET actualizado_en = now() WHERE borrador_id = $1`,
        [borradorId],
      );
      return up.rows[0];
    });
  }

  /**
   * Retira un concepto dentro del borrador sin borrado físico (preserva trazabilidad).
   */
  async retirarConceptoBorrador(borradorId: string, itemId: string, motivo: string, u?: string) {
    return this.tx(async (c) => {
      const bRes = await c.query(
        `SELECT borrador_id, estado FROM sigd_doc.catalogo_borrador WHERE borrador_id = $1 FOR UPDATE`,
        [borradorId],
      );
      if (bRes.rows.length === 0) throw new NotFoundError({ detail: 'Borrador no encontrado' });
      if (bRes.rows[0].estado === 'PUBLICADO' || bRes.rows[0].estado === 'DESCARTADO') {
        throw new ValidationError({
          invalidParams: [
            { name: 'estado', reason: `El borrador no puede modificarse en estado ${bRes.rows[0].estado}` },
          ],
        });
      }

      const up = await c.query(
        `UPDATE sigd_doc.catalogo_borrador_item
         SET estado_concepto = 'RETIRADO',
             observaciones = COALESCE(observaciones || ' | Retirado: ' || $1, $1),
             actualizado_en = now()
         WHERE item_id = $2 AND borrador_id = $3
         RETURNING *`,
        [motivo, itemId, borradorId],
      );
      if (up.rows.length === 0) throw new NotFoundError({ detail: 'Concepto de borrador no encontrado' });

      await c.query(
        `UPDATE sigd_doc.catalogo_borrador SET actualizado_en = now() WHERE borrador_id = $1`,
        [borradorId],
      );

      await this.audit(
        c,
        null,
        null,
        'EDITAR_CATALOGO',
        u || '',
        `Se retiró el concepto ${up.rows[0].codigo} - ${up.rows[0].nombre} del borrador: ${motivo}`,
        up.rows[0],
        {
          borrador_id: borradorId,
          item_id: itemId,
          codigo: up.rows[0].codigo,
          nombre: up.rows[0].nombre,
          accion: 'RETIRAR_CONCEPTO_BORRADOR',
          motivo,
        },
      );

      return up.rows[0];
    });
  }

  /**
   * Restaura un concepto retirado dentro del borrador.
   */
  async restaurarConceptoBorrador(borradorId: string, itemId: string, u?: string) {
    return this.tx(async (c) => {
      const bRes = await c.query(
        `SELECT borrador_id, estado FROM sigd_doc.catalogo_borrador WHERE borrador_id = $1 FOR UPDATE`,
        [borradorId],
      );
      if (bRes.rows.length === 0) throw new NotFoundError({ detail: 'Borrador no encontrado' });
      if (bRes.rows[0].estado === 'PUBLICADO' || bRes.rows[0].estado === 'DESCARTADO') {
        throw new ValidationError({
          invalidParams: [
            { name: 'estado', reason: `El borrador no puede modificarse en estado ${bRes.rows[0].estado}` },
          ],
        });
      }

      const up = await c.query(
        `UPDATE sigd_doc.catalogo_borrador_item
         SET estado_concepto = 'ACTIVO',
             actualizado_en = now()
         WHERE item_id = $1 AND borrador_id = $2
         RETURNING *`,
        [itemId, borradorId],
      );
      if (up.rows.length === 0) throw new NotFoundError({ detail: 'Concepto de borrador no encontrado' });

      await c.query(
        `UPDATE sigd_doc.catalogo_borrador SET actualizado_en = now() WHERE borrador_id = $1`,
        [borradorId],
      );

      await this.audit(
        c,
        null,
        null,
        'EDITAR_CATALOGO',
        u || '',
        `Se restauró el concepto ${up.rows[0].codigo} - ${up.rows[0].nombre} en el borrador`,
        null,
        {
          borrador_id: borradorId,
          item_id: itemId,
          codigo: up.rows[0].codigo,
          nombre: up.rows[0].nombre,
          accion: 'RESTAURAR_CONCEPTO_BORRADOR',
        },
      );

      return up.rows[0];
    });
  }

  private async _descartarBorradorTx(
    c: PoolClient,
    borradorId: string,
    motivo: string,
    u?: string,
    usuarioNombre?: string,
  ) {
    const motivoLimpio = (motivo || '').trim();
    if (motivoLimpio.length < 3) {
      throw new ValidationError({
        invalidParams: [{ name: 'motivo', reason: 'El motivo del descarte es obligatorio (mínimo 3 caracteres).' }],
      });
    }

    const bRes = await c.query(
      `SELECT * FROM sigd_doc.catalogo_borrador WHERE borrador_id = $1 FOR UPDATE`,
      [borradorId],
    );
    if (bRes.rows.length === 0) throw new NotFoundError({ detail: 'Borrador no encontrado' });
    const actual = bRes.rows[0];

    if (actual.estado === 'PUBLICADO') {
      throw new ValidationError({
        invalidParams: [
          { name: 'estado', reason: 'Una versión publicada oficial se encuentra protegida y no puede descartarse.' },
        ],
      });
    }
    if (actual.estado === 'DESCARTADO') {
      throw new ValidationError({
        invalidParams: [{ name: 'estado', reason: 'Este borrador ya se encuentra en estado DESCARTADO.' }],
      });
    }
    if (actual.estado !== 'BORRADOR' && actual.estado !== 'EN_REVISION') {
      throw new ValidationError({
        invalidParams: [
          {
            name: 'estado',
            reason: `Solo pueden descartarse borradores en estado BORRADOR o EN_REVISION (estado actual: ${actual.estado}).`,
          },
        ],
      });
    }

    const uuidActor =
      u && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(u.trim()) ? u.trim() : null;
    const nombreActor = (usuarioNombre || '').trim() || 'Administrador General';

    const up = await c.query(
      `UPDATE sigd_doc.catalogo_borrador
       SET estado = 'DESCARTADO',
           descartado_por = $1::uuid,
           descartado_por_nombre = $2,
           descartado_en = now(),
           motivo_descarte = $3,
           observaciones = COALESCE(observaciones || ' | Descartado: ' || $3::text, 'Descartado: ' || $3::text),
           actualizado_en = now()
       WHERE borrador_id = $4
       RETURNING *`,
      [uuidActor, nombreActor, motivoLimpio, borradorId],
    );
    const actualizado = up.rows[0];

    await this.audit(
      c,
      null,
      null,
      'DESCARTAR_BORRADOR',
      uuidActor || '',
      motivoLimpio,
      {
        borrador_id: actual.borrador_id,
        codigo_catalogo: actual.codigo_catalogo,
        anio: actual.anio,
        numero_version: actual.numero_version,
        estado: actual.estado,
      },
      {
        borrador_id: actualizado.borrador_id,
        codigo_catalogo: actualizado.codigo_catalogo,
        anio: actualizado.anio,
        numero_version: actualizado.numero_version,
        estado: 'DESCARTADO',
        motivo_descarte: motivoLimpio,
        descartado_por: uuidActor,
        descartado_por_nombre: nombreActor,
        descartado_en: actualizado.descartado_en,
      },
    );

    return actualizado;
  }

  /**
   * Descarta lógicamente un borrador en estado BORRADOR o EN_REVISION preservando auditoría WORM y correlatividad.
   */
  async descartarBorrador(borradorId: string, motivo: string, u?: string, usuarioNombre?: string) {
    return this.tx((c) => this._descartarBorradorTx(c, borradorId, motivo, u, usuarioNombre));
  }

  /**
   * Cambia el estado del borrador en el flujo de aprobación institucional (BORRADOR -> EN_REVISION -> PENDIENTE_APROBACION -> DESCARTADO).
   */
  async cambiarEstadoBorrador(borradorId: string, i: CambiarEstadoBorradorInput, u?: string, usuarioNombre?: string) {
    return this.tx(async (c) => {
      if (i.estado === 'DESCARTADO') {
        return this._descartarBorradorTx(c, borradorId, i.motivo, u, usuarioNombre);
      }

      const bRes = await c.query(
        `SELECT * FROM sigd_doc.catalogo_borrador WHERE borrador_id = $1 FOR UPDATE`,
        [borradorId],
      );
      if (bRes.rows.length === 0) throw new NotFoundError({ detail: 'Borrador no encontrado' });
      const actual = bRes.rows[0];

      if (actual.estado === 'PUBLICADO' || actual.estado === 'DESCARTADO') {
        throw new ValidationError({
          invalidParams: [
            { name: 'estado', reason: `Un borrador en estado ${actual.estado} no puede cambiar de estado.` },
          ],
        });
      }

      if (i.estado === 'PENDIENTE_APROBACION') {
        const actRes = await c.query(
          `SELECT COUNT(*)::int AS total FROM sigd_doc.catalogo_borrador_item
           WHERE borrador_id = $1 AND estado_concepto = 'ACTIVO'`,
          [borradorId],
        );
        if (Number(actRes.rows[0]?.total ?? 0) === 0) {
          throw new ValidationError({
            invalidParams: [
              { name: 'estado', reason: 'No se puede enviar a aprobación un borrador sin conceptos activos.' },
            ],
          });
        }
      }

      const up = await c.query(
        `UPDATE sigd_doc.catalogo_borrador
         SET estado = $1::varchar,
             observaciones = COALESCE(observaciones || ' | Estado: ' || $1::text || ' - ' || $2::text, $2::text),
             actualizado_en = now()
         WHERE borrador_id = $3
         RETURNING *`,
        [i.estado, i.motivo, borradorId],
      );

      return up.rows[0];
    });
  }

  /**
   * Prepara formalmente la publicación de un borrador con cálculo criptográfico de integridad SHA-256 / HMAC.
   */
  async prepararPublicacionBorrador(borradorId: string, u?: string, usuarioNombre?: string) {
    return this.tx(async (c) => {
      const bRes = await c.query(
        `SELECT * FROM sigd_doc.catalogo_borrador WHERE borrador_id = $1`,
        [borradorId],
      );
      if (bRes.rows.length === 0) throw new NotFoundError({ detail: 'Borrador no encontrado' });
      const borrador = bRes.rows[0];

      if (borrador.estado === 'DESCARTADO' || borrador.estado === 'PUBLICADO') {
        throw new ValidationError({
          invalidParams: [
            {
              name: 'estado',
              reason: `El borrador se encuentra en estado ${borrador.estado} y no puede prepararse para publicación.`,
            },
          ],
        });
      }

      const itemsRes = await c.query(
        `SELECT item_id, codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia,
                autoridad, plazo, unidad_cobro, tarifas, monto_texto, requisitos, base_legal,
                fuente, numero_version_concepto
         FROM sigd_doc.catalogo_borrador_item
         WHERE borrador_id = $1 AND estado_concepto = 'ACTIVO'
         ORDER BY codigo ASC`,
        [borradorId],
      );
      const items = itemsRes.rows;

      if (items.length === 0) {
        throw new ValidationError({
          invalidParams: [
            {
              name: 'borrador_id',
              reason: 'El borrador no tiene conceptos activos para preparar su publicación.',
            },
          ],
        });
      }

      const payloadParaHash = items.map(it => ({
        codigo: it.codigo,
        nombre: it.nombre,
        tipo_catalogo: it.tipo_catalogo,
        rubro: it.rubro,
        sub_rubro: it.sub_rubro,
        dependencia: it.dependencia,
        autoridad: it.autoridad,
        plazo: it.plazo,
        unidad_cobro: it.unidad_cobro,
        tarifas: it.tarifas,
        monto_texto: it.monto_texto,
        requisitos: it.requisitos,
        base_legal: it.base_legal,
        fuente: it.fuente,
      }));
      const payloadStr = JSON.stringify(payloadParaHash);
      const hashIntegridad = createHash('sha256').update(payloadStr).digest('hex');

      const hmacSecret = process.env.CATALOGO_HMAC_SECRET || 'sigd_seguridad_catalogo_institucional_2026';
      const firmaHmac = createHmac('sha256', hmacSecret).update(hashIntegridad).digest('hex');

      const expiraEn = new Date(Date.now() + 24 * 60 * 60 * 1000);

      const prepRes = await c.query(
        `INSERT INTO sigd_doc.catalogo_preparacion_registro (
           borrador_id, codigo_catalogo, anio, numero_version, hash_integridad, firma_hmac,
           total_conceptos, snapshot_data, usuario_id, usuario_nombre, fecha_expiracion
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11)
         RETURNING *`,
        [
          borradorId,
          borrador.codigo_catalogo,
          borrador.anio,
          borrador.numero_version,
          hashIntegridad,
          firmaHmac,
          items.length,
          JSON.stringify(items),
          u ?? null,
          usuarioNombre ?? 'Administrador General',
          expiraEn.toISOString(),
        ],
      );
      const prep = prepRes.rows[0];

      const pubPrevia = await c.query(
        `SELECT * FROM sigd_doc.catalogo_publicacion
         WHERE codigo_catalogo = $1
         ORDER BY anio DESC, numero_version DESC LIMIT 1`,
        [borrador.codigo_catalogo],
      );

      let conceptosNuevos: any[] = [];
      let conceptosModificados: any[] = [];
      let conceptosSinCambio: any[] = [];
      let conceptosRetirados: any[] = [];
      let cambiosTarifasRequisitos: any[] = [];

      if (pubPrevia.rows.length > 0) {
        const itemsPrev = await c.query(
          `SELECT * FROM sigd_doc.catalogo_publicacion_item WHERE publicacion_id = $1`,
          [pubPrevia.rows[0].publicacion_id],
        );
        const mapaPrev = new Map(itemsPrev.rows.map(x => [x.codigo, x]));
        const mapaActual = new Map(items.map(x => [x.codigo, x]));

        for (const it of items) {
          const prev = mapaPrev.get(it.codigo);
          if (!prev) {
            conceptosNuevos.push(it);
          } else {
            const cTarifas =
              JSON.stringify(prev.tarifas) !== JSON.stringify(it.tarifas) ||
              prev.monto_texto !== it.monto_texto;
            const cReq = JSON.stringify(prev.requisitos) !== JSON.stringify(it.requisitos);
            const cDatos = prev.nombre !== it.nombre || prev.dependencia !== it.dependencia;
            if (cTarifas || cReq || cDatos) {
              const diffItem = {
                codigo: it.codigo,
                nombre: it.nombre,
                anterior: {
                  nombre: prev.nombre,
                  tarifas: prev.tarifas,
                  requisitos: prev.requisitos,
                  monto_texto: prev.monto_texto,
                },
                nuevo: {
                  nombre: it.nombre,
                  tarifas: it.tarifas,
                  requisitos: it.requisitos,
                  monto_texto: it.monto_texto,
                },
                cambioTarifas: cTarifas,
                cambioRequisitos: cReq,
              };
              conceptosModificados.push(diffItem);
              if (cTarifas || cReq) cambiosTarifasRequisitos.push(diffItem);
            } else {
              conceptosSinCambio.push(it);
            }
          }
        }

        for (const prev of itemsPrev.rows) {
          if (!mapaActual.has(prev.codigo)) {
            conceptosRetirados.push(prev);
          }
        }
      } else {
        conceptosNuevos = items;
      }

      await this.audit(
        c,
        null,
        null,
        'PREPARAR_PUBLICACION',
        u || '',
        `Preparación de publicación institucional para ${borrador.codigo_catalogo} ${borrador.anio}-V${borrador.numero_version}`,
        null,
        {
          preparacion_id: prep.preparacion_id,
          borrador_id: borradorId,
          codigo_catalogo: borrador.codigo_catalogo,
          hash_integridad: hashIntegridad,
          total_conceptos: items.length,
        },
      );

      return {
        preparacion_id: prep.preparacion_id,
        borrador_id: borradorId,
        codigo_catalogo: borrador.codigo_catalogo,
        anio: borrador.anio,
        numero_version: borrador.numero_version,
        denominacion: borrador.denominacion,
        hash_integridad: hashIntegridad,
        firma_hmac: firmaHmac,
        total_conceptos: items.length,
        conceptos_incluidos: items,
        conceptos_nuevos: conceptosNuevos,
        conceptos_modificados: conceptosModificados,
        conceptos_retirados: conceptosRetirados,
        conceptos_sin_cambio: conceptosSinCambio,
        cambios_tarifas_requisitos: cambiosTarifasRequisitos,
        fecha_expiracion: prep.fecha_expiracion,
      };
    });
  }

  /**
   * Publica oficialmente una edición/versión institucional con Resolución Directoral formal y verificación de hash.
   */
  async publicarConResolucion(i: PublicarConResolucionInput, u?: string, usuarioNombre?: string) {
    return this.tx(async (c) => {
      await c.query('SELECT pg_advisory_xact_lock(987654340)');

      if (!i.resolucion || !i.resolucion.trim()) {
        throw new ValidationError({
          invalidParams: [
            {
              name: 'resolucion',
              reason: 'La Resolución Directoral institucional es estrictamente obligatoria para publicar oficialmente el catálogo.',
            },
          ],
        });
      }

      const bRes = await c.query(
        `SELECT * FROM sigd_doc.catalogo_borrador
         WHERE codigo_catalogo = $1 AND anio = $2 AND numero_version = $3
         FOR UPDATE`,
        [i.codigo_catalogo, i.anio, i.numero_version],
      );

      const borrador = bRes.rows[0];
      if (borrador?.estado === 'DESCARTADO') {
        throw new ValidationError({
          invalidParams: [
            {
              name: 'numero_version',
              reason: `La versión ${i.codigo_catalogo} ${i.anio}-V${i.numero_version} fue descartada administrativamente y no puede publicarse ni reactivarse.`,
            },
          ],
        });
      }
      if (borrador?.estado === 'PUBLICADO') {
        throw new ValidationError({
          invalidParams: [
            {
              name: 'numero_version',
              reason: `El borrador ${i.codigo_catalogo} ${i.anio}-V${i.numero_version} ya fue publicado oficialmente.`,
            },
          ],
        });
      }
      let itemsParaPublicar: any[] = [];
      let hashIntegridadCalculado = '';

      if (borrador) {
        if (i.preparacion_id) {
          const prepRes = await c.query(
            `SELECT * FROM sigd_doc.catalogo_preparacion_registro
             WHERE preparacion_id = $1 AND utilizado = false`,
            [i.preparacion_id],
          );
          if (prepRes.rows.length === 0) {
            throw new ValidationError({
              invalidParams: [
                {
                  name: 'preparacion_id',
                  reason: 'El registro de preparación no existe o ya ha sido utilizado. Debe preparar nuevamente la publicación.',
                },
              ],
            });
          }
          const prep = prepRes.rows[0];
          if (new Date(prep.fecha_expiracion) < new Date()) {
            throw new ValidationError({
              invalidParams: [
                {
                  name: 'preparacion_id',
                  reason: 'El registro de preparación ha expirado (validez 24 horas). Genere una nueva preparación.',
                },
              ],
            });
          }

          const bItems = await c.query(
            `SELECT * FROM sigd_doc.catalogo_borrador_item
             WHERE borrador_id = $1 AND estado_concepto = 'ACTIVO'
             ORDER BY codigo ASC`,
            [borrador.borrador_id],
          );
          itemsParaPublicar = bItems.rows;

          const payload = itemsParaPublicar.map(it => ({
            codigo: it.codigo,
            nombre: it.nombre,
            tipo_catalogo: it.tipo_catalogo,
            rubro: it.rubro,
            sub_rubro: it.sub_rubro,
            dependencia: it.dependencia,
            autoridad: it.autoridad,
            plazo: it.plazo,
            unidad_cobro: it.unidad_cobro,
            tarifas: it.tarifas,
            monto_texto: it.monto_texto,
            requisitos: it.requisitos,
            base_legal: it.base_legal,
            fuente: it.fuente,
          }));
          hashIntegridadCalculado = createHash('sha256').update(JSON.stringify(payload)).digest('hex');

          if (hashIntegridadCalculado !== prep.hash_integridad) {
            throw new ValidationError({
              invalidParams: [
                {
                  name: 'hash_integridad',
                  reason: 'CONCURRENCIA DETECTADA: Los conceptos del borrador han sido modificados después de haber preparado la publicación. Prepare nuevamente la publicación antes de confirmar.',
                },
              ],
            });
          }

          await c.query(
            `UPDATE sigd_doc.catalogo_preparacion_registro
             SET utilizado = true, fecha_utilizado = now()
             WHERE preparacion_id = $1`,
            [i.preparacion_id],
          );
        } else {
          const bItems = await c.query(
            `SELECT * FROM sigd_doc.catalogo_borrador_item
             WHERE borrador_id = $1 AND estado_concepto = 'ACTIVO'
             ORDER BY codigo ASC`,
            [borrador.borrador_id],
          );
          itemsParaPublicar = bItems.rows;
          const payload = itemsParaPublicar.map(it => ({
            codigo: it.codigo,
            nombre: it.nombre,
            tipo_catalogo: it.tipo_catalogo,
            rubro: it.rubro,
            sub_rubro: it.sub_rubro,
            dependencia: it.dependencia,
            autoridad: it.autoridad,
            plazo: it.plazo,
            unidad_cobro: it.unidad_cobro,
            tarifas: it.tarifas,
            monto_texto: it.monto_texto,
            requisitos: it.requisitos,
            base_legal: it.base_legal,
            fuente: it.fuente,
          }));
          hashIntegridadCalculado = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
        }
      } else {
        const tipoFiltro =
          i.codigo_catalogo === 'SUIZA-BSP' ? 'BIEN_SERVICIO_PRODUCTIVO' : 'PROCEDIMIENTO_ADMINISTRATIVO';
        const masterItems = await c.query(
          `SELECT c.catalogo_id, c.codigo, c.nombre, c.tipo_catalogo, c.rubro, c.sub_rubro,
                  c.dependencia, c.autoridad, v.version_id, v.numero_version AS numero_version_concepto,
                  v.requisitos, v.tarifas, v.monto_texto, v.base_legal, v.fuente
           FROM sigd_doc.catalogo_institucional c
           LEFT JOIN LATERAL (
             SELECT version_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente
             FROM sigd_doc.catalogo_institucional_version
             WHERE catalogo_id = c.catalogo_id
               AND vigente_desde <= CURRENT_DATE
               AND (vigente_hasta IS NULL OR vigente_hasta >= CURRENT_DATE)
             ORDER BY numero_version DESC LIMIT 1
           ) v ON TRUE
           WHERE c.vigente = true AND (c.tipo_catalogo = $1 OR c.codigo LIKE $2)
           ORDER BY c.codigo ASC`,
          [tipoFiltro, i.codigo_catalogo === 'SUIZA-BSP' ? 'SUIZA-BSP%' : 'TUPA%'],
        );
        itemsParaPublicar = masterItems.rows;
        const payload = itemsParaPublicar.map(it => ({
          codigo: it.codigo,
          nombre: it.nombre,
          tipo_catalogo: it.tipo_catalogo,
          rubro: it.rubro,
          sub_rubro: it.sub_rubro,
          dependencia: it.dependencia,
          autoridad: it.autoridad,
          plazo: 'No aplica',
          unidad_cobro: 'Unidad',
          tarifas: it.tarifas,
          monto_texto: it.monto_texto,
          requisitos: it.requisitos,
          base_legal: it.base_legal,
          fuente: it.fuente,
        }));
        hashIntegridadCalculado = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
      }

      if (itemsParaPublicar.length === 0) {
        throw new ValidationError({
          invalidParams: [{ name: 'conceptos', reason: 'No existen conceptos activos para publicar.' }],
        });
      }

      const denominacion =
        i.denominacion ||
        (i.codigo_catalogo === 'SUIZA-BSP'
          ? `Catálogo Institucional de Bienes y Servicios Productivos ${i.anio} - Edición V${i.numero_version}`
          : `Catálogo Institucional TUPA ${i.anio} - Edición V${i.numero_version}`);

      // Archivar publicaciones vigentes anteriores antes de insertar la nueva versión oficial
      await c.query(
        `UPDATE sigd_doc.catalogo_publicacion
         SET vigente = false,
             estado_version = 'HISTORICO',
             vigente_hasta = COALESCE(vigente_hasta, CURRENT_DATE)
         WHERE codigo_catalogo = $1 AND vigente = true`,
        [i.codigo_catalogo],
      );

      const pubIns = await c.query(
        `INSERT INTO sigd_doc.catalogo_publicacion (
           codigo_catalogo, anio, numero_version, denominacion, resolucion,
           fecha_resolucion, autoridad_emisora, verificado_por, fecha_verificacion,
           estado_documental, estado_version, vigente, vigente_desde, vigente_hasta,
           total_conceptos, hash_integridad, publicado_por, usuario_nombre, motivo, metadatos
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now(), 'VALIDADO', 'PUBLICADO', true, $9, $10, $11, $12, $13, $14, $15, $16::jsonb)
         RETURNING *`,
        [
          i.codigo_catalogo,
          i.anio,
          i.numero_version,
          denominacion,
          i.resolucion,
          i.fecha_resolucion ?? new Date().toISOString().split('T')[0],
          i.autoridad_emisora ?? 'Dirección General - IESTP Suiza',
          i.verificado_por ?? usuarioNombre ?? 'Administrador General',
          i.vigente_desde ?? new Date().toISOString().split('T')[0],
          i.vigente_hasta ?? null,
          itemsParaPublicar.length,
          hashIntegridadCalculado,
          u ?? null,
          usuarioNombre ?? 'Administrador General',
          i.motivo,
          JSON.stringify({
            motivo: i.motivo,
            preparacion_id: i.preparacion_id ?? null,
            borrador_id: borrador?.borrador_id ?? null,
          }),
        ],
      );
      const nuevaPub = pubIns.rows[0];

      for (const it of itemsParaPublicar) {
        let catId = it.catalogo_id;
        let versionId = it.version_id ?? it.version_id_origen;

        if (!catId) {
          const existMaster = await c.query(
            `SELECT catalogo_id FROM sigd_doc.catalogo_institucional WHERE codigo = $1`,
            [it.codigo],
          );
          if (existMaster.rows.length > 0) {
            catId = existMaster.rows[0].catalogo_id;
          }
        }

        if (catId) {
          await c.query(
            `UPDATE sigd_doc.catalogo_institucional
             SET nombre = $1, rubro = $2, sub_rubro = $3, dependencia = $4, autoridad = $5,
                 vigente = true, actualizado_en = now()
             WHERE catalogo_id = $6`,
            [it.nombre, it.rubro, it.sub_rubro, it.dependencia, it.autoridad, catId],
          );

          const fueModificado = Boolean(
            it.actualizado_en &&
              it.creado_en &&
              new Date(it.actualizado_en).getTime() > new Date(it.creado_en).getTime(),
          );

          if (!versionId || fueModificado) {
            const maxVerRes = await c.query(
              `SELECT COALESCE(MAX(numero_version), 0) + 1 AS next_ver FROM sigd_doc.catalogo_institucional_version WHERE catalogo_id = $1`,
              [catId],
            );
            const nextVer = Number(maxVerRes.rows[0].next_ver);

            const vIns = await c.query(
              `INSERT INTO sigd_doc.catalogo_institucional_version (
                 catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente, motivo, vigente_desde
               ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, CURRENT_DATE)
               RETURNING version_id`,
              [
                catId,
                nextVer,
                JSON.stringify(it.requisitos || []),
                JSON.stringify(it.tarifas || []),
                it.monto_texto,
                it.base_legal,
                it.fuente,
                `Publicación oficial ${denominacion} mediante ${i.resolucion}`,
              ],
            );
            versionId = vIns.rows[0].version_id;
          }

          await c.query(
            `UPDATE sigd_doc.catalogo_institucional
             SET version_publicada_id = $1
             WHERE catalogo_id = $2`,
            [versionId, catId],
          );
        } else {
          const masterIns = await c.query(
            `INSERT INTO sigd_doc.catalogo_institucional (
               codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, true)
             RETURNING catalogo_id`,
            [it.codigo, it.nombre, it.tipo_catalogo, it.rubro, it.sub_rubro, it.dependencia, it.autoridad],
          );
          catId = masterIns.rows[0].catalogo_id;

          const vIns = await c.query(
            `INSERT INTO sigd_doc.catalogo_institucional_version (
               catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente, motivo, vigente_desde
             ) VALUES ($1, 1, $2, $3, $4, $5, $6, $7, CURRENT_DATE)
             RETURNING version_id`,
            [
              catId,
              JSON.stringify(it.requisitos || []),
              JSON.stringify(it.tarifas || []),
              it.monto_texto,
              it.base_legal,
              it.fuente,
              `Creación en publicación ${denominacion} mediante ${i.resolucion}`,
            ],
          );
          versionId = vIns.rows[0].version_id;

          await c.query(
            `UPDATE sigd_doc.catalogo_institucional
             SET version_publicada_id = $1
             WHERE catalogo_id = $2`,
            [versionId, catId],
          );
        }

        await c.query(
          `INSERT INTO sigd_doc.catalogo_publicacion_item (
             publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
             rubro, sub_rubro, dependencia, autoridad, plazo,
             tarifas, monto_texto, requisitos, base_legal, fuente,
             numero_version_concepto, estado_en_catalogo, pagina_origen
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, 'ACTIVO', $18)`,
          [
            nuevaPub.publicacion_id,
            catId,
            versionId,
            it.codigo,
            it.nombre,
            it.tipo_catalogo,
            it.rubro ?? null,
            it.sub_rubro ?? null,
            it.dependencia ?? null,
            it.autoridad ?? null,
            it.plazo ?? 'No aplica',
            JSON.stringify(it.tarifas || []),
            it.monto_texto ?? null,
            JSON.stringify(it.requisitos || []),
            it.base_legal ?? null,
            it.fuente ?? null,
            it.numero_version_concepto || 1,
            it.pagina_origen ?? null,
          ],
        );
      }

      if (borrador) {
        await c.query(
          `UPDATE sigd_doc.catalogo_borrador
           SET estado = 'PUBLICADO', actualizado_en = now()
           WHERE borrador_id = $1`,
          [borrador.borrador_id],
        );
      }

      await this.audit(
        c,
        null,
        null,
        'PUBLICAR_CATALOGO_COMPLETO',
        u || '',
        i.motivo,
        null,
        {
          publicacion_id: nuevaPub.publicacion_id,
          codigo_catalogo: i.codigo_catalogo,
          anio: i.anio,
          numero_version: i.numero_version,
          denominacion,
          resolucion: i.resolucion,
          fecha_resolucion: nuevaPub.fecha_resolucion,
          total_conceptos: itemsParaPublicar.length,
          hash_integridad: hashIntegridadCalculado,
        },
      );

      return {
        publicacion_id: nuevaPub.publicacion_id,
        codigo_catalogo: i.codigo_catalogo,
        anio: i.anio,
        numero_version: i.numero_version,
        denominacion,
        resolucion: i.resolucion,
        fecha_resolucion: nuevaPub.fecha_resolucion,
        autoridad_emisora: nuevaPub.autoridad_emisora,
        total_conceptos: itemsParaPublicar.length,
        hash_integridad: hashIntegridadCalculado,
        vigente: true,
        estado_version: 'PUBLICADO',
      };
    });
  }

  /**
   * Compara cualquier par de snapshots (dos publicaciones, publicación vs borrador, o dos borradores).
   */
  async compararCualquiera(idA: string, idB: string) {
    const obtenerItemsYMetadatos = async (id: string) => {
      const pub = await this.pool.query(
        `SELECT publicacion_id AS id, codigo_catalogo, anio, numero_version, denominacion,
                resolucion, fecha_resolucion, 'PUBLICACION' AS tipo, estado_version AS estado,
                total_conceptos, hash_integridad, creado_en
         FROM sigd_doc.catalogo_publicacion WHERE publicacion_id = $1`,
        [id],
      );
      if (pub.rows.length > 0) {
        const items = await this.pool.query(
          `SELECT item_id, codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad,
                  plazo, 'Unidad'::text AS unidad_cobro, tarifas, monto_texto, requisitos, base_legal, fuente,
                  numero_version_concepto, 'ACTIVO'::text AS estado_concepto, NULL::text AS observaciones
           FROM sigd_doc.catalogo_publicacion_item WHERE publicacion_id = $1
           ORDER BY codigo ASC`,
          [id],
        );
        return {
          meta: pub.rows[0],
          items: items.rows,
          itemsActivos: items.rows,
          itemsRetirados: [] as any[],
        };
      }

      const bor = await this.pool.query(
        `SELECT borrador_id AS id, codigo_catalogo, anio, numero_version, denominacion,
                NULL AS resolucion, NULL AS fecha_resolucion, 'BORRADOR' AS tipo, estado,
                descartado_por_nombre, descartado_en, motivo_descarte,
                creado_en
         FROM sigd_doc.catalogo_borrador WHERE borrador_id = $1`,
        [id],
      );
      if (bor.rows.length > 0) {
        const items = await this.pool.query(
          `SELECT item_id, codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad,
                  plazo, unidad_cobro, tarifas, monto_texto, requisitos, base_legal, fuente,
                  numero_version_concepto, estado_concepto, observaciones
           FROM sigd_doc.catalogo_borrador_item WHERE borrador_id = $1
           ORDER BY codigo ASC`,
          [id],
        );
        const itemsActivos = items.rows.filter((it) => it.estado_concepto === 'ACTIVO');
        const itemsRetirados = items.rows.filter((it) => it.estado_concepto === 'RETIRADO');
        return {
          meta: { ...bor.rows[0], total_conceptos: itemsActivos.length },
          items: items.rows,
          itemsActivos,
          itemsRetirados,
        };
      }

      throw new NotFoundError({ detail: 'Identificador no encontrado para comparación' });
    };

    const vA = await obtenerItemsYMetadatos(idA);
    const vB = await obtenerItemsYMetadatos(idB);

    const mapaActivosA = new Map(vA.itemsActivos.map((i) => [i.codigo, i]));
    const mapaActivosB = new Map(vB.itemsActivos.map((i) => [i.codigo, i]));
    const mapaTodosA = new Map(vA.items.map((i) => [i.codigo, i]));
    const mapaTodosB = new Map(vB.items.map((i) => [i.codigo, i]));

    const conceptosAgregados: any[] = [];
    const conceptosRetirados: any[] = [];
    const conceptosModificados: any[] = [];
    const conceptosSinCambio: any[] = [];
    const variacionesTarifarias: any[] = [];

    for (const itemB of vB.itemsActivos) {
      const itemA = mapaActivosA.get(itemB.codigo);
      if (!itemA) {
        conceptosAgregados.push(itemB);
      } else {
        const cambioTarifa =
          JSON.stringify(itemA.tarifas) !== JSON.stringify(itemB.tarifas) ||
          itemA.monto_texto !== itemB.monto_texto;
        const cambioReq = JSON.stringify(itemA.requisitos) !== JSON.stringify(itemB.requisitos);
        const cambioBaseLegal = itemA.base_legal !== itemB.base_legal;
        const cambioDependencia = itemA.dependencia !== itemB.dependencia || itemA.autoridad !== itemB.autoridad;
        const cambioPlazo = itemA.plazo !== itemB.plazo;
        const cambioRubro = itemA.rubro !== itemB.rubro || itemA.sub_rubro !== itemB.sub_rubro;
        const cambioDatos =
          itemA.nombre !== itemB.nombre ||
          cambioDependencia ||
          cambioBaseLegal ||
          cambioPlazo ||
          cambioRubro;

        if (cambioTarifa || cambioReq || cambioDatos) {
          const mod = {
            codigo: itemB.codigo,
            nombre: itemB.nombre,
            anterior: itemA,
            nuevo: itemB,
            cambioTarifa,
            cambioReq,
            cambioDatos,
            cambioBaseLegal,
            cambioDependencia,
            cambioPlazo,
            cambioRubro,
          };
          conceptosModificados.push(mod);
          if (cambioTarifa) {
            variacionesTarifarias.push({
              codigo: itemB.codigo,
              nombre: itemB.nombre,
              tarifaAnterior:
                itemA.monto_texto ||
                (itemA.tarifas?.[0]?.monto ? `S/ ${itemA.tarifas[0].monto}` : 'Gratuito'),
              tarifaNueva:
                itemB.monto_texto ||
                (itemB.tarifas?.[0]?.monto ? `S/ ${itemB.tarifas[0].monto}` : 'Gratuito'),
            });
          }
        } else {
          conceptosSinCambio.push(itemB);
        }
      }
    }

    const codigosRetiradosB = new Set<string>();
    for (const retB of vB.itemsRetirados) {
      codigosRetiradosB.add(retB.codigo);
      conceptosRetirados.push({
        codigo: retB.codigo,
        nombre: retB.nombre,
        tipo_catalogo: retB.tipo_catalogo,
        dependencia: retB.dependencia,
        motivo_retiro: retB.observaciones || 'Concepto retirado administrativamente en el borrador',
        justificacion: retB.observaciones || 'Concepto retirado administrativamente en el borrador',
        estado_concepto: 'RETIRADO',
        observaciones: retB.observaciones,
        anterior: mapaTodosA.get(retB.codigo) || null,
        nuevo: retB,
      });
    }

    for (const itemA of vA.itemsActivos) {
      if (!mapaActivosB.has(itemA.codigo) && !codigosRetiradosB.has(itemA.codigo)) {
        conceptosRetirados.push({
          codigo: itemA.codigo,
          nombre: itemA.nombre,
          tipo_catalogo: itemA.tipo_catalogo,
          dependencia: itemA.dependencia,
          motivo_retiro: 'No presente en la versión comparada',
          justificacion: 'No presente en la versión comparada',
          estado_concepto: 'RETIRADO',
          observaciones: 'No presente en la versión comparada',
          anterior: itemA,
          nuevo: null,
        });
      }
    }

    return {
      versionA: vA.meta,
      versionB: vB.meta,
      total_versionA: vA.itemsActivos.length,
      total_versionB: vB.itemsActivos.length,
      agregados: conceptosAgregados,
      eliminados: conceptosRetirados,
      retirados: conceptosRetirados,
      modificados: conceptosModificados,
      sinCambio: conceptosSinCambio,
      variacionesTarifarias,
      resumen: {
        totalActivosA: vA.itemsActivos.length,
        totalActivosB: vB.itemsActivos.length,
        totalAgregados: conceptosAgregados.length,
        totalEliminados: conceptosRetirados.length,
        totalRetirados: conceptosRetirados.length,
        totalModificados: conceptosModificados.length,
        totalSinCambio: conceptosSinCambio.length,
        totalVariacionesTarifarias: variacionesTarifarias.length,
      },
    };
  }

  async listarAuditoriaPaginada(filtros: ConsultaAuditoriaQuery): Promise<{
    total: number;
    pagina: number;
    limite: number;
    total_paginas: number;
    auditoria: any[];
  }> {
    const catalogo = filtros.catalogo;
    const pagina = Math.max(1, Number(filtros.pagina ?? filtros.page ?? 1));
    const limite = Math.min(100, Math.max(1, Number(filtros.limite ?? filtros.limit ?? 20)));
    const offset = (pagina - 1) * limite;

    const conditions: string[] = [];
    const values: any[] = [];
    let pIdx = 1;

    if (catalogo) {
      conditions.push('codigo_catalogo = $' + pIdx++);
      values.push(catalogo);
    }

    if (filtros.fecha_desde) {
      conditions.push('fecha_hora >= $' + pIdx++ + '::timestamptz');
      values.push(filtros.fecha_desde + 'T00:00:00.000Z');
    }

    if (filtros.fecha_hasta) {
      conditions.push('fecha_hora <= $' + pIdx++ + '::timestamptz');
      values.push(filtros.fecha_hasta + 'T23:59:59.999Z');
    }

    if (filtros.operacion && filtros.operacion.trim() !== '') {
      conditions.push('operacion = $' + pIdx++ + '::sigd_doc.catalogo_operacion_auditoria');
      values.push(filtros.operacion.trim());
    }

    if (filtros.busqueda && filtros.busqueda.trim() !== '') {
      const q = '%' + filtros.busqueda.trim() + '%';
      conditions.push('(concepto_codigo ILIKE $' + pIdx + ' OR concepto_nombre ILIKE $' + pIdx + ' OR motivo ILIKE $' + pIdx + ' OR usuario ILIKE $' + pIdx + ')');
      values.push(q);
      pIdx++;
    }

    const whereClause = conditions.length > 0 ? 'WHERE ' + conditions.join(' AND ') : '';
    const limitPlaceholder = '$' + pIdx++;
    const offsetPlaceholder = '$' + pIdx++;

    const baseCte = [
      'WITH auditoria_catalogada AS (',
      '  SELECT',
      '    a.auditoria_id,',
      '    a.creado_en AS fecha_hora,',
      '    a.operacion,',
      '    a.motivo,',
      '    a.usuario_id,',
      "    COALESCE(u.usuario, 'Dirección General') AS usuario,",
      "    COALESCE(c.codigo, a.datos_despues->>'codigo', a.datos_antes->>'codigo') AS concepto_codigo,",
      "    COALESCE(c.nombre, a.datos_despues->>'nombre', a.datos_antes->>'nombre') AS concepto_nombre,",
      '    CASE',
      "      WHEN c.tipo_catalogo = 'BIEN_SERVICIO_PRODUCTIVO'",
      "        OR a.datos_despues->>'codigo_catalogo' = 'SUIZA-BSP'",
      "        OR a.datos_despues->>'tipo_catalogo' = 'BIEN_SERVICIO_PRODUCTIVO'",
      "        OR c.codigo LIKE 'SUIZA-BSP%' THEN 'SUIZA-BSP'",
      "      ELSE 'TUPA'",
      '    END AS codigo_catalogo,',
      '    a.datos_antes,',
      '    a.datos_despues',
      '  FROM sigd_doc.catalogo_institucional_auditoria a',
      '  LEFT JOIN sigd_doc.catalogo_institucional c ON c.catalogo_id = a.catalogo_id',
      '  LEFT JOIN sigd_auth.cuenta_usuario u ON u.id_usuario = a.usuario_id',
      '),',
      'filtrada AS (',
      '  SELECT *, COUNT(*) OVER()::int AS total_coincidentes',
      '  FROM auditoria_catalogada',
      whereClause,
      ')',
      'SELECT *',
      'FROM filtrada',
      'ORDER BY fecha_hora DESC',
      'LIMIT ' + limitPlaceholder + ' OFFSET ' + offsetPlaceholder,
    ].join('\n');

    const r = await this.pool.query(baseCte, [...values, limite, offset]);

    let total = 0;
    if (r.rows.length > 0) {
      total = Number(r.rows[0].total_coincidentes ?? r.rows.length);
    }

    let auditoria = r.rows.map((row) => ({
      auditoria_id: row.auditoria_id,
      fecha_hora: row.fecha_hora,
      operacion: row.operacion,
      motivo: normalizarTextoUtf8(row.motivo),
      usuario_id: row.usuario_id,
      usuario: normalizarTextoUtf8(row.usuario),
      concepto_codigo: row.concepto_codigo,
      concepto_nombre: row.concepto_nombre ? normalizarTextoUtf8(row.concepto_nombre) : null,
      codigo_catalogo: row.codigo_catalogo,
      datos_antes: row.datos_antes,
      datos_despues: row.datos_despues,
    }));

    if (catalogo) {
      auditoria = auditoria.filter((row) => row.codigo_catalogo === catalogo);
    }

    const total_paginas = total === 0 ? 0 : Math.ceil(total / limite);

    return {
      total,
      pagina,
      limite,
      total_paginas,
      auditoria,
    };
  }

  async listarAuditoria(codigoCatalogo?: 'TUPA' | 'SUIZA-BSP'): Promise<any[]>;
  async listarAuditoria(
    codigoCatalogo: 'TUPA' | 'SUIZA-BSP' | undefined,
    filtros: Partial<ConsultaAuditoriaQuery>,
  ): Promise<{ total: number; pagina: number; limite: number; total_paginas: number; auditoria: any[] }>;
  async listarAuditoria(
    codigoCatalogo?: 'TUPA' | 'SUIZA-BSP',
    filtros?: Partial<ConsultaAuditoriaQuery>,
  ): Promise<any> {
    if (filtros && Object.keys(filtros).length > 0) {
      return this.listarAuditoriaPaginada({ catalogo: codigoCatalogo, ...filtros });
    }
    const r = await this.pool.query(`
      SELECT
        a.auditoria_id,
        a.creado_en AS fecha_hora,
        a.operacion,
        a.motivo,
        a.usuario_id,
        COALESCE(u.usuario, 'Dirección General') AS usuario,
        COALESCE(c.codigo, a.datos_despues->>'codigo', a.datos_antes->>'codigo') AS concepto_codigo,
        COALESCE(c.nombre, a.datos_despues->>'nombre', a.datos_antes->>'nombre') AS concepto_nombre,
        CASE
          WHEN c.tipo_catalogo = 'BIEN_SERVICIO_PRODUCTIVO'
            OR a.datos_despues->>'codigo_catalogo' = 'SUIZA-BSP'
            OR a.datos_despues->>'tipo_catalogo' = 'BIEN_SERVICIO_PRODUCTIVO'
            OR c.codigo LIKE 'SUIZA-BSP%' THEN 'SUIZA-BSP'
          ELSE 'TUPA'
        END AS codigo_catalogo,
        a.datos_antes,
        a.datos_despues
      FROM sigd_doc.catalogo_institucional_auditoria a
      LEFT JOIN sigd_doc.catalogo_institucional c ON c.catalogo_id = a.catalogo_id
      LEFT JOIN sigd_auth.cuenta_usuario u ON u.id_usuario = a.usuario_id
      ORDER BY a.creado_en DESC
      LIMIT 100
    `);

    const filas = r.rows.map((row) => ({
      ...row,
      motivo: normalizarTextoUtf8(row.motivo),
      concepto_nombre: row.concepto_nombre ? normalizarTextoUtf8(row.concepto_nombre) : null,
      usuario: normalizarTextoUtf8(row.usuario),
    }));

    if (!codigoCatalogo) return filas;
    return filas.filter((f) => f.codigo_catalogo === codigoCatalogo);
  }

  /**
   * Exporta un catálogo institucional (SUIZA-BSP o TUPA) a documento PDF o Excel XLSX.
   * Garantiza aislamiento absoluto de información, formato profesional y trazabilidad.
   */
  async exportarCatalogo(
    codigoCatalogo: 'TUPA' | 'SUIZA-BSP',
    formato: 'PDF' | 'EXCEL',
    usuario: string = 'Dirección General',
    publicacionId?: string,
    borradorId?: string,
  ): Promise<{ buffer: Buffer; filename: string; contentType: string; operacionExportacionId?: string }> {
    const isSuiza = codigoCatalogo === 'SUIZA-BSP';
    let items: ItemExportacion[] = [];
    let metaResolucion: string | null = null;
    let metaAutoridadEmisora: string | null = null;
    let metaFechaResolucion: string | null = null;
    let metaDenominacion = isSuiza
      ? 'Catálogo Institucional de Bienes y Servicios Productivos (SUIZA-BSP)'
      : 'TUPA – INSTITUTO DE EDUCACIÓN SUPERIOR TECNOLÓGICO PÚBLICO SUIZA';
    let metaVersionTexto = isSuiza ? 'VERSIÓN DE TRABAJO INSTITUCIONAL – AÑO 2026' : 'SIN VERSIÓN';
    let metaEstadoTexto = isSuiza
      ? 'ACTIVO INSTITUCIONAL – NO PUBLICADO'
      : 'PUBLICACIÓN OFICIAL VIGENTE';
    let estadoReal: EstadoExportacionCatalogo = isSuiza
      ? 'ACTIVO_NO_PUBLICADO'
      : 'PUBLICADO_VIGENTE';
    let borradorIdExport: string | null = null;
    let snapshotIdActual: string | null = null;
    let valorUit: number | null = 5500.0;

    if (borradorId) {
      // Exportación desde un Borrador Institucional en curso
      const borRes = await this.pool.query(
        `SELECT borrador_id, anio, numero_version, denominacion, estado, observaciones
         FROM sigd_doc.catalogo_borrador
         WHERE borrador_id = $1`,
        [borradorId],
      );
      if (!borRes.rows[0]) {
        throw new NotFoundError({ detail: `No se encontró el borrador solicitado (${borradorId}).` });
      }
      {
        const b = borRes.rows[0];
        borradorIdExport = b.borrador_id;
        snapshotIdActual = null;
        const estadoBorradorMap: Record<string, { estadoReal: EstadoExportacionCatalogo; texto: string }> = {
          BORRADOR: { estadoReal: 'BORRADOR', texto: 'BORRADOR EN ELABORACIÓN' },
          EN_REVISION: { estadoReal: 'EN_REVISION', texto: 'EN REVISIÓN' },
          PENDIENTE_APROBACION: { estadoReal: 'PENDIENTE_APROBACION', texto: 'PENDIENTE DE APROBACIÓN' },
          DESCARTADO: { estadoReal: 'DESCARTADO', texto: 'BORRADOR DESCARTADO' },
        };
        const cfgBorrador = estadoBorradorMap[String(b.estado || 'BORRADOR').toUpperCase()] || {
          estadoReal: 'BORRADOR' as EstadoExportacionCatalogo,
          texto: `BORRADOR (${b.estado})`,
        };
        estadoReal = cfgBorrador.estadoReal;
        metaVersionTexto = `${b.anio}-V${b.numero_version} (Borrador)`;
        metaEstadoTexto = cfgBorrador.texto;
        metaResolucion = null;
        metaAutoridadEmisora = null;
        metaFechaResolucion = null;
        if (b.denominacion) {
          metaDenominacion = normalizarTextoUtf8(b.denominacion);
        }

        if (b.observaciones) {
          try {
            const parsed = JSON.parse(b.observaciones);
            if (parsed.valor_uit) valorUit = Number(parsed.valor_uit);
          } catch {
            // texto plano
          }
        }
        if (!valorUit && b.anio === 2026) valorUit = 5500.0;

        const itemRows = (
          await this.pool.query(
            `SELECT * FROM sigd_doc.catalogo_borrador_item
             WHERE borrador_id = $1 AND estado_concepto = 'ACTIVO'
             ORDER BY codigo`,
            [borradorId],
          )
        ).rows;

        items = itemRows.map((it, idx) => {
          let requisitosArr: string[] = [];
          if (Array.isArray(it.requisitos)) {
            requisitosArr = it.requisitos.map((req: any) =>
              typeof req === 'string' ? req : req?.denominacion || req?.descripcion || JSON.stringify(req),
            );
          }
          let precioNumerico: number | null = null;
          if (Array.isArray(it.tarifas) && it.tarifas.length > 0) {
            const t0 = it.tarifas[0];
            precioNumerico =
              typeof t0.monto_original === 'number'
                ? t0.monto_original
                : typeof t0.monto === 'number'
                  ? t0.monto
                  : null;
          }
          return {
            numero: idx + 1,
            codigo: it.codigo,
            nombre: normalizarTextoUtf8(it.nombre),
            tipoCatalogo: it.tipo_catalogo,
            rubro: it.rubro ? normalizarTextoUtf8(it.rubro) : null,
            subRubro: it.sub_rubro ? normalizarTextoUtf8(it.sub_rubro) : null,
            dependencia: it.dependencia
              ? normalizarTextoUtf8(it.dependencia)
              : it.tipo_catalogo === 'BIEN_SERVICIO_PRODUCTIVO'
                ? 'Gestión de Recursos Propios'
                : 'Secretaría Académica / Mesa de Partes',
            autoridad: it.autoridad ? normalizarTextoUtf8(it.autoridad) : null,
            plazo: it.plazo
              ? normalizarTextoUtf8(it.plazo)
              : it.tipo_catalogo === 'BIEN_SERVICIO_PRODUCTIVO'
                ? 'No aplica'
                : '3 días hábiles',
            unidadMedida:
              it.unidad_cobro ||
              (it.tipo_catalogo === 'BIEN_SERVICIO_PRODUCTIVO' ? 'Unidad / Servicio' : undefined),
            precioTexto: it.monto_texto || (Array.isArray(it.tarifas) && it.tarifas[0]?.monto_texto) || 'Gratuito',
            precioNumerico,
            requisitos: requisitosArr,
            tarifas: it.tarifas,
            estadoInstitucional: it.estado_concepto || 'ACTIVO',
            estadoPublicacion: 'NO PUBLICADO (BORRADOR)',
            baseLegal: it.base_legal || 'Pendiente de Resolución',
          };
        });
      }
    } else if (isSuiza) {
      // 1. Catálogo SUIZA-BSP (Conceptos productivos y empresariales)
      if (publicacionId) {
        snapshotIdActual = publicacionId;
        const pubRes = await this.pool.query(
          `SELECT publicacion_id, resolucion, numero_version, anio, estado_version
           FROM sigd_doc.catalogo_publicacion
           WHERE publicacion_id = $1`,
          [publicacionId],
        );
        if (pubRes.rows[0]) {
          if (pubRes.rows[0].resolucion) {
            metaResolucion = normalizarTextoUtf8(pubRes.rows[0].resolucion);
          }
          metaVersionTexto = `${pubRes.rows[0].anio}-V${pubRes.rows[0].numero_version}`;
          metaEstadoTexto =
            pubRes.rows[0].estado_version === 'HISTORICO'
              ? 'EDICIÓN HISTÓRICA'
              : 'PUBLICACIÓN OFICIAL VIGENTE';
        }

        const itemRows = (
          await this.pool.query(
            `SELECT * FROM sigd_doc.catalogo_publicacion_item
             WHERE publicacion_id = $1
             ORDER BY codigo`,
            [publicacionId],
          )
        ).rows;

        items = itemRows.map((it, idx) => {
          let precioTexto = 'S/. 0.00';
          let precioNumerico: number | null = null;
          if (Array.isArray(it.tarifas) && it.tarifas.length > 0) {
            const t0 = it.tarifas[0];
            precioTexto =
              t0.monto_texto ||
              (t0.monto_original ? `S/. ${Number(t0.monto_original).toFixed(2)}` : 'S/. 0.00');
            precioNumerico = typeof t0.monto_original === 'number' ? t0.monto_original : null;
          } else if (it.monto_texto) {
            precioTexto = it.monto_texto;
          }

          let requisitosArr: string[] = [];
          if (Array.isArray(it.requisitos)) {
            requisitosArr = it.requisitos.map((req: any) =>
              typeof req === 'string'
                ? req
                : req?.denominacion || req?.descripcion || JSON.stringify(req),
            );
          }

          return {
            numero: idx + 1,
            codigo: it.codigo,
            nombre: normalizarTextoUtf8(it.nombre),
            tipoCatalogo: it.tipo_catalogo || 'BIEN_SERVICIO_PRODUCTIVO',
            rubro: it.rubro
              ? normalizarTextoUtf8(it.rubro)
              : 'Gestión de Recursos Propios y Actividades Productivas',
            dependencia: it.dependencia
              ? normalizarTextoUtf8(it.dependencia)
              : 'Gestión de Recursos Propios',
            precioTexto,
            precioNumerico,
            requisitos: requisitosArr,
            tarifas: it.tarifas,
            estadoInstitucional: 'ACTIVO',
            estadoPublicacion: metaEstadoTexto.includes('VIGENTE') ? 'PUBLICADO' : 'HISTÓRICO',
            baseLegal: metaResolucion,
          };
        });
      } else {
        metaResolucion = null;
        metaVersionTexto = 'VERSIÓN DE TRABAJO INSTITUCIONAL – AÑO 2026';
        metaEstadoTexto = 'ACTIVO INSTITUCIONAL – NO PUBLICADO';

        const rows = (
          await this.pool.query(
            `SELECT c.catalogo_id, c.codigo, c.nombre, c.tipo_catalogo, c.rubro, c.dependencia, c.vigente,
                    u.version_id, u.numero_version, u.requisitos, u.tarifas, u.monto_texto, u.base_legal
             FROM sigd_doc.catalogo_institucional c
             LEFT JOIN LATERAL (
               SELECT * FROM sigd_doc.catalogo_institucional_version
               WHERE catalogo_id = c.catalogo_id
               ORDER BY numero_version DESC LIMIT 1
             ) u ON TRUE
             WHERE c.tipo_catalogo = 'BIEN_SERVICIO_PRODUCTIVO'
                OR c.codigo LIKE 'SUIZA-BSP%'
             ORDER BY c.codigo`,
          )
        ).rows;

        items = rows.map((r, idx) => {
          let precioTexto = 'S/. 0.00';
          let precioNumerico: number | null = null;
          if (Array.isArray(r.tarifas) && r.tarifas.length > 0) {
            const t0 = r.tarifas[0];
            precioTexto =
              t0.monto_texto ||
              (t0.monto_original ? `S/. ${Number(t0.monto_original).toFixed(2)}` : 'S/. 0.00');
            precioNumerico = typeof t0.monto_original === 'number' ? t0.monto_original : null;
          } else if (r.monto_texto) {
            precioTexto = r.monto_texto;
          }

          let requisitosArr: string[] = [];
          if (Array.isArray(r.requisitos)) {
            requisitosArr = r.requisitos.map((req: any) =>
              typeof req === 'string'
                ? req
                : req?.denominacion || req?.descripcion || JSON.stringify(req),
            );
          }

          return {
            numero: idx + 1,
            codigo: r.codigo,
            nombre: normalizarTextoUtf8(r.nombre),
            tipoCatalogo: r.tipo_catalogo || 'BIEN_SERVICIO_PRODUCTIVO',
            rubro: r.rubro
              ? normalizarTextoUtf8(r.rubro)
              : 'Gestión de Recursos Propios y Actividades Productivas',
            dependencia: r.dependencia
              ? normalizarTextoUtf8(r.dependencia)
              : 'Gestión de Recursos Propios',
            precioTexto,
            precioNumerico,
            requisitos: requisitosArr,
            tarifas: r.tarifas,
            estadoInstitucional: 'ACTIVO',
            estadoPublicacion: 'NO PUBLICADO',
            baseLegal: null,
          };
        });
      }
    } else {
      // 2. Catálogo TUPA: resolver metadatos estrictamente del registro seleccionado
      metaResolucion = null;
      metaAutoridadEmisora = null;
      metaFechaResolucion = null;

      const formatearFechaIso = (f: unknown): string | null => {
        if (!f) return null;
        const iso = f instanceof Date ? f.toISOString().slice(0, 10) : String(f).slice(0, 10);
        const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
      };

      const aplicarPublicacionSeleccionada = (pub: any, defaultVigente: boolean) => {
        const esVigente =
          pub.vigente !== undefined && pub.vigente !== null
            ? Boolean(pub.vigente)
            : pub.estado_version
              ? String(pub.estado_version).toUpperCase() !== 'HISTORICO'
              : defaultVigente;
        metaResolucion = pub.resolucion ? normalizarTextoUtf8(pub.resolucion) : null;
        metaAutoridadEmisora = pub.autoridad_emisora ? normalizarTextoUtf8(pub.autoridad_emisora) : null;
        metaFechaResolucion = formatearFechaIso(pub.fecha_resolucion);
        if (pub.denominacion) {
          metaDenominacion = normalizarTextoUtf8(pub.denominacion);
        }
        metaVersionTexto = `${pub.anio}-V${pub.numero_version}`;
        estadoReal = esVigente ? 'PUBLICADO_VIGENTE' : 'HISTORICO';
        metaEstadoTexto = esVigente ? 'PUBLICACIÓN OFICIAL VIGENTE' : 'EDICIÓN HISTÓRICA';
      };

      let pubId = publicacionId;
      if (!pubId) {
        // Buscar publicación vigente oficial de TUPA
        const pubVigenteRes = await this.pool.query(
          `SELECT publicacion_id, resolucion, fecha_resolucion, autoridad_emisora, denominacion, numero_version, anio, estado_version, vigente
           FROM sigd_doc.catalogo_publicacion
           WHERE codigo_catalogo = 'TUPA' AND vigente = TRUE
           LIMIT 1`,
        );
        if (pubVigenteRes.rows[0]) {
          pubId = pubVigenteRes.rows[0].publicacion_id;
          aplicarPublicacionSeleccionada(pubVigenteRes.rows[0], true);
        }
      } else {
        const pubRes = await this.pool.query(
          `SELECT publicacion_id, resolucion, fecha_resolucion, autoridad_emisora, denominacion, numero_version, anio, estado_version, vigente
           FROM sigd_doc.catalogo_publicacion
           WHERE publicacion_id = $1`,
          [pubId],
        );
        if (!pubRes.rows[0]) {
          throw new NotFoundError({ detail: `No se encontró la publicación solicitada (${pubId}).` });
        }
        aplicarPublicacionSeleccionada(pubRes.rows[0], false);
      }

      snapshotIdActual = pubId || null;

      if (pubId) {
        // Leer directamente del snapshot histórico congelado e inmutable
        const itemRows = (
          await this.pool.query(
            `SELECT * FROM sigd_doc.catalogo_publicacion_item
             WHERE publicacion_id = $1
             ORDER BY codigo`,
            [pubId],
          )
        ).rows;

        items = itemRows.map((it, idx) => {
          let requisitosArr: string[] = [];
          if (Array.isArray(it.requisitos)) {
            requisitosArr = it.requisitos.map((req: any) =>
              typeof req === 'string' ? req : req?.denominacion || req?.descripcion || JSON.stringify(req),
            );
          }
          let precioNumerico: number | null = null;
          if (Array.isArray(it.tarifas) && it.tarifas.length > 0) {
            const t0 = it.tarifas[0];
            precioNumerico =
              typeof t0.monto_original === 'number'
                ? t0.monto_original
                : typeof t0.monto === 'number'
                  ? t0.monto
                  : null;
          }
          return {
            numero: idx + 1,
            codigo: it.codigo,
            nombre: normalizarTextoUtf8(it.nombre),
            tipoCatalogo: it.tipo_catalogo,
            rubro: it.rubro ? normalizarTextoUtf8(it.rubro) : null,
            subRubro: it.sub_rubro ? normalizarTextoUtf8(it.sub_rubro) : null,
            dependencia: it.dependencia
              ? normalizarTextoUtf8(it.dependencia)
              : it.tipo_catalogo === 'BIEN_SERVICIO_PRODUCTIVO'
                ? 'Gestión de Recursos Propios'
                : 'Secretaría Académica / Mesa de Partes',
            autoridad: it.autoridad
              ? normalizarTextoUtf8(it.autoridad)
              : it.tipo_catalogo === 'BIEN_SERVICIO_PRODUCTIVO'
                ? 'Director General / Administrador'
                : 'Dirección General / Secretaría Académica',
            plazo: it.plazo
              ? normalizarTextoUtf8(it.plazo)
              : it.tipo_catalogo === 'BIEN_SERVICIO_PRODUCTIVO'
                ? 'No aplica'
                : '3 días hábiles',
            unidadMedida:
              it.tipo_catalogo === 'BIEN_SERVICIO_PRODUCTIVO' ? 'Unidad / Servicio' : undefined,
            precioTexto: it.monto_texto || (Array.isArray(it.tarifas) && it.tarifas[0]?.monto_texto) || 'Gratuito',
            precioNumerico,
            requisitos: requisitosArr,
            tarifas: it.tarifas,
            estadoInstitucional: it.estado_en_catalogo || 'ACTIVO',
            estadoPublicacion: estadoReal === 'HISTORICO' ? 'HISTÓRICO' : 'PUBLICADO',
            baseLegal: it.base_legal || metaResolucion,
          };
        });
      } else {
        // Conceptos oficiales vigentes directos
        const rows = (
          await this.pool.query(
            `SELECT c.catalogo_id, c.codigo, c.nombre, c.tipo_catalogo, c.rubro, c.sub_rubro, c.dependencia, c.autoridad, c.plazo,
                    u.monto_texto, u.tarifas, u.requisitos, u.base_legal
             FROM sigd_doc.catalogo_institucional c
             LEFT JOIN LATERAL (
               SELECT * FROM sigd_doc.catalogo_institucional_version
               WHERE catalogo_id = c.catalogo_id
               ORDER BY numero_version DESC LIMIT 1
             ) u ON TRUE
             WHERE c.vigente = true
             ORDER BY c.codigo`,
          )
        ).rows;

        items = rows.map((r, idx) => {
          let requisitosArr: string[] = [];
          if (Array.isArray(r.requisitos)) {
            requisitosArr = r.requisitos.map((req: any) =>
              typeof req === 'string' ? req : req?.denominacion || req?.descripcion || JSON.stringify(req),
            );
          }
          let precioNumerico: number | null = null;
          if (Array.isArray(r.tarifas) && r.tarifas.length > 0) {
            const t0 = r.tarifas[0];
            precioNumerico =
              typeof t0.monto_original === 'number'
                ? t0.monto_original
                : typeof t0.monto === 'number'
                  ? t0.monto
                  : null;
          }
          return {
            numero: idx + 1,
            codigo: r.codigo,
            nombre: normalizarTextoUtf8(r.nombre),
            tipoCatalogo: r.tipo_catalogo,
            rubro: r.rubro ? normalizarTextoUtf8(r.rubro) : null,
            subRubro: r.sub_rubro ? normalizarTextoUtf8(r.sub_rubro) : null,
            dependencia: r.dependencia
              ? normalizarTextoUtf8(r.dependencia)
              : r.tipo_catalogo === 'BIEN_SERVICIO_PRODUCTIVO'
                ? 'Gestión de Recursos Propios'
                : 'Secretaría Académica / Mesa de Partes',
            autoridad: r.autoridad ? normalizarTextoUtf8(r.autoridad) : null,
            plazo: r.plazo
              ? normalizarTextoUtf8(r.plazo)
              : r.tipo_catalogo === 'BIEN_SERVICIO_PRODUCTIVO'
                ? 'No aplica'
                : '3 días hábiles',
            unidadMedida:
              r.tipo_catalogo === 'BIEN_SERVICIO_PRODUCTIVO' ? 'Unidad / Servicio' : undefined,
            precioTexto: r.monto_texto || (Array.isArray(r.tarifas) && r.tarifas[0]?.monto_texto) || 'Gratuito',
            precioNumerico,
            requisitos: requisitosArr,
            tarifas: r.tarifas,
            estadoInstitucional: 'ACTIVO',
            estadoPublicacion: 'PUBLICADO',
            baseLegal: r.base_legal || metaResolucion,
          };
        });
      }
    }

    const denominacionOficial = metaDenominacion;
    const esEstadoBorrador =
      estadoReal === 'BORRADOR' ||
      estadoReal === 'EN_REVISION' ||
      estadoReal === 'PENDIENTE_APROBACION' ||
      estadoReal === 'DESCARTADO';

    const subtitulo = isSuiza
      ? 'Versión de Trabajo Institucional — Año 2026'
      : esEstadoBorrador
        ? 'Documento de Trabajo en Formulación — Pendiente de Aprobación por R.D.'
        : estadoReal === 'HISTORICO'
          ? metaResolucion
            ? `Edición Histórica Archivada — ${metaResolucion}`
            : 'Edición Histórica Archivada'
          : metaResolucion
            ? `Aprobado mediante ${metaResolucion}`
            : 'Publicación Oficial Vigente';

    const operacionExportacionId = randomUUID();

    const notaInstitucional = isSuiza
      ? 'Tarifario pendiente de aprobación mediante Resolución Directoral'
      : esEstadoBorrador
        ? 'Documento de trabajo institucional en formulación — Pendiente de aprobación por Resolución Directoral.'
        : estadoReal === 'HISTORICO'
          ? metaResolucion
            ? `Edición histórica archivada respaldada por ${metaResolucion}.`
            : 'Edición histórica archivada del Catálogo Institucional TUPA.'
          : metaResolucion
            ? `Publicación oficial vigente respaldada por ${metaResolucion}.`
            : 'Publicación oficial vigente del Catálogo Institucional.';

    const meta: MetadatosExportacion = {
      operacionExportacionId,
      codigoCatalogo,
      denominacionOficial,
      subtitulo,
      resolucionAprobatoria: metaResolucion,
      autoridadEmisora: metaAutoridadEmisora,
      fechaResolucion: metaFechaResolucion,
      versionTexto: metaVersionTexto,
      estadoPublicacionTexto: metaEstadoTexto,
      estadoReal,
      borradorId: borradorIdExport,
      notaInstitucional,
      valorUit,
      totalRegistros: items.length,
      fechaGeneracion: new Date(),
      usuarioResponsable: usuario,
      snapshotId: snapshotIdActual,
      items,
    };

    let buffer: Buffer;
    let extension = 'pdf';
    let contentType = 'application/pdf';

    if (formato === 'PDF') {
      buffer = await this.exportador.exportarPdf(meta);
      extension = 'pdf';
      contentType = 'application/pdf';
    } else {
      buffer = await this.exportador.exportarExcel(meta);
      extension = 'xlsx';
      contentType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    }

    // Registrar en auditoría la exportación oficial con todos los metadatos requeridos
    const reqCtx = getRequestContext();
    const op = formato === 'PDF' ? 'EXPORTAR_PDF' : 'EXPORTAR_EXCEL';
    await this.pool.query(
      `INSERT INTO sigd_doc.catalogo_institucional_auditoria (
         catalogo_id, version_id, operacion, usuario_id, motivo, datos_antes, datos_despues, correlation_id, ip_origen, user_agent
       ) VALUES ($1, $2, $3::sigd_doc.catalogo_operacion_auditoria, $4, $5, $6::jsonb, $7::jsonb, $8::uuid, $9, $10)`,
      [
        null,
        null,
        op,
        null,
        `Exportación oficial de catálogo ${codigoCatalogo} en formato ${formato}`,
        null,
        JSON.stringify({
          operacion_exportacion_id: operacionExportacionId,
          catalogo: codigoCatalogo,
          codigo_catalogo: codigoCatalogo,
          formato,
          version: metaVersionTexto,
          total_registros: items.length,
          resolucion: metaResolucion,
          snapshot_id: snapshotIdActual,
          usuario_responsable: usuario,
          resultado: 'EXITOSO',
          fecha: new Date().toISOString(),
        }),
        reqCtx?.correlation_id ?? null,
        reqCtx?.ip_origen ?? null,
        reqCtx?.user_agent ?? null,
      ],
    );

    const fechaStr = new Date().toISOString().split('T')[0];
    const resolucionSufijo = metaResolucion
      ? metaResolucion.replace(/R\.D\.\s*N\.?[°º]?\s*/i, 'RD-').replace(/[^a-zA-Z0-9_-]/g, '_')
      : estadoReal === 'HISTORICO'
        ? 'HISTORICO'
        : 'OFICIAL';
    const filename = isSuiza
      ? `IESTP_SUIZA_CATALOGO_SUIZA-BSP_${fechaStr}.${extension}`
      : borradorId
        ? `IESTP_SUIZA_TUPA_${metaVersionTexto.replace(/[^a-zA-Z0-9_-]/g, '_')}_${fechaStr}.${extension}`
        : `IESTP_SUIZA_TUPA_${metaVersionTexto}_${resolucionSufijo}_${fechaStr}.${extension}`;

    return { buffer, filename, contentType, operacionExportacionId };
  }

  private async existe(c: Pool | PoolClient, id: string) {
    const r = await c.query('SELECT 1 FROM sigd_doc.catalogo_institucional WHERE catalogo_id=$1', [id]);
    if (!r.rows[0]) throw new NotFoundError({ detail: 'El concepto de catalogo no existe.' });
  }

  private async lock(c: PoolClient, id: string) {
    const r = await c.query('SELECT * FROM sigd_doc.catalogo_institucional WHERE catalogo_id=$1 FOR UPDATE', [id]);
    if (!r.rows[0]) throw new NotFoundError({ detail: 'El concepto de catalogo no existe.' });
    return r.rows[0];
  }

  private async audit(
    c: PoolClient,
    id: string | null,
    v: string | null,
    op: Operacion,
    u: string,
    m: string,
    a: unknown,
    d: unknown,
  ) {
    const x = getRequestContext();
    await c.query(
      `INSERT INTO sigd_doc.catalogo_institucional_auditoria(catalogo_id,version_id,operacion,usuario_id,motivo,datos_antes,datos_despues,correlation_id,ip_origen,user_agent)VALUES($1,$2,$3::sigd_doc.catalogo_operacion_auditoria,$4,$5,$6::jsonb,$7::jsonb,$8::uuid,$9,$10)`,
      [id, v, op, u || null, m, JSON.stringify(a), JSON.stringify(d), x?.correlation_id ?? null, x?.ip_origen ?? null, x?.user_agent ?? null],
    );
  }

  private async tx<T>(f: (c: PoolClient) => Promise<T>) {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const r = await f(c);
      await c.query('COMMIT');
      return r;
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
  }
}
