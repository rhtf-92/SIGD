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
import { obtenerUnidadesVigentesActor } from './memorandos.auth.js';
import { esEntornoLaboratorioPlantillas } from './politicasDocumentales.service.js';
import type { MemorandoStorageService } from './memorandoStorage.service.js';
import {
  contieneAutoOtorgamientoPrivilegios,
  type CapacidadesConstanciaActorDto,
  type ConstanciaDetalleDto,
  type ConstanciaEvidenciaDto,
  type ConstanciaHistorialItemDto,
  type ConstanciaVerificacionAreaDto,
  type ConsultaTesoreriaConstanciaDto,
  type DatosConstanciaDto,
  type EstadoConstancia,
  type EstadoVerificacionArea,
  type RegistrarVerificacionAreaDto,
  type SubtipoConstancia,
} from './constanciasInstitucionales.types.js';

const UUID_CONST_TIPO = 'a373f0c7-8d3e-4328-aec1-78409b539161';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function esAuditorSoloLectura(actor: ActorDocuCore): boolean {
  return Boolean(
    actor.perfilesActivos?.includes('AUDITOR_INSTITUCIONAL') &&
      !actor.permisosActivos?.has('DOCUMENTO_REDACTAR'),
  );
}

function esCiudadanoActor(actor: ActorDocuCore): boolean {
  return actor.roles.length === 0 || (actor.roles.includes('CIUDADANO') && actor.roles.length === 1);
}

function tieneAlgunRol(actor: ActorDocuCore, rolesObjetivo: readonly string[]): boolean {
  return rolesObjetivo.some((r) => actor.roles.includes(r));
}

function lockKeyConstancia(documentoId: string): [number, number] {
  const hash = crypto.createHash('sha256').update(`constancia:${documentoId}`).digest();
  return [hash.readInt32BE(0), hash.readInt32BE(4)];
}

export function generarCodigoTrazabilidadConstancia(documentoId: string): string {
  const anio = new Date().getFullYear();
  return `CONST-TRZ-${anio}-${documentoId.replace(/-/g, '').slice(0, 8).toUpperCase()}`;
}

export class ConstanciasInstitucionalesService {
  private readonly storage: MemorandoStorageService;
  private readonly ahora: () => Date;

  constructor(storage: MemorandoStorageService, ahora: () => Date = () => new Date()) {
    this.storage = storage;
    this.ahora = ahora;
  }

  public async verificarTablasM72(db: Pool | PoolClient): Promise<boolean> {
    const res = await db.query<{ det: string | null; verif: string | null; hist: string | null }>(
      `SELECT to_regclass('sigd_doc.constancia_institucional_detalle')::text AS det,
              to_regclass('sigd_doc.constancia_verificacion_area')::text AS verif,
              to_regclass('sigd_doc.constancia_institucional_historial')::text AS hist`,
    );
    return Boolean(res.rows[0]?.det && res.rows[0]?.verif && res.rows[0]?.hist);
  }

  private async verificarEntornoLaboratorioStrict(db: Pool | PoolClient): Promise<void> {
    if (!esEntornoLaboratorioPlantillas()) {
      throw new ForbiddenError({
        code: 'SOLO_LABORATORIO_SIGD_LAB',
        detail: 'Las Constancias Institucionales en modo provisional están restringidas exclusivamente al entorno sigd_lab.',
      });
    }
    const resDb = await db.query<{ db: string }>(`SELECT current_database() AS db`);
    if (resDb.rows[0]?.db !== 'sigd_lab') {
      throw new ForbiddenError({
        code: 'BASE_DATOS_NO_AUTORIZADA_LAB',
        detail: 'La operación provisional solo puede ejecutarse conectada a la base sigd_lab.',
      });
    }
  }

  private exigirNoAutoPrivilegio(rawBody: unknown): void {
    if (contieneAutoOtorgamientoPrivilegios(rawBody)) {
      throw new ForbiddenError({
        code: 'AUTO_OTORGAMIENTO_FACULTAD_PROHIBIDO',
        detail: 'Ningún usuario puede otorgarse ni modificar facultades de firma, validación o emisión oficial.',
      });
    }
  }

  private exigirActorInstitucionalNoAuditor(actor: ActorDocuCore): void {
    if (esCiudadanoActor(actor)) {
      throw new ForbiddenError({
        code: 'ACCESO_CIUDADANO_DENEGADO',
        detail: 'Un solicitante ciudadano no puede gestionar ni modificar constancias ni sus verificaciones.',
      });
    }
    if (esAuditorSoloLectura(actor)) {
      throw new ForbiddenError({
        code: 'PERFIL_SOLO_LECTURA_AUDITORIA',
        detail: 'El perfil AUDITOR_INSTITUCIONAL es estrictamente de solo lectura.',
      });
    }
  }

  public async evaluarCapacidadesConstancia(
    db: Pool | PoolClient,
    actor: ActorDocuCore,
    areaEmisoraId: string,
  ): Promise<CapacidadesConstanciaActorDto> {
    const resArea = await db.query<{ area_id: string; codigo: string }>(
      `SELECT area_id::text, codigo FROM sigd_org.area WHERE area_id = $1::uuid AND vigente = true`,
      [areaEmisoraId],
    );
    const areaCodigo = resArea.rows[0]?.codigo ?? 'DESCONOCIDA';
    const unidadesActor = await obtenerUnidadesVigentesActor(db, actor);
    const perteneceArea = unidadesActor.has(areaEmisoraId);
    const esAuditor = esAuditorSoloLectura(actor);
    const esLab = esEntornoLaboratorioPlantillas();

    const motivoBase =
      'Emisión oficial y firma de Constancias permanecen bloqueadas: se requiere integración de fuentes institucionales (Biblioteca/Laboratorios/Cuentas por Cobrar), formato oficial homologado y autoridad firmante confirmada.';

    if (esCiudadanoActor(actor) || !perteneceArea || esAuditor) {
      return {
        area_id: areaEmisoraId,
        area_codigo: areaCodigo,
        puede_redactar: false,
        puede_solicitar_verificacion: false,
        puede_autorizar_oficial: false,
        puede_firmar_oficial: false,
        puede_emitir_oficial: false,
        es_entorno_laboratorio: esLab,
        motivo_bloqueo_emision_oficial: motivoBase,
      };
    }

    const resPol = await db.query<{ accion: string; roles_permitidos: string[] | null }>(
      `SELECT accion, roles_permitidos
         FROM sigd_doc.politica_documental_unidad
        WHERE area_id = $1::uuid
          AND tipo_documental_id = $2::uuid
          AND vigente = TRUE`,
      [areaEmisoraId, UUID_CONST_TIPO],
    );

    const tieneRol = (rolesPermitidos: string[] | null | undefined): boolean => {
      if (!Array.isArray(rolesPermitidos) || rolesPermitidos.length === 0) return false;
      if (tieneAlgunRol(actor, rolesPermitidos)) return true;
      if (rolesPermitidos.includes('SUBDIRECTOR') && actor.perfilesActivos?.includes('SUBDIRECTOR_ACADEMICO')) {
        return true;
      }
      return false;
    };

    const polRedactar = resPol.rows.find((r) => r.accion === 'REDACTAR');
    const polRevisar = resPol.rows.find((r) => r.accion === 'REVISAR');
    const puedeRedactar = tieneRol(polRedactar?.roles_permitidos);
    const puedeRevisar = tieneRol(polRevisar?.roles_permitidos);

    return {
      area_id: areaEmisoraId,
      area_codigo: areaCodigo,
      puede_redactar: puedeRedactar,
      puede_solicitar_verificacion: puedeRedactar || puedeRevisar,
      puede_autorizar_oficial: false,
      puede_firmar_oficial: false,
      puede_emitir_oficial: false,
      es_entorno_laboratorio: esLab,
      motivo_bloqueo_emision_oficial: motivoBase,
    };
  }

  public async consultarTesoreriaConstancia(
    db: Pool | PoolClient,
    params: {
      expedienteId?: string | null;
      solicitantePersonaId?: string | null;
      solicitanteDni?: string | null;
    },
  ): Promise<ConsultaTesoreriaConstanciaDto> {
    let expedienteCut: string | null = null;
    let idPersonaFiltro = params.solicitantePersonaId ?? null;

    if (params.expedienteId && UUID_RE.test(params.expedienteId)) {
      const resExp = await db.query<{ codigo_expediente: string; solicitante_id: string | null }>(
        `SELECT codigo_expediente, solicitante_id::text
           FROM sigd_tra.expediente
          WHERE expediente_id = $1::uuid`,
        [params.expedienteId],
      );
      if (resExp.rows[0]) {
        expedienteCut = resExp.rows[0].codigo_expediente;
        idPersonaFiltro = idPersonaFiltro ?? resExp.rows[0].solicitante_id;
      }
    }

    if (!idPersonaFiltro && params.solicitanteDni) {
      const resPer = await db.query<{ id_persona: string }>(
        `SELECT id_persona::text FROM sigd_auth.persona WHERE id_documento = $1 LIMIT 1`,
        [params.solicitanteDni.trim()],
      );
      idPersonaFiltro = resPer.rows[0]?.id_persona ?? null;
    }

    let ordenesRows: Array<{
      estado: string;
      codigo_recibo: string | null;
      monto: string | number;
      fecha_pago: string | null;
    }> = [];

    if (params.expedienteId && UUID_RE.test(params.expedienteId)) {
      const resOrd = await db.query<{
        estado: string;
        codigo_recibo: string | null;
        monto: string | number;
        fecha_pago: string | null;
      }>(
        `SELECT estado, codigo_recibo, monto, fecha_pago::text
           FROM sigd_tra.orden_pago
          WHERE expediente_id = $1::uuid
             OR ($2::uuid IS NOT NULL AND solicitante_id = $2::uuid)
          ORDER BY created_at DESC
          LIMIT 25`,
        [params.expedienteId, idPersonaFiltro],
      );
      ordenesRows = resOrd.rows;
    } else if (idPersonaFiltro && UUID_RE.test(idPersonaFiltro)) {
      const resOrd = await db.query<{
        estado: string;
        codigo_recibo: string | null;
        monto: string | number;
        fecha_pago: string | null;
      }>(
        `SELECT estado, codigo_recibo, monto, fecha_pago::text
           FROM sigd_tra.orden_pago
          WHERE solicitante_id = $1::uuid
          ORDER BY created_at DESC
          LIMIT 25`,
        [idPersonaFiltro],
      );
      ordenesRows = resOrd.rows;
    }

    const pagadas = ordenesRows.filter((r) => r.estado === 'CONFIRMADO' || r.estado === 'PAGADO');
    const pendientes = ordenesRows.filter((r) => r.estado === 'PENDIENTE' || r.estado === 'POR_VALIDAR');
    const ultimoReciboRow = pagadas.find((r) => Boolean(r.codigo_recibo)) ?? pagadas[0] ?? null;

    return {
      fuente_consultada: 'sigd_tra.orden_pago',
      consultado_en: this.ahora().toISOString(),
      expediente_id: params.expedienteId ?? null,
      expediente_cut: expedienteCut,
      pago_tupa_confirmado: pagadas.length > 0,
      total_ordenes_relacionadas: ordenesRows.length,
      ordenes_pagadas: pagadas.length,
      ordenes_pendientes: pendientes.length,
      ultimo_recibo: ultimoReciboRow?.codigo_recibo ?? null,
      ultimo_monto_soles: ultimoReciboRow ? Number(ultimoReciboRow.monto) : null,
      acreditacion_suficiente_no_adeudar: false,
      advertencia_honesta:
        'La consulta en sigd_tra.orden_pago solo refleja órdenes TUPA registradas en caja; un pago confirmado o la ausencia de órdenes NO demuestra inexistencia de deudas, préstamos de biblioteca ni cargos de laboratorio.',
    };
  }

  private async resolverDatosPrograma(
    db: Pool | PoolClient,
    programaId: string | null | undefined,
    programaNombreManual: string | null | undefined,
  ): Promise<{
    programaId: string | null;
    programaNombre: string | null;
    areaCoordinacionId: string | null;
  }> {
    if (programaId && UUID_RE.test(programaId)) {
      const resProg = await db.query<{
        programa_id: string;
        nombre_oficial: string;
        codigo: string;
        area_coordinacion_id: string | null;
      }>(
        `SELECT programa_id::text, nombre_oficial, codigo, area_coordinacion_id::text
           FROM sigd_org.programa_estudio
          WHERE programa_id = $1::uuid`,
        [programaId],
      );
      if (!resProg.rows[0]) {
        throw new ValidationError({
          invalidParams: [{ name: 'datos_constancia.programa_estudio_id', reason: 'El programa de estudios especificado no existe.' }],
        });
      }
      return {
        programaId: resProg.rows[0].programa_id,
        programaNombre: `${resProg.rows[0].nombre_oficial} (${resProg.rows[0].codigo})`,
        areaCoordinacionId: resProg.rows[0].area_coordinacion_id,
      };
    }

    return {
      programaId: null,
      programaNombre: programaNombreManual?.trim() || null,
      areaCoordinacionId: null,
    };
  }

  private async validarEvidenciasAdjuntas(
    db: Pool | PoolClient,
    evidencias: ConstanciaEvidenciaDto[] | undefined,
  ): Promise<ConstanciaEvidenciaDto[]> {
    const lista = evidencias ?? [];
    for (const ev of lista) {
      if (ev.documento_adjunto_id) {
        const resAdj = await db.query<{ documento_adjunto_id: string }>(
          `SELECT documento_adjunto_id::text FROM sigd_doc.documento_adjunto WHERE documento_adjunto_id = $1::uuid`,
          [ev.documento_adjunto_id],
        );
        if (resAdj.rowCount === 0) {
          throw new ValidationError({
            invalidParams: [
              {
                name: 'datos_constancia.evidencias_adjuntas',
                reason: `El documento adjunto '${ev.documento_adjunto_id}' no existe en base de datos.`,
              },
            ],
          });
        }
      }
    }
    return lista;
  }

  public async registrarCreacionConstancia(
    cliente: PoolClient,
    actor: ActorDocuCore,
    params: {
      documentoId: string;
      areaEmisoraId: string;
      expedienteId: string | null;
      datosConstancia: DatosConstanciaDto;
      asunto: string;
      sha256Preliminar: string;
    },
  ): Promise<void> {
    await this.verificarEntornoLaboratorioStrict(cliente);
    if (!(await this.verificarTablasM72(cliente))) {
      throw new AppError({
        status: 503,
        code: 'MIGRACION_M72_REQUERIDA',
        message: 'Las tablas de Constancias Institucionales (M72) no están instaladas en sigd_lab.',
      });
    }

    const dc = params.datosConstancia;
    const evidenciasValidadas = await this.validarEvidenciasAdjuntas(cliente, dc.evidencias_adjuntas);
    const programaRes = await this.resolverDatosPrograma(
      cliente,
      dc.programa_estudio_id,
      dc.programa_estudio_nombre,
    );

    let codigoTupa: string | null = dc.codigo_procedimiento_tupa?.trim() || null;
    let solicitantePersonaId = dc.solicitante_persona_id ?? null;
    if (params.expedienteId) {
      const resExp = await cliente.query<{
        solicitante_id: string | null;
        codigo_ref: string | null;
      }>(
        `SELECT e.solicitante_id::text, etv.codigo_ref
           FROM sigd_tra.expediente e
      LEFT JOIN sigd_doc.expediente_tupa_vinculo etv ON etv.expediente_id = e.expediente_id
          WHERE e.expediente_id = $1::uuid
          ORDER BY etv.vinculado_en DESC NULLS LAST
          LIMIT 1`,
        [params.expedienteId],
      );
      if (resExp.rows[0]) {
        solicitantePersonaId = solicitantePersonaId ?? resExp.rows[0].solicitante_id;
        codigoTupa = codigoTupa ?? resExp.rows[0].codigo_ref;
      }

      // Vincular borrador al expediente SIN alterar estado FSM ni crear CUT duplicado
      await cliente.query(
        `INSERT INTO sigd_doc.documento_interno_actuacion_vinculo (
           documento_interno_id,
           expediente_id,
           accion_rutadoc,
           estado_documento_al_vincular,
           sha256_documento,
           observacion,
           creado_por
         ) VALUES (
           $1::uuid,
           $2::uuid,
           'VINCULACION_BORRADOR',
           'BORRADOR',
           $3,
           'Vinculación provisional de borrador de Constancia Institucional (Bloque 5B-2) sin emisión oficial ni alteración de custodia.',
           $4::uuid
         ) ON CONFLICT DO NOTHING`,
        [params.documentoId, params.expedienteId, params.sha256Preliminar, actor.idUsuario],
      );
    }

    const consultaTes = await this.consultarTesoreriaConstancia(cliente, {
      expedienteId: params.expedienteId,
      solicitantePersonaId,
      solicitanteDni: dc.solicitante_num_doc,
    });

    const areasRes = await cliente.query<{ area_id: string; codigo: string }>(
      `SELECT area_id::text, codigo FROM sigd_org.area WHERE codigo IN ('DIR', 'TES', 'SDA')`,
    );
    const mapArea = new Map(areasRes.rows.map((r) => [r.codigo, r.area_id]));
    const dirAreaId = mapArea.get('DIR') ?? null;
    const tesAreaId = mapArea.get('TES') ?? null;
    const sdaAreaId = mapArea.get('SDA') ?? null;

    const autAreaId = dc.autoridad_validadora_area_id ?? dirAreaId;
    const autCargo =
      dc.autoridad_validadora_cargo?.trim() ||
      'Dirección General (pendiente confirmación oficial y verificación de fuentes)';
    const codigoTraz = generarCodigoTrazabilidadConstancia(params.documentoId);
    const fechaDoc = dc.fecha_documento || this.ahora().toISOString().slice(0, 10);

    await cliente.query(
      `INSERT INTO sigd_doc.constancia_institucional_detalle (
         documento_interno_id,
         codigo_trazabilidad,
         subtipo_constancia,
         estado_constancia,
         solicitante_persona_id,
         solicitante_nombre,
         solicitante_tipo_doc,
         solicitante_num_doc,
         programa_estudio_id,
         programa_estudio_nombre,
         motivo,
         fecha_documento,
         autoridad_validadora_area_id,
         autoridad_validadora_cargo,
         codigo_procedimiento_tupa,
         evidencias_adjuntas,
         consulta_tesoreria_resumen,
         version_documental,
         es_solo_laboratorio,
         autoridad_confirmada_oficial,
         motivo_bloqueo_emision,
         actualizado_por
       ) VALUES (
         $1::uuid, $2, $3, 'BORRADOR', $4::uuid, $5, $6, $7, $8::uuid, $9, $10, $11::date,
         $12::uuid, $13, $14, $15::jsonb, $16::jsonb, 1, TRUE, FALSE, $17, $18::uuid
       )`,
      [
        params.documentoId,
        codigoTraz,
        dc.subtipo_constancia,
        solicitantePersonaId,
        dc.solicitante_nombre.trim(),
        dc.solicitante_tipo_doc.trim(),
        dc.solicitante_num_doc.trim(),
        programaRes.programaId,
        programaRes.programaNombre,
        dc.motivo.trim(),
        fechaDoc,
        autAreaId,
        autCargo,
        codigoTupa,
        JSON.stringify(evidenciasValidadas),
        JSON.stringify(consultaTes),
        'Documento en BORRADOR; faltan verificaciones por área, integración de fuentes y aprobación oficial.',
        actor.idUsuario,
      ],
    );

    // Preparar verificaciones por área según subtipo
    const verificacionesIniciales: Array<{
      codigo: string;
      nombre: string;
      areaId: string | null;
      integrada: boolean;
      estado: EstadoVerificacionArea;
      detalle: string;
      orden: number;
    }> =
      dc.subtipo_constancia === 'NO_ADEUDAR'
        ? [
            {
              codigo: 'TESORERIA_FINANCIERA',
              nombre: 'Verificación financiera de Tesorería',
              areaId: tesAreaId,
              integrada: true,
              estado: 'PENDIENTE',
              detalle:
                'Requiere validación explícita de Tesorería (sigd_tra.orden_pago solo refleja pagos TUPA y no acredita ausencia de otras cuentas por cobrar).',
              orden: 1,
            },
            {
              codigo: 'BIBLIOTECA',
              nombre: 'Obligaciones de Biblioteca',
              areaId: null,
              integrada: false,
              estado: 'NO_INTEGRADA',
              detalle:
                'Módulo y padrón de préstamos de Biblioteca no integrado en SIGD. No puede asumirse inexistencia de deudas.',
              orden: 2,
            },
            {
              codigo: 'LABORATORIOS_TALLERES',
              nombre: 'Obligaciones de Laboratorios, Talleres y Equipamiento',
              areaId: programaRes.areaCoordinacionId ?? sdaAreaId,
              integrada: false,
              estado: 'NO_INTEGRADA',
              detalle:
                'Módulo de inventario de laboratorios/talleres no integrado en SIGD; requiere confirmación manual de la coordinación académica o SDA con evidencia.',
              orden: 3,
            },
            {
              codigo: 'VALIDACION_FINAL_DIRECCION',
              nombre: 'Validación institucional final (Dirección General)',
              areaId: dirAreaId,
              integrada: false,
              estado: 'PENDIENTE',
              detalle:
                'Sujeta a conformidad previa de todas las dependencias requeridas y aprobación oficial del formato.',
              orden: 4,
            },
          ]
        : [
            {
              codigo: 'VALIDACION_UNIDAD_RESPONSABLE',
              nombre: 'Verificación técnica de la Unidad Responsable',
              areaId: params.areaEmisoraId,
              integrada: false,
              estado: 'NO_INTEGRADA',
              detalle: 'Requiere verificación documental con evidencia de respaldo institucional.',
              orden: 1,
            },
            {
              codigo: 'VALIDACION_FINAL_DIRECCION',
              nombre: 'Validación institucional final (Dirección General)',
              areaId: dirAreaId,
              integrada: false,
              estado: 'PENDIENTE',
              detalle: 'Sujeta a verificación técnica previa y aprobación oficial.',
              orden: 2,
            },
          ];

    for (const v of verificacionesIniciales) {
      await cliente.query(
        `INSERT INTO sigd_doc.constancia_verificacion_area (
           documento_interno_id,
           codigo_dependencia,
           nombre_dependencia,
           area_competente_id,
           fuente_integrada,
           estado_verificacion,
           resultado_detalle,
           orden
         ) VALUES ($1::uuid, $2, $3, $4::uuid, $5, $6, $7, $8)`,
        [
          params.documentoId,
          v.codigo,
          v.nombre,
          v.areaId,
          v.integrada,
          v.estado,
          v.detalle,
          v.orden,
        ],
      );
    }

    await cliente.query(
      `INSERT INTO sigd_doc.constancia_institucional_historial (
         documento_interno_id,
         version_documental,
         tipo_evento,
         estado_anterior,
         estado_posterior,
         actor_usuario_id,
         area_actor_id,
         sha256_pdf,
         snapshot_datos,
         detalle
       ) VALUES ($1::uuid, 1, 'CREADA_BORRADOR', NULL, 'BORRADOR', $2::uuid, $3::uuid, $4, $5::jsonb, $6)`,
      [
        params.documentoId,
        actor.idUsuario,
        params.areaEmisoraId,
        params.sha256Preliminar,
        JSON.stringify({
          subtipo_constancia: dc.subtipo_constancia,
          solicitante_num_doc: dc.solicitante_num_doc,
          codigo_procedimiento_tupa: codigoTupa,
        }),
        `Borrador de Constancia creado (${dc.subtipo_constancia}) sin correlativo definitivo.`,
      ],
    );
  }

  public async registrarActualizacionConstancia(
    cliente: PoolClient,
    actor: ActorDocuCore,
    params: {
      documentoId: string;
      areaEmisoraId: string;
      expedienteId: string | null;
      datosConstancia: DatosConstanciaDto;
      asunto: string;
      sha256Nuevo: string;
    },
  ): Promise<void> {
    await this.verificarEntornoLaboratorioStrict(cliente);
    const dc = params.datosConstancia;
    const evidenciasValidadas = await this.validarEvidenciasAdjuntas(cliente, dc.evidencias_adjuntas);
    const programaRes = await this.resolverDatosPrograma(
      cliente,
      dc.programa_estudio_id,
      dc.programa_estudio_nombre,
    );

    const resPrev = await cliente.query<{
      estado_constancia: EstadoConstancia;
      version_documental: number;
      solicitante_persona_id: string | null;
      codigo_procedimiento_tupa: string | null;
    }>(
      `SELECT estado_constancia, version_documental, solicitante_persona_id::text, codigo_procedimiento_tupa
         FROM sigd_doc.constancia_institucional_detalle
        WHERE documento_interno_id = $1::uuid
        FOR UPDATE`,
      [params.documentoId],
    );
    if (resPrev.rowCount === 0) {
      await this.registrarCreacionConstancia(cliente, actor, {
        documentoId: params.documentoId,
        areaEmisoraId: params.areaEmisoraId,
        expedienteId: params.expedienteId,
        datosConstancia: dc,
        asunto: params.asunto,
        sha256Preliminar: params.sha256Nuevo,
      });
      return;
    }

    const prev = resPrev.rows[0];
    const nuevaVersion = Number(prev.version_documental) + 1;
    const consultaTes = await this.consultarTesoreriaConstancia(cliente, {
      expedienteId: params.expedienteId,
      solicitantePersonaId: dc.solicitante_persona_id ?? prev.solicitante_persona_id,
      solicitanteDni: dc.solicitante_num_doc,
    });

    const areasRes = await cliente.query<{ area_id: string; codigo: string }>(
      `SELECT area_id::text, codigo FROM sigd_org.area WHERE codigo IN ('DIR', 'SDA')`,
    );
    const mapArea = new Map(areasRes.rows.map((r) => [r.codigo, r.area_id]));
    const autAreaId = dc.autoridad_validadora_area_id ?? mapArea.get('DIR') ?? null;

    await cliente.query(
      `UPDATE sigd_doc.constancia_institucional_detalle
          SET subtipo_constancia = $2,
              solicitante_persona_id = $3::uuid,
              solicitante_nombre = $4,
              solicitante_tipo_doc = $5,
              solicitante_num_doc = $6,
              programa_estudio_id = $7::uuid,
              programa_estudio_nombre = $8,
              motivo = $9,
              fecha_documento = COALESCE($10::date, fecha_documento),
              autoridad_validadora_area_id = $11::uuid,
              autoridad_validadora_cargo = COALESCE($12, autoridad_validadora_cargo),
              codigo_procedimiento_tupa = COALESCE($13, codigo_procedimiento_tupa),
              evidencias_adjuntas = $14::jsonb,
              consulta_tesoreria_resumen = $15::jsonb,
              version_documental = $16,
              actualizado_por = $17::uuid,
              actualizado_en = now()
        WHERE documento_interno_id = $1::uuid`,
      [
        params.documentoId,
        dc.subtipo_constancia,
        dc.solicitante_persona_id ?? prev.solicitante_persona_id,
        dc.solicitante_nombre.trim(),
        dc.solicitante_tipo_doc.trim(),
        dc.solicitante_num_doc.trim(),
        programaRes.programaId,
        programaRes.programaNombre,
        dc.motivo.trim(),
        dc.fecha_documento || null,
        autAreaId,
        dc.autoridad_validadora_cargo?.trim() || null,
        dc.codigo_procedimiento_tupa?.trim() || prev.codigo_procedimiento_tupa,
        JSON.stringify(evidenciasValidadas),
        JSON.stringify(consultaTes),
        nuevaVersion,
        actor.idUsuario,
      ],
    );

    // Actualizar área competente de laboratorios si cambió el programa mientras está pendiente/no integrada
    if (programaRes.areaCoordinacionId || mapArea.get('SDA')) {
      await cliente.query(
        `UPDATE sigd_doc.constancia_verificacion_area
            SET area_competente_id = $2::uuid,
                actualizado_en = now()
          WHERE documento_interno_id = $1::uuid
            AND codigo_dependencia = 'LABORATORIOS_TALLERES'
            AND estado_verificacion IN ('PENDIENTE', 'NO_INTEGRADA')`,
        [params.documentoId, programaRes.areaCoordinacionId ?? mapArea.get('SDA') ?? null],
      );
    }

    await cliente.query(
      `INSERT INTO sigd_doc.constancia_institucional_historial (
         documento_interno_id,
         version_documental,
         tipo_evento,
         estado_anterior,
         estado_posterior,
         actor_usuario_id,
         area_actor_id,
         sha256_pdf,
         snapshot_datos,
         detalle
       ) VALUES ($1::uuid, $2, 'BORRADOR_ACTUALIZADO', $3, $3, $4::uuid, $5::uuid, $6, $7::jsonb, $8)`,
      [
        params.documentoId,
        nuevaVersion,
        prev.estado_constancia,
        actor.idUsuario,
        params.areaEmisoraId,
        params.sha256Nuevo,
        JSON.stringify({
          asunto: params.asunto,
          subtipo_constancia: dc.subtipo_constancia,
          programa_estudio_nombre: programaRes.programaNombre,
        }),
        `Borrador actualizado a versión v${nuevaVersion}.`,
      ],
    );
  }

  private evaluarPermisoVerificacionFila(
    actor: ActorDocuCore,
    unidadesActor: Set<string>,
    fila: {
      codigo_dependencia: string;
      area_competente_id: string | null;
      area_competente_codigo: string | null;
    },
    docMeta: {
      creado_por: string;
      solicitante_persona_id: string | null;
      solicitante_num_doc: string;
    },
  ): { puede: boolean; motivo: string | null } {
    if (esCiudadanoActor(actor)) {
      return { puede: false, motivo: 'El ciudadano solicitante no puede verificar ni aprobar constancias.' };
    }
    if (esAuditorSoloLectura(actor)) {
      return { puede: false, motivo: 'El perfil AUDITOR_INSTITUCIONAL es de solo lectura.' };
    }
    if (
      (docMeta.solicitante_persona_id && actor.idPersona === docMeta.solicitante_persona_id) ||
      (actor.numeroDocumento && docMeta.solicitante_num_doc === actor.numeroDocumento)
    ) {
      return {
        puede: false,
        motivo: 'El propio solicitante tiene prohibido modificar resultados de verificación sobre su constancia.',
      };
    }

    const cod = fila.codigo_dependencia;
    if (cod === 'TESORERIA_FINANCIERA') {
      if (!fila.area_competente_id || !unidadesActor.has(fila.area_competente_id)) {
        return {
          puede: false,
          motivo: 'Solo personal competente de Tesorería (TES) puede registrar la verificación financiera.',
        };
      }
      if (!tieneAlgunRol(actor, ['TESORERIA', 'SECRETARIO', 'DIRECTOR'])) {
        return { puede: false, motivo: 'El rol actual no posee competencia financiera de Tesorería.' };
      }
      return { puede: true, motivo: null };
    }

    if (cod === 'BIBLIOTECA') {
      // No existe unidad ni módulo de Biblioteca integrado: jamás permitir que Tesorería resuelva Biblioteca.
      if (actor.roles.includes('TESORERIA')) {
        return {
          puede: false,
          motivo: 'Tesorería no posee competencias sobre obligaciones de Biblioteca.',
        };
      }
      if (!tieneAlgunRol(actor, ['DIRECTOR', 'SECRETARIO']) && !actor.perfilesActivos?.includes('SUBDIRECTOR_ACADEMICO')) {
        return {
          puede: false,
          motivo: 'Biblioteca no está integrada; solo Dirección/Subdirección Académica puede registrar hallazgos con evidencia adjunta.',
        };
      }
      return {
        puede: true,
        motivo:
          'Fuente no integrada: cualquier conformidad exige adjunto documental institucional previo en BD.',
      };
    }

    if (cod === 'LABORATORIOS_TALLERES') {
      if (actor.roles.includes('TESORERIA')) {
        return {
          puede: false,
          motivo: 'Tesorería no posee competencias sobre obligaciones de laboratorios ni talleres.',
        };
      }
      if (!fila.area_competente_id || !unidadesActor.has(fila.area_competente_id)) {
        return {
          puede: false,
          motivo: `Solo personal adscrito a ${fila.area_competente_codigo ?? 'la coordinación académica responsable'} puede verificar laboratorios/talleres.`,
        };
      }
      return { puede: true, motivo: null };
    }

    if (cod === 'VALIDACION_FINAL_DIRECCION') {
      if (!fila.area_competente_id || !unidadesActor.has(fila.area_competente_id) || !actor.roles.includes('DIRECTOR')) {
        return {
          puede: false,
          motivo: 'Solo la Dirección General (DIR) puede registrar la validación institucional final.',
        };
      }
      if (docMeta.creado_por === actor.idUsuario) {
        return {
          puede: false,
          motivo: 'Separación de funciones: quien redactó la constancia no puede autoaprobar la validación final.',
        };
      }
      return { puede: true, motivo: null };
    }

    // VALIDACION_UNIDAD_RESPONSABLE
    if (!fila.area_competente_id || !unidadesActor.has(fila.area_competente_id)) {
      return {
        puede: false,
        motivo: 'Solo personal competente de la unidad responsable puede validar este punto.',
      };
    }
    return { puede: true, motivo: null };
  }

  private construirDiagnosticoBloqueos(
    det: {
      estado_constancia: EstadoConstancia;
      autoridad_confirmada_oficial: boolean;
      es_solo_laboratorio: boolean;
      evidencias_adjuntas: ConstanciaEvidenciaDto[];
    },
    verificaciones: ConstanciaVerificacionAreaDto[],
  ): {
    motivosBloqueo: string[];
    dependenciasPendientes: string[];
    fuentesFaltantes: string[];
  } {
    const motivosBloqueo: string[] = [];
    const dependenciasPendientes: string[] = [];
    const fuentesFaltantes: string[] = [];

    for (const v of verificaciones) {
      if (!v.fuente_integrada) {
        fuentesFaltantes.push(v.nombre_dependencia);
      }
      if (v.estado_verificacion !== 'CONFORME') {
        dependenciasPendientes.push(`${v.nombre_dependencia} (${v.estado_verificacion})`);
      }
    }

    if (dependenciasPendientes.length > 0) {
      motivosBloqueo.push(
        `Verificaciones pendientes, no integradas u observadas: ${dependenciasPendientes.join('; ')}.`,
      );
    }
    if (fuentesFaltantes.length > 0) {
      motivosBloqueo.push(
        `Fuentes institucionales no integradas en SIGD: ${fuentesFaltantes.join(', ')}.`,
      );
    }
    if (!det.autoridad_confirmada_oficial || det.es_solo_laboratorio) {
      motivosBloqueo.push(
        'Formato CONSTANCIA_A4_V1 y autoridad de firma oficial pendientes de homologación institucional (solo válido para preparación en laboratorio).',
      );
    }
    if ((det.evidencias_adjuntas?.length ?? 0) === 0) {
      motivosBloqueo.push('No se han adjuntado evidencias documentales autorizadas en el expediente/constancia.');
    }

    return { motivosBloqueo, dependenciasPendientes, fuentesFaltantes };
  }

  public async actorPerteneceAVerificacionConstancia(
    db: Pool | PoolClient,
    actor: ActorDocuCore,
    documentoId: string,
  ): Promise<boolean> {
    if (!(await this.verificarTablasM72(db))) return false;
    const unidades = Array.from(await obtenerUnidadesVigentesActor(db, actor));
    if (unidades.length === 0) return false;
    const res = await db.query<{ existe: number }>(
      `SELECT 1 AS existe
         FROM sigd_doc.constancia_verificacion_area
        WHERE documento_interno_id = $1::uuid
          AND area_competente_id = ANY($2::uuid[])
        LIMIT 1`,
      [documentoId, unidades],
    );
    return (res.rowCount ?? 0) > 0;
  }

  public async obtenerDetalleYHistorial(
    db: Pool | PoolClient,
    actor: ActorDocuCore,
    documentoId: string,
  ): Promise<{
    detalle: ConstanciaDetalleDto | null;
    historial: ConstanciaHistorialItemDto[];
  }> {
    if (!(await this.verificarTablasM72(db))) {
      return { detalle: null, historial: [] };
    }

    const resDet = await db.query<{
      documento_interno_id: string;
      codigo_trazabilidad: string;
      subtipo_constancia: SubtipoConstancia;
      estado_constancia: EstadoConstancia;
      solicitante_persona_id: string | null;
      solicitante_nombre: string;
      solicitante_tipo_doc: string;
      solicitante_num_doc: string;
      programa_estudio_id: string | null;
      programa_estudio_nombre: string | null;
      motivo: string;
      fecha_documento: string;
      autoridad_validadora_area_id: string | null;
      autoridad_validadora_area_codigo: string | null;
      autoridad_validadora_area_nombre: string | null;
      autoridad_validadora_cargo: string;
      codigo_procedimiento_tupa: string | null;
      evidencias_adjuntas: ConstanciaEvidenciaDto[];
      consulta_tesoreria_resumen: ConsultaTesoreriaConstanciaDto | null;
      version_documental: number;
      es_solo_laboratorio: boolean;
      autoridad_confirmada_oficial: boolean;
      motivo_bloqueo_emision: string | null;
      actualizado_en: string;
      creado_por: string;
    }>(
      `SELECT d.documento_interno_id::text,
              d.codigo_trazabilidad,
              d.subtipo_constancia,
              d.estado_constancia,
              d.solicitante_persona_id::text,
              d.solicitante_nombre,
              d.solicitante_tipo_doc,
              d.solicitante_num_doc,
              d.programa_estudio_id::text,
              d.programa_estudio_nombre,
              d.motivo,
              d.fecha_documento::text,
              d.autoridad_validadora_area_id::text,
              aa.codigo AS autoridad_validadora_area_codigo,
              aa.nombre AS autoridad_validadora_area_nombre,
              d.autoridad_validadora_cargo,
              d.codigo_procedimiento_tupa,
              d.evidencias_adjuntas,
              d.consulta_tesoreria_resumen,
              d.version_documental,
              d.es_solo_laboratorio,
              d.autoridad_confirmada_oficial,
              d.motivo_bloqueo_emision,
              d.actualizado_en::text,
              di.creado_por::text
         FROM sigd_doc.constancia_institucional_detalle d
         JOIN sigd_doc.documento_interno di ON di.documento_interno_id = d.documento_interno_id
    LEFT JOIN sigd_org.area aa ON aa.area_id = d.autoridad_validadora_area_id
        WHERE d.documento_interno_id = $1::uuid`,
      [documentoId],
    );

    if (resDet.rowCount === 0) {
      return { detalle: null, historial: [] };
    }
    const row = resDet.rows[0];
    const unidadesActor = await obtenerUnidadesVigentesActor(db, actor);

    const resVerif = await db.query<{
      verificacion_id: string;
      documento_interno_id: string;
      codigo_dependencia: string;
      nombre_dependencia: string;
      area_competente_id: string | null;
      area_competente_codigo: string | null;
      area_competente_nombre: string | null;
      fuente_integrada: boolean;
      estado_verificacion: EstadoVerificacionArea;
      resultado_detalle: string | null;
      evidencia_tipo: string | null;
      evidencia_referencia: string | null;
      documento_adjunto_id: string | null;
      responsable_usuario_id: string | null;
      responsable_nombre: string | null;
      verificado_en: string | null;
      orden: number;
    }>(
      `SELECT v.verificacion_id::text,
              v.documento_interno_id::text,
              v.codigo_dependencia,
              v.nombre_dependencia,
              v.area_competente_id::text,
              a.codigo AS area_competente_codigo,
              a.nombre AS area_competente_nombre,
              v.fuente_integrada,
              v.estado_verificacion,
              v.resultado_detalle,
              v.evidencia_tipo,
              v.evidencia_referencia,
              v.documento_adjunto_id::text,
              v.responsable_usuario_id::text,
              v.responsable_nombre,
              v.verificado_en::text,
              v.orden
         FROM sigd_doc.constancia_verificacion_area v
    LEFT JOIN sigd_org.area a ON a.area_id = v.area_competente_id
        WHERE v.documento_interno_id = $1::uuid
        ORDER BY v.orden ASC`,
      [documentoId],
    );

    const verificaciones: ConstanciaVerificacionAreaDto[] = resVerif.rows.map((v) => {
      const evalPerm = this.evaluarPermisoVerificacionFila(actor, unidadesActor, v, {
        creado_por: row.creado_por,
        solicitante_persona_id: row.solicitante_persona_id,
        solicitante_num_doc: row.solicitante_num_doc,
      });
      return {
        ...v,
        actor_puede_verificar: evalPerm.puede,
        motivo_restriccion_verificacion: evalPerm.motivo,
      };
    });

    const diag = this.construirDiagnosticoBloqueos(
      {
        estado_constancia: row.estado_constancia,
        autoridad_confirmada_oficial: row.autoridad_confirmada_oficial,
        es_solo_laboratorio: row.es_solo_laboratorio,
        evidencias_adjuntas: row.evidencias_adjuntas ?? [],
      },
      verificaciones,
    );

    const resHist = await db.query<ConstanciaHistorialItemDto>(
      `SELECT h.historial_id::text,
              h.version_documental,
              h.tipo_evento,
              h.estado_anterior,
              h.estado_posterior,
              h.actor_usuario_id::text,
              COALESCE(pn.nombre_completo, cu.usuario) AS actor_nombre,
              h.area_actor_id::text,
              a.codigo AS area_actor_codigo,
              h.sha256_pdf,
              h.detalle,
              h.creado_en::text
         FROM sigd_doc.constancia_institucional_historial h
    LEFT JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = h.actor_usuario_id
    LEFT JOIN sigd_auth.persona p ON p.id_persona = cu.id_persona
    LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
    LEFT JOIN sigd_org.area a ON a.area_id = h.area_actor_id
        WHERE h.documento_interno_id = $1::uuid
        ORDER BY h.creado_en DESC, h.version_documental DESC`,
      [documentoId],
    );

    return {
      detalle: {
        documento_interno_id: row.documento_interno_id,
        codigo_trazabilidad: row.codigo_trazabilidad,
        subtipo_constancia: row.subtipo_constancia,
        estado_constancia: row.estado_constancia,
        solicitante_persona_id: row.solicitante_persona_id,
        solicitante_nombre: row.solicitante_nombre,
        solicitante_tipo_doc: row.solicitante_tipo_doc,
        solicitante_num_doc: row.solicitante_num_doc,
        programa_estudio_id: row.programa_estudio_id,
        programa_estudio_nombre: row.programa_estudio_nombre,
        motivo: row.motivo,
        fecha_documento: row.fecha_documento,
        autoridad_validadora_area_id: row.autoridad_validadora_area_id,
        autoridad_validadora_area_codigo: row.autoridad_validadora_area_codigo,
        autoridad_validadora_area_nombre: row.autoridad_validadora_area_nombre,
        autoridad_validadora_cargo: row.autoridad_validadora_cargo,
        codigo_procedimiento_tupa: row.codigo_procedimiento_tupa,
        evidencias_adjuntas: row.evidencias_adjuntas ?? [],
        consulta_tesoreria_resumen:
          row.consulta_tesoreria_resumen &&
          Object.keys(row.consulta_tesoreria_resumen).length > 0
            ? row.consulta_tesoreria_resumen
            : null,
        version_documental: row.version_documental,
        es_solo_laboratorio: row.es_solo_laboratorio,
        autoridad_confirmada_oficial: row.autoridad_confirmada_oficial,
        motivo_bloqueo_emision:
          row.motivo_bloqueo_emision ?? diag.motivosBloqueo[0] ?? null,
        motivos_bloqueo: diag.motivosBloqueo,
        dependencias_pendientes: diag.dependenciasPendientes,
        fuentes_faltantes: diag.fuentesFaltantes,
        verificaciones,
        actualizado_en: row.actualizado_en,
      },
      historial: resHist.rows,
    };
  }

  public async refrescarConsultaTesoreria(
    pool: Pool,
    actor: ActorDocuCore,
    documentoId: string,
  ): Promise<{ consulta_tesoreria: ConsultaTesoreriaConstanciaDto; detalle: ConstanciaDetalleDto | null }> {
    await this.verificarEntornoLaboratorioStrict(pool);
    const { doc, det } = await this.cargarYValidarAccesoLectura(pool, actor, documentoId);
    const consulta = await this.consultarTesoreriaConstancia(pool, {
      expedienteId: doc.expediente_id,
      solicitantePersonaId: det.solicitante_persona_id,
      solicitanteDni: det.solicitante_num_doc,
    });

    await pool.query(
      `UPDATE sigd_doc.constancia_institucional_detalle
          SET consulta_tesoreria_resumen = $2::jsonb,
              actualizado_en = now()
        WHERE documento_interno_id = $1::uuid`,
      [documentoId, JSON.stringify(consulta)],
    );

    const actualizado = await this.obtenerDetalleYHistorial(pool, actor, documentoId);
    return { consulta_tesoreria: consulta, detalle: actualizado.detalle };
  }

  private async cargarYValidarAccesoLectura(
    db: Pool | PoolClient,
    actor: ActorDocuCore,
    documentoId: string,
  ): Promise<{
    doc: {
      documento_interno_id: string;
      tipo_codigo: string;
      area_emisora_id: string;
      expediente_id: string | null;
      estado: string;
      creado_por: string;
      sha256_preliminar: string | null;
    };
    det: {
      estado_constancia: EstadoConstancia;
      solicitante_persona_id: string | null;
      solicitante_num_doc: string;
      version_documental: number;
      autoridad_confirmada_oficial: boolean;
    };
  }> {
    if (esCiudadanoActor(actor)) {
      throw new ForbiddenError({
        code: 'ACCESO_CIUDADANO_DENEGADO',
        detail: 'Un ciudadano no tiene acceso interno al expediente documental de Constancias.',
      });
    }

    const res = await db.query<{
      documento_interno_id: string;
      tipo_codigo: string;
      area_emisora_id: string;
      expediente_id: string | null;
      estado: string;
      creado_por: string;
      sha256_preliminar: string | null;
      estado_constancia: EstadoConstancia;
      solicitante_persona_id: string | null;
      solicitante_num_doc: string;
      version_documental: number;
      autoridad_confirmada_oficial: boolean;
    }>(
      `SELECT di.documento_interno_id::text,
              td.codigo AS tipo_codigo,
              di.area_emisora_id::text,
              di.expediente_id::text,
              di.estado,
              di.creado_por::text,
              di.sha256_preliminar,
              d.estado_constancia,
              d.solicitante_persona_id::text,
              d.solicitante_num_doc,
              d.version_documental,
              d.autoridad_confirmada_oficial
         FROM sigd_doc.documento_interno di
         JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = di.tipo_documental_id
         JOIN sigd_doc.constancia_institucional_detalle d ON d.documento_interno_id = di.documento_interno_id
        WHERE di.documento_interno_id = $1::uuid`,
      [documentoId],
    );

    if (res.rowCount === 0) {
      throw new NotFoundError({ detail: 'Constancia institucional no encontrada.' });
    }
    const row = res.rows[0];
    if (row.tipo_codigo !== 'CONST') {
      throw new ValidationError({
        invalidParams: [{ name: 'id', reason: 'El documento especificado no es una Constancia Institucional (CONST).' }],
      });
    }

    if (!esAuditorSoloLectura(actor)) {
      const unidades = await obtenerUnidadesVigentesActor(db, actor);
      const esEmisora = unidades.has(row.area_emisora_id);
      const esVerificadora = await this.actorPerteneceAVerificacionConstancia(db, actor, documentoId);
      if (!esEmisora && !esVerificadora) {
        throw new ForbiddenError({
          code: 'ACCESO_UNIDAD_AJENA_DENEGADO',
          detail: 'Su unidad orgánica no es emisora ni verificadora asignada de esta Constancia.',
        });
      }
    }

    return {
      doc: row,
      det: row,
    };
  }

  public async solicitarVerificacion(
    pool: Pool,
    actor: ActorDocuCore,
    documentoId: string,
    rawBody: unknown,
  ): Promise<{ detalle: ConstanciaDetalleDto | null; historial: ConstanciaHistorialItemDto[] }> {
    this.exigirNoAutoPrivilegio(rawBody);
    this.exigirActorInstitucionalNoAuditor(actor);
    await this.verificarEntornoLaboratorioStrict(pool);

    const observacion =
      rawBody && typeof rawBody === 'object' && 'observacion' in rawBody
        ? String((rawBody as { observacion?: string | null }).observacion ?? '').trim() || null
        : null;

    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      const [k1, k2] = lockKeyConstancia(documentoId);
      await cliente.query('SELECT pg_advisory_xact_lock($1, $2)', [k1, k2]);

      const { doc, det } = await this.cargarYValidarAccesoLectura(cliente, actor, documentoId);
      const unidadesActor = await obtenerUnidadesVigentesActor(cliente, actor);
      if (!unidadesActor.has(doc.area_emisora_id)) {
        throw new ForbiddenError({
          code: 'UNIDAD_EMISORA_REQUERIDA',
          detail: 'Solo la unidad responsable emisora puede enviar el borrador a verificación.',
        });
      }
      if (doc.estado !== 'BORRADOR') {
        throw new ConflictError({
          code: 'ESTADO_CONSTANCIA_NO_EDITABLE',
          detail: `Solo los borradores en estado BORRADOR pueden enviarse a verificación (estado actual: ${det.estado_constancia}).`,
        });
      }

      const consultaTes = await this.consultarTesoreriaConstancia(cliente, {
        expedienteId: doc.expediente_id,
        solicitantePersonaId: det.solicitante_persona_id,
        solicitanteDni: det.solicitante_num_doc,
      });

      const verifRes = await cliente.query<{
        codigo_dependencia: string;
        nombre_dependencia: string;
        estado_verificacion: EstadoVerificacionArea;
        fuente_integrada: boolean;
      }>(
        `SELECT codigo_dependencia, nombre_dependencia, estado_verificacion, fuente_integrada
           FROM sigd_doc.constancia_verificacion_area
          WHERE documento_interno_id = $1::uuid
          ORDER BY orden ASC`,
        [documentoId],
      );

      const previas = verifRes.rows.filter(
        (v) => v.codigo_dependencia !== 'VALIDACION_FINAL_DIRECCION',
      );
      const faltantes = previas.filter((v) => v.estado_verificacion !== 'CONFORME');
      const estadoPosterior: EstadoConstancia =
        faltantes.length === 0 ? 'VERIFICACION_COMPLETA' : 'VERIFICACION_INCOMPLETA';

      const motivoBloqueo =
        faltantes.length > 0
          ? `Verificación incompleta (${faltantes.map((f) => `${f.nombre_dependencia}: ${f.estado_verificacion}`).join('; ')}). Emisión oficial bloqueada.`
          : 'Verificaciones técnicas completas; sujeta a validación final y homologación oficial (bloqueada en laboratorio).';

      // Registrar paso explícito BORRADOR -> PENDIENTE_VERIFICACION -> VERIFICACION_INCOMPLETA/COMPLETA
      await cliente.query(
        `INSERT INTO sigd_doc.constancia_institucional_historial (
           documento_interno_id, version_documental, tipo_evento,
           estado_anterior, estado_posterior, actor_usuario_id, area_actor_id, sha256_pdf, detalle
         ) VALUES ($1::uuid, $2, 'SOLICITUD_VERIFICACION', $3, 'PENDIENTE_VERIFICACION', $4::uuid, $5::uuid, $6, $7)`,
        [
          documentoId,
          det.version_documental,
          det.estado_constancia,
          actor.idUsuario,
          doc.area_emisora_id,
          doc.sha256_preliminar,
          observacion ?? 'Borrador remitido a verificación multidependencia.',
        ],
      );

      await cliente.query(
        `UPDATE sigd_doc.documento_interno
            SET estado = 'PENDIENTE_REVISION',
                actualizado_en = now()
          WHERE documento_interno_id = $1::uuid`,
        [documentoId],
      );

      await cliente.query(
        `UPDATE sigd_doc.constancia_institucional_detalle
            SET estado_constancia = $2,
                consulta_tesoreria_resumen = $3::jsonb,
                motivo_bloqueo_emision = $4,
                actualizado_por = $5::uuid,
                actualizado_en = now()
          WHERE documento_interno_id = $1::uuid`,
        [documentoId, estadoPosterior, JSON.stringify(consultaTes), motivoBloqueo, actor.idUsuario],
      );

      await cliente.query(
        `INSERT INTO sigd_doc.constancia_institucional_historial (
           documento_interno_id, version_documental, tipo_evento,
           estado_anterior, estado_posterior, actor_usuario_id, area_actor_id, sha256_pdf, detalle
         ) VALUES ($1::uuid, $2, $3, 'PENDIENTE_VERIFICACION', $4, $5::uuid, $6::uuid, $7, $8)`,
        [
          documentoId,
          det.version_documental,
          estadoPosterior === 'VERIFICACION_COMPLETA'
            ? 'VERIFICACION_COMPLETADA'
            : 'VERIFICACION_EVALUADA_INCOMPLETA',
          estadoPosterior,
          actor.idUsuario,
          doc.area_emisora_id,
          doc.sha256_preliminar,
          motivoBloqueo,
        ],
      );

      await cliente.query('COMMIT');
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      cliente.release();
    }

    return await this.obtenerDetalleYHistorial(pool, actor, documentoId);
  }

  public async devolverABorrador(
    pool: Pool,
    actor: ActorDocuCore,
    documentoId: string,
    observacion: string,
  ): Promise<{ detalle: ConstanciaDetalleDto | null; historial: ConstanciaHistorialItemDto[] }> {
    this.exigirActorInstitucionalNoAuditor(actor);
    await this.verificarEntornoLaboratorioStrict(pool);

    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      const [k1, k2] = lockKeyConstancia(documentoId);
      await cliente.query('SELECT pg_advisory_xact_lock($1, $2)', [k1, k2]);

      const { doc, det } = await this.cargarYValidarAccesoLectura(cliente, actor, documentoId);
      if (doc.estado === 'EMITIDO' || doc.estado === 'ANULADO') {
        throw new ConflictError({
          code: 'CONSTANCIA_INMUTABLE',
          detail: 'No es posible devolver a borrador un documento emitido o anulado.',
        });
      }
      if (doc.estado === 'BORRADOR' && det.estado_constancia === 'BORRADOR') {
        throw new ConflictError({
          code: 'YA_EN_BORRADOR',
          detail: 'La constancia ya se encuentra en estado BORRADOR.',
        });
      }

      const areaActor = Array.from(await obtenerUnidadesVigentesActor(cliente, actor))[0] ?? doc.area_emisora_id;
      await cliente.query(
        `UPDATE sigd_doc.documento_interno
            SET estado = 'BORRADOR',
                actualizado_en = now()
          WHERE documento_interno_id = $1::uuid`,
        [documentoId],
      );

      await cliente.query(
        `UPDATE sigd_doc.constancia_institucional_detalle
            SET estado_constancia = 'BORRADOR',
                actualizado_por = $2::uuid,
                actualizado_en = now()
          WHERE documento_interno_id = $1::uuid`,
        [documentoId, actor.idUsuario],
      );

      await cliente.query(
        `INSERT INTO sigd_doc.constancia_institucional_historial (
           documento_interno_id, version_documental, tipo_evento,
           estado_anterior, estado_posterior, actor_usuario_id, area_actor_id, sha256_pdf, detalle
         ) VALUES ($1::uuid, $2, 'DEVUELTA_A_BORRADOR', $3, 'BORRADOR', $4::uuid, $5::uuid, $6, $7)`,
        [
          documentoId,
          det.version_documental,
          det.estado_constancia,
          actor.idUsuario,
          areaActor,
          doc.sha256_preliminar,
          observacion,
        ],
      );

      await cliente.query('COMMIT');
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      cliente.release();
    }

    return await this.obtenerDetalleYHistorial(pool, actor, documentoId);
  }

  public async registrarVerificacionArea(
    pool: Pool,
    actor: ActorDocuCore,
    documentoId: string,
    codigoDependencia: string,
    dto: RegistrarVerificacionAreaDto,
    rawBody?: unknown,
  ): Promise<{ detalle: ConstanciaDetalleDto | null; historial: ConstanciaHistorialItemDto[] }> {
    this.exigirNoAutoPrivilegio(rawBody ?? dto);
    this.exigirActorInstitucionalNoAuditor(actor);
    await this.verificarEntornoLaboratorioStrict(pool);

    const depNorm = codigoDependencia.trim().toUpperCase();
    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      const [k1, k2] = lockKeyConstancia(documentoId);
      await cliente.query('SELECT pg_advisory_xact_lock($1, $2)', [k1, k2]);

      const { doc, det } = await this.cargarYValidarAccesoLectura(cliente, actor, documentoId);
      if (det.estado_constancia === 'ANULADO' || doc.estado === 'ANULADO') {
        throw new ConflictError({
          code: 'CONSTANCIA_ANULADA',
          detail: 'No se pueden registrar verificaciones en una constancia anulada.',
        });
      }

      const resVerif = await cliente.query<{
        verificacion_id: string;
        codigo_dependencia: string;
        nombre_dependencia: string;
        area_competente_id: string | null;
        area_competente_codigo: string | null;
        fuente_integrada: boolean;
        estado_verificacion: EstadoVerificacionArea;
      }>(
        `SELECT v.verificacion_id::text,
                v.codigo_dependencia,
                v.nombre_dependencia,
                v.area_competente_id::text,
                a.codigo AS area_competente_codigo,
                v.fuente_integrada,
                v.estado_verificacion
           FROM sigd_doc.constancia_verificacion_area v
      LEFT JOIN sigd_org.area a ON a.area_id = v.area_competente_id
          WHERE v.documento_interno_id = $1::uuid
          ORDER BY v.orden ASC
          FOR UPDATE OF v`,
        [documentoId],
      );

      const filaObjetivo = resVerif.rows.find((r) => r.codigo_dependencia === depNorm);
      if (!filaObjetivo) {
        throw new NotFoundError({
          detail: `La dependencia '${depNorm}' no forma parte de esta constancia.`,
        });
      }

      const unidadesActor = await obtenerUnidadesVigentesActor(cliente, actor);
      const evalPerm = this.evaluarPermisoVerificacionFila(actor, unidadesActor, filaObjetivo, {
        creado_por: doc.creado_por,
        solicitante_persona_id: det.solicitante_persona_id,
        solicitante_num_doc: det.solicitante_num_doc,
      });

      if (!evalPerm.puede) {
        throw new ForbiddenError({
          code: 'COMPETENCIA_VERIFICACION_DENEGADA',
          detail: evalPerm.motivo ?? 'No posee competencia institucional para verificar esta dependencia.',
        });
      }

      // Validar evidencia adjunta real en BD si se declara documento_adjunto_id
      if (dto.documento_adjunto_id) {
        const resAdj = await cliente.query<{ documento_adjunto_id: string }>(
          `SELECT documento_adjunto_id::text FROM sigd_doc.documento_adjunto WHERE documento_adjunto_id = $1::uuid`,
          [dto.documento_adjunto_id],
        );
        if (resAdj.rowCount === 0) {
          throw new ValidationError({
            invalidParams: [
              {
                name: 'documento_adjunto_id',
                reason: 'El adjunto probatorio indicado no existe en sigd_doc.documento_adjunto.',
              },
            ],
          });
        }
      }

      // Nunca dar por conforme BIBLIOTECA (fuente no integrada) sin adjunto institucional real en BD
      if (depNorm === 'BIBLIOTECA' && dto.estado_verificacion === 'CONFORME' && !dto.documento_adjunto_id) {
        throw new AppError({
          status: 422,
          code: 'FUENTE_BIBLIOTECA_NO_INTEGRADA',
          message:
            'El módulo de Biblioteca no está integrado en SIGD. No se puede declarar conformidad de Biblioteca sin un documento probatorio institucional adjunto en base de datos.',
        });
      }

      // Validación final en Dirección requiere que todas las previas sean CONFORME
      if (depNorm === 'VALIDACION_FINAL_DIRECCION' && dto.estado_verificacion === 'CONFORME') {
        const faltanPrevias = resVerif.rows.filter(
          (r) => r.codigo_dependencia !== 'VALIDACION_FINAL_DIRECCION' && r.estado_verificacion !== 'CONFORME',
        );
        if (faltanPrevias.length > 0) {
          throw new AppError({
            status: 422,
            code: 'VERIFICACIONES_PREVIAS_INCOMPLETAS',
            message: `Dirección no puede validar conformidad final mientras existan dependencias pendientes o no integradas: ${faltanPrevias.map((f) => `${f.nombre_dependencia} (${f.estado_verificacion})`).join(', ')}.`,
          });
        }
      }

      await cliente.query(
        `UPDATE sigd_doc.constancia_verificacion_area
            SET estado_verificacion = $2,
                resultado_detalle = $3,
                evidencia_tipo = $4,
                evidencia_referencia = $5,
                documento_adjunto_id = $6::uuid,
                responsable_usuario_id = $7::uuid,
                responsable_nombre = $8,
                verificado_en = now(),
                actualizado_en = now()
          WHERE verificacion_id = $1::uuid`,
        [
          filaObjetivo.verificacion_id,
          dto.estado_verificacion,
          dto.resultado_detalle.trim(),
          dto.evidencia_tipo.trim(),
          dto.evidencia_referencia.trim(),
          dto.documento_adjunto_id ?? null,
          actor.idUsuario,
          actor.nombreCompleto,
        ],
      );

      const estadoVerifMapa = new Map(resVerif.rows.map((r) => [r.codigo_dependencia, r.estado_verificacion]));
      estadoVerifMapa.set(depNorm, dto.estado_verificacion);

      const previasNoConformes = resVerif.rows.filter(
        (r) =>
          r.codigo_dependencia !== 'VALIDACION_FINAL_DIRECCION' &&
          estadoVerifMapa.get(r.codigo_dependencia) !== 'CONFORME',
      );
      const validacionFinal = estadoVerifMapa.get('VALIDACION_FINAL_DIRECCION');

      let nuevoEstadoConstancia: EstadoConstancia = det.estado_constancia;
      if (previasNoConformes.length > 0) {
        nuevoEstadoConstancia = 'VERIFICACION_INCOMPLETA';
      } else if (validacionFinal === 'CONFORME') {
        nuevoEstadoConstancia = 'PENDIENTE_AUTORIZACION';
      } else {
        nuevoEstadoConstancia = 'VERIFICACION_COMPLETA';
      }

      const motivoBloqueo =
        previasNoConformes.length > 0
          ? `Verificación incompleta (${previasNoConformes.map((p) => `${p.nombre_dependencia}: ${estadoVerifMapa.get(p.codigo_dependencia)}`).join('; ')}).`
          : 'Verificaciones por área registradas; emisión oficial sigue bloqueada por falta de homologación de formato y firma oficial.';

      // Sincronizar documento_interno.estado manteniendo PENDIENTE_REVISION (NUNCA correlativo!)
      await cliente.query(
        `UPDATE sigd_doc.documento_interno
            SET estado = 'PENDIENTE_REVISION',
                actualizado_en = now()
          WHERE documento_interno_id = $1::uuid`,
        [documentoId],
      );

      await cliente.query(
        `UPDATE sigd_doc.constancia_institucional_detalle
            SET estado_constancia = $2,
                motivo_bloqueo_emision = $3,
                actualizado_por = $4::uuid,
                actualizado_en = now()
          WHERE documento_interno_id = $1::uuid`,
        [documentoId, nuevoEstadoConstancia, motivoBloqueo, actor.idUsuario],
      );

      const areaActor = Array.from(unidadesActor)[0] ?? doc.area_emisora_id;
      await cliente.query(
        `INSERT INTO sigd_doc.constancia_institucional_historial (
           documento_interno_id, version_documental, tipo_evento,
           estado_anterior, estado_posterior, actor_usuario_id, area_actor_id, sha256_pdf, snapshot_datos, detalle
         ) VALUES ($1::uuid, $2, 'VERIFICACION_AREA_REGISTRADA', $3, $4, $5::uuid, $6::uuid, $7, $8::jsonb, $9)`,
        [
          documentoId,
          det.version_documental,
          det.estado_constancia,
          nuevoEstadoConstancia,
          actor.idUsuario,
          areaActor,
          doc.sha256_preliminar,
          JSON.stringify({
            codigo_dependencia: depNorm,
            estado_verificacion: dto.estado_verificacion,
            evidencia_tipo: dto.evidencia_tipo,
            evidencia_referencia: dto.evidencia_referencia,
          }),
          `[${depNorm}] registrado como ${dto.estado_verificacion} por ${actor.nombreCompleto}.`,
        ],
      );

      await cliente.query('COMMIT');
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      cliente.release();
    }

    return await this.obtenerDetalleYHistorial(pool, actor, documentoId);
  }

  public async solicitarAutorizacion(
    pool: Pool,
    actor: ActorDocuCore,
    documentoId: string,
    rawBody: unknown,
  ): Promise<{ detalle: ConstanciaDetalleDto | null; historial: ConstanciaHistorialItemDto[] }> {
    this.exigirNoAutoPrivilegio(rawBody);
    this.exigirActorInstitucionalNoAuditor(actor);
    await this.verificarEntornoLaboratorioStrict(pool);

    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      const [k1, k2] = lockKeyConstancia(documentoId);
      await cliente.query('SELECT pg_advisory_xact_lock($1, $2)', [k1, k2]);

      const { doc, det } = await this.cargarYValidarAccesoLectura(cliente, actor, documentoId);
      if (doc.creado_por === actor.idUsuario && actor.roles.includes('DIRECTOR')) {
        throw new ForbiddenError({
          code: 'AUTO_APROBACION_PROHIBIDA',
          detail: 'El autor del borrador no puede autoaprobar ni autorizar su propia constancia.',
        });
      }

      const verifRes = await cliente.query<{
        codigo_dependencia: string;
        nombre_dependencia: string;
        estado_verificacion: EstadoVerificacionArea;
      }>(
        `SELECT codigo_dependencia, nombre_dependencia, estado_verificacion
           FROM sigd_doc.constancia_verificacion_area
          WHERE documento_interno_id = $1::uuid`,
        [documentoId],
      );

      const faltantes = verifRes.rows.filter(
        (r) =>
          r.codigo_dependencia !== 'VALIDACION_FINAL_DIRECCION' &&
          r.estado_verificacion !== 'CONFORME',
      );
      if (faltantes.length > 0) {
        throw new AppError({
          status: 422,
          code: 'VERIFICACION_INCOMPLETA_BLOQUEADA',
          message: `No puede pasar a PENDIENTE_AUTORIZACION mientras existan dependencias sin conformidad comprobada: ${faltantes.map((f) => `${f.nombre_dependencia} (${f.estado_verificacion})`).join(', ')}.`,
        });
      }

      await cliente.query(
        `UPDATE sigd_doc.constancia_institucional_detalle
            SET estado_constancia = 'PENDIENTE_AUTORIZACION',
                actualizado_por = $2::uuid,
                actualizado_en = now()
          WHERE documento_interno_id = $1::uuid`,
        [documentoId, actor.idUsuario],
      );

      const areaActor = Array.from(await obtenerUnidadesVigentesActor(cliente, actor))[0] ?? doc.area_emisora_id;
      await cliente.query(
        `INSERT INTO sigd_doc.constancia_institucional_historial (
           documento_interno_id, version_documental, tipo_evento,
           estado_anterior, estado_posterior, actor_usuario_id, area_actor_id, sha256_pdf, detalle
         ) VALUES ($1::uuid, $2, 'ENVIADA_A_AUTORIZACION', $3, 'PENDIENTE_AUTORIZACION', $4::uuid, $5::uuid, $6, $7)`,
        [
          documentoId,
          det.version_documental,
          det.estado_constancia,
          actor.idUsuario,
          areaActor,
          doc.sha256_preliminar,
          'Constancia remitida a bandeja de autorización (emisión oficial sigue bloqueada hasta homologación).',
        ],
      );

      await cliente.query('COMMIT');
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      cliente.release();
    }

    return await this.obtenerDetalleYHistorial(pool, actor, documentoId);
  }

  /**
   * Bloquea determinísticamente la firma/emisión oficial de Constancias cuando faltan verificaciones,
   * evidencias, integración de fuentes o aprobación oficial institucional (Bloque 5B-2).
   * Registra la tentativa bloqueada sin consumir correlativos ni alterar el expediente.
   */
  public async intentarEmisionOficialBloqueada(
    db: Pool | PoolClient,
    actor: ActorDocuCore,
    documentoId: string,
    accionIntentada: 'PREPARAR_FIRMA' | 'EMITIR_OFICIAL',
    rawBody?: unknown,
  ): Promise<never> {
    this.exigirNoAutoPrivilegio(rawBody ?? {});
    this.exigirActorInstitucionalNoAuditor(actor);

    const { doc, det } = await this.cargarYValidarAccesoLectura(db, actor, documentoId);
    if (doc.creado_por === actor.idUsuario && !actor.esMockUnitarioSinBd) {
      // Verificamos primero si intenta autoaprobarse (aunque además esté bloqueada por política oficial)
      const esAutoAprobacion =
        det.estado_constancia === 'VERIFICACION_COMPLETA' ||
        det.estado_constancia === 'PENDIENTE_AUTORIZACION';
      if (esAutoAprobacion) {
        throw new ForbiddenError({
          code: 'AUTO_APROBACION_PROHIBIDA',
          detail: 'Separación de funciones: el creador del borrador de constancia no puede autoaprobarse ni emitir el documento.',
        });
      }
    }

    const { detalle } = await this.obtenerDetalleYHistorial(db, actor, documentoId);
    const motivos = detalle?.motivos_bloqueo ?? [
      'La emisión oficial de Constancias Institucionales se encuentra bloqueada en Bloque 5B-2.',
    ];

    throw new AppError({
      status: 422,
      code: 'EMISION_CONSTANCIA_BLOQUEADA',
      message: `No se puede ejecutar ${accionIntentada} sobre la Constancia Institucional: ${motivos.join(' ')}`,
      detail: JSON.stringify({
        estado_constancia: det.estado_constancia,
        motivos_bloqueo: motivos,
        dependencias_pendientes: detalle?.dependencias_pendientes ?? [],
        fuentes_faltantes: detalle?.fuentes_faltantes ?? [],
      }),
    });
  }
}
