import { describe, expect, it } from 'vitest';
import { requiereProgramaEstudiosTupa } from '../../../../src/domains/tramicore/programaEstudiosTupa.helper.js';

describe('requiereProgramaEstudiosTupa - Reglas por metadatos TUPA', () => {
  it('exige programa de estudios para Certificado de Estudios Superiores y Visación (SEC_ACAD)', () => {
    expect(
      requiereProgramaEstudiosTupa({
        codigoRef: 'p4-fila-06',
        categoria: 'PROCEDIMIENTO_APROBADO',
        tipoFormulario: 'DOCUMENTARIO',
        denominacion: 'Certificado de Estudios Superiores (6 Semestres)',
        unidadResponsableCodigo: 'SEC_ACAD',
      }),
    ).toBe(true);

    expect(
      requiereProgramaEstudiosTupa({
        codigoRef: 'p4-fila-07',
        categoria: 'PROCEDIMIENTO_APROBADO',
        tipoFormulario: 'DOCUMENTARIO',
        denominacion: 'Visación de Certificado de Estudios Superiores',
        unidadResponsableCodigo: 'SEC_ACAD',
      }),
    ).toBe(true);
  });

  it('exige programa de estudios para otros certificados y trámites académicos de carrera en SDA / SEC_ACAD', () => {
    const codigosCarrera = [
      { codigoRef: 'p1-fila-05', unidadResponsableCodigo: 'SDA', denominacion: 'Certificado Modular (I, II, III y IV) Por cada Módulo' },
      { codigoRef: 'p4-fila-05', unidadResponsableCodigo: 'SDA', denominacion: 'Expedición de Título' },
      { codigoRef: 'p4-fila-10', unidadResponsableCodigo: 'SEC_ACAD', denominacion: 'Inscripción de Título' },
      { codigoRef: 'p4-fila-15', unidadResponsableCodigo: 'SEC_ACAD', denominacion: 'Modificación de Datos del Título' },
      { codigoRef: 'p5-fila-06', unidadResponsableCodigo: 'SEC_ACAD', denominacion: 'Constancia de Egresado' },
      { codigoRef: 'p5-fila-07', unidadResponsableCodigo: 'SEC_ACAD', denominacion: 'Certificado de Bachillerato' },
      { codigoRef: 'p5-fila-09', unidadResponsableCodigo: 'SDA', denominacion: 'Convalidación entre Planes de Estudios' },
      { codigoRef: 'p5-fila-10', unidadResponsableCodigo: 'SDA', denominacion: 'Convalidación por Unidades de Competencia' },
      { codigoRef: 'p5-fila-18', unidadResponsableCodigo: 'SDA', denominacion: 'Reserva de Matrícula - Ingresantes' },
      { codigoRef: 'p5-fila-19', unidadResponsableCodigo: 'SDA', denominacion: 'Licencia de Estudios - Estudiantes Antiguos' },
      { codigoRef: 'p5-fila-20', unidadResponsableCodigo: 'SDA', denominacion: 'Traslado Interno' },
      { codigoRef: 'p5-fila-21', unidadResponsableCodigo: 'SDA', denominacion: 'Traslado Externo' },
      { codigoRef: 'p6-fila-04', unidadResponsableCodigo: 'SDA', denominacion: 'Titulación de Otros Institutos Tecnológicos' },
    ];

    for (const proc of codigosCarrera) {
      expect(
        requiereProgramaEstudiosTupa({
          ...proc,
          categoria: 'PROCEDIMIENTO_APROBADO',
          tipoFormulario: 'DOCUMENTARIO',
        }),
      ).toBe(true);
    }
  });

  it('NO exige programa de estudios para Certificado de Inglés ni servicios de Centro de Idiomas (CI)', () => {
    expect(
      requiereProgramaEstudiosTupa({
        codigoRef: 'p1-fila-06',
        categoria: 'PROCEDIMIENTO_APROBADO',
        tipoFormulario: 'DOCUMENTARIO',
        denominacion: 'Certificado de Inglés',
        unidadResponsableCodigo: 'CI',
      }),
    ).toBe(false);

    expect(
      requiereProgramaEstudiosTupa({
        codigoRef: 'p1-fila-07',
        categoria: 'SERVICIO_ACADEMICO',
        tipoFormulario: 'ACADEMICO',
        denominacion: 'Centro de Idiomas: Inglés, Portugués, Japonés',
        unidadResponsableCodigo: 'CI',
      }),
    ).toBe(false);
  });

  it('NO exige programa de estudios para trámites administrativos generales, tesorería o archivo', () => {
    expect(
      requiereProgramaEstudiosTupa({
        codigoRef: 'p4-fila-02',
        categoria: 'PROCEDIMIENTO_APROBADO',
        tipoFormulario: 'DOCUMENTARIO',
        denominacion: 'Constancia de No Adeudar (Para fines de Titulación)',
        unidadResponsableCodigo: 'TES',
      }),
    ).toBe(false);

    expect(
      requiereProgramaEstudiosTupa({
        codigoRef: 'p5-fila-11',
        categoria: 'PROCEDIMIENTO_APROBADO',
        tipoFormulario: 'DOCUMENTARIO',
        denominacion: 'Devolución de Expediente',
        unidadResponsableCodigo: 'SEC_ACAD',
      }),
    ).toBe(false);

    expect(
      requiereProgramaEstudiosTupa({
        codigoRef: 'p2-fila-06',
        categoria: 'SERVICIO_COMERCIAL',
        tipoFormulario: 'SERVICIO',
        denominacion: 'Alquiler del Auditorio.',
        unidadResponsableCodigo: 'DIR',
      }),
    ).toBe(false);

    expect(
      requiereProgramaEstudiosTupa({
        codigoRef: 'p6-fila-03',
        categoria: 'PROCEDIMIENTO_APROBADO',
        tipoFormulario: 'DOCUMENTARIO',
        denominacion: 'Búsqueda y Duplicados de Boletas (C/U) Síllabus (C/U) Otros Trámites',
        unidadResponsableCodigo: 'SEC_ACAD',
      }),
    ).toBe(false);
  });

  it('evalúa procedimientos personalizados sin código fijo usando su unidad responsable y categoría', () => {
    expect(
      requiereProgramaEstudiosTupa({
        codigoRef: 'custom-acad-01',
        categoria: 'PROCEDIMIENTO_APROBADO',
        denominacion: 'Constancia Especial de Notas Académicas',
        unidadResponsableCodigo: 'SEC_ACAD',
      }),
    ).toBe(true);

    expect(
      requiereProgramaEstudiosTupa({
        codigoRef: 'custom-dir-01',
        categoria: 'PROCEDIMIENTO_APROBADO',
        denominacion: 'Solicitud Administrativa General',
        unidadResponsableCodigo: 'DIR',
      }),
    ).toBe(false);
  });
});
