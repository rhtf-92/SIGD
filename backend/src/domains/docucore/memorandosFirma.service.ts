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
import { evaluarCompetenciaDocumental } from './memorandos.auth.js';
import {
  type CancelarFirmaMemorandoDto,
  type ContextoPreparacionFirmaMemorando,
  type EstadoMecanismoFirmaMemorando,
  type EvidenciaContingenciaEscaneadaDto,
  type EvidenciaFirmaDocumentoInternoDto,
  type RegistrarContingenciaFirmaEscaneadaDto,
  type RegistrarFirmaDnieMemorandoDto,
} from './memorandos.types.js';
import { decodificarValidarPdfEscaneadoB64 } from '../../shared/utils/pdfEscaneado.util.js';
import { MemorandoStorageService } from './memorandoStorage.service.js';
import { CvdStampService } from './cvdStamp.service.js';
import { PadesVerifierService } from './padesVerifier.service.js';
import {
  obtenerDniePreparationStore,
  TTL_PREPARACION_DNIE_SEGUNDOS,
  type DniePreparationStore,
} from './dniePreparation.store.js';
import {
  DnieTrustStore,
  esModoCualquierDnieReniecValidoHabilitado,
  esModoLabCualquierDniHabilitado,
  type ContextoPreparacionFirma,
} from './dnieFirma.service.js';
import {
  consultarEstadoLectorWindows,
  firmarPdfPadesConWindowsKsp,
} from './lectorWindowsPcSc.service.js';
import type { FirmarLocalPadesMemorandoDto } from './memorandos.types.js';
import { obtenerUrlBasePublica } from '../../shared/urlPublica.js';

export interface OpcionesMemorandosFirmaService {
  storage: MemorandoStorageService;
  padesVerifier?: PadesVerifierService;
  prepStore?: DniePreparationStore;
  portalPublico?: string;
  ahora?: () => Date;
}

export class MemorandosFirmaService {
  private readonly storage: MemorandoStorageService;
  private readonly padesVerifier: PadesVerifierService;
  private readonly prepStore: DniePreparationStore;
  private readonly cvdStamp: CvdStampService;
  private readonly ahora: () => Date;

  constructor(opciones: OpcionesMemorandosFirmaService) {
    this.storage = opciones.storage;
    this.padesVerifier = opciones.padesVerifier ?? new PadesVerifierService();
    this.prepStore = opciones.prepStore ?? obtenerDniePreparationStore();
    const portal = opciones.portalPublico ?? obtenerUrlBasePublica();
    this.cvdStamp = new CvdStampService(portal);
    this.ahora = opciones.ahora ?? (() => new Date());
  }

  private async tablaFirmaInternaExiste(db: Pool | PoolClient): Promise<boolean> {
    const res = await db.query<{ existe: string | null }>(
      `SELECT to_regclass('sigd_doc.firma_documento_interno')::text AS existe`,
    );
    return Boolean(res.rows[0]?.existe);
  }

  /**
   * Informa con exactitud técnica la disponibilidad real del mecanismo de firma digital
   * (sin simular hardware ni declarar integraciones físicas inexistentes).
   */
  public async obtenerEstadoMecanismo(pool: Pool): Promise<EstadoMecanismoFirmaMemorando> {
    const tablaM59Existe = await this.tablaFirmaInternaExiste(pool);
    const esProduccion = process.env.NODE_ENV === 'production' || process.env.APP_ENV === 'production';
    const tieneRootReniec = Boolean(process.env.DNIE_ROOT_CA_PEM?.trim() || process.env.DNIE_ROOT_CA_FILE?.trim());
    const tieneHostsRefirma = Boolean(process.env.REFIRMA_HOSTS_PERMITIDOS?.trim());

    const observaciones: string[] = [
      'El lector Bit4id miniLector EVO opera exclusivamente en la estación cliente (PC/SC + PKCS#11) y no desde el servidor backend.',
      'El backend nunca solicita, recibe ni almacena el PIN del DNI electrónico ni extrae claves privadas.',
      'La verificación criptográfica PDF/PAdES (/ByteRange + CMS PKCS#7) se ejecuta en el backend antes de consolidar el estado FIRMADO.',
    ];

    if (!tablaM59Existe) {
      observaciones.push(
        'Pendiente de aplicar la migración aditiva 59 (sigd_doc.firma_documento_interno) en esta base de datos.',
      );
    }
    if (!tieneRootReniec) {
      observaciones.push(
        'Perfil certificado raíz oficial RENIEC no configurado (DNIE_ROOT_CA_PEM ausente). Solo habilitado modo de verificación de laboratorio en entorno no productivo.',
      );
    }
    if (esModoLabCualquierDniHabilitado()) {
      observaciones.push(
        'Modo laboratorio multi-DNIe activo (LAB_ALLOW_ANY_DNIE): cualquier DNI electrónico conectado puede firmar en esta sesión, estampando el nombre y DNI reales del chip.',
      );
    }

    return {
      mecanismo_operativo: esProduccion && !tieneRootReniec ? 'PENDIENTE_HARDWARE_LOCAL' : 'DISPONIBLE_LABORATORIO',
      lector_esperado: 'Bit4id miniLector EVO / PC/SC compatible en estación del firmante',
      lector_fisico_en_servidor: false,
      pasarela_refirma_configurada: tieneHostsRefirma,
      pasarela_refirma_estado: 'ESPECIFICACION_PROPUESTA_SIN_COMPONENTE_LOCAL',
      verificador_pades_activo: true,
      tabla_evidencia_m59_instalada: tablaM59Existe,
      perfil_certificado_oficial_reniec: tieneRootReniec,
      emision_oficial_habilitada: false,
      observaciones,
    };
  }

  /**
   * 1. Prepara el paquete firmable de un memorando PENDIENTE_FIRMA:
   * - Verifica autoridad de FIRMAR para (usuario, área emisora, MEM).
   * - Reserva el CVD antes de firmar (consulta pública inactiva mientras no sea EMITIDO).
   * - Estampa QR + CVD en el PDF congelado ANTES de entregarlo al firmador.
   * - Crea sesión efímera unívoca en DniePreparationStore.
   */
  public async prepararFirmaMemorando(
    pool: Pool,
    actor: ActorDocuCore,
    documentoInternoId: string,
  ): Promise<ContextoPreparacionFirmaMemorando> {
    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');

      const resDoc = await cliente.query<{
        documento_interno_id: string;
        tipo_documental_codigo: string;
        area_emisora_id: string;
        expediente_id: string | null;
        estado: string;
        anio_fiscal: number | null;
        numero_documento: string | null;
        sigla_emisor: string | null;
        sha256_preliminar: string | null;
        cvd: string | null;
      }>(
        `SELECT di.documento_interno_id::text, td.codigo AS tipo_documental_codigo, di.area_emisora_id::text,
                di.expediente_id::text, di.estado, di.anio_fiscal, di.numero_documento,
                di.sigla_emisor, di.sha256_preliminar, di.cvd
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
            'La firma digital de Resoluciones Institucionales (RES) está deshabilitada en Bloque 5B-3 Fase 2A (reservada para Fase 2B / PKI RENIEC).',
        });
      }

      if (doc.estado === 'FIRMADO' || doc.estado === 'EMITIDO') {
        throw new ConflictError({
          code: 'DOCUMENTO_YA_FIRMADO',
          message: `El documento ya se encuentra en estado ${doc.estado} y no admite nueva firma.`,
        });
      }
      if (doc.estado !== 'PENDIENTE_FIRMA') {
        throw new ConflictError({
          code: 'DOCUMENTO_NO_LISTO_PARA_FIRMA',
          message: `El documento debe encontrarse en estado PENDIENTE_FIRMA (estado actual: ${doc.estado}).`,
        });
      }
      if (!doc.sha256_preliminar || !doc.numero_documento || !doc.anio_fiscal) {
        throw new AppError({
          status: 500,
          code: 'METADATA_PREPARADO_INCOMPLETA',
          message: 'El documento carece de numeración o hash preparado congelado.',
        });
      }

      // Validar competencia de firma para (usuario, área emisora, tipo documental)
      const comp = await evaluarCompetenciaDocumental(cliente, actor, {
        areaEmisoraId: doc.area_emisora_id,
        tipoDocumentalCodigo: doc.tipo_documental_codigo,
        accion: 'FIRMAR',
      });
      if (!comp.autorizado) {
        throw new ForbiddenError({
          code: comp.codigoDenegacion ?? 'SIN_COMPETENCIA_FIRMA_UNIDAD',
          detail: comp.motivoDenegacion ?? 'No posee facultad vigente de firma para esta unidad orgánica.',
        });
      }

      // Resolver identidad DNI verificada de la persona asociada al funcionario
      const resPersona = await cliente.query<{
        id_persona: string;
        numero_documento: string | null;
        nombre_completo: string;
      }>(
        `SELECT p.id_persona::text,
                p.id_documento AS numero_documento,
                COALESCE(pn.nombre_completo, TRIM(pn.nombres || ' ' || pn.apellidos), cu.usuario) AS nombre_completo
           FROM sigd_auth.cuenta_usuario cu
           JOIN sigd_auth.persona p ON p.id_persona = cu.id_persona
      LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
          WHERE cu.id_usuario = $1::uuid`,
        [actor.idUsuario],
      );

      if (resPersona.rowCount === 0 || !resPersona.rows[0].numero_documento?.trim()) {
        throw new AppError({
          status: 422,
          code: 'FIRMANTE_SIN_DNI_REGISTRADO',
          message: 'El funcionario no posee documento de identidad (DNI) registrado para cotejar contra el certificado.',
        });
      }
      const persona = resPersona.rows[0];
      const dniFirmante = persona.numero_documento!.trim();

      // Si el memorando está vinculado a un expediente, prevenir conflicto de interés (autoatención)
      if (doc.expediente_id) {
        const resExp = await cliente.query<{ solicitante_id: string | null }>(
          `SELECT solicitante_id::text FROM sigd_tra.expediente WHERE expediente_id = $1::uuid`,
          [doc.expediente_id],
        );
        if (resExp.rows[0]?.solicitante_id && resExp.rows[0].solicitante_id === persona.id_persona) {
          throw new ForbiddenError({
            code: 'CONFLICTO_INTERES',
            detail: 'Conflicto de interés: un funcionario no puede firmar documentos vinculados a su propio expediente.',
          });
        }
      }

      // Obtener PDF preparado base y verificar integridad contra sha256_preliminar
      const pdfBase = await this.storage.obtenerPdfPreparado(documentoInternoId, doc.sha256_preliminar);

      // Reservar CVD antes de estampar/firmar (o reutilizar el ya reservado idempotentemente)
      let cvd = doc.cvd;
      if (!cvd) {
        cvd = `CVD-${doc.anio_fiscal}-${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
        await cliente.query(
          `UPDATE sigd_doc.documento_interno
              SET cvd = $1,
                  actualizado_en = now()
            WHERE documento_interno_id = $2::uuid`,
          [cvd, documentoInternoId],
        );
      }

      // Incorporar QR + CVD al PDF antes de enviarlo al firmador, o reutilizar firmable si ya existe
      let pdfFirmable: Buffer;
      try {
        pdfFirmable = await this.storage.obtenerPdfFirmableCvd(documentoInternoId);
      } catch {
        pdfFirmable = await this.cvdStamp.estampar(pdfBase, cvd);
        await this.storage.guardarPdfFirmableCvd({
          documento_interno_id: documentoInternoId,
          pdfBytes: pdfFirmable,
          cvd,
        });
      }

      const sha256Firmable = this.storage.calcularSha256Buffer(pdfFirmable);
      const preparacionId = crypto.randomUUID();
      const nonce = crypto.randomBytes(32).toString('hex');
      const ahora = this.ahora();
      const fechaCreacion = ahora.toISOString();
      const fechaExpiracion = new Date(ahora.getTime() + TTL_PREPARACION_DNIE_SEGUNDOS * 1000).toISOString();

      const contextoStore: ContextoPreparacionFirma = {
        preparacionId,
        nonce,
        documentoId: documentoInternoId,
        documentVersion: 1,
        hashSha256: sha256Firmable,
        expedienteId: doc.expediente_id ?? documentoInternoId,
        cut: doc.numero_documento,
        documentoNombre: `${doc.numero_documento}.pdf`,
        personaId: persona.id_persona,
        personaNumeroDocumento: dniFirmante,
        personaNombreCompleto: persona.nombre_completo,
        usuarioId: actor.idUsuario,
        challenge: nonce,
        algoritmoRecomendado: 'SHA256withRSA',
        fechaCreacion,
        fechaExpiracion,
        consumido: false,
        cvd,
      };

      await this.prepStore.guardar(contextoStore, TTL_PREPARACION_DNIE_SEGUNDOS);

      await cliente.query(
        `INSERT INTO sigd_audit.bitacora_auditoria (
           id_auditoria, correlation_id, usuario_id, esquema, tabla, operacion, datos_despues, fecha_hora
         ) VALUES (
           gen_random_uuid(), gen_random_uuid(), $1::uuid, 'sigd_doc', 'documento_interno', 'UPDATE', $2::jsonb, now()
         )`,
        [
          actor.idUsuario,
          JSON.stringify({
            evento: 'PREPARACION_SESION_FIRMA_DNIE',
            documento_interno_id: documentoInternoId,
            preparacion_id: preparacionId,
            cvd_reservado: cvd,
            cvd_estado_publico: 'INACTIVO',
            sha256_firmable: sha256Firmable,
          }),
        ],
      );

      await cliente.query('COMMIT');

      return {
        preparacion_id: preparacionId,
        documento_interno_id: documentoInternoId,
        numero_documento: doc.numero_documento,
        cvd_reservado: cvd,
        cvd_estado_publico: 'INACTIVO_PENDIENTE_FIRMA_Y_EMISION',
        sha256_preparado_base: doc.sha256_preliminar,
        sha256_firmable_cvd: sha256Firmable,
        algoritmo_recomendado: 'SHA256withRSA',
        firmante_autorizado: {
          usuario_id: actor.idUsuario,
          persona_id: persona.id_persona,
          dni: dniFirmante,
          nombre_completo: persona.nombre_completo,
        },
        url_paquete_pdf: `/api/v1/documentos/memorandos/${documentoInternoId}/firma/paquete-pdf?preparacion_id=${preparacionId}`,
        expira_en: fechaExpiracion,
      };
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      cliente.release();
    }
  }

  /**
   * Entrega los bytes exactos del PDF firmable (que ya contiene QR y CVD reservado) al agente autorizado.
   */
  public async obtenerPaquetePdfFirmable(
    pool: Pool,
    actor: ActorDocuCore,
    documentoInternoId: string,
    preparacionId?: string,
  ): Promise<{ buffer: Buffer; sha256Firmable: string; cvdReservado: string }> {
    const resDoc = await pool.query<{
      tipo_documental_codigo: string;
      area_emisora_id: string;
      estado: string;
      cvd: string | null;
    }>(
      `SELECT td.codigo AS tipo_documental_codigo, di.area_emisora_id::text, di.estado, di.cvd
         FROM sigd_doc.documento_interno di
         JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = di.tipo_documental_id
        WHERE di.documento_interno_id = $1::uuid`,
      [documentoInternoId],
    );

    if (resDoc.rowCount === 0) {
      throw new NotFoundError({ detail: 'Documento no encontrado.' });
    }
    const doc = resDoc.rows[0];
    if (doc.estado !== 'PENDIENTE_FIRMA') {
      throw new ConflictError({
        code: 'DOCUMENTO_NO_LISTO_PARA_FIRMA',
        message: `El documento no se encuentra en estado PENDIENTE_FIRMA (estado: ${doc.estado}).`,
      });
    }

    const comp = await evaluarCompetenciaDocumental(pool, actor, {
      areaEmisoraId: doc.area_emisora_id,
      tipoDocumentalCodigo: doc.tipo_documental_codigo,
      accion: 'FIRMAR',
    });
    if (!comp.autorizado) {
      throw new ForbiddenError({
        code: comp.codigoDenegacion ?? 'SIN_COMPETENCIA_FIRMA_UNIDAD',
        detail: comp.motivoDenegacion ?? 'No autorizado para descargar el paquete firmable.',
      });
    }

    let hashEsperado: string | null = null;
    if (preparacionId) {
      const prep = await this.prepStore.obtener(preparacionId);
      if (!prep || prep.usuarioId !== actor.idUsuario || prep.documentoId !== documentoInternoId) {
        throw new ForbiddenError({
          code: 'SESION_FIRMA_INVALIDA',
          detail: 'La sesión de preparación de firma no existe, expiró o corresponde a otro usuario/documento.',
        });
      }
      hashEsperado = prep.hashSha256;
    }

    const buffer = await this.storage.obtenerPdfFirmableCvd(documentoInternoId, hashEsperado);
    return {
      buffer,
      sha256Firmable: this.storage.calcularSha256Buffer(buffer),
      cvdReservado: doc.cvd ?? '',
    };
  }

  /**
   * Ejecuta la firma digital PAdES completa usando el lector local conectado en Windows
   * (`winscard.dll` + `Microsoft Smart Card Key Storage Provider`) sin middleware intermedio externo.
   */
  public async firmarLocalPadesMemorando(
    pool: Pool,
    actor: ActorDocuCore,
    documentoInternoId: string,
    dto: FirmarLocalPadesMemorandoDto,
    claveIdempotencia?: string | null,
    correlationId: string = crypto.randomUUID(),
  ): Promise<{
    idempotente: boolean;
    evidencia: EvidenciaFirmaDocumentoInternoDto;
  }> {
    const prep = await this.prepararFirmaMemorando(pool, actor, documentoInternoId);
    const paquete = await this.obtenerPaquetePdfFirmable(pool, actor, documentoInternoId, prep.preparacion_id);

    const estadoLector = await consultarEstadoLectorWindows();
    if (!estadoLector.lectorConectado) {
      await this.registrarIncidenciaCancelacionFirma(pool, actor, documentoInternoId, {
        preparacion_id: prep.preparacion_id,
        codigo_evento: 'LECTOR_NO_DETECTADO',
        detalle: estadoLector.mensaje,
      }).catch(() => undefined);
      throw new AppError({
        status: 409,
        code: 'LECTOR_NO_DETECTADO',
        message: estadoLector.mensaje,
      });
    }
    if (!estadoLector.tarjetaDetectada || estadoLector.certificados.length === 0) {
      await this.registrarIncidenciaCancelacionFirma(pool, actor, documentoInternoId, {
        preparacion_id: prep.preparacion_id,
        codigo_evento: 'DNIE_NO_INSERTADO',
        detalle: estadoLector.mensaje,
      }).catch(() => undefined);
      throw new AppError({
        status: 409,
        code: 'TARJETA_DNIE_NO_INSERTADA',
        message: estadoLector.mensaje,
      });
    }

    const thumbBuscado = dto.thumbprint?.trim().toLowerCase();
    const certSeleccionado =
      estadoLector.certificados.find((c) => thumbBuscado && c.thumbprint.toLowerCase() === thumbBuscado) ??
      estadoLector.certificados.find((c) => c.esFirmaDnie) ??
      estadoLector.certificados[0];

    const permitirCualquierDni =
      esModoLabCualquierDniHabilitado() ||
      (esModoCualquierDnieReniecValidoHabilitado() && /RENIEC|ECEP/i.test(certSeleccionado?.issuer ?? ''));
    if (!permitirCualquierDni && certSeleccionado?.dni && certSeleccionado.dni !== prep.firmante_autorizado.dni) {
      const detalle = `La tarjeta DNIe insertada pertenece al DNI ${certSeleccionado.dni}, pero el firmante autorizado en sesión es ${prep.firmante_autorizado.nombre_completo} (DNI ${prep.firmante_autorizado.dni}).`;
      await this.registrarIncidenciaCancelacionFirma(pool, actor, documentoInternoId, {
        preparacion_id: prep.preparacion_id,
        codigo_evento: 'ERROR_FIRMADOR_LOCAL',
        detalle,
      }).catch(() => undefined);
      throw new AppError({
        status: 422,
        code: 'IDENTIDAD_NO_COINCIDE',
        message: detalle,
      });
    }

    let firmado;
    try {
      firmado = await firmarPdfPadesConWindowsKsp({
        pdfPreparado: paquete.buffer,
        thumbprint: certSeleccionado?.thumbprint ?? thumbBuscado,
        firmanteNombre: certSeleccionado?.nombreCompleto || prep.firmante_autorizado.nombre_completo,
        firmanteDni: certSeleccionado?.dni || prep.firmante_autorizado.dni,
        motivo: 'Soy el autor del documento',
      });
    } catch (error) {
      const codeRaw = error instanceof AppError ? error.code : 'ERROR_FIRMADOR_LOCAL';
      const codigoIncidencia =
        codeRaw === 'PIN_INCORRECTO' ||
        codeRaw === 'FIRMA_CANCELADA_USUARIO' ||
        codeRaw === 'LECTOR_NO_DETECTADO' ||
        codeRaw === 'COMPONENTE_NO_DISPONIBLE'
          ? codeRaw
          : codeRaw === 'TARJETA_DNIE_NO_INSERTADA'
            ? 'DNIE_NO_INSERTADO'
            : 'ERROR_FIRMADOR_LOCAL';

      await this.registrarIncidenciaCancelacionFirma(pool, actor, documentoInternoId, {
        preparacion_id: prep.preparacion_id,
        codigo_evento: codigoIncidencia,
        detalle: error instanceof Error ? error.message.slice(0, 480) : 'Error al firmar mediante Windows SmartCard KSP.',
      }).catch(() => undefined);
      throw error;
    }

    const esLabLocal =
      process.env.SIGD_LAB_MODE === 'true' &&
      process.env.NODE_ENV !== 'production' &&
      process.env.APP_ENV !== 'production';
    if (esLabLocal) {
      DnieTrustStore.registrarThumbprintHardwareVerificado(firmado.thumbprint);
    }

    return this.registrarFirmaPdfMemorando(
      pool,
      actor,
      documentoInternoId,
      {
        preparacion_id: prep.preparacion_id,
        pdf_firmado_b64: firmado.pdfFirmadoB64,
        proveedor: 'WINDOWS_SMARTCARD_KSP',
        clave_idempotencia: dto.clave_idempotencia ?? claveIdempotencia ?? undefined,
      },
      claveIdempotencia ?? dto.clave_idempotencia ?? undefined,
      correlationId,
    );
  }

  /**
   * 2. Recibe y verifica criptográficamente el PDF firmado PAdES/PKCS#7:
   * - Verifica integridad y derivación exacta del PDF firmable original (rechaza PDFs sustituidos).
   * - Parsea CMS/PKCS#7, valida /ByteRange, messageDigest, RSA/ECDSA, certificado, cadena e identidad DNI.
   * - Almacena el PDF firmado inmutable sin alterarlo tras la firma.
   * - Registra evidencia WORM en sigd_doc.firma_documento_interno y transiciona a FIRMADO.
   */
  public async registrarFirmaPdfMemorando(
    pool: Pool,
    actor: ActorDocuCore,
    documentoInternoId: string,
    dto: RegistrarFirmaDnieMemorandoDto,
    claveIdempotencia?: string | null,
    correlationId: string = crypto.randomUUID(),
  ): Promise<{
    idempotente: boolean;
    evidencia: EvidenciaFirmaDocumentoInternoDto;
  }> {
    const claveEfectiva = claveIdempotencia?.trim() || dto.clave_idempotencia?.trim() || null;
    if (claveIdempotencia && dto.clave_idempotencia && claveIdempotencia.trim() !== dto.clave_idempotencia.trim()) {
      throw new ValidationError({
        invalidParams: [
          {
            name: 'clave_idempotencia',
            reason: 'La cabecera Idempotency-Key no coincide con la clave enviada en el cuerpo.',
          },
        ],
      });
    }

    // Fail-closed si el proveedor es de laboratorio en entorno de producción
    const esProduccion = process.env.NODE_ENV === 'production' || process.env.APP_ENV === 'production';
    if (dto.proveedor === 'LAB_CRYPTO_TEST' && esProduccion) {
      throw new ForbiddenError({
        code: 'PROVEEDOR_LABORATORIO_PROHIBIDO_EN_PRODUCCION',
        detail: 'Los artefactos de prueba de laboratorio están prohibidos en entorno productivo.',
      });
    }

    let pdfFirmadoBuf: Buffer;
    try {
      const limpioB64 = dto.pdf_firmado_b64.replace(/\s+/g, '');
      pdfFirmadoBuf = Buffer.from(limpioB64, 'base64');
      if (pdfFirmadoBuf.length < 200) {
        throw new Error('Tamaño insuficiente');
      }
    } catch {
      throw new ValidationError({
        invalidParams: [{ name: 'pdf_firmado_b64', reason: 'El payload Base64 no corresponde a un archivo PDF válido.' }],
      });
    }

    const sha256PdfRecibido = this.storage.calcularSha256Buffer(pdfFirmadoBuf);
    const tablaM59Existe = await this.tablaFirmaInternaExiste(pool);
    if (!tablaM59Existe) {
      throw new AppError({
        status: 501,
        code: 'MIGRACION_59_NO_APLICADA',
        message:
          'La tabla aditiva sigd_doc.firma_documento_interno (Migración 59) no se encuentra aplicada en esta base de datos.',
      });
    }

    const cliente = await pool.connect();
    let pdfFirmadoGuardadoEnEsteIntento = false;

    try {
      await cliente.query('BEGIN');

      // Bloqueo transaccional exclusivo para evitar firma concurrente del mismo memorando
      await cliente.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
        `firma_doc_interno_${documentoInternoId}`,
      ]);

      // Verificar si clave de idempotencia se usó en OTRO documento
      if (claveEfectiva) {
        const resOtraClave = await cliente.query<{ documento_interno_id: string }>(
          `SELECT documento_interno_id::text
             FROM sigd_doc.firma_documento_interno
            WHERE clave_idempotencia = $1
            LIMIT 1`,
          [claveEfectiva],
        );
        if ((resOtraClave.rowCount ?? 0) > 0 && resOtraClave.rows[0].documento_interno_id !== documentoInternoId) {
          throw new ConflictError({
            code: 'CLAVE_IDEMPOTENCIA_REUTILIZADA',
            message: 'La clave de idempotencia ya fue utilizada para firmar otro memorando.',
          });
        }
      }

      const resDoc = await cliente.query<{
        documento_interno_id: string;
        tipo_documental_codigo: string;
        area_emisora_id: string;
        estado: string;
        cvd: string | null;
      }>(
        `SELECT di.documento_interno_id::text, td.codigo AS tipo_documental_codigo,
                di.area_emisora_id::text, di.estado, di.cvd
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
            'La firma digital de Resoluciones Institucionales (RES) está deshabilitada en Bloque 5B-3 Fase 2A (reservada para Fase 2B / PKI RENIEC).',
        });
      }

      // Validar autoridad del firmante antes de verificar o responder idempotentemente
      const compFirma = await evaluarCompetenciaDocumental(cliente, actor, {
        areaEmisoraId: doc.area_emisora_id,
        tipoDocumentalCodigo: doc.tipo_documental_codigo,
        accion: 'FIRMAR',
      });
      if (!compFirma.autorizado) {
        throw new ForbiddenError({
          code: compFirma.codigoDenegacion ?? 'SIN_COMPETENCIA_FIRMA_UNIDAD',
          detail: compFirma.motivoDenegacion ?? 'El usuario no posee competencia vigente para firmar en esta unidad.',
        });
      }

      // Verificar si ya existe evidencia asentada WORM (manejo idempotente o conflicto)
      const resExistente = await cliente.query<{
        firma_documento_interno_id: string;
        documento_interno_id: string;
        cvd: string;
        firmante_nombre: string;
        firmante_dni: string;
        certificado_emisor: string;
        certificado_serial: string;
        certificado_thumbprint: string;
        certificado_valido_desde: string;
        certificado_valido_hasta: string;
        algoritmo_firma: string;
        proveedor_firma: string;
        nivel_confianza: string;
        naturaleza_firma: string;
        estado_verificacion: string;
        estado_revocacion: string;
        sha256_preparado: string;
        sha256_firmado: string;
        sha256_byte_range: string | null;
        s3_bucket: string;
        s3_key: string;
        clave_idempotencia: string | null;
        fecha_sello_firma: string;
      }>(
        `SELECT firma_documento_interno_id::text, documento_interno_id::text, cvd,
                firmante_nombre, firmante_dni, certificado_emisor, certificado_serial,
                certificado_thumbprint, certificado_valido_desde::text, certificado_valido_hasta::text,
                algoritmo_firma, proveedor_firma, nivel_confianza, naturaleza_firma,
                estado_verificacion, estado_revocacion, sha256_preparado, sha256_firmado,
                sha256_byte_range, s3_bucket, s3_key, clave_idempotencia, fecha_sello_firma::text
           FROM sigd_doc.firma_documento_interno
          WHERE documento_interno_id = $1::uuid`,
        [documentoInternoId],
      );

      if ((resExistente.rowCount ?? 0) > 0) {
        const reg = resExistente.rows[0];
        const hashCoincide = reg.sha256_firmado.toLowerCase() === sha256PdfRecibido.toLowerCase();
        const claveCoincide = Boolean(
          claveEfectiva && reg.clave_idempotencia && reg.clave_idempotencia === claveEfectiva,
        );

        if (hashCoincide && claveCoincide) {
          await cliente.query('COMMIT');
          return {
            idempotente: true,
            evidencia: {
              ...reg,
              cvd_estado_publico: doc.estado === 'EMITIDO' ? 'ACTIVO_EMITIDO' : 'INACTIVO_NO_EMITIDO',
              nivel_confianza: reg.nivel_confianza as EvidenciaFirmaDocumentoInternoDto['nivel_confianza'],
              naturaleza_firma: reg.naturaleza_firma as EvidenciaFirmaDocumentoInternoDto['naturaleza_firma'],
            },
          };
        }

        throw new ConflictError({
          code: hashCoincide ? 'CLAVE_IDEMPOTENCIA_REUTILIZADA' : 'EVIDENCIA_FIRMA_CONFLICTO',
          message: hashCoincide
            ? 'La firma ya fue registrada bajo otra clave de idempotencia.'
            : 'El memorando ya posee una firma digital WORM asentada con un PDF o hash diferente.',
        });
      }

      if (doc.estado !== 'PENDIENTE_FIRMA') {
        throw new ConflictError({
          code: 'TRANSICION_ESTADO_INVALIDA',
          message: `Solo documentos en estado PENDIENTE_FIRMA pueden registrar firma digital (estado actual: ${doc.estado}).`,
        });
      }

      // Validar sesión efímera de preparación (TOCTOU guard)
      const prep = await this.prepStore.obtener(dto.preparacion_id);
      if (!prep) {
        throw new AppError({
          status: 422,
          code: 'CONTEXTO_PREPARACION_EXPIRADO',
          message: 'La sesión de preparación de firma expiró o no existe. Genere una nueva preparación.',
        });
      }
      if (prep.usuarioId !== actor.idUsuario || prep.documentoId !== documentoInternoId) {
        throw new ForbiddenError({
          code: 'PREPARACION_OTRO_USUARIO',
          detail: 'La sesión de firma corresponde a otro usuario o documento distinto.',
        });
      }
      if (prep.consumido) {
        throw new ConflictError({
          code: 'PREPARACION_YA_CONSUMIDA',
          message: 'La sesión de preparación ya fue consumida anteriormente.',
        });
      }

      // Recuperar PDF firmable original con QR/CVD pre-estampado y verificar su hash exacto
      const pdfFirmableOriginal = await this.storage.obtenerPdfFirmableCvd(
        documentoInternoId,
        prep.hashSha256,
      );

      // Verificación criptográfica PAdES real
      const permitirCualquierDniLab = esModoLabCualquierDniHabilitado();
      const permitirCualquierDniReniec = esModoCualquierDnieReniecValidoHabilitado();
      const verif = this.padesVerifier.verificarPdfFirmado({
        pdfFirmado: pdfFirmadoBuf,
        pdfPreparadoOriginal: pdfFirmableOriginal,
        dniFirmanteEsperado: prep.personaNumeroDocumento,
        omitirCoincidenciaDni: permitirCualquierDniLab || permitirCualquierDniReniec,
      });

      const cvdFinal = doc.cvd ?? prep.cvd;
      if (!cvdFinal) {
        throw new AppError({
          status: 500,
          code: 'CVD_NO_RESERVADO',
          message: 'El documento carece de CVD reservado antes de firmar.',
        });
      }

      // Almacenar PDF definitivamente firmado de manera inmutable (CERO modificaciones posteriores)
      const storageRes = await this.storage.guardarPdfFirmadoInmutable({
        documento_interno_id: documentoInternoId,
        pdfFirmadoBytes: pdfFirmadoBuf,
        sha256Firmado: verif.sha256Firmado,
        cvd: cvdFinal,
      });
      pdfFirmadoGuardadoEnEsteIntento = true;

      const nivelConfianza: 'OFICIAL_RENIEC' | 'LABORATORIO_NO_OFICIAL' = verif.esFirmaLaboratorio
        ? 'LABORATORIO_NO_OFICIAL'
        : 'OFICIAL_RENIEC';
      const estadoVerificacion = verif.esFirmaLaboratorio
        ? 'VERIFICADA_LABORATORIO'
        : 'VERIFICADA_OFICIAL_SIN_OCSP';

      const correlationUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        correlationId,
      )
        ? correlationId
        : crypto.randomUUID();

      const resInsert = await cliente.query<{
        firma_documento_interno_id: string;
        fecha_sello_firma: string;
      }>(
        `INSERT INTO sigd_doc.firma_documento_interno (
           documento_interno_id, cvd, persona_id, cuenta_usuario_id,
           firmante_nombre, firmante_dni,
           certificado_emisor, certificado_serial, certificado_thumbprint,
           certificado_valido_desde, certificado_valido_hasta, certificado_publico_pem,
           algoritmo_firma, proveedor_firma, nivel_confianza, naturaleza_firma,
           estado_verificacion, estado_revocacion,
           sha256_preparado, sha256_firmado, sha256_byte_range, firma_b64,
           s3_bucket, s3_key, clave_idempotencia, correlation_id, fecha_sello_firma
         ) VALUES (
           $1::uuid, $2, $3::uuid, $4::uuid,
           $5, $6,
           $7, $8, $9,
           $10::timestamptz, $11::timestamptz, $12,
           $13, $14, $15, 'PADES_PDF',
           $16, $17,
           $18, $19, $20, $21,
           $22, $23, $24, $25::uuid, now()
         )
         RETURNING firma_documento_interno_id::text, fecha_sello_firma::text`,
        [
          documentoInternoId,
          cvdFinal,
          prep.personaId,
          actor.idUsuario,
          verif.nombreTitularCertificado || prep.personaNombreCompleto,
          verif.dniTitularCertificado,
          verif.certificadoEmisor,
          verif.certificadoSerial,
          verif.certificadoThumbprint,
          verif.certificadoValidoDesde,
          verif.certificadoValidoHasta,
          verif.certificadoPem,
          verif.algoritmoFirma,
          dto.proveedor ?? 'DNIE_BIT4ID',
          nivelConfianza,
          estadoVerificacion,
          verif.estadoRevocacion,
          prep.hashSha256,
          verif.sha256Firmado,
          verif.sha256ByteRange,
          verif.firmaB64,
          storageRes.bucket,
          storageRes.claveS3,
          claveEfectiva,
          correlationUuid,
        ],
      );

      // Transicionar documento_interno -> FIRMADO (NO EMITIDO todavía; CVD sigue inactivo públicamente)
      await cliente.query(
        `UPDATE sigd_doc.documento_interno
            SET estado = 'FIRMADO',
                firmado_en = now(),
                sha256_firmado = $1,
                cvd = $2,
                actualizado_en = now()
          WHERE documento_interno_id = $3::uuid`,
        [verif.sha256Firmado, cvdFinal, documentoInternoId],
      );

      await cliente.query(
        `INSERT INTO sigd_audit.bitacora_auditoria (
           id_auditoria, correlation_id, usuario_id, esquema, tabla, operacion, datos_antes, datos_despues, fecha_hora
         ) VALUES (
           gen_random_uuid(), $1::uuid, $2::uuid, 'sigd_doc', 'firma_documento_interno', 'INSERT', $3::jsonb, $4::jsonb, now()
         )`,
        [
          correlationUuid,
          actor.idUsuario,
          JSON.stringify({
            documento_interno_id: documentoInternoId,
            estado_anterior: 'PENDIENTE_FIRMA',
            sha256_preparado_cvd: prep.hashSha256,
          }),
          JSON.stringify({
            documento_interno_id: documentoInternoId,
            estado_nuevo: 'FIRMADO',
            firma_documento_interno_id: resInsert.rows[0].firma_documento_interno_id,
            cvd_reservado: cvdFinal,
            cvd_estado_publico: 'INACTIVO_NO_EMITIDO',
            sha256_firmado: verif.sha256Firmado,
            sha256_byte_range: verif.sha256ByteRange,
            certificado_thumbprint: verif.certificadoThumbprint,
            nivel_confianza: nivelConfianza,
            estado_verificacion: estadoVerificacion,
            fuente_autoridad: compFirma.fuenteAutoridad,
            firmante_dni_certificado: verif.dniTitularCertificado,
            usuario_sesion_dni: prep.personaNumeroDocumento,
            modo_lab_cualquier_dnie: permitirCualquierDniLab,
            modo_reniec_cualquier_dnie: permitirCualquierDniReniec,
          }),
        ],
      );

      await cliente.query('COMMIT');
      await this.prepStore.consumir(dto.preparacion_id);

      return {
        idempotente: false,
        evidencia: {
          firma_documento_interno_id: resInsert.rows[0].firma_documento_interno_id,
          documento_interno_id: documentoInternoId,
          cvd: cvdFinal,
          cvd_estado_publico: 'INACTIVO_NO_EMITIDO',
          firmante_nombre: verif.nombreTitularCertificado || prep.personaNombreCompleto,
          firmante_dni: verif.dniTitularCertificado,
          certificado_emisor: verif.certificadoEmisor,
          certificado_serial: verif.certificadoSerial,
          certificado_thumbprint: verif.certificadoThumbprint,
          certificado_valido_desde: verif.certificadoValidoDesde,
          certificado_valido_hasta: verif.certificadoValidoHasta,
          algoritmo_firma: verif.algoritmoFirma,
          proveedor_firma: dto.proveedor ?? 'DNIE_BIT4ID',
          nivel_confianza: nivelConfianza,
          naturaleza_firma: 'PADES_PDF',
          estado_verificacion: estadoVerificacion,
          estado_revocacion: verif.estadoRevocacion,
          sha256_preparado: prep.hashSha256,
          sha256_firmado: verif.sha256Firmado,
          sha256_byte_range: verif.sha256ByteRange,
          s3_bucket: storageRes.bucket,
          s3_key: storageRes.claveS3,
          fecha_sello_firma: resInsert.rows[0].fecha_sello_firma,
        },
      };
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      if (pdfFirmadoGuardadoEnEsteIntento) {
        await this.storage.eliminarFirmadoCompensatorio(documentoInternoId).catch(() => undefined);
      }
      throw err;
    } finally {
      cliente.release();
    }
  }

  /**
   * Plan de contingencia sin lector HID/Bit4id: permite a la autoridad competente cargar el PDF
   * previamente preparado tras imprimirlo, firmarlo/sellarlo físicamente y escanearlo (%PDF-, máx 15 MB).
   * Preserva intactas las restricciones PKI de `sigd_doc.firma_documento_interno` (M59) y rechaza RES.
   */
  public async registrarContingenciaFirmaEscaneada(
    pool: Pool,
    actor: ActorDocuCore,
    documentoInternoId: string,
    dto: RegistrarContingenciaFirmaEscaneadaDto,
    claveIdempotencia?: string | null,
    correlationId: string = crypto.randomUUID(),
  ): Promise<{
    idempotente: boolean;
    evidencia: EvidenciaContingenciaEscaneadaDto;
  }> {
    if (claveIdempotencia && dto.clave_idempotencia && claveIdempotencia.trim() !== dto.clave_idempotencia.trim()) {
      throw new ValidationError({
        invalidParams: [
          {
            name: 'clave_idempotencia',
            reason: 'La cabecera Idempotency-Key no coincide con la clave enviada en el cuerpo.',
          },
        ],
      });
    }

    const pdfValidado = decodificarValidarPdfEscaneadoB64(dto.pdf_escaneado_b64, 'pdf_escaneado_b64');
    const cliente = await pool.connect();
    let pdfGuardadoEnEsteIntento = false;

    try {
      await cliente.query('BEGIN');
      await cliente.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
        `firma_doc_interno_${documentoInternoId}`,
      ]);

      const resDoc = await cliente.query<{
        documento_interno_id: string;
        tipo_documental_codigo: string;
        area_emisora_id: string;
        estado: string;
        cvd: string | null;
        sha256_firmado: string | null;
      }>(
        `SELECT di.documento_interno_id::text, td.codigo AS tipo_documental_codigo,
                di.area_emisora_id::text, di.estado, di.cvd, di.sha256_firmado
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
          code: 'CONTINGENCIA_NO_PERMITIDA_PARA_RES',
          message:
            'Las Resoluciones Institucionales (RES) requieren firma digital oficial y no admiten contingencia escaneada en DocuCore.',
        });
      }

      const compFirma = await evaluarCompetenciaDocumental(cliente, actor, {
        areaEmisoraId: doc.area_emisora_id,
        tipoDocumentalCodigo: doc.tipo_documental_codigo,
        accion: 'FIRMAR',
      });
      if (!compFirma.autorizado) {
        throw new ForbiddenError({
          code: compFirma.codigoDenegacion ?? 'SIN_COMPETENCIA_FIRMA_UNIDAD',
          detail: compFirma.motivoDenegacion ?? 'El usuario no posee competencia vigente para firmar en esta unidad.',
        });
      }

      if (doc.estado === 'FIRMADO') {
        if ((doc.sha256_firmado ?? '').toLowerCase() === pdfValidado.sha256) {
          await cliente.query('COMMIT');
          return {
            idempotente: true,
            evidencia: {
              documento_interno_id: documentoInternoId,
              cvd: doc.cvd ?? '',
              cvd_estado_publico: 'INACTIVO_NO_EMITIDO',
              metodo_firma: 'FIRMA_FISICA_ESCANEADA',
              algoritmo_firma: 'ESCANEO_FISICO_PDF',
              motivo_contingencia: dto.motivo_contingencia,
              sha256_firmado: pdfValidado.sha256,
              s3_bucket: '',
              s3_key: `firmados/${documentoInternoId}/documento.pdf`,
              tamano_bytes: pdfValidado.tamanoBytes,
            },
          };
        }
        throw new ConflictError({
          code: 'EVIDENCIA_FIRMA_CONFLICTO',
          message: 'El documento interno ya figura firmado con un archivo PDF o hash SHA-256 distinto.',
        });
      }

      if (doc.estado !== 'PENDIENTE_FIRMA') {
        throw new ConflictError({
          code: 'TRANSICION_ESTADO_INVALIDA',
          message: `Solo documentos en estado PENDIENTE_FIRMA pueden registrar contingencia física escaneada (estado actual: ${doc.estado}).`,
        });
      }

      const cvdFinal =
        doc.cvd ??
        `CVD-INT-${new Date().getFullYear()}-${crypto.randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()}`;

      const storageRes = await this.storage.guardarPdfFirmadoInmutable({
        documento_interno_id: documentoInternoId,
        pdfFirmadoBytes: pdfValidado.buffer,
        sha256Firmado: pdfValidado.sha256,
        cvd: cvdFinal,
      });
      pdfGuardadoEnEsteIntento = true;

      await cliente.query(
        `UPDATE sigd_doc.documento_interno
            SET estado = 'FIRMADO',
                firmado_en = now(),
                sha256_firmado = $1,
                cvd = $2,
                actualizado_en = now()
          WHERE documento_interno_id = $3::uuid`,
        [pdfValidado.sha256, cvdFinal, documentoInternoId],
      );

      const correlationUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        correlationId,
      )
        ? correlationId
        : crypto.randomUUID();

      await cliente.query(
        `INSERT INTO sigd_audit.bitacora_auditoria (
           id_auditoria, correlation_id, usuario_id, esquema, tabla, operacion, datos_antes, datos_despues, fecha_hora
         ) VALUES (
           gen_random_uuid(), $1::uuid, $2::uuid, 'sigd_doc', 'documento_interno', 'UPDATE', $3::jsonb, $4::jsonb, now()
         )`,
        [
          correlationUuid,
          actor.idUsuario,
          JSON.stringify({ documento_interno_id: documentoInternoId, estado_anterior: 'PENDIENTE_FIRMA' }),
          JSON.stringify({
            evento: 'CONTINGENCIA_FIRMA_FISICA_ESCANEADA',
            documento_interno_id: documentoInternoId,
            estado_nuevo: 'FIRMADO',
            metodo_firma: 'FIRMA_FISICA_ESCANEADA',
            algoritmo_firma: 'ESCANEO_FISICO_PDF',
            motivo_contingencia: dto.motivo_contingencia,
            cvd_reservado: cvdFinal,
            sha256_firmado: pdfValidado.sha256,
            s3_bucket: storageRes.bucket,
            s3_key: storageRes.claveS3,
            fuente_autoridad: compFirma.fuenteAutoridad,
          }),
        ],
      );

      await cliente.query('COMMIT');
      return {
        idempotente: false,
        evidencia: {
          documento_interno_id: documentoInternoId,
          cvd: cvdFinal,
          cvd_estado_publico: 'INACTIVO_NO_EMITIDO',
          metodo_firma: 'FIRMA_FISICA_ESCANEADA',
          algoritmo_firma: 'ESCANEO_FISICO_PDF',
          motivo_contingencia: dto.motivo_contingencia,
          sha256_firmado: pdfValidado.sha256,
          s3_bucket: storageRes.bucket,
          s3_key: storageRes.claveS3,
          tamano_bytes: pdfValidado.tamanoBytes,
        },
      };
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      if (pdfGuardadoEnEsteIntento) {
        await this.storage.eliminarFirmadoCompensatorio(documentoInternoId).catch(() => undefined);
      }
      throw err;
    } finally {
      cliente.release();
    }
  }

  /**
   * Registra cancelación o incidencia de hardware local en bitácora sin alterar estado ni correlativos.
   */
  public async registrarIncidenciaCancelacionFirma(
    pool: Pool,
    actor: ActorDocuCore,
    documentoInternoId: string,
    dto: CancelarFirmaMemorandoDto,
  ): Promise<{ registrado: true; estado_documento: string; correlativo_preservado: number | null }> {
    const resDoc = await pool.query<{
      tipo_documental_codigo: string;
      area_emisora_id: string;
      estado: string;
      numero_correlativo: number | null;
      numero_documento: string | null;
    }>(
      `SELECT td.codigo AS tipo_documental_codigo, di.area_emisora_id::text, di.estado, di.numero_correlativo, di.numero_documento
         FROM sigd_doc.documento_interno di
         JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = di.tipo_documental_id
        WHERE di.documento_interno_id = $1::uuid`,
      [documentoInternoId],
    );
    if (resDoc.rowCount === 0) {
      throw new NotFoundError({ detail: 'Documento no encontrado.' });
    }
    const doc = resDoc.rows[0];

    const comp = await evaluarCompetenciaDocumental(pool, actor, {
      areaEmisoraId: doc.area_emisora_id,
      tipoDocumentalCodigo: doc.tipo_documental_codigo,
      accion: 'FIRMAR',
    });
    if (!comp.autorizado) {
      throw new ForbiddenError({
        code: comp.codigoDenegacion ?? 'SIN_COMPETENCIA_FIRMA_UNIDAD',
        detail: comp.motivoDenegacion ?? 'No autorizado sobre esta unidad.',
      });
    }

    if (dto.preparacion_id) {
      const prep = await this.prepStore.obtener(dto.preparacion_id);
      if (prep && prep.usuarioId === actor.idUsuario && prep.documentoId === documentoInternoId && !prep.consumido) {
        await this.prepStore.eliminar(dto.preparacion_id);
      }
    }

    await pool.query(
      `INSERT INTO sigd_audit.bitacora_auditoria (
         id_auditoria, correlation_id, usuario_id, esquema, tabla, operacion, datos_despues, fecha_hora
       ) VALUES (
         gen_random_uuid(), gen_random_uuid(), $1::uuid, 'sigd_doc', 'documento_interno', 'UPDATE', $2::jsonb, now()
       )`,
      [
        actor.idUsuario,
        JSON.stringify({
          evento: 'INCIDENCIA_O_CANCELACION_FIRMA',
          documento_interno_id: documentoInternoId,
          estado_documento_preservado: doc.estado,
          numero_documento_preservado: doc.numero_documento,
          numero_correlativo_preservado: doc.numero_correlativo,
          codigo_evento: dto.codigo_evento,
          detalle: dto.detalle ?? null,
        }),
      ],
    );

    return {
      registrado: true,
      estado_documento: doc.estado,
      correlativo_preservado: doc.numero_correlativo,
    };
  }

  /**
   * Consulta la evidencia criptográfica asentada para un memorando firmado.
   */
  public async obtenerEvidenciaFirma(
    pool: Pool,
    actor: ActorDocuCore,
    documentoInternoId: string,
  ): Promise<EvidenciaFirmaDocumentoInternoDto> {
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
      throw new NotFoundError({ detail: 'Memorando no encontrado.' });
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
        code: comp.codigoDenegacion ?? 'BORRADOR_RESTRINGIDO_UNIDAD',
        detail: comp.motivoDenegacion ?? 'No posee acceso para consultar la evidencia de firma de este memorando.',
      });
    }

    if (!(await this.tablaFirmaInternaExiste(pool))) {
      throw new AppError({
        status: 501,
        code: 'MIGRACION_59_NO_APLICADA',
        message: 'La tabla sigd_doc.firma_documento_interno (Migración 59) no se encuentra instalada.',
      });
    }

    const resEv = await pool.query<{
      firma_documento_interno_id: string;
      documento_interno_id: string;
      cvd: string;
      firmante_nombre: string;
      firmante_dni: string;
      certificado_emisor: string;
      certificado_serial: string;
      certificado_thumbprint: string;
      certificado_valido_desde: string;
      certificado_valido_hasta: string;
      algoritmo_firma: string;
      proveedor_firma: string;
      nivel_confianza: string;
      naturaleza_firma: string;
      estado_verificacion: string;
      estado_revocacion: string;
      sha256_preparado: string;
      sha256_firmado: string;
      sha256_byte_range: string | null;
      s3_bucket: string;
      s3_key: string;
      fecha_sello_firma: string;
    }>(
      `SELECT firma_documento_interno_id::text, documento_interno_id::text, cvd,
              firmante_nombre, firmante_dni, certificado_emisor, certificado_serial,
              certificado_thumbprint, certificado_valido_desde::text, certificado_valido_hasta::text,
              algoritmo_firma, proveedor_firma, nivel_confianza, naturaleza_firma,
              estado_verificacion, estado_revocacion, sha256_preparado, sha256_firmado,
              sha256_byte_range, s3_bucket, s3_key, fecha_sello_firma::text
         FROM sigd_doc.firma_documento_interno
        WHERE documento_interno_id = $1::uuid`,
      [documentoInternoId],
    );

    if (resEv.rowCount === 0) {
      throw new NotFoundError({ detail: 'El memorando aún no cuenta con firma digital registrada.' });
    }

    const row = resEv.rows[0];
    return {
      ...row,
      cvd_estado_publico: doc.estado === 'EMITIDO' ? 'ACTIVO_EMITIDO' : 'INACTIVO_NO_EMITIDO',
      nivel_confianza: row.nivel_confianza as EvidenciaFirmaDocumentoInternoDto['nivel_confianza'],
      naturaleza_firma: row.naturaleza_firma as EvidenciaFirmaDocumentoInternoDto['naturaleza_firma'],
    };
  }

  /**
   * Retorna los bytes exactos del PDF firmado verificando coincidencia con sha256_firmado en PostgreSQL.
   */
  public async obtenerPdfFirmado(
    pool: Pool,
    actor: ActorDocuCore,
    documentoInternoId: string,
  ): Promise<{ buffer: Buffer; sha256Firmado: string; numeroDocumento: string }> {
    const resDoc = await pool.query<{
      area_emisora_id: string;
      area_destinataria_id: string;
      estado: string;
      creado_por: string;
      sha256_firmado: string | null;
      numero_documento: string | null;
    }>(
      `SELECT area_emisora_id::text, area_destinataria_id::text, estado, creado_por::text,
              sha256_firmado, numero_documento
         FROM sigd_doc.documento_interno
        WHERE documento_interno_id = $1::uuid`,
      [documentoInternoId],
    );

    if (resDoc.rowCount === 0) {
      throw new NotFoundError({ detail: 'Memorando no encontrado.' });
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
        code: comp.codigoDenegacion ?? 'BORRADOR_RESTRINGIDO_UNIDAD',
        detail: comp.motivoDenegacion ?? 'No posee acceso para descargar este PDF firmado.',
      });
    }

    if (!doc.sha256_firmado || (doc.estado !== 'FIRMADO' && doc.estado !== 'EMITIDO')) {
      throw new ConflictError({
        code: 'DOCUMENTO_NO_FIRMADO',
        message: 'El memorando aún no posee un PDF firmado digitalmente.',
      });
    }

    const buffer = await this.storage.obtenerPdfFirmado(documentoInternoId, doc.sha256_firmado);
    return {
      buffer,
      sha256Firmado: doc.sha256_firmado,
      numeroDocumento: doc.numero_documento ?? documentoInternoId,
    };
  }
}
