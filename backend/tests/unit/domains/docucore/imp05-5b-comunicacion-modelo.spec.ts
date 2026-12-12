import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  detectarComandosTransaccionalesNivelSuperior,
  tokenizarSqlNivelSuperior,
} from '../../../../src/db/migrate.js';
import {
  calcularEstadoComunicacionAgregado,
  esRelacionContinuidadFormal,
  evaluarDistribucionModoAcademico,
  exigirAislamientoEmisionOficialBloqueada,
  validarCantidadAtendidaItem,
  validarGrafoContinuidadSinCiclos,
  validarTransicionEstadoDestinatario,
} from '../../../../src/domains/docucore/comunicacion.types.js';
import {
  clasificarEstadoOperativoDependencia,
  evaluarCompetenciaRutaComunicacion,
  evaluarEnvioADependenciaDestino,
  obtenerPoliticaComunicacionDocumental,
  type InfoOperativaDependencia,
} from '../../../../src/domains/docucore/politicasComunicacion.service.js';
import {
  evaluarAutorizacionComunicacion,
  exigirAutorizacionComunicacion,
  type ActorComunicacionContexto,
  type ContextoObjetoComunicacion,
} from '../../../../src/domains/docucore/autorizacionComunicacion.service.js';
import {
  listarPlantillasDocumentales,
  PROPUESTAS_PLANTILLAS_BLOQUE05,
} from '../../../../src/domains/docucore/plantillasCatalogo.js';
import { obtenerDirectorioOrganicoreDocumental } from '../../../../src/domains/docucore/documentosEditor.service.js';

const AREA_DG: InfoOperativaDependencia = {
  areaId: '00000000-0000-4000-8000-000000000001',
  codigo: 'DG',
  nombre: 'Dirección General',
  areaPadreId: null,
  areaPadreCodigo: null,
  nivel: 1,
  path: 'a.DG',
  personalActivoCount: 3,
  tieneTitularOEncargado: true,
};

const AREA_UA: InfoOperativaDependencia = {
  areaId: '00000000-0000-4000-8000-000000000002',
  codigo: 'UA',
  nombre: 'Unidad Académica',
  areaPadreId: AREA_DG.areaId,
  areaPadreCodigo: 'DG',
  nivel: 2,
  path: 'a.DG.a.UA',
  personalActivoCount: 0,
  tieneTitularOEncargado: false,
};

const AREA_ADM: InfoOperativaDependencia = {
  areaId: '00000000-0000-4000-8000-000000000003',
  codigo: 'ADM',
  nombre: 'Unidad Administrativa',
  areaPadreId: AREA_DG.areaId,
  areaPadreCodigo: 'DG',
  nivel: 2,
  path: 'a.DG.a.ADM',
  personalActivoCount: 2,
  tieneTitularOEncargado: true,
};

const AREA_ABAST: InfoOperativaDependencia = {
  areaId: '00000000-0000-4000-8000-000000000004',
  codigo: 'ABAST',
  nombre: 'Abastecimiento',
  areaPadreId: AREA_ADM.areaId,
  areaPadreCodigo: 'ADM',
  nivel: 3,
  path: 'a.DG.a.ADM.a.ABAST',
  personalActivoCount: 1,
  tieneTitularOEncargado: false, // Personal operativo sin titular formal
};

const AREA_TI_VACANTE: InfoOperativaDependencia = {
  areaId: '00000000-0000-4000-8000-000000000005',
  codigo: 'TI',
  nombre: 'Soporte Informático',
  areaPadreId: AREA_ADM.areaId,
  areaPadreCodigo: 'ADM',
  nivel: 3,
  path: 'a.DG.a.ADM.a.TI',
  personalActivoCount: 0,
  tieneTitularOEncargado: false,
};

const AREA_DSI: InfoOperativaDependencia = {
  areaId: '00000000-0000-4000-8000-000000000006',
  codigo: 'COORD_DSI',
  nombre: 'Coordinación de Desarrollo de Sistemas de Información',
  areaPadreId: AREA_UA.areaId,
  areaPadreCodigo: 'UA',
  nivel: 3,
  path: 'a.DG.a.UA.a.COORD_DSI',
  personalActivoCount: 2,
  tieneTitularOEncargado: false,
};

const TODAS_AREAS = [AREA_DG, AREA_UA, AREA_ADM, AREA_ABAST, AREA_TI_VACANTE, AREA_DSI];

function crearActorBase(overrides: Partial<ActorComunicacionContexto> = {}): ActorComunicacionContexto {
  return {
    usuarioId: '11111111-1111-4111-8111-111111111111',
    contextoId: '22222222-2222-4222-8222-222222222222',
    contextoEsPersonal: false,
    contextoRevocado: false,
    requiereSeleccionContexto: false,
    roles: [],
    capacidades: ['GESTOR_APOYO_AREA'],
    permisos: [],
    areaActivaId: AREA_DSI.areaId,
    areaActivaCodigo: 'COORD_DSI',
    cargoCodigo: 'SECRETARIA_APOYO',
    cargoNombre: 'Secretaria de Apoyo',
    tieneAsignacionVigenteEnArea: true,
    esTitularArea: false,
    esEncargadoArea: false,
    tieneDelegacionVigente: false,
    esCuentaTemporalFirmaDemo: false,
    tienePermisoAuditoriaComunicacion: false,
    ...overrides,
  };
}

describe('IMP-05 Etapa 5B — Modelo integral de comunicación institucional', () => {
  describe('1. Cumplimiento estructural de Migración M50 y script de reversión segura', () => {
    const m50Path = path.resolve(process.cwd(), 'migraciones/50_sigd_doc_comunicacion_institucional.sql');
    const rev50Path = path.resolve(
      process.cwd(),
      'migraciones_reversion/reversion_50_sigd_doc_comunicacion_institucional.sql',
    );

    it('M50 y reversión cumplen regla DDL > 21 (sin BEGIN/COMMIT de nivel superior) y jamás usan DROP CASCADE', () => {
      const sqlM50 = fs.readFileSync(m50Path, 'utf8');
      const sqlRev = fs.readFileSync(rev50Path, 'utf8');

      expect(detectarComandosTransaccionalesNivelSuperior(sqlM50)).toEqual([]);
      expect(detectarComandosTransaccionalesNivelSuperior(sqlRev)).toEqual([]);

      const tokensM50 = tokenizarSqlNivelSuperior(sqlM50).map((t) => t.texto.toUpperCase());
      const tokensRev = tokenizarSqlNivelSuperior(sqlRev).map((t) => t.texto.toUpperCase());
      expect(tokensM50).not.toContain('CASCADE');
      expect(tokensRev).not.toContain('CASCADE');
    });

    it('M50 declara las 5 entidades base + 2 de ítems estructurados, triggers WORM/anti-ciclos y 3 plantillas no oficiales', () => {
      const sqlM50 = fs.readFileSync(m50Path, 'utf8');
      for (const tabla of [
        'sigd_doc.comunicacion_institucional',
        'sigd_doc.comunicacion_destinatario',
        'sigd_doc.comunicacion_actuacion',
        'sigd_doc.documento_relacion',
        'sigd_doc.documento_institucional_adjunto',
        'sigd_doc.documento_item_solicitud',
        'sigd_doc.comunicacion_item_atencion',
      ]) {
        expect(sqlM50).toContain(`CREATE TABLE IF NOT EXISTS ${tabla}`);
      }
      expect(sqlM50).toContain('trg_proteger_comunicacion_actuacion');
      expect(sqlM50).toContain('trg_validar_documento_relacion');
      expect(sqlM50).toContain('trg_proteger_adjunto_institucional');
      expect(sqlM50).toContain('trg_proteger_item_solicitud_inmutable');
      expect(sqlM50).toContain('trg_validar_comunicacion_item_atencion');
      expect(sqlM50).toContain("'CARTA'");
      expect(sqlM50).toContain("'SOLICITUD_INTERNA'");
      expect(sqlM50).toContain("'REQUERIMIENTO_MATERIALES'");
      expect(sqlM50).not.toContain('es_oficial, patron_nomenclatura, prefijo_serie\n)\nVALUES\n  (\'CARTA\', \'Carta institucional\', \'COMUNICACION_INTERNA\', \'COMUNICACION_OFICIAL\', \'APROBADA_OFICIAL\', TRUE');
    });

    it('reversion_50 bloquea eliminación destructiva cuando existen datos poblados y conserva las 18 plantillas históricas', () => {
      const sqlRev = fs.readFileSync(rev50Path, 'utf8');
      expect(sqlRev).toContain('Reversión M50 bloqueada');
      expect(sqlRev).toContain('sigd_doc.comunicacion_actuacion');
      expect(sqlRev).toContain('sigd_doc.documento_institucional_adjunto');
      expect(sqlRev).toContain('RESTRICT');
      expect(listarPlantillasDocumentales()).toHaveLength(24);
      expect(PROPUESTAS_PLANTILLAS_BLOQUE05.every((p) => p.oficial === false)).toBe(true);
    });
  });

  describe('2. Separación de estados (3 capas), agregación y transiciones', () => {
    it('diferencia recepción, atención, respuesta, cumplimiento y cierre por conocimiento', () => {
      // No se puede cerrar por conocimiento una entrega PARA_RESPUESTA principal
      expect(() =>
        validarTransicionEstadoDestinatario({
          estadoActual: 'RECEPCION_CONFIRMADA',
          estadoDestino: 'CERRADO_CONOCIMIENTO',
          rolDestinatario: 'PRINCIPAL',
          finalidad: 'PARA_RESPUESTA',
          requiereRespuestaDocumental: true,
          requiereConformidadRemitente: false,
        }),
      ).toThrow(/conocimiento/i);

      // Sí se puede cerrar por conocimiento una entrega PARA_CONOCIMIENTO o COPIA
      expect(() =>
        validarTransicionEstadoDestinatario({
          estadoActual: 'RECEPCION_CONFIRMADA',
          estadoDestino: 'CERRADO_CONOCIMIENTO',
          rolDestinatario: 'COPIA',
          finalidad: 'PARA_CONOCIMIENTO',
          requiereRespuestaDocumental: false,
          requiereConformidadRemitente: false,
        }),
      ).not.toThrow();

      // Exige documento de sustento cuando requiereRespuestaDocumental = true
      expect(() =>
        validarTransicionEstadoDestinatario({
          estadoActual: 'EN_ATENCION',
          estadoDestino: 'RESPONDIDO',
          rolDestinatario: 'PRINCIPAL',
          finalidad: 'PARA_RESPUESTA',
          requiereRespuestaDocumental: true,
          requiereConformidadRemitente: false,
          tieneDocumentoSustento: false,
        }),
      ).toThrow(/documento formal de respuesta/i);

      // Exige conformidad previa del remitente cuando corresponde
      expect(() =>
        validarTransicionEstadoDestinatario({
          estadoActual: 'EN_ATENCION',
          estadoDestino: 'ATENDIDO_CONFORME',
          rolDestinatario: 'PRINCIPAL',
          finalidad: 'PARA_ATENCION',
          requiereRespuestaDocumental: false,
          requiereConformidadRemitente: true,
        }),
      ).toThrow(/conformidad/i);
    });

    it('calcula estado agregado respetando recepciones independientes, copias pendientes y respuestas desfavorables', () => {
      const parcial = calcularEstadoComunicacionAgregado([
        { rolDestinatario: 'PRINCIPAL', estadoDestinatario: 'ATENDIDO_CONFORME', resultadoAtencion: 'FAVORABLE' },
        { rolDestinatario: 'PRINCIPAL', estadoDestinatario: 'EN_ATENCION', resultadoAtencion: 'PENDIENTE' },
        { rolDestinatario: 'COPIA', estadoDestinatario: 'ENTREGADO', resultadoAtencion: 'NO_APLICA' },
      ]);
      expect(parcial.estadoComunicacion).toBe('ATENDIDA_PARCIALMENTE');
      expect(parcial.resumen.copiasPendientes).toBe(1);

      // Respuesta desfavorable cierra entrega pero NO se contabiliza como cumplimiento favorable
      const desfavorable = calcularEstadoComunicacionAgregado([
        { rolDestinatario: 'PRINCIPAL', estadoDestinatario: 'CERRADO_DESFAVORABLE', resultadoAtencion: 'DESFAVORABLE' },
        { rolDestinatario: 'COPIA', estadoDestinatario: 'ENTREGADO', resultadoAtencion: 'NO_APLICA' },
      ]);
      expect(desfavorable.estadoComunicacion).toBe('ATENDIDA');
      expect(desfavorable.resumen.principalesDesfavorables).toBe(1);
      expect(desfavorable.resumen.principalesFavorablesOConocimiento).toBe(0);
    });
  });

  describe('3. Continuidad documental y control de ítems estructurados', () => {
    it('prohíbe autorreferencias y ciclos en continuidad formal pero distingue REFERENCIA informativa', () => {
      expect(esRelacionContinuidadFormal('RESPUESTA')).toBe(true);
      expect(esRelacionContinuidadFormal('REFERENCIA')).toBe(false);

      const aristas = [
        { documentoOrigenId: 'doc-1', documentoDestinoId: 'doc-2', esContinuidadFormal: true },
        { documentoOrigenId: 'doc-2', documentoDestinoId: 'doc-3', esContinuidadFormal: true },
      ];

      expect(() => validarGrafoContinuidadSinCiclos(aristas, 'doc-1', 'doc-1', 'RESPUESTA')).toThrow(/consigo mismo/i);
      expect(() => validarGrafoContinuidadSinCiclos(aristas, 'doc-3', 'doc-1', 'CUMPLIMIENTO')).toThrow(/ciclo/i);
      expect(() => validarGrafoContinuidadSinCiclos(aristas, 'doc-3', 'doc-1', 'REFERENCIA')).not.toThrow();
    });

    it('soporta atención parcial de múltiples ítems y bloquea exceder lo solicitado sin actuación justificada', () => {
      // 2 bidones solicitados, se entrega 1 primero
      const parcial = validarCantidadAtendidaItem({
        cantidadSolicitada: 2,
        cantidadAcumuladaPrevia: 0,
        cantidadNuevaAtendida: 1,
      });
      expect(parcial).toEqual({ cantidadTotalAtendida: 1, cantidadPendiente: 1, excedeSolicitado: false });

      // Intento de entregar 2 adicionales (total 3 > 2) sin justificación -> BLOQUEADO
      expect(() =>
        validarCantidadAtendidaItem({
          cantidadSolicitada: 2,
          cantidadAcumuladaPrevia: 1,
          cantidadNuevaAtendida: 2,
        }),
      ).toThrow(/supera la cantidad solicitada/i);

      // Con actuación adicional debidamente justificada -> PERMITIDO
      const excepcional = validarCantidadAtendidaItem({
        cantidadSolicitada: 2,
        cantidadAcumuladaPrevia: 1,
        cantidadNuevaAtendida: 2,
        esActuacionAdicionalJustificada: true,
        justificacionExcedente: 'Ampliación autorizada por jornada extraordinaria de laboratorio.',
      });
      expect(excepcional.excedeSolicitado).toBe(true);
      expect(excepcional.cantidadPendiente).toBe(0);
    });
  });

  describe('4. Unidades vacantes, ausencia de titular vs ausencia de personal y comunicación horizontal', () => {
    it('diferencia dependencia vacante sin personal de dependencia operativa sin titular formal', () => {
      const diagTi = clasificarEstadoOperativoDependencia(AREA_TI_VACANTE);
      expect(diagTi.estadoOperativo).toBe('VACANTE_SIN_PERSONAL');
      expect(diagTi.puedeRecibirOperativo).toBe(false);

      const diagAbast = clasificarEstadoOperativoDependencia(AREA_ABAST);
      expect(diagAbast.estadoOperativo).toBe('OPERATIVA_SIN_TITULAR');
      expect(diagAbast.puedeRecibirOperativo).toBe(true);

      // Bloquea envío principal a TI vacante y sugiere ADM (superior inmediato activo), NO automáticamente DG
      const envioTi = evaluarEnvioADependenciaDestino({
        destino: AREA_TI_VACANTE,
        rolDestinatario: 'PRINCIPAL',
        todasLasDependencias: TODAS_AREAS,
      });
      expect(envioTi.permitido).toBe(false);
      expect(envioTi.bloqueadoPorVacancia).toBe(true);
      expect(envioTi.superiorVigenteSugerido?.codigo).toBe('ADM');

      // Copia vacante advierte y exige confirmación o retiro explícito
      const copiaTi = evaluarEnvioADependenciaDestino({
        destino: AREA_TI_VACANTE,
        rolDestinatario: 'COPIA',
        todasLasDependencias: TODAS_AREAS,
      });
      expect(copiaTi.permitido).toBe(false);
      expect(copiaTi.requiereConfirmacionExplicita).toBe(true);

      // Envío operativo a ABAST (sin titular formal, pero con personal activo) es PERMITIDO
      const envioAbast = evaluarEnvioADependenciaDestino({
        destino: AREA_ABAST,
        rolDestinatario: 'PRINCIPAL',
        todasLasDependencias: TODAS_AREAS,
      });
      expect(envioAbast.permitido).toBe(true);
    });

    it('permite comunicación horizontal directa COORD_DSI -> ABAST -> COORD_DSI sin intermediación obligatoria de UA/ADM/DG', () => {
      const ida = evaluarCompetenciaRutaComunicacion({
        origen: AREA_DSI,
        destino: AREA_ABAST,
        tipoCodigo: 'REQUERIMIENTO_MATERIALES',
        nivelActuacion: 'OPERATIVO',
        actorEsAutoridadCompetente: false,
        actorEsDirectorGeneral: false,
      });
      expect(ida.permitida).toBe(true);
      expect(ida.direccion).toBe('HORIZONTAL');
      expect(ida.requiereIntermediacionSuperior).toBe(false);

      // Pero rechaza que un trabajador sin autoridad emita un MEMORANDUM_MULTIPLE o RESOLUCION_DIRECTORAL
      const dispRechazada = evaluarCompetenciaRutaComunicacion({
        origen: AREA_DSI,
        destino: AREA_ABAST,
        tipoCodigo: 'MEMORANDUM_MULTIPLE',
        nivelActuacion: 'DIRECTIVO',
        actorEsAutoridadCompetente: false,
        actorEsDirectorGeneral: false,
      });
      expect(dispRechazada.permitida).toBe(false);
    });
  });

  describe('5. Matriz de autorización (16 facultades), autonomía operativa, seguridad y aislamiento DEMO', () => {
    it('Caso principal corregido: Secretaria DSI elabora/envía solicitud de 2 bidones, Abastecimiento atiende y DSI da conformidad sin intervención superior', () => {
      const secretariaDsi = crearActorBase({
        usuarioId: 'sec-dsi-01',
        areaActivaId: AREA_DSI.areaId,
        areaActivaCodigo: 'COORD_DSI',
        cargoCodigo: 'SECRETARIA_APOYO',
        roles: [], // Sin roles superiores ni EXPEDIENTE_*
        permisos: [],
      });

      const objSolicitud: ContextoObjetoComunicacion = {
        tipoCodigo: 'REQUERIMIENTO_MATERIALES',
        areaEmisoraId: AREA_DSI.areaId,
        creadoPorUsuarioId: secretariaDsi.usuarioId,
        enviadoPorUsuarioId: secretariaDsi.usuarioId,
        finalidad: 'PARA_ATENCION',
        entregaDestino: {
          areaDestinoId: AREA_ABAST.areaId,
          usuarioDestinoId: null,
          esEnvioNominado: false,
          rolDestinatario: 'PRINCIPAL',
          estadoDestinatario: 'ENTREGADO',
        },
      };

      expect(evaluarAutorizacionComunicacion(secretariaDsi, 'ELABORAR', objSolicitud).autorizado).toBe(true);
      expect(evaluarAutorizacionComunicacion(secretariaDsi, 'ENVIAR', objSolicitud).autorizado).toBe(true);

      const trabajadorAbast = crearActorBase({
        usuarioId: 'op-abast-01',
        areaActivaId: AREA_ABAST.areaId,
        areaActivaCodigo: 'ABAST',
        cargoCodigo: 'SECRETARIA_APOYO',
        cargoNombre: 'Asistente de Abastecimiento',
        roles: [],
        permisos: [],
      });

      expect(evaluarAutorizacionComunicacion(trabajadorAbast, 'CONFIRMAR_RECEPCION', objSolicitud).autorizado).toBe(true);
      expect(evaluarAutorizacionComunicacion(trabajadorAbast, 'INICIAR_ATENCION', objSolicitud).autorizado).toBe(true);
      expect(evaluarAutorizacionComunicacion(trabajadorAbast, 'REGISTRAR_CUMPLIMIENTO', objSolicitud).autorizado).toBe(true);
      expect(evaluarAutorizacionComunicacion(trabajadorAbast, 'DESCARGAR_DOCUMENTO', objSolicitud).autorizado).toBe(true);

      // Secretaria DSI confirma conformidad y finaliza
      expect(evaluarAutorizacionComunicacion(secretariaDsi, 'CONFIRMAR_CONFORMIDAD', objSolicitud).autorizado).toBe(true);
      expect(evaluarAutorizacionComunicacion(secretariaDsi, 'FINALIZAR', objSolicitud).autorizado).toBe(true);
    });

    it('rechaza trabajador sin facultades de autoridad emitiendo disposición directiva, solicitud excepcional sin aprobación y actuación desde área ajena', () => {
      const secretariaDsi = crearActorBase({ areaActivaId: AREA_DSI.areaId });

      // Intento de enviar MEMORANDUM (disposición) sin facultad de autoridad -> RECHAZADO
      const resMemo = evaluarAutorizacionComunicacion(secretariaDsi, 'ENVIAR', {
        tipoCodigo: 'MEMORANDUM',
        areaEmisoraId: AREA_DSI.areaId,
      });
      expect(resMemo.autorizado).toBe(false);
      expect(resMemo.codigoMotivo).toBe('AUTORIDAD_REQUERIDA_ENVIO');

      // Solicitud operativa marcada como excepcional -> requiere aprobación superior
      const resExcep = evaluarAutorizacionComunicacion(secretariaDsi, 'ENVIAR', {
        tipoCodigo: 'REQUERIMIENTO_MATERIALES',
        areaEmisoraId: AREA_DSI.areaId,
        esActuacionExcepcional: true,
      });
      expect(resExcep.autorizado).toBe(false);
      expect(resExcep.codigoMotivo).toBe('APROBACION_SUPERIOR_REQUERIDA');

      // Trabajador de otra dependencia (incluso con EXPEDIENTE_LEER global!) -> RECHAZADO
      const ajenoConExpLeerGlobal = crearActorBase({
        usuarioId: 'ajeno-99',
        areaActivaId: AREA_ADM.areaId,
        areaActivaCodigo: 'ADM',
        permisos: [{ codigo: 'EXPEDIENTE_LEER', ambito: 'GLOBAL', areaId: null }],
      });
      expect(() =>
        exigirAutorizacionComunicacion(ajenoConExpLeerGlobal, 'DESCARGAR_DOCUMENTO', {
          tipoCodigo: 'REQUERIMIENTO_MATERIALES',
          areaEmisoraId: AREA_DSI.areaId,
          entregaDestino: {
            areaDestinoId: AREA_ABAST.areaId,
            usuarioDestinoId: null,
            esEnvioNominado: false,
            rolDestinatario: 'PRINCIPAL',
            estadoDestinatario: 'ENTREGADO',
          },
        }),
      ).toThrow(/otras dependencias/i);
      expect(
        evaluarAutorizacionComunicacion(ajenoConExpLeerGlobal, 'DESCARGAR_DOCUMENTO', {
          tipoCodigo: 'REQUERIMIENTO_MATERIALES',
          areaEmisoraId: AREA_DSI.areaId,
          entregaDestino: {
            areaDestinoId: AREA_ABAST.areaId,
            usuarioDestinoId: null,
            esEnvioNominado: false,
            rolDestinatario: 'PRINCIPAL',
            estadoDestinatario: 'ENTREGADO',
          },
        }).codigoMotivo,
      ).toBe('AISLAMIENTO_DEPENDENCIA_AJENA');
    });

    it('permite a docente autorizado comunicar incidencia, protege envíos nominados y aísla cuentas DEMO', () => {
      const docente = crearActorBase({
        usuarioId: 'docente-01',
        roles: ['DOCENTE'],
        capacidades: [],
        cargoCodigo: null,
        cargoNombre: 'Docente',
        areaActivaId: AREA_DSI.areaId,
      });
      expect(
        evaluarAutorizacionComunicacion(docente, 'ENVIAR', {
          tipoCodigo: 'SOLICITUD_INTERNA',
          areaEmisoraId: AREA_DSI.areaId,
        }).autorizado,
      ).toBe(true);

      // Envío nominado a usuario específico no puede ser recibido silenciosamente por otro integrante del mismo área
      const otroAbast = crearActorBase({ usuarioId: 'op-abast-02', areaActivaId: AREA_ABAST.areaId });
      const resNominado = evaluarAutorizacionComunicacion(otroAbast, 'CONFIRMAR_RECEPCION', {
        tipoCodigo: 'SOLICITUD_INTERNA',
        areaEmisoraId: AREA_DSI.areaId,
        entregaDestino: {
          areaDestinoId: AREA_ABAST.areaId,
          usuarioDestinoId: 'op-abast-01',
          esEnvioNominado: true,
          rolDestinatario: 'PRINCIPAL',
          estadoDestinatario: 'ENTREGADO',
        },
      });
      expect(resNominado.autorizado).toBe(false);
      expect(resNominado.codigoMotivo).toBe('ENVIO_NOMINADO_NO_REASIGNABLE');

      // Aislamiento cuenta temporal DEMO y bloqueo de emisión oficial
      const cuentaDemo = crearActorBase({ esCuentaTemporalFirmaDemo: true });
      expect(
        evaluarAutorizacionComunicacion(cuentaDemo, 'DESCARGAR_DOCUMENTO', {
          tipoCodigo: 'MEMORANDUM',
          areaEmisoraId: AREA_DSI.areaId,
          esDocumentoSinteticoDemo: false,
        }).codigoMotivo,
      ).toBe('AISLAMIENTO_DEMO_ESTRICTO');

      const modoAcad = evaluarDistribucionModoAcademico({
        esEntornoDemo: true,
        esCuentaTemporalFirmaDemo: false,
        tieneDiscrepanciaIdentidadAutoridad: false,
        requiereFirmaDigital: true,
        firmaTecnicaDemoCompletada: true,
        firmantesPendientes: 0,
        pdfCustodiadoVerificable: true,
        permiteConfirmacionAutenticadaOperativa: false,
        confirmacionAutenticadaRegistrada: false,
        estadoDocumento: 'RESERVADO_PARA_FIRMA',
      });
      expect(modoAcad.habilitadoParaEnvio).toBe(true);
      expect(modoAcad.emisionOficial).toBe(false);
      expect(modoAcad.tipoRespaldoEmision).toBe('FIRMA_DIGITAL_DNIE_DEMO');

      expect(() => exigirAislamientoEmisionOficialBloqueada(true)).toThrow(/emisión oficial/i);
      expect(obtenerPoliticaComunicacionDocumental('CONSTANCIA_EXPEDITO').admiteItemsEstructurados).toBe(false);
    });
  });

  describe('6. Directorio Organicore enriquecido (jerarquía, vacancias y personal operativo)', () => {
    it('expone areaPadreId, path, estadoOperativo, puedeRecibirOperativo, coordinacionesPrograma y personalOperativo', async () => {
      const mockQuery = vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_org.institucion')) {
          return { rows: [{ institucion_id: 'inst-1', nombre: 'IESTP Suiza', abreviatura: 'IESTP SUIZA', ruc: '20123456789' }] };
        }
        if (sql.includes('FROM sigd_auth.cuenta_usuario u') && sql.includes('WHERE u.id_usuario = $1::uuid')) {
          return { rows: [{ id_usuario: 'u-1', nombre: 'Ana Secretaria', cargo: 'Secretaria de Apoyo', area_codigo: 'COORD_DSI', area_nombre: 'DSI' }] };
        }
        if (sql.includes('FROM sigd_org.area a')) {
          return {
            rows: [
              {
                area_id: AREA_DSI.areaId,
                codigo: 'COORD_DSI',
                nombre: AREA_DSI.nombre,
                nivel: 3,
                area_padre_id: AREA_UA.areaId,
                area_padre_codigo: 'UA',
                area_padre_nombre: 'Unidad Académica',
                path_texto: 'a.DG.a.UA.a.COORD_DSI',
                programa_codigo: 'DSI',
                programa_nombre: 'Desarrollo de Sistemas de Información',
                personal_activo_count: '2',
                responsable_usuario_id: 'u-1',
                responsable_nombre: 'Ana Secretaria',
                responsable_cargo: 'Secretaria de Apoyo',
                responsable_tipo: 'PERSONAL_ASIGNADO',
              },
              {
                area_id: AREA_TI_VACANTE.areaId,
                codigo: 'TI',
                nombre: AREA_TI_VACANTE.nombre,
                nivel: 3,
                area_padre_id: AREA_ADM.areaId,
                area_padre_codigo: 'ADM',
                area_padre_nombre: 'Unidad Administrativa',
                path_texto: 'a.DG.a.ADM.a.TI',
                programa_codigo: null,
                programa_nombre: null,
                personal_activo_count: '0',
                responsable_usuario_id: null,
                responsable_nombre: null,
                responsable_cargo: null,
                responsable_tipo: null,
              },
            ],
          };
        }
        if (sql.includes('FROM sigd_org.programa_estudio')) {
          return { rows: [{ programa_id: 'p-1', codigo: 'DSI', nombre: 'Desarrollo de Sistemas de Información' }] };
        }
        if (sql.includes('DISTINCT ON (ap.id_usuario, ap.area_id)')) {
          return {
            rows: [
              {
                id_usuario: 'u-1',
                nombre: 'Ana Secretaria',
                cargo_codigo: 'SECRETARIA_APOYO',
                cargo_nombre: 'Secretaria de Apoyo',
                area_id: AREA_DSI.areaId,
                area_codigo: 'COORD_DSI',
                area_nombre: AREA_DSI.nombre,
                es_autoridad: false,
              },
            ],
          };
        }
        return { rows: [] };
      });

      const dir = await obtenerDirectorioOrganicoreDocumental({ query: mockQuery } as never, 'u-1');
      const dsi = dir.areas.find((a) => a.codigo === 'COORD_DSI')!;
      const ti = dir.areas.find((a) => a.codigo === 'TI')!;

      expect(dsi.areaPadreCodigo).toBe('UA');
      expect(dsi.path).toBe('a.DG.a.UA.a.COORD_DSI');
      expect(dsi.esCoordinacionPrograma).toBe(true);
      expect(dsi.estadoOperativo).toBe('OPERATIVA_SIN_TITULAR');
      expect(dsi.puedeRecibirOperativo).toBe(true);

      expect(ti.estadoOperativo).toBe('VACANTE_SIN_PERSONAL');
      expect(ti.puedeRecibirOperativo).toBe(false);
      expect(dir.coordinacionesPrograma).toHaveLength(1);
      expect(dir.personalOperativo).toHaveLength(1);
      expect(dir.personalOperativo[0].cargoCodigo).toBe('SECRETARIA_APOYO');
    });
  });
});
