import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { Pool, PoolClient } from 'pg';
import { CatalogoInstitucionalService } from '../../../../src/domains/organicore/catalogoInstitucional.service.js';
import {
  prepararPublicacionQuerySchema,
  publicarCatalogoCompletoSchema,
  compararCatalogosQuerySchema,
} from '../../../../src/domains/organicore/dto/catalogoInstitucional.dto.js';
import { NotFoundError, ValidationError } from '../../../../src/shared/domain/errors/index.js';

describe('CatalogoInstitucionalService - Versionado Completo TUPA', () => {
  let mockPool: Partial<Pool>;
  let mockClient: Partial<PoolClient>;
  let queryMock: any;
  let clientQueryMock: any;

  beforeEach(() => {
    queryMock = vi.fn().mockResolvedValue({ rows: [] });
    clientQueryMock = vi.fn().mockResolvedValue({ rows: [] });

    mockClient = {
      query: clientQueryMock,
      release: vi.fn(),
    };

    mockPool = {
      query: queryMock,
      connect: vi.fn().mockResolvedValue(mockClient as PoolClient),
    };
  });

  describe('DTO Schemas', () => {
    it('valida publicarCatalogoCompletoSchema con campos correctos', () => {
      const valido = publicarCatalogoCompletoSchema.parse({
        anio: 2026,
        denominacion: 'Catálogo Institucional TUPA 2026 - Versión 2',
        motivo: 'Actualización general de tasas y requisitos',
        resolucion: 'R.D. N.° 049-2026',
      });
      expect(valido.anio).toBe(2026);
      expect(valido.motivo).toBe('Actualización general de tasas y requisitos');
    });

    it('rechaza publicarCatalogoCompletoSchema con motivo vacío', () => {
      expect(() =>
        publicarCatalogoCompletoSchema.parse({
          anio: 2026,
          motivo: '   ',
        }),
      ).toThrow();
    });

    it('rechaza año inválido', () => {
      expect(() =>
        publicarCatalogoCompletoSchema.parse({
          anio: 1990,
          motivo: 'Válido',
        }),
      ).toThrow();
    });

    it('valida compararCatalogosQuerySchema con UUIDs', () => {
      const res = compararCatalogosQuerySchema.parse({
        versionA: '11111111-1111-1111-1111-111111111111',
        versionB: '22222222-2222-2222-2222-222222222222',
      });
      expect(res.versionA).toBe('11111111-1111-1111-1111-111111111111');
    });
  });

  describe('listarPublicaciones', () => {
    it('devuelve todas las versiones publicadas ordenadas por año y versión', async () => {
      const mockPublicaciones = [
        {
          publicacion_id: 'pub-2',
          denominacion: 'Catálogo 2026 V2',
          anio: 2026,
          numero_version: 2,
          vigente: true,
          total_conceptos: 38,
          usuario_responsable: 'Admin',
        },
        {
          publicacion_id: 'pub-1',
          denominacion: 'Catálogo 2026 V1',
          anio: 2026,
          numero_version: 1,
          vigente: false,
          total_conceptos: 33,
          usuario_responsable: 'Admin',
        },
      ];
      queryMock.mockResolvedValueOnce({ rows: mockPublicaciones });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      const resultado = await service.listarPublicaciones();

      expect(resultado).toEqual(mockPublicaciones);
      expect(queryMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('obtenerPublicacionVigente', () => {
    it('devuelve la publicación con vigente = TRUE', async () => {
      const mockVigente = {
        publicacion_id: 'pub-vigente',
        anio: 2026,
        numero_version: 1,
        vigente: true,
        total_conceptos: 33,
      };
      queryMock.mockResolvedValueOnce({ rows: [mockVigente] });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      const resultado = await service.obtenerPublicacionVigente();

      expect(resultado).toEqual(mockVigente);
    });

    it('devuelve null si no existe publicación vigente', async () => {
      queryMock.mockResolvedValueOnce({ rows: [] });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      const resultado = await service.obtenerPublicacionVigente();

      expect(resultado).toBeNull();
    });
  });

  describe('obtenerPublicacionDetalle', () => {
    it('retorna la cabecera y la lista de ítems snapshot', async () => {
      const mockPub = { publicacion_id: 'pub-1', denominacion: 'Catálogo 2026 V1' };
      const mockItems = [
        { item_id: 'item-1', codigo: '01', nombre: 'Certificado de estudios', monto_texto: 'S/. 11.00' },
        { item_id: 'item-2', codigo: '02', nombre: 'Convalidación', monto_texto: 'S/. 25.00' },
      ];

      queryMock
        .mockResolvedValueOnce({ rows: [mockPub] })
        .mockResolvedValueOnce({ rows: mockItems });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      const detalle = await service.obtenerPublicacionDetalle('pub-1');

      expect(detalle.publicacion).toEqual(mockPub);
      expect(detalle.items).toEqual(mockItems);
      expect(detalle.total).toBe(2);
    });

    it('lanza NotFoundError si la publicación no existe', async () => {
      queryMock.mockResolvedValueOnce({ rows: [] });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      await expect(service.obtenerPublicacionDetalle('no-existe')).rejects.toThrow(NotFoundError);
    });
  });

  describe('prepararPublicacion', () => {
    it('calcula correctamente conceptos nuevos, modificados, retirados y siguiente versión', async () => {
      queryMock.mockImplementation(async (sql: string) => {
        if (sql.includes('FROM sigd_doc.catalogo_institucional c')) {
          return {
            rows: [
              {
                codigo: '01',
                nombre: 'Certificado actualizado',
                monto_texto: 'S/. 15.00',
                tarifas: [{ monto: 15 }],
                requisitos: ['Req 1', 'Req 2'],
                version_numero: 2,
              },
              {
                codigo: '03',
                nombre: 'Concepto nuevo',
                monto_texto: 'S/. 50.00',
                tarifas: [{ monto: 50 }],
                requisitos: ['Req nuevo'],
                version_numero: 1,
              },
            ],
          };
        }
        if (sql.includes('MAX(numero_version)')) {
          return { rows: [{ siguiente_version: '2' }] };
        }
        if (sql.includes('vigente = TRUE')) {
          return { rows: [{ publicacion_id: 'pub-1', anio: 2026, numero_version: 1 }] };
        }
        if (sql.includes('FROM sigd_doc.catalogo_publicacion_item')) {
          return {
            rows: [
              {
                codigo: '01',
                nombre: 'Certificado original',
                monto_texto: 'S/. 11.00',
                tarifas: [{ monto: 11 }],
                requisitos: ['Req 1'],
                numero_version_concepto: 1,
              },
              {
                codigo: '02',
                nombre: 'Concepto a retirar',
                monto_texto: 'S/. 20.00',
                tarifas: [],
                requisitos: [],
                numero_version_concepto: 1,
              },
            ],
          };
        }
        return { rows: [] };
      });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      const prep = await service.prepararPublicacion(2026);

      expect(prep.anio).toBe(2026);
      expect(prep.siguiente_version).toBe(2);
      expect(prep.total_conceptos).toBe(2);
      expect(prep.conceptos_nuevos.map((c) => c.codigo)).toEqual(['03']);
      expect(prep.conceptos_retirados.map((c) => c.codigo)).toEqual(['02']);
      expect(prep.conceptos_modificados.map((c) => c.codigo)).toEqual(['01']);
      expect(prep.cambios_tarifas_requisitos).toHaveLength(1);
      expect(prep.cambios_tarifas_requisitos[0].codigo).toBe('01');
    });

    it('prepararPublicacion para SUIZA-BSP recupera conceptos activos usando última versión técnica sin exigir version_publicada_id', async () => {
      queryMock.mockImplementation(async (sql: string) => {
        if (sql.includes('MAX(numero_version)')) {
          return { rows: [{ siguiente_version: '1' }] };
        }
        if (sql.includes('FROM sigd_doc.catalogo_institucional c')) {
          return {
            rows: [
              {
                catalogo_id: 'bsp-1',
                codigo: 'SUIZA-BSP-01-01',
                nombre: 'Prácticas Iniciales',
                tipo_catalogo: 'BIEN_SERVICIO_PRODUCTIVO',
                rubro: 'Producción',
                sub_rubro: null,
                dependencia: 'Recursos Propios',
                autoridad: 'Dirección',
                vigente: true,
                version_id: 'ver-bsp-1',
                version_numero: 3,
                requisitos: ['Solicitud'],
                tarifas: [{ monto: 35 }],
                monto_texto: 'S/. 35.00',
                base_legal: null,
                fuente: null,
              },
            ],
          };
        }
        if (sql.includes('vigente = TRUE')) {
          return { rows: [] };
        }
        return { rows: [] };
      });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      const prep = await service.prepararPublicacion(2026, 'SUIZA-BSP');

      expect(prep.codigo_catalogo).toBe('SUIZA-BSP');
      expect(prep.bloqueado_sin_resolucion).toBe(true);
      expect(prep.total_conceptos).toBe(1);
      expect(prep.conceptos_incluidos[0].codigo).toBe('SUIZA-BSP-01-01');
      expect(prep.conceptos_incluidos[0].version_numero).toBe(3);
      expect(prep.tiene_inconsistencias).toBe(false);
      expect(prep.inconsistencias).toHaveLength(0);
    });

    it('prepararPublicacion para SUIZA-BSP detecta e informa conceptos que carecen de versión técnica válida', async () => {
      queryMock.mockImplementation(async (sql: string) => {
        if (sql.includes('MAX(numero_version)')) {
          return { rows: [{ siguiente_version: '1' }] };
        }
        if (sql.includes('FROM sigd_doc.catalogo_institucional c')) {
          return {
            rows: [
              {
                catalogo_id: 'bsp-sin-ver',
                codigo: 'SUIZA-BSP-99-99',
                nombre: 'Concepto sin versión',
                tipo_catalogo: 'BIEN_SERVICIO_PRODUCTIVO',
                vigente: true,
                version_id: null,
                version_numero: null,
              },
            ],
          };
        }
        return { rows: [] };
      });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      const prep = await service.prepararPublicacion(2026, 'SUIZA-BSP');

      expect(prep.tiene_inconsistencias).toBe(true);
      expect(prep.inconsistencias).toHaveLength(1);
      expect(prep.inconsistencias[0].codigo).toBe('SUIZA-BSP-99-99');
      expect(prep.total_conceptos).toBe(0);
    });
  });

  describe('publicarCatalogoCompleto', () => {
    it('publica una nueva versión en transacción y actualiza vigente', async () => {
      clientQueryMock.mockImplementation(async (sql: string) => {
        if (sql.includes('BEGIN') || sql.includes('COMMIT') || sql.includes('ROLLBACK')) {
          return { rows: [] };
        }
        if (sql.includes('pg_advisory_xact_lock')) {
          return { rows: [] };
        }
        if (sql.includes('MAX(numero_version)')) {
          return { rows: [{ siguiente_version: '2' }] };
        }
        if (sql.includes('FROM sigd_doc.catalogo_institucional c')) {
          return {
            rows: [
              {
                catalogo_id: 'cat-1',
                codigo: '01',
                nombre: 'Certificado',
                tipo_catalogo: 'PROCEDIMIENTO_ADMINISTRATIVO',
                version_id: 'ver-1',
                version_numero: 1,
                requisitos: [],
                tarifas: [],
                monto_texto: 'S/. 10.00',
              },
            ],
          };
        }
        if (sql.includes('FROM sigd_auth.cuenta_usuario')) {
          return { rows: [{ nombre: 'Profesor Revisor' }] };
        }
        if (sql.includes('FROM sigd_doc.catalogo_publicacion WHERE vigente = TRUE')) {
          return { rows: [{ publicacion_id: 'pub-1', anio: 2026, numero_version: 1 }] };
        }
        if (sql.includes('FROM sigd_doc.catalogo_publicacion_item')) {
          return { rows: [] };
        }
        if (sql.includes('UPDATE sigd_doc.catalogo_publicacion SET vigente = FALSE')) {
          return { rowCount: 1 };
        }
        if (sql.includes('INSERT INTO sigd_doc.catalogo_publicacion (')) {
          return {
            rows: [
              {
                publicacion_id: 'pub-nueva',
                denominacion: 'Catálogo TUPA 2026 V2',
                anio: 2026,
                numero_version: 2,
                vigente: true,
                total_conceptos: 1,
              },
            ],
          };
        }
        if (sql.includes('INSERT INTO sigd_doc.catalogo_publicacion_item')) {
          return { rowCount: 1 };
        }
        if (sql.includes('INSERT INTO sigd_doc.catalogo_institucional_auditoria')) {
          return { rowCount: 1 };
        }
        if (sql.includes('UPDATE sigd_doc.catalogo_institucional')) {
          return { rowCount: 1 };
        }
        return { rows: [] };
      });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      const res = await service.publicarCatalogoCompleto(
        {
          anio: 2026,
          motivo: 'Aprobación oficial docente',
          resolucion: 'R.D. N.° 050-2026',
        },
        'user-uuid-1',
      );

      expect(res.publicacion_id).toBe('pub-nueva');
      expect(res.numero_version).toBe(2);
      expect(res.vigente).toBe(true);
      expect(mockClient.release).toHaveBeenCalled();
    });

    it('rechaza publicación si no existen conceptos activos aprobados', async () => {
      clientQueryMock.mockImplementation(async (sql: string) => {
        if (sql.includes('MAX(numero_version)')) return { rows: [{ siguiente_version: '1' }] };
        if (sql.includes('FROM sigd_doc.catalogo_institucional c')) return { rows: [] };
        return { rows: [] };
      });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      await expect(
        service.publicarCatalogoCompleto(
          { anio: 2026, motivo: 'Publicación vacía' },
          'user-uuid-1',
        ),
      ).rejects.toThrow(ValidationError);
    });

    it('publicarCatalogoCompleto para SUIZA-BSP rechaza publicación si no cuenta con Resolución Directoral', async () => {
      const service = new CatalogoInstitucionalService(mockPool as Pool);
      await expect(
        service.publicarCatalogoCompleto(
          {
            codigo_catalogo: 'SUIZA-BSP',
            anio: 2026,
            motivo: 'Intento de publicación sin resolución',
          },
          'user-uuid-1',
        ),
      ).rejects.toThrow(ValidationError);
    });

    it('publicarCatalogoCompleto para SUIZA-BSP con Resolución Directoral crea snapshot y actualiza version_publicada_id', async () => {
      const updatesRealizados: Array<{ catalogoId: string; versionId: string }> = [];

      clientQueryMock.mockImplementation(async (sql: string, params?: any[]) => {
        if (sql.includes('BEGIN') || sql.includes('COMMIT') || sql.includes('ROLLBACK')) {
          return { rows: [] };
        }
        if (sql.includes('pg_advisory_xact_lock')) {
          return { rows: [] };
        }
        if (sql.includes('MAX(numero_version)')) {
          return { rows: [{ siguiente_version: '1' }] };
        }
        if (sql.includes('FROM sigd_doc.catalogo_institucional c')) {
          return {
            rows: [
              {
                catalogo_id: 'bsp-1',
                codigo: 'SUIZA-BSP-01-01',
                nombre: 'Prácticas Iniciales',
                tipo_catalogo: 'BIEN_SERVICIO_PRODUCTIVO',
                rubro: 'Producción',
                sub_rubro: null,
                dependencia: 'Recursos Propios',
                autoridad: 'Dirección',
                version_id: 'ver-bsp-1',
                version_numero: 1,
                requisitos: [],
                tarifas: [{ monto: 35 }],
                monto_texto: 'S/. 35.00',
              },
            ],
          };
        }
        if (sql.includes('FROM sigd_auth.cuenta_usuario')) {
          return { rows: [{ nombre: 'Director General' }] };
        }
        if (sql.includes('FROM sigd_doc.catalogo_publicacion WHERE vigente = TRUE')) {
          return { rows: [] };
        }
        if (sql.includes('INSERT INTO sigd_doc.catalogo_publicacion (')) {
          return {
            rows: [
              {
                publicacion_id: 'pub-bsp-1',
                codigo_catalogo: 'SUIZA-BSP',
                denominacion: 'Catálogo Institucional de Bienes y Servicios Productivos 2026 - Versión 1',
                anio: 2026,
                numero_version: 1,
                resolucion: 'R.D. N.° 050-2026-IESTP-SUIZA',
                vigente: true,
                total_conceptos: 1,
              },
            ],
          };
        }
        if (sql.includes('INSERT INTO sigd_doc.catalogo_publicacion_item')) {
          return { rowCount: 1 };
        }
        if (sql.includes('UPDATE sigd_doc.catalogo_institucional')) {
          if (params) {
            updatesRealizados.push({ catalogoId: params[0], versionId: params[1] });
          }
          return { rowCount: 1 };
        }
        if (sql.includes('INSERT INTO sigd_doc.catalogo_institucional_auditoria')) {
          return { rowCount: 1 };
        }
        return { rows: [] };
      });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      const res = await service.publicarCatalogoCompleto(
        {
          codigo_catalogo: 'SUIZA-BSP',
          anio: 2026,
          motivo: 'Aprobación oficial formal con Resolución Directoral',
          resolucion: 'R.D. N.° 050-2026-IESTP-SUIZA',
        },
        'user-uuid-1',
      );

      expect(res.publicacion_id).toBe('pub-bsp-1');
      expect(res.codigo_catalogo).toBe('SUIZA-BSP');
      expect(res.numero_version).toBe(1);
      expect(res.vigente).toBe(true);
      expect(updatesRealizados).toEqual([{ catalogoId: 'bsp-1', versionId: 'ver-bsp-1' }]);
    });

    it('publicarCatalogoCompleto para SUIZA-BSP rechaza publicación si existen conceptos activos sin versión técnica', async () => {
      clientQueryMock.mockImplementation(async (sql: string) => {
        if (sql.includes('pg_advisory_xact_lock')) return { rows: [] };
        if (sql.includes('MAX(numero_version)')) return { rows: [{ siguiente_version: '1' }] };
        if (sql.includes('FROM sigd_doc.catalogo_institucional c')) {
          return {
            rows: [
              {
                catalogo_id: 'bsp-sin-ver',
                codigo: 'SUIZA-BSP-01-99',
                nombre: 'Concepto sin versión técnica',
                tipo_catalogo: 'BIEN_SERVICIO_PRODUCTIVO',
                version_id: null,
                version_numero: null,
              },
            ],
          };
        }
        return { rows: [] };
      });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      await expect(
        service.publicarCatalogoCompleto(
          {
            codigo_catalogo: 'SUIZA-BSP',
            anio: 2026,
            motivo: 'Publicación con conceptos incompletos',
            resolucion: 'R.D. N.° 050-2026-IESTP-SUIZA',
          },
          'user-uuid-1',
        ),
      ).rejects.toThrow(ValidationError);
    });
  });

  describe('compararPublicaciones', () => {
    it('compara dos versiones y resalta diferencias en precios, requisitos y plazos', async () => {
      queryMock.mockImplementation(async (sql: string, params: any[]) => {
        if (sql.includes('FROM sigd_doc.catalogo_publicacion WHERE publicacion_id')) {
          const id = params[0];
          return {
            rows: [
              {
                publicacion_id: id,
                denominacion: id === 'pub-a' ? 'Versión 1' : 'Versión 2',
                anio: 2026,
                numero_version: id === 'pub-a' ? 1 : 2,
              },
            ],
          };
        }
        if (sql.includes('FROM sigd_doc.catalogo_publicacion_item')) {
          const id = params[0];
          if (id === 'pub-a') {
            return {
              rows: [
                {
                  codigo: '01',
                  nombre: 'Trámite 01',
                  monto_texto: 'S/. 10.00',
                  tarifas: [{ monto: 10 }],
                  requisitos: ['DNI'],
                  plazo: '05 días',
                  numero_version_concepto: 1,
                },
                {
                  codigo: '02',
                  nombre: 'Trámite retirado',
                  monto_texto: 'S/. 20.00',
                  tarifas: [],
                  requisitos: [],
                  plazo: '01 día',
                  numero_version_concepto: 1,
                },
              ],
            };
          }
          if (id === 'pub-b') {
            return {
              rows: [
                {
                  codigo: '01',
                  nombre: 'Trámite 01',
                  monto_texto: 'S/. 15.00',
                  tarifas: [{ monto: 15 }],
                  requisitos: ['DNI', 'Foto'],
                  plazo: '03 días',
                  numero_version_concepto: 2,
                },
                {
                  codigo: '03',
                  nombre: 'Trámite nuevo',
                  monto_texto: 'S/. 30.00',
                  tarifas: [],
                  requisitos: [],
                  plazo: '02 días',
                  numero_version_concepto: 1,
                },
              ],
            };
          }
        }
        return { rows: [] };
      });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      const comp = await service.compararPublicaciones('pub-a', 'pub-b');

      expect(comp.resumen.nuevos).toBe(1);
      expect(comp.resumen.retirados).toBe(1);
      expect(comp.resumen.modificados).toBe(1);
      expect(comp.resumen.sinCambios).toBe(0);

      expect(comp.conceptosNuevos[0].codigo).toBe('03');
      expect(comp.conceptosRetirados[0].codigo).toBe('02');

      const mod = comp.conceptosModificados[0];
      expect(mod.codigo).toBe('01');
      expect(mod.diferencias.cambioPrecio).toBe(true);
      expect(mod.diferencias.cambioRequisitos).toBe(true);
      expect(mod.diferencias.cambioPlazo).toBe(true);
    });

    it('rechaza comparar versiones de catálogos institucionales diferentes (TUPA vs SUIZA-BSP)', async () => {
      queryMock.mockImplementation(async (sql: string, params: any[]) => {
        if (params?.[0] === 'pub-tupa') {
          return { rows: [{ publicacion_id: 'pub-tupa', codigo_catalogo: 'TUPA', denominacion: 'TUPA 2026' }] };
        }
        if (params?.[0] === 'pub-bsp') {
          return { rows: [{ publicacion_id: 'pub-bsp', codigo_catalogo: 'SUIZA-BSP', denominacion: 'SUIZA-BSP 2026' }] };
        }
        return { rows: [] };
      });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      try {
        await service.compararPublicaciones('pub-tupa', 'pub-bsp');
        expect.unreachable();
      } catch (err: any) {
        expect(err).toBeInstanceOf(ValidationError);
        expect(err.invalidParams[0].reason).toMatch(/No se permite comparar versiones entre catálogos institucionales diferentes/);
      }
    });

    it('bloquea la publicación del catálogo SUIZA-BSP sin resolución directoral aprobatoria', async () => {
      const service = new CatalogoInstitucionalService(mockPool as Pool);
      try {
        await service.publicarCatalogoCompleto(
          {
            codigo_catalogo: 'SUIZA-BSP',
            anio: 2026,
            motivo: 'Intento de publicación sin resolución',
            resolucion: null,
          },
          'usr-1',
        );
        expect.unreachable();
      } catch (err: any) {
        expect(err).toBeInstanceOf(ValidationError);
        expect(err.invalidParams[0].reason).toMatch(/La publicación oficial del catálogo SUIZA-BSP está bloqueada institucionalmente/);
      }
    });

    it('listarAuditoria segrega registros entre catálogos TUPA y SUIZA-BSP', async () => {
      queryMock.mockResolvedValueOnce({
        rows: [
          {
            auditoria_id: 'aud-1',
            fecha_hora: '2026-11-06T10:00:00Z',
            operacion: 'PUBLICAR_CATALOGO_COMPLETO',
            motivo: 'Aprobación y publicación oficial del Catálogo Institucional TUPA 2026',
            usuario: 'Dirección General',
            concepto_codigo: '01',
            concepto_nombre: 'Certificado de estudios',
            codigo_catalogo: 'TUPA',
            datos_antes: null,
            datos_despues: { version: 1 },
          },
          {
            auditoria_id: 'aud-2',
            fecha_hora: '2026-11-06T10:05:00Z',
            operacion: 'ACTIVAR',
            motivo: 'Activación de bien productivo',
            usuario: 'Administrador',
            concepto_codigo: 'SUIZA-BSP-01-01',
            concepto_nombre: 'Prácticas Iniciales',
            codigo_catalogo: 'SUIZA-BSP',
            datos_antes: { vigente: false },
            datos_despues: { vigente: true },
          },
        ],
      });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      const resBsp = await service.listarAuditoria('SUIZA-BSP');
      expect(resBsp).toHaveLength(1);
      expect(resBsp[0].concepto_codigo).toBe('SUIZA-BSP-01-01');

      queryMock.mockResolvedValueOnce({
        rows: [
          {
            auditoria_id: 'aud-1',
            fecha_hora: '2026-11-06T10:00:00Z',
            operacion: 'PUBLICAR_CATALOGO_COMPLETO',
            motivo: 'Aprobación y publicación oficial del Catálogo Institucional TUPA 2026',
            usuario: 'Dirección General',
            concepto_codigo: '01',
            concepto_nombre: 'Certificado de estudios',
            codigo_catalogo: 'TUPA',
            datos_antes: null,
            datos_despues: { version: 1 },
          },
        ],
      });

      const resTupa = await service.listarAuditoria('TUPA');
      expect(resTupa).toHaveLength(1);
      expect(resTupa[0].motivo).toBe('Aprobación y publicación oficial del Catálogo Institucional TUPA 2026');
      expect(resTupa[0].usuario).toBe('Dirección General');
    });
    it('listarAuditoriaPaginada pagina correctamente y calcula total_paginas', async () => {
      queryMock.mockResolvedValueOnce({
        rows: [
          {
            auditoria_id: 'aud-page-1',
            fecha_hora: '2026-11-06T14:00:00Z',
            operacion: 'ACTIVAR',
            motivo: 'Activación de bien productivo',
            usuario: 'Administrador',
            concepto_codigo: 'SUIZA-BSP-01-01',
            concepto_nombre: 'Prácticas Iniciales',
            codigo_catalogo: 'SUIZA-BSP',
            datos_antes: { vigente: false },
            datos_despues: { vigente: true },
            total_coincidentes: 34,
          },
        ],
      });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      const res = await service.listarAuditoriaPaginada({
        catalogo: 'SUIZA-BSP',
        pagina: 1,
        limite: 10,
      });

      expect(res.total).toBe(34);
      expect(res.pagina).toBe(1);
      expect(res.limite).toBe(10);
      expect(res.total_paginas).toBe(4);
      expect(res.auditoria).toHaveLength(1);
      expect(res.auditoria[0].concepto_codigo).toBe('SUIZA-BSP-01-01');
    });

    it('listarAuditoriaPaginada filtra por rango de fechas y operación', async () => {
      queryMock.mockResolvedValueOnce({
        rows: [
          {
            auditoria_id: 'aud-date-1',
            fecha_hora: '2026-11-06T09:30:00Z',
            operacion: 'PUBLICAR_CATALOGO_COMPLETO',
            motivo: 'Publicación oficial TUPA 2026',
            usuario: 'Dirección General',
            concepto_codigo: '01',
            concepto_nombre: 'Certificado de estudios',
            codigo_catalogo: 'TUPA',
            datos_antes: null,
            datos_despues: { version: 1 },
            total_coincidentes: 1,
          },
        ],
      });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      const res = await service.listarAuditoriaPaginada({
        catalogo: 'TUPA',
        fecha_desde: '2026-11-01',
        fecha_hasta: '2026-11-06',
        operacion: 'PUBLICAR_CATALOGO_COMPLETO',
      });

      expect(res.total).toBe(1);
      expect(res.auditoria[0].operacion).toBe('PUBLICAR_CATALOGO_COMPLETO');
      expect(res.auditoria[0].codigo_catalogo).toBe('TUPA');
    });
  });

  describe('Exportación Documental Institucional (PDF y Excel)', () => {
    it('exportarCatalogo genera PDF para SUIZA-BSP con estado ACTIVO INSTITUCIONAL – NO PUBLICADO y sin resolución TUPA', async () => {
      // Simular 33 conceptos productivos
      const itemsSuiza = Array.from({ length: 33 }, (_, i) => ({
        catalogo_id: `cat-suiza-${i + 1}`,
        codigo: `SUIZA-BSP-${String(Math.floor(i / 10) + 1).padStart(2, '0')}-${String((i % 10) + 1).padStart(2, '0')}`,
        nombre: `Bien o Servicio Productivo ${i + 1}`,
        rubro: 'GESTIÓN DE RECURSOS PROPIOS Y ACTIVIDADES PRODUCTIVAS',
        dependencia: 'Gestión de Recursos Propios',
        vigente: true,
        version_id: `v-suiza-${i + 1}`,
        numero_version: 1,
        requisitos: ['Pago en Tesorería', 'Comprobante de pago'],
        tarifas: [{ monto_texto: `S/. ${(i + 1) * 10}.00`, monto_original: (i + 1) * 10 }],
        monto_texto: `S/. ${(i + 1) * 10}.00`,
        base_legal: null,
      }));

      queryMock.mockResolvedValueOnce({ rows: itemsSuiza }); // SELECT catalogo_institucional
      queryMock.mockResolvedValueOnce({ rows: [] }); // INSERT auditoria

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      const res = await service.exportarCatalogo('SUIZA-BSP', 'PDF', 'Dirección General');

      expect(res.buffer).toBeInstanceOf(Buffer);
      expect(res.buffer.length).toBeGreaterThan(1000);
      expect(res.contentType).toBe('application/pdf');
      expect(res.filename).toMatch(/^IESTP_SUIZA_CATALOGO_SUIZA-BSP_\d{4}-\d{2}-\d{2}\.pdf$/);

      // Verificar que se registró la trazabilidad en auditoría
      const insertAuditCall = queryMock.mock.calls.find((call: any[]) =>
        call[0]?.includes('sigd_doc.catalogo_institucional_auditoria'),
      );
      expect(insertAuditCall).toBeDefined();
      expect(insertAuditCall[1][2]).toBe('EXPORTAR_PDF');
      const auditPayload = JSON.parse(insertAuditCall[1][6]);
      expect(auditPayload.catalogo).toBe('SUIZA-BSP');
      expect(auditPayload.resolucion).toBeNull();
      expect(auditPayload.total_registros).toBe(33);
    }, 15000);

    it('exportarCatalogo genera Excel para SUIZA-BSP con 33 registros y hojas organizadas', async () => {
      const itemsSuiza = Array.from({ length: 33 }, (_, i) => ({
        catalogo_id: `cat-suiza-${i + 1}`,
        codigo: `SUIZA-BSP-${String(Math.floor(i / 10) + 1).padStart(2, '0')}-${String((i % 10) + 1).padStart(2, '0')}`,
        nombre: `Bien o Servicio Productivo ${i + 1}`,
        rubro: 'GESTIÓN DE RECURSOS PROPIOS',
        dependencia: 'Gestión de Recursos Propios',
        vigente: true,
        version_id: `v-suiza-${i + 1}`,
        numero_version: 1,
        requisitos: ['Pago en Tesorería'],
        tarifas: [{ monto_texto: 'S/. 35.00', monto_original: 35 }],
        monto_texto: 'S/. 35.00',
        base_legal: null,
      }));

      queryMock.mockResolvedValueOnce({ rows: itemsSuiza });
      queryMock.mockResolvedValueOnce({ rows: [] });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      const res = await service.exportarCatalogo('SUIZA-BSP', 'EXCEL', 'Dirección General');

      expect(res.buffer).toBeInstanceOf(Buffer);
      expect(res.buffer.length).toBeGreaterThan(1000);
      expect(res.contentType).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      expect(res.filename).toMatch(/^IESTP_SUIZA_CATALOGO_SUIZA-BSP_\d{4}-\d{2}-\d{2}\.xlsx$/);

      const insertAuditCall = queryMock.mock.calls.find((call: any[]) =>
        call[0]?.includes('sigd_doc.catalogo_institucional_auditoria'),
      );
      expect(insertAuditCall).toBeDefined();
      expect(insertAuditCall[1][2]).toBe('EXPORTAR_EXCEL');
    });

    it('exportarCatalogo genera PDF para SUIZA-BSP con versión de trabajo institucional y sin resolución TUPA', async () => {
      const itemsSuiza = Array.from({ length: 33 }, (_, i) => ({
        codigo: `SUIZA-BSP-01-${String(i + 1).padStart(2, '0')}`,
        nombre: `Bien o Servicio Productivo ${i + 1}`,
        rubro: 'VENTA DE SERVICIOS',
        dependencia: 'Gestión de Recursos Propios',
        monto_texto: 'S/. 35.00',
        tarifas: [{ monto_original: 35.0, monto_texto: 'S/. 35.00' }],
        requisitos: ['Pago en Tesorería'],
        vigente: true,
      }));

      queryMock.mockResolvedValueOnce({ rows: itemsSuiza }); // SELECT catalogo_institucional
      queryMock.mockResolvedValueOnce({ rows: [] }); // INSERT auditoria

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      const res = await service.exportarCatalogo('SUIZA-BSP', 'PDF', 'Dirección General');

      expect(res.buffer).toBeInstanceOf(Buffer);
      expect(res.buffer.length).toBeGreaterThan(1000);
      expect(res.contentType).toBe('application/pdf');
      expect(res.filename).toContain('IESTP_SUIZA_CATALOGO_SUIZA-BSP_');
      expect(res.filename).not.toContain('048-2026');
      expect(res.filename.endsWith('.pdf')).toBe(true);

      const insertAuditCall = queryMock.mock.calls.find((call: any[]) =>
        call[0]?.includes('sigd_doc.catalogo_institucional_auditoria'),
      );
      expect(insertAuditCall).toBeDefined();
      expect(insertAuditCall[1][2]).toBe('EXPORTAR_PDF');
      const auditPayload = JSON.parse(insertAuditCall[1][6]);
      expect(auditPayload.catalogo).toBe('SUIZA-BSP');
      expect(auditPayload.resolucion).toBeNull();
      expect(auditPayload.version).toBe('VERSIÓN DE TRABAJO INSTITUCIONAL – AÑO 2026');
      expect(auditPayload.total_registros).toBe(33);
    }, 20000);

    it('exportarCatalogo genera Excel para SUIZA-BSP con versión de trabajo y 33 conceptos', async () => {
      const itemsSuiza = Array.from({ length: 33 }, (_, i) => ({
        codigo: `SUIZA-BSP-01-${String(i + 1).padStart(2, '0')}`,
        nombre: `Bien o Servicio Productivo ${i + 1}`,
        rubro: 'VENTA DE SERVICIOS',
        dependencia: 'Gestión de Recursos Propios',
        monto_texto: 'S/. 35.00',
        tarifas: [{ monto_original: 35.0, monto_texto: 'S/. 35.00' }],
        requisitos: ['Pago en Tesorería'],
        vigente: true,
      }));

      queryMock.mockResolvedValueOnce({ rows: itemsSuiza });
      queryMock.mockResolvedValueOnce({ rows: [] });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      const res = await service.exportarCatalogo('SUIZA-BSP', 'EXCEL', 'Dirección General');

      expect(res.buffer).toBeInstanceOf(Buffer);
      expect(res.buffer.length).toBeGreaterThan(1000);
      expect(res.contentType).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      expect(res.filename).toContain('IESTP_SUIZA_CATALOGO_SUIZA-BSP_');
      expect(res.filename).not.toContain('048-2026');
      expect(res.filename.endsWith('.xlsx')).toBe(true);

      const insertAuditCall = queryMock.mock.calls.find((call: any[]) =>
        call[0]?.includes('sigd_doc.catalogo_institucional_auditoria'),
      );
      expect(insertAuditCall).toBeDefined();
      expect(insertAuditCall[1][2]).toBe('EXPORTAR_EXCEL');
      const auditPayload = JSON.parse(insertAuditCall[1][6]);
      expect(auditPayload.catalogo).toBe('SUIZA-BSP');
      expect(auditPayload.resolucion).toBeNull();
      expect(auditPayload.version).toBe('VERSIÓN DE TRABAJO INSTITUCIONAL – AÑO 2026');
    });

    it('exportarCatalogo genera PDF para TUPA con sustento R.D. N.° 048-2026-IESTP-SUIZA y versión 2026-V1', async () => {
      // Simular publicación vigente y snapshot de 33 procedimientos
      queryMock.mockResolvedValueOnce({
        rows: [
          {
            publicacion_id: 'pub-tupa-v1-uuid',
            resolucion: 'R.D. N.° 048-2026-IESTP-SUIZA',
            numero_version: 1,
            anio: 2026,
          },
        ],
      });

      const itemsTupa = Array.from({ length: 33 }, (_, i) => ({
        codigo: String(i + 1).padStart(2, '0'),
        nombre: `Procedimiento Administrativo Oficial ${i + 1}`,
        dependencia: 'Mesa de Partes / Secretaría Académica',
        monto_texto: i === 0 ? 'S/. 11.00 por semestre' : 'Gratuito',
        requisitos: ['Solicitud FUT', 'Copia DNI'],
      }));

      queryMock.mockResolvedValueOnce({ rows: itemsTupa }); // SELECT catalogo_publicacion_item
      queryMock.mockResolvedValueOnce({ rows: [] }); // INSERT auditoria

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      const res = await service.exportarCatalogo('TUPA', 'PDF', 'Dirección General');

      expect(res.buffer).toBeInstanceOf(Buffer);
      expect(res.buffer.length).toBeGreaterThan(1000);
      expect(res.contentType).toBe('application/pdf');
      expect(res.filename).toContain('IESTP_SUIZA_TUPA_2026-V1_RD-048-2026');
      expect(res.filename.endsWith('.pdf')).toBe(true);

      const insertAuditCall = queryMock.mock.calls.find((call: any[]) =>
        call[0]?.includes('sigd_doc.catalogo_institucional_auditoria'),
      );
      expect(insertAuditCall).toBeDefined();
      expect(insertAuditCall[1][2]).toBe('EXPORTAR_PDF');
      const auditPayload = JSON.parse(insertAuditCall[1][6]);
      expect(auditPayload.catalogo).toBe('TUPA');
      expect(auditPayload.resolucion).toBe('R.D. N.° 048-2026-IESTP-SUIZA');
      expect(auditPayload.total_registros).toBe(33);
    }, 20000);

    it('exportarCatalogo genera Excel para TUPA y registra evento de auditoría', async () => {
      queryMock.mockResolvedValueOnce({
        rows: [
          {
            publicacion_id: 'pub-tupa-v1-uuid',
            resolucion: 'R.D. N.° 048-2026-IESTP-SUIZA',
            numero_version: 1,
            anio: 2026,
          },
        ],
      });

      const itemsTupa = Array.from({ length: 33 }, (_, i) => ({
        codigo: String(i + 1).padStart(2, '0'),
        nombre: `Procedimiento Administrativo Oficial ${i + 1}`,
        dependencia: 'Secretaría Académica',
        monto_texto: 'Gratuito',
        requisitos: ['Solicitud FUT'],
      }));

      queryMock.mockResolvedValueOnce({ rows: itemsTupa });
      queryMock.mockResolvedValueOnce({ rows: [] });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      const res = await service.exportarCatalogo('TUPA', 'EXCEL', 'Dirección General');

      expect(res.buffer).toBeInstanceOf(Buffer);
      expect(res.buffer.length).toBeGreaterThan(1000);
      expect(res.contentType).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      expect(res.filename).toContain('IESTP_SUIZA_TUPA_2026-V1_RD-048-2026');
      expect(res.filename.endsWith('.xlsx')).toBe(true);

      const insertAuditCall = queryMock.mock.calls.find((call: any[]) =>
        call[0]?.includes('sigd_doc.catalogo_institucional_auditoria'),
      );
      expect(insertAuditCall).toBeDefined();
      expect(insertAuditCall[1][2]).toBe('EXPORTAR_EXCEL');
    });

    it('exportarCatalogo genera PDF para SUIZA-BSP con versión de trabajo institucional y sin resolución TUPA', async () => {
      const itemsSuiza = Array.from({ length: 33 }, (_, i) => ({
        codigo: `SUIZA-BSP-01-${String(i + 1).padStart(2, '0')}`,
        nombre: `Bien o Servicio Productivo ${i + 1}`,
        rubro: 'VENTA DE SERVICIOS',
        dependencia: 'Gestión de Recursos Propios',
        monto_texto: 'S/. 35.00',
        tarifas: [{ monto_original: 35.0, monto_texto: 'S/. 35.00' }],
        requisitos: ['Pago en Tesorería'],
        vigente: true,
      }));

      queryMock.mockResolvedValueOnce({ rows: itemsSuiza }); // SELECT catalogo_institucional
      queryMock.mockResolvedValueOnce({ rows: [] }); // INSERT auditoria

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      const res = await service.exportarCatalogo('SUIZA-BSP', 'PDF', 'Dirección General');

      expect(res.buffer).toBeInstanceOf(Buffer);
      expect(res.buffer.length).toBeGreaterThan(1000);
      expect(res.contentType).toBe('application/pdf');
      expect(res.filename).toContain('IESTP_SUIZA_CATALOGO_SUIZA-BSP_');
      expect(res.filename).not.toContain('048-2026');
      expect(res.filename.endsWith('.pdf')).toBe(true);

      const insertAuditCall = queryMock.mock.calls.find((call: any[]) =>
        call[0]?.includes('sigd_doc.catalogo_institucional_auditoria'),
      );
      expect(insertAuditCall).toBeDefined();
      expect(insertAuditCall[1][2]).toBe('EXPORTAR_PDF');
      const auditPayload = JSON.parse(insertAuditCall[1][6]);
      expect(auditPayload.catalogo).toBe('SUIZA-BSP');
      expect(auditPayload.resolucion).toBeNull();
      expect(auditPayload.version).toBe('VERSIÓN DE TRABAJO INSTITUCIONAL – AÑO 2026');
      expect(auditPayload.total_registros).toBe(33);
    }, 20000);

    it('exportarCatalogo genera Excel para SUIZA-BSP con versión de trabajo y 33 conceptos', async () => {
      const itemsSuiza = Array.from({ length: 33 }, (_, i) => ({
        codigo: `SUIZA-BSP-01-${String(i + 1).padStart(2, '0')}`,
        nombre: `Bien o Servicio Productivo ${i + 1}`,
        rubro: 'VENTA DE SERVICIOS',
        dependencia: 'Gestión de Recursos Propios',
        monto_texto: 'S/. 35.00',
        tarifas: [{ monto_original: 35.0, monto_texto: 'S/. 35.00' }],
        requisitos: ['Pago en Tesorería'],
        vigente: true,
      }));

      queryMock.mockResolvedValueOnce({ rows: itemsSuiza });
      queryMock.mockResolvedValueOnce({ rows: [] });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      const res = await service.exportarCatalogo('SUIZA-BSP', 'EXCEL', 'Dirección General');

      expect(res.buffer).toBeInstanceOf(Buffer);
      expect(res.buffer.length).toBeGreaterThan(1000);
      expect(res.contentType).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      expect(res.filename).toContain('IESTP_SUIZA_CATALOGO_SUIZA-BSP_');
      expect(res.filename).not.toContain('048-2026');
      expect(res.filename.endsWith('.xlsx')).toBe(true);

      const insertAuditCall = queryMock.mock.calls.find((call: any[]) =>
        call[0]?.includes('sigd_doc.catalogo_institucional_auditoria'),
      );
      expect(insertAuditCall).toBeDefined();
      expect(insertAuditCall[1][2]).toBe('EXPORTAR_EXCEL');
      const auditPayload = JSON.parse(insertAuditCall[1][6]);
      expect(auditPayload.catalogo).toBe('SUIZA-BSP');
      expect(auditPayload.resolucion).toBeNull();
      expect(auditPayload.version).toBe('VERSIÓN DE TRABAJO INSTITUCIONAL – AÑO 2026');
    });
  });

  describe('Gobernanza y Bloqueo de Publicación Individual SUIZA-BSP', () => {
    it('bloquea publicación individual para conceptos SUIZA-BSP', async () => {
      clientQueryMock.mockImplementation(async (sql: string) => {
        if (sql.includes('BEGIN') || sql.includes('COMMIT') || sql.includes('ROLLBACK')) {
          return { rows: [] };
        }
        if (sql.includes('FOR UPDATE')) {
          return {
            rows: [
              {
                catalogo_id: 'bsp-uuid-01',
                codigo: 'SUIZA-BSP-01-01',
                nombre: 'Prácticas Iniciales',
                tipo_catalogo: 'BIEN_SERVICIO_PRODUCTIVO',
                vigente: true,
                version_publicada_id: null,
              },
            ],
          };
        }
        return { rows: [] };
      });

      const service = new CatalogoInstitucionalService(mockPool as Pool);

      await expect(
        service.cambiarEstado(
          'bsp-uuid-01',
          { version_publicada_id: 'vers-uuid-v3', motivo: 'Intento de publicación' },
          'user-admin',
        ),
      ).rejects.toThrow(ValidationError);
    });

    it('permite retirar publicación individual (version_publicada_id = null) para SUIZA-BSP', async () => {
      clientQueryMock.mockImplementation(async (sql: string) => {
        if (sql.includes('BEGIN') || sql.includes('COMMIT') || sql.includes('ROLLBACK')) {
          return { rows: [] };
        }
        if (sql.includes('FOR UPDATE')) {
          return {
            rows: [
              {
                catalogo_id: 'bsp-uuid-01',
                codigo: 'SUIZA-BSP-01-01',
                nombre: 'Prácticas Iniciales',
                tipo_catalogo: 'BIEN_SERVICIO_PRODUCTIVO',
                vigente: true,
                version_publicada_id: 'vers-uuid-v3',
              },
            ],
          };
        }
        if (sql.includes('UPDATE sigd_doc.catalogo_institucional')) {
          return {
            rows: [
              {
                catalogo_id: 'bsp-uuid-01',
                codigo: 'SUIZA-BSP-01-01',
                tipo_catalogo: 'BIEN_SERVICIO_PRODUCTIVO',
                vigente: true,
                version_publicada_id: null,
              },
            ],
          };
        }
        return { rows: [] };
      });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      const res = await service.cambiarEstado(
        'bsp-uuid-01',
        { version_publicada_id: null, motivo: 'Retiro de publicación individual' },
        'user-admin',
      );

      expect(res.version_publicada_id).toBeNull();
      expect(res.vigente).toBe(true);
    });

    it('permite publicar versión individual para conceptos TUPA', async () => {
      clientQueryMock.mockImplementation(async (sql: string) => {
        if (sql.includes('BEGIN') || sql.includes('COMMIT') || sql.includes('ROLLBACK')) {
          return { rows: [] };
        }
        if (sql.includes('FOR UPDATE')) {
          return {
            rows: [
              {
                catalogo_id: 'tupa-uuid-01',
                codigo: 'TUPA-01',
                nombre: 'Certificado de Estudios',
                tipo_catalogo: 'PROCEDIMIENTO_ADMINISTRATIVO',
                vigente: true,
                version_publicada_id: null,
              },
            ],
          };
        }
        if (sql.includes('FROM sigd_doc.catalogo_institucional_version')) {
          return {
            rows: [{ catalogo_id: 'tupa-uuid-01' }],
          };
        }
        if (sql.includes('UPDATE sigd_doc.catalogo_institucional')) {
          return {
            rows: [
              {
                catalogo_id: 'tupa-uuid-01',
                codigo: 'TUPA-01',
                tipo_catalogo: 'PROCEDIMIENTO_ADMINISTRATIVO',
                vigente: true,
                version_publicada_id: 'vers-tupa-v1',
              },
            ],
          };
        }
        return { rows: [] };
      });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      const res = await service.cambiarEstado(
        'tupa-uuid-01',
        { version_publicada_id: 'vers-tupa-v1', motivo: 'Publicación individual autorizada en TUPA' },
        'user-admin',
      );

      expect(res.version_publicada_id).toBe('vers-tupa-v1');
    });

    it('prepararPublicacion con catalogo=SUIZA-BSP asigna codigo_catalogo y bloquea sin resolucion', async () => {
      queryMock.mockImplementation(async (sql: string) => {
        if (sql.includes('MAX(numero_version)')) {
          return { rows: [{ siguiente_version: '1' }] };
        }
        if (sql.includes('WHERE anio = $1 AND codigo_catalogo = $2')) {
          return { rows: [] };
        }
        if (sql.includes('vigente = TRUE AND codigo_catalogo = $1')) {
          return { rows: [] };
        }
        return { rows: [] };
      });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      const prep = await service.prepararPublicacion(2026, 'SUIZA-BSP');

      expect(prep.codigo_catalogo).toBe('SUIZA-BSP');
      expect(prep.bloqueado_sin_resolucion).toBe(true);
      expect(prep.publicacion_vigente_actual).toBeNull();
    });

    it('prepararPublicacion con catalogo=TUPA asigna codigo_catalogo TUPA y recupera resolución', async () => {
      queryMock.mockImplementation(async (sql: string) => {
        if (sql.includes('MAX(numero_version)')) {
          return { rows: [{ siguiente_version: '2' }] };
        }
        if (sql.includes('WHERE anio = $1 AND codigo_catalogo = $2')) {
          return { rows: [{ publicacion_id: 'pub-tupa-v1', resolucion: 'R.D. N.° 048-2026-IESTP-SUIZA' }] };
        }
        return { rows: [] };
      });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      const prep = await service.prepararPublicacion(2026, 'TUPA');

      expect(prep.codigo_catalogo).toBe('TUPA');
      expect(prep.bloqueado_sin_resolucion).toBe(false);
      expect(prep.publicacion_vigente_actual?.resolucion).toBe('R.D. N.° 048-2026-IESTP-SUIZA');
    });
  });
});
