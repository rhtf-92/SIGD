import crypto from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../../shared/domain/errors/index.js';
import { AuthorizationService } from '../../core/auth/authorization.service.js';
import { registrarMutacion } from '../../audit/bitacora-auditoria.repository.js';
import { insertarEvento } from '../../audit/evento-outbox.repository.js';
import { SmtpService } from '../../core/notifications/smtp.service.js';
import { TesoreriaService } from '../tesoreria/tesoreria.service.js';
import { TesoreriaRepository } from '../tesoreria/tesoreria.repository.js';
import { SolicitudDinamicaRepository } from './solicitudDinamica.repository.js';

export interface VarianteTarifaTupaDto {
  codigoVariante: string;
  nombreVariante: string;
  descripcion: string | null;
  monto: number;
  moneda: string;
  fuente: string;
}

export interface ConfiguracionComercialDto {
  configId: string;
  codigoTupa: string;
  version: number;
  areaAtencionId: string;
  areaAtencionCodigo: string;
  areaAtencionNombre: string;
  productoNombre: string;
  unidadMedida: string;
  precioBase: number | null;
  tieneVariantes: boolean;
  requierePago: boolean;
  requiereAutorizacionSalida: boolean;
  autorizacionUnidadesRequeridas: string[];
  esProvisionalLab: boolean;
  variantes: VarianteTarifaTupaDto[];
  registroVersionId: string | null;
}

export interface ActorComercialArea {
  usuarioId: string;
  personaId: string | null;
  areaId: string;
  areaCodigo: string;
  areaNombre: string;
  contexto: string;
}

export interface TokenSolicitudComercialClaims {
  sub: string;
  typ: 'solicitud_comercial';
  idSolicitud: string;
  codigoSolicitud: string;
  personaId: string;
  verificacionId: string;
  correoVerificado: string;
  iat: number;
  exp: number;
}

interface FilaSolicitudComercialDb {
  id_solicitud: string;
  codigo_solicitud: string;
  tipo_formulario: string;
  codigo_tupa: string;
  denominacion: string;
  id_persona: string;
  nombre_solicitante: string;
  correo: string;
  telefono: string | null;
  monto_total: string | number;
  datos_formulario: Record<string, unknown>;
  estado: string;
  observacion: string | null;
  fecha_solicitud: Date;
  fecha_actualizacion: Date;
  area_asignada_id: string | null;
  area_asignada_codigo?: string | null;
  area_asignada_nombre?: string | null;
  config_comercial_id: string | null;
  variante_codigo: string | null;
  precio_unitario_aplicado: string | number | null;
  cantidad_solicitada: string | number | null;
  cantidad_disponible: string | number | null;
  cantidad_ofrecida: string | number | null;
  cantidad_aceptada: string | number | null;
  cantidad_entregada: string | number | null;
  version_concurrencia: number;
  autorizacion_salida_estado: string | null;
  autorizacion_salida_ref: string | null;
  observacion_operativa: string | null;
  fecha_entrega: Date | null;
  unidad_medida?: string | null;
  requiere_pago?: boolean | null;
  requiere_autorizacion_salida?: boolean | null;
  es_provisional_lab?: boolean | null;
}

function secretoJwtComercial(): string {
  const s = process.env.AUTH_JWT_SECRET ?? process.env.JWT_SECRET;
  if (!s || s.trim().length < 32) {
    throw new Error('AUTH_JWT_SECRET no configurado o demasiado corto para token comercial.');
  }
  return s;
}

function base64url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function fromBase64url(input: string): Buffer {
  const pad = input.length % 4 === 0 ? '' : '='.repeat(4 - (input.length % 4));
  return Buffer.from(input.replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64');
}

export function firmarTokenSolicitudComercial(datos: {
  idSolicitud: string;
  codigoSolicitud: string;
  personaId: string;
  verificacionId: string;
  correoVerificado: string;
}): string {
  const ahora = Math.floor(Date.now() / 1000);
  const claims: TokenSolicitudComercialClaims = {
    sub: datos.personaId,
    typ: 'solicitud_comercial',
    idSolicitud: datos.idSolicitud,
    codigoSolicitud: datos.codigoSolicitud,
    personaId: datos.personaId,
    verificacionId: datos.verificacionId,
    correoVerificado: datos.correoVerificado,
    iat: ahora,
    exp: ahora + 3600,
  };
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64url(JSON.stringify(claims));
  const sig = base64url(
    crypto.createHmac('sha256', secretoJwtComercial()).update(`${header}.${payload}`).digest(),
  );
  return `${header}.${payload}.${sig}`;
}

export function verificarTokenSolicitudComercial(token: string): TokenSolicitudComercialClaims {
  const partes = token.split('.');
  if (partes.length !== 3) {
    throw new UnauthorizedError({ detail: 'Token temporal de consulta comercial inválido.' });
  }
  const [header, payload, sig] = partes;
  const esperada = base64url(
    crypto.createHmac('sha256', secretoJwtComercial()).update(`${header}.${payload}`).digest(),
  );
  const a = Buffer.from(sig);
  const b = Buffer.from(esperada);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new UnauthorizedError({ detail: 'Firma inválida del token de consulta comercial.' });
  }
  const claims = JSON.parse(fromBase64url(payload).toString('utf8')) as TokenSolicitudComercialClaims;
  const ahora = Math.floor(Date.now() / 1000);
  if (
    claims.typ !== 'solicitud_comercial' ||
    !claims.idSolicitud ||
    !claims.personaId ||
    typeof claims.exp !== 'number' ||
    claims.exp <= ahora
  ) {
    throw new UnauthorizedError({ detail: 'El acceso temporal para esta solicitud ha expirado o es inválido.' });
  }
  return claims;
}

const toNum = (v: string | number | null | undefined): number | null => {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const ESTADOS_TERMINALES_INMUTABLES = new Set(['CERRADA', 'CANCELADA', 'CANCELADO']);

export class AtencionComercialService {
  private readonly solicitudRepo: SolicitudDinamicaRepository;
  private readonly tesoreriaRepo: TesoreriaRepository;
  private readonly tesoreriaService: TesoreriaService;
  private readonly authService: AuthorizationService;
  private readonly smtpService: SmtpService;

  constructor(
    private readonly pool: Pool,
    authService?: AuthorizationService,
    smtpService?: SmtpService,
  ) {
    this.solicitudRepo = new SolicitudDinamicaRepository(pool);
    this.tesoreriaRepo = new TesoreriaRepository();
    this.authService = authService ?? new AuthorizationService(pool);
    this.tesoreriaService = new TesoreriaService(pool, this.tesoreriaRepo, undefined, undefined, this.authService);
    this.smtpService = smtpService ?? new SmtpService();
  }

  /**
   * Obtiene la configuración comercial provisional activa y tarifas reales desde TUPA/variantes.
   * Devuelve `null` si el procedimiento no pertenece al piloto comercial configurado.
   */
  async obtenerConfiguracionActiva(
    codigoTupa: string,
    clienteParam?: Pool | PoolClient,
  ): Promise<ConfiguracionComercialDto | null> {
    const db = clienteParam ?? this.pool;
    const cfgRes = await db.query<{
      config_id: string;
      codigo_tupa: string;
      version: number;
      area_atencion_id: string;
      area_codigo: string;
      area_nombre: string;
      producto_nombre: string;
      unidad_medida: string;
      precio_base: string | null;
      tiene_variantes: boolean;
      requiere_pago: boolean;
      requiere_autorizacion_salida: boolean;
      autorizacion_unidades_requeridas: unknown;
      es_provisional_lab: boolean;
      registro_version_id: string | null;
      tupa_monto: string | null;
    }>(
      `SELECT cac.config_id::text,
              cac.codigo_tupa,
              cac.version,
              cac.area_atencion_id::text,
              a.codigo AS area_codigo,
              a.nombre AS area_nombre,
              cac.producto_nombre,
              cac.unidad_medida,
              cac.precio_base::text,
              cac.tiene_variantes,
              cac.requiere_pago,
              cac.requiere_autorizacion_salida,
              cac.autorizacion_unidades_requeridas,
              cac.es_provisional_lab,
              tp.registro_version_id::text,
              tp.monto::text AS tupa_monto
         FROM sigd_doc.configuracion_atencion_comercial cac
         JOIN sigd_org.area a ON a.area_id = cac.area_atencion_id
         LEFT JOIN sigd_doc.tupa_procedimiento tp ON tp.codigo_ref = cac.codigo_tupa AND tp.activo = true
        WHERE cac.codigo_tupa = $1
          AND cac.activo = true
        ORDER BY cac.version DESC
        LIMIT 1`,
      [codigoTupa],
    ).catch(() => ({ rows: [] as any[] }));

    const row = cfgRes.rows[0];
    if (!row) return null;

    const varRes = await db.query<{
      codigo_variante: string;
      nombre_variante: string;
      descripcion: string | null;
      monto: string;
      moneda: string;
      fuente: string;
    }>(
      `SELECT tv.codigo_variante, tv.nombre_variante, tv.descripcion, tv.monto::text, tv.moneda, tv.fuente
         FROM sigd_doc.tupa_tarifa_variante tv
         JOIN sigd_doc.tupa_procedimiento tp ON tp.id_procedimiento = tv.id_procedimiento
        WHERE tp.codigo_ref = $1 AND tp.activo = true
        ORDER BY tv.orden ASC`,
      [codigoTupa],
    );

    const precioBase =
      row.precio_base !== null
        ? Number(row.precio_base)
        : row.tupa_monto !== null
          ? Number(row.tupa_monto)
          : null;

    return {
      configId: row.config_id,
      codigoTupa: row.codigo_tupa,
      version: row.version,
      areaAtencionId: row.area_atencion_id,
      areaAtencionCodigo: row.area_codigo,
      areaAtencionNombre: row.area_nombre,
      productoNombre: row.producto_nombre,
      unidadMedida: row.unidad_medida,
      precioBase: precioBase !== null && Number.isFinite(precioBase) ? precioBase : null,
      tieneVariantes: row.tiene_variantes,
      requierePago: row.requiere_pago,
      requiereAutorizacionSalida: row.requiere_autorizacion_salida,
      autorizacionUnidadesRequeridas: Array.isArray(row.autorizacion_unidades_requeridas)
        ? row.autorizacion_unidades_requeridas.map(String)
        : [],
      esProvisionalLab: row.es_provisional_lab,
      variantes: varRes.rows.map((v) => ({
        codigoVariante: v.codigo_variante,
        nombreVariante: v.nombre_variante,
        descripcion: v.descripcion,
        monto: Number(v.monto),
        moneda: v.moneda,
        fuente: v.fuente,
      })),
      registroVersionId: row.registro_version_id ?? null,
    };
  }

  /**
   * Radica una solicitud comercial (`SOL-*`) para los procedimientos configurados,
   * asignándola al área productiva correspondiente, sin crear expediente CUT y sin
   * exigir PDFs obligatorios que correspondan a actuaciones internas.
   */
  async radicarSolicitudComercial(params: {
    codigoTupa: string;
    denominacion: string;
    idPersona: string;
    usuarioActorId: string | null;
    nombreSolicitante: string;
    correo: string;
    telefono?: string;
    datosFormulario: Record<string, unknown>;
    observacion?: string;
    idempotencyKey?: string | null;
  }) {
    const config = await this.obtenerConfiguracionActiva(params.codigoTupa);
    if (!config) {
      throw new ValidationError({
        message: 'El procedimiento no tiene configuración comercial activa.',
        invalidParams: [{ name: 'codigoTupa', reason: 'SIN_CONFIGURACION_COMERCIAL' }],
      });
    }

    if (params.idempotencyKey) {
      const previa = await this.pool.query<FilaSolicitudComercialDb>(
        `SELECT sd.*, a.codigo AS area_asignada_codigo, a.nombre AS area_asignada_nombre
           FROM sigd_doc.solicitud_tramite_dinamico sd
           LEFT JOIN sigd_org.area a ON a.area_id = sd.area_asignada_id
          WHERE sd.idempotency_key_radicacion = $1
          LIMIT 1`,
        [params.idempotencyKey],
      );
      if (previa.rows[0]) {
        return this.mapearDetalle(previa.rows[0]);
      }
    }

    const cantidadSolicitada = Number(params.datosFormulario.cantidad ?? 1);
    if (!Number.isFinite(cantidadSolicitada) || cantidadSolicitada <= 0) {
      throw new ValidationError({
        message: 'Cantidad solicitada inválida.',
        invalidParams: [{ name: 'cantidad', reason: 'La cantidad solicitada debe ser mayor a cero.' }],
      });
    }

    let varianteCodigo: string | null = null;
    let precioUnitario: number | null = config.precioBase;

    if (config.tieneVariantes) {
      if (config.variantes.length === 0) {
        throw new ValidationError({
          code: 'TARIFA_NO_CONFIRMADA',
          message: 'El procedimiento requiere tarifa por variante, pero no hay variantes confirmadas en el catálogo TUPA.',
          invalidParams: [{ name: 'varianteCodigo', reason: 'TARIFA_NO_CONFIRMADA' }],
        });
      }
      const rawVar = String(
        params.datosFormulario.varianteCodigo ?? params.datosFormulario.tamano ?? params.datosFormulario.variante ?? '',
      ).trim().toUpperCase();
      const variante = config.variantes.find(
        (v) =>
          v.codigoVariante.toUpperCase() === rawVar ||
          v.nombreVariante.toUpperCase() === rawVar,
      );
      if (!variante) {
        throw new ValidationError({
          message: 'Debe seleccionar una variante tarifada válida del TUPA.',
          invalidParams: [
            {
              name: 'varianteCodigo',
              reason: `Variantes válidas: ${config.variantes.map((v) => `${v.codigoVariante} (S/ ${v.monto.toFixed(2)})`).join(', ')}.`,
            },
          ],
        });
      }
      varianteCodigo = variante.codigoVariante;
      precioUnitario = variante.monto;
    }

    if (precioUnitario === null || !Number.isFinite(precioUnitario) || precioUnitario <= 0) {
      throw new ValidationError({
        code: 'TARIFA_NO_CONFIRMADA',
        message: 'No existe una tarifa unitaria confirmada en el TUPA o configuración provisional para este producto.',
        invalidParams: [{ name: 'monto', reason: 'TARIFA_NO_CONFIRMADA' }],
      });
    }

    const montoEstimado = Math.round(cantidadSolicitada * precioUnitario * 100) / 100;
    const codigoSolicitud = await this.solicitudRepo.generarCodigoCorrelativo();

    const datosSanitizados: Record<string, unknown> = {
      ...params.datosFormulario,
      productoNombre: config.productoNombre,
      unidadMedida: config.unidadMedida,
      ...(varianteCodigo ? { varianteCodigo } : {}),
      cantidad: cantidadSolicitada,
    };
    delete datosSanitizados.idPersona;
    delete datosSanitizados.dni;
    delete datosSanitizados.correo;
    delete datosSanitizados.nombre;
    delete datosSanitizados.usuario;
    delete datosSanitizados.precioUnitario;
    delete datosSanitizados.precio;
    delete datosSanitizados.montoTotal;
    delete datosSanitizados.total;

    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');

      const autEstadoInicial = config.requiereAutorizacionSalida
        ? 'PENDIENTE_CONFIGURACION_INSTITUCIONAL'
        : 'NO_APLICA';

      const ins = await cliente.query<FilaSolicitudComercialDb>(
        `INSERT INTO sigd_doc.solicitud_tramite_dinamico (
           codigo_solicitud,
           tipo_formulario,
           codigo_tupa,
           denominacion,
           id_persona,
           nombre_solicitante,
           correo,
           telefono,
           monto_total,
           datos_formulario,
           estado,
           observacion,
           area_asignada_id,
           config_comercial_id,
           variante_codigo,
           precio_unitario_aplicado,
           cantidad_solicitada,
           version_concurrencia,
           idempotency_key_radicacion,
           autorizacion_salida_estado
         ) VALUES (
           $1, 'VENTA_BIEN', $2, $3, $4::uuid, $5, $6, $7, $8, $9::jsonb,
           'SOLICITADA', $10, $11::uuid, $12::uuid, $13, $14, $15, 1, $16, $17
         )
         RETURNING *`,
        [
          codigoSolicitud,
          params.codigoTupa,
          params.denominacion,
          params.idPersona,
          params.nombreSolicitante,
          params.correo.trim().toLowerCase(),
          params.telefono?.trim() ?? null,
          montoEstimado,
          JSON.stringify(datosSanitizados),
          params.observacion?.trim() ?? null,
          config.areaAtencionId,
          config.configId,
          varianteCodigo,
          precioUnitario,
          cantidadSolicitada,
          params.idempotencyKey ?? null,
          autEstadoInicial,
        ],
      );

      const creada = ins.rows[0];

      await cliente.query(
        `INSERT INTO sigd_doc.solicitud_comercial_historial (
           id_solicitud, actor_usuario_id, actor_persona_id, actor_area_id,
           tipo_evento, estado_anterior, estado_posterior, detalle, metadatos
         ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'RADICADA', NULL, 'SOLICITADA', $5, $6::jsonb)`,
        [
          creada.id_solicitud,
          params.usuarioActorId,
          params.idPersona,
          config.areaAtencionId,
          `Solicitud comercial ${codigoSolicitud} registrada (${cantidadSolicitada} ${config.unidadMedida}${varianteCodigo ? `, variante ${varianteCodigo}` : ''}) y asignada a ${config.areaAtencionNombre}.`,
          JSON.stringify({
            codigoTupa: params.codigoTupa,
            configVersion: config.version,
            areaCodigo: config.areaAtencionCodigo,
            precioUnitario,
            cantidadSolicitada,
          }),
        ],
      );

      const correoAreaRes = await cliente.query<{ correo: string }>(
        `SELECT cu.correo
           FROM sigd_org.asignacion_perfil_operativo ap
           JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = ap.id_usuario AND cu.activo = true
          WHERE ap.area_id = $1::uuid AND ap.estado = 'ACTIVO'
          ORDER BY ap.creado_en ASC LIMIT 1`,
        [config.areaAtencionId],
      );

      await insertarEvento(cliente, {
        agregado: 'SOLICITUD_COMERCIAL',
        tipo_evento: 'SolicitudComercialActualizada',
        payload: {
          solicitud_dinamica_id: creada.id_solicitud,
          codigo_solicitud: codigoSolicitud,
          cut: codigoSolicitud,
          persona_id: params.idPersona,
          usuario_id: params.usuarioActorId,
          correo_destinatario: params.correo.trim().toLowerCase(),
          correo_area: correoAreaRes.rows[0]?.correo ?? null,
          area_id: config.areaAtencionId,
          estado_nuevo: 'SOLICITADA',
          producto: config.productoNombre,
          tipo_acto: 'SOLICITUD_RECIBIDA',
          asunto: `Solicitud comercial registrada — ${codigoSolicitud}`,
          mensaje: `Su solicitud ${codigoSolicitud} por ${cantidadSolicitada} ${config.unidadMedida} de ${config.productoNombre} fue recibida y derivada a ${config.areaAtencionNombre} para verificar disponibilidad.`,
        },
      });

      await cliente.query('COMMIT');
      return this.mapearDetalle({
        ...creada,
        area_asignada_codigo: config.areaAtencionCodigo,
        area_asignada_nombre: config.areaAtencionNombre,
        unidad_medida: config.unidadMedida,
        requiere_pago: config.requierePago,
        requiere_autorizacion_salida: config.requiereAutorizacionSalida,
        es_provisional_lab: config.esProvisionalLab,
      });
    } catch (error) {
      try {
        await cliente.query('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      if (
        params.idempotencyKey &&
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === '23505'
      ) {
        const previa = await this.pool.query<FilaSolicitudComercialDb>(
          `SELECT sd.*, a.codigo AS area_asignada_codigo, a.nombre AS area_asignada_nombre
             FROM sigd_doc.solicitud_tramite_dinamico sd
             LEFT JOIN sigd_org.area a ON a.area_id = sd.area_asignada_id
            WHERE sd.idempotency_key_radicacion = $1
            LIMIT 1`,
          [params.idempotencyKey],
        );
        if (previa.rows[0]) {
          return this.mapearDetalle(previa.rows[0]);
        }
      }
      throw error;
    } finally {
      cliente.release();
    }
  }

  /**
   * Resuelve y exige autorización institucional estricta acotada al área productiva del actor.
   * Rechaza contextos personales, usuarios sin asignación orgánica activa y permisos cross-área.
   */
  async exigirActorAreaProductiva(params: {
    usuarioId: string;
    contexto: string;
    permiso: 'EXPEDIENTE_VER' | 'EXPEDIENTE_ATENDER';
    areaRequeridaId?: string | null;
  }): Promise<ActorComercialArea> {
    if (params.contexto !== 'INSTITUCIONAL') {
      throw new ForbiddenError({
        detail: 'La atención de solicitudes comerciales requiere contexto operativo INSTITUCIONAL.',
      });
    }

    const asigRes = await this.pool.query<{
      id_persona: string | null;
      area_id: string | null;
      area_codigo: string | null;
      area_nombre: string | null;
    }>(
      `SELECT cu.id_persona::text,
              ap.area_id::text,
              a.codigo AS area_codigo,
              a.nombre AS area_nombre
         FROM sigd_auth.cuenta_usuario cu
         JOIN sigd_org.asignacion_perfil_operativo ap
           ON ap.id_usuario = cu.id_usuario
          AND ap.estado = 'ACTIVO'
          AND ap.scope = 'AREA'
         JOIN sigd_org.area a ON a.area_id = ap.area_id
        WHERE cu.id_usuario = $1::uuid
          AND cu.activo = true
        ORDER BY ap.creado_en ASC
        LIMIT 1`,
      [params.usuarioId],
    );

    const actor = asigRes.rows[0];
    if (!actor || !actor.area_id || !actor.area_codigo) {
      throw new ForbiddenError({
        detail: 'AREA_SIN_ASIGNACION: Su cuenta no tiene asignación operativa acotada a un área productiva.',
      });
    }

    const decision = await this.authService.autorizar({
      usuarioId: params.usuarioId,
      accion: params.permiso,
      contextoOperacion: 'INSTITUCIONAL',
      recurso: { tipo: 'EXPEDIENTE', areaId: actor.area_id },
      modoEstricto: true,
    });
    if (!decision.autorizado) {
      throw new ForbiddenError({
        detail: decision.motivoInterno ?? `No cuenta con permiso '${params.permiso}' en ${actor.area_codigo}.`,
      });
    }

    if (params.areaRequeridaId && params.areaRequeridaId !== actor.area_id) {
      throw new ForbiddenError({
        code: 'AREA_SIN_COMPETENCIA_COMERCIAL',
        detail: `La solicitud pertenece a otra unidad y no puede ser consultada o atendida desde ${actor.area_codigo}.`,
      });
    }

    // Confirmar que el área del actor corresponde a una unidad productiva configurada o solicitada explícitamente
    if (!params.areaRequeridaId) {
      const cfgArea = await this.pool.query<{ ok: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM sigd_doc.configuracion_atencion_comercial
            WHERE area_atencion_id = $1::uuid AND activo = true
         ) AS ok`,
        [actor.area_id],
      );
      if (cfgArea.rows[0]?.ok !== true) {
        throw new ForbiddenError({
          code: 'AREA_SIN_COMPETENCIA_COMERCIAL',
          detail: `La unidad ${actor.area_codigo} no tiene procedimientos comerciales asignados.`,
        });
      }
    }

    return {
      usuarioId: params.usuarioId,
      personaId: actor.id_persona,
      areaId: actor.area_id,
      areaCodigo: actor.area_codigo,
      areaNombre: actor.area_nombre ?? actor.area_codigo,
      contexto: params.contexto,
    };
  }

  /**
   * Lista la bandeja exclusiva del área productiva del actor (`COORD_PAGR` o `COORD_MFOR`).
   */
  async listarBandejaArea(actor: ActorComercialArea, filtros?: { estado?: string }) {
    const conds = ['sd.area_asignada_id = $1::uuid'];
    const args: unknown[] = [actor.areaId];
    if (filtros?.estado && filtros.estado !== 'TODOS') {
      args.push(filtros.estado);
      conds.push(`sd.estado = $${args.length}`);
    }

    const res = await this.pool.query<FilaSolicitudComercialDb>(
      `SELECT sd.*,
              a.codigo AS area_asignada_codigo,
              a.nombre AS area_asignada_nombre,
              cac.unidad_medida,
              cac.requiere_pago,
              cac.requiere_autorizacion_salida,
              cac.es_provisional_lab
         FROM sigd_doc.solicitud_tramite_dinamico sd
         LEFT JOIN sigd_org.area a ON a.area_id = sd.area_asignada_id
         LEFT JOIN sigd_doc.configuracion_atencion_comercial cac ON cac.config_id = sd.config_comercial_id
        WHERE ${conds.join(' AND ')}
        ORDER BY sd.fecha_solicitud DESC`,
      args,
    );

    return Promise.all(res.rows.map((r) => this.construirDetalleCompleto(r, this.pool)));
  }

  private async cargarSolicitudConLock(
    cliente: PoolClient,
    codigoOId: string,
  ): Promise<FilaSolicitudComercialDb> {
    const esUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(codigoOId);
    const res = await cliente.query<FilaSolicitudComercialDb>(
      `SELECT sd.*,
              a.codigo AS area_asignada_codigo,
              a.nombre AS area_asignada_nombre,
              cac.unidad_medida,
              cac.requiere_pago,
              cac.requiere_autorizacion_salida,
              cac.es_provisional_lab
         FROM sigd_doc.solicitud_tramite_dinamico sd
         LEFT JOIN sigd_org.area a ON a.area_id = sd.area_asignada_id
         LEFT JOIN sigd_doc.configuracion_atencion_comercial cac ON cac.config_id = sd.config_comercial_id
        WHERE ${esUuid ? 'sd.id_solicitud = $1::uuid' : 'sd.codigo_solicitud = $1'}
        FOR UPDATE OF sd`,
      [codigoOId],
    );
    const row = res.rows[0];
    if (!row) {
      throw new NotFoundError({ detail: 'Solicitud comercial no encontrada.' });
    }
    return row;
  }

  private async verificarIdempotenciaOVerificarConcurrencia(params: {
    cliente: PoolClient;
    sol: FilaSolicitudComercialDb;
    versionEsperada?: number;
    idempotencyKey?: string | null;
  }): Promise<{ yaProcesado: boolean }> {
    if (params.idempotencyKey) {
      const ex = await params.cliente.query<{ historial_id: string }>(
        `SELECT historial_id::text
           FROM sigd_doc.solicitud_comercial_historial
          WHERE id_solicitud = $1::uuid AND idempotency_key = $2
          LIMIT 1`,
        [params.sol.id_solicitud, params.idempotencyKey],
      );
      if (ex.rows[0]) {
        return { yaProcesado: true };
      }
    }
    if (
      params.versionEsperada !== undefined &&
      Number(params.versionEsperada) !== Number(params.sol.version_concurrencia)
    ) {
      throw new ConflictError({
        code: 'CONFLICTO_CONCURRENCIA',
        message: 'La solicitud fue modificada concurrentemente por otro usuario. Actualice la vista antes de reintentar.',
      });
    }
    return { yaProcesado: false };
  }

  async obtenerDetallePorCodigoOId(
    codigoOId: string,
    acceso:
      | { tipo: 'INSTITUCIONAL'; actor: ActorComercialArea }
      | { tipo: 'CIUDADANO'; idPersona: string },
  ) {
    const esUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(codigoOId);
    const res = await this.pool.query<FilaSolicitudComercialDb>(
      `SELECT sd.*,
              a.codigo AS area_asignada_codigo,
              a.nombre AS area_asignada_nombre,
              cac.unidad_medida,
              cac.requiere_pago,
              cac.requiere_autorizacion_salida,
              cac.es_provisional_lab
         FROM sigd_doc.solicitud_tramite_dinamico sd
         LEFT JOIN sigd_org.area a ON a.area_id = sd.area_asignada_id
         LEFT JOIN sigd_doc.configuracion_atencion_comercial cac ON cac.config_id = sd.config_comercial_id
        WHERE ${esUuid ? 'sd.id_solicitud = $1::uuid' : 'sd.codigo_solicitud = $1'}
        LIMIT 1`,
      [codigoOId],
    );
    const row = res.rows[0];
    if (!row) {
      throw new NotFoundError({ detail: 'Solicitud comercial no encontrada.' });
    }
    if (acceso.tipo === 'INSTITUCIONAL') {
      if (row.area_asignada_id !== acceso.actor.areaId) {
        throw new ForbiddenError({
          code: 'AREA_SIN_COMPETENCIA_COMERCIAL',
          detail: 'No tiene competencia orgánica para consultar solicitudes asignadas a otra unidad.',
        });
      }
    } else if (row.id_persona !== acceso.idPersona) {
      throw new ForbiddenError({
        code: 'BOLA_VIOLATION',
        detail: 'No tiene autorización para consultar una solicitud comercial de otro ciudadano.',
      });
    }
    return this.construirDetalleCompleto(row, this.pool);
  }

  /**
   * Registra revisión o disponibilidad (total, parcial o sin stock) desde el área productiva asignada.
   */
  async registrarDisponibilidad(params: {
    actor: ActorComercialArea;
    codigoOId: string;
    cantidadDisponible: number;
    cantidadOfrecida?: number;
    observacionOperativa?: string;
    versionEsperada?: number;
    idempotencyKey?: string | null;
  }) {
    if (!Number.isFinite(params.cantidadDisponible) || params.cantidadDisponible < 0) {
      throw new ValidationError({
        message: 'La cantidad disponible informada debe ser cero o positiva.',
        invalidParams: [{ name: 'cantidadDisponible', reason: 'VALOR_NEGATIVO_NO_PERMITIDO' }],
      });
    }

    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');
      const sol = await this.cargarSolicitudConLock(cliente, params.codigoOId);

      if (sol.area_asignada_id !== params.actor.areaId) {
        throw new ForbiddenError({
          code: 'AREA_SIN_COMPETENCIA_COMERCIAL',
          detail: `La solicitud ${sol.codigo_solicitud} pertenece a otra área productiva y no puede ser modificada por ${params.actor.areaCodigo}.`,
        });
      }

      const { yaProcesado } = await this.verificarIdempotenciaOVerificarConcurrencia({
        cliente,
        sol,
        versionEsperada: params.versionEsperada,
        idempotencyKey: params.idempotencyKey,
      });
      if (yaProcesado) {
        await cliente.query('COMMIT');
        return this.construirDetalleCompleto(sol, this.pool);
      }

      if (ESTADOS_TERMINALES_INMUTABLES.has(sol.estado)) {
        throw new ConflictError({
          code: 'SOLICITUD_INMUTABLE',
          message: `La solicitud se encuentra en estado terminal ${sol.estado} y no admite modificaciones.`,
        });
      }

      const estadosEditablesDisp = new Set([
        'SOLICITADA',
        'EN_REVISION',
        'DISPONIBILIDAD_CONFIRMADA',
        'PENDIENTE_CONFIRMACION_CIUDADANO',
        'SIN_STOCK',
      ]);
      if (!estadosEditablesDisp.has(sol.estado)) {
        throw new ConflictError({
          code: 'CANTIDAD_BLOQUEADA_POR_ORDEN_PAGO',
          message: `No es posible modificar disponibilidad o cantidades cuando la solicitud ya está en estado ${sol.estado}.`,
        });
      }

      const cantSol = Number(sol.cantidad_solicitada ?? 1);
      const disp = Number(params.cantidadDisponible);
      const ofrecida =
        disp === 0
          ? 0
          : params.cantidadOfrecida !== undefined
            ? Number(params.cantidadOfrecida)
            : Math.min(disp, cantSol);

      if (!Number.isFinite(ofrecida) || ofrecida < 0 || ofrecida > disp || ofrecida > cantSol) {
        throw new ValidationError({
          message: 'La cantidad ofrecida debe estar entre 0 y el menor valor entre disponible y solicitado.',
          invalidParams: [{ name: 'cantidadOfrecida', reason: 'CANTIDAD_OFRECIDA_INCOHERENTE' }],
        });
      }

      let nuevoEstado: string;
      let tipoEventoHist: string;
      let mensajeCiudadano: string;

      if (disp === 0 || ofrecida === 0) {
        nuevoEstado = 'SIN_STOCK';
        tipoEventoHist = 'SIN_STOCK';
        mensajeCiudadano = `El área ${params.actor.areaNombre} informó que actualmente no existe stock disponible para atender su solicitud.`;
      } else if (ofrecida === cantSol) {
        nuevoEstado = 'DISPONIBILIDAD_CONFIRMADA';
        tipoEventoHist = 'DISPONIBILIDAD_REGISTRADA';
        mensajeCiudadano = `El área ${params.actor.areaNombre} confirmó disponibilidad total de ${ofrecida} ${sol.unidad_medida ?? 'unidades'}. Confirme su aceptación en línea para generar la orden de pago en Tesorería.`;
      } else {
        nuevoEstado = 'PENDIENTE_CONFIRMACION_CIUDADANO';
        tipoEventoHist = 'DISPONIBILIDAD_REGISTRADA';
        mensajeCiudadano = `El área ${params.actor.areaNombre} informó stock parcial: ${disp} disponibles y ${ofrecida} ofrecidas (solicitó ${cantSol}). Ingrese para aceptar o cancelar.`;
      }

      const precioUnit = toNum(sol.precio_unitario_aplicado) ?? 0;
      const nuevoMontoEst = ofrecida > 0 ? Math.round(ofrecida * precioUnit * 100) / 100 : Number(sol.monto_total);

      await cliente.query(
        `UPDATE sigd_doc.solicitud_tramite_dinamico
            SET estado = $2,
                cantidad_disponible = $3,
                cantidad_ofrecida = $4,
                monto_total = $5,
                observacion_operativa = COALESCE($6, observacion_operativa),
                version_concurrencia = version_concurrencia + 1,
                fecha_actualizacion = now()
          WHERE id_solicitud = $1::uuid`,
        [sol.id_solicitud, nuevoEstado, disp, ofrecida, nuevoMontoEst, params.observacionOperativa?.trim() || null],
      );

      if (sol.estado === 'SOLICITADA') {
        await cliente.query(
          `INSERT INTO sigd_doc.solicitud_comercial_historial (
             id_solicitud, actor_usuario_id, actor_persona_id, actor_area_id,
             tipo_evento, estado_anterior, estado_posterior, detalle
           ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'EN_REVISION', 'SOLICITADA', 'EN_REVISION', $5)`,
          [
            sol.id_solicitud,
            params.actor.usuarioId,
            params.actor.personaId,
            params.actor.areaId,
            `Revisión iniciada por ${params.actor.areaNombre}.`,
          ],
        );
      }

      await cliente.query(
        `INSERT INTO sigd_doc.solicitud_comercial_historial (
           id_solicitud, actor_usuario_id, actor_persona_id, actor_area_id,
           tipo_evento, estado_anterior, estado_posterior,
           cantidad_disponible_snap, cantidad_ofrecida_snap, detalle, metadatos, idempotency_key
         ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, $6, $7, $8, $9, $10, $11::jsonb, $12)`,
        [
          sol.id_solicitud,
          params.actor.usuarioId,
          params.actor.personaId,
          params.actor.areaId,
          tipoEventoHist,
          sol.estado === 'SOLICITADA' ? 'EN_REVISION' : sol.estado,
          nuevoEstado,
          disp,
          ofrecida,
          params.observacionOperativa?.trim() || mensajeCiudadano,
          JSON.stringify({ areaCodigo: params.actor.areaCodigo, cantidadSolicitada: cantSol }),
          params.idempotencyKey ?? null,
        ],
      );

      await this.emitirOutboxComercial(cliente, {
        sol,
        estadoNuevo: nuevoEstado,
        tipoActo: 'RESPUESTA_DISPONIBILIDAD',
        asunto: `${sol.codigo_solicitud}: ${nuevoEstado === 'SIN_STOCK' ? 'Sin stock disponible' : 'Disponibilidad informada'}`,
        mensaje: mensajeCiudadano,
      });

      await cliente.query('COMMIT');
      const actualizada = await this.obtenerDetallePorCodigoOId(sol.id_solicitud, {
        tipo: 'INSTITUCIONAL',
        actor: params.actor,
      });
      return actualizada;
    } catch (error) {
      try {
        await cliente.query('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw error;
    } finally {
      cliente.release();
    }
  }

  /**
   * El ciudadano titular acepta (total o parcial) o rechaza la oferta confirmada por el área.
   * Si acepta, valida tarifa confirmada y genera la orden de pago en Tesorería (`PENDIENTE_PAGO`).
   */
  async responderConfirmacionCiudadana(params: {
    codigoOId: string;
    idPersonaCiudadano: string;
    actorUsuarioId: string | null;
    aceptar: boolean;
    motivo?: string;
    versionEsperada?: number;
    idempotencyKey?: string | null;
  }) {
    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');
      const sol = await this.cargarSolicitudConLock(cliente, params.codigoOId);

      if (sol.id_persona !== params.idPersonaCiudadano) {
        throw new ForbiddenError({
          code: 'BOLA_VIOLATION',
          detail: 'No tiene autorización para confirmar o rechazar una solicitud comercial ajena.',
        });
      }

      const { yaProcesado } = await this.verificarIdempotenciaOVerificarConcurrencia({
        cliente,
        sol,
        versionEsperada: params.versionEsperada,
        idempotencyKey: params.idempotencyKey,
      });
      if (yaProcesado) {
        await cliente.query('COMMIT');
        return this.construirDetalleCompleto(sol, this.pool);
      }

      if (ESTADOS_TERMINALES_INMUTABLES.has(sol.estado)) {
        throw new ConflictError({
          code: 'SOLICITUD_INMUTABLE',
          message: `La solicitud ya está ${sol.estado} y no puede modificarse.`,
        });
      }

      if (sol.estado === 'PENDIENTE_PAGO' && params.aceptar) {
        // Idempotente si ya está en PENDIENTE_PAGO con orden activa
        await cliente.query('COMMIT');
        return this.obtenerDetallePorCodigoOId(sol.id_solicitud, {
          tipo: 'CIUDADANO',
          idPersona: params.idPersonaCiudadano,
        });
      }

      if (
        sol.estado !== 'DISPONIBILIDAD_CONFIRMADA' &&
        sol.estado !== 'PENDIENTE_CONFIRMACION_CIUDADANO'
      ) {
        throw new ConflictError({
          code: 'ESTADO_NO_CONFIRMACION',
          message: `La solicitud en estado ${sol.estado} no está pendiente de confirmación ciudadana.`,
        });
      }

      const ordenPrevia = await this.tesoreriaRepo.obtenerOrdenActivaPorSolicitudDinamica(
        cliente,
        sol.id_solicitud,
      );
      if (ordenPrevia?.estado === 'CONFIRMADO') {
        throw new ConflictError({
          code: 'PAGO_YA_CONFIRMADO',
          message: 'No se puede modificar una solicitud cuyo pago ya fue confirmado en Tesorería.',
        });
      }

      if (!params.aceptar) {
        await cliente.query(
          `UPDATE sigd_doc.solicitud_tramite_dinamico
              SET estado = 'CANCELADA',
                  version_concurrencia = version_concurrencia + 1,
                  fecha_actualizacion = now()
            WHERE id_solicitud = $1::uuid`,
          [sol.id_solicitud],
        );

        await cliente.query(
          `INSERT INTO sigd_doc.solicitud_comercial_historial (
             id_solicitud, actor_usuario_id, actor_persona_id, actor_area_id,
             tipo_evento, estado_anterior, estado_posterior, detalle, idempotency_key
           ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'CANCELADA', $5, 'CANCELADA', $6, $7)`,
          [
            sol.id_solicitud,
            params.actorUsuarioId,
            params.idPersonaCiudadano,
            sol.area_asignada_id,
            sol.estado,
            params.motivo?.trim() || 'El solicitante rechazó la oferta o canceló la solicitud.',
            params.idempotencyKey ?? null,
          ],
        );

        await this.emitirOutboxComercial(cliente, {
          sol,
          estadoNuevo: 'CANCELADA',
          tipoActo: 'SOLICITUD_CANCELADA',
          asunto: `${sol.codigo_solicitud}: Solicitud cancelada`,
          mensaje: 'La solicitud comercial fue cancelada por el solicitante antes de emitir pago.',
        });

        await cliente.query('COMMIT');
        return this.obtenerDetallePorCodigoOId(sol.id_solicitud, {
          tipo: 'CIUDADANO',
          idPersona: params.idPersonaCiudadano,
        });
      }

      const cantidadAceptada = Number(sol.cantidad_ofrecida ?? sol.cantidad_solicitada ?? 0);
      const precioUnit = toNum(sol.precio_unitario_aplicado);
      if (!Number.isFinite(cantidadAceptada) || cantidadAceptada <= 0 || precioUnit === null || precioUnit <= 0) {
        throw new ValidationError({
          code: 'TARIFA_NO_CONFIRMADA',
          message: 'No existe cantidad ofrecida ni tarifa unitaria confirmada para generar orden de pago.',
          invalidParams: [{ name: 'cantidadAceptada', reason: 'TARIFA_NO_CONFIRMADA' }],
        });
      }

      const montoDefinitivo = Math.round(cantidadAceptada * precioUnit * 100) / 100;
      const tupaVer = await cliente.query<{ registro_version_id: string | null }>(
        `SELECT registro_version_id::text FROM sigd_doc.tupa_procedimiento
          WHERE codigo_ref = $1 AND activo = true LIMIT 1`,
        [sol.codigo_tupa],
      );

      const requierePago = sol.requiere_pago !== false;
      let nuevoEstado = 'PENDIENTE_PAGO';
      let msgOrden = `Cantidad aceptada (${cantidadAceptada} ${sol.unidad_medida ?? 'unidades'}).`;

      if (requierePago) {
        const conceptoOrden = `${sol.denominacion}${sol.variante_codigo ? ` (${sol.variante_codigo})` : ''} x ${cantidadAceptada}`;
        const orden = await this.tesoreriaService.generarOrdenPagoParaSolicitudDinamica({
          solicitudDinamicaId: sol.id_solicitud,
          solicitanteId: sol.id_persona,
          registroVersionId: tupaVer.rows[0]?.registro_version_id ?? null,
          codigoTupa: sol.codigo_tupa,
          concepto: conceptoOrden.slice(0, 250),
          monto: montoDefinitivo,
          clienteTransaccional: cliente,
        });
        msgOrden = `Aceptación registrada (${cantidadAceptada}). Orden de pago ${orden.codigoPago} generada por S/ ${orden.monto.toFixed(2)}. Acérquese a Tesorería para cancelar.`;
      } else {
        nuevoEstado = sol.requiere_autorizacion_salida !== false ? 'PENDIENTE_AUTORIZACION_SALIDA' : 'LISTA_PARA_ENTREGA';
      }

      await cliente.query(
        `UPDATE sigd_doc.solicitud_tramite_dinamico
            SET estado = $2,
                cantidad_aceptada = $3,
                monto_total = $4,
                version_concurrencia = version_concurrencia + 1,
                fecha_actualizacion = now()
          WHERE id_solicitud = $1::uuid`,
        [sol.id_solicitud, nuevoEstado, cantidadAceptada, montoDefinitivo],
      );

      await cliente.query(
        `INSERT INTO sigd_doc.solicitud_comercial_historial (
           id_solicitud, actor_usuario_id, actor_persona_id, actor_area_id,
           tipo_evento, estado_anterior, estado_posterior,
           cantidad_ofrecida_snap, cantidad_aceptada_snap, detalle, idempotency_key
         ) VALUES
         ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'ACEPTACION_CIUDADANO', $5, 'PENDIENTE_PAGO', $6, $6, $7, $8)`,
        [
          sol.id_solicitud,
          params.actorUsuarioId,
          params.idPersonaCiudadano,
          sol.area_asignada_id,
          sol.estado,
          cantidadAceptada,
          msgOrden,
          params.idempotencyKey ?? null,
        ],
      );

      if (requierePago) {
        await cliente.query(
          `INSERT INTO sigd_doc.solicitud_comercial_historial (
             id_solicitud, actor_usuario_id, actor_persona_id, actor_area_id,
             tipo_evento, estado_anterior, estado_posterior,
             cantidad_aceptada_snap, detalle
           ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'ORDEN_PAGO_GENERADA', 'PENDIENTE_PAGO', $5, $6, $7)`,
          [
            sol.id_solicitud,
            params.actorUsuarioId,
            params.idPersonaCiudadano,
            sol.area_asignada_id,
            nuevoEstado,
            cantidadAceptada,
            msgOrden,
          ],
        );
      }

      await this.emitirOutboxComercial(cliente, {
        sol,
        estadoNuevo: nuevoEstado,
        tipoActo: 'ORDEN_PAGO_COMERCIAL',
        asunto: `${sol.codigo_solicitud}: Orden de pago generada`,
        mensaje: msgOrden,
      });

      await cliente.query('COMMIT');
      return this.obtenerDetallePorCodigoOId(sol.id_solicitud, {
        tipo: 'CIUDADANO',
        idPersona: params.idPersonaCiudadano,
      });
    } catch (error) {
      try {
        await cliente.query('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw error;
    } finally {
      cliente.release();
    }
  }

  /**
   * Actuación explícitamente etiquetada de laboratorio (`sigd_lab` únicamente) para validar
   * la papeleta de salida cuando las unidades institucionales firmantes aún no existen en organigrama.
   * Rechazada en producción/fuera de sigd_lab con 403.
   */
  async aprobarPapeletaSinteticaLab(params: {
    actor: ActorComercialArea;
    codigoOId: string;
    observacion?: string;
    versionEsperada?: number;
    idempotencyKey?: string | null;
  }) {
    if (process.env.SIGD_LAB_MODE !== 'true') {
      throw new ForbiddenError({
        detail: 'PROHIBIDO_FUERA_LAB: Las actuaciones sintéticas de papeleta solo están habilitadas en laboratorio sigd_lab.',
      });
    }

    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');
      const dbRes = await cliente.query<{ db: string }>('SELECT current_database() AS db');
      if (dbRes.rows[0]?.db !== 'sigd_lab') {
        throw new ForbiddenError({
          detail: 'PROHIBIDO_FUERA_LAB: Base distinta de sigd_lab.',
        });
      }

      const sol = await this.cargarSolicitudConLock(cliente, params.codigoOId);
      if (sol.area_asignada_id !== params.actor.areaId) {
        throw new ForbiddenError({
          code: 'AREA_SIN_COMPETENCIA_COMERCIAL',
          detail: 'No tiene competencia sobre esta unidad productiva.',
        });
      }

      const { yaProcesado } = await this.verificarIdempotenciaOVerificarConcurrencia({
        cliente,
        sol,
        versionEsperada: params.versionEsperada,
        idempotencyKey: params.idempotencyKey,
      });
      if (yaProcesado) {
        await cliente.query('COMMIT');
        return this.construirDetalleCompleto(sol, this.pool);
      }

      const orden = await this.tesoreriaRepo.obtenerOrdenActivaPorSolicitudDinamica(cliente, sol.id_solicitud);
      if (sol.requiere_pago !== false && orden?.estado !== 'CONFIRMADO') {
        throw new ConflictError({
          code: 'PAGO_PENDIENTE_OBLIGATORIO',
          message: 'No se puede habilitar la salida sin confirmación previa de pago en Tesorería.',
        });
      }

      if (sol.estado !== 'PENDIENTE_AUTORIZACION_SALIDA' && sol.estado !== 'PAGADA') {
        throw new ConflictError({
          code: 'ESTADO_INVALIDO_AUTORIZACION',
          message: `La solicitud en estado ${sol.estado} no admite aprobación sintética de papeleta de salida.`,
        });
      }

      const refPapeleta = `PAP-LAB-${new Date().getFullYear()}-${sol.codigo_solicitud.slice(-6)}`;
      await cliente.query(
        `UPDATE sigd_doc.solicitud_comercial_autorizacion
            SET estado = 'APROBADA_SINTETICA_LAB',
                es_actuacion_sintetica_lab = TRUE,
                actor_usuario_id = $2::uuid,
                unidad_area_id = $3::uuid,
                observacion = $4,
                actualizado_en = now()
          WHERE id_solicitud = $1::uuid
            AND tipo_actuacion = 'PAPELETA_SALIDA'`,
        [
          sol.id_solicitud,
          params.actor.usuarioId,
          params.actor.areaId,
          params.observacion?.trim() || 'Actuación sintética controlada [sigd_lab] previa a entrega.',
        ],
      );

      await cliente.query(
        `UPDATE sigd_doc.solicitud_tramite_dinamico
            SET estado = 'LISTA_PARA_ENTREGA',
                autorizacion_salida_estado = 'EMITIDA_SINTETICA_LAB',
                autorizacion_salida_ref = $2,
                version_concurrencia = version_concurrencia + 1,
                fecha_actualizacion = now()
          WHERE id_solicitud = $1::uuid`,
        [sol.id_solicitud, refPapeleta],
      );

      await cliente.query(
        `INSERT INTO sigd_doc.solicitud_comercial_historial (
           id_solicitud, actor_usuario_id, actor_persona_id, actor_area_id,
           tipo_evento, estado_anterior, estado_posterior, detalle, metadatos, idempotency_key
         ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'LISTA_ENTREGA', $5, 'LISTA_PARA_ENTREGA', $6, $7::jsonb, $8)`,
        [
          sol.id_solicitud,
          params.actor.usuarioId,
          params.actor.personaId,
          params.actor.areaId,
          sol.estado,
          `Papeleta de salida (${refPapeleta}) validada mediante actuación sintética [sigd_lab]. Producto listo para entrega.`,
          JSON.stringify({ refPapeleta, esActuacionSinteticaLab: true }),
          params.idempotencyKey ?? null,
        ],
      );

      await this.emitirOutboxComercial(cliente, {
        sol,
        estadoNuevo: 'LISTA_PARA_ENTREGA',
        tipoActo: 'PRODUCTO_LISTO_ENTREGA',
        asunto: `${sol.codigo_solicitud}: Producto listo para entrega`,
        mensaje: `Su pedido está listo para retiro (${refPapeleta}) en ${params.actor.areaNombre}.`,
      });

      await cliente.query('COMMIT');
      return this.obtenerDetallePorCodigoOId(sol.id_solicitud, {
        tipo: 'INSTITUCIONAL',
        actor: params.actor,
      });
    } catch (error) {
      try {
        await cliente.query('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw error;
    } finally {
      cliente.release();
    }
  }

  /**
   * Registra entrega efectiva y opcionalmente cierra la solicitud (`ENTREGADA -> CERRADA`).
   * Bloquea entrega si falta pago confirmado o autorización de salida requerida.
   */
  async registrarEntregaYCierre(params: {
    actor: ActorComercialArea;
    codigoOId: string;
    cantidadEntregada?: number;
    observacionEntrega?: string;
    cerrarSolicitud?: boolean;
    versionEsperada?: number;
    idempotencyKey?: string | null;
  }) {
    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');
      const sol = await this.cargarSolicitudConLock(cliente, params.codigoOId);

      if (sol.area_asignada_id !== params.actor.areaId) {
        throw new ForbiddenError({
          code: 'AREA_SIN_COMPETENCIA_COMERCIAL',
          detail: 'No tiene competencia sobre esta unidad productiva.',
        });
      }

      const { yaProcesado } = await this.verificarIdempotenciaOVerificarConcurrencia({
        cliente,
        sol,
        versionEsperada: params.versionEsperada,
        idempotencyKey: params.idempotencyKey,
      });
      if (yaProcesado) {
        await cliente.query('COMMIT');
        return this.construirDetalleCompleto(sol, this.pool);
      }

      if (ESTADOS_TERMINALES_INMUTABLES.has(sol.estado)) {
        throw new ConflictError({
          code: 'SOLICITUD_CERRADA',
          message: `La solicitud ya se encuentra ${sol.estado} y no admite nuevas entregas.`,
        });
      }

      const orden = await this.tesoreriaRepo.obtenerOrdenActivaPorSolicitudDinamica(cliente, sol.id_solicitud);
      if (sol.requiere_pago !== false && orden?.estado !== 'CONFIRMADO') {
        throw new ConflictError({
          code: 'PAGO_PENDIENTE_OBLIGATORIO',
          message: 'No se puede entregar el bien si el pago aún no está confirmado en Tesorería.',
        });
      }

      if (sol.requiere_autorizacion_salida !== false) {
        const auts = await cliente.query<{ estado: string }>(
          `SELECT estado FROM sigd_doc.solicitud_comercial_autorizacion
            WHERE id_solicitud = $1::uuid AND tipo_actuacion = 'PAPELETA_SALIDA'`,
          [sol.id_solicitud],
        );
        const faltaAut =
          auts.rows.length === 0 ||
          auts.rows.some((r) => r.estado !== 'APROBADA' && r.estado !== 'APROBADA_SINTETICA_LAB');
        if (faltaAut) {
          throw new ConflictError({
            code: 'AUTORIZACION_SALIDA_PENDIENTE',
            message: 'Entrega bloqueada: falta completar la papeleta de autorización de salida requerida por el TUPA.',
          });
        }
      }

      if (sol.estado !== 'LISTA_PARA_ENTREGA' && sol.estado !== 'PAGADA' && sol.estado !== 'ENTREGADA') {
        throw new ConflictError({
          code: 'ESTADO_NO_PERMITIDO_ENTREGA',
          message: `La solicitud en estado ${sol.estado} no está habilitada para entrega.`,
        });
      }

      const cantMax = Number(sol.cantidad_aceptada ?? sol.cantidad_ofrecida ?? sol.cantidad_solicitada ?? 1);
      const cantEnt = params.cantidadEntregada !== undefined ? Number(params.cantidadEntregada) : cantMax;
      if (!Number.isFinite(cantEnt) || cantEnt <= 0 || cantEnt > cantMax) {
        throw new ValidationError({
          message: 'La cantidad entregada debe ser positiva y no exceder la cantidad aceptada.',
          invalidParams: [{ name: 'cantidadEntregada', reason: 'CANTIDAD_ENTREGADA_INVALIDA' }],
        });
      }

      const cerrar = params.cerrarSolicitud !== false;
      const estadoFinal = cerrar ? 'CERRADA' : 'ENTREGADA';

      await cliente.query(
        `INSERT INTO sigd_doc.solicitud_comercial_autorizacion (
           id_solicitud, tipo_actuacion, rol_unidad_tupa, unidad_area_id,
           estado, es_actuacion_sintetica_lab, actor_usuario_id, observacion
         ) VALUES ($1::uuid, 'CONSTANCIA_ENTREGA', 'AREA_PRODUCTIVA', $2::uuid, 'APROBADA', FALSE, $3::uuid, $4)
         ON CONFLICT (id_solicitud, tipo_actuacion, rol_unidad_tupa)
         DO UPDATE SET estado = 'APROBADA', observacion = EXCLUDED.observacion, actualizado_en = now()`,
        [
          sol.id_solicitud,
          params.actor.areaId,
          params.actor.usuarioId,
          params.observacionEntrega?.trim() || `Conformidad de entrega por ${cantEnt} ${sol.unidad_medida ?? 'unidades'}.`,
        ],
      );

      await cliente.query(
        `UPDATE sigd_doc.solicitud_tramite_dinamico
            SET estado = $2,
                cantidad_entregada = $3,
                fecha_entrega = COALESCE(fecha_entrega, now()),
                observacion_operativa = COALESCE($4, observacion_operativa),
                version_concurrencia = version_concurrencia + 1,
                fecha_actualizacion = now()
          WHERE id_solicitud = $1::uuid`,
        [sol.id_solicitud, estadoFinal, cantEnt, params.observacionEntrega?.trim() || null],
      );

      if (sol.estado !== 'ENTREGADA') {
        await cliente.query(
          `INSERT INTO sigd_doc.solicitud_comercial_historial (
             id_solicitud, actor_usuario_id, actor_persona_id, actor_area_id,
             tipo_evento, estado_anterior, estado_posterior, cantidad_aceptada_snap, cantidad_entregada_snap,
             detalle, idempotency_key
           ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'ENTREGADA', $5, 'ENTREGADA', $6, $7, $8, $9)`,
          [
            sol.id_solicitud,
            params.actor.usuarioId,
            params.actor.personaId,
            params.actor.areaId,
            sol.estado,
            cantMax,
            cantEnt,
            params.observacionEntrega?.trim() || `Entrega registrada (${cantEnt} ${sol.unidad_medida ?? 'unidades'}).`,
            cerrar ? null : (params.idempotencyKey ?? null),
          ],
        );
      }

      if (cerrar) {
        await cliente.query(
          `INSERT INTO sigd_doc.solicitud_comercial_historial (
             id_solicitud, actor_usuario_id, actor_persona_id, actor_area_id,
             tipo_evento, estado_anterior, estado_posterior, cantidad_aceptada_snap, cantidad_entregada_snap,
             detalle, idempotency_key
           ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'CERRADA', 'ENTREGADA', 'CERRADA', $5, $6, $7, $8)`,
          [
            sol.id_solicitud,
            params.actor.usuarioId,
            params.actor.personaId,
            params.actor.areaId,
            cantMax,
            cantEnt,
            'Solicitud atendida, entregada y cerrada formalmente.',
            params.idempotencyKey ?? null,
          ],
        );
      }

      await this.emitirOutboxComercial(cliente, {
        sol,
        estadoNuevo: estadoFinal,
        tipoActo: 'CONSTANCIA_ENTREGA',
        asunto: `${sol.codigo_solicitud}: Solicitud atendida y entregada`,
        mensaje: `Se entregó conforme (${cantEnt} ${sol.unidad_medida ?? 'unidades'}) y la solicitud quedó en estado ${estadoFinal}.`,
      });

      await cliente.query('COMMIT');
      return this.obtenerDetallePorCodigoOId(sol.id_solicitud, {
        tipo: 'INSTITUCIONAL',
        actor: params.actor,
      });
    } catch (error) {
      try {
        await cliente.query('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw error;
    } finally {
      cliente.release();
    }
  }

  /**
   * Consulta pública segura sin cuenta para solicitudes SOL-*:
   * Solicita OTP de 6 dígitos al correo sin exponer datos ni enumerar solicitudes.
   */
  async solicitarAccesoPublicoOtp(params: {
    codigoSolicitud: string;
    numeroDocumento: string;
    correo: string;
  }) {
    const docNorm = params.numeroDocumento.trim().replace(/[-\s]/g, '').toLowerCase();
    const correoNorm = params.correo.trim().toLowerCase();
    const res = await this.pool.query<{ id_solicitud: string; correo: string; id_documento: string }>(
      `SELECT sd.id_solicitud::text, sd.correo, p.id_documento
         FROM sigd_doc.solicitud_tramite_dinamico sd
         JOIN sigd_auth.persona p ON p.id_persona = sd.id_persona
        WHERE sd.codigo_solicitud = $1
        LIMIT 1`,
      [params.codigoSolicitud.trim().toUpperCase()],
    );
    const fila = res.rows[0];
    const docDb = (fila?.id_documento ?? '').trim().replace(/[-\s]/g, '').toLowerCase();
    if (!fila || docDb !== docNorm || fila.correo.trim().toLowerCase() !== correoNorm) {
      throw new NotFoundError({
        detail: 'No fue posible validar el acceso con los datos proporcionados.',
      });
    }

    const codigo = crypto.randomInt(100000, 1000000).toString();
    const codigoHash = crypto.createHash('sha256').update(codigo).digest('hex');
    const expira = new Date(Date.now() + 15 * 60 * 1000);

    const ins = await this.pool.query<{ verificacion_id: string }>(
      `INSERT INTO sigd_tra.verificacion_correo_contacto (
         correo, documento_identidad, codigo_hash, expira_en
       ) VALUES ($1, $2, $3, $4)
       RETURNING verificacion_id::text`,
      [correoNorm, docNorm, codigoHash, expira],
    );

    const resSmtp = await this.smtpService.enviarCorreo({
      to: correoNorm,
      subject: 'IESTP Suiza — Código de verificación',
      text: `Su código temporal de acceso es: ${codigo}. Válido por 15 minutos.`,
      html: `<p>Use el siguiente código temporal de verificación (válido 15 minutos):</p><p style="font-size:24px;font-weight:bold;letter-spacing:4px;">${codigo}</p>`,
    });

    return {
      verificacionId: ins.rows[0].verificacion_id,
      correo: correoNorm,
      estadoEnvio: resSmtp.status,
      expiraEnMinutos: 15,
    };
  }

  async confirmarAccesoPublicoOtp(params: {
    codigoSolicitud: string;
    numeroDocumento: string;
    correo: string;
    verificacionId: string;
    codigo: string;
  }) {
    const docNorm = params.numeroDocumento.trim().replace(/[-\s]/g, '').toLowerCase();
    const correoNorm = params.correo.trim().toLowerCase();
    const codigoHash = crypto.createHash('sha256').update(params.codigo.trim()).digest('hex');

    const verRes = await this.pool.query<{
      verificacion_id: string;
      codigo_hash: string;
      expira_en: Date;
      intentos: number;
      max_intentos: number;
      verificado_en: Date | null;
    }>(
      `SELECT verificacion_id::text, codigo_hash, expira_en, intentos, max_intentos, verificado_en
         FROM sigd_tra.verificacion_correo_contacto
        WHERE verificacion_id = $1::uuid AND correo = $2 AND documento_identidad = $3
        LIMIT 1`,
      [params.verificacionId, correoNorm, docNorm],
    );
    const v = verRes.rows[0];
    if (!v || v.verificado_en !== null || new Date() > new Date(v.expira_en) || v.intentos >= v.max_intentos) {
      throw new ValidationError({ message: 'El código de verificación es inválido o expiró.' });
    }
    if (v.codigo_hash !== codigoHash) {
      await this.pool.query(
        `UPDATE sigd_tra.verificacion_correo_contacto SET intentos = intentos + 1 WHERE verificacion_id = $1::uuid`,
        [v.verificacion_id],
      );
      throw new ValidationError({ message: 'El código OTP ingresado no coincide.' });
    }

    const solRes = await this.pool.query<{ id_solicitud: string; codigo_solicitud: string; id_persona: string }>(
      `SELECT sd.id_solicitud::text, sd.codigo_solicitud, sd.id_persona::text
         FROM sigd_doc.solicitud_tramite_dinamico sd
         JOIN sigd_auth.persona p ON p.id_persona = sd.id_persona
        WHERE sd.codigo_solicitud = $1
          AND LOWER(sd.correo) = $2
          AND LOWER(REPLACE(REPLACE(p.id_documento, '-', ''), ' ', '')) = $3
        LIMIT 1`,
      [params.codigoSolicitud.trim().toUpperCase(), correoNorm, docNorm],
    );
    const sol = solRes.rows[0];
    if (!sol) {
      throw new NotFoundError({ detail: 'No fue posible validar el acceso con los datos proporcionados.' });
    }

    const tokenAcceso = firmarTokenSolicitudComercial({
      idSolicitud: sol.id_solicitud,
      codigoSolicitud: sol.codigo_solicitud,
      personaId: sol.id_persona,
      verificacionId: v.verificacion_id,
      correoVerificado: correoNorm,
    });

    await this.pool.query(
      `UPDATE sigd_tra.verificacion_correo_contacto
          SET verificado_en = now(),
              token_verificacion_hash = $2,
              token_expira_en = now() + interval '60 minutes'
        WHERE verificacion_id = $1::uuid`,
      [v.verificacion_id, crypto.createHash('sha256').update(tokenAcceso).digest('hex')],
    );

    return {
      verificado: true as const,
      idSolicitud: sol.id_solicitud,
      codigoSolicitud: sol.codigo_solicitud,
      tokenAcceso,
      expiraEnMinutos: 60,
    };
  }

  private async emitirOutboxComercial(
    cliente: PoolClient,
    params: {
      sol: FilaSolicitudComercialDb;
      estadoNuevo: string;
      tipoActo: string;
      asunto: string;
      mensaje: string;
    },
  ): Promise<void> {
    const creadorRes = await cliente.query<{ actor_usuario_id: string | null }>(
      `SELECT actor_usuario_id::text
         FROM sigd_doc.solicitud_comercial_historial
        WHERE id_solicitud = $1::uuid AND tipo_evento = 'RADICADA' AND actor_usuario_id IS NOT NULL
        ORDER BY creado_en ASC LIMIT 1`,
      [params.sol.id_solicitud],
    );

    await insertarEvento(cliente, {
      agregado: 'SOLICITUD_COMERCIAL',
      tipo_evento: 'SolicitudComercialActualizada',
      payload: {
        solicitud_dinamica_id: params.sol.id_solicitud,
        codigo_solicitud: params.sol.codigo_solicitud,
        cut: params.sol.codigo_solicitud,
        persona_id: params.sol.id_persona,
        usuario_id: creadorRes.rows[0]?.actor_usuario_id ?? null,
        correo_destinatario: params.sol.correo,
        area_id: params.sol.area_asignada_id,
        estado_nuevo: params.estadoNuevo,
        producto: params.sol.denominacion,
        tipo_acto: params.tipoActo,
        asunto: params.asunto,
        mensaje: params.mensaje,
      },
    });
  }

  private mapearDetalle(f: FilaSolicitudComercialDb) {
    return {
      idSolicitud: f.id_solicitud,
      codigoSolicitud: f.codigo_solicitud,
      tipoFormulario: f.tipo_formulario,
      codigoTupa: f.codigo_tupa,
      denominacion: f.denominacion,
      idPersona: f.id_persona,
      nombreSolicitante: f.nombre_solicitante,
      correo: f.correo,
      telefono: f.telefono,
      montoTotal: Number(f.monto_total),
      datosFormulario: f.datos_formulario,
      estado: f.estado,
      observacion: f.observacion,
      observacionOperativa: f.observacion_operativa,
      fechaSolicitud: f.fecha_solicitud.toISOString(),
      fechaActualizacion: f.fecha_actualizacion.toISOString(),
      fechaEntrega: f.fecha_entrega ? f.fecha_entrega.toISOString() : null,
      areaAsignadaId: f.area_asignada_id,
      areaAsignadaCodigo: f.area_asignada_codigo ?? null,
      areaAsignadaNombre: f.area_asignada_nombre ?? null,
      configComercialId: f.config_comercial_id,
      varianteCodigo: f.variante_codigo,
      precioUnitarioAplicado: toNum(f.precio_unitario_aplicado),
      unidadMedida: f.unidad_medida ?? (f.datos_formulario?.unidadMedida as string) ?? 'Unidad',
      cantidadSolicitada: toNum(f.cantidad_solicitada),
      cantidadDisponible: toNum(f.cantidad_disponible),
      cantidadOfrecida: toNum(f.cantidad_ofrecida),
      cantidadAceptada: toNum(f.cantidad_aceptada),
      cantidadEntregada: toNum(f.cantidad_entregada),
      versionConcurrencia: Number(f.version_concurrencia ?? 1),
      requierePago: f.requiere_pago ?? true,
      requiereAutorizacionSalida: f.requiere_autorizacion_salida ?? true,
      autorizacionSalidaEstado: f.autorizacion_salida_estado,
      autorizacionSalidaRef: f.autorizacion_salida_ref,
      esProvisionalLab: f.es_provisional_lab ?? true,
    };
  }

  private async construirDetalleCompleto(fila: FilaSolicitudComercialDb, db: Pool) {
    const [histRes, autRes, orden] = await Promise.all([
      db.query<{
        historial_id: string;
        tipo_evento: string;
        estado_anterior: string | null;
        estado_posterior: string;
        cantidad_disponible_snap: string | null;
        cantidad_ofrecida_snap: string | null;
        cantidad_aceptada_snap: string | null;
        cantidad_entregada_snap: string | null;
        detalle: string | null;
        actor_usuario: string | null;
        actor_area_codigo: string | null;
        creado_en: Date;
      }>(
        `SELECT h.historial_id::text,
                h.tipo_evento,
                h.estado_anterior,
                h.estado_posterior,
                h.cantidad_disponible_snap::text,
                h.cantidad_ofrecida_snap::text,
                h.cantidad_aceptada_snap::text,
                h.cantidad_entregada_snap::text,
                h.detalle,
                cu.usuario AS actor_usuario,
                a.codigo AS actor_area_codigo,
                h.creado_en
           FROM sigd_doc.solicitud_comercial_historial h
           LEFT JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = h.actor_usuario_id
           LEFT JOIN sigd_org.area a ON a.area_id = h.actor_area_id
          WHERE h.id_solicitud = $1::uuid
          ORDER BY h.creado_en ASC`,
        [fila.id_solicitud],
      ),
      db.query<{
        autorizacion_id: string;
        tipo_actuacion: string;
        rol_unidad_tupa: string;
        estado: string;
        es_actuacion_sintetica_lab: boolean;
        observacion: string | null;
        actualizado_en: Date;
      }>(
        `SELECT autorizacion_id::text, tipo_actuacion, rol_unidad_tupa, estado,
                es_actuacion_sintetica_lab, observacion, actualizado_en
           FROM sigd_doc.solicitud_comercial_autorizacion
          WHERE id_solicitud = $1::uuid
          ORDER BY creado_en ASC`,
        [fila.id_solicitud],
      ),
      this.tesoreriaRepo.obtenerOrdenActivaPorSolicitudDinamica(db, fila.id_solicitud),
    ]);

    return {
      ...this.mapearDetalle(fila),
      ordenPago: orden
        ? {
            ordenPagoId: orden.orden_pago_id,
            codigoPago: orden.codigo_pago,
            monto: Number(orden.monto),
            moneda: orden.moneda,
            estado: orden.estado,
            codigoRecibo: orden.codigo_recibo,
            fechaPago: orden.fecha_pago ? new Date(orden.fecha_pago).toISOString() : null,
            fechaVencimiento: new Date(orden.fecha_vencimiento).toISOString(),
          }
        : null,
      autorizaciones: autRes.rows.map((a) => ({
        autorizacionId: a.autorizacion_id,
        tipoActuacion: a.tipo_actuacion,
        rolUnidadTupa: a.rol_unidad_tupa,
        estado: a.estado,
        esActuacionSinteticaLab: a.es_actuacion_sintetica_lab,
        observacion: a.observacion,
        actualizadoEn: a.actualizado_en.toISOString(),
      })),
      historial: histRes.rows.map((h) => ({
        historialId: h.historial_id,
        tipoEvento: h.tipo_evento,
        estadoAnterior: h.estado_anterior,
        estadoPosterior: h.estado_posterior,
        cantidadDisponible: toNum(h.cantidad_disponible_snap),
        cantidadOfrecida: toNum(h.cantidad_ofrecida_snap),
        cantidadAceptada: toNum(h.cantidad_aceptada_snap),
        cantidadEntregada: toNum(h.cantidad_entregada_snap),
        detalle: h.detalle,
        actorUsuario: h.actor_usuario,
        actorAreaCodigo: h.actor_area_codigo,
        creadoEn: h.creado_en.toISOString(),
      })),
    };
  }
}
