import { describe, expect, it } from 'vitest';

import {
  mapearArbolCcd,
  mapearEstadoBandeja,
  mapearExpedienteBandeja,
  mapearPrioridad,
} from '../../../../src/domains/bandejaOperativa/bandejaOperativa.service.js';
import type {
  FilaExpedienteBandeja,
  FilaSerieCcd,
} from '../../../../src/domains/bandejaOperativa/bandejaOperativa.types.js';

const filaBase: FilaExpedienteBandeja = {
  id: 'a0000000-0000-0000-0000-000000000101',
  codigo_expediente: 'EXP-2026-000104',
  asunto: 'Solicitud de certificado',
  nombre_solicitante: 'Juan Pérez',
  numero_documento: '47891234',
  correo_notificacion: 'juan@example.com',
  telefono_contacto: '961234567',
  tipo_persona: 'NATURAL',
  serie_ccd_codigo: 'CCD-SA-MAT',
  serie_ccd_nombre: 'Matrícula y Actas',
  seccion_ccd_nombre: 'Secretaría Académica',
  subserie_ccd_nombre: null,
  subserie_ccd_codigo: null,
  prioridad: 'NORMAL',
  fecha_radicacion: new Date('2026-11-01T14:00:00.000Z'),
  fecha_ultimo_movimiento: new Date('2026-11-05T14:00:00.000Z'),
  fecha_limite: new Date('2026-12-01T14:00:00.000Z'),
  total_folios: 3,
  canal_recepcion: 'MESA_VIRTUAL',
  palabras_clave: ['certificado'],
  tipo_documental_codigo: 'EXPEDIENTE',
  area_origen: 'Mesa de Partes',
  area_actual: 'Secretaría Académica',
  estado_actual: 'EN_REVISION',
  responsable_nombre: 'Operador',
  responsable_id: '70000000-0000-0000-0000-000000000004',
};

describe('Bandeja operativa: mapeo de la BD al contrato del frontend', () => {
  it('reduce los 10 estados RutaDoc a las 6 pestañas', () => {
    expect(mapearEstadoBandeja('REGISTRADO')).toBe('PENDIENTE');
    expect(mapearEstadoBandeja('EN_CALIFICACION')).toBe('PENDIENTE');
    expect(mapearEstadoBandeja('EN_REVISION')).toBe('EN_PROCESO');
    expect(mapearEstadoBandeja('SUBSANADO')).toBe('EN_PROCESO');
    expect(mapearEstadoBandeja('OBSERVADO')).toBe('OBSERVADO');
    expect(mapearEstadoBandeja('DERIVADO')).toBe('DERIVADO');
    expect(mapearEstadoBandeja('EN_FIRMA')).toBe('NOTIFICADO');
    expect(mapearEstadoBandeja('RESUELTO')).toBe('NOTIFICADO');
    expect(mapearEstadoBandeja('ARCHIVADO')).toBe('ARCHIVADO');
    expect(mapearEstadoBandeja(null)).toBe('PENDIENTE');
  });

  it('normaliza prioridad desconocida a NORMAL', () => {
    expect(mapearPrioridad('URGENTE')).toBe('URGENTE');
    expect(mapearPrioridad('muy_urgente')).toBe('MUY_URGENTE');
    expect(mapearPrioridad('BAJA')).toBe('NORMAL');
  });

  it('genera un DTO completo sin NaN aunque falte la fecha límite', () => {
    const dto = mapearExpedienteBandeja({ ...filaBase, fecha_limite: null });
    expect(dto.estadoFlujo).toBe('EN_PROCESO');
    expect(dto.clasificacionCCD.codigoSerie).toBe('CCD-SA-MAT');
    expect(dto.metadatos.canalIngreso).toBe('MESA_DE_PARTES_VIRTUAL');
    expect(Number.isNaN(Date.parse(dto.fechaLimiteAtencion))).toBe(false);
    expect(dto.cantidadFolios).toBe(3);
  });

  it('construye el árbol CCD agrupando series por sección', () => {
    const filas: FilaSerieCcd[] = [
      { codigo: 'CCD-SA-TIT', nombre: 'Titulación', seccion_codigo: 'SA', seccion_nombre: 'Secretaría Académica' },
      { codigo: 'CCD-SA-MAT', nombre: 'Matrícula', seccion_codigo: 'SA', seccion_nombre: 'Secretaría Académica' },
      { codigo: 'CCD-DG-RES', nombre: 'Resoluciones', seccion_codigo: 'DG', seccion_nombre: 'Dirección General' },
    ];
    const arbol = mapearArbolCcd(filas);
    expect(arbol).toHaveLength(1);
    expect(arbol[0].nombre).toBe('IESTP_SUIZA');
    expect(arbol[0].secciones).toHaveLength(2);
    expect(arbol[0].secciones[0].series).toHaveLength(2);
    expect(arbol[0].secciones[0].series[0].id).toBe('ser-ccd-sa-tit');
  });
});
