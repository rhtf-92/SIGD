/**
 * T-BE-TC-06 / Endpoint #15 — Ventanilla Presencial y Cargo de Recepción Física
 * Responsable: Leysglin Riquelmer Rojas Fachin (B_RIQUELMER) / Grupo 2 TramiCore
 * Esquema: sigd_tra (DDL 05_sigd_tra.sql, 11_sigd_tra_recepcion_ventanilla.sql)
 *
 * Flujo transaccional (todo o nada):
 *   1. CUT atómico con sigd_tra.generar_cut_expediente (EXP-YYYY-XXXXXX).
 *   2. Resolución o alta del administrado (DNI, CE o RUC; natural o jurídica),
 *      actualizando correo y teléfono declarados.
 *   3. Expediente formal en sigd_tra.expediente.
 *   4. Vínculo opcional con el TUPA en sigd_doc.expediente, aislado en un
 *      SAVEPOINT: si falla, la radicación continúa sin abortar la transacción.
 *   5. Asiento inmutable en el Libro General (canal MESA_PRESENCIAL).
 *   6. Datos de recepción física (folios, operador, requisitos, contacto,
 *      fecha de efectos legales Art. 138 LPAG) en sigd_tra.recepcion_ventanilla.
 *   7. Cargo y ticket térmico de 80mm/58mm.
 */

import crypto from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { TicketTermicoUtil } from './ticketTermico.util.js';
import { calcularHorarioCorte, type ResultadoHorarioCorte } from './horarioCorte.util.js';
import { crearProveedorFeriados, type ProveedorFeriados } from './radicacionVirtual.service.js';
import { AppError, ValidationError } from '../../shared/domain/errors/index.js';
import { REGEX_DOCUMENTO_IDENTIDAD } from './tramites.schemas.js';

export type TipoDocumentoIdentidad = 'DNI' | 'CE' | 'RUC';
export type TipoPersona = 'NATURAL' | 'JURIDICA';

export interface OperadorVentanilla {
  idUsuario: string;
  nombre?: string;
}

export interface OpcionesRegistroVentanilla {
  operador?: OperadorVentanilla;
  cliente?: PoolClient;
}

export interface DatosRecepcionFisica {
  tipoDocumentoIdentidad?: TipoDocumentoIdentidad;
  numeroDocumento?: string;
  /** @deprecated Usar `numeroDocumento` + `tipoDocumentoIdentidad`. */
  dniSolicitante?: string;
  tipoPersona?: TipoPersona;
  datosRemitente: string;
  correo?: string;
  telefono?: string;
  asunto: string;
  tipoDocumentoPresentado?: string;
  foliosTotales: number;
  areaDestinoId?: string;
  tipoDocumentalId?: string;
  idTipoTramiteTupa?: string;
  codigoTupa?: string;
  requisitosVerificados?: string[];
  requisitosTotales?: number;
  conObservaciones?: boolean;
}

export interface ResultadoVentanilla {
  expedienteId: string;
  cut: string;
  anioFiscal: number;
  fechaRadicacion: string;
  /** Inicio del cómputo de plazos (Art. 138 LPAG). */
  fechaEfectoLegal: string;
  diferidoPorCorte: boolean;
  mensajeLegal: string | null;
  ticketImpresion: string;
  cargo: {
    cut: string;
    remitente: string;
    tipoPersona: TipoPersona;
    tipoDocumentoIdentidad: TipoDocumentoIdentidad;
    numeroDocumento: string;
    /** @deprecated Igual a `numeroDocumento`; se mantiene por compatibilidad. */
    dni: string;
    asunto: string;
    tipoDocumentoPresentado: string;
    folios: number;
    fechaRecepcion: string;
    fechaEfectoLegal: string;
    hashSha256: string;
    qrSeguimientoUrl: string;
    operador: { id: string | null; nombre: string };
    sede: string;
    requisitos: { verificados: number; totales: number; conObservaciones: boolean };
  };
}

const TIPO_DOCUMENTAL_POR_DEFECTO = '00000000-0000-0000-0000-000000000001';

export const SEDE_VENTANILLA_POR_DEFECTO = 'Sede Central - Jr. Tarapacá N° 645, Pucallpa';

/** URL pública de seguimiento del expediente (QR del cargo). */
export function urlSeguimientoPublico(cut: string, env: NodeJS.ProcessEnv = process.env): string {
  const base = (env.SIGD_PUBLIC_URL ?? 'https://sigd.iestp-suiza.edu.pe').replace(/\/+$/, '');
  return `${base}/consulta/${encodeURIComponent(cut)}`;
}

export class VentanillaPresencialService {
  private readonly obtenerFeriados: ProveedorFeriados;

  constructor(
    private readonly pool: Pool,
    obtenerFeriados?: ProveedorFeriados,
    private readonly reloj: () => Date = () => new Date(),
  ) {
    this.obtenerFeriados = obtenerFeriados ?? crearProveedorFeriados(pool);
  }

  /**
   * @param opciones Operador autenticado y/o cliente transaccional externo.
   *                 Por compatibilidad también acepta directamente un PoolClient.
   */
  public async registrarExpedienteVentanilla(
    datos: DatosRecepcionFisica,
    opciones?: OpcionesRegistroVentanilla | PoolClient,
  ): Promise<ResultadoVentanilla> {
    const esCliente = (valor: unknown): valor is PoolClient =>
      typeof (valor as PoolClient | undefined)?.query === 'function';
    const { operador, cliente: clienteTransaccional } = esCliente(opciones)
      ? { operador: undefined, cliente: opciones }
      : { operador: opciones?.operador, cliente: opciones?.cliente };
    const normalizado = this.validar(datos);
    const ahora = this.reloj();
    const horario = await this.evaluarHorario(ahora);

    const cliente = clienteTransaccional ?? (await this.pool.connect());
    const debeManejarTx = !clienteTransaccional;

    try {
      if (debeManejarTx) await cliente.query('BEGIN');

      const anioActual = Number(
        new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima', year: 'numeric' }).format(ahora),
      );

      // 1. CUT atómico
      const cutRes = await cliente.query<{ cut: string }>(
        'SELECT sigd_tra.generar_cut_expediente($1::INT) AS cut;',
        [anioActual],
      );
      const cut = cutRes.rows[0]?.cut;
      if (!cut) {
        throw new AppError({
          status: 500,
          code: 'CUT_GENERATION_FAILED',
          message: 'Error al generar el Código Único de Trámite.',
        });
      }

      // 2. Administrado
      const solicitanteId = await this.resolverAdministrado(cliente, {
        ...normalizado,
        remitente: datos.datosRemitente,
        correo: datos.correo ?? null,
        telefono: datos.telefono ?? null,
      });

      // 3. Expediente formal
      const expRes = await cliente.query<{ expediente_id: string }>(
        `INSERT INTO sigd_tra.expediente (
           codigo_expediente,
           numero,
           dni_solicitante,
           tipo_documental_id,
           solicitante_id,
           area_destino_id,
           estado,
           fecha_radicacion
         ) VALUES (
           $1,
           $1,
           $2,
           COALESCE($3::uuid, '${TIPO_DOCUMENTAL_POR_DEFECTO}'::uuid),
           $4,
           $5::uuid,
           'REGISTRADO',
           $6
         ) RETURNING expediente_id;`,
        [
          cut,
          normalizado.tipoDocumentoIdentidad === 'DNI' ? normalizado.numeroDocumento : null,
          datos.tipoDocumentalId ?? null,
          solicitanteId,
          datos.areaDestinoId ?? null,
          ahora,
        ],
      );
      const expedienteId = expRes.rows[0].expediente_id;

      // 4. Vínculo TUPA aislado en SAVEPOINT
      const codigoTupaVinculado = await this.vincularTupa(cliente, {
        expedienteId,
        cut,
        asunto: datos.asunto,
        solicitanteId,
        ahora,
        idTipoTramiteTupa: datos.idTipoTramiteTupa,
        codigoTupa: datos.codigoTupa,
      });

      // 5. Libro General (inmutable)
      await cliente.query(
        `INSERT INTO sigd_tra.asiento_registro (
           expediente_id,
           fecha_ingreso,
           canal_ingreso,
           asunto,
           remitente_id
         ) VALUES ($1, $2, 'MESA_PRESENCIAL', $3, $4);`,
        [expedienteId, ahora, datos.asunto, solicitanteId],
      );

      // 6. Datos de recepción física
      const hashSeguridad = crypto
        .createHash('sha256')
        .update(
          [
            cut,
            ahora.toISOString(),
            normalizado.tipoDocumentoIdentidad,
            normalizado.numeroDocumento,
            datos.foliosTotales,
            operador?.idUsuario ?? '',
          ].join(':'),
        )
        .digest('hex');

      const operadorNombre = operador?.nombre ?? 'Operador de Mesa de Partes';
      const sede = process.env.SIGD_SEDE_VENTANILLA ?? SEDE_VENTANILLA_POR_DEFECTO;
      const requisitosVerificados = datos.requisitosVerificados ?? [];
      const requisitosTotales = datos.requisitosTotales ?? 0;
      const conObservaciones = datos.conObservaciones ?? requisitosVerificados.length < requisitosTotales;

      await cliente.query(
        `INSERT INTO sigd_tra.recepcion_ventanilla (
           expediente_id,
           tipo_persona,
           tipo_documento_identidad,
           numero_documento_identidad,
           remitente,
           correo_contacto,
           telefono_contacto,
           tipo_documento_presentado,
           folios,
           codigo_tupa,
           requisitos_verificados,
           requisitos_totales,
           con_observaciones,
           operador_id,
           operador_nombre,
           sede,
           fecha_recepcion_fisica,
           fecha_efecto_legal,
           diferido_por_corte,
           hash_sha256
         ) VALUES (
           $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
           $11::jsonb, $12, $13, $14::uuid, $15, $16, $17, $18, $19, $20
         );`,
        [
          expedienteId,
          normalizado.tipoPersona,
          normalizado.tipoDocumentoIdentidad,
          normalizado.numeroDocumento,
          datos.datosRemitente,
          datos.correo ?? null,
          datos.telefono ?? null,
          datos.tipoDocumentoPresentado ?? 'SOLICITUD',
          datos.foliosTotales,
          codigoTupaVinculado ?? datos.codigoTupa ?? null,
          JSON.stringify(requisitosVerificados),
          requisitosTotales,
          conObservaciones,
          operador?.idUsuario ?? null,
          operadorNombre,
          sede,
          ahora,
          horario.radicacionLegal,
          horario.requiereProyeccion,
          hashSeguridad,
        ],
      );

      if (debeManejarTx) await cliente.query('COMMIT');

      // 7. Cargo y ticket térmico
      const qrUrlSeguimiento = urlSeguimientoPublico(cut);
      const ticketImpresion = TicketTermicoUtil.generarTicketVentanilla({
        cut,
        timestamp: ahora,
        folios: datos.foliosTotales,
        hashSha256: hashSeguridad,
        qrUrlSeguimiento,
        remitente: datos.datosRemitente,
        documentoIdentidad: `${normalizado.tipoDocumentoIdentidad} ${normalizado.numeroDocumento}`,
        fechaEfectoLegal: horario.requiereProyeccion ? horario.radicacionLegal : undefined,
        operador: operadorNombre,
      });

      return {
        expedienteId,
        cut,
        anioFiscal: anioActual,
        fechaRadicacion: ahora.toISOString(),
        fechaEfectoLegal: horario.radicacionLegal.toISOString(),
        diferidoPorCorte: horario.requiereProyeccion,
        mensajeLegal: redactarMensajeLegal(horario),
        ticketImpresion,
        cargo: {
          cut,
          remitente: datos.datosRemitente,
          tipoPersona: normalizado.tipoPersona,
          tipoDocumentoIdentidad: normalizado.tipoDocumentoIdentidad,
          numeroDocumento: normalizado.numeroDocumento,
          dni: normalizado.numeroDocumento,
          asunto: datos.asunto,
          tipoDocumentoPresentado: datos.tipoDocumentoPresentado ?? 'SOLICITUD',
          folios: datos.foliosTotales,
          fechaRecepcion: ahora.toISOString(),
          fechaEfectoLegal: horario.radicacionLegal.toISOString(),
          hashSha256: hashSeguridad,
          qrSeguimientoUrl: qrUrlSeguimiento,
          operador: { id: operador?.idUsuario ?? null, nombre: operadorNombre },
          sede,
          requisitos: {
            verificados: requisitosVerificados.length,
            totales: requisitosTotales,
            conObservaciones,
          },
        },
      };
    } catch (error) {
      if (debeManejarTx) await cliente.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      if (debeManejarTx) cliente.release();
    }
  }

  /** Validación defensiva (el controlador ya valida con Zod; esto protege llamadas internas). */
  private validar(datos: DatosRecepcionFisica): {
    tipoDocumentoIdentidad: TipoDocumentoIdentidad;
    numeroDocumento: string;
    tipoPersona: TipoPersona;
  } {
    const tipoDocumentoIdentidad = datos.tipoDocumentoIdentidad ?? 'DNI';
    const numeroDocumento = (datos.numeroDocumento ?? datos.dniSolicitante ?? '').trim().toUpperCase();

    if (!REGEX_DOCUMENTO_IDENTIDAD[tipoDocumentoIdentidad].test(numeroDocumento)) {
      throw new ValidationError({
        invalidParams: [
          {
            name: 'numeroDocumento',
            reason: `El número de ${tipoDocumentoIdentidad} no tiene un formato válido.`,
          },
        ],
      });
    }

    if (!datos.asunto || datos.asunto.trim().length < 5) {
      throw new ValidationError({
        invalidParams: [{ name: 'asunto', reason: 'El asunto debe tener al menos 5 caracteres.' }],
      });
    }

    if (!Number.isInteger(datos.foliosTotales) || datos.foliosTotales <= 0) {
      throw new ValidationError({
        invalidParams: [{ name: 'foliosTotales', reason: 'El número de folios debe ser un entero mayor a 0.' }],
      });
    }

    const tipoPersona: TipoPersona =
      datos.tipoPersona ??
      (tipoDocumentoIdentidad === 'RUC' && !numeroDocumento.startsWith('10') ? 'JURIDICA' : 'NATURAL');

    return { tipoDocumentoIdentidad, numeroDocumento, tipoPersona };
  }

  private async evaluarHorario(ahora: Date): Promise<ResultadoHorarioCorte> {
    const feriados = await this.obtenerFeriados().catch(() => [] as string[]);
    return calcularHorarioCorte(ahora, feriados);
  }

  /**
   * Busca al administrado por (tipo, documento). Si no existe lo registra en
   * sigd_auth.persona + persona_natural / persona_juridica. Para personas
   * naturales actualiza correo y teléfono cuando se declaran en ventanilla.
   */
  private async resolverAdministrado(
    cliente: PoolClient,
    datos: {
      tipoPersona: TipoPersona;
      numeroDocumento: string;
      remitente: string;
      correo: string | null;
      telefono: string | null;
    },
  ): Promise<string> {
    const existente = await cliente.query<{ id_persona: string }>(
      `SELECT p.id_persona
         FROM sigd_auth.persona p
        WHERE p.tipo = $1
          AND p.id_documento = $2
        LIMIT 1`,
      [datos.tipoPersona, datos.numeroDocumento],
    );

    let idPersona = existente.rows[0]?.id_persona;

    if (!idPersona) {
      const nueva = await cliente.query<{ id_persona: string }>(
        `INSERT INTO sigd_auth.persona (tipo, id_documento)
         VALUES ($1, $2)
         ON CONFLICT (tipo, id_documento) DO UPDATE SET id_documento = EXCLUDED.id_documento
         RETURNING id_persona;`,
        [datos.tipoPersona, datos.numeroDocumento],
      );
      idPersona = nueva.rows[0]?.id_persona;
      if (!idPersona) {
        throw new AppError({
          status: 500,
          code: 'PERSONA_REGISTRO_FALLIDO',
          message: 'No se pudo registrar al administrado.',
        });
      }
    }

    if (datos.tipoPersona === 'JURIDICA') {
      await cliente.query(
        `INSERT INTO sigd_auth.persona_juridica (id_persona, razon_social)
         VALUES ($1, $2)
         ON CONFLICT (id_persona) DO NOTHING;`,
        [idPersona, datos.remitente],
      );
    } else {
      await cliente.query(
        `INSERT INTO sigd_auth.persona_natural (id_persona, nombres, apellidos, nombre_completo, correo, telefono)
         VALUES ($1, $2, '', $2, $3, $4)
         ON CONFLICT (id_persona) DO UPDATE
            SET correo   = COALESCE(EXCLUDED.correo, sigd_auth.persona_natural.correo),
                telefono = COALESCE(EXCLUDED.telefono, sigd_auth.persona_natural.telefono);`,
        [idPersona, datos.remitente, datos.correo, datos.telefono],
      );
    }

    return idPersona;
  }

  /**
   * Vincula el expediente con su procedimiento TUPA en sigd_doc.expediente.
   * Se aísla en un SAVEPOINT: en PostgreSQL un error dentro de la transacción
   * la deja abortada, por lo que capturarlo sin SAVEPOINT haría fallar todos
   * los INSERT siguientes. Devuelve el código TUPA vinculado o null.
   */
  private async vincularTupa(
    cliente: PoolClient,
    datos: {
      expedienteId: string;
      cut: string;
      asunto: string;
      solicitanteId: string;
      ahora: Date;
      idTipoTramiteTupa?: string;
      codigoTupa?: string;
    },
  ): Promise<string | null> {
    if (!datos.idTipoTramiteTupa && !datos.codigoTupa) return null;

    await cliente.query('SAVEPOINT sp_vinculo_tupa');
    try {
      const tupaRes = await cliente.query<{ tipo_tramite_id: string; codigo: string }>(
        `SELECT tipo_tramite_id, codigo
           FROM sigd_doc.tipo_tramite_tupa
          WHERE ($1::uuid IS NOT NULL AND tipo_tramite_id = $1::uuid)
             OR ($2::text IS NOT NULL AND (codigo = $2 OR codigo = 'TUPA-' || $2))
          LIMIT 1`,
        [datos.idTipoTramiteTupa ?? null, datos.codigoTupa ?? null],
      );
      const tipoTramite = tupaRes.rows[0];
      if (!tipoTramite) {
        await cliente.query('RELEASE SAVEPOINT sp_vinculo_tupa');
        return null;
      }

      await cliente.query(
        `INSERT INTO sigd_doc.expediente (
           expediente_id, tipo_tramite_id, codigo_expediente, asunto, solicitante_id, estado, fecha_registro
         ) VALUES ($1, $2, $3, $4, $5, 'REGISTRADO', $6)
         ON CONFLICT (codigo_expediente) DO NOTHING;`,
        [
          datos.expedienteId,
          tipoTramite.tipo_tramite_id,
          datos.cut,
          datos.asunto,
          datos.solicitanteId,
          datos.ahora,
        ],
      );
      await cliente.query('RELEASE SAVEPOINT sp_vinculo_tupa');
      return tipoTramite.codigo ?? datos.codigoTupa ?? null;
    } catch (error) {
      await cliente.query('ROLLBACK TO SAVEPOINT sp_vinculo_tupa');
      console.warn(
        `[VentanillaPresencial] No se pudo vincular el TUPA del expediente ${datos.cut}; se registra sin vínculo.`,
        error instanceof Error ? error.message : error,
      );
      return null;
    }
  }
}

function redactarMensajeLegal(horario: ResultadoHorarioCorte): string | null {
  if (!horario.requiereProyeccion) return null;
  const motivo = horario.diaNoHabil ? 'en día no hábil' : 'después de las 16:30 horas';
  return (
    `Documento recibido ${motivo}. Conforme al Art. 138 del TUO de la Ley 27444, ` +
    `surte efectos a partir de las 08:00 horas del ${horario.fechaLegal}.`
  );
}

export default VentanillaPresencialService;
