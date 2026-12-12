import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Pool } from 'pg';
import { OrganigramaService } from '../../../../src/domains/organicore/organigrama.service.js';
import { DomainError, UnauthorizedError } from '../../../../src/shared/domain/errors/index.js';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const INST_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PADRE_ID = 'd9b8979a-14d2-43bb-a80d-85265a711101';
const UNIDAD_A_ID = '22222222-2222-4222-8222-222222222222';
const UNIDAD_B_ID = '33333333-3333-4333-8333-333333333333';

function crearPoolMock(rows: unknown[]): Partial<Pool> {
  return {
    query: vi.fn().mockResolvedValue({ rows }),
  } as unknown as Partial<Pool>;
}

describe('OrganigramaService (ltree)', () => {
  let pool: Partial<Pool>;

  beforeEach(() => {
    pool = {};
  });

  describe('ensamblado de árbol jerárquico O(N)', () => {
    it('transforma una lista plana en una estructura anidada', async () => {
      pool = crearPoolMock([
        { id: '1', sigla: 'DIR', nombre: 'Dirección', padre_id: null, path: 'DIR', estado: true },
        { id: '2', sigla: 'ACA', nombre: 'Académica', padre_id: '1', path: 'DIR.ACA', estado: true },
        { id: '3', sigla: 'ADM', nombre: 'Administración', padre_id: '1', path: 'DIR.ADM', estado: true },
        { id: '4', sigla: 'INV', nombre: 'Investigación', padre_id: '2', path: 'DIR.ACA.INV', estado: true },
      ]);

      const servicio = new OrganigramaService(pool as Pool);
      const arbol = await servicio.obtenerOrganigrama();

      expect(arbol).toHaveLength(1);
      expect(arbol[0].sigla).toBe('DIR');
      expect(arbol[0].children).toHaveLength(2);
      const academia = arbol[0].children.find((nodo) => nodo.sigla === 'ACA');
      expect(academia?.children).toHaveLength(1);
      expect(academia?.children[0].sigla).toBe('INV');
    });

    it('devolverá múltiples raíces cuando existan nodos sin padre', async () => {
      pool = crearPoolMock([
        { id: 'a', sigla: 'RAIZ1', nombre: 'Raíz 1', padre_id: null, path: 'RAIZ1', estado: true },
        { id: 'b', sigla: 'RAIZ2', nombre: 'Raíz 2', padre_id: null, path: 'RAIZ2', estado: true },
      ]);

      const servicio = new OrganigramaService(pool as Pool);
      const arbol = await servicio.obtenerOrganigrama();

      expect(arbol).toHaveLength(2);
    });
  });

  describe('intercepción de JERARQUIA_CICLO_INVALIDO', () => {
    it('relanza una excepción DomainError cuando la base rechaza un ciclo', async () => {
      const errorBase = new Error('JERARQUIA_CICLO_INVALIDO: no se puede asignar un padre descendiente');
      pool = {
        query: vi.fn(async (sql: string, params?: unknown[]) => {
          if (sql.includes('FROM sigd_auth.usuario_institucion')) {
            return { rows: [{ institucion_id: INST_ID }] };
          }
          if (sql.includes('FROM sigd_org.area')) {
            return {
              rows: [{ area_id: String(params?.[0] ?? UNIDAD_A_ID), institucion_id: INST_ID, vigente: true }],
            };
          }
          if (sql.includes('UPDATE sigd_org.area')) {
            throw errorBase;
          }
          return { rows: [] };
        }),
      } as unknown as Partial<Pool>;

      const servicio = new OrganigramaService(pool as Pool);

      await expect(
        servicio.actualizarUnidad(UNIDAD_A_ID, { padre_id: UNIDAD_B_ID })
      ).rejects.toBeInstanceOf(UnauthorizedError);

      await expect(
        servicio.actualizarUnidad(UNIDAD_A_ID, { padre_id: UNIDAD_B_ID }, USER_ID)
      ).rejects.toBeInstanceOf(DomainError);

      await expect(
        servicio.actualizarUnidad(UNIDAD_A_ID, { padre_id: UNIDAD_B_ID }, USER_ID)
      ).rejects.toMatchObject({ code: 'JERARQUIA_CICLO_INVALIDO' });
    });

    it('permite reubicar hacia un padre válido sin lanzar error', async () => {
      pool = {
        query: vi.fn(async (sql: string, params?: unknown[]) => {
          if (sql.includes('FROM sigd_auth.usuario_institucion')) {
            return { rows: [{ institucion_id: INST_ID }] };
          }
          if (sql.includes('FROM sigd_org.area')) {
            return {
              rows: [{ area_id: String(params?.[0] ?? UNIDAD_A_ID), institucion_id: INST_ID, vigente: true }],
            };
          }
          if (sql.includes('UPDATE sigd_org.area')) {
            return {
              rows: [{
                id: UNIDAD_A_ID,
                sigla: 'NUEVA',
                codigo: 'NUEVA',
                nombre: 'Nueva',
                padre_id: PADRE_ID,
                path: 'DIR.NUEVA',
                nivel: 2,
                vigente: true,
                estado: true,
                institucion_id: INST_ID,
              }],
            };
          }
          return { rows: [] };
        }),
      } as unknown as Partial<Pool>;

      const servicio = new OrganigramaService(pool as Pool);
      const resultado = await servicio.actualizarUnidad(UNIDAD_A_ID, { padre_id: PADRE_ID }, USER_ID);

      expect(resultado.padre_id).toBe(PADRE_ID);
      expect(resultado.path).toBe('DIR.NUEVA');
    });
  });

  describe('compatibilidad con PostgreSQL sigd_org.area', () => {
    it('consulta la tabla sigd_org.area con las columnas originales y filtro de vigencia', async () => {
      const mockQuery = vi.fn().mockResolvedValue({
        rows: [
          {
            id: 'd9b8979a-14d2-43bb-a80d-85265a711101',
            sigla: 'DG',
            codigo: 'DG',
            nombre: 'Dirección General',
            padre_id: null,
            path: 'a.DG',
            nivel: 1,
            vigente: true,
            estado: true,
            institucion_id: INST_ID,
          },
        ],
      });
      pool = { query: mockQuery };

      const servicio = new OrganigramaService(pool as Pool);
      const resultado = await servicio.obtenerOrganigrama();

      expect(mockQuery).toHaveBeenCalledTimes(1);
      const [sql, params] = mockQuery.mock.calls[0];
      expect(sql).toContain('FROM sigd_org.area a');
      expect(sql).toContain('a.area_id::text AS id');
      expect(sql).toContain('a.codigo AS sigla');
      expect(sql).toContain('a.area_padre_id::text AS padre_id');
      expect(sql).toContain('a.path::text AS path');
      expect(sql).toContain('a.vigente AS estado');
      expect(sql).toContain('($1::uuid IS NULL OR a.institucion_id = $1::uuid)');
      expect(sql).toContain('($2::boolean = TRUE OR a.vigente = TRUE)');
      expect(sql).toContain('ORDER BY a.path ASC');
      expect(params).toEqual([null, false]);

      expect(resultado).toHaveLength(1);
      expect(resultado[0].id).toBe('d9b8979a-14d2-43bb-a80d-85265a711101');
      expect(typeof resultado[0].id).toBe('string');
      expect(resultado[0].sigla).toBe('DG');
    });

    it('maneja un catálogo de áreas vacío devolviendo un arreglo vacío sin errores ni stubs', async () => {
      const mockQuery = vi.fn().mockResolvedValue({ rows: [] });
      pool = { query: mockQuery };

      const servicio = new OrganigramaService(pool as Pool);
      const resultado = await servicio.obtenerOrganigrama();

      expect(resultado).toEqual([]);
      expect(resultado).toHaveLength(0);
    });

    it('crearUnidad inserta en sigd_org.area respetando columnas oficiales', async () => {
      const mockQuery = vi.fn(async (sql: string, _params?: unknown[]) => {
        if (sql.includes('FROM sigd_auth.usuario_institucion')) {
          return { rows: [{ institucion_id: INST_ID }] };
        }
        if (sql.includes('FROM sigd_org.area')) {
          return { rows: [{ area_id: PADRE_ID, institucion_id: INST_ID, vigente: true }] };
        }
        if (sql.includes('INSERT INTO sigd_org.area')) {
          return {
            rows: [
              {
                id: 'e1234567-1111-2222-3333-444455556666',
                sigla: 'SA',
                codigo: 'SA',
                nombre: 'Secretaría Académica',
                padre_id: PADRE_ID,
                path: 'a.DG.a.SA',
                nivel: 2,
                vigente: true,
                estado: true,
                institucion_id: INST_ID,
              },
            ],
          };
        }
        return { rows: [] };
      });
      pool = { query: mockQuery } as unknown as Partial<Pool>;

      const servicio = new OrganigramaService(pool as Pool);
      const nueva = await servicio.crearUnidad(
        {
          sigla: 'SA',
          nombre: 'Secretaría Académica',
          padre_id: PADRE_ID,
        },
        USER_ID,
      );

      expect(mockQuery).toHaveBeenCalledTimes(3);
      const [sql, params] = mockQuery.mock.calls[2];
      expect(sql).toContain('INSERT INTO sigd_org.area (codigo, nombre, area_padre_id, institucion_id)');
      expect(sql).toContain('area_id::text AS id');
      expect(sql).toContain('codigo AS sigla');
      expect(sql).toContain('area_padre_id::text AS padre_id');
      expect(sql).toContain('institucion_id::text AS institucion_id');
      expect(params).toEqual(['SA', 'Secretaría Académica', PADRE_ID, INST_ID]);
      expect(nueva.id).toBe('e1234567-1111-2222-3333-444455556666');
    });
  });
});
