import { describe, expect, it } from 'vitest';
import { clasificarParaArchivoAutomatico } from '../../../../src/domains/rutadoc/clasificadorArchivoAutomatico.service.js';
import { ServicioCcdRutaDoc } from '../../../../src/domains/rutadoc/ccd.service.js';
import {
  listarReglasRespuestaDocumental,
  obtenerReglaRespuestaDocumental,
  validarRespuestaDocumental,
} from '../../../../src/domains/docucore/reglasRespuestaDocumental.js';
import { ValidationError } from '../../../../src/shared/domain/errors/index.js';

describe('Archivador Automático, CCD Suiza y Reglas Tipificadas de Respuesta', () => {
  describe('clasificarParaArchivoAutomatico', () => {
    it('clasifica requerimientos de Abastecimiento (bidones de agua / insumos) en serie AD-02 con código determinista', () => {
      const res = clasificarParaArchivoAutomatico({
        tipoTramite: 'Requerimiento Interno de Abastecimiento',
        codigoDocumento: 'REQ-2026-000001',
        anio: 2026,
        correlativoNumero: 1,
        totalFolios: 2,
        totalMovimientos: 3,
        areaResponsable: 'ABAST',
        documentoFinal: 'REQ-2026-000001',
      });

      expect(res.archivadoAutomatico).toBe(true);
      expect(res.serieCodigo).toBe('AD-02');
      expect(res.serieNombre).toBe('Abastecimiento y Logística Interna');
      expect(res.subserieCodigo).toBe('AD-02.01');
      expect(res.codigoArchivo).toBe('ARC-2026-ABAST-0001');
      expect(res.estante).toBe('EST-AD02');
      expect(res.balda).toBe('B-01');
      expect(res.caja).toBe('CAJ-2026-ABAST-01');
      expect(res.resumenHistorial).toContain('ABAST');
    });

    it('clasifica certificados en AC-01, constancias en AC-02 y correspondencia interna en GD-01', () => {
      const cert = clasificarParaArchivoAutomatico({
        tipoTramite: 'Certificado de Idioma Inglés',
        codigoDocumento: 'EXP-2026-000003',
        anio: 2026,
        correlativoNumero: 3,
      });
      expect(cert.serieCodigo).toBe('AC-01');
      expect(cert.codigoArchivo).toBe('ARC-2026-CERT-0003');
      expect(cert.estante).toBe('EST-AC01');

      const constancia = clasificarParaArchivoAutomatico({
        tipoTramite: 'Constancia de Estudios',
        codigoDocumento: 'EXP-2026-000004',
        anio: 2026,
        correlativoNumero: 4,
      });
      expect(constancia.serieCodigo).toBe('AC-02');
      expect(constancia.codigoArchivo).toBe('ARC-2026-CONST-0004');
      expect(constancia.estante).toBe('EST-AC02');

      const mem = clasificarParaArchivoAutomatico({
        tipoTramite: 'Memorando e Informe Interno',
        codigoDocumento: 'MEM-2026-000001',
        anio: 2026,
        correlativoNumero: 27,
      });
      expect(mem.serieCodigo).toBe('GD-01');
      expect(mem.codigoArchivo).toBe('ARC-2026-DOC-0027');
      expect(mem.caja).toBe('CAJ-2026-DOC-02');
    });
  });

  describe('ServicioCcdRutaDoc', () => {
    it('expone exclusivamente el catálogo real IESTP Suiza sin referencias DEMO-01', async () => {
      const svc = new ServicioCcdRutaDoc();
      const arbol = await svc.obtenerArbol();
      const codigos = arbol.map((n) => n.codigo);

      expect(codigos).not.toContain('DEMO-01');
      expect(codigos).toEqual(expect.arrayContaining(['AC-01', 'AC-02', 'AD-01', 'AD-02', 'GD-01']));
    });
  });

  describe('validarRespuestaDocumental y catálogo de respuestas tipificadas', () => {
    it('permite responder MEM con INF o MEM y rechaza tipos inválidos como CONST o REQ_INT', () => {
      const reglaMem = validarRespuestaDocumental('MEM', 'INF');
      expect(reglaMem.tipoRecomendado).toBe('INF');
      expect(reglaMem.tiposPermitidos).toEqual(['INF', 'MEM']);

      expect(() => validarRespuestaDocumental('MEM', 'MEM')).not.toThrow();

      for (const invalido of ['CONST', 'REQ_INT']) {
        try {
          validarRespuestaDocumental('MEM', invalido);
          expect.fail(`Debió rechazar MEM -> ${invalido}`);
        } catch (err) {
          expect(err).toBeInstanceOf(ValidationError);
          expect(JSON.stringify(err)).toContain('TIPO_RESPUESTA_NO_PERMITIDO');
        }
      }
    });

    it('valida reglas para INF, OFI y expone catálogo completo', () => {
      expect(validarRespuestaDocumental('INF', 'PROV').tipoRecomendado).toBe('PROV');
      expect(() => validarRespuestaDocumental('INF', 'RES')).not.toThrow();
      expect(() => validarRespuestaDocumental('INF', 'MEM')).not.toThrow();
      expect(validarRespuestaDocumental('OFI', 'OFI').tipoRecomendado).toBe('OFI');
      expect(() => validarRespuestaDocumental('OFI', 'INF')).not.toThrow();
      expect(() => validarRespuestaDocumental('OFI', 'CONST')).toThrow(ValidationError);

      const todas = listarReglasRespuestaDocumental();
      expect(todas.map((r) => r.tipoOrigen)).toEqual(
        expect.arrayContaining(['MEM', 'INF', 'OFI', 'PROV', 'REQ_INT', 'CONST', 'RES']),
      );
      expect(obtenerReglaRespuestaDocumental('MEM').prefijoAsunto).toBe('Atención a');
    });
  });
});
