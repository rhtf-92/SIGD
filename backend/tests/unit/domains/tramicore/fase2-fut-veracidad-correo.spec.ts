import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import {
  DECLARACION_VERACIDAD_ES_OFICIAL,
  DECLARACION_VERACIDAD_TEXTO_COMPLETO,
  DECLARACION_VERACIDAD_TEXTO_SHA256,
  DECLARACION_VERACIDAD_VERSION,
  obtenerDeclaracionVeracidadVigente,
} from '../../../../src/domains/tramicore/declaracionVeracidad.js';
import {
  formatearDatosParticularesParaFut,
  resolverCamposParticularesTupa,
  validarDatosProcedimientoPermitidos,
} from '../../../../src/domains/tramicore/futCamposProcedimiento.js';
import {
  cargarInsigniaSuizaPng,
  generarFutPdfInstitucional,
} from '../../../../src/domains/tramicore/futPdf.service.js';
import { generarCargoRecepcionPdfInstitucional } from '../../../../src/domains/tramicore/cargoRecepcionPdf.service.js';
import { construirRequerimientosYAnexosProcedimiento } from '../../../../src/domains/tramicore/requerimientosAnexosTupa.service.js';
import { CATALOGO_DOCUMENTAL_TUPA_2026 } from '../../../../src/domains/tramicore/catalogoDocumentalTupa2026.js';
import { enviarCorreoFutExpediente } from '../../../../src/domains/tramicore/futAutomatico.service.js';
import { radicacionVirtualSchema } from '../../../../src/domains/tramicore/tramites.schemas.js';
import { radicacionPublicaSchema } from '../../../../src/domains/tramicore/radicacionPublica.schemas.js';
import { EmailService } from '../../../../src/domains/identicore/email.service.js';

/** Extrae el texto legible de todos los content streams de un PDF generado con pdf-lib. */
async function extraerTextoPdf(bytes: Buffer): Promise<string> {
  const pdf = await PDFDocument.load(bytes);
  const fragmentos: string[] = [];
  for (const [, obj] of pdf.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream) {
      const subtype = obj.dict.get(PDFName.of('Subtype'));
      if (subtype instanceof PDFName && subtype.decodeText() === 'Image') continue;
      let raw = Buffer.from(obj.contents);
      const filter = obj.dict.get(PDFName.of('Filter'));
      if (filter instanceof PDFName && filter.decodeText() === 'FlateDecode') {
        try {
          raw = zlib.inflateSync(raw);
        } catch {
          continue;
        }
      }
      const txt = raw.toString('latin1');
      // Extraer literales PDF (...) y hex <...> usados por pdf-lib en operadores Tj/TJ
      for (const m of txt.matchAll(/\(([^()]*)\)/g)) {
        fragmentos.push(m[1].replace(/\\([()\\])/g, '$1'));
      }
      for (const m of txt.matchAll(/<([0-9A-Fa-f]{4,})>/g)) {
        try {
          const buf = Buffer.from(m[1], 'hex');
          fragmentos.push(buf.toString('latin1'));
        } catch {
          // ignorar
        }
      }
    }
  }
  return fragmentos.join(' ');
}

async function contarImagenesIncrustadas(bytes: Buffer): Promise<number> {
  const pdf = await PDFDocument.load(bytes);
  let count = 0;
  for (const [, obj] of pdf.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream) {
      const subtype = obj.dict.get(PDFName.of('Subtype'));
      if (subtype instanceof PDFName && subtype.decodeText() === 'Image') {
        count += 1;
      }
    }
  }
  return count;
}

const UUID_TUPA = '11111111-1111-4111-8111-111111111111';

describe('FASE 2 — FUT Automático, Declaración de Veracidad y Correo', () => {
  it('expone una declaración de veracidad versionada, transparente y marcada como propuesta pendiente de aprobación oficial', () => {
    const decl = obtenerDeclaracionVeracidadVigente();
    expect(decl.version).toBe(DECLARACION_VERACIDAD_VERSION);
    expect(decl.esTextoOficialAprobado).toBe(false);
    expect(DECLARACION_VERACIDAD_ES_OFICIAL).toBe(false);
    expect(decl.textoSha256).toBe(DECLARACION_VERACIDAD_TEXTO_SHA256);
    expect(decl.textoSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(decl.textoCompleto.length).toBeGreaterThan(200);
    expect(decl.notaInstitucional).toMatch(/aprobaci[oó]n/i);
  });

  it('exige declaracionVeracidad=true tanto en radicación externa sin cuenta como en radicación de usuario interno', () => {
    const baseInterna = {
      asunto: 'Solicitud de certificado de estudios superiores completos',
      idTipoTramiteTupa: UUID_TUPA,
      tipoDocumento: 'DNI' as const,
      numeroDocumento: '74123456',
      nombreSolicitante: 'Elena Ríos Paredes',
      correo: 'elena.rios@example.edu.pe',
      totalFolios: 0,
      documentos: [],
    };

    expect(radicacionVirtualSchema.safeParse(baseInterna).success).toBe(false);
    expect(radicacionVirtualSchema.safeParse({ ...baseInterna, declaracionVeracidad: false }).success).toBe(false);
    expect(radicacionVirtualSchema.safeParse({ ...baseInterna, declaracionVeracidad: true }).success).toBe(true);

    const basePublica = {
      ...baseInterna,
      nombres: 'Elena',
      apellidos: 'Ríos Paredes',
      telefono: '961234567',
      aceptaTerminos: true as const,
    };

    expect(radicacionPublicaSchema.safeParse(basePublica).success).toBe(false);
    expect(radicacionPublicaSchema.safeParse({ ...basePublica, declaracionVeracidad: false }).success).toBe(false);
    expect(radicacionPublicaSchema.safeParse({ ...basePublica, declaracionVeracidad: true }).success).toBe(true);
  });

  it('adapta campos particulares dinámicamente según tipo de procedimiento TUPA sin mezclar campos ajenos ni vacíos', () => {
    const camposCert = resolverCamposParticularesTupa('SUZ26-035', 'Certificado de Estudios Superiores', 'Secretaría Académica');
    const camposIngles = resolverCamposParticularesTupa('SUZ26-006', 'Certificado de Inglés', 'Centro de Idiomas');
    const camposSuficiencia = resolverCamposParticularesTupa('SUZ26-009', 'Examen de Suficiencia de Inglés y/o Portugués', 'Centro de Idiomas');
    const camposVenta = resolverCamposParticularesTupa('SUZ26-019', 'Venta de Mangos', 'Producción');
    const camposAlquiler = resolverCamposParticularesTupa('SUZ26-012', 'Alquiler de Retroproyector', 'Servicios');

    // Certificado de Inglés no pide idioma, nivel ni periodo (idioma='Inglés' implícito)
    expect(camposIngles.camposParticulares).toHaveLength(0);
    expect(camposIngles.valoresInternosImplicitos?.idioma).toBe('Inglés');
    expect(validarDatosProcedimientoPermitidos('SUZ26-006', { nivelAcademico: 'Básico' })).not.toBeNull();

    // Examen de Suficiencia solo admite Inglés o Portugués (NO Japonés)
    const campoIdiomaSuf = camposSuficiencia.camposParticulares.find((c) => c.clave === 'idioma');
    expect(campoIdiomaSuf?.opciones).toEqual(['Inglés', 'Portugués']);
    expect(validarDatosProcedimientoPermitidos('SUZ26-009', { idioma: 'Japonés' })).not.toBeNull();
    expect(validarDatosProcedimientoPermitidos('SUZ26-009', { idioma: 'Inglés' })).toBeNull();

    // Ventas y Alquileres solo piden campos propios y rechazan campos académicos
    expect(camposCert.camposParticulares).toHaveLength(0);
    expect(camposVenta.camposParticulares.map((c) => c.clave)).toContain('cantidadSolicitada');
    expect(validarDatosProcedimientoPermitidos('SUZ26-019', { semestreOCiclo: 'III' })).not.toBeNull();
    expect(camposAlquiler.camposParticulares.map((c) => c.clave)).toContain('fechaSolicitada');

    // Solo incluye campos pertinentes efectivamente proporcionados por el solicitante
    const formateadosCert = formatearDatosParticularesParaFut(
      'SUZ26-035',
      { turno: '' },
      'Arquitectura de Plataformas y Servicios de Tecnologías de la Información',
    );
    expect(formateadosCert.some((d) => d.etiqueta.includes('Programa') && d.valor.includes('Arquitectura'))).toBe(true);
    expect(formateadosCert.some((d) => d.valor.trim() === '')).toBe(false);

    // Ventas nunca incluyen campos académicos aunque llegue un programaNombre de área productiva
    const formateadosVenta = formatearDatosParticularesParaFut(
      'SUZ26-019',
      { cantidadSolicitada: '2', unidadMedida: 'Ciento (100 unidades)' },
      'Manejo Forestal',
    );
    expect(formateadosVenta.some((d) => /programa/i.test(d.etiqueta))).toBe(false);
    expect(formateadosVenta.some((d) => d.valor === '2')).toBe(true);
  });

  it('genera FUT PDF institucional A4 con insignia oficial, SHA-256 exacto y correspondencia total con los datos del formulario', async () => {
    const insignia = cargarInsigniaSuizaPng();
    expect(insignia).not.toBeNull();
    expect(insignia!.byteLength).toBeGreaterThan(1000);

    const generado = await generarFutPdfInstitucional({
      cut: 'EXP-2026-000777',
      numeroExpediente: 'EXP-2026-000777',
      fechaPresentacionEfectiva: new Date('2026-05-12T15:30:00.000Z'),
      fechaRadicacionLegal: new Date('2026-05-12T15:30:00.000Z'),
      diferidoPorCorte: false,
      canalRadicacion: 'MESA_VIRTUAL_PUBLICA',
      procedimientoCodigo: 'SUZ26-035',
      procedimientoNumero: '035',
      procedimientoNombre: 'Certificado de Estudios Superiores',
      procedimientoRubro: 'Servicios Académicos',
      unidadResponsable: 'Secretaría Académica',
      plazoDias: 5,
      silencioAdministrativo: 'POSITIVO',
      costoFuente: 'S/ 25.00',
      solicitanteTipoDoc: 'DNI',
      solicitanteNumeroDoc: '45891234',
      solicitanteNombre: 'CARLOS ALBERTO MENDOZA VELA',
      solicitanteCorreo: 'carlos.mendoza@example.pe',
      solicitanteTelefono: '961445566',
      solicitanteDomicilio: 'Jr. Coronel Portillo 420, Callería, Pucallpa',
      asunto: 'Solicito emisión de Certificado de Estudios Superiores completos',
      descripcionSolicitud: 'Requiero el certificado de los seis ciclos aprobados para trámite de titulación.',
      datosParticulares: [
        { etiqueta: 'Programa de Estudios / Carrera', valor: 'Contabilidad' },
        { etiqueta: 'Periodo o Año Académico', valor: '2023-I a 2025-II' },
      ],
      requisitosTupaAplicables: [{ nombre: 'Fotografía tamaño pasaporte', obligatorio: true }],
      anexosPresentados: [
        { nombreArchivo: 'foto_pasaporte.pdf', paginas: 1, tamanoBytes: 42000, clasificacion: 'EXPEDIENTE' },
      ],
      veracidadAceptadaEn: new Date('2026-05-12T15:30:00.000Z'),
      veracidadVersion: DECLARACION_VERACIDAD_VERSION,
      veracidadTexto: DECLARACION_VERACIDAD_TEXTO_COMPLETO,
      veracidadTextoSha256: DECLARACION_VERACIDAD_TEXTO_SHA256,
      veracidadEsOficial: false,
      enlaceConsultaPublica: 'http://127.0.0.1:5179/tramites/consulta-publica/EXP-2026-000777',
    });

    expect(generado.bytes.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(generado.plantillaVersion).toBe('FUT-IESTP-SUIZA-2026-V3');
    expect(generado.paginas).toBeGreaterThanOrEqual(1);
    expect(generado.tamanoBytes).toBe(generado.bytes.byteLength);
    expect(generado.sha256).toBe(crypto.createHash('sha256').update(generado.bytes).digest('hex'));

    // Verifica que la insignia oficial del IESTP Suiza y el QR inferior están incrustados como imágenes XObject
    const imagenes = await contarImagenesIncrustadas(generado.bytes);
    expect(imagenes).toBeGreaterThanOrEqual(2);

    // Verifica correspondencia exacta del contenido renderizado V3 con secciones I..VII, Constancia inferior única y sin repetición arriba
    const texto = await extraerTextoPdf(generado.bytes);
    expect(texto).not.toContain('CARGO DIGITAL');
    expect(texto).toContain('I. RESUMEN DEL PEDIDO (SUMILLA)');
    expect(texto).toContain('CONSTANCIA DE RECEPCI');
    expect(texto).toContain('20154572873');
    expect(texto.match(/EXP-2026-000777/g)).toHaveLength(1);
    expect(texto).toContain('Certificado de Estudios Superiores');
    expect(texto).toContain('CARLOS ALBERTO MENDOZA VELA');
    expect(texto).toContain('45891234');
    expect(texto).toContain('carlos.mendoza@example.pe');
    expect(texto).toContain('Contabilidad');
    expect(texto).toContain('2023-I a 2025-II');
    expect(texto).toContain('foto_pasaporte.pdf');
    expect(texto).toContain('Aceptaci');
    expect(texto).not.toContain('VERACIDAD-IESTP-SUIZA-2026-V1-PROPUESTA');
    expect(texto.toLowerCase()).not.toContain('correo verificado');
    const pdfLoaded = await PDFDocument.load(generado.bytes);
    expect(pdfLoaded.getKeywords()).toContain(DECLARACION_VERACIDAD_VERSION);
  });

  it('NUNCA reporta como enviado un correo en modo SIMULADO y registra NO_CONFIGURADO honestamente', async () => {
    const inserts: Array<{ sql: string; values: unknown[] }> = [];
    const poolMock = {
      query: vi.fn(async (sql: string, values: unknown[] = []) => {
        if (sql.includes('FROM sigd_tra.fut_expediente')) {
          return {
            rows: [{
              fut_id: 'aaaa1111-1111-4111-8111-111111111111',
              expediente_id: 'bbbb2222-2222-4222-8222-222222222222',
              cut: 'EXP-2026-000888',
              numero_expediente: 'EXP-2026-000888',
              procedimiento_codigo: 'SUZ26-035',
              procedimiento_nombre: 'Certificado de Estudios Superiores',
              canal_radicacion: 'MESA_VIRTUAL_PUBLICA',
              solicitante_nombre: 'Rosa Torres',
              solicitante_correo: 'rosa.torres@example.pe',
              s3_bucket: 'sigd-renato-expedientes',
              s3_key: 'expedientes/2026/fut_EXP-2026-000888.pdf',
              creado_en: new Date('2026-05-12T15:30:00.000Z'),
            }],
          };
        }
        if (sql.includes('MAX(intento_numero)')) {
          return { rows: [{ next_intento: 1 }] };
        }
        if (sql.includes('INSERT INTO sigd_tra.fut_envio_correo')) {
          inserts.push({ sql, values });
          return { rows: [{ envio_id: 'cccc3333-3333-4333-8333-333333333333', intentado_en: new Date() }] };
        }
        return { rows: [] };
      }),
    } as unknown as Pool;

    const fakeSimulado = {
      estaConfiguradoGmailApi: () => false,
      estaConfiguradoSmtp: () => false,
      enviar: vi.fn(async () => ({
        messageId: '<simulated@local>',
        response: '250 OK (Simulado)',
        accepted: ['rosa.torres@example.pe'],
        modoEnvio: 'SIMULADO' as const,
        idempotencyKey: 'k',
        destinatarioFinal: 'rosa.torres@example.pe',
        destinatarioOriginal: 'rosa.torres@example.pe',
      })),
    } as unknown as EmailService;

    const res = await enviarCorreoFutExpediente(poolMock, {
      expedienteId: 'bbbb2222-2222-4222-8222-222222222222',
      pdfBytesPrecargados: Buffer.from('%PDF-1.7 test'),
      emailServiceOverride: fakeSimulado,
    });

    expect(res.enviado).toBe(false);
    expect(res.estado).toBe('NO_CONFIGURADO');
    expect(res.proveedor).toBe('NINGUNO');
    expect(res.messageId).toBeNull();
    expect(res.puedeReintentar).toBe(true);
    expect(inserts).toHaveLength(1);
    expect(inserts[0].sql).toContain("'NO_CONFIGURADO'");
  });

  it('maneja fallo real de proveedor SMTP/Gmail y permite reintento exitoso sin duplicar FUT', async () => {
    let intento = 0;
    const registrosEnvio: Array<{ estado: string; intento: number; messageId: string | null }> = [];
    const poolMock = {
      query: vi.fn(async (sql: string, values: unknown[] = []) => {
        if (sql.includes('FROM sigd_tra.fut_expediente')) {
          return {
            rows: [{
              fut_id: 'aaaa1111-1111-4111-8111-111111111111',
              expediente_id: 'bbbb2222-2222-4222-8222-222222222222',
              cut: 'EXP-2026-000889',
              numero_expediente: 'EXP-2026-000889',
              procedimiento_codigo: 'SUZ26-035',
              procedimiento_nombre: 'Certificado de Estudios Superiores',
              canal_radicacion: 'MESA_VIRTUAL_PUBLICA',
              solicitante_nombre: 'Luis Campos',
              solicitante_correo: 'luis.campos@example.pe',
              s3_bucket: 'sigd-renato-expedientes',
              s3_key: 'expedientes/2026/fut_EXP-2026-000889.pdf',
              creado_en: new Date('2026-05-12T15:30:00.000Z'),
            }],
          };
        }
        if (sql.includes('MAX(intento_numero)')) {
          intento += 1;
          return { rows: [{ next_intento: intento }] };
        }
        if (sql.includes('INSERT INTO sigd_tra.fut_envio_correo')) {
          const esEnviado = sql.includes("'ENVIADO'");
          registrosEnvio.push({
            estado: esEnviado ? 'ENVIADO' : 'FALLIDO',
            intento: Number(values[2]),
            messageId: esEnviado ? String(values[6]) : null,
          });
          return { rows: [{ envio_id: `dddd4444-4444-4444-8444-44444444444${intento}`, intentado_en: new Date() }] };
        }
        return { rows: [] };
      }),
    } as unknown as Pool;

    const servicioConFallo = {
      estaConfiguradoGmailApi: () => true,
      estaConfiguradoSmtp: () => false,
      enviar: vi.fn(async () => {
        throw new Error('535 5.7.8 SMTP connection reset');
      }),
    } as unknown as EmailService;

    const intento1 = await enviarCorreoFutExpediente(poolMock, {
      expedienteId: 'bbbb2222-2222-4222-8222-222222222222',
      pdfBytesPrecargados: Buffer.from('%PDF-1.7 test'),
      emailServiceOverride: servicioConFallo,
    });
    expect(intento1.enviado).toBe(false);
    expect(intento1.estado).toBe('FALLIDO');
    expect(intento1.intentoNumero).toBe(1);
    expect(intento1.errorDetalle).toContain('SMTP connection reset');

    const servicioRecuperado = {
      estaConfiguradoGmailApi: () => true,
      estaConfiguradoSmtp: () => false,
      enviar: vi.fn(async (opts: { attachments?: Array<{ filename: string; contentType?: string }> }) => {
        expect(opts.attachments?.[0]?.filename).toBe('FUT_EXP-2026-000889.pdf');
        expect(opts.attachments?.[0]?.contentType).toBe('application/pdf');
        return {
          messageId: 'gmail-msg-198273645',
          response: '250 2.0.0 Gmail API Accepted',
          accepted: ['luis.campos@example.pe'],
          modoEnvio: 'GMAIL_API' as const,
          idempotencyKey: 'k2',
          destinatarioFinal: 'luis.campos@example.pe',
          destinatarioOriginal: 'luis.campos@example.pe',
        };
      }),
    } as unknown as EmailService;

    const intento2 = await enviarCorreoFutExpediente(poolMock, {
      expedienteId: 'bbbb2222-2222-4222-8222-222222222222',
      pdfBytesPrecargados: Buffer.from('%PDF-1.7 test'),
      emailServiceOverride: servicioRecuperado,
    });
    expect(intento2.enviado).toBe(true);
    expect(intento2.estado).toBe('ENVIADO');
    expect(intento2.intentoNumero).toBe(2);
    expect(intento2.proveedor).toBe('GMAIL_API');
    expect(intento2.messageId).toBe('gmail-msg-198273645');
    expect(registrosEnvio).toEqual([
      { estado: 'FALLIDO', intento: 1, messageId: null },
      { estado: 'ENVIADO', intento: 2, messageId: 'gmail-msg-198273645' },
    ]);
  });

  it('construye configuración individual de Requerimientos vs Anexos para los 72 procedimientos TUPA sin confundir pago con anexo ni incluir FUT manual', () => {
    expect(CATALOGO_DOCUMENTAL_TUPA_2026).toHaveLength(72);
    const categoriasEncontradas = new Set<string>();

    for (const proc of CATALOGO_DOCUMENTAL_TUPA_2026) {
      const activos = [...proc.requisitos, ...proc.anexos].map((r) => ({
        id: r.id,
        codigo: r.codigo,
        nombre: r.nombre,
        descripcion: r.descripcion,
        obligatorio: r.obligatorio,
        clasificacion: r.clasificacion,
        formatosAdmitidos: r.formatosAdmitidos,
      }));
      const cfg = construirRequerimientosYAnexosProcedimiento({
        codigo: proc.codigoInterno,
        denominacion: proc.nombre,
        condicionFinanciera: /gratuit|0\.00/i.test(proc.costoFuente) ? 'GRATUITO' : 'SUJETO_PAGO',
        requisitosDocumentalesActivos: activos,
      });

      categoriasEncontradas.add(cfg.categoria);
      expect(cfg.requerimientosProcedimiento.length).toBeGreaterThanOrEqual(1);
      // Ningún anexo puede ser FUT manual ni COMPROBANTE_PAGO
      expect(cfg.anexosProcedimiento.some((a) => a.codigo === 'FUT' || a.codigo === 'COMPROBANTE_PAGO')).toBe(false);
      // Si hay requerimiento de pago, no exige archivo adjunto (lo verifica Tesorería)
      const reqPago = cfg.requerimientosProcedimiento.find((r) => r.codigo === 'DERECHO_TRAMITACION_TESORERIA');
      if (reqPago) {
        expect(reqPago.requiereArchivoAdjunto).toBe(false);
        expect(reqPago.formaCumplimiento).toBe('VERIFICACION_TESORERIA');
      }
    }

    expect(categoriasEncontradas.has('ACADEMICO_ADMINISTRATIVO')).toBe(true);
    expect(categoriasEncontradas.has('CENTRO_IDIOMAS')).toBe(true);
    expect(categoriasEncontradas.has('VENTA_SERVICIO_PRODUCTIVO')).toBe(true);
    expect(categoriasEncontradas.has('ALQUILER')).toBe(true);
  });

  it('genera Cargo de Recepción PDF independiente con insignia oficial, datos del operador y marca DEMO cuando corresponde', async () => {
    const cargo = await generarCargoRecepcionPdfInstitucional({
      numeroCargo: 'CRG-2026-000555',
      cut: 'EXP-2026-000555',
      numeroExpediente: 'EXP-2026-000555',
      solicitanteNombre: 'MARIA ELENA VASQUEZ RUIZ',
      solicitanteDocumento: 'DNI 44556677',
      procedimientoCodigo: 'SUZ26-006',
      procedimientoNombre: 'Certificado de Inglés',
      fechaHoraRecepcion: new Date('2026-05-12T16:10:00.000Z'),
      operadorNombreCompleto: 'CARLA PATRICIA RIOS SALAZAR',
      operadorCargo: 'Operador de Mesa de Partes',
      areaAtencionNombre: 'Mesa de Partes',
      estadoRecepcion: 'RECEPCIONADO',
      canalRecepcion: 'MESA_VIRTUAL',
      observaciones: 'Documentos verificados conformes en Mesa de Partes.',
      esDemo: true,
    });

    expect(cargo.bytes.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(cargo.sha256).toBe(crypto.createHash('sha256').update(cargo.bytes).digest('hex'));
    expect(await contarImagenesIncrustadas(cargo.bytes)).toBeGreaterThanOrEqual(1);
    const texto = await extraerTextoPdf(cargo.bytes);
    expect(texto).toContain('CRG-2026-000555');
    expect(texto).toContain('EXP-2026-000555');
    expect(texto).toContain('CARLA PATRICIA RIOS SALAZAR');
    expect(texto).toContain('Operador de Mesa de Partes');
    expect(texto).toContain('DEMOSTRACION');
  });

  it('persiste reintento M62 en fut_envio_correo con intento siguiente y protege la transacción con SAVEPOINT si falla maestro', async () => {
    const consultasClient: string[] = [];
    const insertsLegacy: Array<{ intento: number; estado: string; messageId: string }> = [];
    let notifEstado = 'PENDIENTE';

    const clientMock = {
      query: vi.fn(async (sql: string, values: unknown[] = []) => {
        consultasClient.push(sql);
        if (sql.includes('FROM sigd_tra.notificacion_correo_evento')) {
          return { rows: [] };
        }
        if (sql.includes('INSERT INTO sigd_tra.notificacion_correo_evento_maestro')) {
          expect(sql).toContain('$4::text');
          throw new Error('simulated maestro lock error');
        }
        if (sql.includes('INSERT INTO sigd_tra.notificacion_correo_evento')) {
          return { rows: [{ notificacion_id: 'eeeeeeee-1111-4111-8111-111111111111' }] };
        }
        if (sql.includes('UPDATE sigd_tra.notificacion_correo_evento')) {
          notifEstado = 'ENVIANDO';
          return { rowCount: 1 };
        }
        if (sql.includes('to_regclass')) {
          return { rows: [{ t: 'sigd_tra.notificacion_correo_evento_maestro' }] };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };

    const poolMock = {
      connect: vi.fn(async () => clientMock),
      query: vi.fn(async (sql: string, values: unknown[] = []) => {
        if (sql.includes('FROM sigd_tra.fut_expediente')) {
          return {
            rows: [{
              fut_id: 'aaaa1111-1111-4111-8111-111111111111',
              expediente_id: 'bbbb2222-2222-4222-8222-222222222222',
              cut: 'EXP-2026-000049',
              numero_expediente: 'EXP-2026-000049',
              procedimiento_codigo: 'SUZ26-035',
              procedimiento_nombre: 'Certificado de Estudios Superiores (6 semestres)',
              canal_radicacion: 'MESA_VIRTUAL_PUBLICA',
              solicitante_nombre: 'Gabriela Fernanda Ríos Mendoza',
              solicitante_correo: 'jacobomartelluz@gmail.com',
              s3_bucket: 'sigd-expedientes',
              s3_key: 'expedientes/2026/fut_EXP-2026-000049.pdf',
              creado_en: new Date('2026-12-09T19:11:31.391Z'),
            }],
          };
        }
        if (sql.includes('MAX(intento_numero)')) {
          return { rows: [{ next_intento: 2 }] };
        }
        if (sql.includes("to_regclass('sigd_tra.notificacion_correo_evento')")) {
          return { rows: [{ tabla: 'sigd_tra.notificacion_correo_evento' }] };
        }
        if (sql.includes("to_regclass('sigd_tra.notificacion_correo_evento_maestro')")) {
          return { rows: [{ t: 'sigd_tra.notificacion_correo_evento_maestro' }] };
        }
        if (sql.includes('UPDATE sigd_tra.notificacion_correo_evento')) {
          notifEstado = 'ACEPTADO_GMAIL';
          return { rows: [{ actualizado_en: new Date() }] };
        }
        if (sql.includes('INSERT INTO sigd_tra.fut_envio_correo')) {
          insertsLegacy.push({
            intento: Number(values[2]),
            estado: String(values[5]),
            messageId: String(values[7]),
          });
          return { rows: [] };
        }
        return { rows: [] };
      }),
    } as unknown as Pool;

    const gmailMock = {
      estaConfiguradoGmailApi: () => true,
      estaConfiguradoSmtp: () => false,
      enviar: vi.fn(async () => ({
        messageId: '<gmail-api-retry-ok@gmail.com>',
        response: '200 OK Gmail API (id=retryok)',
        accepted: ['jacobomartelluz@gmail.com'],
        modoEnvio: 'GMAIL_API' as const,
        idempotencyKey: 'k-retry',
        destinatarioFinal: 'jacobomartelluz@gmail.com',
        destinatarioOriginal: 'jacobomartelluz@gmail.com',
      })),
    } as unknown as EmailService;

    const res = await enviarCorreoFutExpediente(poolMock, {
      expedienteId: 'bbbb2222-2222-4222-8222-222222222222',
      pdfBytesPrecargados: Buffer.from('%PDF-1.7 retry'),
      emailServiceOverride: gmailMock,
    });

    expect(consultasClient).toContain('SAVEPOINT sp_sync_maestro_correo');
    expect(consultasClient).toContain('ROLLBACK TO SAVEPOINT sp_sync_maestro_correo');
    expect(consultasClient).toContain('COMMIT');
    expect(notifEstado).toBe('ACEPTADO_GMAIL');
    expect(res.intentoNumero).toBe(2);
    expect(res.estado).toBe('ACEPTADO_GMAIL');
    expect(insertsLegacy).toEqual([
      { intento: 2, estado: 'ENVIADO', messageId: '<gmail-api-retry-ok@gmail.com>' },
    ]);
  });
});
