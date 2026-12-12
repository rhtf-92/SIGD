import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { describe, expect, it, vi } from 'vitest';
import type { Pool, PoolClient } from 'pg';
import crearFirmaRouter from '../../../../src/domains/docucore/firma.controller.js';
import { ServicioFirmaService } from '../../../../src/domains/docucore/firma.service.js';
import { InMemoryFirmaSessionStore } from '../../../../src/domains/docucore/firmaSession.store.js';
import { InMemoryAlmacenDocumentosFirmables } from '../../../../src/domains/docucore/documentoFirmable.store.js';
import { RefirmaGatewayService } from '../../../../src/domains/docucore/refirmaGateway.service.js';
import { entregarYConcluirCertificadoEstudios } from '../../../../src/domains/docucore/certificadoEstudios.service.js';
import {
  consultarBandejaDocumental,
  type ActorFlujoDocumental,
  type FirmantePlanDTO,
} from '../../../../src/domains/docucore/flujoDocumental.service.js';

let actorHeaderActual: { id: string; nombre: string; documento: string; roles: string[]; area: string } = {
  id: '00000000-0000-0000-0000-000000000301',
  nombre: 'Coordinador DSI Demo',
  documento: '76866377',
  roles: ['COORDINADOR_AREA'],
  area: 'COORD_DSI',
};

vi.mock('../../../../src/core/auth/auth.guard.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../src/core/auth/auth.guard.js')>();
  return {
    ...actual,
    resolverIdentidad: () => ({
      idUsuario: actorHeaderActual.id,
      roles: actorHeaderActual.roles,
      contextoId: undefined,
      sesionId: '00000000-0000-0000-0000-000000000999',
      tokenVersion: 1,
    }),
    obtenerAutorizacionCuenta: async () => ({
      roles: actorHeaderActual.roles,
      permisos: ['DOC_FIRMAR'],
      contextoRevocado: false,
      requiereSeleccionContexto: false,
    }),
    verificarFacultadFirma: async () => ({
      puedeFirmar: true,
      facultadGlobal: true,
      tipoAutoridad: 'TITULAR',
    }),
  };
});

const EXP_ID = '4a671288-89d3-4dec-a0c8-17c75d7aef3d';
const CERT_ID = 'a6be254c-4610-40c2-9fd0-8b7ac1043bed';
const DOC_ID = '5a0e0bae-e296-43e6-ba09-b4c101d75f2d';
const USER_COORD_DSI = '00000000-0000-0000-0000-000000000301';
const USER_COORD_CONT = '00000000-0000-0000-0000-000000000302';
const USER_DG = '00000000-0000-0000-0000-000000000303';
const USER_SEC = '00000000-0000-0000-0000-000000000304';

const OPENSSL_BIN = fs.existsSync('C:\\Program Files\\Git\\usr\\bin\\openssl.exe')
  ? 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe'
  : 'openssl';

function generarCertificadoPruebasDni(dni: string, nombre: string): { keyPath: string; certPath: string; caCert: string; dir: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sigd-cert-est-'));
  const caKey = path.join(dir, 'ca.key');
  const caCert = path.join(dir, 'ca.crt');
  const keyPath = path.join(dir, 'signer.key');
  const csrPath = path.join(dir, 'signer.csr');
  const certPath = path.join(dir, 'signer.crt');
  execFileSync(OPENSSL_BIN, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', caKey, '-out', caCert, '-days', '365', '-subj', '/C=PE/O=RENIEC-TEST/CN=ECEP-TEST-CA'], { stdio: 'pipe' });
  execFileSync(OPENSSL_BIN, ['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyPath, '-out', csrPath, '-subj', `/C=PE/SN=${nombre}/serialNumber=PNOPE-${dni}/CN=${nombre} ${dni}`], { stdio: 'pipe' });
  execFileSync(OPENSSL_BIN, ['x509', '-req', '-in', csrPath, '-CA', caCert, '-CAkey', caKey, '-CAcreateserial', '-out', certPath, '-days', '365'], { stdio: 'pipe' });
  return { keyPath, certPath, caCert, dir };
}

function anexarFirmaPadesIncremental(pdfBase: Buffer, keyPath: string, certPath: string, caCert: string, indice: number): Buffer {
  const espacioHex = 24576;
  const despuesContents = Buffer.from('> >>\nendobj\n%%EOF\n', 'latin1');
  let brStr = '[0 000000 000000 000000]';
  for (let i = 0; i < 3; i++) {
    const antes = Buffer.from(
      `\n${100 + indice} 0 obj\n<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /ETSI.CAdES.detached /ByteRange ${brStr} /Contents <`,
      'latin1',
    );
    const off1 = pdfBase.length + antes.length - 1;
    const off2 = off1 + espacioHex + 2;
    brStr = `[0 ${off1} ${off2} ${despuesContents.length - 1}]`;
  }
  const antesDef = Buffer.from(
    `\n${100 + indice} 0 obj\n<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /ETSI.CAdES.detached /ByteRange ${brStr} /Contents <`,
    'latin1',
  );
  const rango1 = Buffer.concat([pdfBase, antesDef]).subarray(0, pdfBase.length + antesDef.length - 1);
  const rango2 = despuesContents.subarray(1);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sigd-cms-'));
  const inFile = path.join(dir, 'in.bin');
  const outFile = path.join(dir, 'sig.der');
  fs.writeFileSync(inFile, Buffer.concat([rango1, rango2]));
  const cmsArgs = [
    'cms', '-sign', '-binary', '-in', inFile,
    '-signer', certPath, '-inkey', keyPath, '-certfile', caCert,
    '-outform', 'DER', '-out', outFile, '-md', 'sha256',
  ];
  try {
    execFileSync(OPENSSL_BIN, [...cmsArgs, '-cades'], { stdio: 'pipe' });
  } catch {
    execFileSync(OPENSSL_BIN, cmsArgs, { stdio: 'pipe' });
  }
  const cmsHex = fs.readFileSync(outFile).toString('hex').padEnd(espacioHex, '0');
  fs.rmSync(dir, { recursive: true, force: true });
  return Buffer.concat([pdfBase, antesDef, Buffer.from(cmsHex, 'latin1'), despuesContents]);
}

async function generarPdfBaseMinimo(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText('Certificado de Estudios Superiores DSI — EXP-2026-000011', { x: 40, y: 780, size: 12, font });
  return Buffer.from(await doc.save({ useObjectStreams: false }));
}

describe('SUZ26-035 — Doble firma secuencial sincronizada (Certificado Estudios + DocuCore + Entrega)', () => {
  it('impone orden estricto (Coord DSI -> DG), bloquea otras carreras/repeticiones/entrega parcial, preserva 1ra firma y concluye con entrega idempotente', async () => {
    const pdfBase = await generarPdfBaseMinimo();
    const shaBase = createHash('sha256').update(pdfBase).digest('hex');
    const certDnie = generarCertificadoPruebasDni('61006146', 'SALAS ORMERO GERIC ALDAIR');

    const custodiaMem = new Map<string, Buffer>([
      ['certificados-estudios/EST-2026-0010.pdf', pdfBase],
    ]);

    const firmantesPlan: FirmantePlanDTO[] = [
      {
        orden: 1,
        rolEsperado: 'Coordinador(a) del Programa de Estudios — Desarrollo de Sistemas de Información',
        usuarioId: USER_COORD_DSI,
        nombre: 'Coordinador DSI Demo',
        cargo: 'Coordinador Académico',
        areaCodigo: 'COORD_DSI',
        obligatorio: true,
        estadoFirma: 'PENDIENTE',
        tipoAutoridad: 'OPERATIVO_COMPETENTE',
        motivo: 'Conformidad académica',
      },
      {
        orden: 2,
        rolEsperado: 'Director General',
        usuarioId: USER_DG,
        nombre: 'Director General Demo',
        cargo: 'Director General',
        areaCodigo: 'DG',
        obligatorio: true,
        estadoFirma: 'PENDIENTE',
        tipoAutoridad: 'DIRECTOR',
        motivo: 'Aprobación del certificado académico',
      },
    ];

    const preparacionJson = JSON.stringify({
      origenEspecializado: 'CERTIFICADO_ESTUDIOS_SUPERIORES',
      certificadoId: CERT_ID,
      expedienteId: EXP_ID,
      versionAprobada: 1,
      numeroOficial: 'EST-2026-0010',
      cvd: 'CVD-2026-ABC1234567890123',
      sha256Pdf: shaBase,
      s3Bucket: 'sigd-documentos',
      s3Key: 'certificados-estudios/EST-2026-0010.pdf',
      esPruebaSintetica: true,
      esModoDemoDnie: true,
      emisionInstitucionalValida: false,
      plantillaOficial: false,
      firmantes: firmantesPlan,
    });

    const estadoDb = {
      docEstado: 'RESERVADO_PARA_FIRMA',
      certEstado: 'EN_FIRMA',
      expEstado: 'EN_FIRMA',
      certHashPades: null as string | null,
      certFirmadoEn: null as string | null,
      firmaDigitalRegistrada: false,
      s3KeyAdjunto: 'certificados-estudios/EST-2026-0010.pdf',
      eventosDoc: [] as Array<{ tipo_evento: string; detalle: string; actor_id: string }>,
      outbox: [] as Array<{ certificado_id: string; correo: string | null }>,
      movimientos: [] as Array<{ evento: string; estado_nuevo: string; clave: string }>,
    };

    const userAreas: Record<string, { area: string; usuario: string; rol: string }> = {
      [USER_COORD_DSI]: { area: 'COORD_DSI', usuario: 'coord.dsi.test', rol: 'COORDINADOR_AREA' },
      [USER_COORD_CONT]: { area: 'COORD_CONT', usuario: 'coord.cont.test', rol: 'COORDINADOR_AREA' },
      [USER_DG]: { area: 'DG', usuario: 'director.general.test', rol: 'DIRECTOR' },
      [USER_SEC]: { area: 'SEC', usuario: 'operador.sec.test', rol: 'SECRETARIO' },
    };

    const ejecutarQuery = async (sql: string, params?: unknown[]) => {
      if (sql.includes('to_regclass')) {
        return { rows: [{ tabla_plantilla: 'ok', tabla_correlativo: 'ok', tabla_documento: 'ok' }], rowCount: 1 };
      }
      if (/^(BEGIN|COMMIT|ROLLBACK)/.test(sql.trim())) return { rows: [], rowCount: 0 };

      // Auto-actuación check (solicitante del expediente distinto de funcionarios)
      if (sql.includes('AS cuenta_valida') && sql.includes('AS es_propio')) {
        return { rows: [{ cuenta_valida: true, expediente_existe: true, es_propio: false }], rowCount: 1 };
      }
      if (sql.includes('FROM sigd_tra.expediente') && sql.includes('solicitante_id')) {
        return { rows: [{ solicitante_id: 'f4019086-5ed2-4a75-9120-48910639c3ca' }], rowCount: 1 };
      }
      if (sql.includes('FROM sigd_doc.expediente') && sql.includes('solicitante_id') && !sql.includes('cuenta_usuario')) {
        return { rows: [{ solicitante_id: 'f4019086-5ed2-4a75-9120-48910639c3ca' }], rowCount: 1 };
      }

      // Contexto usuario / área
      if (sql.includes('FROM sigd_org.usuario_rol ur') && sql.includes('UPPER(a.codigo) = $2')) {
        const uid = String(params?.[0] ?? '');
        const areaBuscada = String(params?.[1] ?? '').toUpperCase();
        const ua = userAreas[uid];
        return ua && ua.area === areaBuscada ? { rows: [{ codigo: ua.area }], rowCount: 1 } : { rows: [], rowCount: 0 };
      }
      if (sql.includes('FROM sigd_auth.cuenta_usuario cu') && sql.includes('persona_natural')) {
        return { rows: [{ nombre: actorHeaderActual.nombre, documento: actorHeaderActual.documento }], rowCount: 1 };
      }
      if (sql.includes('FROM sigd_auth.cuenta_usuario') && sql.includes('SELECT usuario')) {
        const uid = String(params?.[0] ?? '');
        return { rows: [{ usuario: userAreas[uid]?.usuario ?? 'demo' }], rowCount: 1 };
      }
      if (sql.includes('FROM sigd_auth.cuenta_usuario cu') && sql.includes('LEFT JOIN sigd_org.usuario_rol')) {
        const uid = String(params?.[0] ?? '');
        const ua = userAreas[uid];
        return { rows: [{ usuario: ua?.usuario ?? 'demo', correo: 'demo@sandbox.invalid', cargo: 'Funcionario', area: ua?.area ?? 'SEC', rol: ua?.rol ?? 'COORDINADOR_AREA' }], rowCount: 1 };
      }

      // SELECT documento_institucional (iniciar / recibir / entregar)
      if (sql.includes('FROM sigd_doc.documento_institucional d') && sql.includes('WHERE d.documento_id = $1::uuid')) {
        return {
          rows: [{
            documento_id: DOC_ID,
            tipo_codigo: 'CERTIFICADO_ESTUDIOS',
            expediente_id: EXP_ID,
            estado: estadoDb.docEstado,
            numero_oficial: 'EST-2026-0010',
            sha256_pdf: shaBase,
            s3_bucket: 'sigd-documentos',
            s3_key: 'certificados-estudios/EST-2026-0010.pdf',
            asunto: 'Certificado de Estudios Superiores — DSI',
            version: 1,
            preparacion_json: preparacionJson,
          }],
          rowCount: 1,
        };
      }
      if (sql.includes('SELECT estado FROM sigd_doc.documento_institucional WHERE documento_id = $1::uuid FOR UPDATE')) {
        return { rows: [{ estado: estadoDb.docEstado }], rowCount: 1 };
      }

      // Eventos de firma
      if (sql.includes('SELECT COUNT(*)::text AS count') && sql.includes("tipo_evento = 'PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION'")) {
        const actorId = String(params?.[1] ?? '');
        const sesId = String(params?.[2] ?? '');
        const cnt = estadoDb.eventosDoc.filter(
          (e) => e.tipo_evento === 'PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION' && (e.actor_id === actorId || (sesId && e.detalle.includes(`"sesionId":"${sesId}"`))),
        ).length;
        return { rows: [{ count: String(cnt) }], rowCount: 1 };
      }
      if (sql.includes('FROM sigd_doc.documento_institucional_evento') && sql.includes('ORDER BY creado_en ASC')) {
        return { rows: estadoDb.eventosDoc, rowCount: estadoDb.eventosDoc.length };
      }
      if (sql.includes('INSERT INTO sigd_doc.documento_institucional_evento')) {
        const mTipo = sql.match(/'([A-Z0-9_]+)'/);
        const tipo = mTipo ? mTipo[1] : 'EVENTO';
        const detalle = String(params?.[1] ?? '{}');
        const actorId = String(params?.[2] ?? '');
        estadoDb.eventosDoc.push({ tipo_evento: tipo, detalle, actor_id: actorId });
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('UPDATE sigd_doc.documento_institucional') && sql.includes("SET estado = 'FIRMADO'")) {
        estadoDb.docEstado = 'FIRMADO';
        return { rows: [], rowCount: 1 };
      }

      // Sincronización con certificado_estudios_superiores / firma_digital_documento / documento_adjunto
      if (sql.includes('FROM sigd_doc.certificado_estudios_superiores') && (sql.includes('documento_adjunto_id = $1::uuid') || sql.includes('expediente_id = $1::uuid'))) {
        return {
          rows: [{
            certificado_id: CERT_ID,
            expediente_id: EXP_ID,
            numero_certificado: 'EST-2026-0010',
            numero_borrador: 'BORR-EST-2026-0010',
            cvd: 'CVD-2026-ABC1234567890123',
            estado: estadoDb.certEstado,
            hash_pades: estadoDb.certHashPades,
            firmado_en: estadoDb.certFirmadoEn,
            documento_adjunto_id: DOC_ID,
          }],
          rowCount: 1,
        };
      }
      if (sql.includes('INSERT INTO sigd_doc.firma_digital_documento')) {
        estadoDb.firmaDigitalRegistrada = true;
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('FROM sigd_doc.firma_digital_documento')) {
        return estadoDb.firmaDigitalRegistrada
          ? { rows: [{ s3_bucket: 'sigd-documentos', s3_key: estadoDb.s3KeyAdjunto, sha256_firmado: estadoDb.certHashPades ?? '' }], rowCount: 1 }
          : { rows: [], rowCount: 0 };
      }
      if (sql.includes('UPDATE sigd_doc.documento_adjunto')) {
        estadoDb.s3KeyAdjunto = String(params?.[2] ?? estadoDb.s3KeyAdjunto);
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('UPDATE sigd_doc.certificado_estudios_superiores')) {
        if (sql.includes("SET estado = 'NOTIFICADO'")) {
          estadoDb.certEstado = 'NOTIFICADO';
        } else if (sql.includes("'EMITIDO_FIRMADO'")) {
          estadoDb.certEstado = 'EMITIDO_FIRMADO';
          estadoDb.certFirmadoEn = String(params?.[3] ?? new Date().toISOString());
          estadoDb.certHashPades = String(params?.[5] ?? '');
        }
        return { rows: [], rowCount: 1 };
      }

      // Titular / outbox / movimiento_tramite para entregarYConcluirCertificadoEstudios
      if (sql.includes('FROM sigd_doc.expediente e') && sql.includes('cuenta_usuario cu')) {
        return { rows: [{ usuario_id: 'f4019086-5ed2-4a75-9120-48910639c3ca', cut: 'EXP-2026-000011', correo: 'jacobomartelluz@gmail.com' }], rowCount: 1 };
      }
      if (sql.includes('FROM sigd_audit.evento_outbox') && sql.includes("tipo_evento = 'certificado_emitido'")) {
        const ya = estadoDb.outbox.some((o) => o.certificado_id === String(params?.[0] ?? ''));
        return { rows: [{ ok: ya }], rowCount: 1 };
      }
      if (sql.includes('INSERT INTO sigd_audit.evento_outbox')) {
        const p = JSON.parse(String(params?.[1] ?? '{}')) as { certificado_id: string; correo_destinatario?: string | null };
        estadoDb.outbox.push({ certificado_id: p.certificado_id, correo: p.correo_destinatario ?? null });
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('FROM sigd_tra.expediente e') && sql.includes('FOR UPDATE OF e')) {
        return { rows: [{ estado_actual: estadoDb.expEstado, area_actual_id: 'area-sec-id' }], rowCount: 1 };
      }
      if (sql.includes('FROM sigd_rut.movimiento_tramite WHERE clave_idempotencia')) {
        const ya = estadoDb.movimientos.some((m) => m.clave === String(params?.[0] ?? ''));
        return { rows: [{ ok: ya }], rowCount: 1 };
      }
      if (sql.includes('INSERT INTO sigd_rut.movimiento_tramite')) {
        estadoDb.movimientos.push({ evento: 'FIRMA', estado_nuevo: 'RESUELTO', clave: String(params?.[4] ?? '') });
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes("UPDATE sigd_tra.expediente SET estado = 'RESUELTO'")) {
        estadoDb.expEstado = 'RESUELTO';
        return { rows: [], rowCount: 1 };
      }

      // Bandeja documental
      if (sql.includes('COUNT(*) FILTER')) {
        const esFirmado = estadoDb.docEstado === 'FIRMADO';
        return {
          rows: [{
            activos: '1', todos: '1', recibidos: '0', enviados: '0', mis_borradores: '0',
            pendientes_revision: '0', observados: '0', aprobados: '0',
            pendientes_firma: esFirmado ? '0' : '1', firmas_incidencias: '0',
            emitidos: esFirmado ? '1' : '0', anulados_descartados: '0',
          }],
          rowCount: 1,
        };
      }
      if (sql.includes("d.estado = 'RESERVADO_PARA_FIRMA'") && sql.includes('ev_prep_alc.preparacion_detalle AS preparacion_json')) {
        return estadoDb.docEstado === 'RESERVADO_PARA_FIRMA'
          ? {
              rows: [{
                documento_id: DOC_ID,
                estado: estadoDb.docEstado,
                numero_oficial: 'EST-2026-0010',
                preparacion_json: preparacionJson,
                firmas_eventos_json: estadoDb.eventosDoc.map((e) => ({ tipoEvento: e.tipo_evento, detalle: e.detalle, actorId: e.actor_id })),
              }],
              rowCount: 1,
            }
          : { rows: [], rowCount: 0 };
      }
      if (sql.includes('SELECT COUNT(*)::text AS total')) {
        return { rows: [{ total: sql.includes('AND FALSE') ? '0' : '1' }], rowCount: 1 };
      }
      if (sql.includes('FROM sigd_doc.documento_institucional d')) {
        return sql.includes('AND FALSE')
          ? { rows: [], rowCount: 0 }
          : {
              rows: [{
                documento_id: DOC_ID,
                tipo_codigo: 'CERTIFICADO_ESTUDIOS',
                estado: estadoDb.docEstado,
                area_emisora_codigo: 'SEC',
                creado_por: USER_SEC,
                numero_oficial: 'EST-2026-0010',
                asunto: 'Certificado de Estudios Superiores — DSI',
                destinatario: 'Estudiante Demo DSI Externo',
                emisor_nombre: 'Secretaría Académica',
                fecha_documento: '2026-12-08',
                version: 1,
                actualizado_en: '2026-12-08T18:00:00Z',
                estructura_json: '{}',
                preparacion_json: preparacionJson,
                firmas_eventos_json: estadoDb.eventosDoc.map((e) => ({ tipoEvento: e.tipo_evento, detalle: e.detalle, actorId: e.actor_id })),
              }],
              rowCount: 1,
            };
      }
      return { rows: [], rowCount: 0 };
    };

    const clientMock = { query: vi.fn(ejecutarQuery), release: vi.fn() } as unknown as PoolClient;
    const poolMock = { query: vi.fn(ejecutarQuery), connect: vi.fn(async () => clientMock) } as unknown as Pool;

    const sessionStore = new InMemoryFirmaSessionStore();
    const docStore = new InMemoryAlmacenDocumentosFirmables(sessionStore);
    const pasarela = new RefirmaGatewayService({
      hostsPermitidos: ['127.0.0.1', 'localhost'],
      exigirHttps: false,
    });
    const servicio = new ServicioFirmaService({ sesiones: sessionStore, pasarela, almacen: docStore });

    actorHeaderActual = {
      id: USER_COORD_DSI, nombre: 'Coordinador DSI Demo', documento: '76866377', roles: ['COORDINADOR_AREA'], area: 'COORD_DSI',
    };

    const app = express();
    app.use(express.json({ limit: '20mb' }));
    app.use('/api/v1/firma', crearFirmaRouter(
      servicio,
      poolMock,
      undefined as never,
      {
        persistir: async (key, bytes) => {
          custodiaMem.set(key, Buffer.from(bytes));
          return { guardado: true, bucket: 'sigd-documentos', s3Key: key };
        },
        descargar: async (key) => custodiaMem.get(key) ?? null,
      },
    ));
    app.use((err: any, _req: any, res: any, _next: any) => {
      res.status(err?.status ?? err?.statusCode ?? 500).json({ code: err?.code ?? 'ERROR', detail: err?.detail ?? err?.message });
    });

    try {
      // 1. Director General NO puede firmar antes del Coordinador (Orden 1)
      actorHeaderActual = { id: USER_DG, nombre: 'Director General Demo', documento: '61006146', roles: ['DIRECTOR'], area: 'DG' };
      const dgAntes = await request(app).post(`/api/v1/firma/docucore/${DOC_ID}/iniciar`).send({});
      expect(dgAntes.status).toBe(409);
      expect(dgAntes.body.code).toBe('ORDEN_FIRMANTE_NO_CORRESPONDE');

      // 2. Coordinador de OTRA carrera (Contabilidad) NO puede firmar certificado de DSI
      actorHeaderActual = { id: USER_COORD_CONT, nombre: 'Coordinador Contabilidad', documento: '00000105', roles: ['COORDINADOR_AREA'], area: 'COORD_CONT' };
      const contIntruso = await request(app).post(`/api/v1/firma/docucore/${DOC_ID}/iniciar`).send({});
      expect(contIntruso.status).toBe(403);

      // 3. Firma 1 — Coordinador de DSI (Orden 1)
      actorHeaderActual = { id: USER_COORD_DSI, nombre: 'Coordinador DSI Demo', documento: '76866377', roles: ['COORDINADOR_AREA'], area: 'COORD_DSI' };
      const init1 = await request(app).post(`/api/v1/firma/docucore/${DOC_ID}/iniciar`).send({});
      expect(init1.status).toBe(200);
      expect(init1.body.hashDocumento).toBe(shaBase);

      // Sesión inválida / token inexistente no altera estado
      const invalidCb = await request(app)
        .post(`/api/v1/firma/docucore/${DOC_ID}/recibir-pdf-firmado?token=token-invalido`)
        .set('Content-Type', 'application/pdf')
        .send(pdfBase);
      expect(invalidCb.status).toBeGreaterThanOrEqual(400);
      expect(estadoDb.eventosDoc.filter((e) => e.tipo_evento === 'PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION')).toHaveLength(0);

      // Firmar con PAdES incremental (Firma 1)
      const pdfFirmado1 = anexarFirmaPadesIncremental(pdfBase, certDnie.keyPath, certDnie.certPath, certDnie.caCert, 1);
      const cb1 = await request(app)
        .post(`/api/v1/firma/docucore/${DOC_ID}/recibir-pdf-firmado?token=${encodeURIComponent(init1.body.token)}`)
        .set('Content-Type', 'application/pdf')
        .send(pdfFirmado1);
      expect(cb1.status, JSON.stringify(cb1.body)).toBe(200);
      expect(cb1.body.firmasCompletadas).toBe(1);
      expect(cb1.body.firmasPendientes).toBe(1);
      expect(cb1.body.finalizacionTecnicaDemo).toBe(false);
      expect(cb1.body.estadoDocumento).toBe('RESERVADO_PARA_FIRMA');
      expect(cb1.body.emisionOficialBloqueada).toBe(true);

      // Verificar que Firma 1 NO resolvió el expediente, NO marcó EMITIDO_FIRMADO ni envió correo
      expect(estadoDb.docEstado).toBe('RESERVADO_PARA_FIRMA');
      expect(estadoDb.certEstado).toBe('EN_FIRMA');
      expect(estadoDb.expEstado).toBe('EN_FIRMA');
      expect(estadoDb.outbox).toHaveLength(0);

      // Reintento del mismo token callback bloqueado (no duplica firmas)
      const cb1Retry = await request(app)
        .post(`/api/v1/firma/docucore/${DOC_ID}/recibir-pdf-firmado?token=${encodeURIComponent(init1.body.token)}`)
        .set('Content-Type', 'application/pdf')
        .send(pdfFirmado1);
      expect(cb1Retry.status).toBeGreaterThanOrEqual(400);
      expect(estadoDb.eventosDoc.filter((e) => e.tipo_evento === 'PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION')).toHaveLength(1);

      // Coordinador NO puede repetir firma ya completada
      const coordRep = await request(app).post(`/api/v1/firma/docucore/${DOC_ID}/iniciar`).send({});
      expect(coordRep.status).toBe(409);
      expect(coordRep.body.code).toBe('FIRMANTE_YA_FIRMO_DOCUMENTO');

      // Entrega bloqueada con firma parcial 1/2
      await expect(
        entregarYConcluirCertificadoEstudios(clientMock, EXP_ID, USER_SEC, ['SECRETARIO']),
      ).rejects.toMatchObject({ code: 'CERTIFICADO_FIRMAS_INCOMPLETAS' });

      // Contadores individuales tras Firma 1 (1/2): Coord DSI = 0 pendientes / 1 en firma de otros; DG = 1 pendiente / 0 en firma de otros
      const actorCoordBandeja: ActorFlujoDocumental = { accesoGlobal: false, areaCodigo: 'COORD_DSI', roles: ['COORDINADOR_AREA'], permisos: ['FIRMA_FIRMAR'], puedeRevisar: true, puedeAprobar: true, puedePrepararFirma: true, puedeFirmar: true };
      const actorDgBandeja: ActorFlujoDocumental = { accesoGlobal: true, areaCodigo: 'DG', roles: ['DIRECTOR'], permisos: ['FIRMA_FIRMAR'], puedeRevisar: true, puedeAprobar: true, puedePrepararFirma: true, puedeFirmar: true };
      const bCoord1 = await consultarBandejaDocumental(poolMock, { categoria: 'PENDIENTES_FIRMA' }, USER_COORD_DSI, actorCoordBandeja);
      expect(bCoord1.contadores.pendientesFirma).toBe(0);
      expect(bCoord1.contadores.enFirmaOtros).toBe(1);
      const bDg1 = await consultarBandejaDocumental(poolMock, { categoria: 'PENDIENTES_FIRMA' }, USER_DG, actorDgBandeja);
      expect(bDg1.contadores.pendientesFirma).toBe(1);
      expect(bDg1.contadores.enFirmaOtros).toBe(0);

      // 4. Firma 2 — Director General (Orden 2, incremental sobre PDF firmado por Firma 1)
      actorHeaderActual = { id: USER_DG, nombre: 'Director General Demo', documento: '61006146', roles: ['DIRECTOR'], area: 'DG' };
      const init2 = await request(app).post(`/api/v1/firma/docucore/${DOC_ID}/iniciar`).send({});
      expect(init2.status).toBe(200);
      expect(init2.body.hashDocumento).toBe(createHash('sha256').update(pdfFirmado1).digest('hex'));

      const pdfFirmado2 = anexarFirmaPadesIncremental(pdfFirmado1, certDnie.keyPath, certDnie.certPath, certDnie.caCert, 2);
      const cb2 = await request(app)
        .post(`/api/v1/firma/docucore/${DOC_ID}/recibir-pdf-firmado?token=${encodeURIComponent(init2.body.token)}`)
        .set('Content-Type', 'application/pdf')
        .send(pdfFirmado2);
      expect(cb2.status).toBe(200);
      expect(cb2.body.firmasCompletadas).toBe(2);
      expect(cb2.body.firmasPendientes).toBe(0);
      expect(cb2.body.finalizacionTecnicaDemo).toBe(true);
      expect(cb2.body.estadoDocumento).toBe('FIRMADO');
      expect(cb2.body.verificacion.todasFirmasAnterioresPreservadas).toBe(true);
      expect(cb2.body.emisionOficialBloqueada).toBe(true);

      // Sincronización tras 2/2: DocuCore = FIRMADO, certificado = EMITIDO_FIRMADO, expediente aún EN_FIRMA (sin correo prematuro)
      expect(estadoDb.docEstado).toBe('FIRMADO');
      expect(estadoDb.certEstado).toBe('EMITIDO_FIRMADO');
      expect(estadoDb.firmaDigitalRegistrada).toBe(true);
      expect(estadoDb.expEstado).toBe('EN_FIRMA');
      expect(estadoDb.outbox).toHaveLength(0);

      // Contadores en 0 para ambos firmantes tras 2/2
      const bCoord2 = await consultarBandejaDocumental(poolMock, { categoria: 'PENDIENTES_FIRMA' }, USER_COORD_DSI, actorCoordBandeja);
      const bDg2 = await consultarBandejaDocumental(poolMock, { categoria: 'PENDIENTES_FIRMA' }, USER_DG, actorDgBandeja);
      expect(bCoord2.contadores.pendientesFirma).toBe(0);
      expect(bCoord2.contadores.enFirmaOtros).toBe(0);
      expect(bDg2.contadores.pendientesFirma).toBe(0);
      expect(bDg2.contadores.enFirmaOtros).toBe(0);

      // 5. Entrega formal y conclusión por Secretaría Académica (idempotente)
      const ent1 = await entregarYConcluirCertificadoEstudios(clientMock, EXP_ID, USER_SEC, ['SECRETARIO']);
      expect(ent1.estadoCertificado).toBe('NOTIFICADO');
      expect(ent1.estadoExpediente).toBe('RESUELTO');
      expect(ent1.notificacionEncolada).toBe(true);
      expect(ent1.idempotente).toBe(false);
      expect(estadoDb.outbox).toHaveLength(1);
      expect(estadoDb.expEstado).toBe('RESUELTO');

      // Reintento de entrega es 100% idempotente (no duplica correo ni movimiento)
      const ent2 = await entregarYConcluirCertificadoEstudios(clientMock, EXP_ID, USER_SEC, ['SECRETARIO']);
      expect(ent2.idempotente).toBe(true);
      expect(ent2.notificacionEncolada).toBe(false);
      expect(estadoDb.outbox).toHaveLength(1);
    } finally {
      fs.rmSync(certDnie.dir, { recursive: true, force: true });
    }
  });
});
