
function anioDeRecepcion(now: Date): number {
  return now.getFullYear();
}

function redactarMensajeLegal(horario: ResultadoHorarioCorte): string {
  if (!horario.requiereProyeccion) {
    return 'Recepción efectuada dentro del horario hábil institucional (Art. 138 LPAG).';
  }
  return (
    'Recepción fuera del horario de atención institucional o en día inhábil. Conforme al ' +
    'Art. 138 de la LPAG, el cómputo de plazos y la fecha legal de radicación inician el ' +
    'primer día hábil siguiente a las 08:00 horas.'
  );
}

import crypto from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { CutService } from './cut.service.js';
import { crearProveedorFeriados } from './radicacionVirtual.service.js';
import { calcularHorarioCorte, type ResultadoHorarioCorte } from './horarioCorte.util.js';
import { resolverTiposDocumentalesIngreso } from '../docucore/clasificacionDocumental.util.js';

import { DocumentoStorageService } from '../../core/storage/documento-storage.service.js';
import {
  TupaRequisitosService,
  type EstadoHomologacionCatalogoTupa,
} from './tupaRequisitos.service.js';
import { TesoreriaRepository } from '../tesoreria/tesoreria.repository.js';
import { calcularVencimientoOrdenPago } from '../tesoreria/tesoreria.service.js';
import { ValidationError, NotFoundError, ConflictError } from '../../shared/domain/errors/index.js';
import type { MesaPartesDigitalInput } from './tramites.schemas.js';
import { TupaVersionRepository } from './tupaVersion.repository.js';
import { WorkflowService } from '../rutadoc/workflow.service.js';
import { inicializarFlujoCertificadoSiAplica } from '../rutadoc/flujoCertificado.service.js';
import { EntregaExternaService, type ModalidadEntrega } from './entregaExterna.service.js';
import { requiereProgramaEstudiosTupa } from './programaEstudiosTupa.helper.js';
import { insertarEvento } from '../../audit/evento-outbox.repository.js';
import { generarFutOficialPdf } from './futPdf.helper.js';
import { construirUrlConsultaPublica } from '../../shared/urlPublica.js';
import { registrarPdfOrdenPagoAdjunto } from '../tesoreria/ordenPagoPdf.helper.js';

function limpiarEtiquetaLab(valor?: string | null): string {
  return String(valor ?? '')
    .replace(/\[LABORATORIO\]/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatearResponsableFormal(
  nombre?: string | null,
  cargo?: string | null,
  areaNombre?: string | null,
): string {
  const nombreLimpio = limpiarEtiquetaLab(nombre);
  const cargoLimpio = limpiarEtiquetaLab(cargo);
  if (nombreLimpio && cargoLimpio) {
    if (nombreLimpio.toLowerCase() === cargoLimpio.toLowerCase()) {
      return nombreLimpio;
    }
    return `${nombreLimpio} (${cargoLimpio})`;
  }
  if (nombreLimpio) return nombreLimpio;
  if (cargoLimpio) return cargoLimpio;
  return areaNombre ? `Jefatura de ${areaNombre}` : 'Especialista Responsable';
}

export interface ResultadoMesaPartesDigital {
  expedienteId: string;
  cut: string;
  anioFiscal: number;
  fechaEnvioReal: string;
  fechaRadicacionLegal: string;
  diferidoPorCorte: boolean;
  totalFolios: number;
  registroVersionId: string;
  modalidadEntrega: ModalidadEntrega;
  correoVerificado: boolean;
  trackingUrl: string;
  cargoDigital: {
    codigo: string;
    qrContenido: string;
    totalFolios: number;
  };
  ordenPago?: {
    ordenPagoId: string;
    codigoPago: string;
    monto: number;
    concepto: string;
    fechaVencimiento: string;
  };
  programaEstudiosId?: string | null;
  codigoPrograma?: string | null;
  nombrePrograma?: string | null;
  areaDestinoNombre?: string | null;
  areaResponsableNombre?: string | null;
  responsableTramite?: string | null;
  estadoHomologacionRequisitos?: EstadoHomologacionCatalogoTupa;
  advertenciasRequisitos?: string[];
  mensajeLegal: string;
}

export class MesaPartesDigitalService {
  private readonly cutService: CutService;
  private readonly tesoreriaRepository = new TesoreriaRepository();
  private readonly tupaVersionRepository: TupaVersionRepository;
  private readonly tupaRequisitosService: TupaRequisitosService;
  private readonly documentoStorageService: DocumentoStorageService;
  private readonly workflowService: WorkflowService;
  private readonly entregaExternaService: EntregaExternaService;
  private readonly obtenerFeriados: () => Promise<string[]>;

  constructor(
    private readonly pool: Pool,
    obtenerFeriados?: () => Promise<string[]>,
    entregaExternaService?: EntregaExternaService,
  ) {
    this.cutService = new CutService(pool);
    this.tupaVersionRepository = new TupaVersionRepository(pool);
    this.tupaRequisitosService = new TupaRequisitosService(pool);
    this.documentoStorageService = new DocumentoStorageService();
    this.workflowService = new WorkflowService(pool);
    this.entregaExternaService = entregaExternaService ?? new EntregaExternaService(pool);
    this.obtenerFeriados = obtenerFeriados ?? crearProveedorFeriados(pool);
  }

  async radicarDigital(
    datos: MesaPartesDigitalInput,
    now: Date = new Date(),
    clienteParam?: PoolClient,
    idUsuarioCreador?: string | null,
    personaAutenticadaId?: string | null,
  ): Promise<ResultadoMesaPartesDigital> {
    const cliente = clienteParam ?? await this.pool.connect();
    const esTransaccionPropia = !clienteParam;
    let transaccionAbierta = false;
    const objetosSubidosMinIO: string[] = [];

    try {
      if (esTransaccionPropia) {
        await cliente.query('BEGIN');
        transaccionAbierta = true;
      }

      // 1. Validar versión TUPA, vigencia, estado y que genera expediente
      const elegibilidad = await this.tupaVersionRepository.validarElegibilidadRadicacion(datos.registroVersionId, now, cliente);
      const areaDestinoId = elegibilidad.unidadReceptoraId || 'a0000000-0000-0000-0000-000000000002';

      // 1.1 Validar y resolver programa de estudios según metadatos TUPA del procedimiento
      let programaEstudiosId: string | null = null;
      let codigoPrograma: string | null = null;
      let nombrePrograma: string | null = null;

      const requierePrograma = requiereProgramaEstudiosTupa({
        codigoRef: elegibilidad.codigoRef,
        categoria: elegibilidad.categoria,
        tipoFormulario: elegibilidad.tipoFormulario,
        denominacion: elegibilidad.denominacion,
        unidadResponsableCodigo: elegibilidad.unidadResponsableCodigo,
        generaExpediente: elegibilidad.generaExpediente,
      });

      const programaInput = (datos.programaEstudioId || datos.programaEstudios || '').trim();

      if (requierePrograma) {
        const tablaProgCheck = await cliente.query<{ existe: boolean }>(
          `SELECT (to_regclass('sigd_org.programa_estudio') IS NOT NULL) AS existe`
        );
        const existeTablaPrograma = tablaProgCheck.rows[0]?.existe === true;

        if (existeTablaPrograma) {
          if (programaInput) {
            const progRes = await cliente.query<{
              programa_id: string;
              codigo: string;
              nombre_oficial: string;
              estado: string;
            }>(
              `SELECT programa_id::text, codigo, nombre_oficial, estado
                 FROM sigd_org.programa_estudio
                WHERE (
                  ($1 ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND programa_id = $1::uuid)
                  OR UPPER(codigo) = UPPER($1)
                  OR UPPER(nombre_oficial) = UPPER($1)
                  OR UPPER(nombre_corto) = UPPER($1)
                )
                LIMIT 1`,
              [programaInput],
            );

            const progFila = progRes.rows[0];
            if (!progFila) {
              throw new ValidationError({
                message: 'El programa de estudios seleccionado no existe.',
                invalidParams: [
                  {
                    name: 'programaEstudioId',
                    reason: 'El programa de estudios seleccionado no existe en el catálogo oficial.',
                  },
                ],
              });
            }

            if (progFila.estado !== 'VIGENTE') {
              throw new ValidationError({
                message: 'El programa de estudios seleccionado no se encuentra vigente.',
                invalidParams: [
                  {
                    name: 'programaEstudioId',
                    reason: 'El programa de estudios seleccionado no se encuentra vigente.',
                  },
                ],
              });
            }

            programaEstudiosId = progFila.programa_id;
            codigoPrograma = progFila.codigo;
            nombrePrograma = progFila.nombre_oficial;
          } else {
            const countProg = await cliente.query<{ total: string }>(
              `SELECT count(*)::text AS total FROM sigd_org.programa_estudio WHERE estado = 'VIGENTE'`
            );
            if (Number(countProg.rows[0]?.total || 0) > 0) {
              throw new ValidationError({
                message: 'Debe seleccionar el programa de estudios correspondiente para este procedimiento académico.',
                invalidParams: [
                  {
                    name: 'programaEstudioId',
                    reason: 'Debe seleccionar el programa de estudios correspondiente para este procedimiento académico.',
                  },
                ],
              });
            }
          }
        }
      }

      // 1.2 Validar requisitos documentales obligatorios según TUPA (permite 0 archivos cuando no existen obligatorios homologados)
      const validacionRequisitos = await this.tupaRequisitosService.validarRequisitosObligatorios(
        datos.registroVersionId,
        (datos.documentos ?? []).map((d) => ({
          idRequisito: d.idRequisito,
          nombreArchivo: d.nombreArchivo,
        })),
        cliente,
        {
          datosContexto: {
            tipoPersona: datos.tipoPersona,
            ...(codigoPrograma ? { programaEstudios: codigoPrograma } : {}),
          },
        },
      );

      // 2. Resolver persona en sigd_auth.persona (Reutilizar o Crear sin cuenta)
      const personaExistente = await cliente.query<{ id_persona: string }>(
        `SELECT id_persona::text AS id_persona
           FROM sigd_auth.persona
          WHERE tipo = $1 AND id_documento = $2
          LIMIT 1`,
        [datos.tipoPersona, datos.numeroDocumento],
      );

      let personaId: string;
      let nombreRemitente: string;

      if (personaAutenticadaId) {
        personaId = personaAutenticadaId;
        if (datos.tipoPersona === 'NATURAL') {
          const apellidos = [datos.apellidoPaterno, datos.apellidoMaterno].filter(Boolean).join(' ');
          const nombreCompleto = [datos.nombres, apellidos].filter(Boolean).join(' ');
          nombreRemitente = nombreCompleto || datos.numeroDocumento;
          await cliente.query(
            `UPDATE sigd_auth.persona_natural
                SET correo = COALESCE($2, correo),
                    telefono = COALESCE($3, telefono)
              WHERE id_persona = $1::uuid`,
            [personaId, datos.correo?.trim() || null, datos.celular || null],
          );
        } else {
          nombreRemitente = datos.razonSocial || datos.numeroDocumento;
        }
        if (datos.direccion || datos.ubigeoDistrito) {
          await cliente.query(
            `UPDATE sigd_auth.persona
                SET direccion = COALESCE($2, direccion),
                    ubigeo_distrito = COALESCE($3, ubigeo_distrito)
              WHERE id_persona = $1::uuid`,
            [personaId, datos.direccion || null, datos.ubigeoDistrito || null],
          );
        }
      } else if (personaExistente.rows[0]) {
        personaId = personaExistente.rows[0].id_persona;
        // Actualizar dirección si se provee
        if (datos.direccion || datos.ubigeoDistrito) {
          await cliente.query(
            `UPDATE sigd_auth.persona
                SET direccion = COALESCE($2, direccion),
                    ubigeo_distrito = COALESCE($3, ubigeo_distrito)
              WHERE id_persona = $1::uuid`,
            [personaId, datos.direccion || null, datos.ubigeoDistrito || null],
          );
        }

        if (datos.tipoPersona === 'NATURAL') {
          const apellidos = [datos.apellidoPaterno, datos.apellidoMaterno].filter(Boolean).join(' ');
          const nombreCompleto = [datos.nombres, apellidos].filter(Boolean).join(' ');
          nombreRemitente = nombreCompleto || datos.numeroDocumento;

          const exNatural = await cliente.query<{ id_persona: string }>(
            `SELECT id_persona::text FROM sigd_auth.persona_natural WHERE id_persona = $1::uuid LIMIT 1`,
            [personaId],
          );
          if (exNatural.rows[0]) {
            await cliente.query(
              `UPDATE sigd_auth.persona_natural
                  SET correo = COALESCE($2, correo),
                      telefono = COALESCE($3, telefono)
                WHERE id_persona = $1::uuid`,
              [personaId, datos.correo?.trim() || null, datos.celular || null],
            );
          } else {
            await cliente.query(
              `INSERT INTO sigd_auth.persona_natural (id_persona, nombres, apellidos, nombre_completo, correo, telefono)
               VALUES ($1::uuid, $2, $3, $4, $5, $6)`,
              [personaId, datos.nombres || '', apellidos || '', nombreRemitente, datos.correo?.trim() || null, datos.celular || null],
            );
          }
        } else {
          nombreRemitente = datos.razonSocial || datos.numeroDocumento;
          const exJuridica = await cliente.query<{ id_persona: string }>(
            `SELECT id_persona::text FROM sigd_auth.persona_juridica WHERE id_persona = $1::uuid LIMIT 1`,
            [personaId],
          );
          if (exJuridica.rows[0]) {
            await cliente.query(
              `UPDATE sigd_auth.persona_juridica
                  SET razon_social = COALESCE($2, razon_social),
                      representante_legal = COALESCE($3, representante_legal),
                      direccion = COALESCE($4, direccion)
                WHERE id_persona = $1::uuid`,
              [personaId, datos.razonSocial || null, datos.representanteLegal || null, datos.direccion || null],
            );
          } else {
            await cliente.query(
              `INSERT INTO sigd_auth.persona_juridica (id_persona, razon_social, representante_legal, direccion)
               VALUES ($1::uuid, $2, $3, $4)`,
              [personaId, datos.razonSocial || '', datos.representanteLegal || '', datos.direccion || null],
            );
          }
        }
      } else {
        // Crear persona nueva en el padrón
        const nuevaPers = await cliente.query<{ id_persona: string }>(
          `INSERT INTO sigd_auth.persona (tipo, id_documento, direccion, ubigeo_distrito)
           VALUES ($1, $2, $3, $4)
           RETURNING id_persona::text AS id_persona`,
          [datos.tipoPersona, datos.numeroDocumento, datos.direccion || null, datos.ubigeoDistrito || null],
        );
        personaId = nuevaPers.rows[0].id_persona;

        if (datos.tipoPersona === 'NATURAL') {
          const apellidos = [datos.apellidoPaterno, datos.apellidoMaterno].filter(Boolean).join(' ');
          const nombreCompleto = [datos.nombres, apellidos].filter(Boolean).join(' ');
          nombreRemitente = nombreCompleto || datos.numeroDocumento;

          await cliente.query(
            `INSERT INTO sigd_auth.persona_natural (id_persona, nombres, apellidos, nombre_completo, correo, telefono)
             VALUES ($1::uuid, $2, $3, $4, $5, $6)`,
            [personaId, datos.nombres || '', apellidos || '', nombreRemitente, datos.correo?.trim() || null, datos.celular || null],
          );
        } else {
          nombreRemitente = datos.razonSocial || datos.numeroDocumento;
          await cliente.query(
            `INSERT INTO sigd_auth.persona_juridica (id_persona, razon_social, representante_legal, direccion)
             VALUES ($1::uuid, $2, $3, $4)`,
            [personaId, datos.razonSocial || '', datos.representanteLegal || '', datos.direccion || null],
          );
        }
      }

      // 3. Resolver tipos documentales semánticos vigentes (evitando seleccionar ACTA por orden alfabético)
      const tiposResueltos = await resolverTiposDocumentalesIngreso(cliente, [
        'FUT_SOLICITUD',
        'ANEXO',
        'CARGO_RECEPCION',
      ]);
      const tipoDocumentalId = tiposResueltos.get('FUT_SOLICITUD') ?? null;
      if (!tipoDocumentalId) {
        throw new ValidationError({
          invalidParams: [{ name: 'tipoDocumentalId', reason: 'No existe un tipo documental vigente configurado.' }],
        });
      }
      const tipoDocumentalAnexoId = tiposResueltos.get('ANEXO') ?? tipoDocumentalId;
      const tipoDocumentalCargoId = tiposResueltos.get('CARGO_RECEPCION') ?? tipoDocumentalId;

      // 4. CUT y Horario de recepción
      const feriados = await this.obtenerFeriados();
      const horario = calcularHorarioCorte(now, feriados);
      const anio = anioDeRecepcion(now);
      const { cut } = await this.cutService.generar(anio, cliente);

      // 5. Insertar Expediente formal (id_usuario_creador vinculado si hay sesión autenticada, NULL si es público)
      const creadorSql = idUsuarioCreador ? `$7::uuid` : `NULL`;
      const paramsExp: any[] = [
        cut,
        /^[0-9]{8}$/.test(datos.numeroDocumento) ? datos.numeroDocumento : null,
        tipoDocumentalId,
        personaId,
        areaDestinoId,
        horario.radicacionLegal,
      ];
      if (idUsuarioCreador) {
        paramsExp.push(idUsuarioCreador);
      }

      const colProgCheck = await cliente.query<{ tiene: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'sigd_tra' AND table_name = 'expediente' AND column_name = 'programa_estudios_id'
         ) AS tiene`
      );
      const tieneColumnaProg = colProgCheck.rows[0]?.tiene === true;

      let expInsert;
      if (tieneColumnaProg) {
        const paramIndex = paramsExp.length + 1;
        paramsExp.push(programaEstudiosId);
        expInsert = await cliente.query<{ expediente_id: string }>(
          `INSERT INTO sigd_tra.expediente (
             codigo_expediente, numero, dni_solicitante, tipo_documental_id,
             solicitante_id, area_destino_id, estado, fecha_radicacion, id_usuario_creador,
             programa_estudios_id
           ) VALUES (
             $1, $1, $2, $3::uuid, $4::uuid, $5::uuid, 'REGISTRADO', $6, ${creadorSql}, $${paramIndex}::uuid
           ) RETURNING expediente_id`,
          paramsExp,
        );
      } else {
        expInsert = await cliente.query<{ expediente_id: string }>(
          `INSERT INTO sigd_tra.expediente (
             codigo_expediente, numero, dni_solicitante, tipo_documental_id,
             solicitante_id, area_destino_id, estado, fecha_radicacion, id_usuario_creador
           ) VALUES (
             $1, $1, $2, $3::uuid, $4::uuid, $5::uuid, 'REGISTRADO', $6, ${creadorSql}
           ) RETURNING expediente_id`,
          paramsExp,
        );
      }
      const expedienteId = expInsert.rows[0].expediente_id;

      // 6. Trámite, Asiento de Registro (canal MESA_PARTES_DIGITAL) y Vínculo TUPA
      await cliente.query(
        `INSERT INTO sigd_tra.tramite (expediente_id, asunto, estado) VALUES ($1::uuid, $2, 'REGISTRADO')`,
        [expedienteId, datos.asunto],
      );

      await cliente.query(
        `INSERT INTO sigd_tra.asiento_registro (expediente_id, fecha_ingreso, canal_ingreso, asunto, remitente_id)
         VALUES ($1::uuid, $2, 'MESA_VIRTUAL', $3, $4::uuid)`,
        [expedienteId, horario.envioReal, datos.asunto, personaId],
      );

      await this.tupaVersionRepository.crearVinculoConSnapshot(
        expedienteId,
        datos.registroVersionId,
        programaEstudiosId
          ? {
              fuente_datos: {
                programaEstudiosId,
                codigoPrograma,
                nombrePrograma,
              },
            }
          : {},
        cliente,
      );

      await this.workflowService.vincularInstanciaExpediente(
        expedienteId,
        datos.registroVersionId,
        cliente,
      );

      await inicializarFlujoCertificadoSiAplica(cliente, {
        expedienteId,
        registroVersionId: datos.registroVersionId,
        canalEntrega:
          datos.modalidadEntrega === 'RECOJO_PRESENCIAL' ||
          (datos as { modalidadEntrega?: string }).modalidadEntrega === 'FISICA_PRESENCIAL' ||
          (datos as { modalidadEntrega?: string }).modalidadEntrega === 'PRESENCIAL'
            ? 'PRESENCIAL'
            : 'DIGITAL',
        usuarioId: idUsuarioCreador ?? null,
      });

      // 7. Procesar y foliar documentos PDF presentados
      let totalPaginasFoliadas = 0;
      const anexosOutbox: Array<{ bucket: string; key: string; sha256: string; filename: string }> = [];
      const anexosFut: Array<{ descripcion: string; folios: number; folioInicio: number; folioFin: number }> = [];
      for (const doc of datos.documentos) {
        let buffer: Buffer;
        if (doc.base64Content) {
          const limpio = doc.base64Content.replace(/^data:[^;]+;base64,/, '');
          buffer = Buffer.from(limpio, 'base64');
        } else {
          // Si no envía base64Content (ej. test o mock), generar un PDF representativo mínimo
          buffer = await this.generarPdfFallback(doc.nombreArchivo, cut);
        }

        const numPaginas = await this.documentoStorageService.obtenerCantidadPaginasPdf(buffer);
        totalPaginasFoliadas += numPaginas;

        const s3KeyDoc = this.documentoStorageService.generarKeyPresentado(expedienteId);

        const verificado = await this.documentoStorageService.subirDocumentoPdf({
          s3Key: s3KeyDoc,
          buffer,
          bucket: this.documentoStorageService.canonicalBucket,
        });
        objetosSubidosMinIO.push(s3KeyDoc);

        const docAdjuntoRes = await cliente.query<{ documento_adjunto_id: string }>(
          `INSERT INTO sigd_doc.documento_adjunto (
             documento_adjunto_id,
             expediente_tra_id,
             tipo_documental_id,
             nombre_archivo,
             s3_bucket,
             s3_key,
             sha256,
             tamano_bytes,
             mime_type,
             magic_bytes,
             subido_por,
             id_requisito,
             creado_en
           ) VALUES (
             gen_random_uuid(),
             $1::uuid,
             $2::uuid,
             $3,
             $4,
             $5,
             $6,
             $7,
             'application/pdf',
             $8,
             $9::uuid,
             $10::uuid,
             $11
           ) RETURNING documento_adjunto_id;`,
          [
            expedienteId,
            doc.idRequisito || !/^fut|solicitud/i.test(doc.nombreArchivo)
              ? tipoDocumentalAnexoId
              : tipoDocumentalId,
            doc.nombreArchivo,
            verificado.s3Bucket,
            verificado.s3Key,
            verificado.sha256,
            verificado.tamanoBytes,
            verificado.magicBytes,
            personaId,
            doc.idRequisito || null,
            horario.radicacionLegal,
          ],
        );

        const idDocAdjunto = docAdjuntoRes.rows[0].documento_adjunto_id;

        if (doc.idRequisito) {
          await this.tupaRequisitosService.registrarEvidencia(
            {
              expedienteId,
              idRequisito: doc.idRequisito,
              tipoEvidencia: 'DOCUMENTO',
              documentoAdjuntoId: idDocAdjunto,
              idPersona: personaId,
              idUsuario: null,
              canal: 'VIRTUAL',
              estadoValidacion: 'PRESENTADO',
            },
            cliente,
          );
        }

        // Foliación continua
        const maxFolioRes = await cliente.query<{ max_folio: number | null }>(
          `SELECT MAX(folio_fin) AS max_folio FROM sigd_tra.expediente_documento_folio WHERE expediente_id = $1::uuid;`,
          [expedienteId],
        );
        const maxFolio = maxFolioRes.rows[0]?.max_folio ?? 0;
        const folioInicio = maxFolio + 1;
        const folioFin = folioInicio + numPaginas - 1;

        await cliente.query(
          `INSERT INTO sigd_tra.expediente_documento_folio (
             id_folio, expediente_id, id_documento, folio_inicio, folio_fin, asignado_por, creado_en
           ) VALUES (
             gen_random_uuid(), $1::uuid, $2::uuid, $3, $4, $5::uuid, $6
           );`,
          [expedienteId, idDocAdjunto, folioInicio, folioFin, personaId, horario.radicacionLegal],
        );

        anexosOutbox.push({
          bucket: verificado.s3Bucket,
          key: verificado.s3Key,
          sha256: verificado.sha256,
          filename: doc.nombreArchivo,
        });
        anexosFut.push({
          descripcion: doc.nombreArchivo,
          folios: numPaginas,
          folioInicio,
          folioFin,
        });
      }

      // 8. Tasa TUPA / Orden de Pago si el procedimiento tiene costo
      let ordenPagoInfo: ResultadoMesaPartesDigital['ordenPago'];
      const contextoPago = await this.tesoreriaRepository.obtenerContextoExpedienteParaPago(cliente, expedienteId);
      if (contextoPago && contextoPago.costoOficial > 0) {
        const codigoPago = await this.tesoreriaRepository.obtenerSiguienteCodigoPago(cliente, now.getFullYear());
        const vencimiento = calcularVencimientoOrdenPago(now);
        const orden = await this.tesoreriaRepository.insertarOrdenPago(cliente, {
          codigoPago,
          expedienteId,
          registroVersionId: contextoPago.registroVersionId,
          solicitanteId: personaId,
          concepto: contextoPago.concepto,
          codigoTupa: contextoPago.codigoTupa,
          monto: contextoPago.costoOficial,
          moneda: 'PEN',
          fechaVencimiento: vencimiento,
        });

        await cliente.query(
          `UPDATE sigd_tra.expediente SET estado = 'PENDIENTE_PAGO' WHERE expediente_id = $1::uuid;`,
          [expedienteId],
        );

        ordenPagoInfo = {
          ordenPagoId: orden.orden_pago_id,
          codigoPago,
          monto: contextoPago.costoOficial,
          concepto: contextoPago.concepto,
          fechaVencimiento: vencimiento.toISOString(),
        };

        const ordenPdf = await registrarPdfOrdenPagoAdjunto(cliente, this.documentoStorageService, {
          expedienteId,
          cut,
          codigoPago,
          estado: 'PENDIENTE',
          monto: contextoPago.costoOficial,
          moneda: 'PEN',
          concepto: contextoPago.concepto,
          codigoTupa: contextoPago.codigoTupa,
          tipoOrden: 'PRINCIPAL',
          fechaEmision: horario.radicacionLegal,
          fechaVencimiento: vencimiento,
          solicitanteNombre: nombreRemitente,
          solicitanteDocumento: datos.numeroDocumento,
          solicitanteTipoDoc: datos.tipoDocumento,
          subidoPor: personaId,
          urlConsulta: construirUrlConsultaPublica(cut),
        });
        if (ordenPdf) {
          objetosSubidosMinIO.push(ordenPdf.s3Key);
        }

        const reqFinanciero = await cliente.query<{ id_requisito: string }>(
          `SELECT id_requisito FROM sigd_doc.tupa_requisito_documental
            WHERE (id_procedimiento = $1::uuid OR registro_version_id = $1::uuid)
              AND tipo_requisito = 'FINANCIERO'
              AND activo = true
            LIMIT 1`,
          [datos.registroVersionId],
        );
        if (reqFinanciero.rows[0]) {
          await this.tupaRequisitosService.registrarEvidencia(
            {
              expedienteId,
              idRequisito: reqFinanciero.rows[0].id_requisito,
              tipoEvidencia: 'PAGO',
              ordenPagoId: orden.orden_pago_id,
              idPersona: personaId,
              idUsuario: null,
              canal: 'VIRTUAL',
              estadoValidacion: 'PENDIENTE',
            },
            cliente,
          );
        }
      }

      // 9. Generar y almacenar Cargo Digital oficial + Orden de Cargo en S3 (URL QR sin DNI por Ley 29733)
      const trackingUrl = construirUrlConsultaPublica(cut);
      const codigoCargo = `CARGO-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
      const infoAreasResp = await cliente
        .query<{
          area_rec_codigo: string | null;
          area_rec_nombre: string | null;
          area_resp_codigo: string | null;
          area_resp_nombre: string | null;
          nombre_responsable: string | null;
          cargo_responsable: string | null;
        }>(
          `SELECT a_rec.codigo AS area_rec_codigo,
                  a_rec.nombre AS area_rec_nombre,
                  a_resp.codigo AS area_resp_codigo,
                  a_resp.nombre AS area_resp_nombre,
                  resp.nombre_responsable,
                  resp.cargo_responsable
             FROM sigd_doc.tupa_procedimiento p
             LEFT JOIN sigd_org.area a_rec ON a_rec.area_id = COALESCE(p.unidad_receptora_id, $2::uuid)
             LEFT JOIN sigd_org.area a_resp ON a_resp.area_id = COALESCE(p.unidad_responsable_id, p.unidad_receptora_id, $2::uuid)
             LEFT JOIN LATERAL (
               SELECT pn.nombre_completo AS nombre_responsable,
                      rol.nombre AS cargo_responsable
                 FROM sigd_org.usuario_rol ur
                 JOIN sigd_org.rol_sistema rol ON rol.rol_id = ur.rol_id
                 JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = ur.id_usuario AND cu.activo = true
                 LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
                WHERE ur.area_id = COALESCE(p.unidad_responsable_id, p.unidad_receptora_id, $2::uuid)
                  AND ur.vigente_hasta IS NULL
                ORDER BY
                  CASE rol.codigo
                    WHEN 'DIRECTOR' THEN 1
                    WHEN 'SECRETARIO' THEN 2
                    WHEN 'TESORERIA' THEN 3
                    WHEN 'ESPECIALISTA' THEN 4
                    WHEN 'MESA_PARTES' THEN 5
                    ELSE 9
                  END,
                  CASE WHEN pn.nombre_completo ILIKE '%[LABORATORIO]%' THEN 2 ELSE 1 END,
                  ur.vigente_desde ASC
                LIMIT 1
             ) resp ON TRUE
            WHERE p.registro_version_id = $1::uuid
            ORDER BY p.activo DESC, p.orden ASC
            LIMIT 1`,
          [datos.registroVersionId, areaDestinoId],
        )
        .catch(() => ({ rows: [] as Array<any> }));

      const areaDestinoFallbackRes =
        infoAreasResp.rows.length === 0
          ? await cliente
              .query<{ codigo: string; nombre: string }>(
                `SELECT codigo, nombre FROM sigd_org.area WHERE area_id = $1::uuid LIMIT 1`,
                [areaDestinoId],
              )
              .catch(() => ({ rows: [] as Array<{ codigo: string; nombre: string }> }))
          : { rows: [] as Array<{ codigo: string; nombre: string }> };

      const filaInfoArea = infoAreasResp.rows[0];
      const areaDestinoCodigo =
        filaInfoArea?.area_rec_codigo ?? areaDestinoFallbackRes.rows[0]?.codigo ?? 'MP';
      const areaDestinoNombre =
        filaInfoArea?.area_rec_nombre ??
        areaDestinoFallbackRes.rows[0]?.nombre ??
        'Mesa de Partes y Trámite Documentario';
      const areaResponsableCodigo = filaInfoArea?.area_resp_codigo ?? areaDestinoCodigo;
      const areaResponsableNombre = filaInfoArea?.area_resp_nombre ?? areaDestinoNombre;
      const responsableReceptor = formatearResponsableFormal(
        filaInfoArea?.nombre_responsable,
        filaInfoArea?.cargo_responsable,
        areaResponsableNombre,
      );
      const etiquetaModalidad =
        datos.modalidadEntrega === 'DIGITAL_EMAIL'
          ? 'Correo electrónico verificado'
          : datos.modalidadEntrega === 'RECOJO_PRESENCIAL'
            ? 'Recojo presencial con ticket'
            : 'Casilla Electrónica SIGD';

      const s3KeyCargo = this.documentoStorageService.generarKeyCargo(expedienteId);
      const futCargoNombreArchivo = `FUT_CARGO_${cut}.pdf`;
      const futCargoBuffer = await generarFutOficialPdf({
        cut,
        codigoOrdenCargo: codigoCargo,
        fechaRecepcion: horario.radicacionLegal,
        tipoPersona: datos.tipoPersona,
        tipoDocumento: datos.tipoDocumento,
        numeroDocumento: datos.numeroDocumento,
        nombreCompleto: nombreRemitente,
        apellidoPaterno: datos.apellidoPaterno ?? null,
        apellidoMaterno: datos.apellidoMaterno ?? null,
        nombres: datos.nombres ?? null,
        razonSocial: datos.razonSocial ?? null,
        representanteLegal: datos.representanteLegal ?? null,
        dniRepresentante: datos.dniRepresentante ?? null,
        correo: datos.correo || null,
        celular: datos.celular || null,
        direccion: datos.direccion || null,
        procedimientoDenominacion: contextoPago?.concepto || elegibilidad.denominacion || datos.asunto,
        codigoProcedimiento: contextoPago?.codigoTupa || elegibilidad.codigoRef || null,
        asunto: datos.asunto,
        programaEstudios: nombrePrograma || datos.programaEstudios || null,
        unidadReceptora: areaDestinoNombre,
        areaResponsable: areaResponsableNombre,
        responsableTramite: responsableReceptor,
        modalidadEntrega: etiquetaModalidad,
        urlConsulta: trackingUrl,
        estadoPago: ordenPagoInfo ? 'PENDIENTE' : 'GRATUITO',
        montoPago: ordenPagoInfo ? Number(ordenPagoInfo.monto) : 0,
        codigoOrdenPago: ordenPagoInfo?.codigoPago ?? null,
        anexos: anexosFut,
      });

      const futCargoVerificado = await this.documentoStorageService.subirDocumentoPdf({
        s3Key: s3KeyCargo,
        buffer: futCargoBuffer,
        bucket: this.documentoStorageService.canonicalBucket,
      });
      objetosSubidosMinIO.push(s3KeyCargo);

      try {
        await cliente.query('SAVEPOINT sp_fut_adjunto');
        await cliente.query(
          `INSERT INTO sigd_doc.documento_adjunto (
             documento_adjunto_id, expediente_tra_id, tipo_documental_id, nombre_archivo,
             s3_bucket, s3_key, sha256, tamano_bytes, mime_type, magic_bytes, subido_por, creado_en
           ) VALUES (
             gen_random_uuid(), $1::uuid, $2::uuid, $3, $4, $5, $6, $7, 'application/pdf', $8, $9::uuid, $10
           );`,
          [
            expedienteId,
            tipoDocumentalCargoId ?? tipoDocumentalId,
            futCargoNombreArchivo,
            futCargoVerificado.s3Bucket,
            futCargoVerificado.s3Key,
            futCargoVerificado.sha256,
            futCargoVerificado.tamanoBytes,
            futCargoVerificado.magicBytes,
            personaId,
            horario.radicacionLegal,
          ],
        );
        await cliente.query('RELEASE SAVEPOINT sp_fut_adjunto');
      } catch {
        await Promise.resolve(cliente.query('ROLLBACK TO SAVEPOINT sp_fut_adjunto')).catch(() => undefined);
      }

      // 10. Trazabilidad inicial
      await cliente.query(
        `INSERT INTO sigd_rut.estado_actual_expediente (
           expediente_id, secuencia, estado_nuevo, evento, area_actual_id, id_movimiento, fecha_hora, usuario_operador_id
         ) VALUES (
           $1::uuid, 1, $2, 'RADICACION_DIGITAL_PUBLICA', $3, gen_random_uuid(), $4, 0
         ) ON CONFLICT (expediente_id) DO UPDATE
         SET estado_nuevo = EXCLUDED.estado_nuevo,
             fecha_hora = EXCLUDED.fecha_hora,
             area_actual_id = EXCLUDED.area_actual_id;`,
        [expedienteId, 'REGISTRADO', areaDestinoId, horario.radicacionLegal],
      );

      await cliente.query(
        `INSERT INTO sigd_rut.movimiento_secuencia (expediente_id, ultima_secuencia)
         VALUES ($1::uuid, 1)
         ON CONFLICT (expediente_id) DO UPDATE
         SET ultima_secuencia = GREATEST(sigd_rut.movimiento_secuencia.ultima_secuencia, 1);`,
        [expedienteId],
      );

      const modalidadRegistrada = await this.entregaExternaService.registrarModalidadRadicacion(cliente, {
        expedienteId,
        idUsuarioCreador,
        correoDeclarado: datos.correo,
        documentoIdentidad: datos.numeroDocumento,
        modalidadSolicitada: datos.modalidadEntrega,
        verificacionCorreoId: datos.verificacionCorreoId,
        tokenVerificacionCorreo: datos.tokenVerificacionCorreo,
      });

      try {
        await cliente.query('SAVEPOINT sp_outbox_radicado');
        await insertarEvento(cliente, {
          agregado: 'Expediente',
          tipo_evento: 'ExpedienteRadicado',
          payload: {
            expediente_id: expedienteId,
            cut,
            codigo_cargo: codigoCargo,
            tipo_acto: 'CARGO_RECEPCION',
            numero_documento: codigoCargo,
            persona_id: personaId,
            usuario_id: idUsuarioCreador ?? null,
            correo_destinatario: datos.correo?.trim()?.toLowerCase() || null,
            solicitante_nombre: nombreRemitente,
            asunto: datos.asunto,
            procedimiento_tupa: contextoPago?.concepto || elegibilidad.denominacion || 'Trámite Mesa de Partes Digital',
            codigo_tupa: contextoPago?.codigoTupa || elegibilidad.codigoRef || null,
            area_destino_id: areaDestinoId,
            area_destino_codigo: areaDestinoCodigo,
            area_destino_nombre: areaDestinoNombre,
            area_responsable_codigo: areaResponsableCodigo,
            area_responsable_nombre: areaResponsableNombre,
            responsable_receptor: responsableReceptor,
            modalidad_entrega: modalidadRegistrada.modalidad,
            total_folios: totalPaginasFoliadas,
            cargo_s3_bucket: futCargoVerificado.s3Bucket,
            cargo_s3_key: futCargoVerificado.s3Key,
            cargo_sha256: futCargoVerificado.sha256,
            fut_s3_bucket: futCargoVerificado.s3Bucket,
            fut_s3_key: futCargoVerificado.s3Key,
            fut_sha256: futCargoVerificado.sha256,
            fut_nombre: futCargoNombreArchivo,
            estado_pago: ordenPagoInfo ? 'PENDIENTE' : 'GRATUITO',
            monto_pago: ordenPagoInfo ? Number(ordenPagoInfo.monto) : 0,
            codigo_orden_pago: ordenPagoInfo?.codigoPago ?? null,
            adjuntos_s3: anexosOutbox,
            documento_url: futCargoVerificado.s3Key,
            tracking_url: trackingUrl,
            identidad: {
              expediente_id: expedienteId,
              codigo_expediente: cut,
              persona_id: personaId,
              usuario_id: idUsuarioCreador ?? null,
            },
          },
        });
        await cliente.query('RELEASE SAVEPOINT sp_outbox_radicado');
      } catch {
        await Promise.resolve(cliente.query('ROLLBACK TO SAVEPOINT sp_outbox_radicado')).catch(() => undefined);
      }

      if (esTransaccionPropia) {
        await cliente.query('COMMIT');
        transaccionAbierta = false;
      }

      return {
        expedienteId,
        cut,
        anioFiscal: anio,
        fechaEnvioReal: horario.envioReal.toISOString(),
        fechaRadicacionLegal: horario.radicacionLegal.toISOString(),
        diferidoPorCorte: horario.requiereProyeccion,
        totalFolios: totalPaginasFoliadas,
        registroVersionId: datos.registroVersionId,
        modalidadEntrega: modalidadRegistrada.modalidad,
        correoVerificado: modalidadRegistrada.correoVerificado,
        trackingUrl,
        cargoDigital: {
          codigo: codigoCargo,
          qrContenido: trackingUrl,
          totalFolios: totalPaginasFoliadas,
        },
        ordenPago: ordenPagoInfo,
        programaEstudiosId,
        codigoPrograma,
        nombrePrograma,
        areaDestinoNombre,
        areaResponsableNombre,
        responsableTramite: responsableReceptor,
        estadoHomologacionRequisitos:
          validacionRequisitos?.estadoHomologacionCatalogo ?? 'PENDIENTE_HOMOLOGACION',
        advertenciasRequisitos: validacionRequisitos?.advertencias ?? [],
        mensajeLegal: redactarMensajeLegal(horario),
      };
    } catch (error) {
      if (transaccionAbierta) {
        await cliente.query('ROLLBACK');
        // Compensación de objetos subidos a MinIO si la transacción de BD falla antes del commit
        await Promise.allSettled(
          objetosSubidosMinIO.map((key) =>
            this.documentoStorageService.eliminarObjetoS3(key).catch(() => null),
          ),
        );
      }
      throw error;
    } finally {
      if (esTransaccionPropia) {
        cliente.release();
      }
    }
  }

  private async generarPdfFallback(nombreArchivo: string, cut: string): Promise<Buffer> {
    const { A4InstitutionalDocBuilder, INSTITUCION_SISTEMA } = await import(
      '../docucore/institucionalPdf.helper.js'
    );
    const builder = await A4InstitutionalDocBuilder.create({
      tituloDocumento: 'CONSTANCIA DE ANEXO DIGITAL',
      subtituloDocumento: 'Mesa de Partes Digital — Respaldo Documental',
      unidadEmisora: 'MESA DE PARTES DIGITAL',
      codigoReferencia: `CUT: ${cut}`,
      metadataTitle: `${nombreArchivo} - ${cut}`,
    });
    builder.drawSectionTitle('REFERENCIA DEL DOCUMENTO ADJUNTO');
    builder.drawKeyValueTable([
      { label: 'Expediente Administrativo (CUT)', value: cut, mono: true, highlight: true },
      { label: 'Archivo declarado', value: nombreArchivo },
      { label: 'Canal de presentación', value: 'Mesa de Partes Digital (Virtual)' },
    ]);
    return builder.finalize(`${INSTITUCION_SISTEMA} · ${cut}`);
  }
}
