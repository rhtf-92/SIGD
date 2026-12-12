import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { validarDocumentacionTramite, type DocumentoClasificado } from './documentacionTramite.service.js';
import { obtenerConfiguracionS3 } from '../../config/s3.config.js';
import { generarUrlPresigned, validarMagicBytes } from '../../core/storage/s3-storage.service.js';
import { ForbiddenError, UnauthorizedError, ValidationError } from '../../shared/domain/errors/index.js';
import { CutService } from './cut.service.js';
import { calcularHorarioCorte, type ResultadoHorarioCorte } from './horarioCorte.util.js';
import type { RadicacionVirtualInput } from './tramites.schemas.js';
import type { RadicacionPublicaInput } from './radicacionPublica.schemas.js';
import { admisibilidadPublica } from './admisibilidadPublica.js';
import { omitirPagoDemo, MARCA_PAGO_DEMO } from './demoPago.js';
import { AppError } from '../../shared/domain/errors/index.js';
import { registrarMutacion } from '../../audit/bitacora-auditoria.repository.js';
import { insertarEvento } from '../../audit/evento-outbox.repository.js';
import { validarPagoRadicacion,consultarCondicionFinanciera } from '../tesoreria/tesoreria.radicacion.js';
import { registrarOrdenPagoDocumento } from '../tesoreria/ordenPagoPdf.service.js';
import { contarPaginasPdf } from './pdfFoliacion.js';
import { CATALOGO_DOCUMENTAL_POR_CODIGO_INTERNO } from './catalogoDocumentalTupa2026.js';
import { esProcedimientoTarifaVariable, obtenerClasificacionProcedimiento } from './clasificacionCatalogoTupa.js';
import { validarDatosProcedimientoPermitidos } from './futCamposProcedimiento.js';
import { extraerYValidarDatosParticularesDisponibilidad } from './disponibilidad.service.js';
import { expedienteRequierePagoTupa, registrarInicioPlazoPago } from './computoPlazo15Dias.service.js';
import { TokenSeguimientoService } from './tokenSeguimiento.service.js';
import { cifrarSecreto } from '../../shared/crypto/cifradoOutbox.js';
import { getRequestContext } from '../../shared/request-context/request-context.js';
import { crearAlmacenAdjuntosMinioPorDefecto } from '../docucore/documentoAdjuntos.service.js';
import {
  enviarCorreoFutExpediente,
  generarYPersistirFutAutomatico,
  type ResultadoCreacionFutInterno,
  type ResultadoEnvioCorreoFutDTO,
  type ResumenFutExpedienteDTO,
} from './futAutomatico.service.js';

/**
 * T-BE-TC-02 y T-BE-TC-03 Â· Logica de negocio de la radicacion virtual
 * (Mesa de Partes Virtual 24x7, endpoint #14).
 *
 * Garantias que ofrece este servicio:
 *   * La asignacion del CUT ocurre DENTRO de la misma transaccion que la
 *     escritura del expediente. Si algo posterior falla, el ROLLBACK libera el
 *     correlativo y no se quema un numero que el ciudadano nunca vio.
 *   * DocuCore conserva fecha_registro y TramiCore fecha_radicacion. Los alias
 *     internos mantienen la respuesta HTTP existente.
 *   * Expedientes, adjunto, foliacion y asiento se escriben con el mismo cliente.
 *     El cargo se obtiene del asiento, como en la ventanilla presencial.
 */

export interface ResultadoRadicacion {
  expedienteId: string;
  cut: string;
  numeroExpediente?: string;
  anio: number;
  fechaEnvioReal: string;
  fechaRadicacionLegal: string;
  fueraDeHorario: boolean;
  mensajeLegal: string;
  totalFolios: number;
  cargoDigital: {
    codigo: string;
    hashSha256: string;
    qrContenido: string;
  };
  fut?: ResumenFutExpedienteDTO;
  notificacionCorreo?: ResultadoEnvioCorreoFutDTO;
  tokenSeguimiento?: string;
  enlaceSeguro?: string;
  categoriaProcedimiento?: 'TRAMITE' | 'VENTA' | 'ALQUILER';
  areaDestinatariaNombre?: string;
  areaActualNombre?: string;
  etapaActual?: string;
  estadoExpediente?: string;
  proximaAccion?: string;
  esUsuarioExterno?: boolean;
  recursoSolicitado?: string | null;
  fechaSolicitada?: string | null;
  horarioSolicitado?: string | null;
  tesoreria?: {
    estado: string;
    ordenId?: string;
    codigo?: string;
    importe?: string;
    moneda?: string;
    concepto?: string;
    procedimiento?: string;
    fechaEmision?: string;
    fechaVencimiento?: string;
    documentoId?: string;
    mensaje: string;
  };
}

interface FilaExpediente {
  expediente_id: string;
  cut: string;
  fecha_envio_real: Date;
  fecha_radicacion_legal: Date;
  fuera_de_horario: boolean;
  requiereDisponibilidad?: boolean;
  categoriaProcedimiento?: 'TRAMITE' | 'VENTA' | 'ALQUILER';
  areaDestinatariaNombre?: string;
  areaActualNombre?: string;
  recursoSolicitado?: string | null;
}

interface FilaTramiteTupa {
  id_tipo_tramite_tupa: string;
  activo: boolean;
}

/** Origen del calendario de feriados. Inyectable para poder testear sin BD. */
export type ProveedorFeriados = (clienteTransaccional?: PoolClient) => Promise<string[]>;

export class RadicacionVirtualService {
  private readonly cutService: CutService;
  private readonly obtenerFeriados: ProveedorFeriados;
  private readonly tokenSeguimientoService: TokenSeguimientoService;

  constructor(private readonly pool: Pool, obtenerFeriados?: ProveedorFeriados) {
    this.cutService = new CutService(pool);
    this.obtenerFeriados = obtenerFeriados ?? crearProveedorFeriados(pool);
    this.tokenSeguimientoService = new TokenSeguimientoService(pool);
  }

  async radicar(datos: RadicacionVirtualInput, idUsuarioAutenticado: string, now: Date = new Date()): Promise<ResultadoRadicacion> {
    return this.procesar(datos, idUsuarioAutenticado, now);
  }

  async radicarPublico(datos: RadicacionPublicaInput, sesionHash: string, now = new Date()): Promise<ResultadoRadicacion> {
    return this.procesar(datos, null, now, { datos, sesionHash });
  }

  private async procesar(datos: RadicacionVirtualInput, idUsuarioAutenticado: string | null, now: Date,
    publico?: { datos: RadicacionPublicaInput; sesionHash: string }): Promise<ResultadoRadicacion> {
    const cliente = await this.pool.connect();
    let transaccionAbierta = false;
    let demoSinPago = false;
    let futCreado: ResultadoCreacionFutInterno | null = null;
    let s3FutSubido: { bucket: string; s3Key: string } | null = null;
    let enlaceConsultaPublicaFut: string | null = null;

    try {
      await cliente.query('BEGIN');
      transaccionAbierta = true;
      demoSinPago = await omitirPagoDemo(cliente);

      if (publico) {
        const huella = createHash('sha256').update(JSON.stringify(publico.datos)).digest('hex');
        const declarados = { nombres: publico.datos.nombres, apellidos: publico.datos.apellidos,
          tipoDocumento: datos.tipoDocumento, numeroDocumento: datos.numeroDocumento, correo: datos.correo,
          telefono: publico.datos.telefono, declaracionVeracidad: true, aceptaTerminos: true,
          identidad: 'DECLARADA_PENDIENTE_VERIFICACION_INSTITUCIONAL',
          ...(demoSinPago && !datos.ordenPagoId ? { modalidad: MARCA_PAGO_DEMO, estado_economico: 'NO_VERIFICADO' } : {}) };
        await cliente.query(`INSERT INTO sigd_tra.radicacion_publica (sesion_hash, payload_hash, datos_declarados)
          VALUES ($1, $2, $3::jsonb) ON CONFLICT (sesion_hash) DO NOTHING`,
          [publico.sesionHash, huella, JSON.stringify(declarados)]);
        const previa = await cliente.query<{ payload_hash: string; respuesta: ResultadoRadicacion | null }>(
          'SELECT payload_hash, respuesta FROM sigd_tra.radicacion_publica WHERE sesion_hash = $1 FOR UPDATE', [publico.sesionHash]);
        if (previa.rows[0]?.payload_hash !== huella) throw new AppError({ status: 409, code: 'PUBLIC_REQUEST_CHANGED', message: 'Este envío ya fue utilizado con otros datos. Inicie una nueva solicitud.' });
        if (previa.rows[0].respuesta) {
          await cliente.query('COMMIT'); transaccionAbierta = false;
          return previa.rows[0].respuesta;
        }
        const tupa = await cliente.query<{ descripcion: string | null; codigo?: string | null }>(
          'SELECT descripcion, codigo FROM sigd_doc.tipo_tramite_tupa WHERE tipo_tramite_id=$1::uuid AND vigente=TRUE', [datos.idTipoTramiteTupa]);
        const condFinRaw = demoSinPago ? undefined : await consultarCondicionFinanciera(cliente, datos.idTipoTramiteTupa);
        const condFinEfectiva =
          condFinRaw === 'PENDIENTE_VALIDACION' && tupa.rows[0]?.codigo && esProcedimientoTarifaVariable(tupa.rows[0].codigo)
            ? 'TARIFA_VARIABLE' as const
            : condFinRaw;
        const admisibilidad = admisibilidadPublica(tupa.rows[0]?.descripcion ?? null, demoSinPago, condFinEfectiva);
        if (!admisibilidad.habilitado && !(datos.ordenPagoId && condFinRaw === 'SUJETO_PAGO')) throw new AppError({ status: 422, code: 'PUBLIC_PAYMENT_UNAVAILABLE', message: admisibilidad.motivo });
      }

      await this.verificarTipoTramite(cliente, datos.idTipoTramiteTupa);
      const idPersona = publico ? await this.resolverPersonaDeclarada(cliente, publico.datos) : await this.resolverPersonaAutenticada(
        cliente,
        idUsuarioAutenticado!,
        datos.tipoDocumento,
        datos.numeroDocumento,
        datos.nombreSolicitante,
      );
      // File keys identify this submission, not the citizen's right to file again.
      // Serialize identical authenticated retries and recover their committed response
      // from the existing append-only audit, in the same transaction as the CUT.
      const huellaAutenticada = publico ? null : createHash('sha256').update(JSON.stringify(datos)).digest('hex');
      if (!publico) {
        await cliente.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`radicacion:${idUsuarioAutenticado}:${huellaAutenticada}`]);
        const anterior = await cliente.query<{ resultado: ResultadoRadicacion }>(`SELECT datos_despues->'resultado' AS resultado
          FROM sigd_audit.bitacora_auditoria WHERE esquema='sigd_tra' AND tabla='radicacion_virtual'
            AND datos_despues->>'usuario_id'=$1 AND datos_despues->>'huella_solicitud'=$2`,
          [idUsuarioAutenticado, huellaAutenticada]);
        if (anterior.rows.length > 1) throw new AppError({ status: 409, code: 'RADICACION_INCONSISTENTE', message: 'Se requiere revisar la trazabilidad del envío antes de repetirlo.' });
        if (anterior.rows[0]) {
          await cliente.query('COMMIT'); transaccionAbierta = false;
          return anterior.rows[0].resultado;
        }
      }
      const ordenAplicada = await validarPagoRadicacion(cliente, datos.idTipoTramiteTupa, idPersona, idUsuarioAutenticado, datos.ordenPagoId, demoSinPago, publico?.sesionHash);
      if (ordenAplicada) demoSinPago = false;
      // No order outside demo means the financial gate validated gratuity.
      const clasificacion = await this.resolverTipoDocumental(cliente, datos, true, false);
      // Analizar secuencialmente evita cargar varios PDF en memoria a la vez.
      const archivos: Array<{ bucket: string; key: string; paginas: number }> = [];
      for (const doc of datos.documentos) {
        archivos.push(await this.verificarArchivo(doc, publico ? undefined : { cliente, usuario: idUsuarioAutenticado! }));
      }
      const totalFolios = archivos.reduce((total, archivo) => total + archivo.paginas, 0);
      const minimoFolios = datos.documentos.length === 0 ? 0 : 1;
      if (!Number.isSafeInteger(totalFolios) || totalFolios < minimoFolios || totalFolios > 5000) {
        throw new ValidationError({ invalidParams: [{ name: 'documentos', reason: 'El total de páginas PDF supera el límite de 5000 por expediente.' }] });
      }

      const horario = await this.evaluarHorario(now, cliente);
      const { cut, anio } = await this.cutService.generar(anioDeRecepcion(now), cliente);

      const expediente = await this.insertarExpediente(cliente, datos, idPersona, cut, horario, clasificacion.tipoPrincipalId);

      // Generación automática, atómica y transaccional de la Orden de Pago para trámites con tasa TUPA
      let ordenFinalId = ordenAplicada;
      let ordenDetalleGenerada: any = null;

      if (!ordenFinalId && !expediente.requiereDisponibilidad) {
        const tarifasRes = await cliente.query<{ id: string; importe: string; concepto: string; denominacion: string; codigo_tupa: string }>(
          `SELECT f.id, f.importe, f.concepto, t.denominacion, t.codigo as codigo_tupa
           FROM sigd_tes.tarifa f
           JOIN sigd_doc.tipo_tramite_tupa t ON t.tipo_tramite_id = f.tipo_tramite_id
           WHERE f.tipo_tramite_id = $1 AND f.estado = 'VALIDADA'
             AND f.vigente_desde <= (now() AT TIME ZONE 'America/Lima')::date
             AND (f.vigente_hasta IS NULL OR f.vigente_hasta >= (now() AT TIME ZONE 'America/Lima')::date)
           LIMIT 1`,
          [datos.idTipoTramiteTupa]
        );
        if (tarifasRes.rows.length === 1 && Number(tarifasRes.rows[0].importe) > 0) {
          const t = tarifasRes.rows[0];
          const nuevoId = randomUUID();
          const correlativoCut = cut.replace(/^EXP-/i, '').replace(/[^0-9-]/g, '') || nuevoId.slice(0, 8).toUpperCase();
          const codigoOrden = `PAG-${correlativoCut}`;
          const importeStr = Number(t.importe).toFixed(2);
          const declarados = publico ? publico.datos : null;
          await cliente.query(
            `INSERT INTO sigd_tes.orden_pago (
               id, codigo, ciudadano_id, persona_id, tarifa_id, tipo_tramite_id,
               importe, moneda, concepto, clave_solicitud, creado_en, sesion_publica_hash, solicitante_declarado
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'PEN', $8, $9, clock_timestamp(), $10, $11::jsonb)`,
            [
              nuevoId,
              codigoOrden,
              idUsuarioAutenticado ?? null,
              idPersona,
              t.id,
              datos.idTipoTramiteTupa,
              importeStr,
              t.concepto,
              expediente.expediente_id,
              publico?.sesionHash ?? null,
              declarados ? JSON.stringify(declarados) : null,
            ]
          );
          await cliente.query(
            'INSERT INTO sigd_tes.aplicacion_pago(orden_id, expediente_id) VALUES($1, $2)',
            [nuevoId, expediente.expediente_id]
          );
          await registrarMutacion(cliente, {
            esquema: 'sigd_tes',
            tabla: 'orden_pago',
            operacion: 'INSERT',
            datos_despues: {
              id: nuevoId,
              accion: 'ORDEN_AUTOMATICA_RADICACION',
              expediente_id: expediente.expediente_id,
              cut,
              tarifa_id: t.id,
              importe: importeStr,
            },
          });
          ordenFinalId = nuevoId;
          ordenDetalleGenerada = {
            estado: 'PENDIENTE_PAGO',
            ordenId: nuevoId,
            codigo: codigoOrden,
            importe: importeStr,
            moneda: 'PEN',
            concepto: t.concepto,
            procedimiento: t.denominacion,
            mensaje: 'Pague en efectivo en Tesorería indicando el CUT. La orden no acredita pago.',
          };
        }
      } else if (ordenFinalId) {
        await cliente.query('INSERT INTO sigd_tes.aplicacion_pago(orden_id,expediente_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [ordenFinalId, expediente.expediente_id]);
      }

      // FASE 2: Token criptográfico de seguimiento (si es radicación pública) previo a generar FUT, Cargo y Outbox
      let tokenSeguimientoEmitido: string | undefined;
      let enlaceSeguro: string | undefined;
      let enlaceSeguroCifrado: string | undefined;
      let tokenSeguimientoCifrado: string | undefined;
      if (publico) {
        const emitido = await this.tokenSeguimientoService.emitirToken(cliente, expediente.expediente_id);
        tokenSeguimientoEmitido = emitido.token;
        const frontendPublico = (
          process.env.PUBLIC_APP_URL ||
          process.env.FRONTEND_URL ||
          process.env.SIGD_PUBLIC_BASE_URL ||
          process.env.RENDER_EXTERNAL_URL ||
          'https://sigd-renato.onrender.com'
        ).replace(/\/+$/, '');
        enlaceSeguro = `${frontendPublico}/tramites/consulta-publica/${encodeURIComponent(cut)}#token=${emitido.token}`;
        try {
          enlaceSeguroCifrado = cifrarSecreto(enlaceSeguro);
          tokenSeguimientoCifrado = cifrarSecreto(emitido.token);
        } catch (e) {
          console.error('[Transactional Outbox] Advertencia: No se pudo cifrar el secreto de seguimiento.', e);
        }
      }

      // Orden documental y foliación estricta: 1. FUT (folio 1..p) -> 2. Anexos presentados (p+1..p+k)
      let totalFoliosFinal = totalFolios;
      const futTabla = await cliente.query<{ tabla: string | null }>(
        `SELECT to_regclass('sigd_tra.fut_expediente')::text AS tabla`,
      );
      if (futTabla.rows[0]?.tabla) {
        const frontendBase = (
          process.env.PUBLIC_APP_URL ||
          process.env.FRONTEND_URL ||
          process.env.SIGD_PUBLIC_BASE_URL ||
          process.env.RENDER_EXTERNAL_URL ||
          'https://sigd-renato.onrender.com'
        ).replace(/\/+$/, '');
        enlaceConsultaPublicaFut = enlaceSeguro ?? `${frontendBase}/tramites/consulta-publica/${encodeURIComponent(cut)}`;
        const ipOrigen = getRequestContext()?.ip_origen?.trim();
        const veracidadIpHash = ipOrigen ? createHash('sha256').update(ipOrigen).digest('hex') : null;
        const anexosPresentados = datos.documentos.map((doc, idx) => ({
          nombreArchivo: doc.nombreArchivo,
          paginas: archivos[idx]?.paginas ?? doc.paginas ?? null,
          tamanoBytes: doc.tamanoBytes,
          clasificacion: doc.clasificacion ?? null,
          sha256: doc.hashSha256,
        }));
        const estadoPagoFut =
          ordenDetalleGenerada && Number(ordenDetalleGenerada.importe) > 0
            ? ordenDetalleGenerada.estado === 'VERIFICADO'
              ? `Pago verificado en Tesorería · S/ ${Number(ordenDetalleGenerada.importe).toFixed(2)}`
              : `Pago pendiente en Tesorería · S/ ${Number(ordenDetalleGenerada.importe).toFixed(2)}`
            : expediente.requiereDisponibilidad
              ? 'Sujeto a disponibilidad de área'
              : null;

        futCreado = await generarYPersistirFutAutomatico(cliente, {
          expedienteId: expediente.expediente_id,
          cut,
          numeroExpediente: cut,
          anio,
          tipoTramiteId: datos.idTipoTramiteTupa,
          canalRadicacion: publico ? 'MESA_VIRTUAL_PUBLICA' : 'MESA_VIRTUAL_AUTENTICADA',
          fechaPresentacionEfectiva: expediente.fecha_envio_real,
          fechaRadicacionLegal: expediente.fecha_radicacion_legal,
          diferidoPorCorte: horario.requiereProyeccion,
          solicitanteTipoDoc: datos.tipoDocumento,
          solicitanteNumeroDoc: datos.numeroDocumento,
          solicitanteNombre: datos.nombreSolicitante,
          solicitanteNombres: publico?.datos.nombres ?? null,
          solicitanteApellidos: publico?.datos.apellidos ?? null,
          solicitanteCorreo: datos.correo,
          solicitanteTelefono: publico?.datos.telefono ?? datos.telefono ?? null,
          solicitanteDomicilio: datos.domicilio ?? null,
          asunto: datos.asunto,
          descripcionSolicitud: datos.descripcionSolicitud ?? null,
          programaId: datos.programaId ?? null,
          datosProcedimiento: datos.datosProcedimiento ?? null,
          anexosPresentados,
          veracidadVersion: datos.versionDeclaracionVeracidad ?? null,
          veracidadIpHash,
          usuarioActorId: idUsuarioAutenticado,
          enlaceConsultaPublica: enlaceConsultaPublicaFut,
          estadoPagoTexto: estadoPagoFut,
          esDemo: process.env.SIGD_DEMO_MARCA_PDF === 'true',
        });
        s3FutSubido = futCreado.s3Subido;
        totalFoliosFinal = totalFolios + futCreado.resumen.paginas;
      }

      // 2. Anexos presentados por el ciudadano (foliados inmediatamente después del FUT)
      await this.insertarAdjuntos(cliente, expediente.expediente_id, datos, clasificacion.documentosClasificados, archivos, idUsuarioAutenticado);

      const cargo = await this.emitirCargoDigital(cliente, expediente.expediente_id, { ...datos, totalFolios: totalFoliosFinal }, now, cut, idPersona, enlaceSeguro);

      const categoriaProc = expediente.categoriaProcedimiento ?? 'TRAMITE';
      const tienePagoPendiente = Boolean(ordenDetalleGenerada && Number(ordenDetalleGenerada.importe) > 0);
      const etapaActual =
        categoriaProc === 'VENTA'
          ? 'Verificación de stock y disponibilidad'
          : categoriaProc === 'ALQUILER'
            ? 'Verificación de disponibilidad y autorización'
            : tienePagoPendiente
              ? 'Pendiente de pago y recepción formal'
              : 'En espera de recepción formal';
      const estadoExpediente = expediente.requiereDisponibilidad ? 'PENDIENTE_DISPONIBILIDAD' : 'REGISTRADO';
      const proximaAccion =
        categoriaProc === 'VENTA'
          ? `El área de ${expediente.areaDestinatariaNombre ?? 'gestión productiva'} verificará disponibilidad y te notificará antes de habilitar el pago.`
          : categoriaProc === 'ALQUILER'
            ? `El área de ${expediente.areaDestinatariaNombre ?? 'administración'} confirmará disponibilidad del horario y autorización antes de habilitar el pago.`
            : tienePagoPendiente
              ? 'Realiza el pago en Tesorería presentando tu código de orden o CUT. Cuando un funcionario recepcione tu solicitud recibirás tu Cargo de Recepción.'
              : 'Un funcionario de Mesa de Partes recepcionará formalmente tu solicitud y emitirá tu Cargo de Recepción.';

      const datosProcMap = (datos.datosProcedimiento ?? {}) as Record<string, unknown>;
      const fechaSolicitada =
        typeof datosProcMap.fechaSolicitada === 'string'
          ? datosProcMap.fechaSolicitada
          : typeof datosProcMap.fechaEvento === 'string'
            ? datosProcMap.fechaEvento
            : typeof datosProcMap.fecha === 'string'
              ? datosProcMap.fecha
              : null;
      const horarioSolicitado =
        typeof datosProcMap.horarioSolicitado === 'string'
          ? datosProcMap.horarioSolicitado
          : typeof datosProcMap.horario === 'string'
            ? datosProcMap.horario
            : typeof datosProcMap.horaInicio === 'string'
              ? `${datosProcMap.horaInicio}${typeof datosProcMap.horaFin === 'string' ? ` - ${datosProcMap.horaFin}` : ''}`
              : null;

      const resultado: ResultadoRadicacion = {
        expedienteId: expediente.expediente_id,
        cut,
        ...(futCreado ? { numeroExpediente: cut } : {}),
        anio,
        fechaEnvioReal: expediente.fecha_envio_real.toISOString(),
        fechaRadicacionLegal: expediente.fecha_radicacion_legal.toISOString(),
        fueraDeHorario: horario.requiereProyeccion,
        mensajeLegal: redactarMensajeLegal(horario) + (demoSinPago ? ` ${MARCA_PAGO_DEMO}.` : '') + ' Estado económico: NO VERIFICADO. La recepción no acredita pago. Tesorería atiende la condición económica después del CUT.',
        totalFolios: totalFoliosFinal,
        cargoDigital: cargo,
        categoriaProcedimiento: categoriaProc,
        areaDestinatariaNombre: expediente.areaDestinatariaNombre,
        areaActualNombre: expediente.areaActualNombre,
        etapaActual,
        estadoExpediente,
        proximaAccion,
        esUsuarioExterno: Boolean(publico),
        recursoSolicitado: expediente.recursoSolicitado ?? null,
        fechaSolicitada,
        horarioSolicitado,
        ...(futCreado ? { fut: futCreado.resumen } : {}),
        ...(ordenDetalleGenerada ? { tesoreria: ordenDetalleGenerada } : (expediente.requiereDisponibilidad ? {
          tesoreria: {
            estado: 'PENDIENTE_DISPONIBILIDAD',
            mensaje:
              categoriaProc === 'ALQUILER'
                ? 'Pago todavía no habilitado. El área responsable verificará disponibilidad del horario y autorización antes de generar la orden de pago.'
                : 'Pago todavía no habilitado. El área responsable verificará stock y disponibilidad antes de generar la orden de pago.',
          }
        } : {})),
      };

      // Cómputo institucional de los 15 días hábiles para el pago (LPAG Art. 143)
      const { requierePago } = await expedienteRequierePagoTupa(cliente, expediente.expediente_id);
      if (requierePago || ordenFinalId) {
        await registrarInicioPlazoPago(cliente, expediente.expediente_id, ordenFinalId, expediente.fecha_radicacion_legal, now);
        await cliente.query(
          'UPDATE sigd_tra.expediente_habilitacion SET orden_id = $1 WHERE expediente_id = $2 AND orden_id IS NULL',
          [ordenFinalId, expediente.expediente_id]
        );

        if (ordenDetalleGenerada && ordenFinalId) {
          const hab = await cliente.query<{ fecha_vencimiento_pago: Date | null }>(
            'SELECT fecha_vencimiento_pago FROM sigd_tra.expediente_habilitacion WHERE expediente_id = $1',
            [expediente.expediente_id]
          );
          const vencimiento = hab.rows[0]?.fecha_vencimiento_pago ?? new Date(now.getTime() + 15 * 24 * 3600 * 1000);
          ordenDetalleGenerada.fechaVencimiento = vencimiento.toISOString();
          ordenDetalleGenerada.fechaEmision = now.toISOString();

          await cliente.query('SAVEPOINT sp_orden_pago_pdf');
          try {
            const docRes = await registrarOrdenPagoDocumento(cliente, idUsuarioAutenticado, {
              ordenId: ordenFinalId,
              codigoOrden: ordenDetalleGenerada.codigo,
              cut,
              concepto: ordenDetalleGenerada.concepto,
              procedimiento: ordenDetalleGenerada.procedimiento,
              solicitanteNombre: datos.nombreSolicitante,
              solicitanteDocumento: `${datos.tipoDocumento} ${datos.numeroDocumento}`,
              importe: ordenDetalleGenerada.importe,
              moneda: 'PEN',
              fechaEmision: now,
              fechaVencimiento: vencimiento,
              estado: 'PENDIENTE',
            });
            ordenDetalleGenerada.documentoId = docRes.documentoId;
            await cliente.query('RELEASE SAVEPOINT sp_orden_pago_pdf');
          } catch (pdfErr) {
            await cliente.query('ROLLBACK TO SAVEPOINT sp_orden_pago_pdf').catch(() => undefined);
            console.warn('[radicacionVirtual] Advertencia al generar documento PDF de orden de pago:', pdfErr);
          }
          resultado.tesoreria = ordenDetalleGenerada;
        }

        await insertarEvento(cliente, {
          agregado: 'Expediente',
          tipo_evento: 'orden_pago_generada',
          payload: {
            expediente_id: expediente.expediente_id,
            cut,
            orden_id: ordenFinalId ?? null,
            asunto: `Orden de Pago generada para expediente CUT: ${cut}`,
            cuerpo: {
              fechaRadicacionLegal: resultado.fechaRadicacionLegal,
              plazoDiasHabiles: 15,
              ...(enlaceSeguroCifrado ? { enlaceSeguroCifrado, tokenSeguimientoCifrado } : {}),
            },
            ...(publico ? {
              correoDeclarado: publico.datos.correo,
              telefonoDeclarado: publico.datos.telefono,
              nombreDeclarado: publico.datos.nombreSolicitante,
            } : {
              usuario_id: idUsuarioAutenticado,
            }),
          },
        });
      }

      if (publico) {
        if (tokenSeguimientoEmitido && enlaceSeguro) {
          resultado.tokenSeguimiento = tokenSeguimientoEmitido;
          resultado.enlaceSeguro = enlaceSeguro;
        }

        await registrarMutacion(cliente, { esquema: 'sigd_tra', tabla: 'radicacion_publica', operacion: 'INSERT',
          datos_despues: { expediente_id: expediente.expediente_id, cut, solicitante_id: idPersona,
            identidad: 'DECLARADA_PENDIENTE_VERIFICACION_INSTITUCIONAL', declaracionVeracidad: true, aceptaTerminos: true,
            ...(demoSinPago ? { modalidad: MARCA_PAGO_DEMO, estado_economico: 'NO_VERIFICADO' } : {}) } });
        await cliente.query('UPDATE sigd_tra.radicacion_publica SET expediente_id=$2::uuid, respuesta=$3::jsonb WHERE sesion_hash=$1',
          [publico.sesionHash, expediente.expediente_id, JSON.stringify(resultado)]);

        await insertarEvento(cliente, {
          agregado: 'Expediente',
          tipo_evento: 'radicacion_exitosa',
          payload: {
            solicitante_id: idPersona,
            expediente_id: expediente.expediente_id,
            cut,
            asunto: `Trámite radicado exitosamente — CUT: ${cut}`,
            tipo_acto: 'RADICACION_PUBLICO',
            cuerpo: {
              totalFolios: resultado.totalFolios,
              fechaRadicacionLegal: resultado.fechaRadicacionLegal,
              diferidoPorCorte: resultado.fueraDeHorario,
              correoDeclarado: publico.datos.correo,
              telefonoDeclarado: publico.datos.telefono,
              nombreDeclarado: publico.datos.nombreSolicitante,
              enlaceConsultaPublica: `/tramites/consulta-publica/${cut}`,
              notificadoPorCanalFut: Boolean(futCreado),
              ...(enlaceSeguroCifrado ? { enlaceSeguroCifrado, tokenSeguimientoCifrado } : {}),
            },
          },
        });
      } else {
        await registrarMutacion(cliente, { esquema: 'sigd_tra', tabla: 'radicacion_virtual', operacion: 'INSERT',
          datos_despues: { expediente_id: expediente.expediente_id, cut, solicitante_id: idPersona,
            usuario_id: idUsuarioAutenticado, huella_solicitud: huellaAutenticada, resultado,
            identidad: 'SESION_AUTENTICADA',
            ...(demoSinPago ? { modalidad: MARCA_PAGO_DEMO, estado_economico: 'NO_VERIFICADO' } : {}) } });
        await cliente.query(`
          INSERT INTO sigd_tra.vinculacion_expediente_cuenta
            (expediente_id, id_usuario, id_persona, estado, motivo_solicitud, fecha_resolucion)
          VALUES ($1::uuid, $2::uuid, $3::uuid, 'APROBADA', 'Radicación autenticada inicial', now())
          ON CONFLICT (expediente_id, id_usuario) DO NOTHING
        `, [expediente.expediente_id, idUsuarioAutenticado, idPersona]);

        await insertarEvento(cliente, {
          agregado: 'Expediente',
          tipo_evento: 'radicacion_exitosa',
          payload: {
            usuario_id: idUsuarioAutenticado,
            expediente_id: expediente.expediente_id,
            cut,
            asunto: `Trámite radicado exitosamente — CUT: ${cut}`,
            tipo_acto: 'RADICACION_VIRTUAL',
            cuerpo: {
              totalFolios: resultado.totalFolios,
              fechaRadicacionLegal: resultado.fechaRadicacionLegal,
              diferidoPorCorte: resultado.fueraDeHorario,
              notificadoPorCanalFut: Boolean(futCreado),
            },
          },
        });
      }
      await cliente.query('COMMIT');
      transaccionAbierta = false;

      // FASE 2: Envío real de correo con FUT PDF adjunto tras COMMIT.
      // Si falla o no hay proveedor configurado, la radicación y el FUT permanecen válidos y descargables.
      if (futCreado && !futCreado.resumen.reutilizado) {
        try {
          const envioCorreo = await enviarCorreoFutExpediente(this.pool, {
            expedienteId: expediente.expediente_id,
            pdfBytesPrecargados: futCreado.pdfBytes,
            enlaceConsulta: resultado.enlaceSeguro ?? enlaceConsultaPublicaFut,
            solicitadoPorUsuarioId: idUsuarioAutenticado,
          });
          resultado.notificacionCorreo = envioCorreo;
          if (publico?.sesionHash) {
            await this.pool
              .query(
                'UPDATE sigd_tra.radicacion_publica SET respuesta = $2::jsonb WHERE sesion_hash = $1',
                [publico.sesionHash, JSON.stringify(resultado)],
              )
              .catch(() => undefined);
          }
        } catch (errCorreo) {
          console.warn('[radicacionVirtual] Advertencia en envío de correo FUT (radicación preservada):', errCorreo);
        }
      }

      return resultado;
    } catch (error) {
      if (transaccionAbierta) await cliente.query('ROLLBACK');
      if (s3FutSubido) {
        await crearAlmacenAdjuntosMinioPorDefecto()
          .eliminar(s3FutSubido.s3Key, s3FutSubido.bucket)
          .catch(() => undefined);
      }
      // La traduccion de SQLSTATE a respuesta HTTP la hace el middleware de
      // errores de la plataforma (23505 -> 409, 23503 -> 400, P0001 -> 422),
      // de modo que aqui solo se garantiza que la transaccion no queda abierta.
      throw error;
    } finally {
      cliente.release();
    }
  }

  async verificarIdentidadDeclarada(
    datos: Pick<RadicacionPublicaInput, 'tipoDocumento' | 'numeroDocumento' | 'nombres' | 'apellidos' | 'nombreSolicitante'>,
    conexion?: PoolClient,
  ): Promise<{
    requiereVerificacion: boolean;
    idPersona?: string;
    message?: string;
    detail?: string;
  }> {
    if (datos.tipoDocumento === 'RUC') {
      return { requiereVerificacion: false };
    }
    const db = conexion ?? this.pool;
    const docNormalizado = normalizarDocumento(datos.numeroDocumento);
    const existente = await db.query<{
      id_persona: string;
      nombre_completo: string | null;
      tiene_cuenta_activa: boolean;
    }>(
      `SELECT p.id_persona,
              pn.nombre_completo,
              EXISTS (
                SELECT 1
                  FROM sigd_auth.cuenta_usuario cu
                 WHERE cu.id_persona = p.id_persona
                   AND cu.activo = TRUE
              ) AS tiene_cuenta_activa
         FROM sigd_auth.persona p
         LEFT JOIN sigd_auth.persona_natural pn USING (id_persona)
        WHERE p.tipo = 'NATURAL'
          AND p.id_documento = $1
        LIMIT 1`,
      [docNormalizado],
    );

    const fila = existente.rows[0];
    if (!fila) {
      return { requiereVerificacion: false };
    }

    const avisoNeutral = {
      requiereVerificacion: true as const,
      message: 'Necesitamos verificar tus datos',
      detail:
        'Algunos de los datos ingresados podrían estar relacionados con un registro existente en nuestra plataforma. Si ya tienes una cuenta, inicia sesión para continuar con tu solicitud. Si no reconoces este registro o tienes dificultades para acceder, comunícate con nuestro equipo de atención.',
    };

    if (fila.tiene_cuenta_activa || !fila.nombre_completo) {
      return avisoNeutral;
    }

    // Identidad sin cuenta activa (ciudadano externo recurrente o cuenta inactiva):
    // comprobar coincidencia razonable de nombres (ignorando tildes, mayúsculas y variaciones de orden)
    const tokensGuardados = normalizarIdentidad(fila.nombre_completo).split(' ').filter((w) => w.length >= 2);
    const tokensDeclarados = normalizarIdentidad(datos.nombreSolicitante).split(' ').filter((w) => w.length >= 2);
    const coincidenciaExacta = normalizarIdentidad(fila.nombre_completo) === normalizarIdentidad(datos.nombreSolicitante);
    const coincidenciaTokens =
      tokensGuardados.length >= 2 &&
      tokensDeclarados.length >= 2 &&
      (tokensDeclarados.every((t) => tokensGuardados.includes(t)) ||
        tokensGuardados.every((t) => tokensDeclarados.includes(t)));

    if (!coincidenciaExacta && !coincidenciaTokens) {
      return avisoNeutral;
    }

    return { requiereVerificacion: false, idPersona: fila.id_persona };
  }

  async resolverPersonaDeclarada(cliente: PoolClient, datos: Pick<RadicacionPublicaInput,'tipoDocumento'|'numeroDocumento'|'nombres'|'apellidos'|'nombreSolicitante'|'correo'|'telefono'>): Promise<string> {
    // La clave única natural (tipo, id_documento) serializa el primer registro concurrente.
    // Nunca sobrescribe datos de una cuenta existente ni asocia personas solo por correo/teléfono.
    const docNormalizado = normalizarDocumento(datos.numeroDocumento);
    const nueva = await cliente.query<{ id_persona: string }>(`INSERT INTO sigd_auth.persona (tipo, id_documento)
      VALUES ('NATURAL', $1) ON CONFLICT (tipo, id_documento) DO NOTHING RETURNING id_persona`, [docNormalizado]);
    if (nueva.rows[0]) {
      await cliente.query(`INSERT INTO sigd_auth.persona_natural (id_persona,nombres,apellidos,nombre_completo,correo,telefono)
        VALUES ($1::uuid,$2,$3,$4,$5,$6)`, [nueva.rows[0].id_persona, datos.nombres, datos.apellidos, datos.nombreSolicitante, datos.correo, datos.telefono]);
      return nueva.rows[0].id_persona;
    }

    const verificacion = await this.verificarIdentidadDeclarada(datos, cliente);
    if (verificacion.requiereVerificacion || !verificacion.idPersona) {
      throw new AppError({
        status: 409,
        code: 'VERIFICACION_IDENTIDAD_REQUERIDA',
        message: verificacion.message ?? 'Necesitamos verificar tus datos',
        detail:
          verificacion.detail ??
          'Algunos de los datos ingresados podrían estar relacionados con un registro existente en nuestra plataforma. Si ya tienes una cuenta, inicia sesión para continuar con tu solicitud. Si no reconoces este registro o tienes dificultades para acceder, comunícate con nuestro equipo de atención.',
      });
    }

    return verificacion.idPersona;
  }

  private async evaluarHorario(now: Date, cliente: PoolClient): Promise<ResultadoHorarioCorte> {
    const feriados = await this.obtenerFeriados(cliente);
    return calcularHorarioCorte(now, feriados);
  }

  private async verificarTipoTramite(cliente: PoolClient, idTipoTramiteTupa: string): Promise<void> {
    const resultado = await cliente.query<FilaTramiteTupa>(
      `SELECT tipo_tramite_id AS id_tipo_tramite_tupa,
              vigente AS activo
         FROM sigd_doc.tipo_tramite_tupa
        WHERE tipo_tramite_id = $1`,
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
    if (!tipo.activo) {
      throw new ValidationError({
        invalidParams: [
          { name: 'idTipoTramiteTupa', reason: 'TIPO_TRAMITE_INACTIVO: el tramite ya no admite nuevas radicaciones.' },
        ],
      });
    }
  }

  private async resolverPersonaAutenticada(
    cliente: PoolClient,
    idUsuario: string,
    tipoDocumento: string,
    numeroDocumento: string,
    nombreSolicitante: string,
  ): Promise<string> {
    const resultado = await cliente.query<{
      id_persona: string | null;
      id_documento: string | null;
      tipo_persona: string | null;
      nombre_identidad: string | null;
      activo: boolean;
    }>(
      `SELECT c.id_persona,
              p.id_documento,
              p.tipo AS tipo_persona,
              COALESCE(pn.nombre_completo, pj.razon_social) AS nombre_identidad,
              c.activo
         FROM sigd_auth.cuenta_usuario c
         LEFT JOIN sigd_auth.persona p ON p.id_persona = c.id_persona
         LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
         LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = p.id_persona
        WHERE c.id_usuario = $1::uuid
        LIMIT 1`,
      [idUsuario],
    );
    const cuenta = resultado.rows[0];
    if (!cuenta) {
      throw new UnauthorizedError({
        detail: 'La sesión no corresponde a una cuenta vigente.',
      });
    }
    if (
      !cuenta.activo ||
      !cuenta.id_persona ||
      !cuenta.id_documento ||
      !cuenta.tipo_persona ||
      !cuenta.nombre_identidad
    ) {
      throw new ForbiddenError({
        detail: 'La cuenta no está habilitada o no tiene una identidad registrada para radicar.',
      });
    }
    const tipoPersonaEsperado = tipoDocumento === 'RUC' ? 'JURIDICA' : 'NATURAL';
    if (
      normalizarDocumento(cuenta.id_documento) !== normalizarDocumento(numeroDocumento) ||
      cuenta.tipo_persona !== tipoPersonaEsperado ||
      normalizarIdentidad(cuenta.nombre_identidad) !== normalizarIdentidad(nombreSolicitante)
    ) {
      throw new ForbiddenError({
        detail: 'Los datos declarados no coinciden con la identidad vinculada a la sesión.',
      });
    }
    return cuenta.id_persona;
  }

  /** Resuelve la clasificación unívoca para 1 o varios archivos autorizados por la configuración del TUPA. */
  private async resolverTipoDocumental(
    cliente: PoolClient,
    datos: RadicacionVirtualInput,
    demoSinPago = false,
    gratuidadVerificada = false,
  ): Promise<{ tipoPrincipalId: string; documentosClasificados: DocumentoClasificado[] }> {
    if (datos.documentos.length === 0 || datos.documentos.some(d => d.clasificacion || d.requisitoId)) {
      return validarDocumentacionTramite(cliente, datos);
    }
    const tieneMultiples = datos.documentos.length > 1;
    const todosClasificados = datos.documentos.every(
      (d) => Boolean(d.tipoDocumentalId || d.tipoDocumentalCodigo),
    );
    // Si son múltiples archivos y ninguno/no todos tienen clasificación explícita,
    // aborta inmediatamente sin consultar la BD para no asumir orden ni nombres:
    if (tieneMultiples && !todosClasificados) {
      throw new ValidationError({
        invalidParams: [{ name: 'documentos', reason: 'CLASIFICACION_DOCUMENTAL_AMBIGUA: no existe una regla para clasificar varios archivos.' }],
      });
    }

    const resultado = await cliente.query<{ tipo_documental_id: string; tipo_doc_codigo: string; requiere_condicion: boolean; obligatorio: boolean }>(
      `SELECT td.tipo_documental_id,
              td.codigo AS tipo_doc_codigo,
              bool_or(dr.condicion_json_pointer IS NOT NULL) AS requiere_condicion,
              bool_or(r.obligatorio) AS obligatorio
         FROM sigd_doc.requisito r
         JOIN sigd_doc.tipo_documento_requisito dr ON dr.requisito_id = r.requisito_id
         JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = dr.tipo_documental_id
        WHERE r.tipo_tramite_id = $1::uuid AND td.vigente = TRUE
        GROUP BY td.tipo_documental_id, td.codigo`,
      [datos.idTipoTramiteTupa],
    );

    // A validated free procedure need not supply the optional bank voucher.
    // Preserve all other classifications and mandatory document checks.
    if(gratuidadVerificada&&resultado.rows.length===1&&resultado.rows[0].tipo_doc_codigo==='COMPROBANTE_PAGO'&&resultado.rows[0].obligatorio===false&&datos.documentos.every(d=>d.tipoDocumentalCodigo==='FUT'&&!d.tipoDocumentalId)){
      const fut=await cliente.query<{tipo_documental_id:string}>("SELECT tipo_documental_id FROM sigd_doc.tipo_documento WHERE codigo='FUT' AND vigente=TRUE");
      if(fut.rows.length!==1)throw new ValidationError({invalidParams:[{name:'documentos',reason:'No existe una clasificación FUT única para la solicitud gratuita.'}]});
      resultado.rows=[{tipo_documental_id:fut.rows[0].tipo_documental_id,tipo_doc_codigo:'FUT',requiere_condicion:false,obligatorio:false}];
    }
    // Economic clearance was established before calling this resolver.
    // Preserve other requirements; no duplicate bank evidence in the application.
    if (demoSinPago) {
      const pagos = resultado.rows.filter(r => r.tipo_doc_codigo === 'COMPROBANTE_PAGO');
      if (datos.documentos.some(d => d.tipoDocumentalCodigo === 'COMPROBANTE_PAGO' || pagos.some(p => p.tipo_documental_id === d.tipoDocumentalId))) {
        throw new ValidationError({ invalidParams: [{ name: 'documentos', reason: 'El comprobante de pago se gestiona en Tesorería; adjunte la solicitud y los requisitos del procedimiento.' }] });
      }
      resultado.rows = resultado.rows.filter(r => r.tipo_doc_codigo !== 'COMPROBANTE_PAGO');
      if (pagos.length && resultado.rows.length === 0) {
        // SUZ26-035 only configures the optional voucher. A DEMO request is a
        // FUT, never a counterfeit voucher. Resolve the existing canonical type.
        const solicitud = await cliente.query<{ tipo_documental_id: string }>(
          "SELECT tipo_documental_id FROM sigd_doc.tipo_documento WHERE codigo='FUT' AND vigente=TRUE");
        if (solicitud.rows.length !== 1) throw new ValidationError({ invalidParams: [{ name: 'documentos', reason: 'No existe una clasificación FUT única y vigente para la solicitud demostrativa.' }] });
        resultado.rows.push({ tipo_documental_id: solicitud.rows[0].tipo_documental_id, tipo_doc_codigo: 'FUT', requiere_condicion: false, obligatorio: true });
      }
    }

    if (resultado.rows.length === 0) {
      // Sin ficha específica se conserva la recepción general, sin crear requisitos TUPA.
      const general=await cliente.query<{tipo_documental_id:string}>("SELECT tipo_documental_id FROM sigd_doc.tipo_documento WHERE codigo='FUT' AND vigente=TRUE");
      if(general.rows.length===1)resultado.rows.push({tipo_documental_id:general.rows[0].tipo_documental_id,tipo_doc_codigo:'FUT',requiere_condicion:false,obligatorio:false});
    }
    if (resultado.rows.length === 0) {
      throw new ValidationError({
        invalidParams: [{
          name: 'documentos',
          reason: 'CLASIFICACION_DOCUMENTAL_NO_CONFIGURADA: el procedimiento no tiene un tipo documental vigente asociado.',
        }],
      });
    }

    if (resultado.rows.some((r) => r.requiere_condicion)) {
      throw new ValidationError({
        invalidParams: [{
          name: 'documentos',
          reason: 'CLASIFICACION_DOCUMENTAL_AMBIGUA: la arquitectura actual no contiene información suficiente para distinguir los tipos documentales.',
        }],
      });
    }

    // No ignorar una clasificación explícita, tampoco en procedimientos con
    // un único tipo. Si llegan ID y código, ambos deben designar el mismo tipo.
    for (const doc of datos.documentos) {
      const porId = doc.tipoDocumentalId
        ? resultado.rows.find(r => r.tipo_documental_id.toLowerCase() === doc.tipoDocumentalId!.toLowerCase())
        : undefined;
      const porCodigo = doc.tipoDocumentalCodigo
        ? resultado.rows.find(r => r.tipo_doc_codigo?.toUpperCase() === doc.tipoDocumentalCodigo!.toUpperCase())
        : undefined;
      if ((doc.tipoDocumentalId && !porId) || (doc.tipoDocumentalCodigo && !porCodigo) ||
          (porId && porCodigo && porId.tipo_documental_id !== porCodigo.tipo_documental_id)) {
        throw new ValidationError({
          invalidParams: [{ name: 'documentos', reason: 'TIPO_DOCUMENTAL_NO_AUTORIZADO: la clasificación declarada no corresponde al procedimiento o es contradictoria.' }],
        });
      }
    }

    // Caso A: Procedimiento configurado con exactamente 1 tipo documental
    if (resultado.rows.length === 1) {
      if (datos.documentos.length !== 1) {
        throw new ValidationError({
          invalidParams: [{ name: 'documentos', reason: 'CLASIFICACION_DOCUMENTAL_AMBIGUA: no existe una regla para clasificar varios archivos.' }],
        });
      }
      const unico = resultado.rows[0];
      return {
        tipoPrincipalId: unico.tipo_documental_id,
        documentosClasificados: [{ tipoDocumentalId: unico.tipo_documental_id }],
      };
    }

    // Caso B: Procedimiento configurado con múltiples tipos documentales (ej. SUZ26-066 con FUT y COMPROBANTE_PAGO)
    if (datos.documentos.length === 1 && !todosClasificados) {
      throw new ValidationError({
        invalidParams: [{
          name: 'documentos',
          reason: 'CLASIFICACION_DOCUMENTAL_AMBIGUA: la arquitectura actual no contiene información suficiente para distinguir los tipos documentales.',
        }],
      });
    }

    const mapaTipos = new Map<string, typeof resultado.rows[0]>();
    for (const row of resultado.rows) {
      if (row.tipo_documental_id) mapaTipos.set(row.tipo_documental_id.toLowerCase(), row);
      if (row.tipo_doc_codigo) mapaTipos.set(row.tipo_doc_codigo.toUpperCase(), row);
    }

    const tiposAsignados = new Set<string>();
    const documentosClasificados = datos.documentos.map((doc) => {
      const clave = doc.tipoDocumentalId?.toLowerCase() ?? doc.tipoDocumentalCodigo?.toUpperCase();
      const tipo = clave ? mapaTipos.get(clave) : undefined;
      if (!tipo) {
        throw new ValidationError({
          invalidParams: [{
            name: 'documentos',
            reason: `TIPO_DOCUMENTAL_NO_AUTORIZADO: El tipo documental '${clave}' no es válido para este procedimiento.`,
          }],
        });
      }
      if (tiposAsignados.has(tipo.tipo_documental_id)) {
        throw new ValidationError({
          invalidParams: [{
            name: 'documentos',
            reason: `TIPO_DOCUMENTAL_DUPLICADO: Se proporcionó más de un documento para el tipo '${tipo.tipo_doc_codigo}'.`,
          }],
        });
      }
      tiposAsignados.add(tipo.tipo_documental_id);
      return { tipoDocumentalId: tipo.tipo_documental_id };
    });

    const faltantes = resultado.rows.filter((r) => r.obligatorio && !tiposAsignados.has(r.tipo_documental_id));
    if (faltantes.length > 0) {
      throw new ValidationError({
        invalidParams: [{
          name: 'documentos',
          reason: `DOCUMENTOS_FALTANTES: Faltan los siguientes documentos obligatorios: ${faltantes.map(f => f.tipo_doc_codigo).join(', ')}.`,
        }],
      });
    }

    const tipoFut = resultado.rows.find((r) => r.tipo_doc_codigo === 'FUT' && tiposAsignados.has(r.tipo_documental_id));
    const tipoPrincipalId = tipoFut ? tipoFut.tipo_documental_id : documentosClasificados[0].tipoDocumentalId;

    return {
      tipoPrincipalId,
      documentosClasificados,
    };
  }

  private async insertarExpediente(
    cliente: PoolClient,
    datos: RadicacionVirtualInput,
    idPersona: string,
    cut: string,
    horario: ResultadoHorarioCorte,
    tipoDocumentalId: string,
  ): Promise<FilaExpediente> {
    const procFila = datos.idTipoTramiteTupa
      ? await cliente.query<{ codigo: string; denominacion: string }>(
          'SELECT codigo, denominacion FROM sigd_doc.tipo_tramite_tupa WHERE tipo_tramite_id = $1::uuid',
          [datos.idTipoTramiteTupa],
        )
      : { rows: [] };
    const procCodigo = procFila.rows[0]?.codigo ?? '';
    const procDenom = procFila.rows[0]?.denominacion ?? '';
    const configDoc = procCodigo ? CATALOGO_DOCUMENTAL_POR_CODIGO_INTERNO.get(procCodigo.toUpperCase()) : null;
    const clasifProc = procCodigo ? obtenerClasificacionProcedimiento(procCodigo) : undefined;

    // Validación estricta en backend: rechazar campos particulares que no correspondan al procedimiento elegido
    if (procCodigo && datos.datosProcedimiento && Object.keys(datos.datosProcedimiento).length > 0) {
      const errorCampos = validarDatosProcedimientoPermitidos(procCodigo, datos.datosProcedimiento);
      if (errorCampos) {
        throw new ValidationError({
          invalidParams: [{ name: 'datosProcedimiento', reason: errorCampos }],
        });
      }
    }

    const esCertificadoEstudios =
      procCodigo === 'SUZ26-035' ||
      /certificado\s+de\s+estudios\s+superiores/i.test(procDenom);

    const esVentaPichones = procCodigo === 'SUZ26-021' || /pichon/i.test(procDenom);
    const esVentaMangos = procCodigo === 'SUZ26-019' || /mango/i.test(procDenom);
    const esServicioEmpadre = procCodigo === 'SUZ26-029' || /empadre/i.test(procDenom);
    const esVentaBienes =
      clasifProc?.familiaFuncional === 'VENTA' ||
      esVentaPichones ||
      esVentaMangos ||
      esServicioEmpadre ||
      (/\bventa\b/i.test(procDenom) && !/ambulatoria/i.test(procDenom));
    const esAlquiler =
      !esServicioEmpadre &&
      (clasifProc?.familiaFuncional === 'ALQUILER' || /alquiler|ambulatoria/i.test(procDenom));
    const requiereDisponibilidad = clasifProc?.requiereDisponibilidad ?? (esVentaBienes || esAlquiler);
    let tipoOperacionDisp: 'VENTA_BIEN' | 'ALQUILER_ESPACIO' | null = null;
    let recursoDisp: string | null = null;

    let programaId = datos.programaId || null;
    let coordinacionAreaId: string | null = null;
    let programaNombre: string | null = null;
    let programaCodigo: string | null = null;

    if (esCertificadoEstudios && !programaId) {
      throw new ValidationError({
        invalidParams: [{
          name: 'programaId',
          reason: 'Debe seleccionar la carrera o programa de estudios correspondiente al certificado solicitado.',
        }],
      });
    }

    if (programaId) {
      const progRes = await cliente.query<{
        programa_id: string;
        codigo: string;
        nombre: string;
        area_id: string | null;
      }>(
        `SELECT p.programa_id, p.codigo, p.nombre, a.area_id
         FROM sigd_org.programa_estudio p
         LEFT JOIN sigd_org.area a ON a.programa_id = p.programa_id AND a.vigente = TRUE
         WHERE p.programa_id = $1::uuid AND p.vigente = TRUE
         LIMIT 1`,
        [programaId],
      );
      if (progRes.rows.length === 0) {
        throw new ValidationError({
          invalidParams: [{
            name: 'programaId',
            reason: 'El programa de estudios seleccionado no existe o no está vigente.',
          }],
        });
      }
      programaId = progRes.rows[0].programa_id;
      programaCodigo = progRes.rows[0].codigo === 'GAD' ? 'ADE' : progRes.rows[0].codigo;
      programaNombre = progRes.rows[0].nombre;
      coordinacionAreaId = progRes.rows[0].area_id;
    }

    const etiquetaCarrera = programaNombre ? `[Carrera: ${programaNombre} (${programaCodigo})]` : '';
    const asuntoFinal = (etiquetaCarrera && programaNombre && !datos.asunto.includes(programaNombre))
      ? `${datos.asunto} ${etiquetaCarrera}`.trim()
      : datos.asunto;

    let areaDestinoId: string | null = null;
    let areaActualId: string | null = null;

    // Buscar Secretaría Académica (SEC)
    const secFila = await cliente.query<{ area_id: string }>(
      "SELECT area_id FROM sigd_org.area WHERE codigo = 'SEC' AND vigente = TRUE LIMIT 1",
    );
    const secAreaId = secFila.rows[0]?.area_id ?? null;

    if (esVentaMangos) {
      // Mangos: Coordinación de Manejo Forestal (COORD_MFOR)
      const mforFila = await cliente.query<{ area_id: string; programa_id: string }>(
        `SELECT a.area_id, p.programa_id
         FROM sigd_org.area a
         JOIN sigd_org.programa_estudio p ON p.programa_id = a.programa_id
         WHERE a.codigo = 'COORD_MFOR' AND a.vigente = TRUE
         LIMIT 1`
      );
      if (mforFila.rows[0]) {
        areaActualId = mforFila.rows[0].area_id;
        areaDestinoId = mforFila.rows[0].area_id;
        if (!programaId) programaId = mforFila.rows[0].programa_id;
      }
      tipoOperacionDisp = 'VENTA_BIEN';
      recursoDisp = 'Mangos';
    } else if (esVentaBienes || clasifProc?.areaCodigoRouting === 'COORD_PAGR') {
      // Animales, Patos BB, Pichones, Porcino, Vacuno, Galpón Agrícola, Empadre -> Producción Agropecuaria (COORD_PAGR)
      const pagrFila = await cliente.query<{ area_id: string; programa_id: string }>(
        `SELECT a.area_id, p.programa_id
         FROM sigd_org.area a
         JOIN sigd_org.programa_estudio p ON p.programa_id = a.programa_id
         WHERE a.codigo = 'COORD_PAGR' AND a.vigente = TRUE
         LIMIT 1`
      );
      if (pagrFila.rows[0]) {
        areaActualId = pagrFila.rows[0].area_id;
        areaDestinoId = pagrFila.rows[0].area_id;
        if (!programaId) programaId = pagrFila.rows[0].programa_id;
      }
      tipoOperacionDisp = esAlquiler ? 'ALQUILER_ESPACIO' : 'VENTA_BIEN';
      recursoDisp = esVentaPichones ? 'Patos Pichones' : procDenom.replace(/^Venta de\s+/i, '');
    } else if (esAlquiler) {
      // Alquileres: área responsable del recurso (TI para Lab Cómputo, ADM para ambientes/equipos, fallback SEC)
      const codigosAlquiler = clasifProc?.areaCodigoRouting === 'TI' ? ['TI', 'ADM', 'SEC'] : ['ADM', 'SEC'];
      const areaAlq = await cliente.query<{ area_id: string }>(
        `SELECT area_id FROM sigd_org.area WHERE codigo = ANY($1::text[]) AND vigente = TRUE
         ORDER BY array_position($1::text[], codigo) LIMIT 1`,
        [codigosAlquiler],
      );
      areaActualId = areaAlq.rows[0]?.area_id ?? secAreaId;
      areaDestinoId = areaActualId;
      tipoOperacionDisp = 'ALQUILER_ESPACIO';
      recursoDisp = procDenom;
    } else if (esCertificadoEstudios) {
      // Secretaría Académica es la unidad responsable y receptora principal
      areaActualId = secAreaId;
      areaDestinoId = secAreaId;
    } else if (procFila.rows[0]) {
      const codigosCandidatos: string[] = [];
      if (clasifProc?.areaCodigoRouting) {
        codigosCandidatos.push(clasifProc.areaCodigoRouting);
        if (clasifProc.areaCodigoRouting === 'CI') {
          codigosCandidatos.push('UFC', 'SEC');
        }
      }
      codigosCandidatos.push('SEC', 'MP');
      const areaFila = await cliente.query<{ area_id: string }>(
        `SELECT area_id FROM sigd_org.area WHERE codigo = ANY($1::text[]) AND vigente = TRUE
         ORDER BY array_position($1::text[], codigo) LIMIT 1`,
        [codigosCandidatos],
      );
      if (areaFila.rows[0]) {
        areaDestinoId = areaFila.rows[0].area_id;
      } else {
        const mpFila = await cliente.query<{ area_id: string }>(
          "SELECT area_id FROM sigd_org.area WHERE codigo = 'MP' AND vigente = TRUE LIMIT 1",
        );
        if (mpFila.rows[0]) areaDestinoId = mpFila.rows[0].area_id;
      }
      areaActualId = areaDestinoId;
    }

    const resultado = await cliente.query<{ expediente_id: string; fecha_registro: Date }>(
      `INSERT INTO sigd_doc.expediente
         (tipo_tramite_id, codigo_expediente, asunto, solicitante_id, fecha_registro, area_actual_id, programa_id)
       VALUES ($1::uuid, $2, $3, $4::uuid, $5, $6::uuid, $7::uuid)
       RETURNING expediente_id, fecha_registro`,
      [datos.idTipoTramiteTupa, cut, asuntoFinal, idPersona, horario.envioReal, areaActualId, programaId],
    );
    const expediente = resultado.rows[0];
    if (!expediente) {
      throw new Error('La insercion del expediente no devolvio fila.');
    }

    // firma.routes.ts ya consulta ambos dominios con esta identidad compartida.
    await cliente.query(
      `INSERT INTO sigd_tra.expediente
         (expediente_id, codigo_expediente, numero, dni_solicitante,
          tipo_documental_id, solicitante_id, area_destino_id, fecha_radicacion, programa_id)
       VALUES ($1::uuid, $2, $2, $3, $4::uuid, $5::uuid, $6::uuid, $7, $8::uuid)`,
      [expediente.expediente_id, cut, datos.tipoDocumento === 'DNI' ? datos.numeroDocumento : null,
        tipoDocumentalId, idPersona, areaDestinoId, horario.radicacionLegal, programaId],
    );
    if (procCodigo === 'SUZ26-035') {
      await cliente.query('SAVEPOINT sp_mod_cert_est').catch(() => undefined);
      try {
        await cliente.query(
          `UPDATE sigd_tra.expediente
              SET modalidad_certificado = 'FISICO_DIGITALIZADO'
            WHERE expediente_id = $1::uuid
              AND modalidad_certificado IS NULL`,
          [expediente.expediente_id],
        );
        await cliente.query('RELEASE SAVEPOINT sp_mod_cert_est').catch(() => undefined);
      } catch {
        await cliente.query('ROLLBACK TO SAVEPOINT sp_mod_cert_est').catch(() => undefined);
        await cliente.query('RELEASE SAVEPOINT sp_mod_cert_est').catch(() => undefined);
      }
    }
    await cliente.query(
      `INSERT INTO sigd_tra.tramite (expediente_id, asunto)
       VALUES ($1::uuid, $2)`,
      [expediente.expediente_id, asuntoFinal],
    );

    if (requiereDisponibilidad && tipoOperacionDisp && recursoDisp && areaDestinoId) {
      const particulares = extraerYValidarDatosParticularesDisponibilidad({
        procCodigo,
        procDenom,
        recursoDefault: recursoDisp,
        datosProcedimiento: datos.datosProcedimiento,
      });
      await cliente.query(
        `INSERT INTO sigd_tra.disponibilidad_tramite
           (expediente_id, tipo_tramite_id, area_responsable_id, tipo_operacion,
            recurso_solicitado, producto_nombre, variante_tarifaria,
            cantidad_solicitada, peso_estimado_kg, recurso_individual_codigo,
            fecha_solicitada, hora_inicio, hora_fin, duracion_horas, unidad_cobro,
            estado_disponibilidad)
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4,
                 $5, $6, $7,
                 $8, $9, $10,
                 $11::date, $12::time, $13::time, $14, $15,
                 'PENDIENTE')
         ON CONFLICT (expediente_id) DO NOTHING`,
        [
          expediente.expediente_id,
          datos.idTipoTramiteTupa,
          areaDestinoId,
          tipoOperacionDisp,
          recursoDisp,
          particulares.productoNombre,
          particulares.varianteTarifaria,
          particulares.cantidadSolicitada,
          particulares.pesoEstimadoKg,
          particulares.recursoIndividualCodigo,
          particulares.fechaSolicitada,
          particulares.horaInicio,
          particulares.horaFin,
          particulares.duracionHoras,
          particulares.unidadCobro,
        ],
      );
    }

    let areaDestinatariaNombre = 'Mesa de Partes';
    let areaActualNombre = 'Mesa de Partes';
    const areaIdsConsulta = Array.from(new Set([areaDestinoId, areaActualId].filter((x): x is string => Boolean(x))));
    if (areaIdsConsulta.length > 0) {
      const nombresArea = await cliente.query<{ area_id: string; nombre: string }>(
        `SELECT area_id::text, nombre FROM sigd_org.area WHERE area_id = ANY($1::uuid[])`,
        [areaIdsConsulta],
      );
      const mapaAreas = new Map(nombresArea.rows.map((r) => [r.area_id, r.nombre]));
      if (areaDestinoId && mapaAreas.has(areaDestinoId)) {
        areaDestinatariaNombre = mapaAreas.get(areaDestinoId)!;
      }
      if (areaActualId && mapaAreas.has(areaActualId)) {
        areaActualNombre = mapaAreas.get(areaActualId)!;
      }
    }

    const categoriaProcedimiento: 'TRAMITE' | 'VENTA' | 'ALQUILER' = esVentaBienes
      ? 'VENTA'
      : esAlquiler
        ? 'ALQUILER'
        : 'TRAMITE';

    return {
      expediente_id: expediente.expediente_id,
      cut,
      fecha_envio_real: expediente.fecha_registro,
      fecha_radicacion_legal: horario.radicacionLegal,
      fuera_de_horario: horario.requiereProyeccion,
      requiereDisponibilidad,
      categoriaProcedimiento,
      areaDestinatariaNombre,
      areaActualNombre,
      recursoSolicitado: recursoDisp,
    };
  }

  /** Verifica el objeto existente; nunca crea claves ni acepta una URL blob. */
  private async verificarArchivo(documento: RadicacionVirtualInput['documentos'][number], titular?: { cliente: PoolClient; usuario: string }): Promise<{ bucket: string; key: string; paginas: number }> {
    const config = obtenerConfiguracionS3();
    const key = documento.storagePath;
    if (!key || !/^expedientes\/\d{4}\/[0-9a-f-]+\.(pdf|jpe?g|png)$/i.test(key)) {
      throw new ValidationError({ invalidParams: [{ name: 'documentos', reason: 'ARCHIVO_NO_ALMACENADO: falta la clave devuelta por storage/presigned-url.' }] });
    }
    if (titular) {
      const emitida = await titular.cliente.query(`SELECT 1 FROM sigd_audit.bitacora_auditoria
        WHERE esquema='sigd_doc' AND tabla='carga_documental'
          AND datos_despues->>'usuario_id'=$1 AND datos_despues->>'s3_key'=$2
          AND datos_despues->>'sha256'=$3 AND datos_despues->>'tamano_bytes'=$4
          AND datos_despues->>'nombre'=$5`,
        [titular.usuario, key, documento.hashSha256.toLowerCase(), String(documento.tamanoBytes), documento.nombreArchivo]);
      if (emitida.rows.length !== 1) throw new ForbiddenError({ detail: 'El archivo no corresponde a una carga de su cuenta. Vuelva a adjuntarlo.' });
    }
    const url = generarUrlPresigned(key, config, { metodo: 'GET', expiraSegundos: 60 });
    // La URL prefirmada GET contiene la autenticación en su query.
    const respuesta = await fetch(url, {
      signal: AbortSignal.timeout(10000),
    });
    if (!respuesta.ok || !respuesta.body) {
      await respuesta.body?.cancel();
      throw new ValidationError({ invalidParams: [{ name: 'documentos', reason: 'ARCHIVO_NO_DISPONIBLE: storage no permite verificar el objeto.' }] });
    }
    const lector = respuesta.body.getReader();
    const hash = createHash('sha256');
    let tamano = 0;
    let prefijo = Buffer.alloc(0);
    const fragmentos: Buffer[] = [];
    try {
      while (true) {
        const { done, value } = await lector.read();
        if (done) break;
        tamano += value.byteLength;
        if (tamano > documento.tamanoBytes) {
          throw new ValidationError({ invalidParams: [{ name: 'documentos', reason: 'ARCHIVO_NO_COINCIDE: tamaño distinto del objeto almacenado.' }] });
        }
        if (prefijo.length < 8) {
          prefijo = Buffer.concat([prefijo, Buffer.from(value.subarray(0, 8 - prefijo.length))]);
        }
        fragmentos.push(Buffer.from(value));
        hash.update(value);
      }
      if (tamano !== documento.tamanoBytes || hash.digest('hex') !== documento.hashSha256.toLowerCase()
          || respuesta.headers.get('content-type')?.split(';')[0].trim() !== documento.contentType) {
        throw new ValidationError({ invalidParams: [{ name: 'documentos', reason: 'ARCHIVO_NO_COINCIDE: hash, tamaño o MIME distintos del objeto almacenado.' }] });
      }
      if (documento.contentType === 'application/pdf') {
        if (!validarMagicBytes(prefijo, 'PDF')) {
          throw new ValidationError({ invalidParams: [{ name: 'documentos', reason: 'ARCHIVO_NO_VALIDO: el objeto almacenado no tiene la firma binaria PDF.' }] });
        }
        const paginas = await contarPaginasPdf(Buffer.concat(fragmentos, tamano));
        return { bucket: config.bucket, key, paginas };
      }
      if (documento.contentType === 'image/jpeg') {
        const esJpeg = prefijo.length >= 3 && prefijo[0] === 0xff && prefijo[1] === 0xd8 && prefijo[2] === 0xff;
        if (!esJpeg) {
          throw new ValidationError({ invalidParams: [{ name: 'documentos', reason: 'ARCHIVO_NO_VALIDO: la imagen JPG/JPEG no tiene una firma binaria válida.' }] });
        }
        return { bucket: config.bucket, key, paginas: 1 };
      }
      if (documento.contentType === 'image/png') {
        const esPng =
          prefijo.length >= 8 &&
          prefijo[0] === 0x89 && prefijo[1] === 0x50 && prefijo[2] === 0x4e && prefijo[3] === 0x47 &&
          prefijo[4] === 0x0d && prefijo[5] === 0x0a && prefijo[6] === 0x1a && prefijo[7] === 0x0a;
        if (!esPng) {
          throw new ValidationError({ invalidParams: [{ name: 'documentos', reason: 'ARCHIVO_NO_VALIDO: la imagen PNG no tiene una firma binaria válida.' }] });
        }
        return { bucket: config.bucket, key, paginas: 1 };
      }
      throw new ValidationError({ invalidParams: [{ name: 'documentos', reason: 'El archivo seleccionado no tiene un formato permitido. Usa PDF, JPG, JPEG o PNG.' }] });
    } finally {
      await lector.cancel();
      lector.releaseLock();
    }
  }

  private async insertarAdjuntos(
    cliente: PoolClient,
    expedienteId: string,
    datos: RadicacionVirtualInput,
    documentosClasificados: DocumentoClasificado[],
    archivos: Array<{ bucket: string; key: string; paginas: number }>,
    idUsuario: string | null,
  ): Promise<void> {
    const totalDocs = datos.documentos.length;

    for (let i = 0; i < totalDocs; i++) {
      const documento = datos.documentos[i];
      const tipoDocumentalId = documentosClasificados[i].tipoDocumentalId;
      const archivo = archivos[i] ?? archivos[0];

      const resultado = await cliente.query<{ documento_adjunto_id: string }>(
        `INSERT INTO sigd_doc.documento_adjunto
           (expediente_id, nombre_archivo, mime_type, tamano_bytes, sha256,
            s3_bucket, s3_key, tipo_documental_id, subido_por)
         VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8::uuid, $9::uuid)
         RETURNING documento_adjunto_id`,
        [
          expedienteId,
          documento.nombreArchivo,
          documento.contentType,
          documento.tamanoBytes,
          documento.hashSha256.toLowerCase(),
          archivo.bucket,
          archivo.key,
          tipoDocumentalId,
          idUsuario,
        ],
      );
      if (!resultado.rows[0]) throw new Error('La insercion del adjunto no devolvio fila.');

      const asociacion = documentosClasificados[i];
      if (asociacion.clasificacion) {
        // Manifiesto completo para varios archivos por requisito; la relación
        // histórica expediente_requisito conserva el primer documento recibido.
        await registrarMutacion(cliente, { esquema: 'sigd_doc', tabla: 'documento_adjunto', operacion: 'INSERT',
          datos_despues: { expediente_id: expedienteId, documento_adjunto_id: resultado.rows[0].documento_adjunto_id,
            tipo_documental_id: tipoDocumentalId, clasificacion: asociacion.clasificacion,
            requisito_id: asociacion.requisitoId ?? null, s3_bucket: archivo.bucket, s3_key: archivo.key,
            sha256: documento.hashSha256.toLowerCase() } });
        if (asociacion.requisitoId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(asociacion.requisitoId)) {
          await cliente.query(`INSERT INTO sigd_doc.expediente_requisito
            (expediente_id,requisito_id,documento_adjunto_id,cumplido)
            VALUES ($1::uuid,$2::uuid,$3::uuid,FALSE) ON CONFLICT (expediente_id,requisito_id) DO NOTHING`,
          [expedienteId, asociacion.requisitoId, resultado.rows[0].documento_adjunto_id]);
        }
      }

      await cliente.query<{ expediente_id: string }>(
        `SELECT expediente_id
           FROM sigd_tra.expediente
          WHERE expediente_id = $1::uuid
          FOR UPDATE`,
        [expedienteId],
      );

      const siguienteFolio = await cliente.query<{ folio_inicio: number }>(
        `SELECT COALESCE(MAX(f.folio_fin), 0) + 1 AS folio_inicio
           FROM sigd_tra.expediente_documento_folio AS f
          WHERE f.expediente_id = $1::uuid`,
        [expedienteId],
      );
      const folioInicio = Number(siguienteFolio.rows[0]?.folio_inicio);
      if (!Number.isSafeInteger(folioInicio) || folioInicio < 1) {
        throw new Error('No se pudo determinar el folio inicial del documento.');
      }
      const foliosEsteDoc = archivo.paginas;

      await cliente.query(
        `INSERT INTO sigd_tra.expediente_documento_folio
           (expediente_id, id_documento, folio_inicio, folio_fin, asignado_por)
         VALUES ($1::uuid, $2::uuid, $3::integer, $4::integer, $5::uuid)`,
        [expedienteId, resultado.rows[0].documento_adjunto_id, folioInicio,
          folioInicio + foliosEsteDoc - 1, idUsuario],
      );
    }
  }

  private async emitirCargoDigital(
    cliente: PoolClient,
    expedienteId: string,
    datos: RadicacionVirtualInput,
    now: Date,
    cut: string,
    idPersona: string,
    qrContenidoPersonalizado?: string,
  ): Promise<ResultadoRadicacion['cargoDigital']> {
    const codigo = cut;
    const contenido = JSON.stringify({
      codigo,
      expedienteId,
      totalFolios: datos.totalFolios,
      emitidoEn: now.toISOString(),
    });
    const hashSha256 = createHash('sha256').update(contenido).digest('hex');
    const basePublica = (
      process.env.PUBLIC_APP_URL ||
      process.env.FRONTEND_URL ||
      process.env.SIGD_PUBLIC_BASE_URL ||
      process.env.RENDER_EXTERNAL_URL ||
      'https://sigd-renato.onrender.com'
    ).replace(/\/+$/, '');
    const qrContenido = qrContenidoPersonalizado || `${basePublica}/tramites/consulta-publica/${encodeURIComponent(cut)}`;

    await cliente.query(
      `INSERT INTO sigd_tra.asiento_registro
         (expediente_id, fecha_ingreso, canal_ingreso, asunto, remitente_id)
       VALUES ($1::uuid, $2, 'MESA_VIRTUAL', $3, $4::uuid)`,
      [expedienteId, now, datos.asunto, idPersona],
    );

    return { codigo, hashSha256, qrContenido };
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

function redactarMensajeLegal(horario: ResultadoHorarioCorte): string {
  if (!horario.requiereProyeccion) {
    return 'Radicacion dentro del horario de atencion. El computo de plazos comienza de inmediato.';
  }
  if (horario.diaNoHabil) {
    return `Recibido en dia no habil. Por Art. 138 de la LPAG el computo de plazos comienza el ${horario.fechaLegal} a las 08:00.`;
  }
  return `Recibido despues del corte de las 16:30. Por Art. 138 de la LPAG el computo de plazos comienza el ${horario.fechaLegal} a las 08:00.`;
}

function normalizarDocumento(documento: string): string {
  return documento.trim().toLocaleUpperCase('es-PE');
}

function normalizarIdentidad(nombre: string): string {
  return nombre
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleUpperCase('es-PE')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * Proveedor por defecto: lee los feriados del calendario laboral existente.
 * Los errores de lectura se propagan para impedir generar un CUT sin haber
 * comprobado el calendario. Un resultado vacío válido sigue siendo admisible.
 */
export function crearProveedorFeriados(pool: Pool): ProveedorFeriados {
  return async function obtenerFeriados(clienteTransaccional?: PoolClient): Promise<string[]> {
    const cliente = clienteTransaccional ?? await pool.connect();
    try {
      const resultado = await cliente.query<{ fecha: string }>(
        `SELECT DISTINCT to_char(n.fecha, 'YYYY-MM-DD') AS fecha
           FROM sigd_org.calendario_laboral AS n
          WHERE n.activo = TRUE
            AND n.es_laborable = FALSE
            AND n.fecha >= CURRENT_DATE - INTERVAL '1 year'
            AND n.fecha <= CURRENT_DATE + INTERVAL '5 years'
            AND NOT EXISTS (
              SELECT 1 FROM sigd_org.calendario_laboral AS h
               WHERE h.fecha = n.fecha
                 AND h.activo = TRUE
                 AND h.es_laborable = TRUE
            )
          ORDER BY fecha`,
      );
      return resultado.rows.map((fila) => fila.fecha);
    } finally {
      if (!clienteTransaccional) cliente.release();
    }
  };
}


