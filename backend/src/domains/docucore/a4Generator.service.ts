/**
 * T-BE-DC-09 — Generador institucional de PDF en hoja A4.
 *
 * Problema que resuelve: los documentos de resolucion directoral se armaban con
 * saltos de pagina y desbordes tipograficos cuando el contenido superaba una
 * hoja, lo que producia documentos antiesteticos y observados por la DREU.
 *
 * Reglas tipograficas estrictas aplicadas:
 *   - Hoja A4 exacta: 210 mm x 297 mm (595.2756 x 841.8898 puntos).
 *   - Margenes uniformes de 25 mm en los cuatro lados.
 *   - Encabezado membretado institucional en la primera hoja.
 *   - Encabezado de continuacion y pie con paginacion legal correlativa en
 *     todas las hojas.
 *   - Particion de palabras con ancho real de glifo: ninguna palabra desborda
 *     la caja de texto ni el ancho util.
 *   - Control de lineas viudas y huerfanas, conservacion del titulo junto al
 *     parrafo que introduce, repeticion del encabezado de tabla y atomicidad
 *     de filas de tabla y del bloque de firma.
 *
 * Estado: PROPUESTO. La composicion tipografica es una propuesta tecnica; el
 * membrete por omision contiene datos marcados como [EJEMPLO] y debe ser
 * reemplazado por los datos oficiales de la institucion.
 */

import { createHash } from "node:crypto";

import {
  PDFDocument,
  PDFName,
  PDFString,
  StandardFonts,
  rgb,
  type PDFFont,
  type PDFImage,
  type PDFPage,
  type RGB,
} from "pdf-lib";

import type {
  Alineacion,
  BloqueResolucion,
  ContenidoResolucion,
  EstiloFuente,
  MargenesDocumentoMm,
  MembreteInstitucional,
} from "./types.js";

// ---------------------------------------------------------------------------
// Geometria de la hoja
// ---------------------------------------------------------------------------

/** Puntos tipograficos por milimetro (1 pulgada = 25.4 mm = 72 puntos). */
export const PUNTOS_POR_MM = 72 / 25.4;

/** Dimensiones normativas de la hoja A4, en milimetros. */
export const A4_MM = { ancho: 210, alto: 297 } as const;

/** Margen uniforme aplicado a los cuatro lados, en milimetros. */
export const MARGEN_MM = 25;

/** Dimensiones de la hoja A4, en puntos. */
export const A4_PUNTOS = {
  ancho: A4_MM.ancho * PUNTOS_POR_MM,
  alto: A4_MM.alto * PUNTOS_POR_MM,
} as const;

/** Margen uniforme aplicado a los cuatro lados, en puntos. */
export const MARGEN_PUNTOS = MARGEN_MM * PUNTOS_POR_MM;

/** Ancho disponible para el contenido, en puntos. */
export const ANCHO_UTIL = A4_PUNTOS.ancho - 2 * MARGEN_PUNTOS;

/** Alto nominal disponible para el contenido, en puntos. */
export const ALTO_UTIL = A4_PUNTOS.alto - 2 * MARGEN_PUNTOS;

// ---------------------------------------------------------------------------
// Constantes tipograficas
// ---------------------------------------------------------------------------

const CUERPO_POR_DEFECTO = 11;
const INTERLINEADO_POR_DEFECTO = 1.35;
/** Proporcion de la altura de x respecto al cuerpo en Helvetica (0.718 em). */
const PROPORCION_ASCENDENTE = 0.72;
/** Reparto del interlineado adicional: 75 % por encima, 25 % por debajo. */
const REPARTO_INTERLINEADO = 0.75;

const PADDING_CELDA_X = 4;
const PADDING_CELDA_Y = 3.5;
const ALTO_PIE = 34;
const ALTO_ENCABEZADO_CONTINUACION = 26;

/** Lineas minimas del bloque siguiente que deben accompanyar a un titulo. */
const MIN_LINEAS_COMPANERAS = 2;
/** Lineas minimas para aceptar un corte de pagina dentro de un parrafo. */
const MIN_LINEAS_ANTI_VIUDA = 2;

const COLOR_TEXTO: RGB = rgb(0, 0, 0);
const COLOR_REGLA: RGB = rgb(0.1, 0.1, 0.1);
const COLOR_REGLA_SUAVE: RGB = rgb(0.68, 0.68, 0.68);
const COLOR_SECUNDARIO: RGB = rgb(0.25, 0.25, 0.25);

const FUENTES_BASE: Record<EstiloFuente, StandardFonts> = {
  normal: StandardFonts.Helvetica,
  negrita: StandardFonts.HelveticaBold,
  cursiva: StandardFonts.HelveticaOblique,
  negritaCursiva: StandardFonts.HelveticaBoldOblique,
};

/** Cuerpo tipografico y estilo por nivel de encabezado. */
const ESTILO_ENCABEZADO: Record<1 | 2 | 3, { cuerpo: number; estilo: EstiloFuente }> = {
  1: { cuerpo: 14, estilo: "negrita" },
  2: { cuerpo: 12, estilo: "negrita" },
  3: { cuerpo: 11, estilo: "negrita" },
};

/**
 * Membrete por omision.
 *
 * [EJEMPLO] Los datos siguientes no tienen valor oficial. Deben reemplazarse por
 * los de la institucion antes de generar documentos oficiales.
 */
export const MEMBRETE_POR_DEFECTO: MembreteInstitucional = {
  institucion: 'INSTITUTO DE EDUCACION SUPERIOR TECNICO PUBLICO "SUIZA" [EJEMPLO]',
  unidad: "DIRECCION DE ADMINISTRACION Y UNIDADES ACADEMICAS [EJEMPLO]",
  direccion: "Pucallpa, Ucayali - Peru [EJEMPLO]",
  sigla: 'IESTP "Suiza" [EJEMPLO]',
};

// ---------------------------------------------------------------------------
// Modelo interno de maquetacion
// ---------------------------------------------------------------------------

/** Palabra con su estilo: permite entradillas en negrita y subrayado dentro de un parrafo. */
interface Palabra {
  texto: string;
  estilo: EstiloFuente;
  subrayado?: boolean;
}

/** Fragmento de texto con estilo uniforme, previo a la particion en palabras. */
interface Tramo {
  texto: string;
  estilo: EstiloFuente;
  subrayado?: boolean;
}

interface MargenesResueltosPuntos {
  superior: number;
  inferior: number;
  izquierdo: number;
  derecho: number;
  anchoUtil: number;
}

function resolverMargenesPuntos(margenesMm?: MargenesDocumentoMm): MargenesResueltosPuntos {
  const limitar = (v: number | undefined): number => {
    if (typeof v !== "number" || !Number.isFinite(v)) return MARGEN_MM;
    return Math.min(40, Math.max(12, v));
  };
  const superior = limitar(margenesMm?.superior) * PUNTOS_POR_MM;
  const inferior = limitar(margenesMm?.inferior) * PUNTOS_POR_MM;
  const izquierdo = limitar(margenesMm?.izquierdo) * PUNTOS_POR_MM;
  const derecho = limitar(margenesMm?.derecho) * PUNTOS_POR_MM;
  return {
    superior,
    inferior,
    izquierdo,
    derecho,
    anchoUtil: A4_PUNTOS.ancho - izquierdo - derecho,
  };
}

/** Medidor de texto ligado a las fuentes ya incrustadas. */
type Medidor = (texto: string, estilo: EstiloFuente, cuerpo: number) => number;

/** Linea maquetada, todavia sin posicion asignada. */
interface LineaBase {
  palabras: Palabra[];
  anchoPalabras: number;
  cuerpo: number;
  interlineado: number;
  alto: number;
  alineacion: Alineacion;
  justificada: boolean;
  sangriaX: number;
  anchoLinea: number;
  color: RGB;
}

/** Linea maquetada con posicion absoluta dentro de la hoja. */
interface LineaColocada extends LineaBase {
  x: number;
  y: number;
}

/** Regla horizontal con posicion absoluta. */
interface ReglaColocada {
  x1: number;
  x2: number;
  y: number;
  grosor: number;
  color: RGB;
}

/** Rectangulo relleno con posicion absoluta (ej. sombreado sobrio de encabezados de tabla). */
interface RectanguloColocado {
  x: number;
  y: number;
  width: number;
  height: number;
  color: RGB;
}

interface PaginaCompuesta {
  lineas: LineaColocada[];
  reglas: ReglaColocada[];
  rectangulos: RectanguloColocado[];
}

/** Regla definida dentro de un bloque atomico, en coordenadas locales. */
interface ReglaInterna {
  desplazamientoY: number;
  x1: number;
  x2: number;
  grosor: number;
  color: RGB;
}

/** Bloque atomico: se mantiene entero o pasa integro a la hoja siguiente. */
interface UnidadAtomica {
  clase: "atomica";
  lineas: LineaBase[];
  reglasInternas: readonly ReglaInterna[];
  espacioAntes: number;
  espacioDespues: number;
  conservaConSiguiente: boolean;
}

/** Bloque de texto corrido: puede partirse entre hojas con control de viudas. */
interface UnidadSecuencia {
  clase: "secuencia";
  lineas: LineaBase[];
  espacioAntes: number;
  espacioDespues: number;
}

interface LineaCelda {
  lineas: LineaBase[];
  alto: number;
}

/** Bloque de tabla: la fila de encabezado se repite en cada hoja. */
interface UnidadTabla {
  clase: "tabla";
  encabezado: LineaCelda[];
  filas: LineaCelda[][];
  desplazamientoX: number[];
  espacioAntes: number;
  espacioDespues: number;
}

type UnidadFlujo = UnidadAtomica | UnidadSecuencia | UnidadTabla;

// ---------------------------------------------------------------------------
// Utilidades de medicion y particion de texto
// ---------------------------------------------------------------------------

/** Convierte tramos de texto en una lista de palabras conservando estilos. */
function aPalabras(tramos: readonly Tramo[]): Palabra[] {
  const palabras: Palabra[] = [];
  for (const tramo of tramos) {
    const segmentosLinea = tramo.texto.split("\n");
    for (let li = 0; li < segmentosLinea.length; li += 1) {
      if (li > 0) {
        palabras.push({ texto: "\n", estilo: tramo.estilo });
      }
      for (const parte of segmentosLinea[li].split(/[ \t\r]+/u)) {
        if (parte.length > 0) {
          palabras.push({ texto: parte, estilo: tramo.estilo, subrayado: tramo.subrayado });
        }
      }
    }
  }
  return palabras;
}

/**
 * Parte una palabra mas ancha que la caja en fragmentos que si caben.
 *
 * Evita el desborde tipografico de cadenas largas sin espacios (URLs, numeros de
 * expediente, codigos de documento), que era una de las causas del
 * desbordamiento observado en las resoluciones de varias hojas.
 */
function partirPalabraLarga(
  palabra: Palabra,
  medir: Medidor,
  cuerpo: number,
  anchoMaximo: number,
): Palabra[] {
  const partes: Palabra[] = [];
  let actual = "";

  for (const caracter of palabra.texto) {
    const tentativa = actual + caracter;
    if (actual !== "" && medir(tentativa, palabra.estilo, cuerpo) > anchoMaximo) {
      partes.push({ texto: actual, estilo: palabra.estilo, subrayado: palabra.subrayado });
      actual = caracter;
    } else {
      actual = tentativa;
    }
  }

  if (actual !== "") {
    partes.push({ texto: actual, estilo: palabra.estilo, subrayado: palabra.subrayado });
  }

  return partes.length > 0 ? partes : [palabra];
}

/** Ancho total de una linea, incluidos los espacios interpalabra. */
function anchoDeLinea(
  palabras: readonly Palabra[],
  medir: Medidor,
  cuerpo: number,
): number {
  if (palabras.length === 0) {
    return 0;
  }

  let ancho = 0;
  for (let i = 0; i < palabras.length; i += 1) {
    const palabra = palabras[i];
    ancho += medir(palabra.texto, palabra.estilo, cuerpo);
    if (i < palabras.length - 1) {
      ancho += medir(" ", palabra.estilo, cuerpo);
    }
  }
  return ancho;
}

/**
 * Parte una secuencia de palabras en lineas que caben en el ancho dado.
 *
 * El caracter de nueva linea fuerza corte, de modo que los considerandos de una
 * resolucion mantienen la estructura con que fueron redactados.
 */
interface LineaParticionada {
  palabras: Palabra[];
  saltoExplicito: boolean;
}

function ajustarLineas(
  palabrasIniciales: readonly Palabra[],
  medir: Medidor,
  cuerpo: number,
  anchoMaximo: number,
): LineaParticionada[] {
  const anchoEfectivo = Math.max(anchoMaximo, cuerpo);
  const palabras: Palabra[] = [];

  for (const palabra of palabrasIniciales) {
    const segmentos = palabra.texto.split("\n");
    for (let i = 0; i < segmentos.length; i += 1) {
      if (i > 0) {
        palabras.push({ texto: "\n", estilo: palabra.estilo });
      }
      if (segmentos[i].length > 0) {
        palabras.push(
          ...partirPalabraLarga(
            { texto: segmentos[i], estilo: palabra.estilo, subrayado: palabra.subrayado },
            medir,
            cuerpo,
            anchoEfectivo,
          ),
        );
      }
    }
  }

  const lineas: LineaParticionada[] = [];
  let actual: Palabra[] = [];
  let anchoActual = 0;

  const cerrarLinea = (saltoExplicito: boolean): void => {
    if (actual.length > 0) {
      lineas.push({ palabras: actual, saltoExplicito });
      actual = [];
      anchoActual = 0;
    }
  };

  for (const palabra of palabras) {
    if (palabra.texto === "\n") {
      cerrarLinea(true);
      continue;
    }

    const anchoPalabra = medir(palabra.texto, palabra.estilo, cuerpo);

    if (actual.length > 0) {
      const espacio = medir(" ", actual[actual.length - 1].estilo, cuerpo);
      if (anchoActual + espacio + anchoPalabra > anchoEfectivo) {
        cerrarLinea(false);
      } else {
        anchoActual += espacio;
      }
    }

    anchoActual += anchoPalabra;
    actual.push(palabra);
  }

  cerrarLinea(true);
  return lineas;
}

/** Coordenada de la linea base de una linea que arranca en ySuperior. */
function lineaBase(ySuperior: number, cuerpo: number, interlineado: number): number {
  return ySuperior - desplazamientoLineaBase(cuerpo, interlineado);
}

/**
 * Distancia vertical, medida hacia abajo desde el tope de una linea, hasta su
 * linea base. Es el complemento de {@link lineaBase} y permite colocar reglas y
 * separadores en puntos concretos de la caja de una linea.
 */
function desplazamientoLineaBase(cuerpo: number, interlineado: number): number {
  const extra = (interlineado - 1) * cuerpo;
  return extra * REPARTO_INTERLINEADO + cuerpo * PROPORCION_ASCENDENTE;
}

/** Altura total ocupada por un grupo de lineas consecutivas. */
function altoDeLineas(lineas: readonly LineaBase[]): number {
  return lineas.reduce((total, linea) => total + linea.alto, 0);
}

// ---------------------------------------------------------------------------
// Compositor: asignacion de posiciones y control de saltos de pagina
// ---------------------------------------------------------------------------

/**
 * Mantiene el cursor vertical y decide los cortes de hoja.
 *
 * Las coordenadas `y` se calculan de arriba hacia abajo porque PDF lo espera.
 * `limite` es la cota inferior del area de contenido: por debajo ya no se
 * escribe porque ahi se imprime el pie con la paginacion legal.
 */
class Compositor {
  private readonly paginas: PaginaCompuesta[] = [];

  private lineas: LineaColocada[] = [];

  private reglas: ReglaColocada[] = [];

  private rectangulos: RectanguloColocado[] = [];

  private numeroHoja = 0;

  private y = 0;

  private limite = 0;

  private iniciada = false;

  constructor(
    private readonly altoMembrete: number,
    private readonly altoEncabezadoContinuacion: number,
    private readonly altoPie: number,
    private readonly margenes: MargenesResueltosPuntos,
    private readonly limitePorHoja?: (indiceHoja: number) => number,
  ) {}

  iniciar(): void {
    if (!this.iniciada) {
      this.abrirHoja();
    }
  }

  /** Abre una hoja nueva conservando la anterior. */
  nuevaHoja(): void {
    this.numeroHoja += 1;
    this.abrirHoja();
  }

  private abrirHoja(): void {
    if (this.iniciada) {
      this.paginas.push({ lineas: this.lineas, reglas: this.reglas, rectangulos: this.rectangulos });
    }

    this.iniciada = true;
    this.lineas = [];
    this.reglas = [];
    this.rectangulos = [];

    const altoCabecera =
      this.numeroHoja === 0 ? this.altoMembrete : this.altoEncabezadoContinuacion;

    this.y = A4_PUNTOS.alto - this.margenes.superior - altoCabecera;
    const limiteBase = this.margenes.inferior + this.altoPie;
    this.limite = this.limitePorHoja
      ? Math.max(limiteBase, this.limitePorHoja(this.numeroHoja))
      : limiteBase;
  }

  finalizar(): PaginaCompuesta[] {
    if (!this.iniciada) {
      this.abrirHoja();
    }
    this.paginas.push({ lineas: this.lineas, reglas: this.reglas, rectangulos: this.rectangulos });
    return this.paginas;
  }

  /** Indica si ya se escribio algo en la hoja en curso. */
  tieneContenido(): boolean {
    return this.lineas.length > 0 || this.reglas.length > 0;
  }

  espacioDisponible(): number {
    return this.y - this.limite;
  }

  /** Cursor vertical actual, usado para anclar reglas locales de un bloque. */
  cursor(): number {
    return this.y;
  }

  /** Desplaza el cursor sin escribir contenido. */
  consumir(alto: number): void {
    this.y -= alto;
  }

  /** Espacio antes de un bloque; en cabecera de hoja no se aplica. */
  espacioAntesDe(espacioAntes: number): number {
    return this.tieneContenido() ? espacioAntes : 0;
  }

  colocarLinea(linea: LineaBase): void {
    this.lineas.push({
      ...linea,
      x: this.margenes.izquierdo + linea.sangriaX,
      y: lineaBase(this.y, linea.cuerpo, linea.interlineado),
    });
    this.y -= linea.alto;
  }

  /** Coloca una linea en una coordenada vertical superior especifica sin alterar el cursor global. */
  colocarLineaEn(linea: LineaBase, ySuperior: number): void {
    this.lineas.push({
      ...linea,
      x: this.margenes.izquierdo + linea.sangriaX,
      y: lineaBase(ySuperior, linea.cuerpo, linea.interlineado),
    });
  }

  colocarRegla(regla: ReglaColocada): void {
    this.reglas.push(regla);
  }

  colocarRectangulo(rect: RectanguloColocado): void {
    this.rectangulos.push(rect);
  }

  /** Cuantas lineas de altura `alto` caben todavia en la hoja. */
  lineasQueCaben(alto: number): number {
    if (alto <= 0) {
      return Number.POSITIVE_INFINITY;
    }
    return Math.max(0, Math.floor((this.espacioDisponible() + 0.01) / alto));
  }

  /**
   * Abre una hoja si no queda espacio para `alto`.
   *
   * Si la hoja esta vacia y el bloque sigue sin caber, no se fuerza el corte:
   * se dibuja igualmente para garantizar que la composicion siempre avance y
   * termine.
   */
  reservar(alto: number): void {
    if (this.espacioDisponible() >= alto || !this.tieneContenido()) {
      return;
    }
    this.nuevaHoja();
  }
}

// ---------------------------------------------------------------------------
// Generador
// ---------------------------------------------------------------------------

export interface EtiquetaFirmanteDigitalLayout {
  orden: number;
  cargo: string;
  subtitulo?: string;
  motivo?: string;
}

export interface ReservaFirmaDigitalLayout {
  /** Número de firmantes digitales previstos (determina las filas de sellos PAdES a reservar). */
  cantidadFirmantes: number;
  /** Fuerza reservar también la banda QR/CVD aunque aún sea vista previa borrador. */
  incluirBloqueQrCvd?: boolean;
  /** Etiquetas institucionales horizontales impresas debajo de cada espacio de firma PAdES (coordinadas con SIGD Signer). */
  firmantesEtiquetas?: readonly EtiquetaFirmanteDigitalLayout[];
  /** Si es true, muestra una guía discreta en cada recuadro de firma (útil en vistas previas). */
  mostrarGuiaEspacioFirma?: boolean;
}

export interface OpcionesGeneracion {
  membrete?: MembreteInstitucional;
  titulo?: string;
  subtitulo?: string;
  margenesMm?: MargenesDocumentoMm;
  reservaFirmaDigital?: ReservaFirmaDigitalLayout;
}

/** Resultado de la generacion de un documento PDF institucional. */
export interface DocumentoGenerado {
  bytes: Uint8Array;
  paginas: number;
  /** Hash SHA-256 en hexadecimal sobre los bytes definitivos del PDF. */
  sha256: string;
  tamanoBytes: number;
  anchoHoja: number;
  altoHoja: number;
}

export class A4GeneratorService {
  /**
   * Genera un PDF institucional en hoja A4 a partir del contenido de una
   * resolucion y devuelve, ademas del archivo, su hash SHA-256.
   *
   * El hash se calcula sobre los bytes definitivos del PDF y es el valor que la
   * pasarela Refirma transporta en el payload protocolar, de modo que la
   * verificacion de integridad viaja ligada al documento realmente entregado.
   */
  async generar(
    contenido: ContenidoResolucion,
    opciones: OpcionesGeneracion = {},
  ): Promise<DocumentoGenerado> {
    const membrete = opciones.membrete ?? MEMBRETE_POR_DEFECTO;
    const margenes = resolverMargenesPuntos(opciones.margenesMm);

    const documento = await PDFDocument.create();
    documento.setTitle(membrete.numeroDocumento ?? "Resolucion");
    documento.setProducer("SIGD - DocuCore - Generador A4");
    documento.setCreator("SIGD - DocuCore");
    const fechaFijaPdf = new Date("2026-01-01T00:00:00.000Z");
    documento.setCreationDate(fechaFijaPdf);
    documento.setModificationDate(fechaFijaPdf);

    const fuentes = {} as Record<EstiloFuente, PDFFont>;
    for (const [estilo, fuente] of Object.entries(FUENTES_BASE) as [
      EstiloFuente,
      StandardFonts,
    ][]) {
      fuentes[estilo] = await documento.embedFont(fuente);
    }

    let logoIncrustado: PDFImage | null = null;
    if (membrete.logoPngBytes && membrete.logoPngBytes.byteLength > 0) {
      try {
        logoIncrustado = await documento.embedPng(membrete.logoPngBytes);
      } catch {
        logoIncrustado = null;
      }
    }

    let qrIncrustado: PDFImage | null = null;
    if (membrete.verificacionCvd?.qrPngBytes && membrete.verificacionCvd.qrPngBytes.byteLength > 0) {
      try {
        qrIncrustado = await documento.embedPng(membrete.verificacionCvd.qrPngBytes);
      } catch {
        qrIncrustado = null;
      }
    }

    const medir: Medidor = (texto, estilo, cuerpo) =>
      fuentes[estilo].widthOfTextAtSize(texto, cuerpo);

    const firmantesEtiquetas = opciones.reservaFirmaDigital?.firmantesEtiquetas ?? [];
    const tieneEtiquetasFirmantes = firmantesEtiquetas.length > 0;
    const unidades = this.compilar(contenido, opciones, medir, margenes);
    const geometriaCierre = this.calcularGeometriaCierreUltimaPagina(
      margenes,
      Boolean(membrete.verificacionCvd || opciones.reservaFirmaDigital?.incluirBloqueQrCvd),
      Math.max(0, Math.floor(opciones.reservaFirmaDigital?.cantidadFirmantes ?? 0)),
      tieneEtiquetasFirmantes,
    );
    const { paginas, yFinUltimoContenido } = this.componerConReservaUltimaPagina(
      unidades,
      membrete,
      margenes,
      geometriaCierre.yMinContenidoUltimaPagina,
    );

    let yQrBaseFinal: number | undefined;
    let yTopeFirmasFinal: number | undefined;
    if (geometriaCierre.cantidadFirmantes > 0) {
      const yTopeMinimo = geometriaCierre.yFirmaBaseMin + geometriaCierre.altoZonaFirmas;
      const yTopeFirmas = Math.round(
        Math.min(680, Math.max(yTopeMinimo, yFinUltimoContenido - 14)),
      );
      yTopeFirmasFinal = yTopeFirmas;
      const yFondoFirmas = yTopeFirmas - geometriaCierre.altoZonaFirmas;
      void yFondoFirmas;
      void tieneEtiquetasFirmantes;
      // Ancla la banda QR + CVD sobre el pie de página para evitar espacios en blanco inferiores en documentos cortos.
      yQrBaseFinal = geometriaCierre.yQrBase;
      documento.catalog.set(
        PDFName.of("SIGDLayout"),
        PDFString.of(
          `SIGD_SIG_TOP_Y=${yTopeFirmas};SIGD_SIG_MIN_Y=${geometriaCierre.yFirmaBaseMin};SIGD_SIG_COUNT=${geometriaCierre.cantidadFirmantes}`,
        ),
      );
    }

    for (const [indice, paginaCompuesta] of paginas.entries()) {
      const hoja = documento.addPage([A4_PUNTOS.ancho, A4_PUNTOS.alto]);
      if (indice === 0) {
        this.pintarMembrete(hoja, fuentes, membrete, margenes, logoIncrustado);
      } else {
        this.pintarEncabezadoContinuacion(hoja, fuentes, membrete, margenes);
      }
      this.pintarContenido(hoja, fuentes, paginaCompuesta, margenes);
      if (
        indice === paginas.length - 1 &&
        tieneEtiquetasFirmantes &&
        yTopeFirmasFinal !== undefined
      ) {
        this.pintarEtiquetasFirmantesDigitales(
          hoja,
          fuentes,
          firmantesEtiquetas,
          yTopeFirmasFinal,
          Boolean(opciones.reservaFirmaDigital?.mostrarGuiaEspacioFirma),
        );
      }
      if (indice === paginas.length - 1 && membrete.verificacionCvd && qrIncrustado) {
        this.pintarBloqueVerificacionCvd(
          hoja,
          fuentes,
          membrete.verificacionCvd,
          qrIncrustado,
          margenes,
          yQrBaseFinal,
        );
      }
      this.pintarPie(hoja, fuentes, membrete, indice + 1, paginas.length, margenes);
    }

    // Compatibilidad PAdES incremental (ISO 32000-1): tabla xref y trailer clásicos sin xref stream
    // calculados ANTES de obtener el SHA-256 definitivo del PDF preparado para firma.
    const bytes = await documento.save({ useObjectStreams: false });

    return {
      bytes,
      paginas: paginas.length,
      sha256: createHash("sha256").update(Buffer.from(bytes)).digest("hex"),
      tamanoBytes: bytes.byteLength,
      anchoHoja: A4_PUNTOS.ancho,
      altoHoja: A4_PUNTOS.alto,
    };
  }

  // -------------------------------------------------------------------------
  // Compilacion: contenido -> unidades de flujo ya maquetadas
  // -------------------------------------------------------------------------

  private lineasDeTexto(
    tramos: readonly Tramo[],
    parametros: {
      cuerpo?: number;
      interlineado?: number;
      alineacion?: Alineacion;
      sangria?: number;
      sangriaIzquierda?: number;
      color?: RGB;
    },
    medir: Medidor,
    margenes: MargenesResueltosPuntos,
  ): LineaBase[] {
    const cuerpo = parametros.cuerpo ?? CUERPO_POR_DEFECTO;
    const interlineado = parametros.interlineado ?? INTERLINEADO_POR_DEFECTO;
    const alineacion = parametros.alineacion ?? "justificado";
    const sangria = parametros.sangria ?? 0;
    const sangriaIzquierda = parametros.sangriaIzquierda ?? 0;
    const color = parametros.color ?? COLOR_TEXTO;

    const anchoLinea = margenes.anchoUtil - sangriaIzquierda;
    const particion = ajustarLineas(aPalabras(tramos), medir, cuerpo, anchoLinea - sangria);

    return particion.map(({ palabras, saltoExplicito }, indice) => ({
      palabras,
      anchoPalabras: anchoDeLinea(palabras, medir, cuerpo),
      cuerpo,
      interlineado,
      alto: cuerpo * interlineado,
      alineacion,
      justificada:
        alineacion === "justificado" &&
        indice < particion.length - 1 &&
        !saltoExplicito,
      sangriaX: sangriaIzquierda + (indice === 0 ? sangria : 0),
      anchoLinea,
      color,
    }));
  }

  private compilar(
    contenido: ContenidoResolucion,
    opciones: OpcionesGeneracion,
    medir: Medidor,
    margenes: MargenesResueltosPuntos,
  ): UnidadFlujo[] {
    const unidades: UnidadFlujo[] = [];

    // La opcion explicita tiene prioridad; si falta, se toma el titulo declarado
    // en el propio contenido de la resolucion.
    const titulo = opciones.titulo ?? contenido.titulo;
    const subtitulo = opciones.subtitulo ?? contenido.subtitulo;

    if (titulo !== undefined && titulo.length > 0) {
      unidades.push({
        clase: "atomica",
        lineas: this.lineasDeTexto([{ texto: titulo, estilo: "negrita" }], {
          cuerpo: 13,
          alineacion: "centro",
        }, medir, margenes),
        reglasInternas: [],
        espacioAntes: 14,
        espacioDespues: 6,
        conservaConSiguiente: true,
      });
    }

    if (subtitulo !== undefined && subtitulo.length > 0) {
      unidades.push({
        clase: "atomica",
        lineas: this.lineasDeTexto([{ texto: subtitulo, estilo: "normal" }], {
          cuerpo: 10.5,
          alineacion: "centro",
        }, medir, margenes),
        reglasInternas: [],
        espacioAntes: 0,
        espacioDespues: 14,
        conservaConSiguiente: true,
      });
    }

    for (const bloque of contenido.bloques) {
      unidades.push(...this.compilarBloque(bloque, medir, margenes));
    }

    return unidades;
  }

  private compilarBloque(
    bloque: BloqueResolucion,
    medir: Medidor,
    margenes: MargenesResueltosPuntos,
  ): UnidadFlujo[] {
    switch (bloque.tipo) {
      case "parrafo": {
        const tramosBase: Tramo[] =
          bloque.tramos && bloque.tramos.length > 0
            ? bloque.tramos.map((t) => ({
                texto: t.texto,
                estilo: t.estilo ?? bloque.estilo ?? "normal",
                subrayado: t.subrayado,
              }))
            : [{ texto: bloque.texto, estilo: bloque.estilo ?? "normal" }];
        const textoTotal = tramosBase.map((t) => t.texto).join("").trim();
        if (textoTotal.length === 0) {
          return [];
        }
        return [
          {
            clase: "secuencia",
            lineas: this.lineasDeTexto(
              tramosBase,
              {
                cuerpo: bloque.cuerpo,
                interlineado: bloque.interlineado,
                alineacion: bloque.alineacion,
                sangria: bloque.sangria,
                sangriaIzquierda: bloque.sangriaIzquierda,
              },
              medir,
              margenes,
            ),
            espacioAntes: bloque.espacioAntes ?? 0,
            espacioDespues: bloque.espacioDespues ?? 8,
          },
        ];
      }

      case "articulo": {
        return [
          {
            clase: "secuencia",
            lineas: this.lineasDeTexto(
              [
                { texto: `${bloque.numero} `, estilo: "negrita" },
                { texto: bloque.texto, estilo: "normal" },
              ],
              {
                cuerpo: bloque.cuerpo,
                interlineado: bloque.interlineado,
                alineacion: bloque.alineacion,
                sangria: bloque.sangria,
              },
              medir,
              margenes,
            ),
            espacioAntes: bloque.espacioAntes ?? 8,
            espacioDespues: bloque.espacioDespues ?? 8,
          },
        ];
      }

      case "encabezado": {
        const nivel = bloque.nivel ?? 2;
        const { cuerpo, estilo } = ESTILO_ENCABEZADO[nivel];
        return [
          {
            clase: "atomica",
            lineas: this.lineasDeTexto([{ texto: bloque.texto, estilo }], {
              cuerpo,
              alineacion: bloque.alineacion ?? "izquierda",
            }, medir, margenes),
            reglasInternas: [],
            espacioAntes: bloque.espacioAntes ?? 12,
            espacioDespues: bloque.espacioDespues ?? 6,
            conservaConSiguiente: true,
          },
        ];
      }

      case "lista": {
        const cuerpo = bloque.cuerpo ?? CUERPO_POR_DEFECTO;
        const sangria = bloque.sangria ?? 18;
        const sangriaTexto = sangria + 14;
        const unidades: UnidadFlujo[] = [];

        bloque.items.forEach((item, indice) => {
          const marcador =
            bloque.marcador === "numeros"
              ? `${indice + 1}.`
              : "\u2022";

          const lineas = this.lineasDeTexto([{ texto: item, estilo: "normal" }], {
            cuerpo,
            interlineado: bloque.interlineado,
            alineacion: "justificado",
            sangriaIzquierda: sangriaTexto,
          }, medir, margenes);

          if (lineas.length > 0) {
            // El marcador abre la primera linea; el resto mantiene la sangria
            // francesa para que las continuaciones no se confundan con otro item.
            const palabras = [{ texto: marcador, estilo: "normal" as const }, ...lineas[0].palabras];
            lineas[0] = {
              ...lineas[0],
              palabras,
              anchoPalabras: anchoDeLinea(palabras, medir, cuerpo),
              alineacion: "izquierda",
              justificada: false,
              sangriaX: sangria,
              anchoLinea: margenes.anchoUtil,
            };
          }

          unidades.push({
            clase: "secuencia",
            lineas,
            espacioAntes: indice === 0 ? (bloque.espacioAntes ?? 6) : 0,
            espacioDespues: 2,
          });
        });

        unidades.push({
          clase: "atomica",
          lineas: [],
          reglasInternas: [],
          espacioAntes: 0,
          espacioDespues: bloque.espacioDespues ?? 8,
          conservaConSiguiente: false,
        });

        return unidades;
      }

      case "separador": {
        const grosor = bloque.grosor ?? 0.75;
        const espacio = bloque.espacio ?? 8;
        return [
          {
            clase: "atomica",
            lineas: [],
            reglasInternas: [
              {
                desplazamientoY: grosor / 2,
                x1: margenes.izquierdo,
                x2: A4_PUNTOS.ancho - margenes.derecho,
                grosor,
                color: COLOR_REGLA_SUAVE,
              },
            ],
            espacioAntes: espacio,
            espacioDespues: espacio,
            conservaConSiguiente: false,
          },
        ];
      }

      case "tabla":
        return [this.compilarTabla(bloque, medir, margenes)];

      case "firma": {
        const ancho = 200;
        const x = margenes.izquierdo + (margenes.anchoUtil - ancho) / 2;
        const lineasCargo = this.lineasDeTexto(
          [{ texto: bloque.cargo.toUpperCase(), estilo: "normal" }],
          { cuerpo: 10, alineacion: "centro" },
          medir,
          margenes,
        );
        const lineasNombre = this.lineasDeTexto(
          [{ texto: bloque.nombre, estilo: "negrita" }],
          { cuerpo: 11, alineacion: "centro" },
          medir,
          margenes,
        );
        const lineasDocumento = bloque.documento !== undefined
          ? this.lineasDeTexto(
              [{ texto: bloque.documento, estilo: "normal" }],
              { cuerpo: 10, alineacion: "centro" },
              medir,
              margenes,
            )
          : [];
        const lineas = [...lineasCargo, ...lineasNombre, ...lineasDocumento];

        // La linea de firma se dibuja en el blanco entre el cargo y el nombre.
        const desplazamientoFirma = lineasCargo.length > 0 && lineasNombre.length > 0
          ? (desplazamientoLineaBase(lineasCargo[lineasCargo.length - 1].cuerpo, lineasCargo[lineasCargo.length - 1].interlineado)
             + altoDeLineas(lineasCargo)
             + (lineasNombre[0].interlineado - 1) * lineasNombre[0].cuerpo * REPARTO_INTERLINEADO)
            / 2
          : 0;

        return [
          {
            clase: "atomica",
            lineas,
            reglasInternas: [
              {
                desplazamientoY: desplazamientoFirma,
                x1: x,
                x2: x + ancho,
                grosor: 0.75,
                color: COLOR_TEXTO,
              },
            ],
            espacioAntes: bloque.espacioAntes ?? 30,
            espacioDespues: 0,
            conservaConSiguiente: false,
          },
        ];
      }

      default: {
        const noSoportado: never = bloque;
        throw new Error(
          `Bloque de resolucion no soportado: ${JSON.stringify(noSoportado)}`,
        );
      }
    }
  }

  private compilarTabla(
    bloque: Extract<BloqueResolucion, { tipo: "tabla" }>,
    medir: Medidor,
    margenes: MargenesResueltosPuntos,
  ): UnidadTabla {
    const cuerpo = bloque.cuerpo ?? 10;
    const pesos = bloque.anchosRelativos ?? bloque.columnas.map(() => 1);
    const sumaPesos = pesos.reduce((total, peso) => total + Math.max(peso, 0.01), 0);

    let desplazamiento = 0;
    const desplazamientoX: number[] = [];
    for (const peso of pesos) {
      desplazamientoX.push(desplazamiento);
      desplazamiento += (Math.max(peso, 0.01) / sumaPesos) * margenes.anchoUtil;
    }

    const aCeldas = (valores: readonly string[], estilo: EstiloFuente): LineaCelda[] =>
      valores.map((valor, indice) => {
        const anchoCelda = Math.max(
          (Math.max(pesos[indice] ?? 1, 0.01) / sumaPesos) * margenes.anchoUtil - 2 * PADDING_CELDA_X,
          cuerpo,
        );

        const lineas = ajustarLineas(aPalabras([{ texto: valor, estilo }]), medir, cuerpo, anchoCelda).map(
          ({ palabras }) => ({
            palabras,
            anchoPalabras: anchoDeLinea(palabras, medir, cuerpo),
            cuerpo,
            interlineado: 1.25,
            alto: cuerpo * 1.25,
            alineacion: "izquierda" as const,
            justificada: false,
            sangriaX: desplazamientoX[indice] + PADDING_CELDA_X,
            anchoLinea: anchoCelda,
            color: COLOR_TEXTO,
          }),
        );

        const altoTexto = lineas.reduce((total, linea) => total + linea.alto, 0);
        return { lineas, alto: Math.max(altoTexto, cuerpo * 1.25) + 2 * PADDING_CELDA_Y };
      });

    return {
      clase: "tabla",
      encabezado: aCeldas(bloque.columnas, "negrita"),
      filas: bloque.filas.map((fila) => aCeldas(fila, "normal")),
      desplazamientoX,
      espacioAntes: bloque.espacioAntes ?? 10,
      espacioDespues: bloque.espacioDespues ?? 10,
    };
  }

  // -------------------------------------------------------------------------
  // Composicion: unidades de flujo -> hojas con contenido posicionado
  // -------------------------------------------------------------------------

  private calcularGeometriaCierreUltimaPagina(
    margenes: MargenesResueltosPuntos,
    tieneQrCvd: boolean,
    cantidadFirmantes: number,
    tieneEtiquetasFirmantes = false,
  ): {
    cantidadFirmantes: number;
    yQrBase: number;
    yQrTop: number;
    yFirmaBaseMin: number;
    altoZonaFirmas: number;
    yMinContenidoUltimaPagina: number;
  } {
    const limiteBase = margenes.inferior + ALTO_PIE;
    const yPieRegla = margenes.inferior + 26;
    const yQrBase = Math.max(margenes.inferior + 31, 102);
    const yQrTop = tieneQrCvd ? yQrBase + 49 : yPieRegla;
    const yFirmaBaseMin = tieneEtiquetasFirmantes
      ? Math.max(196, Math.ceil(yQrTop + 42))
      : Math.max(164, Math.ceil(yQrTop + 12));
    const filasFirmas = cantidadFirmantes > 0 ? Math.ceil(cantidadFirmantes / 2) : 0;
    const altoZonaFirmas =
      filasFirmas > 0
        ? filasFirmas * 70 + (filasFirmas - 1) * (tieneEtiquetasFirmantes ? 42 : 10)
        : 0;

    const yMinContenidoUltimaPagina = Math.max(
      limiteBase,
      tieneQrCvd ? Math.ceil(yQrTop + 12) : 0,
      altoZonaFirmas > 0 ? yFirmaBaseMin + altoZonaFirmas + 14 : 0,
    );

    return {
      cantidadFirmantes,
      yQrBase,
      yQrTop,
      yFirmaBaseMin,
      altoZonaFirmas,
      yMinContenidoUltimaPagina,
    };
  }

  private yInferiorDePagina(pagina: PaginaCompuesta, fallback: number): number {
    let yMin = Number.POSITIVE_INFINITY;
    for (const linea of pagina.lineas) {
      const desc = linea.y - linea.cuerpo * 0.28;
      if (desc < yMin) yMin = desc;
    }
    for (const regla of pagina.reglas) {
      const inf = regla.y - regla.grosor;
      if (inf < yMin) yMin = inf;
    }
    return Number.isFinite(yMin) ? yMin : fallback;
  }

  /**
   * Composición en dos pasadas que garantiza que la última página preserve íntegra
   * la zona reservada para firmas digitales PAdES, bloque QR/CVD y pie institucional,
   * sin recortar texto, sin invadir contenido y evitando páginas finales casi vacías.
   */
  private componerConReservaUltimaPagina(
    unidades: readonly UnidadFlujo[],
    membrete: MembreteInstitucional,
    margenes: MargenesResueltosPuntos,
    yMinContenidoUltimaPagina: number,
  ): { paginas: PaginaCompuesta[]; yFinUltimoContenido: number } {
    const limiteBase = margenes.inferior + ALTO_PIE;
    const comp1 = this.componer(unidades, membrete, margenes);
    const pags1 = comp1.finalizar();
    const yFin1 = this.yInferiorDePagina(pags1[pags1.length - 1], comp1.cursor());

    if (yMinContenidoUltimaPagina <= limiteBase || yFin1 >= yMinContenidoUltimaPagina) {
      return { paginas: pags1, yFinUltimoContenido: yFin1 };
    }

    // Pasada 2: reservar el espacio inferior desde la página que desbordó la zona de cierre,
    // manteniendo las páginas intermedias previas a capacidad completa.
    let indiceRestringido = pags1.length - 1;
    let holguraAntiHuerfana = 0;
    let mejoresPaginas = pags1;
    let mejorYFin = yFin1;

    for (let intento = 0; intento < 3; intento += 1) {
      const idxFijo = indiceRestringido;
      const extra = holguraAntiHuerfana;
      const comp = this.componer(unidades, membrete, margenes, (hojaIdx) => {
        if (hojaIdx < idxFijo) return limiteBase;
        if (hojaIdx === idxFijo) return yMinContenidoUltimaPagina + extra;
        return yMinContenidoUltimaPagina;
      });
      const pags = comp.finalizar();
      const ultima = pags[pags.length - 1];
      const yFin = this.yInferiorDePagina(ultima, comp.cursor());
      mejoresPaginas = pags;
      mejorYFin = yFin;

      if (yFin < yMinContenidoUltimaPagina) {
        // Si la nueva última página aún excede el piso reservado, ampliar restricción a ella también
        indiceRestringido = pags.length - 1;
        holguraAntiHuerfana = 0;
        continue;
      }

      // Evitar página final casi vacía trasladando párrafos finales junto con la despedida y firmas
      const penultima = pags.length >= 2 ? pags[pags.length - 2] : null;
      if (
        intento === 0 &&
        extra === 0 &&
        pags.length > pags1.length &&
        ultima.lineas.length > 0 &&
        ultima.lineas.length <= 3 &&
        penultima &&
        penultima.lineas.length >= 7
      ) {
        holguraAntiHuerfana = 58;
        continue;
      }
      break;
    }

    return { paginas: mejoresPaginas, yFinUltimoContenido: mejorYFin };
  }

  private componer(
    unidades: readonly UnidadFlujo[],
    membrete: MembreteInstitucional,
    margenes: MargenesResueltosPuntos,
    limitePorHoja?: (indiceHoja: number) => number,
  ): Compositor {
    const compositor = new Compositor(
      this.altoMembrete(membrete),
      ALTO_ENCABEZADO_CONTINUACION,
      ALTO_PIE,
      margenes,
      limitePorHoja,
    );
    compositor.iniciar();

    for (let indice = 0; indice < unidades.length; indice += 1) {
      const unidad = unidades[indice];
      const siguiente = unidades[indice + 1];

      switch (unidad.clase) {
        case "atomica":
          this.colocarAtomica(compositor, unidad, siguiente);
          break;
        case "secuencia":
          this.colocarSecuencia(compositor, unidad);
          break;
        case "tabla":
          this.colocarTabla(compositor, unidad, margenes);
          break;
      }
    }

    return compositor;
  }

  /** Alto que un bloque ocupa completo, sin contar margenes externos. */
  private altoDe(unidad: UnidadFlujo): number {
    if (unidad.clase === "tabla") {
      const encabezado = this.altoFila(unidad.encabezado);
      const filas = unidad.filas.reduce((total, fila) => total + this.altoFila(fila), 0);
      return encabezado + filas;
    }

    const texto = unidad.lineas.reduce((total, linea) => total + linea.alto, 0);
    const reglas = unidad.clase === "atomica"
      ? Math.max(0, ...unidad.reglasInternas.map((r) => r.desplazamientoY + r.grosor / 2))
      : 0;

    return Math.max(texto, reglas);
  }

  /** Alto minimo que un bloque debe reservar para no quedar huerfano. */
  private altoMinimoDe(unidad: UnidadFlujo): number {
    if (unidad.clase === "tabla") {
      const primera = unidad.filas[0];
      return (
        this.altoFila(unidad.encabezado) + (primera !== undefined ? this.altoFila(primera) : 0)
      );
    }

    if (unidad.clase === "atomica") {
      return this.altoDe(unidad);
    }

    let total = 0;
    for (let i = 0; i < Math.min(MIN_LINEAS_COMPANERAS, unidad.lineas.length); i += 1) {
      total += unidad.lineas[i].alto;
    }
    return total;
  }

  private altoFila(celdas: readonly LineaCelda[]): number {
    return celdas.reduce((maximo, celda) => Math.max(maximo, celda.alto), 0);
  }

  private colocarAtomica(
    compositor: Compositor,
    unidad: UnidadAtomica,
    siguiente: UnidadFlujo | undefined,
  ): void {
    const alto = this.altoDe(unidad);

    // Conservar el titulo junto al parrafo que introduce: si no alcanzan las
    // lineas companeras, el titulo pasa integro a la hoja siguiente.
    const reserva =
      unidad.conservaConSiguiente && siguiente !== undefined
        ? this.altoMinimoDe(siguiente)
        : 0;

    compositor.reservar(
      compositor.espacioAntesDe(unidad.espacioAntes) + alto + reserva,
    );

    compositor.consumir(compositor.espacioAntesDe(unidad.espacioAntes));

    const yBloque = compositor.cursor();
    for (const regla of unidad.reglasInternas) {
      compositor.colocarRegla({
        x1: regla.x1,
        x2: regla.x2,
        y: yBloque - regla.desplazamientoY,
        grosor: regla.grosor,
        color: regla.color,
      });
    }

    for (const linea of unidad.lineas) {
      compositor.colocarLinea(linea);
    }

    compositor.consumir(unidad.espacioDespues);
  }

  private colocarSecuencia(compositor: Compositor, unidad: UnidadSecuencia): void {
    if (unidad.lineas.length === 0) {
      compositor.consumir(
        compositor.espacioAntesDe(unidad.espacioAntes) + unidad.espacioDespues,
      );
      return;
    }

    compositor.consumir(compositor.espacioAntesDe(unidad.espacioAntes));

    const total = unidad.lineas.length;
    let indice = 0;
    let corteForzado = false;

    while (indice < total) {
      const restantes = total - indice;
      const alto = unidad.lineas[indice].alto;

      let caben = compositor.lineasQueCaben(alto);

      // Corte de pagina antes de dejar una linea huerfana al final de la hoja.
      if (
        compositor.tieneContenido() &&
        !corteForzado &&
        caben < Math.min(MIN_LINEAS_ANTI_VIUDA, restantes) &&
        caben < restantes
      ) {
        compositor.nuevaHoja();
        caben = compositor.lineasQueCaben(alto);
      }

      if (caben <= 0 && compositor.tieneContenido()) {
        compositor.nuevaHoja();
        caben = compositor.lineasQueCaben(alto);
      }

      let aColocar = Math.min(caben, restantes);

      // No dejar una unica linea viuda en la hoja siguiente.
      if (restantes - aColocar === 1 && aColocar >= MIN_LINEAS_ANTI_VIUDA) {
        aColocar -= 1;
      }

      if (aColocar <= 0) {
        aColocar = 1;
      }

      for (let i = 0; i < aColocar && indice < total; i += 1) {
        compositor.colocarLinea(unidad.lineas[indice]);
        indice += 1;
      }

      corteForzado = false;

      if (indice < total) {
        compositor.nuevaHoja();
        corteForzado = true;
      }
    }

    compositor.consumir(unidad.espacioDespues);
  }

  private colocarTabla(
    compositor: Compositor,
    unidad: UnidadTabla,
    margenes: MargenesResueltosPuntos,
  ): void {
    compositor.consumir(compositor.espacioAntesDe(unidad.espacioAntes));

    const xIzq = margenes.izquierdo;
    const xDer = A4_PUNTOS.ancho - margenes.derecho;
    const altoEncabezado = this.altoFila(unidad.encabezado);

    const dibujarCeldasFila = (celdas: readonly LineaCelda[], altoFilaActual: number): void => {
      const yInicio = compositor.cursor();
      for (const celda of celdas) {
        let yCelda = yInicio - PADDING_CELDA_Y;
        for (const linea of celda.lineas) {
          compositor.colocarLineaEn(linea, yCelda);
          yCelda -= linea.alto;
        }
      }
      compositor.consumir(altoFilaActual);
    };

    const dibujarEncabezado = (): void => {
      const ySuperior = compositor.cursor();
      compositor.colocarRectangulo({
        x: xIzq,
        y: ySuperior - altoEncabezado,
        width: xDer - xIzq,
        height: altoEncabezado,
        color: rgb(0.94, 0.95, 0.96),
      });
      compositor.colocarRegla({
        x1: xIzq,
        x2: xDer,
        y: ySuperior,
        grosor: 0.9,
        color: COLOR_REGLA,
      });

      dibujarCeldasFila(unidad.encabezado, altoEncabezado);

      compositor.colocarRegla({
        x1: xIzq,
        x2: xDer,
        y: compositor.cursor(),
        grosor: 0.7,
        color: COLOR_REGLA,
      });
    };

    const dibujarFila = (celdas: readonly LineaCelda[], ultima: boolean): void => {
      const alto = this.altoFila(celdas);
      dibujarCeldasFila(celdas, alto);
      compositor.colocarRegla({
        x1: xIzq,
        x2: xDer,
        y: compositor.cursor(),
        grosor: ultima ? 1 : 0.35,
        color: ultima ? COLOR_REGLA : COLOR_REGLA_SUAVE,
      });
    };

    let necesitaEncabezado = true;
    let corteForzado = false;
    let indice = 0;

    while (indice < unidad.filas.length) {
      if (necesitaEncabezado) {
        const primeraFila = this.altoFila(unidad.filas[indice]);
        compositor.reservar(altoEncabezado + primeraFila);
        dibujarEncabezado();
        necesitaEncabezado = false;
      }

      const celdas = unidad.filas[indice];
      const alto = this.altoFila(celdas);

      if (
        compositor.espacioDisponible() < alto &&
        compositor.tieneContenido() &&
        !corteForzado
      ) {
        compositor.nuevaHoja();
        necesitaEncabezado = true;
        corteForzado = true;
        continue;
      }

      dibujarFila(celdas, indice === unidad.filas.length - 1);
      indice += 1;
      corteForzado = false;
    }

    compositor.consumir(unidad.espacioDespues);
  }

  // -------------------------------------------------------------------------
  // Pintado
  // -------------------------------------------------------------------------

  private altoMembrete(membrete: MembreteInstitucional): number {
    const usarCentrado =
      Boolean(membrete.logoPngBytes && membrete.logoPngBytes.byteLength > 0) &&
      membrete.estiloEncabezado !== "ESTANDAR";
    if (usarCentrado) {
      let alto = 74;
      if (membrete.tipoDocumento !== undefined) {
        alto += 18;
      }
      if (membrete.numeroDocumento !== undefined) {
        alto += 16;
      }
      return alto;
    }
    let alto = membrete.logoPngBytes ? 62 : 52;
    if (membrete.tipoDocumento !== undefined) {
      alto += 20;
    }
    if (membrete.numeroDocumento !== undefined) {
      alto += 16;
    }
    return alto;
  }

  private pintarMembrete(
    hoja: PDFPage,
    fuentes: Record<EstiloFuente, PDFFont>,
    membrete: MembreteInstitucional,
    margenes: MargenesResueltosPuntos,
    logoIncrustado: PDFImage | null,
  ): void {
    const xIzq = margenes.izquierdo;
    const xDer = A4_PUNTOS.ancho - margenes.derecho;
    let y = A4_PUNTOS.alto - margenes.superior;
    const usarCentrado = Boolean(logoIncrustado) && membrete.estiloEncabezado !== "ESTANDAR";

    const centrarEnZona = (
      texto: string,
      estilo: EstiloFuente,
      cuerpoInicial: number,
      color: RGB,
      zonaIzq: number,
      zonaAncho: number,
      factorSalto = 1.32,
    ): void => {
      let cuerpo = cuerpoInicial;
      let ancho = fuentes[estilo].widthOfTextAtSize(texto, cuerpo);
      while (ancho > zonaAncho && cuerpo > 6.8) {
        cuerpo -= 0.35;
        ancho = fuentes[estilo].widthOfTextAtSize(texto, cuerpo);
      }
      hoja.drawText(texto, {
        x: zonaIzq + Math.max(0, (zonaAncho - ancho) / 2),
        y,
        size: cuerpo,
        font: fuentes[estilo],
        color,
      });
      y -= cuerpo * factorSalto;
    };

    if (usarCentrado && logoIncrustado) {
      // Encabezado institucional horizontal centrado:
      // Insignia original del IESTP «Suiza» a la izquierda, alineada verticalmente con el nombre
      // institucional y datos secundarios, con el conjunto centrado en el ancho útil de la página.
      const dims = logoIncrustado.scale(1);
      const altoLogo = 48;
      const escala = altoLogo / Math.max(dims.height, 1);
      const anchoLogo = dims.width * escala;
      const separacionLogoTexto = 12;
      const maxAnchoTexto = Math.max(160, margenes.anchoUtil - anchoLogo - separacionLogoTexto);

      const subAcad =
        membrete.subtituloAcademico ??
        (membrete.esModoDemoDnie ? "Demostración académica — Sin validez institucional oficial" : undefined);

      const lineasCabeceraRaw: Array<{
        texto: string;
        estilo: EstiloFuente;
        cuerpoInicial: number;
        color: RGB;
        factorSalto: number;
      }> = [
        {
          texto: membrete.institucion,
          estilo: "negrita",
          cuerpoInicial: 10.6,
          color: COLOR_TEXTO,
          factorSalto: 1.32,
        },
        ...(membrete.unidad !== undefined
          ? [{
              texto: membrete.unidad,
              estilo: "normal" as EstiloFuente,
              cuerpoInicial: 8.8,
              color: COLOR_TEXTO,
              factorSalto: 1.28,
            }]
          : []),
        ...(membrete.direccion !== undefined
          ? [{
              texto: membrete.direccion,
              estilo: "normal" as EstiloFuente,
              cuerpoInicial: 7.9,
              color: COLOR_SECUNDARIO,
              factorSalto: 1.28,
            }]
          : []),
        ...(subAcad
          ? [{
              texto: subAcad,
              estilo: "cursiva" as EstiloFuente,
              cuerpoInicial: 7.5,
              color: COLOR_SECUNDARIO,
              factorSalto: 1.22,
            }]
          : []),
      ];

      const lineasAjustadas = lineasCabeceraRaw.map((l) => {
        let cuerpo = l.cuerpoInicial;
        let ancho = fuentes[l.estilo].widthOfTextAtSize(l.texto, cuerpo);
        while (ancho > maxAnchoTexto && cuerpo > 6.8) {
          cuerpo -= 0.3;
          ancho = fuentes[l.estilo].widthOfTextAtSize(l.texto, cuerpo);
        }
        return { ...l, cuerpo, ancho, paso: cuerpo * l.factorSalto };
      });

      const anchoBloqueTexto = Math.max(...lineasAjustadas.map((l) => l.ancho), 120);
      const anchoConjunto = anchoLogo + separacionLogoTexto + anchoBloqueTexto;
      const xConjunto = xIzq + Math.max(0, (margenes.anchoUtil - anchoConjunto) / 2);
      const xLogo = xConjunto;
      const xTextoBloque = xConjunto + anchoLogo + separacionLogoTexto;

      const altoTextoVisual =
        lineasAjustadas.reduce((acc, l, idx) => acc + (idx < lineasAjustadas.length - 1 ? l.paso : l.cuerpo * 0.9), 0);
      const altoBloque = Math.max(altoLogo, altoTextoVisual);
      const yTopBloque = A4_PUNTOS.alto - margenes.superior + 8;
      const yCentroBloque = yTopBloque - altoBloque / 2;
      const yLogoBase = yCentroBloque - altoLogo / 2;

      hoja.drawImage(logoIncrustado, {
        x: xLogo,
        y: yLogoBase,
        width: anchoLogo,
        height: altoLogo,
      });

      let yTexto = yCentroBloque + altoTextoVisual / 2 - lineasAjustadas[0].cuerpo * 0.78;
      for (const l of lineasAjustadas) {
        hoja.drawText(l.texto, {
          x: xTextoBloque + Math.max(0, (anchoBloqueTexto - l.ancho) / 2),
          y: yTexto,
          size: l.cuerpo,
          font: fuentes[l.estilo],
          color: l.color,
        });
        yTexto -= l.paso;
      }

      y = yTopBloque - altoBloque - 10;
      this.regla(hoja, xIzq, xDer, y, 1.1, COLOR_REGLA);
      this.regla(hoja, xIzq, xDer, y - 2.6, 0.4, COLOR_REGLA_SUAVE);
      y -= 24;
    } else {
      let anchoBloqueLogo = 0;
      if (logoIncrustado) {
        const dims = logoIncrustado.scale(1);
        const altoObjetivo = 42;
        const escala = altoObjetivo / Math.max(dims.height, 1);
        const anchoLogo = dims.width * escala;
        const altoLogo = dims.height * escala;
        hoja.drawImage(logoIncrustado, {
          x: xIzq,
          y: y - altoLogo + 8,
          width: anchoLogo,
          height: altoLogo,
        });
        anchoBloqueLogo = anchoLogo + 10;
      }

      const xTextoIzq = xIzq + anchoBloqueLogo;
      const anchoTextoDisponible = Math.max(120, xDer - xTextoIzq);

      centrarEnZona(membrete.institucion, "negrita", 10.5, COLOR_TEXTO, xTextoIzq, anchoTextoDisponible);
      if (membrete.unidad !== undefined) {
        centrarEnZona(membrete.unidad, "normal", 9, COLOR_TEXTO, xTextoIzq, anchoTextoDisponible);
      }
      if (membrete.direccion !== undefined) {
        centrarEnZona(membrete.direccion, "normal", 8, COLOR_SECUNDARIO, xTextoIzq, anchoTextoDisponible);
      }

      const yMinBajoLogo = A4_PUNTOS.alto - margenes.superior - (logoIncrustado ? 38 : 34);
      y = Math.min(y - 4, yMinBajoLogo);

      this.regla(hoja, xIzq, xDer, y, 1.2, COLOR_REGLA);
      this.regla(hoja, xIzq, xDer, y - 2.8, 0.45, COLOR_REGLA);
      y -= 17;
    }

    if (membrete.tipoDocumento !== undefined) {
      centrarEnZona(membrete.tipoDocumento, "negrita", 12.2, COLOR_TEXTO, xIzq, margenes.anchoUtil, 1.32);
    }
    if (membrete.numeroDocumento !== undefined) {
      centrarEnZona(membrete.numeroDocumento, "negrita", 9.8, COLOR_TEXTO, xIzq, margenes.anchoUtil, 1.25);
    }
  }

  /**
   * Pinta las líneas de firma e identificación de cargos institucionales directamente debajo
   * de las coordenadas exactas donde SIGD Signer estampa cada firma digital PAdES
   * (Columna 0 izquierda: x=38..294, Columna 1 derecha: x=302..558, altura 70 pt).
   */
  private pintarEtiquetasFirmantesDigitales(
    hoja: PDFPage,
    fuentes: Record<EstiloFuente, PDFFont>,
    firmantes: readonly EtiquetaFirmanteDigitalLayout[],
    yTopeFirmas: number,
    mostrarGuia: boolean,
  ): void {
    const stampW = 256;
    const stampH = 70;
    const ordenados = [...firmantes].sort((a, b) => a.orden - b.orden);

    const centrarEnColumna = (
      texto: string,
      estilo: EstiloFuente,
      cuerpoInicial: number,
      color: RGB,
      xInicio: number,
      anchoCol: number,
      yBase: number,
    ): void => {
      let cuerpo = cuerpoInicial;
      let ancho = fuentes[estilo].widthOfTextAtSize(texto, cuerpo);
      while (ancho > anchoCol - 8 && cuerpo > 6.2) {
        cuerpo -= 0.25;
        ancho = fuentes[estilo].widthOfTextAtSize(texto, cuerpo);
      }
      hoja.drawText(texto, {
        x: xInicio + Math.max(0, (anchoCol - ancho) / 2),
        y: yBase,
        size: cuerpo,
        font: fuentes[estilo],
        color,
      });
    };

    ordenados.forEach((f, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const rx1 = col === 0 ? 38 : 302;
      const ry2 = yTopeFirmas - row * (stampH + 42);
      const ry1 = ry2 - stampH;

      // Guía sutil únicamente cuando se genera vista previa sin firma o recuadro limpio de referencia
      if (mostrarGuia) {
        hoja.drawRectangle({
          x: rx1,
          y: ry1,
          width: stampW,
          height: stampH,
          borderColor: rgb(0.78, 0.8, 0.84),
          borderWidth: 0.6,
          color: rgb(0.985, 0.987, 0.99),
        });
        centrarEnColumna(
          `Espacio reservado — Firma digital DNIe (Orden ${f.orden})`,
          "cursiva",
          7.0,
          rgb(0.5, 0.53, 0.58),
          rx1,
          stampW,
          ry1 + stampH / 2 - 2,
        );
      }

      // Línea horizontal sobria de firma directamente debajo del sello digital (sin invadir ry1..ry2)
      this.regla(hoja, rx1 + 12, rx1 + stampW - 12, ry1 - 4, 0.75, COLOR_REGLA);

      centrarEnColumna(f.cargo, "negrita", 8.2, COLOR_TEXTO, rx1, stampW, ry1 - 13.5);
      if (f.subtitulo) {
        centrarEnColumna(f.subtitulo, "normal", 7.4, COLOR_TEXTO, rx1, stampW, ry1 - 22.5);
      }
      if (f.motivo) {
        centrarEnColumna(
          `Orden ${f.orden} · Motivo: ${f.motivo}`,
          "cursiva",
          6.7,
          COLOR_SECUNDARIO,
          rx1,
          stampW,
          f.subtitulo ? ry1 - 31 : ry1 - 22.5,
        );
      }
    });
  }

  private pintarEncabezadoContinuacion(
    hoja: PDFPage,
    fuentes: Record<EstiloFuente, PDFFont>,
    membrete: MembreteInstitucional,
    margenes: MargenesResueltosPuntos,
  ): void {
    const xIzq = margenes.izquierdo;
    const xDer = A4_PUNTOS.ancho - margenes.derecho;
    const texto = membrete.sigla ?? membrete.institucion;
    let cuerpo = 8.5;
    let ancho = fuentes["normal"].widthOfTextAtSize(texto, cuerpo);
    while (ancho > margenes.anchoUtil && cuerpo > 6.8) {
      cuerpo -= 0.4;
      ancho = fuentes["normal"].widthOfTextAtSize(texto, cuerpo);
    }
    const y = A4_PUNTOS.alto - margenes.superior - 10;

    hoja.drawText(texto, {
      x: xIzq + Math.max(0, (margenes.anchoUtil - ancho) / 2),
      y,
      size: cuerpo,
      font: fuentes["normal"],
      color: COLOR_SECUNDARIO,
    });

    this.regla(hoja, xIzq, xDer, y - 8, 0.4, COLOR_REGLA_SUAVE);
  }

  private pintarContenido(
    hoja: PDFPage,
    fuentes: Record<EstiloFuente, PDFFont>,
    pagina: PaginaCompuesta,
    margenes: MargenesResueltosPuntos,
  ): void {
    for (const rect of pagina.rectangulos) {
      hoja.drawRectangle({
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        color: rect.color,
      });
    }

    for (const linea of pagina.lineas) {
      this.pintarLinea(hoja, fuentes, linea, margenes);
    }

    for (const regla of pagina.reglas) {
      this.regla(hoja, regla.x1, regla.x2, regla.y, regla.grosor, regla.color);
    }
  }

  private pintarLinea(
    hoja: PDFPage,
    fuentes: Record<EstiloFuente, PDFFont>,
    linea: LineaColocada,
    margenes: MargenesResueltosPuntos,
  ): void {
    if (linea.palabras.length === 0) {
      return;
    }

    const holgura = linea.anchoLinea - linea.anchoPalabras;
    const x = margenes.izquierdo + linea.sangriaX;
    const tieneSubrayado = linea.palabras.some((p) => p.subrayado);

    const dibujarSubrayado = (xInicio: number, anchoTexto: number): void => {
      this.regla(hoja, xInicio, xInicio + anchoTexto, linea.y - 1.5, 0.6, linea.color);
    };

    if (linea.justificada && linea.palabras.length > 1 && holgura >= 0) {
      const anchoSoloPalabras = linea.palabras.reduce(
        (acc, p) => acc + fuentes[p.estilo].widthOfTextAtSize(p.texto, linea.cuerpo),
        0,
      );
      const espacioDisponible = Math.max(0, linea.anchoLinea - anchoSoloPalabras);
      const hueco = espacioDisponible / (linea.palabras.length - 1);
      let cursor = x;
      const ultima = linea.palabras.length - 1;
      for (const [indice, palabra] of linea.palabras.entries()) {
        const fuente = fuentes[palabra.estilo];
        const anchoPalabra = fuente.widthOfTextAtSize(palabra.texto, linea.cuerpo);
        hoja.drawText(palabra.texto, {
          x: cursor,
          y: linea.y,
          size: linea.cuerpo,
          font: fuente,
          color: linea.color,
        });
        if (palabra.subrayado) {
          dibujarSubrayado(cursor, anchoPalabra);
          if (indice !== ultima && linea.palabras[indice + 1]?.subrayado) {
            dibujarSubrayado(cursor + anchoPalabra, hueco);
          }
        }
        cursor += anchoPalabra + hueco;
      }
      return;
    }

    let cursor = x;
    if (linea.alineacion === "centro") {
      cursor += holgura / 2;
    } else if (linea.alineacion === "derecha") {
      cursor += holgura;
    }

    const estiloUnico =
      !tieneSubrayado &&
      linea.palabras.every((palabra) => palabra.estilo === linea.palabras[0].estilo);

    if (estiloUnico) {
      hoja.drawText(
        linea.palabras.map((palabra) => palabra.texto).join(" "),
        {
          x: cursor,
          y: linea.y,
          size: linea.cuerpo,
          font: fuentes[linea.palabras[0].estilo],
          color: linea.color,
        },
      );
      return;
    }

    const ultima = linea.palabras.length - 1;
    for (const [indice, palabra] of linea.palabras.entries()) {
      const fuente = fuentes[palabra.estilo];
      const anchoPalabra = fuente.widthOfTextAtSize(palabra.texto, linea.cuerpo);
      hoja.drawText(palabra.texto, {
        x: cursor,
        y: linea.y,
        size: linea.cuerpo,
        font: fuente,
        color: linea.color,
      });
      if (palabra.subrayado) {
        dibujarSubrayado(cursor, anchoPalabra);
      }
      cursor += anchoPalabra;
      if (indice !== ultima) {
        const anchoEspacio = fuente.widthOfTextAtSize(" ", linea.cuerpo);
        if (palabra.subrayado && linea.palabras[indice + 1]?.subrayado) {
          dibujarSubrayado(cursor, anchoEspacio);
        }
        cursor += anchoEspacio;
      }
    }
  }

  /**
   * Pinta el bloque compacto de verificación QR + CVD en la última página,
   * estrictamente encima de la regla del pie de página (y = 102..152 pt) y
   * debajo de la zona reservada para firmas digitales (ry1 >= 164 pt).
   */
  private pintarBloqueVerificacionCvd(
    hoja: PDFPage,
    fuentes: Record<EstiloFuente, PDFFont>,
    verif: { cvd: string; urlPublica: string },
    qrImg: PDFImage,
    margenes: MargenesResueltosPuntos,
    yBasePersonalizado?: number,
  ): void {
    const xIzq = Math.min(margenes.izquierdo, 42);
    const xDer = Math.max(A4_PUNTOS.ancho - margenes.derecho, A4_PUNTOS.ancho - 42);
    const yBaseMin = Math.max(margenes.inferior + 31, 102);
    const yBase = yBasePersonalizado !== undefined ? Math.max(yBaseMin, yBasePersonalizado) : yBaseMin;
    const qrSize = 44;

    // Línea superior sutil que separa la banda de verificación de la zona de firmas
    this.regla(hoja, xIzq, xDer, yBase + qrSize + 5, 0.45, COLOR_REGLA_SUAVE);

    hoja.drawImage(qrImg, {
      x: xIzq,
      y: yBase,
      width: qrSize,
      height: qrSize,
    });

    const xTexto = xIzq + qrSize + 10;
    const maxAnchoTexto = Math.max(180, xDer - xTexto);

    const ajustarTexto = (txt: string, estilo: EstiloFuente, tam: number): string => {
      if (fuentes[estilo].widthOfTextAtSize(txt, tam) <= maxAnchoTexto) return txt;
      let out = txt;
      while (out.length > 16 && fuentes[estilo].widthOfTextAtSize(`${out}...`, tam) > maxAnchoTexto) {
        out = out.slice(0, -1);
      }
      return `${out}...`;
    };

    hoja.drawText('VERIFICACIÓN DIGITAL DE DOCUMENTO (CVD)', {
      x: xTexto,
      y: yBase + 35,
      size: 7.4,
      font: fuentes['negrita'],
      color: COLOR_TEXTO,
    });

    hoja.drawText(ajustarTexto(`Código de Verificación Digital (CVD): ${verif.cvd}`, 'negrita', 7.3), {
      x: xTexto,
      y: yBase + 24,
      size: 7.3,
      font: fuentes['negrita'],
      color: COLOR_TEXTO,
    });

    hoja.drawText('Escanee el código QR o ingrese el CVD en el portal público de verificación:', {
      x: xTexto,
      y: yBase + 13.5,
      size: 6.8,
      font: fuentes['normal'],
      color: COLOR_SECUNDARIO,
    });

    hoja.drawText(ajustarTexto(verif.urlPublica, 'normal', 6.8), {
      x: xTexto,
      y: yBase + 3.5,
      size: 6.8,
      font: fuentes['normal'],
      color: COLOR_TEXTO,
    });
  }

  private pintarPie(
    hoja: PDFPage,
    fuentes: Record<EstiloFuente, PDFFont>,
    membrete: MembreteInstitucional,
    pagina: number,
    total: number,
    margenes: MargenesResueltosPuntos,
  ): void {
    const xIzq = margenes.izquierdo;
    const xDer = A4_PUNTOS.ancho - margenes.derecho;
    const y = margenes.inferior + 14;

    this.regla(hoja, xIzq, xDer, y + 12, 0.4, COLOR_REGLA_SUAVE);

    const textoDerecha = `Página ${pagina} de ${total}`;
    const anchoDerecha = fuentes["negrita"].widthOfTextAtSize(textoDerecha, 8);
    hoja.drawText(textoDerecha, {
      x: xDer - anchoDerecha,
      y,
      size: 8,
      font: fuentes["negrita"],
      color: COLOR_SECUNDARIO,
    });

    const maxAnchoIzq = Math.max(80, margenes.anchoUtil - anchoDerecha - 14);
    let izquierda = membrete.correlativo ?? membrete.sigla ?? membrete.institucion;
    let tamIzq = 7.8;
    while (fuentes["normal"].widthOfTextAtSize(izquierda, tamIzq) > maxAnchoIzq && tamIzq > 6.4) {
      tamIzq -= 0.3;
    }
    if (fuentes["normal"].widthOfTextAtSize(izquierda, tamIzq) > maxAnchoIzq) {
      while (izquierda.length > 10 && fuentes["normal"].widthOfTextAtSize(`${izquierda}...`, tamIzq) > maxAnchoIzq) {
        izquierda = izquierda.slice(0, -1);
      }
      izquierda = `${izquierda}...`;
    }
    hoja.drawText(izquierda, {
      x: xIzq,
      y,
      size: tamIzq,
      font: fuentes["normal"],
      color: COLOR_SECUNDARIO,
    });

    const notaPie =
      membrete.pieNota ??
      (membrete.esModoDemoDnie
        ? "Documento de demostración académica — Sin validez institucional oficial"
        : undefined);
    if (notaPie) {
      let nota = notaPie;
      const tamNota = 6.9;
      if (fuentes["cursiva"].widthOfTextAtSize(nota, tamNota) > margenes.anchoUtil) {
        while (nota.length > 12 && fuentes["cursiva"].widthOfTextAtSize(`${nota}...`, tamNota) > margenes.anchoUtil) {
          nota = nota.slice(0, -1);
        }
        nota = `${nota}...`;
      }
      hoja.drawText(nota, {
        x: xIzq,
        y: y - 9.5,
        size: tamNota,
        font: fuentes["cursiva"],
        color: COLOR_SECUNDARIO,
      });
    }
  }

  private regla(
    hoja: PDFPage,
    x1: number,
    x2: number,
    y: number,
    grosor: number,
    color: RGB,
  ): void {
    hoja.drawLine({
      start: { x: x1, y },
      end: { x: x2, y },
      thickness: grosor,
      color,
    });
  }
}

export const a4GeneratorService = new A4GeneratorService();

export default a4GeneratorService;
