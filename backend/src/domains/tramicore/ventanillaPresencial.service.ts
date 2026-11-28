import crypto from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { TicketTermicoUtil } from './ticketTermico.util.js';
import { CutService } from './cut.service.js';
import { calcularHorarioCorte } from './horarioCorte.util.js';
import { crearProveedorFeriados, type ProveedorFeriados } from './radicacionVirtual.service.js';
import { ValidationError } from '../../shared/domain/errors/index.js';
import { registrarActuacion } from '../rutadoc/derivaciones.service.js';

/**
 * T-BE-TC-06 / Endpoint #15 — Ventanilla Presencial y Cargo de Recepción Física
 * Responsable: Leysglin Riquelmer Rojas Fachin (B_RIQUELMER) / Grupo 2 TramiCore
 *
 * Contrato vigente: las migraciones oficiales 02, 04, 05 y 10 de backend/migraciones.
 * La migración 26 distingue el papel mediante asiento y cargo físico persistentes.
 * La recepción virtual conserva la obligación de adjuntos de la migración 10.
 */

export interface DatosRecepcionFisica {
  dniSolicitante: string;
  datosRemitente: string;
  asunto: string;
  foliosTotales: number;
  correo: string;
  idTipoTramiteTupa: string;
  nombreSolicitante?: string;
  idOperadorVentanilla?: string;
}

export interface ResultadoVentanilla {
  expedienteId: string;
  cut: string;
  anioFiscal: number;
  fechaRadicacion: string;
  fechaRadicacionLegal: string;
  fueraDeHorario: boolean;
  ticketImpresion: string;
  cargo: {
    cut: string;
    remitente: string;
    dni: string;
    asunto: string;
    folios: number;
    fechaRecepcion: string;
    hashSha256: string;
    qrSeguimientoUrl: string;
    operadorId: string;
    operadorNombre: string;
    fechaRadicacionLegal: string;
    fueraDeHorario: boolean;
  };
}

const REGEX_DNI = /^[0-9]{8}$/;
const REGEX_CORREO = /^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$/;

export class VentanillaPresencialService {
  private readonly cutService: CutService;
  private readonly obtenerFeriados: ProveedorFeriados;

  constructor(private readonly pool: Pool, obtenerFeriados?: ProveedorFeriados) {
    this.cutService = new CutService(pool);
    this.obtenerFeriados = obtenerFeriados ?? crearProveedorFeriados(pool);
  }

  public async registrarExpedienteVentanilla(
    datos: DatosRecepcionFisica,
    clienteTransaccional?: PoolClient,
  ): Promise<ResultadoVentanilla> {
    if (!REGEX_DNI.test(datos.dniSolicitante)) {
      throw new ValidationError({
        invalidParams: [{ name: 'dniSolicitante', reason: 'El DNI debe contener exactamente 8 dígitos.' }],
      });
    }

    if (!datos.asunto || datos.asunto.trim().length < 5) {
      throw new ValidationError({
        invalidParams: [{ name: 'asunto', reason: 'El asunto debe tener al menos 5 caracteres.' }],
      });
    }

    if (!Number.isInteger(datos.foliosTotales) || datos.foliosTotales <= 0) {
      throw new ValidationError({
        invalidParams: [{ name: 'foliosTotales', reason: 'El número de folios debe ser mayor a 0.' }],
      });
    }

    if (!datos.correo || !REGEX_CORREO.test(datos.correo)) {
      throw new ValidationError({
        invalidParams: [{ name: 'correo', reason: 'El correo de notificación no tiene un formato válido.' }],
      });
    }

    if (!datos.idTipoTramiteTupa) {
      throw new ValidationError({
        invalidParams: [{ name: 'idTipoTramiteTupa', reason: 'Debe indicar el tipo de trámite TUPA.' }],
      });
    }

    const nombreSolicitante = (datos.nombreSolicitante ?? datos.datosRemitente).trim();
    const correo = datos.correo.trim().toLowerCase();

    const ahora = new Date();
    const horario = calcularHorarioCorte(ahora, await this.obtenerFeriados());
    const anioFiscal = CutService.anioFiscalCorriente(ahora);

    const cliente = clienteTransaccional ?? (await this.pool.connect());
    const debeManejarTx = !clienteTransaccional;

    try {
      if (debeManejarTx) await cliente.query('BEGIN');

      const operador = await cliente.query<{ nombre: string; area_id: string | null }>(
        `SELECT pn.nombre_completo AS nombre, pu.area_id
           FROM sigd_auth.cuenta_usuario cu
           JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
           LEFT JOIN sigd_auth.perfil_usuario pu ON pu.id_usuario = cu.id_usuario
          WHERE cu.id_usuario = $1::uuid AND cu.activo = TRUE`,
        [datos.idOperadorVentanilla ?? null],
      );
      if (!operador.rows[0]) throw new ValidationError({ invalidParams: [
        { name: 'operador', reason: 'Se requiere el operador real de recepción.' },
      ] });

      // 1. Resolver el administrado en el padrón canónico de IdentiCore.
      const persona = await cliente.query<{ id_persona: string }>(
        `SELECT p.id_persona
           FROM sigd_auth.persona p
           JOIN sigd_auth.persona_natural pn USING (id_persona)
          WHERE p.tipo = 'NATURAL' AND p.id_documento = $1`,
        [datos.dniSolicitante],
      );
      const idPersona = persona.rows[0]?.id_persona;
      if (idPersona === undefined) {
        throw new ValidationError({
          invalidParams: [
            {
              name: 'dniSolicitante',
              reason: 'ADMINISTRADO_NO_REGISTRADO: el DNI no corresponde a una persona natural del padrón.',
            },
          ],
        });
      }

      // 2. Verificar que el tipo de trámite TUPA exista y esté vigente.
      const tupa = await cliente.query<{ vigente: boolean }>(
        `SELECT vigente
           FROM sigd_doc.tipo_tramite_tupa
          WHERE tipo_tramite_id = $1::uuid`,
        [datos.idTipoTramiteTupa],
      );
      if (!tupa.rows[0]?.vigente) {
        throw new ValidationError({
          invalidParams: [
            {
              name: 'idTipoTramiteTupa',
              reason: 'TIPO_TRAMITE_DESCONOCIDO: el trámite no existe o no está vigente en el catálogo TUPA.',
            },
          ],
        });
      }

      // 3. Asignación atómica del CUT dentro de la misma transacción.
      const { cut } = await this.cutService.generar(anioFiscal, cliente);

      // 5. Persistir las relaciones oficiales con el mismo UUID y CUT.
      const tipoDocumental = await cliente.query<{ tipo_documental_id: string }>(
        `SELECT tipo_documental_id FROM sigd_doc.tipo_documento
          WHERE codigo = 'SOLICITUD' AND vigente = TRUE`,
      );
      if (!tipoDocumental.rows[0]) {
        throw new Error('Falta el tipo documental SOLICITUD vigente en el catálogo MGD.');
      }
      const expedienteId = crypto.randomUUID();
      const expRes = await cliente.query<{ expediente_id: string }>(
        `INSERT INTO sigd_tra.expediente (
           expediente_id, codigo_expediente, numero, dni_solicitante,
           tipo_documental_id, solicitante_id, tipo_tramite_id,
           nombre_solicitante, correo_notificacion, total_folios,
           fecha_envio_real, fecha_radicacion, fuera_de_horario, area_destino_id
         ) VALUES ($1,$2,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
         RETURNING expediente_id`,
        [
          expedienteId, cut, datos.dniSolicitante,
          tipoDocumental.rows[0].tipo_documental_id, idPersona,
          datos.idTipoTramiteTupa, nombreSolicitante, correo,
          datos.foliosTotales, horario.envioReal,
          horario.radicacionLegal, horario.requiereProyeccion,
          operador.rows[0].area_id,
        ],
      );
      if (expRes.rows[0]?.expediente_id !== expedienteId) {
        throw new Error('La cabecera del trámite no devolvió el expediente esperado.');
      }
      await cliente.query(
        `INSERT INTO sigd_doc.expediente
           (expediente_id, tipo_tramite_id, codigo_expediente, asunto, solicitante_id, area_actual_id)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [expedienteId, datos.idTipoTramiteTupa, cut, datos.asunto, idPersona, operador.rows[0].area_id],
      );
      await cliente.query(
        'INSERT INTO sigd_tra.tramite (expediente_id, asunto) VALUES ($1,$2)',
        [expedienteId, datos.asunto],
      );
      const asiento = await cliente.query<{ id_asiento: string }>(
        `INSERT INTO sigd_tra.asiento_registro
           (expediente_id, fecha_ingreso, canal_ingreso, asunto, remitente_id)
         VALUES ($1,$2,'MESA_PRESENCIAL',$3,$4) RETURNING id_asiento`,
        [expedienteId, horario.envioReal, datos.asunto, idPersona],
      );

      const qrUrlSeguimiento = `https://sigd.iestp-suiza.edu.pe/api/v1/tramites/consulta-publica/${encodeURIComponent(cut)}`;
      const datosCargo = {
        cut, remitente: nombreSolicitante, dni: datos.dniSolicitante,
        asunto: datos.asunto, folios: datos.foliosTotales,
        fechaRecepcion: ahora.toISOString(), fechaRadicacionLegal: horario.radicacionLegal.toISOString(),
        fueraDeHorario: horario.requiereProyeccion, qrSeguimientoUrl: qrUrlSeguimiento,
        operadorId: datos.idOperadorVentanilla!, operadorNombre: operador.rows[0].nombre,
      };
      const contenido = JSON.stringify(datosCargo);
      const hashSeguridad = crypto.createHash('sha256').update(contenido).digest('hex');

      const ticketImpresion = TicketTermicoUtil.generarTicketVentanilla({
        cut,
        timestamp: ahora,
        folios: datos.foliosTotales,
        hashSha256: hashSeguridad,
        qrUrlSeguimiento,
      });

      await cliente.query(
        `INSERT INTO sigd_tra.cargo_fisico
           (expediente_id, id_asiento, operador_id, contenido, hash_sha256, ticket_texto, emitido_en)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [expedienteId, asiento.rows[0].id_asiento, datos.idOperadorVentanilla,
          contenido, hashSeguridad, ticketImpresion, ahora],
      );
      await registrarActuacion(cliente, expedienteId, 'RECEPCION', {}, 'ExpedienteRadicado');

      if (debeManejarTx) await cliente.query('COMMIT');

      return {
        expedienteId,
        cut,
        anioFiscal,
        fechaRadicacion: ahora.toISOString(),
        fechaRadicacionLegal: horario.radicacionLegal.toISOString(),
        fueraDeHorario: horario.requiereProyeccion,
        ticketImpresion,
        cargo: {
          ...datosCargo,
          hashSha256: hashSeguridad,
        },
      };
    } catch (error) {
      if (debeManejarTx) await cliente.query('ROLLBACK');
      throw error;
    } finally {
      if (debeManejarTx) cliente.release();
    }
  }
}

export default VentanillaPresencialService;
