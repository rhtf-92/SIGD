import { describe, it, expect, vi } from 'vitest';
import { obtenerChecklistArchivoCentral } from '../../src/domains/rutadoc/derivaciones.service.js';
import { puedeTransicionar, obtenerSiguienteEstado } from '../../src/domains/rutadoc/rutadoc.fsm.js';
import { listarCatalogoPagosDirectosCaja } from '../../src/domains/tesoreria/pagosDirectosCaja.service.js';
import {
  CLASIFICACION_CATALOGO_TUPA_72,
  obtenerClasificacionProcedimiento,
} from '../../src/domains/tramicore/clasificacionCatalogoTupa.js';
import {
  RESULTADOS_FINALES_TUPA_72,
  obtenerResultadoFinalProcedimiento,
} from '../../src/domains/tramicore/resultadosFinalesTupa.js';
import {
  extraerYValidarDatosParticularesDisponibilidad,
  calcularImporteExacto,
  obtenerDisponibilidadAutorizada,
} from '../../src/domains/tramicore/disponibilidad.service.js';
import { listarPlantillasDocumentales } from '../../src/domains/docucore/plantillasCatalogo.js';
import {
  esModoDemoMultiDnieHabilitado,
  consultarContextoDemoAutorizadoEnBd,
  evaluarPoliticaFirmaMultiDnie,
} from '../../src/domains/docucore/politicaModalidadFirma.service.js';
import {
  reconstruirPlanFirmasDesdeEventos,
  formatearEtiquetaFirmanteInstitucional,
  PROGRAMAS_ESTUDIO_COORDINACION_11,
  resolverCoordinacionProgramaPorTexto,
  resolverPlanFirmantesOrganicore,
} from '../../src/domains/docucore/flujoDocumental.service.js';

function crearMockDbArchivo(opts: {
  estado?: string;
  tipoTramite?: string;
  obsAbiertas?: number;
  ofertasPend?: number;
  pagosPend?: number;
  docsPendFirma?: number;
  disp?: {
    tipo_operacion: string;
    estado_disponibilidad: string;
    tiene_entrega: boolean;
    tiene_devolucion: boolean;
    tiene_cierre: boolean;
  } | null;
}) {
  const query = vi.fn(async (sql: string) => {
    if (sql.includes('FROM sigd_tra.expediente te')) {
      return {
        rows: [{
          expediente_id: '11111111-1111-1111-1111-111111111111',
          estado_actual: opts.estado ?? 'RESUELTO',
          folios_totales: 5,
          serie_documental_id: '22222222-2222-2222-2222-222222222222',
          tipo_tramite_codigo: opts.tipoTramite ?? 'SUZ26-019',
          area_origen_id: '33333333-3333-3333-3333-333333333333',
          area_origen_nombre: 'Secretaría Académica',
        }],
      };
    }
    if (sql.includes('sigd_rut.expediente_observacion') || sql.includes('sigd_doc.observacion_expediente')) {
      return { rows: [{ total: String(opts.obsAbiertas ?? 0) }] };
    }
    if (sql.includes('sigd_tra.oferta_disponibilidad_parcial')) {
      return { rows: [{ total: String(opts.ofertasPend ?? 0) }] };
    }
    if (sql.includes('sigd_tes.aplicacion_pago')) {
      return { rows: [{ pendientes: String(opts.pagosPend ?? 0) }] };
    }
    if (sql.includes('sigd_doc.documento_institucional d')) {
      return { rows: [{ pendientes: String(opts.docsPendFirma ?? 0) }] };
    }
    if (sql.includes('sigd_doc.certificado_estudios_superiores c')) {
      return { rows: [{ pendientes: '0' }] };
    }
    if (sql.includes('sigd_tra.expediente_documento_folio')) {
      return { rows: [{ total_folios: 5 }] };
    }
    if (sql.includes('sigd_tra.disponibilidad_tramite d')) {
      return { rows: opts.disp ? [opts.disp] : [] };
    }
    return { rows: [] };
  });
  return { query };
}

describe('Consolidación operativa final — Archivo Central, Pagos Directos, SUZ26-017 y 72 Resultados TUPA', () => {
  it('bloquea archivamiento cuando existen documentos pendientes de firma DNIe', async () => {
    const db = crearMockDbArchivo({ estado: 'RESUELTO', docsPendFirma: 1, tipoTramite: 'SUZ26-006' });
    const res = await obtenerChecklistArchivoCentral(db as any, '11111111-1111-1111-1111-111111111111');
    expect(res.aptoParaArchivar).toBe(false);
    expect(res.motivosBloqueo.some((m) => m.includes('firma digital'))).toBe(true);
  });

  it('bloquea archivamiento cuando existe orden de pago sin verificar en Tesorería', async () => {
    const db = crearMockDbArchivo({ estado: 'RESUELTO', pagosPend: 1, tipoTramite: 'SUZ26-035' });
    const res = await obtenerChecklistArchivoCentral(db as any, '11111111-1111-1111-1111-111111111111');
    expect(res.aptoParaArchivar).toBe(false);
    expect(res.motivosBloqueo.some((m) => m.includes('Pago verificado'))).toBe(true);
  });

  it('bloquea archivamiento de venta confirmada sin entrega efectiva registrada', async () => {
    const db = crearMockDbArchivo({
      estado: 'RESUELTO',
      tipoTramite: 'SUZ26-019',
      disp: {
        tipo_operacion: 'VENTA_BIEN',
        estado_disponibilidad: 'DISPONIBLE',
        tiene_entrega: false,
        tiene_devolucion: false,
        tiene_cierre: false,
      },
    });
    const res = await obtenerChecklistArchivoCentral(db as any, '11111111-1111-1111-1111-111111111111');
    expect(res.aptoParaArchivar).toBe(false);
    expect(res.motivosBloqueo.some((m) => m.includes('entrega'))).toBe(true);
  });

  it('bloquea archivamiento de alquiler físico (SUZ26-012) sin devolución ni conformidad de cierre', async () => {
    const db = crearMockDbArchivo({
      estado: 'RESUELTO',
      tipoTramite: 'SUZ26-012',
      disp: {
        tipo_operacion: 'ALQUILER_ESPACIO',
        estado_disponibilidad: 'DISPONIBLE',
        tiene_entrega: true,
        tiene_devolucion: false,
        tiene_cierre: false,
      },
    });
    const res = await obtenerChecklistArchivoCentral(db as any, '11111111-1111-1111-1111-111111111111');
    expect(res.aptoParaArchivar).toBe(false);
    expect(res.motivosBloqueo.some((m) => m.includes('DEVOLUCION_RECURSO'))).toBe(true);
  });

  it('permite archivamiento cuando el expediente RESUELTO cumple todos los requisitos', async () => {
    const db = crearMockDbArchivo({
      estado: 'RESUELTO',
      tipoTramite: 'SUZ26-019',
      disp: {
        tipo_operacion: 'VENTA_BIEN',
        estado_disponibilidad: 'DISPONIBLE',
        tiene_entrega: true,
        tiene_devolucion: false,
        tiene_cierre: true,
      },
    });
    const res = await obtenerChecklistArchivoCentral(db as any, '11111111-1111-1111-1111-111111111111');
    expect(res.aptoParaArchivar).toBe(true);
    expect(res.motivosBloqueo).toHaveLength(0);
  });

  it('conserva en SUZ26-017 la indicación literal TUPA "por hora y por cada equipo" sin inventar multiplicador', () => {
    const lab = obtenerClasificacionProcedimiento('SUZ26-017');
    expect(lab).toBeDefined();
    expect(lab?.unidadCobro.toLowerCase()).toContain('hora');
    expect(lab?.unidadCobro.toLowerCase()).toContain('equipo');
    expect(lab?.notaTarifaVariable).toContain('hora');
  });

  it('expone los 10 conceptos de Pago Directo en Caja marcando SUZ26-067 con verificación Biblioteca/ADM', () => {
    const conceptos = listarCatalogoPagosDirectosCaja();
    expect(conceptos).toHaveLength(10);
    const bib = conceptos.find((c) => c.codigo === 'SUZ26-067');
    expect(bib?.requiereVerificacionBiblioteca).toBe(true);
    expect(conceptos.filter((c) => c.requiereVerificacionBiblioteca)).toHaveLength(1);
  });

  it('todos los 72 procedimientos TUPA tienen resultado final específico respaldado por plantilla DocuCore o comprobante de caja', () => {
    const codigosPlantillas = new Set(listarPlantillasDocumentales().map((p) => p.codigo));
    expect(CLASIFICACION_CATALOGO_TUPA_72).toHaveLength(72);
    expect(RESULTADOS_FINALES_TUPA_72).toHaveLength(72);

    for (const item of CLASIFICACION_CATALOGO_TUPA_72) {
      const resFinal = obtenerResultadoFinalProcedimiento(item.codigo);
      expect(resFinal, `Falta resultado final para ${item.codigo}`).toBeDefined();
      expect(resFinal!.nombreResultadoFinal).not.toContain('Acto administrativo, constancia o comunicación oficial');
      const esValidoDoc =
        resFinal!.tipoDocumentoResultado === 'COMPROBANTE_PAGO' ||
        codigosPlantillas.has(resFinal!.tipoDocumentoResultado);
      expect(esValidoDoc, `Tipo documento ${resFinal!.tipoDocumentoResultado} de ${item.codigo} no existe en DocuCore`).toBe(true);
      expect(resFinal!.firmantesEsperados.trim().length).toBeGreaterThan(3);
      expect(resFinal!.responsableCierre.trim().length).toBeGreaterThan(1);
    }
  });

  it('separa criterios de Dirección General (16 con DG, 56 cierre en área) y habilita FSM RESOLUCION_AREA', () => {
    const conDG = RESULTADOS_FINALES_TUPA_72.filter((r) => r.requiereIntervencionDG);
    const sinDG = RESULTADOS_FINALES_TUPA_72.filter((r) => !r.requiereIntervencionDG);
    expect(conDG).toHaveLength(16);
    expect(sinDG).toHaveLength(56);

    // Ventas, alquileres sin contrato, Certificado de Estudios Físico Digitalizado y Certificado de Inglés Físico Digitalizado no requieren DG en SIGD
    expect(obtenerResultadoFinalProcedimiento('SUZ26-019')?.requiereIntervencionDG).toBe(false);
    expect(obtenerResultadoFinalProcedimiento('SUZ26-016')?.requiereIntervencionDG).toBe(false);
    expect(obtenerResultadoFinalProcedimiento('SUZ26-017')?.requiereIntervencionDG).toBe(false);
    expect(obtenerResultadoFinalProcedimiento('SUZ26-035')?.requiereIntervencionDG).toBe(false);
    expect(obtenerResultadoFinalProcedimiento('SUZ26-006')?.requiereIntervencionDG).toBe(false);
    expect(obtenerResultadoFinalProcedimiento('SUZ26-006')?.requiereFirmaDigital).toBe(false);
    expect(obtenerResultadoFinalProcedimiento('SUZ26-006')?.responsableCierre).toBe('SEC');
    // SUZ26-009 (Examen de Suficiencia), RDs y Contratos conservan sus reglas vigentes
    expect(obtenerResultadoFinalProcedimiento('SUZ26-009')?.requiereIntervencionDG).toBe(false);
    expect(obtenerResultadoFinalProcedimiento('SUZ26-009')?.requiereFirmaDigital).toBe(true);
    expect(obtenerResultadoFinalProcedimiento('SUZ26-011')?.requiereIntervencionDG).toBe(true);
    expect(obtenerResultadoFinalProcedimiento('SUZ26-015')?.requiereIntervencionDG).toBe(true);

    // FSM complementaria permite cierre directo por área competente sin cuello DG
    expect(puedeTransicionar('EN_REVISION', 'RESOLUCION_AREA')).toBe(true);
    expect(puedeTransicionar('ATENDIDO', 'RESOLUCION_AREA')).toBe(true);
    expect(obtenerSiguienteEstado('EN_REVISION', 'RESOLUCION_AREA')).toBe('RESUELTO');
    expect(obtenerSiguienteEstado('ATENDIDO', 'RESOLUCION_AREA')).toBe('RESUELTO');
  });

  it('liquida SUZ26-017 (Laboratorio) aplicando literalmente horas × equipos × S/ 20.00', () => {
    const datos = extraerYValidarDatosParticularesDisponibilidad({
      procCodigo: 'SUZ26-017',
      procDenom: 'Alquiler de Laboratorio de Cómputo',
      recursoDefault: 'Laboratorio de Cómputo',
      datosProcedimiento: {
        horaInicio: '09:00',
        horaFin: '11:00',
        cantidadEquipos: 5,
      },
    });
    expect(datos.duracionHoras).toBe(2);
    expect(datos.cantidadSolicitada).toBe(10); // 2 horas × 5 equipos
    expect(calcularImporteExacto(20, datos.cantidadSolicitada)).toBe('200.00');
  });

  it('habilita política académica Multi-DNIe en entorno académico Render y bloquea en entorno oficial estricto', async () => {
    expect(
      esModoDemoMultiDnieHabilitado({ NODE_ENV: 'production', STORAGE_MODE: 'local_demo', SEED_DEMO_ON_BOOT: 'true' }),
    ).toBe(true);
    expect(
      esModoDemoMultiDnieHabilitado({ NODE_ENV: 'production', STORAGE_MODE: 'local_demo', SIGD_ENTORNO_OFICIAL: 'true' }),
    ).toBe(false);
    expect(
      esModoDemoMultiDnieHabilitado({ NODE_ENV: 'production', STORAGE_MODE: 's3', SEED_DEMO_ON_BOOT: 'false' }),
    ).toBe(false);

    // Verifica que consultarContextoDemoAutorizadoEnBd usa sigd_org.rol_sistema (nunca sigd_org.rol)
    const query = vi.fn(async (sql: string) => {
      expect(sql).not.toContain('sigd_org.rol ');
      expect(sql).toContain('sigd_org.rol_sistema');
      return {
        rows: [{ usuario: 'jefe.administrativa.demo', correo: 'adm@sandbox.invalid', cargo: 'Jefe ADM', area: 'Unidad Administrativa', rol: 'COORDINADOR_AREA' }],
      };
    });
    const ctx = await consultarContextoDemoAutorizadoEnBd({ query } as any, { usuarioId: '11111111-1111-4111-8111-111111111111' });
    expect(ctx.usuario).toBe('jefe.administrativa.demo');

    // En alcance académico, un funcionario autorizado puede firmar con cualquier DNIe físico real conservando trazabilidad dual
    const verifMock: any = {
      prefijoOriginalIntegro: true,
      subFilter: 'ETSI.CAdES.detached',
      byteRangeValido: true,
      modificacionesPosterioresDetectadas: false,
      firmaCriptograficaVerificadaServidor: true,
      todasFirmasAnterioresPreservadas: true,
      certificadoAutofirmado: false,
      dniCertificadoExtraido: '61006146',
      nombreTitularCertificado: 'SALAS ORMEÑO GERIC ALDAIR',
      emisorCertificadoLegible: 'ECEP-RENIEC CA Class 2 II',
      firmasDetalle: [],
      errores: [],
    };
    const resAcad = evaluarPoliticaFirmaMultiDnie({
      verificacion: verifMock,
      sesionFirmante: {
        usuarioId: '11111111-1111-4111-8111-111111111111',
        usuario: 'jefe.administrativa.demo',
        nombre: 'Jefe Unidad Administrativa',
        documento: '00000102',
        cargo: 'Jefe de Unidad Administrativa',
      },
      documento: { numeroOficial: 'MEM_TEST-2099-ADM-0001', competenciaInstitucionalVerificada: true },
      env: { NODE_ENV: 'production', STORAGE_MODE: 'local_demo' },
    });
    expect(resAcad.permitido).toBe(true);
    expect(resAcad.modoFirmaReal).toBe('ACADEMICA_MULTI_DNIE_FISICO');
    expect(resAcad.emisionOficialBloqueada).toBe(true);
    expect(resAcad.identidadCertificado.dniReal).toBe('61006146');

    const resOficial = evaluarPoliticaFirmaMultiDnie({
      verificacion: verifMock,
      sesionFirmante: {
        usuarioId: '11111111-1111-4111-8111-111111111111',
        usuario: 'jefe.administrativa.demo',
        nombre: 'Jefe Unidad Administrativa',
        documento: '00000102',
      },
      documento: { numeroOficial: 'MEM-2026-ADM-0001', competenciaInstitucionalVerificada: true },
      env: { NODE_ENV: 'production', SIGD_ENTORNO_OFICIAL: 'true' },
    });
    expect(resOficial.permitido).toBe(false);
  });

  it('reconstruye correctamente el plan de firmas por orden cuando otro director/titular autorizado firma y respeta orden multi-firma', () => {
    const planUno = reconstruirPlanFirmasDesdeEventos(
      [
        {
          orden: 1,
          rolEsperado: 'Director General',
          usuarioId: '20367cf9-7f93-4a56-9c53-7a56e5e207f8',
          nombre: 'Director General Demo Institucional',
          cargo: 'Director General',
          areaCodigo: 'DG',
          obligatorio: true,
          estadoFirma: 'PENDIENTE',
        },
      ],
      [
        {
          tipoEvento: 'PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION',
          actorId: 'be788593-ae8e-4242-ae0c-76115e066d33',
          detalle: JSON.stringify({
            firmanteUsuarioId: 'be788593-ae8e-4242-ae0c-76115e066d33',
            firmanteOrden: 1,
            sha256PdfFirmado: 'd'.repeat(64),
          }),
        },
      ],
    );
    expect(planUno.firmasCompletadas).toBe(1);
    expect(planUno.firmasPendientes).toBe(0);
    expect(planUno.finalizacionTecnicaDemo).toBe(true);
    expect(planUno.siguienteFirmante).toBeNull();

    const planDos = reconstruirPlanFirmasDesdeEventos(
      [
        {
          orden: 1,
          rolEsperado: 'Secretario Académico',
          usuarioId: '8ab42c88-87cc-4a25-9b69-541eb221f553',
          nombre: 'Secretaría Académica',
          cargo: 'Secretario Académico',
          areaCodigo: 'SEC',
          obligatorio: true,
          estadoFirma: 'PENDIENTE',
        },
        {
          orden: 2,
          rolEsperado: 'Director General',
          usuarioId: 'be788593-ae8e-4242-ae0c-76115e066d33',
          nombre: 'Dirección General',
          cargo: 'Director General',
          areaCodigo: 'DG',
          obligatorio: true,
          estadoFirma: 'PENDIENTE',
        },
      ],
      [
        {
          tipoEvento: 'PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION',
          actorId: '8ab42c88-87cc-4a25-9b69-541eb221f553',
          detalle: JSON.stringify({
            firmanteUsuarioId: '8ab42c88-87cc-4a25-9b69-541eb221f553',
            firmanteOrden: 1,
            sha256PdfFirmado: 'a'.repeat(64),
          }),
        },
      ],
    );
    expect(planDos.firmasCompletadas).toBe(1);
    expect(planDos.firmasPendientes).toBe(1);
    expect(planDos.siguienteFirmante?.orden).toBe(2);
    expect(planDos.siguienteFirmante?.areaCodigo).toBe('DG');
  });

  it('asigna en SUZ26-035 (CERTIFICADO_ESTUDIOS) Orden 1 al Coordinador del Programa entre los 11 programas y Orden 2 a DG sin sustituir por SEC', async () => {
    expect(PROGRAMAS_ESTUDIO_COORDINACION_11).toHaveLength(11);

    const casosProgramas: Array<[string, string]> = [
      ['Administración de Operaciones Turísticas', 'COORD_AOT'],
      ['Asistencia Administrativa (ASAD)', 'COORD_ASAD'],
      ['Construcción Civil', 'COORD_CCIV'],
      ['Contabilidad — Plan 2020', 'COORD_CONT'],
      ['Desarrollo de Sistemas de Información (DSI)', 'COORD_DSI'],
      ['Electricidad Industrial', 'COORD_EIND'],
      ['Enfermería Técnica', 'COORD_ENF'],
      ['Gestión Administrativa', 'COORD_GAD'],
      ['Mecatrónica Automotriz', 'COORD_MAUT'],
      ['Manejo Forestal', 'COORD_MFOR'],
      ['Producción Agropecuaria', 'COORD_PAGR'],
    ];
    for (const [texto, esperado] of casosProgramas) {
      expect(resolverCoordinacionProgramaPorTexto(texto)?.areaCodigo).toBe(esperado);
    }

    const dbMock = {
      query: vi.fn(async (_sql: string, params?: unknown[]) => {
        const p0 = String(params?.[0] ?? '');
        const p1 = String(params?.[1] ?? '');
        if (p0 === 'COORDINADOR_AREA' && p1 === 'COORD_DSI') {
          return {
            rows: [{
              id_usuario: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
              nombre: 'Coordinador DSI',
              cargo: 'Coordinador de DSI',
              area_codigo: 'COORD_DSI',
              tipo_autoridad: 'OPERATIVO_COMPETENTE',
            }],
          };
        }
        if (p0 === 'COORDINADOR_AREA' && p1 === 'COORD_CONT') {
          return {
            rows: [{
              id_usuario: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
              nombre: 'Coordinador Contabilidad',
              cargo: 'Coordinador de Contabilidad',
              area_codigo: 'COORD_CONT',
              tipo_autoridad: 'OPERATIVO_COMPETENTE',
            }],
          };
        }
        if (p0 === 'SECRETARIO' && p1 === 'SEC') {
          return {
            rows: [{
              id_usuario: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc3',
              nombre: 'Secretario Académico',
              cargo: 'Secretario Académico',
              area_codigo: 'SEC',
              tipo_autoridad: 'OPERATIVO_COMPETENTE',
            }],
          };
        }
        if (p0 === 'DIRECTOR' && p1 === 'DG') {
          return {
            rows: [{
              id_usuario: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd4',
              nombre: 'Director General',
              cargo: 'Director General',
              area_codigo: 'DG',
              tipo_autoridad: 'DIRECTOR',
            }],
          };
        }
        return { rows: [] };
      }),
    };

    const planDsi = await resolverPlanFirmantesOrganicore(dbMock as any, 'CERTIFICADO_ESTUDIOS', 'SEC', null, false, {
      cargoDestinatario: 'Desarrollo de Sistemas de Información (DSI) — Plan 2020',
      asunto: 'Certificado de Estudios Superiores (6 semestres)',
    });
    expect(planDsi).toHaveLength(2);
    expect(planDsi[0].orden).toBe(1);
    expect(planDsi[0].areaCodigo).toBe('COORD_DSI');
    expect(planDsi[0].rolEsperado).toContain('Coordinador');
    expect(planDsi[1].orden).toBe(2);
    expect(planDsi[1].areaCodigo).toBe('DG');
    expect(planDsi.some((f) => f.areaCodigo === 'SEC')).toBe(false);

    const planCont = await resolverPlanFirmantesOrganicore(dbMock as any, 'CERTIFICADO_ESTUDIOS', 'SEC', null, false, {
      cargoDestinatario: 'Contabilidad — 6 Semestres',
    });
    expect(planCont[0].areaCodigo).toBe('COORD_CONT');
    expect(planCont[1].areaCodigo).toBe('DG');

    // Sin programa de estudios identificable -> rechaza y jamás sustituye por SEC ni coordinador fijo
    await expect(
      resolverPlanFirmantesOrganicore(dbMock as any, 'CERTIFICADO_ESTUDIOS', 'SEC', null, false, {
        cargoDestinatario: 'Programa no especificado',
        asunto: 'Certificado genérico',
      }),
    ).rejects.toMatchObject({ code: 'COORDINADOR_PROGRAMA_REQUERIDO' });

    // CERTIFICADO_IDIOMAS conserva intacta la firma de Secretaría Académica + Dirección General
    const planIdiomas = await resolverPlanFirmantesOrganicore(dbMock as any, 'CERTIFICADO_IDIOMAS', 'CI', null, false);
    expect(planIdiomas[0].areaCodigo).toBe('SEC');
    expect(planIdiomas[1].areaCodigo).toBe('DG');

    // Ficha TUPA SUZ26-035 actualizada a modalidad única físico digitalizado (sin DG ni DNIe en SIGD)
    const suz35 = obtenerResultadoFinalProcedimiento('SUZ26-035');
    expect(suz35?.firmantesEsperados).toContain('Coordinador');
    expect(suz35?.firmantesEsperados).toContain('Secretaría Académica');
    expect(suz35?.requiereFirmaDigital).toBe(false);
    expect(suz35?.requiereIntervencionDG).toBe(false);
    expect(suz35?.responsableCierre).toBe('SEC');
  });

  it('valida estados de firma, bloquea falso positivo sin plan válido y formatea etiquetas institucionales sin nombres genéricos', () => {
    // 1. Documento sin plan de firma válido (0 firmantes) JAMÁS se considera firmado por tener 0 pendientes
    const sinPlan = reconstruirPlanFirmasDesdeEventos([], [
      { tipoEvento: 'FIRMA_TECNICA_DEMO_COMPLETADA', detalle: '{}', actorId: '11111111-1111-4111-8111-111111111111' },
    ]);
    expect(sinPlan.firmantes).toHaveLength(0);
    expect(sinPlan.firmasCompletadas).toBe(0);
    expect(sinPlan.firmasPendientes).toBe(0);
    expect(sinPlan.finalizacionTecnicaDemo).toBe(false);

    // 2. Documento con firma parcial (1/2) permanece pendiente y señala Orden 2
    const parcial = reconstruirPlanFirmasDesdeEventos(
      [
        {
          orden: 1,
          rolEsperado: 'Coordinador(a) del Programa de Estudios — Contabilidad',
          usuarioId: '720325e3-49ad-4718-b063-56be2e40a132',
          nombre: 'Coordinador Contabilidad Demo Institucional',
          cargo: 'Coordinador Académico',
          areaCodigo: 'COORD_CONT',
          obligatorio: true,
          estadoFirma: 'PENDIENTE',
        },
        {
          orden: 2,
          rolEsperado: 'Director General',
          usuarioId: 'be788593-ae8e-4242-ae0c-76115e066d33',
          nombre: 'Firmante DEMO DNIe Físico',
          cargo: 'Director General',
          areaCodigo: 'DG',
          obligatorio: true,
          estadoFirma: 'PENDIENTE',
        },
      ],
      [
        {
          tipoEvento: 'PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION',
          actorId: '720325e3-49ad-4718-b063-56be2e40a132',
          detalle: JSON.stringify({ firmanteOrden: 1, sha256PdfFirmado: 'b'.repeat(64) }),
        },
      ],
    );
    expect(parcial.firmasCompletadas).toBe(1);
    expect(parcial.firmasPendientes).toBe(1);
    expect(parcial.finalizacionTecnicaDemo).toBe(false);
    expect(parcial.siguienteFirmante?.orden).toBe(2);

    // 3. Etiquetas institucionales limpias (jamás muestra "Firmante DEMO DNIe Físico")
    expect(formatearEtiquetaFirmanteInstitucional(parcial.siguienteFirmante!)).toBe('Director General');
    expect(formatearEtiquetaFirmanteInstitucional(parcial.firmantes[0])).toBe('Coordinador de Contabilidad');
    expect(
      formatearEtiquetaFirmanteInstitucional({
        rolEsperado: 'Secretario Académico',
        cargo: 'Secretario Académico',
        areaCodigo: 'SEC',
        nombre: 'Secretaría Académica Demo Institucional',
      }),
    ).toBe('Secretario Académico');

    // 4. Documento con 2/2 firmas válidas completa firma (finalizacionTecnicaDemo = true, 0 pendientes)
    const completo = reconstruirPlanFirmasDesdeEventos(parcial.firmantes, [
      {
        tipoEvento: 'PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION',
        actorId: '720325e3-49ad-4718-b063-56be2e40a132',
        detalle: JSON.stringify({ firmanteOrden: 1, sha256PdfFirmado: 'b'.repeat(64) }),
      },
      {
        tipoEvento: 'PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION',
        actorId: 'be788593-ae8e-4242-ae0c-76115e066d33',
        detalle: JSON.stringify({ firmanteOrden: 2, sha256PdfFirmado: 'c'.repeat(64) }),
      },
    ]);
    expect(completo.firmasCompletadas).toBe(2);
    expect(completo.firmasPendientes).toBe(0);
    expect(completo.finalizacionTecnicaDemo).toBe(true);
    expect(completo.siguienteFirmante).toBeNull();
  });

  it('correspondencia exacta de resultados finales en SUZ26-047, 049, 054, 055, 056, 063 y 064 sin desfase', () => {
    const r047 = obtenerResultadoFinalProcedimiento('SUZ26-047');
    expect(r047?.nombreResultadoFinal).toMatch(/Admisión 2026/i);
    expect(r047?.requiereIntervencionDG).toBe(false);
    expect(r047?.tipoDocumentoResultado).toBe('CONSTANCIA');

    const r049 = obtenerResultadoFinalProcedimiento('SUZ26-049');
    expect(r049?.nombreResultadoFinal).toMatch(/Admisión 2026.*Titulados/i);
    expect(r049?.requiereIntervencionDG).toBe(false);
    expect(r049?.tipoDocumentoResultado).toBe('CONSTANCIA');

    const r054 = obtenerResultadoFinalProcedimiento('SUZ26-054');
    expect(r054?.nombreResultadoFinal).toMatch(/Convalidación entre Planes de Estudios/i);
    expect(r054?.requiereIntervencionDG).toBe(true);
    expect(r054?.tipoDocumentoResultado).toBe('RESOLUCION_DIRECTORAL');

    const r055 = obtenerResultadoFinalProcedimiento('SUZ26-055');
    expect(r055?.nombreResultadoFinal).toMatch(/Convalidación por Unidades de Competencia/i);
    expect(r055?.requiereIntervencionDG).toBe(true);
    expect(r055?.tipoDocumentoResultado).toBe('RESOLUCION_DIRECTORAL');

    const r056 = obtenerResultadoFinalProcedimiento('SUZ26-056');
    expect(r056?.nombreResultadoFinal).toMatch(/Devolución de Expediente/i);
    expect(r056?.requiereIntervencionDG).toBe(false);
    expect(r056?.tipoDocumentoResultado).toBe('ACTA');

    const r063 = obtenerResultadoFinalProcedimiento('SUZ26-063');
    expect(r063?.nombreResultadoFinal).toMatch(/Reserva de Matrícula/i);
    expect(r063?.requiereIntervencionDG).toBe(true);
    expect(r063?.tipoDocumentoResultado).toBe('RESOLUCION_DIRECTORAL');

    const r064 = obtenerResultadoFinalProcedimiento('SUZ26-064');
    expect(r064?.nombreResultadoFinal).toMatch(/Licencia de Estudios/i);
    expect(r064?.requiereIntervencionDG).toBe(true);
    expect(r064?.tipoDocumentoResultado).toBe('RESOLUCION_DIRECTORAL');
  });

  it('obtenerDisponibilidadAutorizada reporta PENDIENTE_PAGO y codigo de orden cuando existe orden sin cobro aun', async () => {
    const expId = '11111111-1111-4111-8111-111111111111';
    const userId = '22222222-2222-4222-8222-222222222222';
    const poolMock = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_doc.expediente e')) {
          return {
            rows: [
              {
                expediente_id: expId,
                solicitante_id: '33333333-3333-4333-8333-333333333333',
                codigo_expediente: 'EXP-2026-000047',
                tipo_tramite_codigo: 'SUZ26-019',
                sesion_hash: null,
              },
            ],
          };
        }
        if (sql.includes('FROM sigd_auth.cuenta_usuario')) {
          return { rows: [{ ok: false }] };
        }
        if (sql.includes('FROM sigd_tra.disponibilidad_tramite d')) {
          return {
            rows: [
              {
                id: '44444444-4444-4444-8444-444444444444',
                area_codigo: 'COORD_MFOR',
                area_nombre: 'Coordinación de Manejo Forestal',
                estado_disponibilidad: 'DISPONIBLE',
              },
            ],
          };
        }
        if (sql.includes('FROM sigd_tes.aplicacion_pago ap')) {
          return {
            rows: [
              {
                estado: 'PENDIENTE_PAGO',
                orden_id: '55555555-5555-4555-8555-555555555555',
                orden_codigo: 'OP-55555555',
              },
            ],
          };
        }
        return { rows: [] };
      }),
    };

    const res: any = await obtenerDisponibilidadAutorizada(poolMock as any, expId, {
      idUsuario: userId,
      roles: ['COORDINADOR_AREA'],
    });
    expect(res.aplicaDisponibilidad).toBe(true);
    expect(res.pagoEstado).toBe('PENDIENTE_PAGO');
    expect(res.ordenPagoCodigo).toBe('OP-55555555');
  });
});
