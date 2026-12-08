import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import {
  clasificarDocumentoExpediente,
  resolverTipoDocumentalIngreso,
} from '../../../../src/domains/docucore/clasificacionDocumental.util.js';

describe('Fase 1.2 — Clasificación documental e integridad histórica WORM', () => {
  it('rectifica de forma no destructiva los documentos históricos ACTA de EXP-2026-000036', () => {
    const cargo = clasificarDocumentoExpediente({
      fuenteTabla: 'documento_adjunto',
      tipoCodigoCatalogo: 'ACTA',
      tipoNombreCatalogo: 'Acta Institucional',
      nombreArchivo: 'Cargo_Mesa_Digital_EXP-2026-000036.pdf',
      s3Key: 'expedientes/fb4f6f72-b80f-4fc1-b970-ce3a51024975/cargos/0166a227.pdf',
      idRequisito: null,
    });
    expect(cargo.categoriaDocumental).toBe('CARGO_RECEPCION');
    expect(cargo.etiquetaTipo).toBe('Cargo de Recepción');
    expect(cargo.origenDocumental).toBe('GENERADO_SISTEMA');
    expect(cargo.clasificacionRectificada?.aplicada).toBe(true);
    expect(cargo.clasificacionRectificada?.tipoCatalogoHistorico).toBe('ACTA');

    const respaldo = clasificarDocumentoExpediente({
      fuenteTabla: 'documento_adjunto',
      tipoCodigoCatalogo: 'ACTA',
      tipoNombreCatalogo: 'Acta Institucional',
      nombreArchivo: 'Respaldo - Certificado de Estudios Superiores (6 Semestres) - solicitud-demo-dsi.pdf',
      s3Key: 'expedientes/fb4f6f72-b80f-4fc1-b970-ce3a51024975/presentados/d8e95fb7.pdf',
      idRequisito: null,
    });
    expect(respaldo.categoriaDocumental).toBe('ANEXO');
    expect(respaldo.etiquetaTipo).toBe('Anexo / Documento Sustento');
    expect(respaldo.origenDocumental).toBe('APORTADO_CIUDADANO');
    expect(respaldo.clasificacionRectificada?.aplicada).toBe(true);
  });

  it('clasifica correctamente los 10 tipos documentales y sus 4 orígenes institucionales', () => {
    expect(clasificarDocumentoExpediente({ nombreArchivo: 'FUT_Solicitud_DSI.pdf' })).toMatchObject({
      categoriaDocumental: 'FUT_SOLICITUD',
      origenDocumental: 'APORTADO_CIUDADANO',
    });
    expect(clasificarDocumentoExpediente({ nombreArchivo: 'Cargo_Recepcion_EXP-1.pdf' })).toMatchObject({
      categoriaDocumental: 'CARGO_RECEPCION',
      origenDocumental: 'GENERADO_SISTEMA',
    });
    expect(clasificarDocumentoExpediente({ nombreArchivo: 'DNI_escaneado.pdf', idRequisito: 'req-1' })).toMatchObject({
      categoriaDocumental: 'ANEXO',
      origenDocumental: 'APORTADO_CIUDADANO',
    });
    expect(clasificarDocumentoExpediente({ nombreArchivo: 'Orden_Pago_PAG-2026-0001.pdf' })).toMatchObject({
      categoriaDocumental: 'ORDEN_PAGO',
      origenDocumental: 'GENERADO_SISTEMA',
    });
    expect(clasificarDocumentoExpediente({ nombreArchivo: 'Comprobante_Pago_Tesoreria.pdf' })).toMatchObject({
      categoriaDocumental: 'COMPROBANTE_PAGO',
      origenDocumental: 'APORTADO_CIUDADANO',
    });
    expect(clasificarDocumentoExpediente({ tipoCodigoCatalogo: 'PROV', fuenteTabla: 'documento_interno' })).toMatchObject({
      categoriaDocumental: 'PROVEIDO',
      origenDocumental: 'EMITIDO_AREA',
    });
    expect(clasificarDocumentoExpediente({ nombreArchivo: 'acuse-ACUSE-INT-2026-4CC7B2B3.pdf' })).toMatchObject({
      categoriaDocumental: 'ACUSE_RECEPCION',
      origenDocumental: 'GENERADO_SISTEMA',
    });
    expect(clasificarDocumentoExpediente({ tipoCodigoCatalogo: 'MEMORANDUM', fuenteTabla: 'documento_interno' })).toMatchObject({
      categoriaDocumental: 'MEMORANDO',
      origenDocumental: 'EMITIDO_AREA',
    });
    expect(clasificarDocumentoExpediente({ tipoCodigoCatalogo: 'INF_TEC', fuenteTabla: 'documento_interno' })).toMatchObject({
      categoriaDocumental: 'INFORME',
      origenDocumental: 'EMITIDO_AREA',
    });
    expect(clasificarDocumentoExpediente({ tipoCodigoCatalogo: 'CERT_ESTUDIOS', fuenteTabla: 'documento_interno' })).toMatchObject({
      categoriaDocumental: 'CERTIFICADO',
      origenDocumental: 'RESULTADO_FINAL',
    });
  });

  it('mantiene ACTA cuando corresponde a un acta institucional real sin rectificación falsa', () => {
    const actaInterna = clasificarDocumentoExpediente({
      fuenteTabla: 'documento_interno',
      tipoCodigoCatalogo: 'ACTA',
      tipoNombreCatalogo: 'Acta Institucional',
      nombreArchivo: 'Acta_Comision_Academica.pdf',
    });
    expect(actaInterna.categoriaDocumental).toBe('ACTA');
    expect(actaInterna.origenDocumental).toBe('EMITIDO_AREA');
    expect(actaInterna.clasificacionRectificada).toBeNull();
  });

  it('evita elegir ACTA por orden alfabético en resolverTipoDocumentalIngreso', async () => {
    const pool = {
      query: vi.fn().mockResolvedValue({
        rows: [
          { tipo_documental_id: 'uuid-acta', codigo: 'ACTA' },
          { tipo_documental_id: 'uuid-const', codigo: 'CONST' },
          { tipo_documental_id: 'uuid-ofi', codigo: 'OFI' },
        ],
      }),
    } as unknown as Pool;

    const resueltoSolicitud = await resolverTipoDocumentalIngreso(pool, 'FUT_SOLICITUD');
    const resueltoCargo = await resolverTipoDocumentalIngreso(pool, 'CARGO_RECEPCION');

    expect(resueltoSolicitud).toBe('uuid-const');
    expect(resueltoCargo).toBe('uuid-const');
    expect(resueltoSolicitud).not.toBe('uuid-acta');
  });
});
