import crypto from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../shared/domain/errors/index.js';
import type { ActorDocuCore } from './docucore.auth.js';
import {
  evaluarCompetenciaDocumental,
  obtenerUnidadesVigentesActor,
} from './memorandos.auth.js';
import { MemorandoStorageService } from './memorandoStorage.service.js';
import { PadesVerifierService } from './padesVerifier.service.js';
import type {
  EmitirMemorandoDto,
  EntregaMemorandoDto,
  EstadoEntregaMemorando,
  EventoEntregaMemorandoDto,
  MemorandoInstitucionalDto,
  RegistrarRecepcionAcuseDto,
} from './memorandos.types.js';

export type EstadoRevocacionValidado =
  | 'OCSP_VALIDO'
  | 'CRL_VALIDO'
  | 'REVOCADO'
  | 'REVOCACION_NO_VERIFICABLE';

export interface ParametrosVerificacionRevocacion {
  certificadoPem: string;
  certificadoSerial: string;
  certificadoEmisor: string;
  certificadoThumbprint: string;
}

export interface ResultadoVerificacionRevocacion {
  estado: EstadoRevocacionValidado;
  fuente: string;
  detalle?: string;
}

export interface VerificadorRevocacionCertificado {
  verificar(params: ParametrosVerificacionRevocacion): Promise<ResultadoVerificacionRevocacion>;
}

/**
 * Política fail-closed por defecto cuando no existe respondedor OCSP/CRL configurado en entorno:
 * jamás declara un certificado como "no revocado" sin verificación real.
 */
export class VerificadorRevocacionPorDefecto implements VerificadorRevocacionCertificado {
  public async verificar(): Promise<ResultadoVerificacionRevocacion> {
    return {
      estado: 'REVOCACION_NO_VERIFICABLE',
      fuente: 'SIN_PROVEEDOR_OCSP_CRL_CONFIGURADO',
      detalle:
        'No se dispone de servicio OCSP/CRL institucional configurado para validar en línea la vigencia no revocada del certificado RENIEC.',
    };
  }
}

export interface OpcionesMemorandosEmisionService {
  storage?: MemorandoStorageService;
  padesVerifier?: PadesVerifierService;
  verificadorRevocacion?: VerificadorRevocacionCertificado;
  ahora?: () => Date;
}

function lockKeyEmision(documentoId: string): [number, number] {
  const hash = crypto.createHash('sha256').update(`emitir:${documentoId}`).digest();
  return [hash.readInt32BE(0), hash.readInt32BE(4)];
}

export class MemorandosEmisionService {
  private readonly storage: MemorandoStorageService;
  private readonly padesVerifier: PadesVerifierService;
  private readonly verificadorRevocacion: VerificadorRevocacionCertificado;
  private readonly ahora: () => Date;

  constructor(opciones: OpcionesMemorandosEmisionService = {}) {
    this.storage = opciones.storage ?? new MemorandoStorageService();
    this.padesVerifier = opciones.padesVerifier ?? new PadesVerifierService();
    this.verificadorRevocacion =
      opciones.verificadorRevocacion ?? new VerificadorRevocacionPorDefecto();
    this.ahora = opciones.ahora ?? (() => new Date());
  }

  public async tablasM59YM60Disponibles(db: Pool | PoolClient): Promise<{
    m59: boolean;
    m60: boolean;
  }> {
    const res = await db.query<{ m59: string | null; m60: string | null }>(
      `SELECT to_regclass('sigd_doc.firma_documento_interno')::text AS m59,
              to_regclass('sigd_doc.entrega_documento_interno')::text AS m60`,
    );
    return {
      m59: Boolean(res.rows[0]?.m59),
      m60: Boolean(res.rows[0]?.m60),
    };
  }

  private async construirEntregaDto(
    db: Pool | PoolClient,
    documentoInternoId: string,
    incluirEventos = true,
  ): Promise<EntregaMemorandoDto | null> {
    const resEnt = await db.query<{
      entrega_id: string;
      documento_interno_id: string;
      area_emisora_id: string;
      area_emisora_codigo: string;
      area_emisora_nombre: string;
      area_destinataria_id: string;
      area_destinataria_codigo: string;
      area_destinataria_nombre: string;
      estado_entrega: EstadoEntregaMemorando;
      enviado_por: string;
      enviado_por_nombre: string | null;
      enviado_en: string;
      puesto_a_disposicion_en: string;
      recibido_por: string | null;
      recibido_por_nombre: string | null;
      recibido_en: string | null;
      acuse_por: string | null;
      acuse_por_nombre: string | null;
      acuse_en: string | null;
      observacion_recepcion: string | null;
      outbox_evento_id: string | null;
    }>(
      `SELECT e.entrega_id::text,
              e.documento_interno_id::text,
              e.area_emisora_id::text,
              ae.codigo AS area_emisora_codigo,
              ae.nombre AS area_emisora_nombre,
              e.area_destinataria_id::text,
              ad.codigo AS area_destinataria_codigo,
              ad.nombre AS area_destinataria_nombre,
              e.estado_entrega,
              e.enviado_por::text,
              COALESCE(pne.nombre_completo, cue.usuario) AS enviado_por_nombre,
              e.enviado_en::text,
              e.puesto_a_disposicion_en::text,
              e.recibido_por::text,
              COALESCE(pnr.nombre_completo, cur.usuario) AS recibido_por_nombre,
              e.recibido_en::text,
              e.acuse_por::text,
              COALESCE(pna.nombre_completo, cua.usuario) AS acuse_por_nombre,
              e.acuse_en::text,
              e.observacion_recepcion,
              e.outbox_evento_id::text
         FROM sigd_doc.entrega_documento_interno e
         JOIN sigd_org.area ae ON ae.area_id = e.area_emisora_id
         JOIN sigd_org.area ad ON ad.area_id = e.area_destinataria_id
         JOIN sigd_auth.cuenta_usuario cue ON cue.id_usuario = e.enviado_por
    LEFT JOIN sigd_auth.persona_natural pne ON pne.id_persona = cue.id_persona
    LEFT JOIN sigd_auth.cuenta_usuario cur ON cur.id_usuario = e.recibido_por
    LEFT JOIN sigd_auth.persona_natural pnr ON pnr.id_persona = cur.id_persona
    LEFT JOIN sigd_auth.cuenta_usuario cua ON cua.id_usuario = e.acuse_por
    LEFT JOIN sigd_auth.persona_natural pna ON pna.id_persona = cua.id_persona
        WHERE e.documento_interno_id = $1::uuid`,
      [documentoInternoId],
    );

    if (resEnt.rowCount === 0) return null;
    const entrega = resEnt.rows[0];
    if (!incluirEventos) return entrega;

    const resEv = await db.query<{
      evento_entrega_id: string;
      entrega_id: string;
      documento_interno_id: string;
      tipo_evento: EventoEntregaMemorandoDto['tipo_evento'];
      actor_usuario_id: string;
      actor_nombre: string | null;
      area_actor_id: string | null;
      area_actor_nombre: string | null;
      detalle: Record<string, unknown>;
      correlation_id: string;
      registrado_en: string;
    }>(
      `SELECT ev.evento_entrega_id::text,
              ev.entrega_id::text,
              ev.documento_interno_id::text,
              ev.tipo_evento,
              ev.actor_usuario_id::text,
              COALESCE(pn.nombre_completo, cu.usuario) AS actor_nombre,
              ev.area_actor_id::text,
              ar.nombre AS area_actor_nombre,
              ev.detalle,
              ev.correlation_id::text,
              ev.registrado_en::text
         FROM sigd_doc.entrega_documento_interno_evento ev
         JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = ev.actor_usuario_id
    LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
    LEFT JOIN sigd_org.area ar ON ar.area_id = ev.area_actor_id
        WHERE ev.entrega_id = $1::uuid
        ORDER BY ev.registrado_en ASC`,
      [entrega.entrega_id],
    );

    return {
      ...entrega,
      eventos: resEv.rows,
    };
  }

  /**
   * Transición controlada FIRMADO -> EMITIDO + puesta a disposición institucional + cola Outbox durable.
   * Exige cumplimiento simultáneo de las 12 precondiciones normativas y criptográficas.
   */
  public async emitirMemorando(
    pool: Pool,
    actor: ActorDocuCore,
    documentoInternoId: string,
    dto: EmitirMemorandoDto,
    claveIdempotencia?: string | null,
    correlationId: string = crypto.randomUUID(),
  ): Promise<{
    idempotente: boolean;
    entrega: EntregaMemorandoDto;
    outbox_evento_id: string | null;
    rutadoc_integracion: 'NO_APLICA_AUTONOMO' | 'VINCULO_DOCUMENTAL_SIN_MOVIMIENTO_FSM';
  }> {
    const claveEfectiva = claveIdempotencia?.trim() || dto.clave_idempotencia?.trim() || null;
    if (
      claveIdempotencia &&
      dto.clave_idempotencia &&
      claveIdempotencia.trim() !== dto.clave_idempotencia.trim()
    ) {
      throw new ValidationError({
        invalidParams: [
          {
            name: 'clave_idempotencia',
            reason: 'La cabecera Idempotency-Key no coincide con la clave enviada en el cuerpo.',
          },
        ],
      });
    }

    const { m59, m60 } = await this.tablasM59YM60Disponibles(pool);
    if (!m59 || !m60) {
      throw new AppError({
        status: 501,
        code: !m59 ? 'MIGRACION_59_NO_APLICADA' : 'MIGRACION_60_NO_APLICADA',
        message: !m59
          ? 'La tabla de evidencia de firma M59 no se encuentra aplicada en esta base de datos.'
          : 'La infraestructura de entrega institucional (Migración 60) no se encuentra aplicada aún en esta base de datos.',
      });
    }

    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      const [k1, k2] = lockKeyEmision(documentoInternoId);
      await cliente.query('SELECT pg_advisory_xact_lock($1, $2)', [k1, k2]);

      if (claveEfectiva) {
        const resOtraClave = await cliente.query<{ documento_interno_id: string }>(
          `SELECT documento_interno_id::text
             FROM sigd_doc.entrega_documento_interno
            WHERE clave_idempotencia = $1`,
          [claveEfectiva],
        );
        if (
          (resOtraClave.rowCount ?? 0) > 0 &&
          resOtraClave.rows[0].documento_interno_id !== documentoInternoId
        ) {
          throw new ConflictError({
            code: 'CLAVE_IDEMPOTENCIA_REUTILIZADA',
            message: 'La clave de idempotencia ya fue utilizada para emitir otro memorando.',
          });
        }
      }

      // 1. Bloquear registro de documento interno
      const resDoc = await cliente.query<{
        documento_interno_id: string;
        tipo_documental_id: string;
        tipo_documental_codigo: string;
        area_emisora_id: string;
        area_destinataria_id: string;
        expediente_id: string | null;
        asunto: string;
        estado: string;
        anio_fiscal: number | null;
        numero_correlativo: number | null;
        sigla_emisor: string | null;
        numero_documento: string | null;
        sha256_preliminar: string | null;
        sha256_firmado: string | null;
        cvd: string | null;
      }>(
        `SELECT di.documento_interno_id::text, di.tipo_documental_id::text, td.codigo AS tipo_documental_codigo,
                di.area_emisora_id::text, di.area_destinataria_id::text, di.expediente_id::text,
                di.asunto, di.estado, di.anio_fiscal, di.numero_correlativo, di.sigla_emisor, di.numero_documento,
                di.sha256_preliminar, di.sha256_firmado, di.cvd
           FROM sigd_doc.documento_interno di
           JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = di.tipo_documental_id
          WHERE di.documento_interno_id = $1::uuid
          FOR UPDATE OF di`,
        [documentoInternoId],
      );

      if (resDoc.rowCount === 0) {
        throw new NotFoundError({ detail: 'Documento institucional no encontrado.' });
      }
      const doc = resDoc.rows[0];
      if (doc.tipo_documental_codigo === 'RES') {
        throw new AppError({
          status: 422,
          code: 'EMISION_RESOLUCION_BLOQUEADA_FASE2A',
          message:
            'La emisión oficial de Resoluciones Institucionales (RES) está deshabilitada en Bloque 5B-3 Fase 2A (reservada para Fase 2B).',
        });
      }

      // 2. Verificar competencia institucional + facultad EMITIR
      const compEmitir = await evaluarCompetenciaDocumental(cliente, actor, {
        areaEmisoraId: doc.area_emisora_id,
        tipoDocumentalCodigo: doc.tipo_documental_codigo,
        accion: 'EMITIR',
      });
      if (!compEmitir.autorizado) {
        throw new ForbiddenError({
          code: compEmitir.codigoDenegacion ?? 'SIN_COMPETENCIA_EMISION',
          detail:
            compEmitir.motivoDenegacion ??
            'No posee facultad institucional vigente para emitir memorandos desde esta unidad.',
        });
      }

      // 3. Manejo idempotente si el documento ya se encuentra en EMITIDO
      if (doc.estado === 'EMITIDO') {
        const resEntregaPrev = await cliente.query<{
          clave_idempotencia: string | null;
          outbox_evento_id: string | null;
        }>(
          `SELECT clave_idempotencia, outbox_evento_id::text
             FROM sigd_doc.entrega_documento_interno
            WHERE documento_interno_id = $1::uuid`,
          [documentoInternoId],
        );
        const entregaPrev = resEntregaPrev.rows[0];
        const hashCoincide =
          !dto.sha256_firmado_esperado ||
          (doc.sha256_firmado ?? '').toLowerCase() === dto.sha256_firmado_esperado.toLowerCase();
        const claveCoincide = Boolean(
          claveEfectiva && entregaPrev?.clave_idempotencia === claveEfectiva,
        );

        if (entregaPrev && hashCoincide && claveCoincide) {
          const dtoEntrega = await this.construirEntregaDto(cliente, documentoInternoId, true);
          await cliente.query('COMMIT');
          if (!dtoEntrega) {
            throw new AppError({
              status: 500,
              code: 'INCONSISTENCIA_ENTREGA',
              message: 'Inconsistencia interna al recuperar la entrega emitida.',
            });
          }
          return {
            idempotente: true,
            entrega: dtoEntrega,
            outbox_evento_id: entregaPrev.outbox_evento_id,
            rutadoc_integracion: doc.expediente_id
              ? 'VINCULO_DOCUMENTAL_SIN_MOVIMIENTO_FSM'
              : 'NO_APLICA_AUTONOMO',
          };
        }

        throw new ConflictError({
          code: hashCoincide ? 'CLAVE_IDEMPOTENCIA_REUTILIZADA' : 'EMISION_YA_REALIZADA',
          message: hashCoincide
            ? 'El memorando ya fue emitido previamente bajo otra clave de idempotencia.'
            : 'El memorando ya fue emitido y el hash esperado no coincide con el documento emitido.',
        });
      }

      // 4. Exigir estado estricto FIRMADO (cero saltos de estado)
      if (doc.estado !== 'FIRMADO') {
        throw new ConflictError({
          code: 'TRANSICION_ESTADO_INVALIDA',
          message: `Solo documentos en estado FIRMADO pueden transicionar a EMITIDO (estado actual: ${doc.estado}).`,
        });
      }

      if (
        dto.sha256_firmado_esperado &&
        (doc.sha256_firmado ?? '').toLowerCase() !== dto.sha256_firmado_esperado.toLowerCase()
      ) {
        throw new ConflictError({
          code: 'VERSION_DOCUMENTO_DESACTUALIZADA',
          message:
            'El hash SHA-256 esperado del PDF firmado no coincide con la versión registrada en PostgreSQL.',
        });
      }

      // 5. Validar aprobación institucional oficial de la sigla emisora
      const resSigla = await cliente.query<{
        sigla_documental: string;
        aprobado_oficial: boolean;
      }>(
        `SELECT sigla_documental, aprobado_oficial
           FROM sigd_doc.sigla_documental_area
          WHERE area_id = $1::uuid
          FOR SHARE`,
        [doc.area_emisora_id],
      );
      if (!resSigla.rows[0]?.aprobado_oficial) {
        throw new AppError({
          status: 422,
          code: 'SIGLA_PENDIENTE_APROBACION_OFICIAL',
          message:
            'La emisión oficial está bloqueada porque la sigla documental del área emisora aún no cuenta con aprobación oficial.',
        });
      }

      // 6. Validar numeración oficial, CVD reservado y áreas orgánicas vigentes
      if (!doc.numero_documento || !doc.numero_correlativo || doc.numero_correlativo <= 0) {
        throw new AppError({
          status: 422,
          code: 'NUMERACION_OFICIAL_INCOMPLETA',
          message: 'El documento carece de numeración documental oficial asignada.',
        });
      }
      if (!doc.cvd?.trim()) {
        throw new AppError({
          status: 422,
          code: 'CVD_FALTANTE_O_INCONSISTENTE',
          message: 'El memorando no posee código CVD reservado.',
        });
      }

      const resDest = await cliente.query<{ codigo: string; nombre: string; vigente: boolean }>(
        `SELECT codigo, nombre, vigente FROM sigd_org.area WHERE area_id = $1::uuid`,
        [doc.area_destinataria_id],
      );
      if (resDest.rowCount === 0 || !resDest.rows[0].vigente) {
        throw new AppError({
          status: 422,
          code: 'AREA_DESTINATARIA_INVALIDA',
          message: 'La unidad orgánica destinataria no existe o no se encuentra vigente.',
        });
      }

      if (doc.expediente_id) {
        const resExp = await cliente.query(
          `SELECT 1 FROM sigd_tra.expediente WHERE expediente_id = $1::uuid`,
          [doc.expediente_id],
        );
        if (resExp.rowCount === 0) {
          throw new AppError({
            status: 422,
            code: 'EXPEDIENTE_VINCULADO_INEXISTENTE',
            message: 'El expediente administrativo vinculado al memorando no existe.',
          });
        }
      }

      // 7. Recuperar evidencia WORM de firma digital M59
      const resFirma = await cliente.query<{
        firma_documento_interno_id: string;
        cvd: string;
        firmante_dni: string;
        firmante_nombre: string;
        certificado_emisor: string;
        certificado_serial: string;
        certificado_thumbprint: string;
        certificado_publico_pem: string;
        certificado_valido_desde: string;
        certificado_valido_hasta: string;
        nivel_confianza: string;
        estado_revocacion: string;
        sha256_firmado: string;
      }>(
        `SELECT firma_documento_interno_id::text, cvd, firmante_dni, firmante_nombre,
                certificado_emisor, certificado_serial, certificado_thumbprint,
                certificado_publico_pem, certificado_valido_desde::text,
                certificado_valido_hasta::text, nivel_confianza, estado_revocacion, sha256_firmado
           FROM sigd_doc.firma_documento_interno
          WHERE documento_interno_id = $1::uuid`,
        [documentoInternoId],
      );
      if (resFirma.rowCount === 0) {
        throw new AppError({
          status: 422,
          code: 'EVIDENCIA_FIRMA_AUSENTE',
          message: 'No existe evidencia criptográfica asentada para el memorando.',
        });
      }
      const ev = resFirma.rows[0];
      if (ev.cvd !== doc.cvd || ev.sha256_firmado !== doc.sha256_firmado) {
        throw new AppError({
          status: 422,
          code: 'CVD_O_HASH_INCONSISTENTE',
          message: 'El CVD o SHA-256 firmado no coincide entre documento_interno y firma_documento_interno.',
        });
      }

      // 8. Rechazo terminante de certificados de laboratorio para emisión oficial
      if (
        ev.nivel_confianza !== 'OFICIAL_RENIEC' ||
        ev.certificado_emisor.toUpperCase().includes('TEST_ONLY')
      ) {
        throw new AppError({
          status: 422,
          code: 'FIRMA_LABORATORIO_NO_OFICIAL',
          message:
            'No se puede emitir oficialmente un memorando suscrito con certificado de laboratorio o de pruebas. Se requiere firma digital auténtica con certificado oficial acreditado.',
        });
      }

      // 9. Verificar integridad física del PDF firmado almacenado e inviolado + re-verificación PAdES
      const pdfFirmadoAlmacenado = await this.storage.obtenerPdfFirmado(
        documentoInternoId,
        ev.sha256_firmado,
      );
      const pdfFirmableAlmacenado = await this.storage.obtenerPdfFirmableCvd(documentoInternoId);
      const verifRevalidada = this.padesVerifier.verificarPdfFirmado({
        pdfFirmado: pdfFirmadoAlmacenado,
        pdfPreparadoOriginal: pdfFirmableAlmacenado,
        dniFirmanteEsperado: ev.firmante_dni,
        entorno: process.env.NODE_ENV,
      });

      if (verifRevalidada.esFirmaLaboratorio) {
        throw new AppError({
          status: 422,
          code: 'FIRMA_LABORATORIO_NO_OFICIAL',
          message:
            'El certificado PKCS#7 embebido pertenece a una autoridad de laboratorio/pruebas y no es válido para emisión oficial.',
        });
      }

      // 10. Verificar vigencia temporal del certificado en la fecha de emisión
      const ahora = this.ahora();
      const validoDesde = new Date(ev.certificado_valido_desde);
      const validoHasta = new Date(ev.certificado_valido_hasta);
      if (ahora < validoDesde || ahora > validoHasta) {
        throw new AppError({
          status: 422,
          code: 'CERTIFICADO_EXPIRADO',
          message: 'El certificado utilizado para firmar ya no se encuentra vigente al momento de emitir.',
        });
      }

      // 11. Verificar estado de revocación según política explícita (fail-closed)
      const resRev = await this.verificadorRevocacion.verificar({
        certificadoPem: ev.certificado_publico_pem,
        certificadoSerial: ev.certificado_serial,
        certificadoEmisor: ev.certificado_emisor,
        certificadoThumbprint: ev.certificado_thumbprint,
      });
      if (resRev.estado === 'REVOCADO') {
        throw new AppError({
          status: 422,
          code: 'CERTIFICADO_REVOCADO',
          message: `El certificado digital del firmante figura REVOCADO (${resRev.fuente}). Emisión oficial bloqueada.`,
        });
      }
      if (resRev.estado !== 'OCSP_VALIDO' && resRev.estado !== 'CRL_VALIDO') {
        throw new AppError({
          status: 422,
          code: 'REVOCACION_CERTIFICADO_NO_COMPROBABLE',
          message:
            resRev.detalle ??
            'El estado de revocación (OCSP/CRL) del certificado no pudo comprobarse. Por política institucional fail-closed se bloquea la emisión oficial.',
        });
      }

      // 12. Transición transaccional FIRMADO -> EMITIDO + Outbox + Entrega + Trazabilidad WORM + Auditoría
      await cliente.query(
        `UPDATE sigd_doc.documento_interno
            SET estado = 'EMITIDO',
                emitido_por = $2::uuid,
                emitido_en = clock_timestamp(),
                actualizado_en = clock_timestamp()
          WHERE documento_interno_id = $1::uuid`,
        [documentoInternoId, actor.idUsuario],
      );

      const resOutbox = await cliente.query<{ id_evento: string }>(
        `INSERT INTO sigd_audit.evento_outbox (
           correlation_id, agregado, tipo_evento, payload, estado
         ) VALUES (
           $1::uuid, 'DOCUCORE_MEMORANDO', 'memorando_interno_emitido', $2::jsonb, 'PENDIENTE'
         )
         RETURNING id_evento::text`,
        [
          correlationId,
          JSON.stringify({
            documento_interno_id: documentoInternoId,
            numero_documento: doc.numero_documento,
            cvd: doc.cvd,
            asunto: doc.asunto,
            area_emisora_id: doc.area_emisora_id,
            area_destinataria_id: doc.area_destinataria_id,
            area_destinataria_codigo: resDest.rows[0].codigo,
            area_destinataria_nombre: resDest.rows[0].nombre,
            emitido_por: actor.idUsuario,
            sha256_firmado: ev.sha256_firmado,
            revocacion_fuente: resRev.fuente,
            revocacion_estado: resRev.estado,
            expediente_id: doc.expediente_id,
          }),
        ],
      );
      const outboxEventoId = resOutbox.rows[0].id_evento;

      const resEntIns = await cliente.query<{ entrega_id: string }>(
        `INSERT INTO sigd_doc.entrega_documento_interno (
           documento_interno_id, area_emisora_id, area_destinataria_id,
           estado_entrega, enviado_por, enviado_en, puesto_a_disposicion_en,
           outbox_evento_id, clave_idempotencia, correlation_id
         ) VALUES (
           $1::uuid, $2::uuid, $3::uuid,
           'PUESTO_A_DISPOSICION', $4::uuid, clock_timestamp(), clock_timestamp(),
           $5::uuid, $6, $7::uuid
         )
         RETURNING entrega_id::text`,
        [
          documentoInternoId,
          doc.area_emisora_id,
          doc.area_destinataria_id,
          actor.idUsuario,
          outboxEventoId,
          claveEfectiva,
          correlationId,
        ],
      );
      const entregaId = resEntIns.rows[0].entrega_id;

      await cliente.query(
        `INSERT INTO sigd_doc.entrega_documento_interno_evento (
           entrega_id, documento_interno_id, tipo_evento, actor_usuario_id,
           area_actor_id, detalle, correlation_id
         ) VALUES
         (
           $1::uuid, $2::uuid, 'EMISION_Y_ENVIO', $3::uuid, $4::uuid,
           $5::jsonb, $6::uuid
         ),
         (
           $1::uuid, $2::uuid, 'PUESTA_A_DISPOSICION', $3::uuid, $7::uuid,
           $8::jsonb, $6::uuid
         )`,
        [
          entregaId,
          documentoInternoId,
          actor.idUsuario,
          doc.area_emisora_id,
          JSON.stringify({
            numero_documento: doc.numero_documento,
            cvd: doc.cvd,
            revocacion_estado: resRev.estado,
            revocacion_fuente: resRev.fuente,
            fuente_autoridad: compEmitir.fuenteAutoridad,
          }),
          correlationId,
          doc.area_destinataria_id,
          JSON.stringify({
            canal: 'BANDEJA_INSTITUCIONAL_UNIDAD',
            outbox_evento_id: outboxEventoId,
          }),
        ],
      );

      await cliente.query(
        `INSERT INTO sigd_audit.bitacora_auditoria (
           id_auditoria, correlation_id, usuario_id, esquema, tabla, operacion,
           datos_antes, datos_despues, fecha_hora
         ) VALUES (
           gen_random_uuid(), $1::uuid, $2::uuid, 'sigd_doc', 'documento_interno', 'UPDATE',
           $3::jsonb, $4::jsonb, now()
         )`,
        [
          correlationId,
          actor.idUsuario,
          JSON.stringify({
            documento_interno_id: documentoInternoId,
            estado_anterior: 'FIRMADO',
          }),
          JSON.stringify({
            documento_interno_id: documentoInternoId,
            estado_nuevo: 'EMITIDO',
            entrega_id: entregaId,
            area_destinataria_id: doc.area_destinataria_id,
            cvd: doc.cvd,
            outbox_evento_id: outboxEventoId,
            rutadoc_movimiento_generado: false,
          }),
        ],
      );

      await cliente.query('COMMIT');

      const entregaFinal = await this.construirEntregaDto(pool, documentoInternoId, true);
      if (!entregaFinal) {
        throw new AppError({
          status: 500,
          code: 'INCONSISTENCIA_ENTREGA',
          message: 'No se pudo cargar la entrega institucional recién registrada.',
        });
      }

      return {
        idempotente: false,
        entrega: entregaFinal,
        outbox_evento_id: outboxEventoId,
        rutadoc_integracion: doc.expediente_id
          ? 'VINCULO_DOCUMENTAL_SIN_MOVIMIENTO_FSM'
          : 'NO_APLICA_AUTONOMO',
      };
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      cliente.release();
    }
  }

  /**
   * Bandeja de recepción institucional de memorandos emitidos hacia las unidades del actor.
   */
  public async listarRecibidosPorUnidad(
    pool: Pool,
    actor: ActorDocuCore,
    filtros: { areaId?: string; estadoEntrega?: EstadoEntregaMemorando; limite?: number; offset?: number } = {},
  ): Promise<{ total: number; registros: MemorandoInstitucionalDto[] }> {
    const unidadesActor = await obtenerUnidadesVigentesActor(pool, actor);
    if (filtros.areaId && !unidadesActor.has(filtros.areaId)) {
      throw new ForbiddenError({
        code: 'UNIDAD_DESTINATARIA_FUERA_DE_ALCANCE',
        detail: 'No pertenece o no posee competencias vigentes sobre la unidad orgánica solicitada.',
      });
    }

    const areasDestinoFiltro = filtros.areaId
      ? [filtros.areaId]
      : Array.from(unidadesActor);

    if (areasDestinoFiltro.length === 0) {
      return { total: 0, registros: [] };
    }

    const { m60 } = await this.tablasM59YM60Disponibles(pool);
    const limite = Math.min(Math.max(1, filtros.limite ?? 50), 100);
    const offset = Math.max(0, filtros.offset ?? 0);

    const params: unknown[] = [areasDestinoFiltro];
    let filtroEntregaSql = '';
    if (filtros.estadoEntrega) {
      if (!m60) {
        return { total: 0, registros: [] };
      }
      params.push(filtros.estadoEntrega);
      filtroEntregaSql = `AND ent.estado_entrega = $${params.length}`;
    }

    const joinEntrega = m60
      ? `LEFT JOIN sigd_doc.entrega_documento_interno ent ON ent.documento_interno_id = di.documento_interno_id`
      : '';
    const selectEntrega = m60
      ? `, ent.estado_entrega, ent.enviado_en::text AS enviado_en, ent.recibido_en::text AS recibido_en, ent.acuse_en::text AS acuse_en`
      : `, NULL::text AS estado_entrega, NULL::text AS enviado_en, NULL::text AS recibido_en, NULL::text AS acuse_en`;

    const sqlCount = `
      SELECT count(*) AS total
        FROM sigd_doc.documento_interno di
        ${joinEntrega}
       WHERE di.estado = 'EMITIDO'
         AND di.area_destinataria_id = ANY($1::uuid[])
         ${filtroEntregaSql}
    `;

    const paramsRows = [...params, limite, offset];
    const sqlRows = `
      SELECT di.documento_interno_id::text,
             di.tipo_documental_id::text,
             td.codigo AS tipo_documental_codigo,
             td.nombre AS tipo_documental_nombre,
             di.area_emisora_id::text,
             ae.nombre AS area_emisora_nombre,
             ae.codigo AS area_emisora_codigo,
             di.sigla_emisor,
             sda.sigla_documental AS sigla_area_propuesta,
             sda.aprobado_oficial AS sigla_aprobada_oficial,
             sda.observaciones AS sigla_observaciones,
             di.area_destinataria_id::text,
             ad.nombre AS area_destinataria_nombre,
             ad.codigo AS area_destinataria_codigo,
             di.expediente_id::text,
             exp.codigo_expediente AS expediente_cut,
             di.asunto,
             di.referencia,
             di.creado_por::text,
             COALESCE(pnc.nombre_completo, cuc.usuario) AS creado_por_nombre,
             di.emitido_por::text,
             COALESCE(pne.nombre_completo, cue.usuario) AS emitido_por_nombre,
             di.estado,
             di.creado_en::text,
             di.actualizado_en::text,
             di.emitido_en::text,
             di.firmado_en::text,
             di.anio_fiscal,
             di.numero_correlativo,
             di.numero_documento,
             di.clave_idempotencia,
             di.sha256_preliminar,
             di.sha256_firmado,
             di.cvd
             ${selectEntrega}
        FROM sigd_doc.documento_interno di
        JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = di.tipo_documental_id
        JOIN sigd_org.area ae ON ae.area_id = di.area_emisora_id
   LEFT JOIN sigd_doc.sigla_documental_area sda ON sda.area_id = di.area_emisora_id
        JOIN sigd_org.area ad ON ad.area_id = di.area_destinataria_id
        JOIN sigd_auth.cuenta_usuario cuc ON cuc.id_usuario = di.creado_por
   LEFT JOIN sigd_auth.persona_natural pnc ON pnc.id_persona = cuc.id_persona
   LEFT JOIN sigd_auth.cuenta_usuario cue ON cue.id_usuario = di.emitido_por
   LEFT JOIN sigd_auth.persona_natural pne ON pne.id_persona = cue.id_persona
   LEFT JOIN sigd_tra.expediente exp ON exp.expediente_id = di.expediente_id
        ${joinEntrega}
       WHERE di.estado = 'EMITIDO'
         AND di.area_destinataria_id = ANY($1::uuid[])
         ${filtroEntregaSql}
       ORDER BY COALESCE(di.emitido_en, di.actualizado_en) DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}
    `;

    const [resCount, resRows] = await Promise.all([
      pool.query<{ total: string }>(sqlCount, params),
      pool.query(sqlRows, paramsRows),
    ]);

    return {
      total: parseInt(resCount.rows[0]?.total ?? '0', 10),
      registros: resRows.rows.map((r) => ({
        ...r,
        sigla_aprobada_oficial: r.sigla_aprobada_oficial === true,
        estado: r.estado as MemorandoInstitucionalDto['estado'],
      })),
    };
  }

  /**
   * Consulta el estado de entrega institucional y su línea de eventos WORM (para emisor o destinatario autorizado).
   */
  public async obtenerDetalleEntrega(
    pool: Pool,
    actor: ActorDocuCore,
    documentoInternoId: string,
  ): Promise<EntregaMemorandoDto> {
    const { m60 } = await this.tablasM59YM60Disponibles(pool);
    if (!m60) {
      throw new AppError({
        status: 501,
        code: 'MIGRACION_60_NO_APLICADA',
        message: 'La tabla de entrega institucional (Migración 60) no se encuentra aplicada en esta base de datos.',
      });
    }

    const resDoc = await pool.query<{
      area_emisora_id: string;
      area_destinataria_id: string;
      estado: string;
      creado_por: string;
    }>(
      `SELECT area_emisora_id::text, area_destinataria_id::text, estado, creado_por::text
         FROM sigd_doc.documento_interno
        WHERE documento_interno_id = $1::uuid`,
      [documentoInternoId],
    );
    if (resDoc.rowCount === 0) {
      throw new NotFoundError({ detail: 'Memorando institucional no encontrado.' });
    }
    const doc = resDoc.rows[0];

    const comp = await evaluarCompetenciaDocumental(pool, actor, {
      areaEmisoraId: doc.area_emisora_id,
      areaDestinatariaId: doc.area_destinataria_id,
      estadoDocumento: doc.estado,
      creadoPor: doc.creado_por,
      accion: 'REVISAR',
    });
    if (!comp.autorizado) {
      throw new ForbiddenError({
        code: comp.codigoDenegacion ?? 'ACCESO_DENEGADO_ENTREGA',
        detail: comp.motivoDenegacion ?? 'No posee acceso para consultar la entrega de este documento.',
      });
    }

    if (doc.estado !== 'EMITIDO') {
      throw new NotFoundError({ detail: 'El memorando aún no ha sido emitido ni entregado oficialmente.' });
    }

    const entrega = await this.construirEntregaDto(pool, documentoInternoId, true);
    if (!entrega) {
      throw new NotFoundError({ detail: 'No existe registro de entrega institucional para este documento.' });
    }
    return entrega;
  }

  /**
   * Registra trazabilidad append-only cuando un integrante autorizado del área destinataria
   * consulta o descarga un memorando ya EMITIDO. No falla si M60 no existe o ya registró lectura de este actor.
   */
  public async registrarLecturaSiDestinatario(
    pool: Pool,
    actor: ActorDocuCore,
    documentoInternoId: string,
    canal: 'DETALLE_WEB' | 'DESCARGA_PDF_FIRMADO',
    correlationId: string = crypto.randomUUID(),
  ): Promise<void> {
    const { m60 } = await this.tablasM59YM60Disponibles(pool);
    if (!m60) return;

    const resEnt = await pool.query<{
      entrega_id: string;
      area_destinataria_id: string;
      estado_doc: string;
    }>(
      `SELECT e.entrega_id::text, e.area_destinataria_id::text, di.estado AS estado_doc
         FROM sigd_doc.entrega_documento_interno e
         JOIN sigd_doc.documento_interno di ON di.documento_interno_id = e.documento_interno_id
        WHERE e.documento_interno_id = $1::uuid`,
      [documentoInternoId],
    );
    if (resEnt.rowCount === 0 || resEnt.rows[0].estado_doc !== 'EMITIDO') return;

    const ent = resEnt.rows[0];
    const unidadesActor = await obtenerUnidadesVigentesActor(pool, actor);
    if (!unidadesActor.has(ent.area_destinataria_id)) return;

    const yaRegistrado = await pool.query(
      `SELECT 1
         FROM sigd_doc.entrega_documento_interno_evento
        WHERE entrega_id = $1::uuid
          AND actor_usuario_id = $2::uuid
          AND tipo_evento = 'LECTURA_DESTINATARIO'
          AND detalle->>'canal' = $3
        LIMIT 1`,
      [ent.entrega_id, actor.idUsuario, canal],
    );
    if ((yaRegistrado.rowCount ?? 0) > 0) return;

    await pool.query(
      `INSERT INTO sigd_doc.entrega_documento_interno_evento (
         entrega_id, documento_interno_id, tipo_evento, actor_usuario_id,
         area_actor_id, detalle, correlation_id
       ) VALUES (
         $1::uuid, $2::uuid, 'LECTURA_DESTINATARIO', $3::uuid,
         $4::uuid, $5::jsonb, $6::uuid
       )`,
      [
        ent.entrega_id,
        documentoInternoId,
        actor.idUsuario,
        ent.area_destinataria_id,
        JSON.stringify({ canal }),
        correlationId,
      ],
    );
  }

  /**
   * Confirma la recepción institucional (PUESTO_A_DISPOSICION -> RECIBIDO) desde el área destinataria.
   */
  public async registrarRecepcionMemorando(
    pool: Pool,
    actor: ActorDocuCore,
    documentoInternoId: string,
    dto: RegistrarRecepcionAcuseDto,
    correlationId: string = crypto.randomUUID(),
  ): Promise<{ idempotente: boolean; entrega: EntregaMemorandoDto }> {
    return this.transicionarRecepcionOAcuse(
      pool,
      actor,
      documentoInternoId,
      'RECEPCIONAR',
      dto,
      correlationId,
    );
  }

  /**
   * Registra acuse formal de recibo (PUESTO_A_DISPOSICION | RECIBIDO -> ACUSADO) desde el área destinataria.
   */
  public async registrarAcuseMemorando(
    pool: Pool,
    actor: ActorDocuCore,
    documentoInternoId: string,
    dto: RegistrarRecepcionAcuseDto,
    correlationId: string = crypto.randomUUID(),
  ): Promise<{ idempotente: boolean; entrega: EntregaMemorandoDto }> {
    return this.transicionarRecepcionOAcuse(
      pool,
      actor,
      documentoInternoId,
      'ACUSAR',
      dto,
      correlationId,
    );
  }

  private async transicionarRecepcionOAcuse(
    pool: Pool,
    actor: ActorDocuCore,
    documentoInternoId: string,
    accion: 'RECEPCIONAR' | 'ACUSAR',
    dto: RegistrarRecepcionAcuseDto,
    correlationId: string,
  ): Promise<{ idempotente: boolean; entrega: EntregaMemorandoDto }> {
    const { m60 } = await this.tablasM59YM60Disponibles(pool);
    if (!m60) {
      throw new AppError({
        status: 501,
        code: 'MIGRACION_60_NO_APLICADA',
        message: 'La tabla de entrega institucional (Migración 60) no se encuentra aplicada en esta base de datos.',
      });
    }

    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');

      const resDoc = await cliente.query<{
        area_emisora_id: string;
        area_destinataria_id: string;
        estado: string;
      }>(
        `SELECT area_emisora_id::text, area_destinataria_id::text, estado
           FROM sigd_doc.documento_interno
          WHERE documento_interno_id = $1::uuid
          FOR SHARE`,
        [documentoInternoId],
      );
      if (resDoc.rowCount === 0) {
        throw new NotFoundError({ detail: 'Memorando institucional no encontrado.' });
      }
      const doc = resDoc.rows[0];

      const comp = await evaluarCompetenciaDocumental(cliente, actor, {
        areaEmisoraId: doc.area_emisora_id,
        areaDestinatariaId: doc.area_destinataria_id,
        estadoDocumento: doc.estado,
        accion,
      });
      if (!comp.autorizado) {
        throw new ForbiddenError({
          code: comp.codigoDenegacion ?? 'RECEPTOR_AREA_NO_AUTORIZADA',
          detail: comp.motivoDenegacion ?? 'No autorizado para confirmar recepción o acuse de este memorando.',
        });
      }

      const resEnt = await cliente.query<{
        entrega_id: string;
        estado_entrega: EstadoEntregaMemorando;
        recibido_por: string | null;
      }>(
        `SELECT entrega_id::text, estado_entrega, recibido_por::text
           FROM sigd_doc.entrega_documento_interno
          WHERE documento_interno_id = $1::uuid
          FOR UPDATE`,
        [documentoInternoId],
      );
      if (resEnt.rowCount === 0) {
        throw new NotFoundError({ detail: 'Registro de entrega institucional no encontrado.' });
      }
      const ent = resEnt.rows[0];

      const yaCumplido =
        accion === 'RECEPCIONAR'
          ? ent.estado_entrega === 'RECIBIDO' || ent.estado_entrega === 'ACUSADO'
          : ent.estado_entrega === 'ACUSADO';

      if (yaCumplido) {
        const dtoExist = await this.construirEntregaDto(cliente, documentoInternoId, true);
        await cliente.query('COMMIT');
        return { idempotente: true, entrega: dtoExist! };
      }

      const observacionLimpia = dto.observacion?.trim() || null;

      if (accion === 'RECEPCIONAR') {
        await cliente.query(
          `UPDATE sigd_doc.entrega_documento_interno
              SET estado_entrega = 'RECIBIDO',
                  recibido_por = $2::uuid,
                  recibido_en = clock_timestamp(),
                  observacion_recepcion = COALESCE($3, observacion_recepcion),
                  actualizado_en = clock_timestamp()
            WHERE entrega_id = $1::uuid`,
          [ent.entrega_id, actor.idUsuario, observacionLimpia],
        );

        await cliente.query(
          `INSERT INTO sigd_doc.entrega_documento_interno_evento (
             entrega_id, documento_interno_id, tipo_evento, actor_usuario_id,
             area_actor_id, detalle, correlation_id
           ) VALUES (
             $1::uuid, $2::uuid, 'RECEPCION_CONFIRMADA', $3::uuid,
             $4::uuid, $5::jsonb, $6::uuid
           )`,
          [
            ent.entrega_id,
            documentoInternoId,
            actor.idUsuario,
            doc.area_destinataria_id,
            JSON.stringify({
              observacion: observacionLimpia,
              fuente_autoridad: comp.fuenteAutoridad,
            }),
            correlationId,
          ],
        );
      } else {
        await cliente.query(
          `UPDATE sigd_doc.entrega_documento_interno
              SET estado_entrega = 'ACUSADO',
                  recibido_por = COALESCE(recibido_por, $2::uuid),
                  recibido_en = COALESCE(recibido_en, clock_timestamp()),
                  acuse_por = $2::uuid,
                  acuse_en = clock_timestamp(),
                  observacion_recepcion = COALESCE($3, observacion_recepcion),
                  actualizado_en = clock_timestamp()
            WHERE entrega_id = $1::uuid`,
          [ent.entrega_id, actor.idUsuario, observacionLimpia],
        );

        await cliente.query(
          `INSERT INTO sigd_doc.entrega_documento_interno_evento (
             entrega_id, documento_interno_id, tipo_evento, actor_usuario_id,
             area_actor_id, detalle, correlation_id
           ) VALUES (
             $1::uuid, $2::uuid, 'ACUSE_RECIBO', $3::uuid,
             $4::uuid, $5::jsonb, $6::uuid
           )`,
          [
            ent.entrega_id,
            documentoInternoId,
            actor.idUsuario,
            doc.area_destinataria_id,
            JSON.stringify({
              observacion: observacionLimpia,
              fuente_autoridad: comp.fuenteAutoridad,
            }),
            correlationId,
          ],
        );
      }

      await cliente.query(
        `INSERT INTO sigd_audit.bitacora_auditoria (
           id_auditoria, correlation_id, usuario_id, esquema, tabla, operacion,
           datos_antes, datos_despues, fecha_hora
         ) VALUES (
           gen_random_uuid(), $1::uuid, $2::uuid, 'sigd_doc', 'entrega_documento_interno', 'UPDATE',
           $3::jsonb, $4::jsonb, now()
         )`,
        [
          correlationId,
          actor.idUsuario,
          JSON.stringify({ entrega_id: ent.entrega_id, estado_anterior: ent.estado_entrega }),
          JSON.stringify({
            entrega_id: ent.entrega_id,
            estado_nuevo: accion === 'RECEPCIONAR' ? 'RECIBIDO' : 'ACUSADO',
            area_destinataria_id: doc.area_destinataria_id,
          }),
        ],
      );

      await cliente.query('COMMIT');
      const dtoFinal = await this.construirEntregaDto(pool, documentoInternoId, true);
      return { idempotente: false, entrega: dtoFinal! };
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      cliente.release();
    }
  }
}
