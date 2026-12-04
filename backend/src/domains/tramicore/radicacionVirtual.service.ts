import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { ValidationError } from '../../shared/domain/errors/index.js';
import { obtenerConfiguracionS3 } from '../../config/s3.config.js';
import { CutService } from './cut.service.js';
import { calcularHorarioCorte, type ResultadoHorarioCorte } from './horarioCorte.util.js';
import { obtenerAreaMesaPartes } from './areaRecepcion.service.js';
import type { RadicacionVirtualInput } from './tramites.schemas.js';

/**
 * T-BE-TC-02 y T-BE-TC-03 Â· Logica de negocio de la radicacion virtual
 * (Mesa de Partes Virtual 24x7, endpoint #14).
 *
 * Garantias que ofrece este servicio:
 *   * La asignacion del CUT ocurre DENTRO de la misma transaccion que la
 *     escritura del expediente. Si algo posterior falla, el ROLLBACK libera el
 *     correlativo y no se quema un numero que el ciudadano nunca vio.
 *   * `fecha_envio_real` (metadato pericial) y `fecha_radicacion_legal`
 *     (inicio del computo de plazos) se persisten por separado, conforme al
 *     Art. 138 LPAG implementado en `horarioCorte.util.ts`.
 *   * La cabecera, los adjuntos y el cargo digital se escriben en una sola
 *     transaccion: es imposible que quede un expediente sin adjunto (el trigger
 *     diferido `trg_expediente_exigir_adjunto` lo revalida en el COMMIT).
 */

export interface ResultadoRadicacion {
  expedienteId: string;
  cut: string;
  anio: number;
  fechaEnvioReal: string;
  fechaRadicacionLegal: string;
  fechaLimite: string;
  fueraDeHorario: boolean;
  mensajeLegal: string;
  totalFolios: number;
  tipoTramite: {
    codigo: string;
    denominacion: string;
    unidadOrganica: string;
    plazoDias: number;
  };
  cargoDigital: {
    codigo: string;
    hashSha256: string;
    qrContenido: string;
    emitidoEn: string;
  };
}

interface FilaExpediente {
  expediente_id: string;
}

interface ExpedienteInsertado {
  documentoId: string;
  tramiteId: string;
}

interface FilaTramiteTupa {
  tipo_tramite_id: string;
  codigo: string;
  denominacion: string;
  unidad_organica: string;
  area_responsable_id: string | null;
  plazo_dias: number;
  vigente: boolean;
}

interface FilaPersona {
  id_persona: string;
}

interface FilaTipoDocumental {
  tipo_documental_id: string;
}

/** Origen del calendario de feriados. Inyectable para poder testear sin BD. */
export type ProveedorFeriados = () => Promise<string[]>;

export class RadicacionVirtualService {
  private readonly cutService: CutService;
  private readonly obtenerFeriados: ProveedorFeriados;

  constructor(private readonly pool: Pool, obtenerFeriados?: ProveedorFeriados) {
    this.cutService = new CutService(pool);
    this.obtenerFeriados = obtenerFeriados ?? crearProveedorFeriados(pool);
  }

  async radicar(
    datos: RadicacionVirtualInput,
    now: Date = new Date(),
    clienteTransaccional?: PoolClient,
  ): Promise<ResultadoRadicacion> {
    const cliente = clienteTransaccional ?? (await this.pool.connect());
    const debeManejarTx = !clienteTransaccional;

    try {
      if (debeManejarTx) await cliente.query('BEGIN');

      const tipoTramite = await this.verificarTipoTramite(cliente, datos.idTipoTramiteTupa);
      await this.verificarAdministrado(cliente, datos.idPersona);
      const areaMesaPartesId = await obtenerAreaMesaPartes(cliente);

      const [{ cut, anio }, horario] = await Promise.all([
        this.cutService.generar(anioDeRecepcion(now), cliente),
        this.evaluarHorario(now),
      ]);

      const fechaLimite = calcularFechaLimite(horario.radicacionLegal, tipoTramite.plazo_dias);
      const expediente = await this.insertarExpediente(
        cliente,
        datos,
        cut,
        horario,
        tipoTramite,
        areaMesaPartesId,
        fechaLimite,
      );
      const primerAdjuntoId = await this.insertarAdjuntos(cliente, expediente.documentoId, datos);
      await this.insertarAsiento(cliente, expediente.tramiteId, datos, horario);
      await this.insertarFoliacion(
        cliente,
        expediente.tramiteId,
        primerAdjuntoId,
        datos.totalFolios,
      );
      const cargo = await this.emitirCargoDigital(
        cliente,
        expediente.tramiteId,
        cut,
        datos,
        now,
      );

      if (debeManejarTx) await cliente.query('COMMIT');

      return {
        expedienteId: expediente.tramiteId,
        cut,
        anio,
        fechaEnvioReal: horario.envioReal.toISOString(),
        fechaRadicacionLegal: horario.radicacionLegal.toISOString(),
        fechaLimite: fechaLimite.toISOString(),
        fueraDeHorario: horario.requiereProyeccion,
        mensajeLegal: redactarMensajeLegal(horario),
        totalFolios: datos.totalFolios,
        tipoTramite: {
          codigo: tipoTramite.codigo,
          denominacion: tipoTramite.denominacion,
          unidadOrganica: tipoTramite.unidad_organica,
          plazoDias: tipoTramite.plazo_dias,
        },
        cargoDigital: cargo,
      };
    } catch (error) {
      if (debeManejarTx) await cliente.query('ROLLBACK');
      // La traduccion de SQLSTATE a respuesta HTTP la hace el middleware de
      // errores de la plataforma (23505 -> 409, 23503 -> 400, P0001 -> 422),
      // de modo que aqui solo se garantiza que la transaccion no queda abierta.
      throw error;
    } finally {
      if (debeManejarTx) cliente.release();
    }
  }

  private async evaluarHorario(now: Date): Promise<ResultadoHorarioCorte> {
    const feriados = await this.obtenerFeriados();
    return calcularHorarioCorte(now, feriados);
  }

  private async verificarTipoTramite(
    cliente: PoolClient,
    idTipoTramiteTupa: string,
  ): Promise<FilaTramiteTupa> {
    const resultado = await cliente.query<FilaTramiteTupa>(
      `SELECT tipo.tipo_tramite_id,
              tipo.codigo,
              tipo.denominacion,
              tipo.unidad_organica,
              area.area_id::text AS area_responsable_id,
              tipo.plazo_dias,
              tipo.vigente
         FROM sigd_doc.tipo_tramite_tupa tipo
         LEFT JOIN sigd_org.area area
           ON lower(btrim(area.nombre)) = lower(btrim(tipo.unidad_organica))
          AND area.vigente = TRUE
        WHERE tipo.tipo_tramite_id = $1`,
      [idTipoTramiteTupa],
    );
    const tipo = resultado.rows[0];
    if (!tipo) {
      throw new ValidationError({
        invalidParams: [
          { name: 'idTipoTramiteTupa', reason: 'TIPO_TRAMITE_DESCONOCIDO: el tramite no existe en el catalogo TUPA.' },
        ],
      });
    }
    if (!tipo.vigente) {
      throw new ValidationError({
        invalidParams: [
          { name: 'idTipoTramiteTupa', reason: 'TIPO_TRAMITE_INACTIVO: el tramite ya no admite nuevas radicaciones.' },
        ],
      });
    }
    if (!tipo.area_responsable_id) {
      throw new ValidationError({
        invalidParams: [
          {
            name: 'unidad_organica',
            reason: `AREA_RESPONSABLE_NO_CONFIGURADA: no existe un área vigente llamada "${tipo.unidad_organica}" en el organigrama.`,
          },
        ],
      });
    }
    return tipo;
  }

  private async verificarAdministrado(cliente: PoolClient, idPersona: string): Promise<void> {
    const resultado = await cliente.query<FilaPersona>(
      'SELECT id_persona::text AS id_persona FROM sigd_auth.persona WHERE id_persona = $1',
      [idPersona],
    );
    if (!resultado.rows[0]) {
      throw new ValidationError({
        invalidParams: [
          { name: 'idPersona', reason: 'ADMINISTRADO_NO_REGISTRADO: el UUID no corresponde a una persona del padrón.' },
        ],
      });
    }
  }

  private async obtenerTipoDocumental(cliente: PoolClient): Promise<string> {
    const resultado = await cliente.query<FilaTipoDocumental>(
      `SELECT tipo_documental_id::text AS tipo_documental_id
         FROM sigd_doc.tipo_documento
        WHERE codigo = 'SOLICITUD' AND vigente = TRUE
        LIMIT 1`,
    );
    const tipoDocumentalId = resultado.rows[0]?.tipo_documental_id;
    if (!tipoDocumentalId) {
      throw new ValidationError({
        invalidParams: [
          { name: 'documentos', reason: 'TIPO_DOCUMENTAL_NO_CONFIGURADO: falta el tipo documental SOLICITUD en el catálogo.' },
        ],
      });
    }
    return tipoDocumentalId;
  }

  private async insertarExpediente(
    cliente: PoolClient,
    datos: RadicacionVirtualInput,
    cut: string,
    horario: ResultadoHorarioCorte,
    tipoTramite: FilaTramiteTupa,
    areaMesaPartesId: string,
    fechaLimite: Date,
  ): Promise<ExpedienteInsertado> {
    const documento = await cliente.query<FilaExpediente>(
      `INSERT INTO sigd_doc.expediente
         (tipo_tramite_id, codigo_expediente, asunto, area_actual_id, solicitante_id,
          estado, fecha_registro, fecha_limite)
       VALUES (
         $1, $2, $3,
         $4::uuid,
         $5, 'REGISTRADO', $6, $7
       )
       RETURNING expediente_id::text AS expediente_id`,
      [
        datos.idTipoTramiteTupa,
        cut,
        datos.asunto,
        areaMesaPartesId,
        datos.idPersona,
        horario.envioReal,
        fechaLimite,
      ],
    );
    const expediente = documento.rows[0];
    if (!expediente) {
      throw new Error('La inserción del expediente documental no devolvió fila.');
    }

    const tipoDocumentalId = await this.obtenerTipoDocumental(cliente);
    const registro = await cliente.query<FilaExpediente>(
      `INSERT INTO sigd_tra.expediente
         (codigo_expediente, numero, dni_solicitante, tipo_documental_id, solicitante_id,
          area_destino_id, area_responsable_id, estado, fecha_radicacion, fecha_limite)
       VALUES (
         $1, $1, NULL, $2, $3, $4::uuid, $5::uuid,
         'REGISTRADO', $6, $7
       )
       RETURNING expediente_id::text AS expediente_id`,
      [
        cut,
        tipoDocumentalId,
        datos.idPersona,
        areaMesaPartesId,
        tipoTramite.area_responsable_id,
        horario.radicacionLegal,
        fechaLimite,
      ],
    );
    const expedienteTramiteId = registro.rows[0]?.expediente_id;
    if (!expedienteTramiteId) {
      throw new Error('La inserción del expediente de trámite no devolvió fila.');
    }

    await cliente.query(
      `INSERT INTO sigd_tra.tramite
         (expediente_id, codigo_tramite, asunto, estado, creado_en, actualizado_en)
       VALUES ($1, $2, $3, 'REGISTRADO', NOW(), NOW())`,
      [expedienteTramiteId, tipoTramite.codigo, datos.asunto],
    );

    return { documentoId: expediente.expediente_id, tramiteId: expedienteTramiteId };
  }

  private async insertarAdjuntos(
    cliente: PoolClient,
    expedienteId: string,
    datos: RadicacionVirtualInput,
  ): Promise<string | null> {
    const tipoDocumentalId = await this.obtenerTipoDocumental(cliente);
    const bucket = obtenerConfiguracionS3().bucket;
    let primerAdjuntoId: string | null = null;

    for (const documento of datos.documentos) {
      if (!documento.storagePath) {
        throw new ValidationError({
          invalidParams: [
            { name: 'documentos', reason: `ARCHIVO_SIN_OBJETO_ALMACENADO: ${documento.nombreArchivo} no tiene una ruta de almacenamiento real.` },
          ],
        });
      }
      const adjunto = await cliente.query<{ documento_adjunto_id: string }>(
        `INSERT INTO sigd_doc.documento_adjunto
           (expediente_id, tipo_documental_id, nombre_archivo, s3_bucket, s3_key, sha256, tamano_bytes, mime_type)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING documento_adjunto_id::text AS documento_adjunto_id`,
        [
          expedienteId,
          tipoDocumentalId,
          documento.nombreArchivo,
          bucket,
          documento.storagePath,
          documento.hashSha256.toLowerCase(),
          documento.tamanoBytes,
          documento.contentType,
        ],
      );
      primerAdjuntoId ??= adjunto.rows[0]?.documento_adjunto_id ?? null;
    }

    return primerAdjuntoId;
  }

  private async insertarAsiento(
    cliente: PoolClient,
    expedienteId: string,
    datos: RadicacionVirtualInput,
    horario: ResultadoHorarioCorte,
  ): Promise<void> {
    await cliente.query(
      `INSERT INTO sigd_tra.asiento_registro
         (expediente_id, canal_ingreso, asunto, remitente_id, fecha_ingreso)
       VALUES ($1, 'MESA_VIRTUAL', $2, $3, $4)`,
      [expedienteId, datos.asunto, datos.idPersona, horario.envioReal],
    );
  }

  private async insertarFoliacion(
    cliente: PoolClient,
    expedienteId: string,
    idDocumento: string | null,
    totalFolios: number,
  ): Promise<void> {
    if (totalFolios <= 0) return;
    await cliente.query(
      `INSERT INTO sigd_tra.expediente_documento_folio
         (expediente_id, id_documento, folio_inicio, folio_fin)
       VALUES ($1, $2, 1, $3)`,
      [expedienteId, idDocumento ?? randomUUID(), totalFolios],
    );
  }

  private async emitirCargoDigital(
    cliente: PoolClient,
    expedienteId: string,
    cut: string,
    datos: RadicacionVirtualInput,
    now: Date,
  ): Promise<ResultadoRadicacion['cargoDigital']> {
    const codigo = `CARGO-${randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()}`;
    const emitidoEn = now.toISOString();
    const payload = {
      codigo,
      cut,
      expedienteId,
      asunto: datos.asunto,
      totalFolios: datos.totalFolios,
      emitidoEn,
    };
    const hashSha256 = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
    const qrContenido = `SIGD://cargo/${codigo}?h=${hashSha256.slice(0, 16)}`;

    await cliente.query(
      `INSERT INTO sigd_tra.cargo_digital
         (expediente_id, codigo, canal_ingreso, payload, hash_sha256, qr_contenido, emitido_en)
       VALUES ($1, $2, 'MESA_VIRTUAL', $3::jsonb, $4, $5, $6)`,
      [expedienteId, codigo, JSON.stringify(payload), hashSha256, qrContenido, now],
    );

    return { codigo, hashSha256, qrContenido, emitidoEn };
  }
}

/**
 * El ejercicio fiscal del CUT sigue al ano de la recepcion tecnica, no al ano
 * de la fecha legal proyectada: un documento recibido el 31 de diciembre a las
 * 18:00 conserva el correlativo de diciembre aunque su computo de plazos
 * arranque en enero.
 */
function anioDeRecepcion(now: Date): number {
  return CutService.anioFiscalCorriente(now);
}

function calcularFechaLimite(fechaBase: Date, plazoDias: number): Date {
  const fecha = new Date(fechaBase.getTime());
  let diasRestantes = Math.max(0, plazoDias);
  while (diasRestantes > 0) {
    fecha.setUTCDate(fecha.getUTCDate() + 1);
    const diaSemana = fecha.getUTCDay();
    if (diaSemana !== 0 && diaSemana !== 6) {
      diasRestantes -= 1;
    }
  }
  return fecha;
}

function redactarMensajeLegal(horario: ResultadoHorarioCorte): string {
  if (!horario.requiereProyeccion) {
    return 'Radicacion dentro del horario de atencion. El computo de plazos comienza de inmediato.';
  }
  if (horario.diaNoHabil) {
    return `Recibido en dia no habil. Por Art. 138 de la LPAG el computo de plazos comienza el ${horario.fechaLegal} a las 08:00.`;
  }
  return `Recibido despues del corte de las 16:30. Por Art. 138 de la LPAG el computo de plazos comienza el ${horario.fechaLegal} a las 08:00.`;
}

/**
 * Proveedor por defecto: lee los feriados del calendario laboral si el modulo de
 * OrganiCore ya lo publico. La ausencia del catalogo no debe impedir radicar,
 * por lo que se degrada a un calendario vacio en lugar de fallar.
 */
export function crearProveedorFeriados(pool: Pool): ProveedorFeriados {
  return async function obtenerFeriados(): Promise<string[]> {
    const cliente = await pool.connect();
    try {
      const resultado = await cliente.query<{ fecha: string }>(
        `SELECT to_char(fecha, 'YYYY-MM-DD') AS fecha
           FROM sigd_org.calendario_laboral
          WHERE es_feriado = TRUE
            AND fecha >= CURRENT_DATE - INTERVAL '1 year'
            AND fecha <= CURRENT_DATE + INTERVAL '5 years'`,
      );
      return resultado.rows.map((fila) => fila.fecha);
    } catch {
      return [];
    } finally {
      cliente.release();
    }
  };
}


