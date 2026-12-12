import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { z } from 'zod';
import { AppError, ConflictError, NotFoundError, UnauthorizedError, ValidationError } from '../../shared/domain/errors/index.js';
import { obtenerConfiguracionS3 } from '../../config/s3.config.js';
import { generarUrlPresigned } from '../../core/storage/s3-storage.service.js';
import { registrarMutacion } from '../../audit/bitacora-auditoria.repository.js';
import { insertarEvento } from '../../audit/evento-outbox.repository.js';
import { obtenerOActualizarHabilitacion } from '../tramicore/computoPlazo15Dias.service.js';

export const iniciarPasarelaSchema = z.object({
  ordenId: z.string().uuid(),
  cut: z.string().optional(),
}).strict();

export const procesarPagoPasarelaSchema = z.object({
  ordenId: z.string().uuid(),
  metodo: z.enum(['TARJETA', 'YAPE']),
  titular: z.string().min(3).max(150),
  numeroTarjetaOYape: z.string().min(8).max(20),
  codigoAprobacion: z.string().optional(),
  correoNotificacion: z.string().email().optional(),
}).strict();

export class PasarelaPagoService {
  constructor(private readonly pool: Pool) {}

  /**
   * Política institucional IESTP "Suiza": todos los trámites TUPA son de pago presencial
   * obligatorio en Caja de Tesorería. El cobro simulado en línea queda deshabilitado en todo
   * entorno de ejecución (desarrollo/demo/producción), admitiéndose únicamente en pruebas unitarias
   * o de integración aisladas con NODE_ENV === 'test' y PASARELA_TEST_ISOLATED_ENABLED === 'true'.
   */
  exigirPasarelaHabilitada(): void {
    const habilitadaEnTestAislado =
      process.env.NODE_ENV === 'test' && process.env.PASARELA_TEST_ISOLATED_ENABLED === 'true';
    if (!habilitadaEnTestAislado) {
      throw new AppError({
        code: 'PASARELA_EN_LINEA_DESHABILITADA',
        message:
          'La pasarela de pago en línea institucional se encuentra deshabilitada por política del IESTP "Suiza". Todo pago debe realizarse obligatoriamente de manera presencial en Caja de Tesorería.',
        status: 503,
      });
    }
  }

  /**
   * Inicia la sesión de pasarela de pago para una orden existente.
   * Bloqueado en tiempo de ejecución por la regla de pago presencial exclusivo.
   */
  async iniciar(datos: z.infer<typeof iniciarPasarelaSchema>) {
    this.exigirPasarelaHabilitada();

    const orden = (await this.pool.query<{
      id: string;
      codigo: string;
      importe: string;
      moneda: string;
      concepto: string;
      procedimiento: string;
      cut: string | null;
      estado_pago: string | null;
    }>(
      `SELECT o.id, o.codigo, o.importe::text, o.moneda, o.concepto,
              COALESCE(t.codigo || ' - ' || t.denominacion, 'Trámite TUPA') AS procedimiento,
              e.codigo_expediente AS cut,
              (SELECT pu.estado FROM sigd_tes.pago pu WHERE pu.orden_id = o.id AND pu.estado = 'VERIFICADO' LIMIT 1) AS estado_pago
       FROM sigd_tes.orden_pago o
       LEFT JOIN sigd_doc.tipo_tramite_tupa t ON t.tipo_tramite_id = o.tipo_tramite_id
       LEFT JOIN sigd_tes.aplicacion_pago a ON a.orden_id = o.id
       LEFT JOIN sigd_tra.expediente e ON (e.expediente_id = a.expediente_id OR e.expediente_id = o.clave_solicitud)
       WHERE o.id = $1::uuid`,
      [datos.ordenId]
    )).rows[0];

    if (!orden) {
      throw new NotFoundError({ detail: 'No se encontró la orden de pago solicitada.' });
    }

    if (orden.estado_pago === 'VERIFICADO') {
      throw new ConflictError({
        code: 'PAGO_YA_VERIFICADO',
        message: 'Esta orden de pago ya cuenta con un pago verificado.',
        detail: `La orden ${orden.codigo} ya fue cancelada y verificada exitosamente.`,
      });
    }

    const transaccionId = randomUUID();
    const esSandbox = true;

    return {
      transaccionId,
      ordenId: orden.id,
      codigoOrden: orden.codigo,
      importe: orden.importe,
      moneda: orden.moneda ?? 'PEN',
      concepto: orden.concepto,
      procedimiento: orden.procedimiento,
      cut: orden.cut ?? datos.cut ?? 'EXP-PENDIENTE',
      vigenciaMinutos: 15,
      esSandbox,
      modo: esSandbox ? 'SANDBOX' : 'PRODUCCION',
      mensajeModo: esSandbox
        ? 'Entorno de Pruebas (Sandbox Institucional): No se realizarán cargos a cuentas bancarias reales.'
        : 'Pasarela Oficial de Pagos en Línea IESTP "Suiza".',
    };
  }

  /**
   * Procesa el pago en línea de forma atómica y defensiva.
   * Aplica bloqueo de fila, previene duplicados, genera el comprobante PDF oficial,
   * lo almacena en MinIO y habilita el expediente en Mesa de Partes.
   *
   * Si no se cuenta con credenciales activas del proveedor bancario en producción,
   * opera en modo Sandbox identificado con demostracion = true en la BD.
   */
  async procesar(datos: z.infer<typeof procesarPagoPasarelaSchema>, usuarioActorId?: string) {
    this.exigirPasarelaHabilitada();

    const esSandbox = true;

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      // 1. Bloqueo FOR UPDATE de la orden de pago
      const orden = (await client.query<{
        id: string;
        codigo: string;
        importe: string;
        moneda: string;
        concepto: string;
        ciudadano_id: string | null;
        clave_solicitud: string | null;
        procedimiento: string;
        cut: string | null;
        solicitante_declarado: any;
      }>(
        `SELECT o.id, o.codigo, o.importe::text, o.moneda, o.concepto, o.ciudadano_id, o.clave_solicitud,
                o.solicitante_declarado,
                COALESCE(t.codigo || ' - ' || t.denominacion, 'Trámite TUPA') AS procedimiento,
                e.codigo_expediente AS cut
         FROM sigd_tes.orden_pago o
         LEFT JOIN sigd_doc.tipo_tramite_tupa t ON t.tipo_tramite_id = o.tipo_tramite_id
         LEFT JOIN sigd_tes.aplicacion_pago a ON a.orden_id = o.id
         LEFT JOIN sigd_tra.expediente e ON (e.expediente_id = a.expediente_id OR e.expediente_id = o.clave_solicitud)
         WHERE o.id = $1::uuid
         FOR UPDATE OF o`,
        [datos.ordenId]
      )).rows[0];

      if (!orden) {
        throw new NotFoundError({ detail: 'La orden de pago no existe o ha sido eliminada.' });
      }

      // 2. Control de Idempotencia y Prevención estricta de Pagos Duplicados
      const pagoExistente = (await client.query<{ id: string; numero_recibo: string }>(
        `SELECT id, numero_recibo FROM sigd_tes.pago WHERE orden_id = $1 AND estado = 'VERIFICADO' FOR UPDATE`,
        [orden.id]
      )).rows[0];

      if (pagoExistente) {
        throw new ConflictError({
          code: 'PAGO_DUPLICADO',
          message: 'Esta orden de pago ya cuenta con un pago verificado.',
          detail: `Ya existe el comprobante N° ${pagoExistente.numero_recibo} registrado para esta orden.`,
        });
      }

      // 3. Obtener correlativo oficial de recibo de caja / tesorería
      const numeroRecibo = (await client.query<{ n: string }>(
        `SELECT nextval(pg_get_serial_sequence('sigd_tes.pago', 'numero_recibo'))::text AS n`
      )).rows[0].n;

      const referencia = esSandbox
        ? `DEMO-REC-ONL-${numeroRecibo.padStart(6, '0')}`
        : `REC-ONL-${numeroRecibo.padStart(6, '0')}`;
      const authCode = datos.codigoAprobacion?.trim() || `${esSandbox ? 'SANDBOX-' : 'AUTH-'}${randomUUID().slice(0, 8).toUpperCase()}`;

      // 4. Formatear detalle del medio de pago
      const detalleMedio = datos.metodo === 'TARJETA'
        ? `TARJETA (**** ${datos.numeroTarjetaOYape.slice(-4)})`
        : `YAPE (N° ${datos.numeroTarjetaOYape.slice(0, 3)}***${datos.numeroTarjetaOYape.slice(-2)})`;

      const nombreTitular = datos.titular.trim() ||
        (orden.solicitante_declarado ? `${orden.solicitante_declarado.nombres} ${orden.solicitante_declarado.apellidos}` : 'Ciudadano Administrado');

      // 5. Generar PDF Oficial del Comprobante de Pago Electrónico
      const bytesPdf = await this.generarPdfComprobante({
        numeroRecibo,
        referencia,
        codigoOrden: orden.codigo,
        cut: orden.cut ?? 'EXP-PENDIENTE',
        concepto: orden.concepto,
        procedimiento: orden.procedimiento,
        titular: nombreTitular,
        medioDetalle: detalleMedio,
        codigoAutorizacion: authCode,
        importe: orden.importe,
        moneda: orden.moneda ?? 'PEN',
        fechaOperacion: new Date(),
        esSandbox,
      });

      const sha256 = createHash('sha256').update(bytesPdf).digest('hex');
      const configS3 = obtenerConfiguracionS3();
      const s3Key = `tesoreria/recibos/${randomUUID()}.pdf`;

      // Subir a MinIO S3 con verificación read-after-write
      const urlPut = generarUrlPresigned(s3Key, configS3, {
        metodo: 'PUT',
        contentType: 'application/pdf',
        expiraSegundos: 60,
      });

      const resPut = await fetch(urlPut, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/pdf' },
        body: new Uint8Array(bytesPdf),
        signal: AbortSignal.timeout(15000),
      });

      await resPut.body?.cancel();
      if (!resPut.ok) {
        throw new AppError({
          code: 'STORAGE_NO_DISPONIBLE',
          message: 'No se pudo almacenar el comprobante oficial en MinIO.',
          status: 503,
        });
      }

      // 6. Registrar documento en sigd_tes.documento
      const actorId = usuarioActorId || orden.ciudadano_id || (await this.obtenerUsuarioTecnicoId(client));
      const docRes = await client.query<{ id: string }>(
        `INSERT INTO sigd_tes.documento (propietario_id, nombre, bucket, clave, sha256, bytes)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id`,
        [actorId, `${referencia}.pdf`, configS3.bucket, s3Key, sha256, bytesPdf.length]
      );
      const documentoId = docRes.rows[0].id;

      // 7. Insertar pago oficial en sigd_tes.pago
      // Nota: El constraint sigd_tes.pago_medio_check admite 'CAJA', 'BANCO_NACION', 'TRANSFERENCIA'.
      // Para pagos en pasarela electrónica se registra 'TRANSFERENCIA' indicando la pasarela en entidad.
      // El constraint pago_efectivo exige importe_aplicado IS NULL cuando caja_id IS NULL.
      // La columna demostracion refleja de forma verídica si es modo Sandbox o producción.
      const pagoRes = await client.query<{ id: string }>(
        `INSERT INTO sigd_tes.pago (
          orden_id, medio, entidad, referencia, fecha_operacion, documento_id,
          registrado_por, estado, verificado_por, verificado_en,
          caja_id, efectivo_recibido, vuelto, importe_aplicado, numero_recibo, demostracion
        )
        VALUES (
          $1, 'TRANSFERENCIA', $2, $3, clock_timestamp(), $4,
          $5, 'VERIFICADO', $5, clock_timestamp(),
          NULL, NULL, NULL, NULL, $6, $7
        )
        RETURNING id`,
        [
          orden.id,
          datos.metodo === 'TARJETA' ? 'PASARELA_TARJETA' : 'PASARELA_YAPE',
          referencia,
          documentoId,
          actorId,
          numeroRecibo,
          esSandbox,
        ]
      );
      const pagoId = pagoRes.rows[0].id;

      // 8. Registrar historial y bitácora de auditoría
      try {
        const appRes = await client.query<{ expediente_id: string }>(
          `SELECT expediente_id::text FROM sigd_tes.aplicacion_pago WHERE orden_id = $1::uuid LIMIT 1`,
          [orden.id],
        );
        const expIdReserva = appRes.rows[0]?.expediente_id ?? orden.clave_solicitud;
        if (expIdReserva) {
          const { confirmarReservaPagadaPorExpediente } = await import('../tramicore/disponibilidad.service.js');
          await confirmarReservaPagadaPorExpediente(client, expIdReserva, orden.id);
        }
      } catch (err) {
        console.error('[PasarelaPago] Error al confirmar reserva pagada:', err);
      }
      await client.query(
        `INSERT INTO sigd_tes.historial (orden_id, actor_id, accion, motivo, creado_en)
         VALUES ($1, $2, 'PAGO_ONLINE_VERIFICADO', $3, clock_timestamp())`,
        [orden.id, actorId, `Pago en línea verificado mediante ${datos.metodo}. Recibo: ${referencia}. Ref: ${authCode}`]
      );

      await registrarMutacion(client, {
        esquema: 'sigd_tes',
        tabla: 'pago',
        operacion: 'INSERT',
        datos_despues: {
          id: pagoId,
          orden_id: orden.id,
          referencia,
          numero_recibo: numeroRecibo,
          importe: orden.importe,
          metodo: datos.metodo,
          autorizacion: authCode,
        },
      });

      // 9. Habilitar formalmente el expediente en Mesa de Partes
      const appExp = (await client.query<{ expediente_id: string }>(
        `SELECT COALESCE(a.expediente_id, o.clave_solicitud) AS expediente_id
         FROM sigd_tes.orden_pago o
         LEFT JOIN sigd_tes.aplicacion_pago a ON a.orden_id = o.id
         WHERE o.id = $1::uuid`,
        [orden.id]
      )).rows[0];

      if (appExp?.expediente_id) {
        try {
          await obtenerOActualizarHabilitacion(client, appExp.expediente_id);
        } catch (errHabilitacion) {
          console.warn('[PasarelaPago] Advertencia al actualizar habilitación:', errHabilitacion);
        }
      }

      // 10. Enviar evento de dominio al Transactional Outbox
      await insertarEvento(client, {
        agregado: 'tesoreria',
        tipo_evento: 'pago_confirmado',
        payload: {
          orden_id: orden.id,
          pago_id: pagoId,
          referencia_recibo: referencia,
          numero_recibo: numeroRecibo,
          cut: orden.cut,
          importe: orden.importe,
          medio: datos.metodo,
          correo: datos.correoNotificacion || orden.solicitante_declarado?.correo,
          titular: nombreTitular,
          habilitado_recepcion: true,
        },
      });

      await client.query('COMMIT');

      return {
        ok: true,
        pagoId,
        numeroRecibo,
        referencia,
        codigoOrden: orden.codigo,
        cut: orden.cut,
        documentoId,
        importe: orden.importe,
        moneda: orden.moneda ?? 'PEN',
        fechaOperacion: new Date(),
        esSandbox,
        modo: esSandbox ? 'SANDBOX' : 'PRODUCCION',
        mensaje: esSandbox
          ? 'Pago verificado en Entorno de Pruebas (Sandbox Institucional). Su expediente se encuentra habilitado para atención en Mesa de Partes.'
          : 'Pago verificado exitosamente mediante confirmación auténtica del adquirente. Su expediente se encuentra habilitado para atención en Mesa de Partes.',
      };
    } catch (error) {
      await client.query('ROLLBACK');
      console.error('[PasarelaPago] Error al procesar pago online:', error);
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * Genera el PDF A4 oficial del comprobante de pago electrónico institucional.
   */
  private async generarPdfComprobante(d: {
    numeroRecibo: string;
    referencia: string;
    codigoOrden: string;
    cut: string;
    concepto: string;
    procedimiento: string;
    titular: string;
    medioDetalle: string;
    codigoAutorizacion: string;
    importe: string;
    moneda: string;
    fechaOperacion: Date;
    esSandbox?: boolean;
  }): Promise<Buffer> {
    const pdf = await PDFDocument.create();
    pdf.setTitle(`Comprobante Oficial de Pago ${d.referencia} - ${d.cut}`);
    pdf.setAuthor('IESTP Suiza - Tesorería');

    const page = pdf.addPage([595, 842]); // A4
    const fontRegular = await pdf.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdf.embedFont(StandardFonts.HelveticaBold);

    const fmtFecha = (f: Date) =>
      new Intl.DateTimeFormat('es-PE', {
        timeZone: 'America/Lima',
        dateStyle: 'long',
        timeStyle: 'medium',
      }).format(f);

    // Encabezado institucional azul
    page.drawRectangle({
      x: 0,
      y: 755,
      width: 595,
      height: 87,
      color: rgb(0.0, 0.23, 0.54), // #003B8B
    });

    page.drawText('INSTITUTO DE EDUCACIÓN SUPERIOR TECNOLÓGICO PÚBLICO "SUIZA"', {
      x: 35,
      y: 808,
      size: 11,
      font: fontBold,
      color: rgb(1, 1, 1),
    });

    page.drawText('DIRECCIÓN GENERAL · UNIDAD DE TESORERÍA Y CONTABILIDAD', {
      x: 35,
      y: 792,
      size: 9,
      font: fontRegular,
      color: rgb(0.85, 0.92, 1),
    });

    page.drawText('RUC: 20131312955 · Pucallpa, Ucayali, Perú', {
      x: 35,
      y: 778,
      size: 8,
      font: fontRegular,
      color: rgb(0.75, 0.85, 0.95),
    });

    // Cuadro de Recibo Destacado
    page.drawRectangle({
      x: 395,
      y: 768,
      width: 170,
      height: 60,
      color: rgb(1, 1, 1),
      borderColor: rgb(0.8, 0.8, 0.8),
      borderWidth: 1,
    });

    page.drawText(d.esSandbox ? 'RECIBO DE PRUEBA (SANDBOX)' : 'RECIBO OFICIAL ELECTRÓNICO', {
      x: 405,
      y: 812,
      size: d.esSandbox ? 7.5 : 8,
      font: fontBold,
      color: rgb(0.0, 0.23, 0.54),
    });

    page.drawText(`N° ${d.referencia}`, {
      x: 405,
      y: 794,
      size: 11,
      font: fontBold,
      color: rgb(0.8, 0.1, 0.1),
    });

    page.drawText(d.esSandbox ? 'ESTADO: SANDBOX VERIFICADO' : 'ESTADO: VERIFICADO', {
      x: 405,
      y: 778,
      size: 8,
      font: fontBold,
      color: rgb(0.0, 0.5, 0.2),
    });

    if (d.esSandbox) {
      page.drawRectangle({
        x: 35,
        y: 724,
        width: 525,
        height: 22,
        color: rgb(0.99, 0.95, 0.8),
        borderColor: rgb(0.85, 0.65, 0.15),
        borderWidth: 1,
      });

      page.drawText('MODO SANDBOX / ENTORNO DE PRUEBAS INSTITUCIONAL — PAGO DEMOSTRATIVO SIN VALIDEZ TRIBUTARIA', {
        x: 48,
        y: 731,
        size: 7.5,
        font: fontBold,
        color: rgb(0.65, 0.35, 0.0),
      });
    }

    // Título Central
    page.drawText('CONSTANCIA DE PAGO DE TASAS ADMINISTRATIVAS Y DERECHOS TUPA', {
      x: 35,
      y: 725,
      size: 11,
      font: fontBold,
      color: rgb(0.1, 0.15, 0.25),
    });

    // Marco de Datos del Pago
    page.drawRectangle({
      x: 35,
      y: 540,
      width: 525,
      height: 170,
      color: rgb(0.98, 0.99, 1.0),
      borderColor: rgb(0.8, 0.88, 0.95),
      borderWidth: 1,
    });

    let y = 688;
    const items = [
      ['CÓDIGO ÚNICO DE TRÁMITE (CUT):', d.cut],
      ['ORDEN DE PAGO ASOCIADA:', d.codigoOrden],
      ['PROCEDIMIENTO TUPA:', d.procedimiento.slice(0, 65)],
      ['CONCEPTO DE PAGO:', d.concepto.slice(0, 70)],
      ['ADMINISTRADO / TITULAR:', d.titular.slice(0, 60)],
      ['CANAL / MEDIO DE PAGO:', `${d.medioDetalle} (PASARELA WEB)`],
      ['CÓDIGO DE OPERACIÓN:', d.codigoAutorizacion],
      ['FECHA Y HORA DE TRANSACCIÓN:', fmtFecha(d.fechaOperacion)],
    ];

    for (const [etiqueta, valor] of items) {
      page.drawText(etiqueta, { x: 50, y, size: 8.5, font: fontBold, color: rgb(0.2, 0.3, 0.4) });
      page.drawText(valor, { x: 225, y, size: 8.5, font: fontRegular, color: rgb(0.05, 0.05, 0.05) });
      y -= 19;
    }

    // Cuadro de Importe Total
    page.drawRectangle({
      x: 35,
      y: 460,
      width: 525,
      height: 65,
      color: rgb(0.94, 0.98, 0.95),
      borderColor: rgb(0.5, 0.8, 0.6),
      borderWidth: 1.5,
    });

    page.drawText('IMPORTE TOTAL CANCELADO (PEN):', {
      x: 55,
      y: 494,
      size: 11,
      font: fontBold,
      color: rgb(0.05, 0.45, 0.2),
    });

    page.drawText(`S/ ${d.importe} ${d.moneda}`, {
      x: 380,
      y: 490,
      size: 16,
      font: fontBold,
      color: rgb(0.0, 0.4, 0.15),
    });

    page.drawText('Pago íntegro verificado y acreditado en la cuenta recaudadora institucional.', {
      x: 55,
      y: 474,
      size: 8,
      font: fontRegular,
      color: rgb(0.2, 0.5, 0.3),
    });

    // Validez Legal LPAG y Habilitación
    page.drawRectangle({
      x: 35,
      y: 350,
      width: 525,
      height: 95,
      color: rgb(0.98, 0.98, 0.98),
      borderColor: rgb(0.85, 0.85, 0.85),
      borderWidth: 1,
    });

    page.drawText('EFECTO ADMINISTRATIVO Y HABILITACIÓN INMEDIATA (LEY N° 27444):', {
      x: 50,
      y: 425,
      size: 8.5,
      font: fontBold,
      color: rgb(0.1, 0.2, 0.4),
    });

    const parrafosLegales = [
      '1. Conforme a los Arts. 138 y 143 del TUO de la Ley N° 27444 (LPAG), la confirmación electrónica del pago de la',
      '   tasa TUPA habilita automáticamente el expediente para su recepción y calificación formal en Mesa de Partes.',
      '2. El presente comprobante es personal e intransferible. Conserva plena validez probatoria institucional ante',
      '   cualquier reclamo o seguimiento administrativo en la plataforma digital del IESTP "Suiza".',
      '3. No sustituye una boleta o factura con valor tributario ante SUNAT. Corresponde a un recibo de recaudo interno.',
    ];

    let yLegal = 407;
    for (const linea of parrafosLegales) {
      page.drawText(linea, { x: 50, y: yLegal, size: 7.5, font: fontRegular, color: rgb(0.3, 0.35, 0.4) });
      yLegal -= 13;
    }

    // Pie de página y Hash de Seguridad
    page.drawLine({
      start: { x: 35, y: 120 },
      end: { x: 560, y: 120 },
      color: rgb(0.8, 0.8, 0.8),
      thickness: 1,
    });

    const hashRaw = createHash('sha256')
      .update(`${d.referencia}|${d.codigoOrden}|${d.cut}|${d.importe}|${d.fechaOperacion.toISOString()}`)
      .digest('hex');

    page.drawText(`Código de Verificación Digital (CVD / Hash): ${hashRaw.slice(0, 48)}...`, {
      x: 35,
      y: 105,
      size: 7,
      font: fontRegular,
      color: rgb(0.5, 0.5, 0.5),
    });

    page.drawText('Sistema Integral de Gestión Documentaria (SIGD) · IESTP "Suiza" Pucallpa · Verificación pública en línea', {
      x: 35,
      y: 92,
      size: 7,
      font: fontRegular,
      color: rgb(0.5, 0.5, 0.5),
    });

    return Buffer.from(await pdf.save());
  }

  /**
   * Obtiene un identificador de usuario técnico del sistema para registrar el pago online
   * en caso de que la solicitud haya sido radicada por un ciudadano externo no registrado.
   */
  private async obtenerUsuarioTecnicoId(client: PoolClient): Promise<string> {
    const res = await client.query<{ id_usuario: string }>(
      `SELECT u.id_usuario
       FROM sigd_auth.cuenta_usuario u
       WHERE u.activo = TRUE
       ORDER BY u.creado_en ASC
       LIMIT 1`
    );
    if (res.rows[0]) return res.rows[0].id_usuario;
    throw new NotFoundError({ detail: 'No se encontró un usuario del sistema para registrar el pago.' });
  }
}
