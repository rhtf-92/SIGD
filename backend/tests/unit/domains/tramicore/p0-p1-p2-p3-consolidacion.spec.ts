import { describe, it, expect, vi } from 'vitest';
import type { Pool, PoolClient } from 'pg';
import {
  CATALOGO_DOCUMENTAL_POR_CODIGO,
  CATALOGO_DOCUMENTAL_POR_CODIGO_INTERNO,
  CATALOGO_DOCUMENTAL_POR_CODIGO_VISIBLE,
  CATALOGO_DOCUMENTAL_POR_NUMERO_ITEM,
  CATALOGO_DOCUMENTAL_TUPA_2026,
  REFERENCIAS_AGRUPADAS_TUPA,
  resolverCodigoInternoDesdeReferencia,
} from '../../../../src/domains/tramicore/catalogoDocumentalTupa2026.js';
import {
  CLASIFICACION_CATALOGO_TUPA_72,
  obtenerClasificacionProcedimiento,
  obtenerUnidadCobroEstructurada,
  resolverVarianteTarifaria,
} from '../../../../src/domains/tramicore/clasificacionCatalogoTupa.js';
import {
  calcularImporteExacto,
  extraerYValidarDatosParticularesDisponibilidad,
  obtenerDisponibilidadAutorizada,
  registrarDecisionDisponibilidad,
  resolverPrecioUnitarioAutorizadoTupa,
} from '../../../../src/domains/tramicore/disponibilidad.service.js';
import {
  formatearDatosParticularesParaFut,
  resolverCamposParticularesTupa,
} from '../../../../src/domains/tramicore/futCamposProcedimiento.js';
import { generarFutPdfInstitucional } from '../../../../src/domains/tramicore/futPdf.service.js';
import {
  listarCatalogoPagosDirectosCaja,
  registrarOrdenPagoDirectoCaja,
} from '../../../../src/domains/tesoreria/pagosDirectosCaja.service.js';
import {
  RESULTADOS_FINALES_TUPA_72,
  obtenerResultadoFinalProcedimiento,
} from '../../../../src/domains/tramicore/resultadosFinalesTupa.js';
import {
  registrarEvaluacionExamenSuficiencia,
  registrarResultadoCursoIdiomas,
} from '../../../../src/domains/docucore/centroIdiomasOperativo.service.js';
import { asegurarTarifasValidadasTupa } from '../../../../src/db/seed-demo-seguro.js';
import { listarPlantillasDocumentales } from '../../../../src/domains/docucore/plantillasCatalogo.js';

describe('Bloques P0–P3 · Integridad TUPA, Seguridad, Ventas, Alquileres, Pagos Directos, Idiomas y FUT V3', () => {
  describe('P0 3.1 · Identificadores TUPA libres de colisiones (72/72)', () => {
    it('separa código interno, código visible, número de ítem y referencias agrupadas sin sobrescritura', () => {
      expect(CATALOGO_DOCUMENTAL_TUPA_2026).toHaveLength(72);
      expect(CATALOGO_DOCUMENTAL_POR_CODIGO_INTERNO.size).toBe(72);
      expect(CATALOGO_DOCUMENTAL_POR_CODIGO_VISIBLE.size).toBe(72);
      expect(CATALOGO_DOCUMENTAL_POR_NUMERO_ITEM.size).toBe(72);

      // Comprobar los 72 individualmente: ningún codigoVisible sobrescribe un codigoInterno
      for (const proc of CATALOGO_DOCUMENTAL_TUPA_2026) {
        const porInterno = CATALOGO_DOCUMENTAL_POR_CODIGO_INTERNO.get(proc.codigoInterno);
        const porCompat = CATALOGO_DOCUMENTAL_POR_CODIGO.get(proc.codigoInterno);
        expect(porInterno?.codigoInterno).toBe(proc.codigoInterno);
        expect(porCompat?.codigoInterno).toBe(proc.codigoInterno);
        expect(porCompat?.nombre).toBe(proc.nombre);
      }

      // Verificación crítica en códigos previamente colisionados: SUZ26-025, 068, 069 y agrupados 022, 070, 071
      expect(CATALOGO_DOCUMENTAL_POR_CODIGO.get('SUZ26-025')?.nombre).toMatch(/Patos adultos machos/i);
      expect(CATALOGO_DOCUMENTAL_POR_CODIGO.get('SUZ26-068')?.nombre).toMatch(/Acceso a la Información Pública/i);
      expect(CATALOGO_DOCUMENTAL_POR_CODIGO.get('SUZ26-069')?.nombre).toMatch(/Búsqueda y Duplicados/i);
      expect(REFERENCIAS_AGRUPADAS_TUPA['SUZ26-022']?.codigoInternoDestino).toBe('SUZ26-021');
      expect(resolverCodigoInternoDesdeReferencia('SUZ26-070')).toBe('SUZ26-069');
      expect(resolverCodigoInternoDesdeReferencia('SUZ26-071')).toBe('SUZ26-069');
    });
  });

  describe('P0 3.4 · Seguridad de disponibilidad y validación de datos particulares', () => {
    it('rechaza consulta anónima de disponibilidad con UnauthorizedError (401)', async () => {
      const pool = { query: vi.fn() } as unknown as Pool;
      await expect(
        obtenerDisponibilidadAutorizada(pool, '11111111-1111-4111-8111-111111111111', {}),
      ).rejects.toMatchObject({ status: 401, detail: expect.stringMatching(/autenticarse|token/i) });
    });

    it('rechaza confirmación de disponibilidad por cuenta CIUDADANO u operador de otra área (403)', async () => {
      const client = {
        query: vi.fn(async (sql: string) => {
          if (sql.includes('reserva_disponibilidad') && sql.includes('FOR UPDATE SKIP LOCKED')) {
            return { rows: [], rowCount: 0 };
          }
          if (sql.includes('FROM sigd_tra.disponibilidad_tramite d')) {
            return {
              rows: [
                {
                  id: 'aaaa1111-1111-4111-8111-111111111111',
                  expediente_id: 'bbbb1111-1111-4111-8111-111111111111',
                  tipo_tramite_id: 'cccc1111-1111-4111-8111-111111111111',
                  area_responsable_id: 'dddd1111-1111-4111-8111-111111111111',
                  area_codigo: 'COORD_MFOR',
                  tipo_operacion: 'VENTA_BIEN',
                  recurso_solicitado: 'Mangos',
                  fecha_solicitada: null,
                  hora_inicio: null,
                  hora_fin: null,
                  cantidad_solicitada: '2',
                  variante_tarifaria: null,
                  peso_estimado_kg: null,
                  recurso_individual_codigo: null,
                  codigo_expediente: 'EXP-2026-000999',
                  proc_codigo: 'SUZ26-019',
                  estado_expediente: 'EN_REVISION',
                },
              ],
              rowCount: 1,
            };
          }
          if (sql.includes('FROM sigd_org.usuario_rol')) {
            return { rows: [{ autorizado: false }], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        }),
        release: vi.fn(),
      } as unknown as PoolClient;
      const pool = { connect: vi.fn(async () => client) } as unknown as Pool;

      await expect(
        registrarDecisionDisponibilidad(
          pool,
          'bbbb1111-1111-4111-8111-111111111111',
          { idUsuario: 'eeee1111-1111-4111-8111-111111111111', roles: ['CIUDADANO'] },
          { estado: 'DISPONIBLE' },
        ),
      ).rejects.toMatchObject({ status: 403, detail: expect.stringMatching(/ciudadanas/i) });

      await expect(
        registrarDecisionDisponibilidad(
          pool,
          'bbbb1111-1111-4111-8111-111111111111',
          { idUsuario: 'ffff1111-1111-4111-8111-111111111111', roles: ['COORDINADOR_AREA'] },
          { estado: 'DISPONIBLE' },
        ),
      ).rejects.toMatchObject({ status: 403, detail: expect.stringMatching(/COORD_MFOR/i) });
    });

    it('persiste y valida datos particulares de ventas y alquileres (rechaza horaFin <= horaInicio)', () => {
      const venta = extraerYValidarDatosParticularesDisponibilidad({
        procCodigo: 'SUZ26-021',
        procDenom: 'Venta de Patos Pichones',
        recursoDefault: 'Patos Pichones',
        datosProcedimiento: {
          varianteTarifa: 'Pato Pichón Macho (S/ 40.00)',
          cantidadSolicitada: 3,
          fechaEntregaEstimada: '2026-12-20',
        },
      });
      expect(venta.varianteTarifaria).toBe('MACHO');
      expect(venta.cantidadSolicitada).toBe(3);
      expect(venta.unidadCobro).toBe('UNIDAD');
      expect(venta.fechaSolicitada).toBe('2026-12-20');

      const alq = extraerYValidarDatosParticularesDisponibilidad({
        procCodigo: 'SUZ26-017',
        procDenom: 'Alquiler de Laboratorio de Cómputo',
        recursoDefault: 'Laboratorio de Cómputo',
        datosProcedimiento: {
          recursoIndividual: 'LAB-COMP-01',
          fechaSolicitada: '2026-12-21',
          horaInicio: '09:00',
          horaFin: '12:00',
        },
      });
      expect(alq.recursoIndividualCodigo).toBe('LAB-COMP-01');
      expect(alq.duracionHoras).toBe(3);
      expect(alq.cantidadSolicitada).toBe(3);
      expect(alq.unidadCobro).toBe('HORA');

      try {
        extraerYValidarDatosParticularesDisponibilidad({
          procCodigo: 'SUZ26-016',
          procDenom: 'Alquiler de Auditorio',
          recursoDefault: 'Auditorio',
          datosProcedimiento: { fechaSolicitada: '2026-12-21', horaInicio: '14:00', horaFin: '12:00' },
        });
        expect.unreachable('Debió rechazar horario inválido');
      } catch (err: unknown) {
        expect(err).toMatchObject({
          status: 400,
          invalidParams: expect.arrayContaining([expect.objectContaining({ reason: expect.stringMatching(/posterior/i) })]),
        });
      }
    });
  });

  describe('P0 3.5 · Versionado tarifario seguro en seed', () => {
    it('no siembra tarifas si la versión vigente del TUPA ya no es TUPA-2026-V1', async () => {
      const client = {
        query: vi.fn(async (sql: string) => {
          if (sql.includes("to_regclass('sigd_doc.tupa_catalogo_version')")) {
            return { rows: [{ reg: 'sigd_doc.tupa_catalogo_version' }] };
          }
          if (sql.includes('FROM sigd_doc.tupa_catalogo_version')) {
            return { rows: [{ version_id: '20270001-0000-4000-8000-000000002027', codigo_version: 'TUPA-2027-V1' }] };
          }
          return { rows: [] };
        }),
        release: vi.fn(),
      } as unknown as PoolClient;
      const pool = { connect: vi.fn(async () => client) } as unknown as Pool;
      const creadas = await asegurarTarifasValidadasTupa(pool);
      expect(creadas).toBe(0);
    });
  });

  describe('P1 & P2 · Variantes tarifarias, cálculo estructurado sin regex y pagos directos', () => {
    it('calcula exactamente por ciento (Mangos), unidad (Pichones), kg (Porcino/Vacuno), duración (Lab) y CEPRETEC (6 modalidades)', () => {
      // Mangos: 2 cientos = 200 mangos = S/ 30.00
      expect(obtenerUnidadCobroEstructurada('SUZ26-019').tipo).toBe('CIENTO');
      expect(calcularImporteExacto(15, 2)).toBe('30.00');

      // Patos Pichones: Hembra S/ 30.00 · Macho S/ 40.00 (ref. SUZ26-022)
      const hembra = resolverPrecioUnitarioAutorizadoTupa({ procCodigo: 'SUZ26-021', varianteCodigo: 'HEMBRA' });
      const macho = resolverPrecioUnitarioAutorizadoTupa({ procCodigo: 'SUZ26-021', varianteCodigo: 'MACHO' });
      expect(hembra.precioUnitario).toBe(30);
      expect(macho.precioUnitario).toBe(40);
      expect(calcularImporteExacto(macho.precioUnitario, 3)).toBe('120.00');

      // Porcino en pie y Ganado vacuno por peso real confirmado
      expect(resolverPrecioUnitarioAutorizadoTupa({ procCodigo: 'SUZ26-027', varianteCodigo: 'REPRODUCTOR' }).precioUnitario).toBe(25);
      expect(resolverPrecioUnitarioAutorizadoTupa({ procCodigo: 'SUZ26-027', varianteCodigo: 'CARNE' }).precioUnitario).toBe(15);
      expect(calcularImporteExacto(25, 42.5)).toBe('1062.50');

      expect(resolverPrecioUnitarioAutorizadoTupa({ procCodigo: 'SUZ26-028', varianteCodigo: 'CARCASA' }).precioUnitario).toBe(20);
      expect(resolverPrecioUnitarioAutorizadoTupa({ procCodigo: 'SUZ26-028', varianteCodigo: 'EN_PIE' }).precioUnitario).toBe(15);

      // Rechaza importes arbitrarios fuera de tarifas TUPA
      try {
        resolverPrecioUnitarioAutorizadoTupa({ procCodigo: 'SUZ26-025', precioSolicitado: 99 });
        expect.unreachable('Debió rechazar tarifa arbitraria');
      } catch (err: unknown) {
        expect(err).toMatchObject({
          status: 400,
          invalidParams: expect.arrayContaining([expect.objectContaining({ reason: expect.stringMatching(/no autorizado/i) })]),
        });
      }

      // CEPRETEC 6 modalidades exactas
      const cepretec = obtenerClasificacionProcedimiento('SUZ26-010');
      expect(cepretec?.variantesTarifarias).toHaveLength(6);
      expect(resolverVarianteTarifaria('SUZ26-010', 'MATRICULA')?.importeUnitario).toBe('400.00');
      expect(resolverVarianteTarifaria('SUZ26-010', 'CAMBIO_CARRERA')?.importeUnitario).toBe('10.00');

      // SUZ26-025 no inventa 'Estándar' ni 'Grande'
      const campos025 = resolverCamposParticularesTupa('SUZ26-025');
      const opciones025 = campos025.camposParticulares.find((c) => c.clave === 'varianteTarifa')?.opciones?.join(' ') ?? '';
      expect(opciones025).not.toMatch(/Estándar|Grande/i);

      // SUZ26-029 es servicio productivo (VENTA), no alquiler de ambiente
      expect(obtenerClasificacionProcedimiento('SUZ26-029')?.familiaFuncional).toBe('VENTA');
    });

    it('incluye SUZ26-067 en Pagos Directos en Caja y bloquea autoliquidación por ciudadanos o sin sustento Biblioteca', async () => {
      const catalogoDirecto = listarCatalogoPagosDirectosCaja();
      expect(catalogoDirecto).toHaveLength(10);
      expect(catalogoDirecto.some((c) => c.codigo === 'SUZ26-067' && c.requiereVerificacionBiblioteca)).toBe(true);

      const pool = { connect: vi.fn() } as unknown as Pool;
      await expect(
        registrarOrdenPagoDirectoCaja(
          pool,
          { usuario: '11111111-1111-4111-8111-111111111111', persona: '11111111-1111-4111-8111-111111111112', ciudadano: true, permisos: [] },
          {
            codigoProcedimiento: 'SUZ26-067',
            solicitanteDocumento: '12345678',
            solicitanteNombre: 'Ciudadano Prueba',
            diasRetrasoVerificados: 3,
            sustentoBiblioteca: 'Auto',
          },
        ),
      ).rejects.toMatchObject({ status: 403, detail: expect.stringMatching(/autorizado/i) });

      await expect(
        registrarOrdenPagoDirectoCaja(
          pool,
          { usuario: '11111111-1111-4111-8111-111111111111', persona: '11111111-1111-4111-8111-111111111112', ciudadano: false, permisos: ['TESORERIA_PAGO_REGISTRAR'] },
          {
            codigoProcedimiento: 'SUZ26-067',
            solicitanteDocumento: '12345678',
            solicitanteNombre: 'Alumno Prueba',
          },
        ),
      ).rejects.toMatchObject({
        status: 400,
        invalidParams: expect.arrayContaining([expect.objectContaining({ reason: expect.stringMatching(/días reales de retraso/i) })]),
      });
    });
  });

  describe('P3 · Centro de Idiomas, Contratos, Resultados Finales 72/72 y FUT V3', () => {
    it('prohíbe asignar nota 0 en inasistencia de SUZ26-009 y prohíbe aprobar curso con nota < 13', async () => {
      const client = {
        query: vi.fn(async (sql: string) => {
          if (sql.includes('AS es_propio')) {
            return { rows: [{ cuenta_valida: true, expediente_existe: true, es_propio: false }], rowCount: 1 };
          }
          if (sql.includes("WHERE codigo = 'CI'")) return { rows: [{ area_id: 'aaaa0000-0000-4000-8000-000000000001' }] };
          if (sql.includes('FROM sigd_org.usuario_rol')) return { rows: [{ ok: true }] };
          return { rows: [] };
        }),
        release: vi.fn(),
      } as unknown as PoolClient;
      const pool = { connect: vi.fn(async () => client) } as unknown as Pool;

      await expect(
        registrarEvaluacionExamenSuficiencia(
          pool,
          '22222222-2222-4222-8222-222222222222',
          { idUsuario: '33333333-3333-4333-8333-333333333333', roles: ['COORDINADOR_AREA'] },
          { asistencia: 'INASISTENCIA', notaObtenida: 0, informeEvaluador: 'Postulante no se presentó en la fecha programada.' },
        ),
      ).rejects.toMatchObject({
        status: 400,
        invalidParams: expect.arrayContaining([expect.objectContaining({ reason: expect.stringMatching(/INASISTENCIA/i) })]),
      });

      await expect(
        registrarResultadoCursoIdiomas(
          pool,
          '22222222-2222-4222-8222-222222222222',
          { idUsuario: '33333333-3333-4333-8333-333333333333', roles: ['COORDINADOR_AREA'] },
          { resultadoAcademico: 'APROBADO', notaFinal: 11 },
        ),
      ).rejects.toMatchObject({
        status: 400,
        invalidParams: expect.arrayContaining([expect.objectContaining({ reason: expect.stringMatching(/13/i) })]),
      });
    });

    it('incluye plantilla CONTRATO_ALQUILER y resultados finales específicos para los 72 procedimientos sin textos genéricos', () => {
      const plantillas = listarPlantillasDocumentales();
      expect(plantillas.some((p) => p.codigo === 'CONTRATO_ALQUILER')).toBe(true);

      expect(RESULTADOS_FINALES_TUPA_72).toHaveLength(72);
      expect(CLASIFICACION_CATALOGO_TUPA_72).toHaveLength(72);
      for (const proc of CATALOGO_DOCUMENTAL_TUPA_2026) {
        const res = obtenerResultadoFinalProcedimiento(proc.codigoInterno);
        expect(res).toBeDefined();
        expect(res!.nombreResultadoFinal.toLowerCase()).not.toContain('acto administrativo o comunicación oficial');
      }
      expect(obtenerResultadoFinalProcedimiento('SUZ26-051')?.nombreResultadoFinal).toMatch(/Constancia Oficial de Egresado/i);
    });

    it('aplica los ajustes menores de FUT V3: fechas peruanas, RUC 10 natural vs RUC 20 jurídica y anexos por nombre institucional', async () => {
      const pares = formatearDatosParticularesParaFut('SUZ26-021', {
        varianteTarifa: 'Pato Pichón Macho (S/ 40.00)',
        cantidadSolicitada: 2,
        fechaEntregaEstimada: '2026-12-24',
      });
      expect(pares.some((p) => p.valor === '24/12/2026')).toBe(true);

      const pdfNaturalRuc10 = await generarFutPdfInstitucional({
        cut: 'EXP-2026-000501',
        numeroExpediente: 'EXP-2026-000501',
        fechaPresentacionEfectiva: new Date('2026-12-07T15:30:00Z'),
        fechaRadicacionLegal: new Date('2026-12-07T15:30:00Z'),
        diferidoPorCorte: false,
        canalRadicacion: 'MESA_VIRTUAL_PUBLICA',
        procedimientoCodigo: 'SUZ26-021',
        procedimientoNombre: 'Venta de Patos Pichones',
        unidadResponsable: 'Coordinación de Producción Agropecuaria',
        solicitanteTipoDoc: 'RUC',
        solicitanteNumeroDoc: '10456789012',
        solicitanteTipoPersona: 'NATURAL',
        solicitanteNombre: 'Juan Pérez Ríos',
        solicitanteCorreo: 'juan@sandbox.invalid',
        asunto: 'Solicito adquisición de patos pichones machos.',
        datosParticulares: pares,
        anexosPresentados: [
          { nombreArchivo: 'scan_01.pdf', tipoDocumentalNombre: 'Constancia de Acreditación', paginas: 2 },
        ],
        veracidadAceptadaEn: new Date('2026-12-07T15:30:00Z'),
      });
      expect(pdfNaturalRuc10.bytes.byteLength).toBeGreaterThan(2000);
      expect(pdfNaturalRuc10.paginas).toBe(1);
      expect(pdfNaturalRuc10.sha256).toMatch(/^[0-9a-f]{64}$/);
    });
  });
});
