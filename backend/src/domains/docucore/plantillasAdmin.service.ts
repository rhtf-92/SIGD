import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/domain/errors/index.js';
import {
  listarPlantillasDocumentales,
  obtenerPlantillaDocumental,
  type CampoPlantillaDocumental,
  type PlantillaDocumentalDefinicion,
} from './plantillasCatalogo.js';
import { detectarEsquemaM42, exigirMigracion42Aplicada, generarVistaPreviaDocumentoPdf } from './documentosEditor.service.js';

type Conexion = Pool | PoolClient;

export type EstadoVersionPlantilla = 'BORRADOR_PROPUESTA' | 'VIGENTE_TECNICA_DEMO' | 'HISTORICA' | 'DESCARTADA';

export interface VersionPlantillaDTO {
  version: number;
  estado: EstadoVersionPlantilla;
  oficial: false;
  estadoAprobacion: 'BORRADOR_TECNICO_PENDIENTE_APROBACION';
  nombre: string;
  descripcion: string;
  patronNomenclatura: string;
  prefijoSerie: string;
  encabezadoPrincipal: string;
  subtitulo: string;
  pieNota: string;
  campos: CampoPlantillaDocumental[];
  motivoCambio: string;
  creadoPor: string | null;
  creadoEn: string;
  activadoEn: string | null;
}

export interface PlantillaVersionadaDTO {
  codigo: string;
  nombre: string;
  categoria: string;
  claseDocumental: string;
  estadoAprobacion: 'BORRADOR_TECNICO_PENDIENTE_APROBACION';
  esOficial: false;
  persistidaEnBd: boolean;
  versionVigente: number;
  totalVersiones: number;
  tieneBorradorPropuesta: boolean;
  patronNomenclatura: string;
  prefijoSerie: string;
  descripcion: string;
  camposVigentes: CampoPlantillaDocumental[];
  versiones: VersionPlantillaDTO[];
  avisoRatificacion: string;
}

interface SobreVersionesJsonb {
  versionVigente: number;
  versiones: VersionPlantillaDTO[];
}

const campoPlantillaSchema = z.object({
  clave: z.string().trim().min(2).max(50).regex(/^[a-zA-Z][a-zA-Z0-9_]*$/),
  etiqueta: z.string().trim().min(2).max(160),
  obligatorio: z.boolean(),
  tipo: z.enum(['texto', 'textarea', 'fecha', 'lista', 'expediente', 'hora']),
  seccion: z.enum(['DATOS', 'ESPECIFICOS', 'CIERRE']).optional(),
  placeholder: z.string().trim().max(200).optional(),
  ayuda: z.string().trim().max(250).optional(),
}).strict();

export const propuestaVersionPlantillaSchema = z.object({
  nombre: z.string().trim().min(3).max(160).optional(),
  descripcion: z.string().trim().min(5).max(500).optional(),
  patronNomenclatura: z.string().trim().min(5).max(120).optional(),
  prefijoSerie: z.string().trim().min(2).max(30).optional(),
  encabezadoPrincipal: z.string().trim().min(3).max(160).optional(),
  subtitulo: z.string().trim().min(3).max(240).optional(),
  pieNota: z.string().trim().min(3).max(260).optional(),
  campos: z.array(campoPlantillaSchema).min(3).max(25).optional(),
  motivoCambio: z.string().trim().min(5, 'Indique el motivo técnico del cambio (mínimo 5 caracteres).').max(400),
}).strict();

const AVISO_NO_RATIFICADA =
  'Aprobación técnica DEMO únicamente (es_oficial = FALSE). La ratificación institucional oficial requiere acto expreso del IESTP Suiza.';

function construirVersionBaseDesdeCatalogo(
  catalogo: PlantillaDocumentalDefinicion,
  filaDb?: Record<string, unknown>,
): VersionPlantillaDTO {
  return {
    version: 1,
    estado: 'VIGENTE_TECNICA_DEMO',
    oficial: false,
    estadoAprobacion: 'BORRADOR_TECNICO_PENDIENTE_APROBACION',
    nombre: typeof filaDb?.nombre === 'string' && filaDb.nombre.trim() ? filaDb.nombre.trim() : catalogo.nombre,
    descripcion: catalogo.descripcion,
    patronNomenclatura:
      typeof filaDb?.patron_nomenclatura === 'string' && filaDb.patron_nomenclatura.trim()
        ? filaDb.patron_nomenclatura.trim()
        : catalogo.nomenclaturaSerie,
    prefijoSerie:
      typeof filaDb?.prefijo_serie === 'string' && filaDb.prefijo_serie.trim()
        ? filaDb.prefijo_serie.trim()
        : catalogo.prefijoSugerido,
    encabezadoPrincipal: catalogo.seccionesPorDefecto.encabezadoPrincipal,
    subtitulo: catalogo.seccionesPorDefecto.subtitulo,
    pieNota: catalogo.seccionesPorDefecto.pieNota,
    campos: catalogo.campos.map((c) => ({ ...c })),
    motivoCambio: 'Versión técnica inicial registrada en catálogo M42',
    creadoPor: null,
    creadoEn: filaDb?.creado_en ? String(filaDb.creado_en) : '2026-11-28T00:00:00.000Z',
    activadoEn: filaDb?.creado_en ? String(filaDb.creado_en) : '2026-11-28T00:00:00.000Z',
  };
}

/**
 * Lee el historial versionado desde campos_schema JSONB de sigd_doc.plantilla_documento
 * SIN sobrescribir jamás definiciones ya persistidas en base de datos con el catálogo estático.
 */
export function extraerSobreVersiones(
  catalogo: PlantillaDocumentalDefinicion,
  filaDb?: Record<string, unknown>,
): SobreVersionesJsonb {
  const raw = filaDb?.campos_schema;
  if (
    raw &&
    typeof raw === 'object' &&
    !Array.isArray(raw) &&
    Array.isArray((raw as { versiones?: unknown }).versiones) &&
    (raw as { versiones: unknown[] }).versiones.length > 0
  ) {
    const sobre = raw as SobreVersionesJsonb;
    return {
      versionVigente: Number(sobre.versionVigente ?? 1),
      versiones: sobre.versiones.map((v) => ({
        ...v,
        oficial: false as const,
        estadoAprobacion: 'BORRADOR_TECNICO_PENDIENTE_APROBACION' as const,
      })),
    };
  }

  return {
    versionVigente: 1,
    versiones: [construirVersionBaseDesdeCatalogo(catalogo, filaDb)],
  };
}

function construirDtoPlantillaVersionada(
  catalogo: PlantillaDocumentalDefinicion,
  filaDb?: Record<string, unknown>,
): PlantillaVersionadaDTO {
  const sobre = extraerSobreVersiones(catalogo, filaDb);
  const vigente =
    sobre.versiones.find((v) => v.version === sobre.versionVigente) ??
    sobre.versiones.find((v) => v.estado === 'VIGENTE_TECNICA_DEMO') ??
    sobre.versiones[0];

  return {
    codigo: catalogo.codigo,
    nombre: vigente.nombre,
    categoria: typeof filaDb?.categoria === 'string' ? filaDb.categoria : catalogo.categoria,
    claseDocumental: typeof filaDb?.clase_documental === 'string' ? filaDb.clase_documental : 'COMUNICACION_OFICIAL',
    estadoAprobacion: 'BORRADOR_TECNICO_PENDIENTE_APROBACION',
    esOficial: false,
    persistidaEnBd: Boolean(filaDb),
    versionVigente: vigente.version,
    totalVersiones: sobre.versiones.length,
    tieneBorradorPropuesta: sobre.versiones.some((v) => v.estado === 'BORRADOR_PROPUESTA'),
    patronNomenclatura: vigente.patronNomenclatura,
    prefijoSerie: vigente.prefijoSerie,
    descripcion: vigente.descripcion,
    camposVigentes: vigente.campos,
    versiones: sobre.versiones,
    avisoRatificacion: AVISO_NO_RATIFICADA,
  };
}

export async function listarPlantillasAdministrables(db: Conexion): Promise<PlantillaVersionadaDTO[]> {
  const catalogo = listarPlantillasDocumentales();
  const esquema = await detectarEsquemaM42(db);
  const porCodigo = new Map<string, Record<string, unknown>>();

  if (esquema.disponible) {
    const res = await db.query<Record<string, unknown>>(
      `SELECT * FROM sigd_doc.plantilla_documento WHERE activa = TRUE ORDER BY codigo ASC`,
    );
    for (const row of res.rows) {
      porCodigo.set(String(row.codigo).toUpperCase(), row);
    }
  }

  return catalogo.map((item) => construirDtoPlantillaVersionada(item, porCodigo.get(item.codigo.toUpperCase())));
}

export async function obtenerDetallePlantillaVersionada(
  db: Conexion,
  codigoRaw: string,
): Promise<PlantillaVersionadaDTO> {
  const codigo = String(codigoRaw ?? '').trim().toUpperCase();
  const catalogo = obtenerPlantillaDocumental(codigo);
  if (!catalogo) {
    throw new NotFoundError({ message: `Plantilla documental no encontrada: ${codigo}` });
  }
  const esquema = await detectarEsquemaM42(db);
  let filaDb: Record<string, unknown> | undefined;
  if (esquema.disponible) {
    const res = await db.query<Record<string, unknown>>(
      `SELECT * FROM sigd_doc.plantilla_documento WHERE UPPER(codigo) = $1 LIMIT 1`,
      [codigo],
    );
    filaDb = res.rows[0];
  }
  return construirDtoPlantillaVersionada(catalogo, filaDb);
}

export async function crearPropuestaVersionPlantilla(
  pool: Pool,
  codigoRaw: string,
  payloadRaw: unknown,
  actorId: string,
): Promise<{ plantilla: PlantillaVersionadaDTO; versionCreada: VersionPlantillaDTO }> {
  const codigo = String(codigoRaw ?? '').trim().toUpperCase();
  const catalogo = obtenerPlantillaDocumental(codigo);
  if (!catalogo) {
    throw new NotFoundError({ message: `Plantilla documental no encontrada: ${codigo}` });
  }
  const datos = propuestaVersionPlantillaSchema.parse(payloadRaw);
  const esquema = await detectarEsquemaM42(pool);
  exigirMigracion42Aplicada(esquema);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const cur = await client.query<Record<string, unknown>>(
      `SELECT * FROM sigd_doc.plantilla_documento WHERE UPPER(codigo) = $1 FOR UPDATE`,
      [codigo],
    );
    if (cur.rows.length !== 1) {
      throw new NotFoundError({ message: `La plantilla ${codigo} no está registrada en sigd_doc.plantilla_documento.` });
    }
    const fila = cur.rows[0];
    const sobre = extraerSobreVersiones(catalogo, fila);
    const vigente =
      sobre.versiones.find((v) => v.version === sobre.versionVigente) ?? sobre.versiones[sobre.versiones.length - 1];
    const siguienteVersion = Math.max(...sobre.versiones.map((v) => v.version)) + 1;

    const nuevaVersion: VersionPlantillaDTO = {
      version: siguienteVersion,
      estado: 'BORRADOR_PROPUESTA',
      oficial: false,
      estadoAprobacion: 'BORRADOR_TECNICO_PENDIENTE_APROBACION',
      nombre: datos.nombre ?? vigente.nombre,
      descripcion: datos.descripcion ?? vigente.descripcion,
      patronNomenclatura: datos.patronNomenclatura ?? vigente.patronNomenclatura,
      prefijoSerie: (datos.prefijoSerie ?? vigente.prefijoSerie).toUpperCase(),
      encabezadoPrincipal: datos.encabezadoPrincipal ?? vigente.encabezadoPrincipal,
      subtitulo: datos.subtitulo ?? vigente.subtitulo,
      pieNota: datos.pieNota ?? vigente.pieNota,
      campos: datos.campos ?? vigente.campos,
      motivoCambio: datos.motivoCambio,
      creadoPor: actorId,
      creadoEn: new Date().toISOString(),
      activadoEn: null,
    };

    const nuevoSobre: SobreVersionesJsonb = {
      versionVigente: sobre.versionVigente,
      versiones: [...sobre.versiones, nuevaVersion],
    };

    const upd = await client.query<Record<string, unknown>>(
      `UPDATE sigd_doc.plantilla_documento
          SET campos_schema = $2::jsonb,
              es_oficial = FALSE,
              estado_aprobacion = 'BORRADOR_TECNICO_PENDIENTE_APROBACION',
              actualizado_en = now()
        WHERE UPPER(codigo) = $1
        RETURNING *`,
      [codigo, JSON.stringify(nuevoSobre)],
    );
    await client.query('COMMIT');
    return {
      plantilla: construirDtoPlantillaVersionada(catalogo, upd.rows[0]),
      versionCreada: nuevaVersion,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function editarVersionBorradorPlantilla(
  pool: Pool,
  codigoRaw: string,
  versionNum: number,
  payloadRaw: unknown,
): Promise<{ plantilla: PlantillaVersionadaDTO; versionEditada: VersionPlantillaDTO }> {
  if (!Number.isInteger(versionNum) || versionNum < 1) {
    throw new ValidationError({ invalidParams: [{ name: 'version', reason: 'Número de versión inválido.' }] });
  }
  const codigo = String(codigoRaw ?? '').trim().toUpperCase();
  const catalogo = obtenerPlantillaDocumental(codigo);
  if (!catalogo) {
    throw new NotFoundError({ message: `Plantilla documental no encontrada: ${codigo}` });
  }
  const datos = propuestaVersionPlantillaSchema.parse(payloadRaw);
  const esquema = await detectarEsquemaM42(pool);
  exigirMigracion42Aplicada(esquema);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const cur = await client.query<Record<string, unknown>>(
      `SELECT * FROM sigd_doc.plantilla_documento WHERE UPPER(codigo) = $1 FOR UPDATE`,
      [codigo],
    );
    if (cur.rows.length !== 1) {
      throw new NotFoundError({ message: `Plantilla ${codigo} no encontrada en base de datos.` });
    }
    const sobre = extraerSobreVersiones(catalogo, cur.rows[0]);
    const idx = sobre.versiones.findIndex((v) => v.version === versionNum);
    if (idx === -1) {
      throw new NotFoundError({ message: `Versión v${versionNum} no encontrada para ${codigo}.` });
    }
    const objetivo = sobre.versiones[idx];
    if (objetivo.estado !== 'BORRADOR_PROPUESTA') {
      throw new ConflictError({
        code: 'VERSION_PLANTILLA_INMUTABLE',
        detail: `La versión v${versionNum} de ${codigo} está en estado ${objetivo.estado} y es inmutable; cree una nueva propuesta de versión en lugar de alterar versiones históricas o vigentes.`,
      });
    }

    const editada: VersionPlantillaDTO = {
      ...objetivo,
      nombre: datos.nombre ?? objetivo.nombre,
      descripcion: datos.descripcion ?? objetivo.descripcion,
      patronNomenclatura: datos.patronNomenclatura ?? objetivo.patronNomenclatura,
      prefijoSerie: (datos.prefijoSerie ?? objetivo.prefijoSerie).toUpperCase(),
      encabezadoPrincipal: datos.encabezadoPrincipal ?? objetivo.encabezadoPrincipal,
      subtitulo: datos.subtitulo ?? objetivo.subtitulo,
      pieNota: datos.pieNota ?? objetivo.pieNota,
      campos: datos.campos ?? objetivo.campos,
      motivoCambio: datos.motivoCambio,
    };

    const nuevasVersiones = [...sobre.versiones];
    nuevasVersiones[idx] = editada;

    const upd = await client.query<Record<string, unknown>>(
      `UPDATE sigd_doc.plantilla_documento
          SET campos_schema = $2::jsonb,
              es_oficial = FALSE,
              actualizado_en = now()
        WHERE UPPER(codigo) = $1
        RETURNING *`,
      [codigo, JSON.stringify({ versionVigente: sobre.versionVigente, versiones: nuevasVersiones })],
    );
    await client.query('COMMIT');
    return {
      plantilla: construirDtoPlantillaVersionada(catalogo, upd.rows[0]),
      versionEditada: editada,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function activarVersionTecnicaPlantilla(
  pool: Pool,
  codigoRaw: string,
  versionNum: number,
): Promise<{ plantilla: PlantillaVersionadaDTO; versionActivada: VersionPlantillaDTO }> {
  if (!Number.isInteger(versionNum) || versionNum < 1) {
    throw new ValidationError({ invalidParams: [{ name: 'version', reason: 'Número de versión inválido.' }] });
  }
  const codigo = String(codigoRaw ?? '').trim().toUpperCase();
  const catalogo = obtenerPlantillaDocumental(codigo);
  if (!catalogo) {
    throw new NotFoundError({ message: `Plantilla documental no encontrada: ${codigo}` });
  }
  const esquema = await detectarEsquemaM42(pool);
  exigirMigracion42Aplicada(esquema);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const cur = await client.query<Record<string, unknown>>(
      `SELECT * FROM sigd_doc.plantilla_documento WHERE UPPER(codigo) = $1 FOR UPDATE`,
      [codigo],
    );
    if (cur.rows.length !== 1) {
      throw new NotFoundError({ message: `Plantilla ${codigo} no encontrada en base de datos.` });
    }
    const sobre = extraerSobreVersiones(catalogo, cur.rows[0]);
    const objetivo = sobre.versiones.find((v) => v.version === versionNum);
    if (!objetivo) {
      throw new NotFoundError({ message: `Versión v${versionNum} no encontrada para ${codigo}.` });
    }
    if (objetivo.estado === 'DESCARTADA') {
      throw new ConflictError({
        code: 'VERSION_PLANTILLA_DESCARTADA',
        detail: `La versión v${versionNum} fue descartada y no puede activarse.`,
      });
    }

    const ahora = new Date().toISOString();
    const actualizadas: VersionPlantillaDTO[] = sobre.versiones.map((v) => {
      if (v.version === versionNum) {
        return { ...v, estado: 'VIGENTE_TECNICA_DEMO', oficial: false, activadoEn: ahora };
      }
      if (v.estado === 'VIGENTE_TECNICA_DEMO') {
        return { ...v, estado: 'HISTORICA', oficial: false };
      }
      return v;
    });

    const activada = actualizadas.find((v) => v.version === versionNum)!;
    // Regla estricta B7: jamás establecer es_oficial = TRUE sin ratificación institucional formal.
    const upd = await client.query<Record<string, unknown>>(
      `UPDATE sigd_doc.plantilla_documento
          SET patron_nomenclatura = $2,
              prefijo_serie = $3,
              campos_schema = $4::jsonb,
              es_oficial = FALSE,
              estado_aprobacion = 'BORRADOR_TECNICO_PENDIENTE_APROBACION',
              actualizado_en = now()
        WHERE UPPER(codigo) = $1
        RETURNING *`,
      [
        codigo,
        activada.patronNomenclatura,
        activada.prefijoSerie,
        JSON.stringify({ versionVigente: versionNum, versiones: actualizadas }),
      ],
    );
    await client.query('COMMIT');
    return {
      plantilla: construirDtoPlantillaVersionada(catalogo, upd.rows[0]),
      versionActivada: activada,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function descartarPropuestaPlantilla(
  pool: Pool,
  codigoRaw: string,
  versionNum: number,
): Promise<PlantillaVersionadaDTO> {
  const codigo = String(codigoRaw ?? '').trim().toUpperCase();
  const catalogo = obtenerPlantillaDocumental(codigo);
  if (!catalogo) {
    throw new NotFoundError({ message: `Plantilla documental no encontrada: ${codigo}` });
  }
  const esquema = await detectarEsquemaM42(pool);
  exigirMigracion42Aplicada(esquema);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const cur = await client.query<Record<string, unknown>>(
      `SELECT * FROM sigd_doc.plantilla_documento WHERE UPPER(codigo) = $1 FOR UPDATE`,
      [codigo],
    );
    if (cur.rows.length !== 1) throw new NotFoundError({ message: `Plantilla ${codigo} no encontrada.` });
    const sobre = extraerSobreVersiones(catalogo, cur.rows[0]);
    const objetivo = sobre.versiones.find((v) => v.version === versionNum);
    if (!objetivo) throw new NotFoundError({ message: `Versión v${versionNum} no encontrada.` });
    if (objetivo.estado !== 'BORRADOR_PROPUESTA') {
      throw new ConflictError({
        code: 'VERSION_PLANTILLA_INMUTABLE',
        detail: 'Solo se pueden descartar propuestas en estado BORRADOR_PROPUESTA.',
      });
    }
    const nuevas = sobre.versiones.map((v) =>
      v.version === versionNum ? { ...v, estado: 'DESCARTADA' as const } : v,
    );
    const upd = await client.query<Record<string, unknown>>(
      `UPDATE sigd_doc.plantilla_documento
          SET campos_schema = $2::jsonb,
              actualizado_en = now()
        WHERE UPPER(codigo) = $1
        RETURNING *`,
      [codigo, JSON.stringify({ versionVigente: sobre.versionVigente, versiones: nuevas })],
    );
    await client.query('COMMIT');
    return construirDtoPlantillaVersionada(catalogo, upd.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function generarVistaPreviaVersionPlantillaPdf(
  pool: Pool,
  codigoRaw: string,
  versionNum: number,
  actorId: string,
): Promise<{ bytes: Buffer; sha256: string; codigo: string; version: number }> {
  const detalle = await obtenerDetallePlantillaVersionada(pool, codigoRaw);
  const ver = detalle.versiones.find((v) => v.version === versionNum);
  if (!ver) {
    throw new NotFoundError({ message: `Versión v${versionNum} no encontrada para ${detalle.codigo}.` });
  }
  const camposEspecificos: Record<string, string> = {};
  const baseKeys = new Set([
    'destinatario', 'cargoDestinatario', 'destinatariosMultiples', 'asunto',
    'referencia', 'cutReferencia', 'cuerpo', 'antecedentes', 'conclusiones', 'fechaDocumento',
  ]);
  for (const c of ver.campos) {
    if (!baseKeys.has(c.clave) && c.obligatorio) {
      camposEspecificos[c.clave] = c.placeholder || `Ejemplo de ${c.etiqueta}`;
    }
  }
  const generado = await generarVistaPreviaDocumentoPdf(
    pool,
    {
      tipoCodigo: detalle.codigo,
      destinatario: 'Dependencia Destinataria Institucional (Ejemplo)',
      cargoDestinatario: 'Responsable de Unidad Orgánica',
      destinatariosMultiples: ['Secretaría Académica (SEC)', 'Dirección General (DG)'],
      asunto: `Vista previa técnica de plantilla ${ver.nombre} (v${ver.version} — ${ver.estado})`,
      referencia: 'EXP-2026-000000 (Ejemplo)',
      antecedentes: 'Antecedentes de demostración generados para inspección de la estructura de plantilla.',
      cuerpo: `<p>Vista previa de la <strong>versión v${ver.version}</strong> (${ver.estado}) de la plantilla <em>${ver.nombre}</em>.</p><p>Motivo de versión: ${ver.motivoCambio}.</p>`,
      conclusiones: 'Disposición o conclusión demostrativa de la plantilla técnica.',
      camposEspecificos,
    },
    actorId,
    { esBorrador: true },
  );
  return { bytes: generado.bytes, sha256: generado.sha256, codigo: detalle.codigo, version: ver.version };
}
