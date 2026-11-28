import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Pool, PoolClient } from 'pg';
import ExcelJS from 'exceljs';
import {
  CatalogoInstitucionalService,
  normalizarTextoUtf8,
} from '../../../../src/domains/organicore/catalogoInstitucional.service.js';
import { CatalogoExportadorService } from '../../../../src/domains/organicore/catalogoExportador.service.js';
import { ValidationError } from '../../../../src/shared/domain/errors/index.js';

describe('CatalogoInstitucionalService - Versionado Anual y Continuo', () => {
  let mockClient: Partial<PoolClient>;
  let mockPool: Partial<Pool>;
  let queryMock: ReturnType<typeof vi.fn>;
  let clientQueryMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    queryMock = vi.fn();
    clientQueryMock = vi.fn();

    mockClient = {
      query: clientQueryMock,
      release: vi.fn(),
    };

    mockPool = {
      query: queryMock,
      connect: vi.fn().mockResolvedValue(mockClient as PoolClient),
    };

    // Client transaction default handlers
    clientQueryMock.mockImplementation((sql: string) => {
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
        return Promise.resolve({ rows: [] });
      }
      if (sql.includes('pg_advisory_xact_lock')) {
        return Promise.resolve({ rows: [] });
      }
      return Promise.resolve({ rows: [] });
    });
  });

  describe('crearEdicionAnual', () => {
    it('crea exitosamente un borrador para una nueva edición anual (V1) copiando conceptos vigentes', async () => {
      const borradorId = 'b-1234-5678';
      clientQueryMock.mockImplementation((sql: string) => {
        if (sql.includes('SELECT borrador_id, estado')) {
          // No hay borrador previo activo
          return Promise.resolve({ rows: [] });
        }
        if (sql.includes('INSERT INTO sigd_doc.catalogo_borrador')) {
          return Promise.resolve({
            rows: [
              {
                borrador_id: borradorId,
                codigo_catalogo: 'SUIZA-BSP',
                anio: 2027,
                numero_version: 1,
                denominacion: 'Catálogo Institucional de Bienes y Servicios Productivos 2027 - Edición V1',
                tipo_edicion: 'NUEVA_EDICION_ANUAL',
                estado: 'BORRADOR',
                motivo: 'Apertura de tarifario 2027',
              },
            ],
          });
        }
        if (sql.includes('FROM sigd_doc.catalogo_institucional c')) {
          // Conceptos vigentes del maestro
          return Promise.resolve({
            rows: [
              {
                catalogo_id: 'cat-1',
                codigo: 'SUIZA-BSP-01-01',
                nombre: 'Leche fresca',
                tipo_catalogo: 'BIEN_SERVICIO_PRODUCTIVO',
                rubro: 'Bovinos',
                dependencia: 'Producción',
                autoridad: 'Dirección',
                version_id: 'ver-1',
                numero_version: 1,
                requisitos: [],
                tarifas: [{ monto_original: 3.5 }],
                monto_texto: 'S/. 3.50',
                base_legal: null,
                fuente: null,
              },
            ],
          });
        }
        return Promise.resolve({ rows: [] });
      });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      const res = await service.crearEdicionAnual({
        codigo_catalogo: 'SUIZA-BSP',
        anio: 2027,
        copiar_conceptos: true,
        motivo: 'Apertura de tarifario 2027',
      });

      expect(res.borrador_id).toBe(borradorId);
      expect(res.anio).toBe(2027);
      expect(res.numero_version).toBe(1);
      expect(res.total_conceptos).toBe(1);
    });

    it('rechaza la creación de una edición anual si ya existe un borrador activo para ese año', async () => {
      clientQueryMock.mockImplementation((sql: string) => {
        if (sql.includes('SELECT borrador_id, estado')) {
          return Promise.resolve({
            rows: [{ borrador_id: 'b-existente', estado: 'EN_REVISION', anio: 2027, numero_version: 1 }],
          });
        }
        return Promise.resolve({ rows: [] });
      });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      await expect(
        service.crearEdicionAnual({
          codigo_catalogo: 'SUIZA-BSP',
          anio: 2027,
          copiar_conceptos: true,
          motivo: 'Intento duplicado',
        }),
      ).rejects.toThrow(ValidationError);
    });
  });

  describe('crearNuevaVersion (Revisión continua)', () => {
    it('crea exitosamente una nueva revisión borrador para el siguiente número de versión', async () => {
      clientQueryMock.mockImplementation((sql: string) => {
        if (sql.includes('SELECT borrador_id, estado')) {
          return Promise.resolve({ rows: [] });
        }
        if (sql.includes('SELECT COALESCE(MAX(numero_version), 0)::int AS max_ver')) {
          return Promise.resolve({ rows: [{ max_ver: 1 }] });
        }
        if (sql.includes('INSERT INTO sigd_doc.catalogo_borrador')) {
          return Promise.resolve({
            rows: [
              {
                borrador_id: 'b-rev-2',
                codigo_catalogo: 'SUIZA-BSP',
                anio: 2026,
                numero_version: 2,
                denominacion: 'Catálogo Institucional de Bienes y Servicios Productivos 2026 - Revisión V2',
                tipo_edicion: 'NUEVA_VERSION',
                estado: 'BORRADOR',
                motivo: 'Reajuste semestral de tarifas',
              },
            ],
          });
        }
        if (sql.includes('SELECT publicacion_id FROM sigd_doc.catalogo_publicacion')) {
          return Promise.resolve({ rows: [{ publicacion_id: 'pub-prev-1' }] });
        }
        if (sql.includes('FROM sigd_doc.catalogo_publicacion_item')) {
          return Promise.resolve({
            rows: [
              {
                catalogo_id: 'cat-1',
                version_id: 'ver-1',
                codigo: 'SUIZA-BSP-01-01',
                nombre: 'Leche fresca',
                tipo_catalogo: 'BIEN_SERVICIO_PRODUCTIVO',
                rubro: 'Bovinos',
                dependencia: 'Producción',
                autoridad: 'Dirección',
                plazo: 'Inmediato',
                unidad_cobro: 'Litro',
                tarifas: [{ monto_original: 3.5 }],
                monto_texto: 'S/. 3.50',
                requisitos: [],
                base_legal: null,
                fuente: null,
                numero_version_concepto: 1,
              },
            ],
          });
        }
        return Promise.resolve({ rows: [] });
      });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      const res = await service.crearNuevaVersion({
        codigo_catalogo: 'SUIZA-BSP',
        anio: 2026,
        motivo: 'Reajuste semestral de tarifas',
      });

      expect(res.borrador_id).toBe('b-rev-2');
      expect(res.numero_version).toBe(2);
      expect(res.total_conceptos).toBe(1);
    });
  });

  describe('gestión de conceptos en borrador (agregar, editar, retirar, restaurar)', () => {
    it('agrega un nuevo concepto marcándolo como es_nuevo = true', async () => {
      clientQueryMock.mockImplementation((sql: string) => {
        if (sql.includes('SELECT borrador_id, estado')) {
          return Promise.resolve({ rows: [{ borrador_id: 'b-1', estado: 'BORRADOR' }] });
        }
        if (sql.includes('SELECT item_id FROM sigd_doc.catalogo_borrador_item')) {
          return Promise.resolve({ rows: [] }); // No existe duplicado
        }
        if (sql.includes('INSERT INTO sigd_doc.catalogo_borrador_item')) {
          return Promise.resolve({
            rows: [
              {
                item_id: 'item-new-1',
                borrador_id: 'b-1',
                codigo: 'SUIZA-BSP-04-01',
                nombre: 'Nuevo Servicio Agrícola',
                estado_concepto: 'ACTIVO',
                es_nuevo: true,
              },
            ],
          });
        }
        return Promise.resolve({ rows: [] });
      });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      const res = await service.agregarConceptoBorrador('b-1', {
        codigo: 'SUIZA-BSP-04-01',
        nombre: 'Nuevo Servicio Agrícola',
        tipo_catalogo: 'BIEN_SERVICIO_PRODUCTIVO',
        tarifas: [{ monto_original: 50 }],
        requisitos: [],
      });

      expect(res.codigo).toBe('SUIZA-BSP-04-01');
      expect(res.es_nuevo).toBe(true);
      expect(res.estado_concepto).toBe('ACTIVO');
    });

    it('retira un concepto sin eliminarlo físicamente para preservar trazabilidad', async () => {
      clientQueryMock.mockImplementation((sql: string) => {
        if (sql.includes('SELECT borrador_id, estado')) {
          return Promise.resolve({ rows: [{ borrador_id: 'b-1', estado: 'BORRADOR' }] });
        }
        if (sql.includes('UPDATE sigd_doc.catalogo_borrador_item')) {
          return Promise.resolve({
            rows: [
              {
                item_id: 'item-1',
                borrador_id: 'b-1',
                estado_concepto: 'RETIRADO',
                observaciones: 'Descontinuado por falta de insumos',
              },
            ],
          });
        }
        return Promise.resolve({ rows: [] });
      });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      const res = await service.retirarConceptoBorrador(
        'b-1',
        'item-1',
        'Descontinuado por falta de insumos',
      );

      expect(res.estado_concepto).toBe('RETIRADO');
      expect(res.observaciones).toContain('Descontinuado');
    });
  });

  describe('prepararPublicacionBorrador y control de integridad criptográfica', () => {
    it('calcula hash canónico SHA-256 y firma HMAC para los conceptos activos', async () => {
      clientQueryMock.mockImplementation((sql: string) => {
        if (sql.includes('sigd_doc.catalogo_borrador') && !sql.includes('catalogo_borrador_item')) {
          return Promise.resolve({
            rows: [
              {
                borrador_id: 'b-1',
                codigo_catalogo: 'SUIZA-BSP',
                anio: 2026,
                numero_version: 1,
                denominacion: 'Catálogo SUIZA-BSP 2026-V1',
              },
            ],
          });
        }
        if (sql.includes('FROM sigd_doc.catalogo_borrador_item')) {
          return Promise.resolve({
            rows: [
              {
                item_id: 'it-1',
                codigo: 'SUIZA-BSP-01-01',
                nombre: 'Leche fresca',
                tipo_catalogo: 'BIEN_SERVICIO_PRODUCTIVO',
                rubro: 'Bovinos',
                dependencia: 'Producción',
                autoridad: 'Dirección',
                plazo: 'Inmediato',
                unidad_cobro: 'Litro',
                tarifas: [{ monto_original: 3.5 }],
                monto_texto: 'S/. 3.50',
                requisitos: [],
                base_legal: null,
                fuente: null,
                numero_version_concepto: 1,
              },
            ],
          });
        }
        if (sql.includes('INSERT INTO sigd_doc.catalogo_preparacion_registro')) {
          return Promise.resolve({
            rows: [
              {
                preparacion_id: 'prep-1234',
                hash_integridad: 'a'.repeat(64),
                firma_hmac: 'b'.repeat(64),
                total_conceptos: 1,
                fecha_expiracion: new Date(Date.now() + 86400000).toISOString(),
              },
            ],
          });
        }
        if (sql.includes('FROM sigd_doc.catalogo_publicacion')) {
          return Promise.resolve({ rows: [] }); // Sin publicación previa
        }
        return Promise.resolve({ rows: [] });
      });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      const res = await service.prepararPublicacionBorrador('b-1');

      expect(res.preparacion_id).toBe('prep-1234');
      expect(res.total_conceptos).toBe(1);
      expect(res.hash_integridad).toBeDefined();
      expect(res.firma_hmac).toBeDefined();
    });
  });

  describe('publicarConResolucion', () => {
    it('rechaza la publicación oficial si no se proporciona el número de Resolución Directoral', async () => {
      const service = new CatalogoInstitucionalService(mockPool as Pool);
      await expect(
        service.publicarConResolucion({
          codigo_catalogo: 'SUIZA-BSP',
          anio: 2026,
          numero_version: 1,
          resolucion: '',
          motivo: 'Prueba sin resolucion',
        }),
      ).rejects.toThrow(ValidationError);
    });

    it('publica oficialmente con Resolución Directoral, genera snapshot inmutable y archiva anteriores', async () => {
      const pubId = 'pub-oficial-1';
      clientQueryMock.mockImplementation((sql: string) => {
        if (sql.includes('sigd_doc.catalogo_borrador_item')) {
          return Promise.resolve({
            rows: [
              {
                item_id: 'it-1',
                catalogo_id: 'cat-1',
                version_id_origen: 'ver-1',
                codigo: 'SUIZA-BSP-01-01',
                nombre: 'Leche fresca',
                tipo_catalogo: 'BIEN_SERVICIO_PRODUCTIVO',
                rubro: 'Bovinos',
                dependencia: 'Producción',
                autoridad: 'Dirección',
                plazo: 'Inmediato',
                unidad_cobro: 'Litro',
                tarifas: [{ monto_original: 3.5 }],
                monto_texto: 'S/. 3.50',
                requisitos: [],
                base_legal: null,
                fuente: null,
                numero_version_concepto: 1,
              },
            ],
          });
        }
        if (sql.includes('sigd_doc.catalogo_borrador') && !sql.includes('catalogo_borrador_item')) {
          return Promise.resolve({
            rows: [
              {
                borrador_id: 'b-1',
                codigo_catalogo: 'SUIZA-BSP',
                anio: 2026,
                numero_version: 1,
                denominacion: 'Catálogo SUIZA-BSP 2026-V1',
                estado: 'EN_REVISION',
              },
            ],
          });
        }
        if (sql.includes('INSERT INTO sigd_doc.catalogo_publicacion (')) {
          return Promise.resolve({
            rows: [
              {
                publicacion_id: pubId,
                codigo_catalogo: 'SUIZA-BSP',
                anio: 2026,
                numero_version: 1,
                denominacion: 'Catálogo Institucional de Bienes y Servicios Productivos 2026 - Edición V1',
                resolucion: 'R.D. N.° 050-2026-IESTP-SUIZA',
                fecha_resolucion: '2026-11-17',
                autoridad_emisora: 'Dirección General - IESTP Suiza',
                total_conceptos: 1,
                vigente: true,
                estado_version: 'PUBLICADO',
              },
            ],
          });
        }
        return Promise.resolve({ rows: [] });
      });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      const res = await service.publicarConResolucion({
        codigo_catalogo: 'SUIZA-BSP',
        anio: 2026,
        numero_version: 1,
        resolucion: 'R.D. N.° 050-2026-IESTP-SUIZA',
        motivo: 'Aprobación oficial del tarifario 2026 mediante Resolución Directoral',
      });

      expect(res.publicacion_id).toBe(pubId);
      expect(res.resolucion).toBe('R.D. N.° 050-2026-IESTP-SUIZA');
      expect(res.estado_version).toBe('PUBLICADO');
      expect(res.vigente).toBe(true);
    });

    it('rechaza publicar una versión cuyo borrador fue descartado previamente', async () => {
      clientQueryMock.mockImplementation((sql: string) => {
        if (sql.includes('FROM sigd_doc.catalogo_borrador')) {
          return Promise.resolve({
            rows: [
              {
                borrador_id: 'b-desc-1',
                codigo_catalogo: 'TUPA',
                anio: 2027,
                numero_version: 2,
                estado: 'DESCARTADO',
              },
            ],
          });
        }
        return Promise.resolve({ rows: [] });
      });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      await expect(
        service.publicarConResolucion({
          codigo_catalogo: 'TUPA',
          anio: 2027,
          numero_version: 2,
          resolucion: 'R.D. N.° 099-2027-IESTP-SUIZA',
          motivo: 'Intento de publicación de borrador descartado',
        }),
      ).rejects.toThrow(ValidationError);
    });
  });

  describe('descartarBorrador y preservación de correlatividad / auditoría WORM', () => {
    it('descarta lógicamente un borrador en estado BORRADOR registrando usuario, fecha, motivo y auditoría WORM', async () => {
      const borradorId = 'b-2027-v2';
      const userId = '7a8837ac-e6e6-48ff-9dad-b93cf4e61f89';
      let auditSqlCalled = false;

      clientQueryMock.mockImplementation((sql: string) => {
        if (sql.includes('SELECT * FROM sigd_doc.catalogo_borrador WHERE borrador_id')) {
          return Promise.resolve({
            rows: [
              {
                borrador_id: borradorId,
                codigo_catalogo: 'TUPA',
                anio: 2027,
                numero_version: 2,
                estado: 'BORRADOR',
              },
            ],
          });
        }
        if (sql.includes('UPDATE sigd_doc.catalogo_borrador')) {
          return Promise.resolve({
            rows: [
              {
                borrador_id: borradorId,
                codigo_catalogo: 'TUPA',
                anio: 2027,
                numero_version: 2,
                estado: 'DESCARTADO',
                descartado_por: userId,
                descartado_por_nombre: 'Administrador General',
                descartado_en: '2026-11-27T23:00:00Z',
                motivo_descarte: 'Versión creada por error operativo',
              },
            ],
          });
        }
        if (sql.includes('INSERT INTO sigd_doc.catalogo_institucional_auditoria')) {
          auditSqlCalled = true;
          return Promise.resolve({ rows: [] });
        }
        return Promise.resolve({ rows: [] });
      });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      const res = await service.descartarBorrador(
        borradorId,
        'Versión creada por error operativo',
        userId,
        'Administrador General',
      );

      expect(res.estado).toBe('DESCARTADO');
      expect(res.descartado_por).toBe(userId);
      expect(res.motivo_descarte).toBe('Versión creada por error operativo');
      expect(auditSqlCalled).toBe(true);
    });

    it('permite descartar un borrador en estado EN_REVISION', async () => {
      clientQueryMock.mockImplementation((sql: string) => {
        if (sql.includes('SELECT * FROM sigd_doc.catalogo_borrador WHERE borrador_id')) {
          return Promise.resolve({
            rows: [{ borrador_id: 'b-rev', codigo_catalogo: 'TUPA', anio: 2027, numero_version: 3, estado: 'EN_REVISION' }],
          });
        }
        if (sql.includes('UPDATE sigd_doc.catalogo_borrador')) {
          return Promise.resolve({
            rows: [{ borrador_id: 'b-rev', anio: 2027, numero_version: 3, estado: 'DESCARTADO', motivo_descarte: 'Anulado antes de firma' }],
          });
        }
        return Promise.resolve({ rows: [] });
      });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      const res = await service.descartarBorrador('b-rev', 'Anulado antes de firma', '', 'Admin');
      expect(res.estado).toBe('DESCARTADO');
    });

    it('impide descartar borradores PUBLICADO o ya DESCARTADO y exige motivo obligatorio', async () => {
      const service = new CatalogoInstitucionalService(mockPool as Pool);

      await expect(service.descartarBorrador('b-1', '  ', 'u-1')).rejects.toThrow(ValidationError);

      clientQueryMock.mockImplementation((sql: string) => {
        if (sql.includes('SELECT * FROM sigd_doc.catalogo_borrador WHERE borrador_id')) {
          return Promise.resolve({ rows: [{ borrador_id: 'b-pub', estado: 'PUBLICADO' }] });
        }
        return Promise.resolve({ rows: [] });
      });
      await expect(service.descartarBorrador('b-pub', 'Intento inválido')).rejects.toThrow(ValidationError);

      clientQueryMock.mockImplementation((sql: string) => {
        if (sql.includes('SELECT * FROM sigd_doc.catalogo_borrador WHERE borrador_id')) {
          return Promise.resolve({ rows: [{ borrador_id: 'b-desc', estado: 'DESCARTADO' }] });
        }
        return Promise.resolve({ rows: [] });
      });
      await expect(service.descartarBorrador('b-desc', 'Segundo descarte')).rejects.toThrow(ValidationError);
    });

    it('rechaza prepararPublicacionBorrador cuando el borrador está DESCARTADO', async () => {
      clientQueryMock.mockImplementation((sql: string) => {
        if (sql.includes('SELECT * FROM sigd_doc.catalogo_borrador WHERE borrador_id')) {
          return Promise.resolve({ rows: [{ borrador_id: 'b-desc', estado: 'DESCARTADO' }] });
        }
        return Promise.resolve({ rows: [] });
      });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      await expect(service.prepararPublicacionBorrador('b-desc')).rejects.toThrow(ValidationError);
    });

    it('mantiene numeración correlativa V3 si V2 fue descartado y excluye V2 descartado como origen de conceptos', async () => {
      let queryBorPrev = '';
      clientQueryMock.mockImplementation((sql: string) => {
        if (sql.includes('SELECT GREATEST(')) {
          return Promise.resolve({ rows: [{ siguiente_version: 3 }] });
        }
        if (sql.includes('INSERT INTO sigd_doc.catalogo_borrador')) {
          return Promise.resolve({
            rows: [
              {
                borrador_id: 'b-2027-v3',
                codigo_catalogo: 'TUPA',
                anio: 2027,
                numero_version: 3,
                estado: 'BORRADOR',
              },
            ],
          });
        }
        if (sql.includes('FROM sigd_doc.catalogo_publicacion')) {
          return Promise.resolve({ rows: [] });
        }
        if (sql.includes('SELECT borrador_id FROM sigd_doc.catalogo_borrador')) {
          queryBorPrev = sql;
          return Promise.resolve({ rows: [{ borrador_id: 'b-2027-v1' }] });
        }
        if (sql.includes('FROM sigd_doc.catalogo_borrador_item')) {
          return Promise.resolve({ rows: [] });
        }
        return Promise.resolve({ rows: [] });
      });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      const res = await service.crearNuevaVersion({
        codigo_catalogo: 'TUPA',
        anio: 2027,
        motivo: 'Revisión V3 tras descarte de V2',
      });

      expect(res.numero_version).toBe(3);
      expect(queryBorPrev).toContain("estado <> 'DESCARTADO'");
    });
  });

  describe('Integridad UTF-8 de extremo a extremo (caracteres especiales y exportación)', () => {
    it('normalizarTextoUtf8 aplica NFC sin alterar tildes, eñes ni signos de interrogación reales', () => {
      const nfd = 'Pra\u0301cticas Iniciales — A\u0301rea Acade\u0301mica — ¿Costo?';
      expect(normalizarTextoUtf8(nfd)).toBe('Prácticas Iniciales — Área Académica — ¿Costo?');
      expect(normalizarTextoUtf8('Á É Í Ó Ú á é í ó ú Ñ ñ ü Ü')).toBe('Á É Í Ó Ú á é í ó ú Ñ ñ ü Ü');
      expect(normalizarTextoUtf8('¿Requiere validación??')).toBe('¿Requiere validación??');
    });

    it('exportarPdf y exportarExcel preservan Á É Í Ó Ú á é í ó ú Ñ ñ y sanitizan caracteres fuera de WinAnsi sin fallar', async () => {
      const exportador = new CatalogoExportadorService();
      const meta: any = {
        codigoCatalogo: 'TUPA',
        denominacionOficial: 'TUPA Institucional — Á É Í Ó Ú Ñ ñ',
        subtitulo: 'Catálogo de Prácticas y Área Académica ✅',
        resolucionAprobatoria: 'R.D. N.° 048-2026-IESTP-SUIZA',
        versionTexto: '2026-V1',
        estadoPublicacionTexto: 'PUBLICADO VIGENTE',
        notaInstitucional: 'Gestión de Recursos Propios y Tesorería',
        totalRegistros: 1,
        fechaGeneracion: new Date('2026-11-28T12:00:00Z'),
        usuarioResponsable: 'Dirección General — Comisión Ñañez',
        snapshotId: '883694ff-042f-40a3-b39f-14d7c81f342e',
        items: [
          {
            numero: 1,
            codigo: '01',
            nombre: 'Prácticas Iniciales — Área Académica (Á É Í Ó Ú á é í ó ú Ñ ñ)',
            tipoCatalogo: 'BIEN_SERVICIO_PRODUCTIVO',
            rubro: 'Venta de Servicios',
            subRubro: 'Gestión de Recursos Propios y Actividades Productivas',
            dependencia: 'Área Académica / Tesorería',
            autoridad: 'Dirección General',
            plazo: 'Según TUPA',
            unidadMedida: 'Unidad',
            precioTexto: 'S/. 35.00 (0.64% UIT)',
            precioNumerico: 35,
            requisitos: ['Pago del Derecho en Tesorería', 'Control en el Área Académica', 'Constancia de Diseño Año 2026'],
            estadoInstitucional: 'ACTIVO',
            estadoPublicacion: 'PUBLICADO',
            baseLegal: 'Ley N.° 28693 – Sistema Nacional de Tesorería',
          },
        ],
      };

      const pdfBuffer = await exportador.exportarPdf(meta);
      expect(pdfBuffer.subarray(0, 4).toString('ascii')).toBe('%PDF');
      expect(pdfBuffer.length).toBeGreaterThan(1000);

      const xlsxBuffer = await exportador.exportarExcel(meta);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(xlsxBuffer as any);
      const wsUnif = wb.getWorksheet('Catálogo Completo Unificado');
      expect(wsUnif).toBeDefined();
      const row2Values = (wsUnif!.getRow(2).values as any[]).join(' | ');
      expect(row2Values).toContain('Prácticas Iniciales');
      expect(row2Values).toContain('Área Académica');
      expect(row2Values).toContain('Á É Í Ó Ú á é í ó ú Ñ ñ');
      expect(row2Values).toContain('Tesorería');
      expect(row2Values).not.toContain('??');
      expect(row2Values).not.toContain('Ã');
    });
  });

  describe('Coherencia de metadatos en exportaciones PDF y Excel', () => {
    const leerHojaIdentificacion = async (xlsxBuffer: Buffer) => {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(xlsxBuffer as any);
      const ws = wb.getWorksheet('Identificación del Catálogo');
      expect(ws).toBeDefined();
      const map: Record<string, string> = {};
      ws!.eachRow((row) => {
        const a = String(row.getCell(1).value ?? '').trim();
        const b = String(row.getCell(2).value ?? '').trim();
        if (a) map[a] = b;
      });
      return {
        wb,
        banner: String(ws!.getCell('A3').value ?? ''),
        denominacionBanner: String(ws!.getCell('A2').value ?? ''),
        map,
      };
    };

    const itemBase = {
      codigo: '01',
      nombre: 'Certificado Modular',
      tipo_catalogo: 'PROCEDIMIENTO_ADMINISTRATIVO',
      rubro: 'Trámite Académico',
      sub_rubro: null,
      dependencia: 'Secretaría Académica',
      autoridad: 'Dirección General',
      plazo: '5 días hábiles',
      unidad_cobro: null,
      monto_texto: 'S/. 25.00',
      tarifas: [{ monto_original: 25, monto_texto: 'S/. 25.00' }],
      requisitos: ['Solicitud dirigida al Director'],
      estado_concepto: 'ACTIVO',
      estado_en_catalogo: 'ACTIVO',
      base_legal: null,
    };

    it('exporta borrador 2031-V1 (BORRADOR) sin filtrar OFICIAL VIGENTE ni R.D. 2026 en PDF y Excel', async () => {
      const borradorId = '7710f086-797b-4aca-803c-291f183eb73b';
      queryMock.mockImplementation((sql: string) => {
        if (sql.includes('FROM sigd_doc.catalogo_borrador WHERE') || sql.includes('FROM sigd_doc.catalogo_borrador\n')) {
          return Promise.resolve({
            rows: [
              {
                borrador_id: borradorId,
                anio: 2031,
                numero_version: 1,
                denominacion: 'Catálogo Institucional TUPA 2031 - Edición V1',
                estado: 'BORRADOR',
                observaciones: null,
              },
            ],
          });
        }
        if (sql.includes('FROM sigd_doc.catalogo_borrador_item')) {
          return Promise.resolve({ rows: [itemBase] });
        }
        return Promise.resolve({ rows: [] });
      });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      const pdfSpy = vi.spyOn(CatalogoExportadorService.prototype, 'exportarPdf');

      const resPdf = await service.exportarCatalogo('TUPA', 'PDF', 'Admin', undefined, borradorId);
      expect(resPdf.buffer.subarray(0, 4).toString('ascii')).toBe('%PDF');
      expect(pdfSpy).toHaveBeenCalledTimes(1);
      const metaPdf = pdfSpy.mock.calls[0][0];
      expect(metaPdf.estadoReal).toBe('BORRADOR');
      expect(metaPdf.borradorId).toBe(borradorId);
      expect(metaPdf.snapshotId).toBeNull();
      expect(metaPdf.resolucionAprobatoria).toBeNull();
      expect(metaPdf.versionTexto).toBe('2031-V1 (Borrador)');
      expect(metaPdf.denominacionOficial).toBe('Catálogo Institucional TUPA 2031 - Edición V1');
      pdfSpy.mockRestore();

      const resXlsx = await service.exportarCatalogo('TUPA', 'EXCEL', 'Admin', undefined, borradorId);
      const ident = await leerHojaIdentificacion(resXlsx.buffer);
      expect(ident.banner).toContain('BORRADOR EN ELABORACIÓN');
      expect(ident.banner).not.toContain('PUBLICACIÓN OFICIAL VIGENTE');
      expect(ident.map['Versión del Catálogo']).toBe('2031-V1 (Borrador)');
      expect(ident.map['Estado Institucional']).toBe('BORRADOR EN ELABORACIÓN');
      expect(ident.map['Estado de Publicación']).toBe('NO PUBLICADO (BORRADOR)');
      expect(ident.map['Sustento Normativo']).toContain('Sin resolución aprobatoria');
      expect(ident.map['Sustento Normativo']).not.toContain('048-2026');
      expect(ident.map['Borrador ID (UUID)']).toBe(borradorId);
      expect(ident.map['ID Snapshot Histórico (UUID)']).toBeUndefined();
    });

    it('diferencia EN_REVISION en borradores de revisión', async () => {
      const borradorId = '0f764205-3766-4495-a183-2991a03829f8';
      queryMock.mockImplementation((sql: string) => {
        if (sql.includes('FROM sigd_doc.catalogo_borrador') && !sql.includes('_item')) {
          return Promise.resolve({
            rows: [
              {
                borrador_id: borradorId,
                anio: 2030,
                numero_version: 2,
                denominacion: 'Catálogo Institucional TUPA 2030 - Revisión V2',
                estado: 'EN_REVISION',
                observaciones: null,
              },
            ],
          });
        }
        if (sql.includes('FROM sigd_doc.catalogo_borrador_item')) {
          return Promise.resolve({ rows: [itemBase] });
        }
        return Promise.resolve({ rows: [] });
      });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      const resXlsx = await service.exportarCatalogo('TUPA', 'EXCEL', 'Admin', undefined, borradorId);
      const ident = await leerHojaIdentificacion(resXlsx.buffer);
      expect(ident.banner).toContain('EN REVISIÓN');
      expect(ident.map['Estado Institucional']).toBe('EN REVISIÓN');
      expect(ident.map['Estado de Publicación']).toBe('NO PUBLICADO (EN REVISIÓN)');
      expect(ident.map['Sustento Normativo']).not.toContain('048-2026');
    });

    it('exporta publicación HISTORICO (2028-V1) con estado histórico y su propia resolución sin marcar OFICIAL VIGENTE', async () => {
      const pubId = 'bb16f93c-089e-4037-a18a-026765d0099c';
      queryMock.mockImplementation((sql: string) => {
        if (sql.includes('FROM sigd_doc.catalogo_publicacion') && !sql.includes('_item')) {
          return Promise.resolve({
            rows: [
              {
                publicacion_id: pubId,
                resolucion: 'R.D.M',
                fecha_resolucion: '2026-11-27',
                autoridad_emisora: 'Dirección General - IESTP Suiza',
                denominacion: 'Catálogo Institucional TUPA 2028 - Edición V1',
                numero_version: 1,
                anio: 2028,
                estado_version: 'HISTORICO',
                vigente: false,
              },
            ],
          });
        }
        if (sql.includes('FROM sigd_doc.catalogo_publicacion_item')) {
          return Promise.resolve({ rows: [itemBase] });
        }
        return Promise.resolve({ rows: [] });
      });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      const resXlsx = await service.exportarCatalogo('TUPA', 'EXCEL', 'Admin', pubId);
      const ident = await leerHojaIdentificacion(resXlsx.buffer);
      expect(ident.banner).toContain('EDICIÓN HISTÓRICA ARCHIVADA');
      expect(ident.banner).toContain('R.D.M');
      expect(ident.banner).not.toContain('PUBLICACIÓN OFICIAL VIGENTE');
      expect(ident.map['Versión del Catálogo']).toBe('2028-V1');
      expect(ident.map['Estado Institucional']).toBe('EDICIÓN HISTÓRICA');
      expect(ident.map['Estado de Publicación']).toBe('HISTÓRICO (ARCHIVADO)');
      expect(ident.map['Sustento Normativo']).toBe('Aprobado mediante R.D.M');
      expect(ident.map['Fecha de Resolución']).toBe('27/11/2026');
      expect(ident.map['Autoridad Emisora']).toBe('Dirección General - IESTP Suiza');
      expect(ident.map['Snapshot ID (UUID)']).toBe(pubId);
    });

    it('exporta publicación PUBLICADO_VIGENTE (2030-V1) usando exclusivamente sus propios metadatos', async () => {
      const pubId = 'dc98ae5c-1133-40a7-a453-c7a0b760072d';
      queryMock.mockImplementation((sql: string) => {
        if (sql.includes('FROM sigd_doc.catalogo_publicacion') && !sql.includes('_item')) {
          return Promise.resolve({
            rows: [
              {
                publicacion_id: pubId,
                resolucion: 'dada',
                fecha_resolucion: '2026-11-28',
                autoridad_emisora: 'Dirección General - IESTP Suiza',
                denominacion: 'Catálogo Institucional TUPA 2030 - Edición V1',
                numero_version: 1,
                anio: 2030,
                estado_version: 'PUBLICADO',
                vigente: true,
              },
            ],
          });
        }
        if (sql.includes('FROM sigd_doc.catalogo_publicacion_item')) {
          return Promise.resolve({ rows: [itemBase] });
        }
        return Promise.resolve({ rows: [] });
      });

      const service = new CatalogoInstitucionalService(mockPool as Pool);
      const resXlsx = await service.exportarCatalogo('TUPA', 'EXCEL', 'Admin');
      const ident = await leerHojaIdentificacion(resXlsx.buffer);
      expect(ident.banner).toContain('PUBLICACIÓN OFICIAL VIGENTE');
      expect(ident.banner).toContain('dada');
      expect(ident.map['Versión del Catálogo']).toBe('2030-V1');
      expect(ident.map['Estado Institucional']).toBe('OFICIAL VIGENTE');
      expect(ident.map['Estado de Publicación']).toBe('PUBLICADO');
      expect(ident.map['Sustento Normativo']).toBe('Aprobado mediante dada');
      expect(ident.map['Sustento Normativo']).not.toContain('048-2026');
      expect(ident.map['Fecha de Resolución']).toBe('28/11/2026');
      expect(ident.map['Snapshot ID (UUID)']).toBe(pubId);
    });
  });
});
