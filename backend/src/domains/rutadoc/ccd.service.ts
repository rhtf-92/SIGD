import type { ClasificadorCcdPort, NodoCcd } from './ccd.types.js';

/** Catálogo canónico de Clasificación Documental (CCD) del IESTP "Suiza". */
export const catalogoCcdInicialRutaDoc: readonly NodoCcd[] = Object.freeze([
  Object.freeze({
    id: 'suiza-serie-ac-01',
    codigo: 'AC-01',
    nombre: 'Certificaciones Académicas',
    tipo: 'SERIE' as const,
    hijos: Object.freeze([
      Object.freeze({
        id: 'suiza-subserie-ac-01-01',
        codigo: 'AC-01.01',
        nombre: 'Certificados de Estudios Superiores',
        tipo: 'SUBSERIE' as const,
        hijos: Object.freeze([]),
      }),
      Object.freeze({
        id: 'suiza-subserie-ac-01-02',
        codigo: 'AC-01.02',
        nombre: 'Certificados de Suficiencia en Idiomas',
        tipo: 'SUBSERIE' as const,
        hijos: Object.freeze([]),
      }),
    ]),
  }),
  Object.freeze({
    id: 'suiza-serie-ac-02',
    codigo: 'AC-02',
    nombre: 'Constancias Académicas',
    tipo: 'SERIE' as const,
    hijos: Object.freeze([
      Object.freeze({
        id: 'suiza-subserie-ac-02-01',
        codigo: 'AC-02.01',
        nombre: 'Constancias de Estudios y Matrícula',
        tipo: 'SUBSERIE' as const,
        hijos: Object.freeze([]),
      }),
    ]),
  }),
  Object.freeze({
    id: 'suiza-serie-ad-01',
    codigo: 'AD-01',
    nombre: 'Gestión Administrativa y Alquileres',
    tipo: 'SERIE' as const,
    hijos: Object.freeze([
      Object.freeze({
        id: 'suiza-subserie-ad-01-01',
        codigo: 'AD-01.01',
        nombre: 'Alquiler de Ambientes y Auditorio',
        tipo: 'SUBSERIE' as const,
        hijos: Object.freeze([]),
      }),
    ]),
  }),
  Object.freeze({
    id: 'suiza-serie-ad-02',
    codigo: 'AD-02',
    nombre: 'Abastecimiento y Logística Interna',
    tipo: 'SERIE' as const,
    hijos: Object.freeze([
      Object.freeze({
        id: 'suiza-subserie-ad-02-01',
        codigo: 'AD-02.01',
        nombre: 'Requerimientos de Bienes y Servicios',
        tipo: 'SUBSERIE' as const,
        hijos: Object.freeze([]),
      }),
    ]),
  }),
  Object.freeze({
    id: 'suiza-serie-gd-01',
    codigo: 'GD-01',
    nombre: 'Correspondencia Institucional Interna',
    tipo: 'SERIE' as const,
    hijos: Object.freeze([
      Object.freeze({
        id: 'suiza-subserie-gd-01-01',
        codigo: 'GD-01.01',
        nombre: 'Memorandos e Informes de Atención',
        tipo: 'SUBSERIE' as const,
        hijos: Object.freeze([]),
      }),
    ]),
  }),
]);

/** Clasificador CCD institucional del IESTP "Suiza". */
export const clasificadorCcdPredeterminadoRutaDoc: ClasificadorCcdPort = Object.freeze({
  obtenerArbol: async () => catalogoCcdInicialRutaDoc,
});

export class ServicioCcdRutaDoc {
  constructor(private readonly clasificador: ClasificadorCcdPort = clasificadorCcdPredeterminadoRutaDoc) {}

  async obtenerArbol(): Promise<readonly NodoCcd[]> {
    const nodos = await this.clasificador.obtenerArbol();
    const ordenar = (nivel: readonly NodoCcd[]): NodoCcd[] =>
      [...nivel]
        .sort((a, b) => (a.codigo < b.codigo ? -1 : a.codigo > b.codigo ? 1 : 0))
        .map((nodo) => ({ ...nodo, hijos: ordenar(nodo.hijos) }));
    return ordenar(nodos);
  }
}
