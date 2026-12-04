import crypto from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { TicketTermicoUtil } from './ticketTermico.util.js';
import { calcularHorarioCorte } from './horarioCorte.util.js';
import { obtenerAreaMesaPartes } from './areaRecepcion.service.js';
import { AppError, ValidationError } from '../../shared/domain/errors/index.js';

export interface DatosRecepcionFisica {
  dniSolicitante: string;
  datosRemitente: string;
  asunto: string;
  foliosTotales: number;
  idOperadorVentanilla?: string;
  tipoDocumentalId?: string;
  codigoTramiteTupa?: string;
}

export interface ResultadoVentanilla {
  expedienteId: string;
  solicitanteId: string;
  cut: string;
  anioFiscal: number;
  fechaRadicacion: string;
  fechaLimite: string;
  ticketImpresion: string;
  tipoTramite: {
    codigo: string;
    denominacion: string;
    unidadOrganica: string;
    plazoDias: number;
  } | null;
  cargo: {
    codigo: string;
    cut: string;
    remitente: string;
    dni: string;
    asunto: string;
    folios: number;
    fechaRecepcion: string;
    fechaLimite: string;
    hashSha256: string;
    qrSeguimientoUrl: string;
  };
}

interface FilaTipoTramite {
  tipo_tramite_id: string;
  codigo: string;
  denominacion: string;
  unidad_organica: string;
  area_responsable_id: string | null;
  plazo_dias: number;
}

export class VentanillaPresencialService {
  constructor(private readonly pool: Pool) {}

  public async registrarExpedienteVentanilla(
    datos: DatosRecepcionFisica,
    clienteTransaccional?: PoolClient,
  ): Promise<ResultadoVentanilla> {
    if (!/^[0-9]{8}$/.test(datos.dniSolicitante)) {
      throw new ValidationError({
        invalidParams: [{ name: 'dniSolicitante', reason: 'El DNI debe contener exactamente 8 dígitos.' }],
      });
    }

    if (!datos.asunto || datos.asunto.trim().length < 5) {
      throw new ValidationError({
        invalidParams: [{ name: 'asunto', reason: 'El asunto debe tener al menos 5 caracteres.' }],
      });
    }

    if (datos.foliosTotales <= 0) {
      throw new ValidationError({
        invalidParams: [{ name: 'foliosTotales', reason: 'El número de folios debe ser mayor a 0.' }],
      });
    }

    const cliente = clienteTransaccional ?? (await this.pool.connect());
    const debeManejarTx = !clienteTransaccional;

    try {
      if (debeManejarTx) await cliente.query('BEGIN');

      const anioActual = new Date().getFullYear();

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

      let solicitanteId: string;
      const personaExistente = await cliente.query<{ id_persona: string }>(
        `SELECT p.id_persona::text AS id_persona
           FROM sigd_auth.persona p
          WHERE p.tipo = 'NATURAL' AND p.id_documento = $1
          LIMIT 1`,
        [datos.dniSolicitante],
      );

      if (personaExistente.rows[0]) {
        solicitanteId = personaExistente.rows[0].id_persona;
      } else {
        const nuevaPersona = await cliente.query<{ id_persona: string }>(
          `INSERT INTO sigd_auth.persona (tipo, id_documento)
           VALUES ('NATURAL', $1)
           RETURNING id_persona::text AS id_persona;`,
          [datos.dniSolicitante],
        );
        solicitanteId = nuevaPersona.rows[0].id_persona;

        await cliente.query(
          `INSERT INTO sigd_auth.persona_natural
             (id_persona, nombres, apellidos, nombre_completo)
           VALUES ($1, $2, '', $2)
           ON CONFLICT (id_persona) DO NOTHING;`,
          [solicitanteId, datos.datosRemitente],
        );
      }

      const tipoDocumentalId = await this.obtenerTipoDocumental(cliente, datos.tipoDocumentalId);
      const tipoTramite = await this.obtenerTipoTramite(cliente, datos.codigoTramiteTupa);
      const plazoDias = tipoTramite?.plazo_dias ?? 30;
      const areaMesaPartesId = await obtenerAreaMesaPartes(cliente);
      if (tipoTramite && !tipoTramite.area_responsable_id) {
        throw new ValidationError({
          invalidParams: [{
            name: 'codigoTramiteTupa',
            reason: `AREA_RESPONSABLE_NO_CONFIGURADA: no existe un área vigente llamada "${tipoTramite.unidad_organica}" en el organigrama.`,
          }],
        });
      }

      const ahora = new Date();
      const horario = calcularHorarioCorte(ahora);
      const fechaLimite = calcularFechaLimite(horario.radicacionLegal, plazoDias);
      const expRes = await cliente.query<{ expediente_id: string }>(
        `INSERT INTO sigd_tra.expediente (
           codigo_expediente,
           numero,
           dni_solicitante,
           tipo_documental_id,
           solicitante_id,
           area_destino_id,
           area_responsable_id,
           estado,
           fecha_radicacion,
           fecha_limite
         ) VALUES (
           $1,
           $1,
           $2,
            $3,
            $4,
            $5::uuid,
            $6::uuid,
           'REGISTRADO',
           $7,
           $8
         ) RETURNING expediente_id;`,
        [
          cut,
          datos.dniSolicitante,
          tipoDocumentalId,
          solicitanteId,
          areaMesaPartesId,
          tipoTramite?.area_responsable_id ?? null,
          horario.radicacionLegal,
          fechaLimite,
        ],
      );
      const expedienteId = expRes.rows[0].expediente_id;

      if (tipoTramite) {
        await cliente.query(
          `INSERT INTO sigd_doc.expediente
             (tipo_tramite_id, codigo_expediente, asunto, area_actual_id, solicitante_id,
              estado, fecha_registro, fecha_limite)
           VALUES (
             $1, $2, $3,
             $4::uuid,
             $5, 'REGISTRADO', $6, $7
           )`,
          [
            tipoTramite.tipo_tramite_id,
            cut,
            datos.asunto,
            areaMesaPartesId,
            solicitanteId,
            ahora,
            fechaLimite,
          ],
        );
      }

      await cliente.query(
        `INSERT INTO sigd_tra.asiento_registro
           (expediente_id, canal_ingreso, asunto, remitente_id, fecha_ingreso)
          VALUES ($1, 'MESA_PRESENCIAL', $2, $3, $4)`,
        [expedienteId, datos.asunto, solicitanteId, ahora],
      );

      await cliente.query(
        `INSERT INTO sigd_tra.tramite
           (expediente_id, codigo_tramite, asunto, estado, creado_en, actualizado_en)
          VALUES ($1, $2, $3, 'REGISTRADO', NOW(), NOW())`,
        [
          expedienteId,
          tipoTramite?.codigo ?? datos.codigoTramiteTupa?.trim().toUpperCase() ?? cut,
          datos.asunto,
        ],
      );

      if (tipoTramite) {
        await cliente.query(
          `INSERT INTO sigd_tra.expediente_documento_folio
             (expediente_id, id_documento, folio_inicio, folio_fin)
           VALUES ($1, $2, 1, $3)`,
          [expedienteId, crypto.randomUUID(), datos.foliosTotales],
        );
      }

      const codigoCargo = `CARGO-${crypto.randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()}`;
      const fechaRecepcion = ahora.toISOString();
      const payloadCargo = {
        codigo: codigoCargo,
        cut,
        expedienteId,
        asunto: datos.asunto,
        remitente: datos.datosRemitente,
        dni: datos.dniSolicitante,
        folios: datos.foliosTotales,
        fechaRecepcion,
        fechaLimite: fechaLimite.toISOString(),
      };
      const hashSeguridad = crypto
        .createHash('sha256')
        .update(JSON.stringify(payloadCargo))
        .digest('hex');
      const qrUrlSeguimiento = `https://sigd.iestp-suiza.edu.pe/consulta/${encodeURIComponent(cut)}`;

      await cliente.query(
        `INSERT INTO sigd_tra.cargo_digital
           (expediente_id, codigo, canal_ingreso, payload, hash_sha256, qr_contenido, emitido_en)
         VALUES ($1, $2, 'MESA_PRESENCIAL', $3::jsonb, $4, $5, $6)`,
        [
          expedienteId,
          codigoCargo,
          JSON.stringify(payloadCargo),
          hashSeguridad,
          qrUrlSeguimiento,
          ahora,
        ],
      );

      const ticketImpresion = TicketTermicoUtil.generarTicketVentanilla({
        cut,
        codigoCargo,
        timestamp: ahora,
        folios: datos.foliosTotales,
        hashSha256: hashSeguridad,
        qrUrlSeguimiento,
      });

      if (debeManejarTx) await cliente.query('COMMIT');

      return {
        expedienteId,
        solicitanteId,
        cut,
        anioFiscal: anioActual,
        fechaRadicacion: ahora.toISOString(),
        fechaLimite: fechaLimite.toISOString(),
        ticketImpresion,
        tipoTramite: tipoTramite
          ? {
              codigo: tipoTramite.codigo,
              denominacion: tipoTramite.denominacion,
              unidadOrganica: tipoTramite.unidad_organica,
              plazoDias: tipoTramite.plazo_dias,
            }
          : null,
        cargo: {
          codigo: codigoCargo,
          cut,
          remitente: datos.datosRemitente,
          dni: datos.dniSolicitante,
          asunto: datos.asunto,
          folios: datos.foliosTotales,
          fechaRecepcion: ahora.toISOString(),
          fechaLimite: fechaLimite.toISOString(),
          hashSha256: hashSeguridad,
          qrSeguimientoUrl: qrUrlSeguimiento,
        },
      };
    } catch (error) {
      if (debeManejarTx) await cliente.query('ROLLBACK');
      throw error;
    } finally {
      if (debeManejarTx) cliente.release();
    }
  }

  private async obtenerTipoTramite(
    cliente: PoolClient,
    codigoTramiteTupa?: string,
  ): Promise<FilaTipoTramite | null> {
    if (!codigoTramiteTupa) return null;
    const codigo = codigoTramiteTupa.trim().toUpperCase();

    const resultado = await cliente.query<FilaTipoTramite>(
      `SELECT tipo.tipo_tramite_id::text AS tipo_tramite_id,
              tipo.codigo,
              tipo.denominacion,
              tipo.unidad_organica,
              area.area_id::text AS area_responsable_id,
              tipo.plazo_dias
         FROM sigd_doc.tipo_tramite_tupa tipo
         LEFT JOIN sigd_org.area area
           ON lower(btrim(area.nombre)) = lower(btrim(tipo.unidad_organica))
          AND area.vigente = TRUE
        WHERE tipo.codigo = $1 AND tipo.vigente = TRUE
        LIMIT 1`,
      [codigo],
    );
    const tipo = resultado.rows[0];
    if (!tipo) {
      throw new ValidationError({
        invalidParams: [
          { name: 'codigoTramiteTupa', reason: 'TIPO_TRAMITE_DESCONOCIDO: el codigo TUPA no existe o esta inactivo.' },
        ],
      });
    }
    return tipo;
  }

  private async obtenerTipoDocumental(
    cliente: PoolClient,
    tipoDocumentalId?: string,
  ): Promise<string> {
    if (tipoDocumentalId && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(tipoDocumentalId)) {
      const configurado = await cliente.query<{ tipo_documental_id: string }>(
        `SELECT tipo_documental_id::text AS tipo_documental_id
           FROM sigd_doc.tipo_documento
          WHERE tipo_documental_id = $1 AND vigente = TRUE`,
        [tipoDocumentalId],
      );
      const id = configurado.rows[0]?.tipo_documental_id;
      if (id) return id;
    }

    const resultado = await cliente.query<{ tipo_documental_id: string }>(
      `SELECT tipo_documental_id::text AS tipo_documental_id
         FROM sigd_doc.tipo_documento
        WHERE codigo = 'SOLICITUD' AND vigente = TRUE
        LIMIT 1`,
    );
    const id = resultado.rows[0]?.tipo_documental_id;
    if (!id) {
      throw new ValidationError({
        invalidParams: [{ name: 'tipoDocumentalId', reason: 'TIPO_DOCUMENTAL_NO_CONFIGURADO: falta el tipo documental SOLICITUD en el catálogo.' }],
      });
    }
    return id;
  }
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

export default VentanillaPresencialService;