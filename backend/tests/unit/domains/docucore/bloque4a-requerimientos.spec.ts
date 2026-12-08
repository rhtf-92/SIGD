import { describe, it, expect } from 'vitest';
import { RequerimientoInternoPdfService } from '../../../../src/domains/docucore/requerimientoInternoPdf.service.js';
import { RequerimientosInternosService } from '../../../../src/domains/docucore/requerimientosInternos.service.js';

describe('Bloque 4A — Requerimientos Internos PDF Provisional y Guardias RBAC/Lab', () => {
  it('genera PDF A4 provisional con tabla de bienes y sin firmas oficiales', async () => {
    const pdfSvc = new RequerimientoInternoPdfService();
    const buf = await pdfSvc.generarPdfA4({
      requerimientoId: '00000000-0000-0000-0000-000000000099',
      documentoInternoId: '00000000-0000-0000-0000-000000000088',
      codigoBorrador: 'BORR-REQ-2026-000001',
      numeroDocumento: null,
      estado: 'BORRADOR',
      etapaAutorizacionEstado: 'PENDIENTE_CONFIGURACION_INSTITUCIONAL',
      etapaAbastecimientoEstado: 'PENDIENTE_CONFIGURACION_INSTITUCIONAL',
      areaSolicitanteCodigo: 'COORD_DSI',
      areaSolicitanteNombre: 'Coordinación de Desarrollo de Sistemas de Información',
      areaDestinatariaNombre: null,
      responsableNombre: 'Coordinador DSI',
      siglaProvisional: 'COORD-DSI',
      asunto: 'Solicitud interna de 2 bidones de agua',
      justificacion: 'Consumo institucional en laboratorio.',
      prioridad: 'NORMAL',
      items: [
        {
          orden: 1,
          tipoItem: 'BIEN',
          nombreBienServicio: 'Bidón de agua de mesa',
          descripcion: 'Bidón x 20 litros',
          cantidad: 2,
          unidadMedida: 'Bidón',
        },
      ],
      versionConcurrencia: 1,
      fechaDocumento: new Date('2026-11-26T12:00:00Z'),
      plantillaCodigo: 'REQUERIMIENTO_INTERNO_A4_V1',
      plantillaVersion: 1,
    });

    expect(buf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(buf.length).toBeGreaterThan(1000);
  });

  it('rechaza emitir plantilla provisional REQ_INT cuando SIGD_LAB_MODE no es true', async () => {
    const prev = process.env.SIGD_LAB_MODE;
    process.env.SIGD_LAB_MODE = 'false';
    try {
      const fakePool = {
        query: async (sql: string) => {
          if (sql.includes('to_regclass')) {
            return {
              rows: [{ cfg: 'sigd_doc.configuracion_tipo_documento', vinc: 'sigd_doc.documento_interno_actuacion_vinculo' }],
              rowCount: 1,
            };
          }
          return {
            rows: [
              {
                tipo_documental_id: 'a373f0c7-8d3e-4328-aec1-78409b539162',
                codigo: 'REQ_INT',
                nombre: 'Requerimiento Interno',
                estado_implementacion: 'OPERATIVO',
                es_operativo: true,
                vigente: true,
                plantilla_codigo: 'REQUERIMIENTO_INTERNO_A4_V1',
                campos_requeridos: [],
                firma_requerida: false,
                requiere_numeracion: true,
                flujo_aprobacion: 'AUTORIDAD_UNIDAD',
                admite_autonomo: true,
                requiere_expediente: false,
                admite_expediente: false,
                entrega_tipo: 'INTERNA',
                estados_permitidos: ['BORRADOR', 'EMITIDO'],
                formato_numeracion: 'REQ-INT N.º {CORRELATIVO}-{ANIO}-IESTP-SUIZA/{SIGLA}',
                prefijo_titulo_pdf: 'REQUERIMIENTO',
                subtitulo_pdf: 'PROVISIONAL LAB',
                aprobado_oficial: false,
                observaciones: null,
              },
            ],
            rowCount: 1,
          };
        },
      } as any;

      const svc = new RequerimientosInternosService();
      let err: any = null;
      try {
        await svc.crearBorrador(
          fakePool,
          {
            idUsuario: '00000000-0000-0000-0000-000000000001',
            idPersona: null,
            numeroDocumento: '90000001',
            nombreCompleto: 'Coord DSI',
            roles: ['ESPECIALISTA'],
            areasActivas: new Set(['a0000000-0000-0000-0000-000000000026']),
            contexto: 'INSTITUCIONAL',
            esMockUnitarioSinBd: false,
          },
          {
            areaSolicitanteId: 'a0000000-0000-0000-0000-000000000026',
            asunto: 'Bidones de agua',
            justificacion: 'Prueba bloqueo fuera de laboratorio',
            items: [
              {
                tipoItem: 'BIEN',
                nombreBienServicio: 'Bidón',
                descripcion: 'Agua 20L',
                cantidad: 2,
                unidadMedida: 'Bidón',
              },
            ],
          },
        );
      } catch (e) {
        err = e;
      }
      expect(err).toBeTruthy();
      expect(err.status).toBe(403);
      expect(err.code).toBe('PLANTILLA_PROVISIONAL_SOLO_LAB');
    } finally {
      if (prev === undefined) delete process.env.SIGD_LAB_MODE;
      else process.env.SIGD_LAB_MODE = prev;
    }
  });
});
