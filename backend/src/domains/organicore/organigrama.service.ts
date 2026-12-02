import type { Pool } from 'pg';
import { AppError, DomainError } from '../../shared/domain/errors/index.js';

export interface UnidadOrganica {
  id: string;
  sigla: string;
  nombre: string;
  padre_id: string | null;
  path: string;
  nivel?: number;
  estado: boolean;
}

export interface UnidadOrganicaAnidada extends UnidadOrganica {
  children: UnidadOrganicaAnidada[];
}

export interface CrearUnidadDTO {
  sigla: string;
  nombre: string;
  padre_id: string | null;
}

export interface ActualizarUnidadDTO {
  nombre?: string;
  padre_id?: string | null;
}

function normalizarEtiquetaLtree(sigla: string): string {
  return sigla
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, '_');
}

export class OrganigramaService {
  constructor(private readonly pool: Pool) {}

  async obtenerOrganigrama(): Promise<UnidadOrganicaAnidada[]> {
    const { rows } = await this.pool.query(
      `SELECT area_id AS id,
              codigo AS sigla,
              nombre,
              area_padre_id AS padre_id,
              path::text AS path,
              nivel,
              vigente AS estado
       FROM sigd_org.area
       WHERE vigente = TRUE
       ORDER BY path ASC`,
    );

    const planas = rows as UnidadOrganica[];
    const mapa = new Map<string, UnidadOrganicaAnidada>();
    const raices: UnidadOrganicaAnidada[] = [];

    for (const nodo of planas) {
      mapa.set(nodo.id, { ...nodo, children: [] });
    }

    for (const nodo of planas) {
      const nodoAnidado = mapa.get(nodo.id)!;
      if (nodo.padre_id && mapa.has(nodo.padre_id)) {
        mapa.get(nodo.padre_id)!.children.push(nodoAnidado);
      } else {
        raices.push(nodoAnidado);
      }
    }

    return raices;
  }

  async crearUnidad(dto: CrearUnidadDTO): Promise<UnidadOrganica> {
    const { sigla, nombre, padre_id } = dto;
    const codigo = sigla.trim().toUpperCase();
    const etiqueta = normalizarEtiquetaLtree(codigo);

    let path = `a.${etiqueta}`;
    let nivel = 1;

    if (padre_id) {
      const padre = await this.pool.query<{ path: string; nivel: number }>(
        `SELECT path::text AS path, nivel FROM sigd_org.area WHERE area_id = $1::uuid`,
        [padre_id],
      );
      if (!padre.rows[0]) {
        throw new AppError({
          status: 404,
          code: 'AREA_PADRE_NO_ENCONTRADA',
          message: 'El área padre indicada no existe.',
        });
      }
      path = `${padre.rows[0].path}.${etiqueta}`;
      nivel = Number(padre.rows[0].nivel) + 1;
    }

    const query = `
      INSERT INTO sigd_org.area (codigo, nombre, area_padre_id, path, nivel, vigente)
      VALUES ($1, $2, $3, $4::ltree, $5, TRUE)
      RETURNING area_id AS id,
                codigo AS sigla,
                nombre,
                area_padre_id AS padre_id,
                path::text AS path,
                nivel,
                vigente AS estado
    `;
    const { rows } = await this.pool.query(query, [codigo, nombre.trim(), padre_id, path, nivel]);
    return rows[0];
  }

  async actualizarUnidad(id: string, dto: ActualizarUnidadDTO): Promise<UnidadOrganica> {
    const { nombre, padre_id } = dto;

    const setClauses: string[] = [];
    const values: any[] = [];

    if (nombre !== undefined) {
      values.push(nombre.trim());
      setClauses.push(`nombre = $${values.length}`);
    }
    if (padre_id !== undefined) {
      if (padre_id === id) {
        throw new AppError({
          status: 400,
          code: 'JERARQUIA_CICLO_INVALIDO',
          message: 'Ciclo jerárquico detectado: una unidad no puede ser padre de sí misma.',
        });
      }
      values.push(padre_id);
      setClauses.push(`area_padre_id = $${values.length}`);
    }

    if (setClauses.length === 0) throw new Error('No se proporcionaron datos para actualizar');

    values.push(id);
    const query = `
      UPDATE sigd_org.area
      SET ${setClauses.join(', ')}
      WHERE area_id = $${values.length}::uuid
      RETURNING area_id AS id,
                codigo AS sigla,
                nombre,
                area_padre_id AS padre_id,
                path::text AS path,
                nivel,
                vigente AS estado
    `;

    try {
      const { rows } = await this.pool.query(query, values);
      if (rows.length === 0) throw new Error('Unidad orgánica no encontrada');
      return rows[0];
    } catch (error: any) {
      if (error.message?.includes('JERARQUIA_CICLO_INVALIDO')) {
        throw new AppError({
          status: 400,
          code: 'JERARQUIA_CICLO_INVALIDO',
          message: 'Ciclo jerárquico detectado: una unidad no puede ser subunidad de sí misma.',
        });
      }
      throw error;
    }
  }
}
