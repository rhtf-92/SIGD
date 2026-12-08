import crypto from 'node:crypto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Pool, PoolClient } from 'pg';
import { PDFDocument } from 'pdf-lib';
import { VentanillaPresencialService } from '../../../../src/domains/tramicore/ventanillaPresencial.service.js';
import { RadicacionVirtualService } from '../../../../src/domains/tramicore/radicacionVirtual.service.js';
import { EntregaExternaService } from '../../../../src/domains/tramicore/entregaExterna.service.js';
import { MesaPartesDigitalService } from '../../../../src/domains/tramicore/mesaPartesDigital.service.js';
import {
  mesaPartesDigitalSchema,
  actualizarModalidadEntregaSchema,
} from '../../../../src/domains/tramicore/tramites.schemas.js';
import { ValidationError } from '../../../../src/shared/domain/errors/index.js';
import {
  DocumentoStorageService,
  documentoStorageService,
} from '../../../../src/core/storage/documento-storage.service.js';

vi.mock('../../../../src/audit/bitacora-auditoria.repository.js', () => ({
  registrarMutacion: vi.fn(),
}));

describe('Continuidad — Canal de entrega para ciudadanos sin cuenta y compatibilidad', () => {
  let mockPool: Pool;
  let mockClient: PoolClient;
  let mockQuery: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(DocumentoStorageService.prototype, 'subirDocumentoPdf').mockImplementation(
      async ({ s3Key, buffer, bucket }) => ({
        s3Bucket: bucket ?? 'sigd-test',
        s3Key,
        tamanoBytes: buffer.length,
        sha256: crypto.createHash('sha256').update(buffer).digest('hex').toLowerCase(),
        magicBytes: buffer.subarray(0, 4).toString('hex').toUpperCase(),
        mimeType: 'application/pdf',
      }),
    );
    vi.spyOn(DocumentoStorageService.prototype, 'eliminarObjetoS3').mockResolvedValue(undefined as never);
    mockQuery = vi.fn().mockResolvedValue({ rows: [] });
    mockClient = {
      query: mockQuery,
      release: vi.fn(),
    } as unknown as PoolClient;
    mockPool = {
      connect: vi.fn().mockResolvedValue(mockClient),
      query: mockQuery,
    } as unknown as Pool;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('EntregaExternaService persiste correo_destino = NULL (no cadena vacía) en RECOJO_PRESENCIAL sin correo', async () => {
    const capturedParams: unknown[][] = [];
    const client = {
      query: vi.fn(async (_sql: string, params?: unknown[]) => {
        if (params) capturedParams.push(params);
        return { rows: [] };
      }),
    } as unknown as PoolClient;

    const service = new EntregaExternaService(mockPool);
    const res = await service.registrarModalidadRadicacion(client, {
      expedienteId: '11111111-1111-4111-8111-111111111111',
      idUsuarioCreador: null,
      correoDeclarado: '   ',
      documentoIdentidad: '44556677',
      modalidadSolicitada: 'RECOJO_PRESENCIAL',
    });

    expect(res).toEqual({ modalidad: 'RECOJO_PRESENCIAL', correoVerificado: false });
    expect(capturedParams[0][1]).toBe('RECOJO_PRESENCIAL');
    expect(capturedParams[0][2]).toBeNull();
    expect(capturedParams[0][3]).toBe(false);
  });

  it('EntregaExternaService rechaza CASILLA_CUENTA sin cuenta de usuario y DIGITAL_EMAIL sin correo válido o sin OTP', async () => {
    const service = new EntregaExternaService(mockPool);

    await expect(
      service.registrarModalidadRadicacion(mockClient, {
        expedienteId: '11111111-1111-4111-8111-111111111111',
        idUsuarioCreador: null,
        correoDeclarado: 'ciudadano@test.pe',
        documentoIdentidad: '44556677',
        modalidadSolicitada: 'CASILLA_CUENTA',
      }),
    ).rejects.toThrowError(ValidationError);

    await expect(
      service.registrarModalidadRadicacion(mockClient, {
        expedienteId: '11111111-1111-4111-8111-111111111111',
        idUsuarioCreador: null,
        correoDeclarado: '',
        documentoIdentidad: '44556677',
        modalidadSolicitada: 'DIGITAL_EMAIL',
      }),
    ).rejects.toThrowError(ValidationError);

    await expect(
      service.registrarModalidadRadicacion(mockClient, {
        expedienteId: '11111111-1111-4111-8111-111111111111',
        idUsuarioCreador: null,
        correoDeclarado: 'ciudadano@test.pe',
        documentoIdentidad: '44556677',
        modalidadSolicitada: 'DIGITAL_EMAIL',
      }),
    ).rejects.toThrowError(ValidationError);
  });

  it('VentanillaPresencialService persiste RECOJO_PRESENCIAL por defecto para ciudadanos sin cuenta ni correo', async () => {
    vi.spyOn(documentoStorageService, 'subirDocumentoPdf').mockResolvedValue({
      s3Bucket: 'sigd-test',
      s3Key: 'cargos/test.pdf',
      sha256: 'a'.repeat(64),
      tamanoBytes: 123,
      mimeType: 'application/pdf',
      magicBytes: '25504446',
    });

    const queries: Array<{ sql: string; params?: unknown[] }> = [];
    mockQuery.mockImplementation(async (sql: string, params?: unknown[]) => {
      queries.push({ sql, params });
      if (sql.includes('FROM sigd_doc.tipo_documento')) {
        return { rows: [{ tipo_documental_id: 'd0000000-0000-4000-8000-000000000001', vigente: true }] };
      }
      if (sql.includes('FROM sigd_auth.persona')) {
        return { rows: [{ id_persona: 'p0000000-0000-4000-8000-000000000001' }] };
      }
      if (sql.includes('INSERT INTO sigd_auth.persona')) {
        return { rows: [{ id_persona: 'p0000000-0000-4000-8000-000000000001' }] };
      }
      if (sql.includes('fn_generar_cut') || sql.includes('generar_cut_expediente')) {
        return { rows: [{ cut: 'EXP-2026-009001' }] };
      }
      if (sql.includes('INSERT INTO sigd_tra.expediente')) {
        return { rows: [{ expediente_id: 'e0000000-0000-4000-8000-000000000001' }] };
      }
      return { rows: [] };
    });

    const service = new VentanillaPresencialService(mockPool);
    const res = await service.registrarExpedienteVentanilla({
      tipoDocumento: 'DNI',
      numeroDocumento: '71234567',
      datosRemitente: 'Rosa Quispe Mendoza',
      asunto: 'Solicitud de Certificado de Estudios sin correo',
      foliosTotales: 2,
      idOperadorVentanilla: 'op000000-0000-4000-8000-000000000001',
    });

    expect(res.modalidadEntrega).toBe('RECOJO_PRESENCIAL');
    expect(res.correoVerificado).toBe(false);

    const insertEntrega = queries.find((q) =>
      q.sql.includes('INSERT INTO sigd_tra.expediente_entrega_configuracion'),
    );
    expect(insertEntrega).toBeDefined();
    expect(insertEntrega?.params?.[1]).toBe('RECOJO_PRESENCIAL');
    expect(insertEntrega?.params?.[2]).toBeNull();
    expect(insertEntrega?.params?.[3]).toBe(false);
  });

  it('VentanillaPresencialService rechaza CASILLA_CUENTA cuando la persona no tiene cuenta ciudadana activa', async () => {
    vi.spyOn(documentoStorageService, 'subirDocumentoPdf').mockResolvedValue({
      s3Bucket: 'sigd-test',
      s3Key: 'cargos/test2.pdf',
      sha256: 'b'.repeat(64),
      tamanoBytes: 123,
      mimeType: 'application/pdf',
      magicBytes: '25504446',
    });
    vi.spyOn(documentoStorageService, 'eliminarObjetoS3').mockResolvedValue(undefined as never);

    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM sigd_doc.tipo_documento')) {
        return { rows: [{ tipo_documental_id: 'd0000000-0000-4000-8000-000000000001', vigente: true }] };
      }
      if (sql.includes('FROM sigd_auth.persona')) {
        return { rows: [{ id_persona: 'p0000000-0000-4000-8000-000000000001' }] };
      }
      if (sql.includes('INSERT INTO sigd_auth.persona')) {
        return { rows: [{ id_persona: 'p0000000-0000-4000-8000-000000000001' }] };
      }
      if (sql.includes('fn_generar_cut') || sql.includes('generar_cut_expediente')) {
        return { rows: [{ cut: 'EXP-2026-009002' }] };
      }
      if (sql.includes('INSERT INTO sigd_tra.expediente')) {
        return { rows: [{ expediente_id: 'e0000000-0000-4000-8000-000000000002' }] };
      }
      if (sql.includes('FROM sigd_auth.cuenta_usuario')) {
        return { rows: [] };
      }
      return { rows: [] };
    });

    const service = new VentanillaPresencialService(mockPool);
    await expect(
      service.registrarExpedienteVentanilla({
        tipoDocumento: 'DNI',
        numeroDocumento: '71234568',
        datosRemitente: 'Luis Paredes',
        asunto: 'Solicitud intentando casilla sin cuenta',
        foliosTotales: 1,
        modalidadEntrega: 'CASILLA_CUENTA',
      }),
    ).rejects.toThrowError(ValidationError);

    expect(mockQuery).toHaveBeenCalledWith('ROLLBACK');
  });

  it('RadicacionVirtualService registra CASILLA_CUENTA antes de COMMIT para usuario autenticado', async () => {
    const sqlLog: Array<{ sql: string; params?: unknown[] }> = [];
    mockQuery.mockImplementation(async (sql: string, params?: unknown[]) => {
      sqlLog.push({ sql, params });
      if (sql.includes('FROM sigd_doc.tipo_documento')) return { rows: [{ vigente: true }] };
      if (sql.includes('FROM sigd_auth.persona')) {
        return { rows: [{ id_persona: '22222222-2222-4222-8222-222222222222', id_documento: '71234569' }] };
      }
      if (sql.includes('fn_generar_cut')) return { rows: [{ cut: 'EXP-2026-009003' }] };
      if (sql.includes('INSERT INTO sigd_tra.expediente')) {
        return { rows: [{ expediente_id: '11111111-1111-4111-8111-111111111111' }] };
      }
      return { rows: [] };
    });

    const service = new RadicacionVirtualService(mockPool, async () => []);
    const res = await service.radicar(
      {
        asunto: 'Solicitud autenticada con casilla electrónica',
        idPersona: '22222222-2222-4222-8222-222222222222',
        tipoDocumentalId: '44444444-4444-4444-8444-444444444444',
        nombreSolicitante: 'Ciudadano Activo',
        correo: 'ciudadano@sigd.pe',
        totalFolios: 1,
        idUsuarioCreador: '33333333-3333-4333-8333-333333333333',
        documentos: [
          {
            nombreArchivo: 'solicitud.pdf',
            contentType: 'application/pdf',
            tamanoBytes: 256,
            hashSha256: 'a'.repeat(64),
          },
        ],
      },
      new Date('2026-11-28T15:00:00Z'),
    );

    expect(res.modalidadEntrega).toBe('CASILLA_CUENTA');
    const idxCfg = sqlLog.findIndex((x) => x.sql.includes('expediente_entrega_configuracion'));
    const idxCommit = sqlLog.findIndex((x) => x.sql === 'COMMIT');
    expect(idxCfg).toBeGreaterThan(-1);
    expect(idxCfg).toBeLessThan(idxCommit);
    expect(sqlLog[idxCfg].params?.[1]).toBe('CASILLA_CUENTA');
  });

  it('MesaPartesDigitalService + schemas aceptan RECOJO_PRESENCIAL sin correo y rechazan correo inválido', async () => {
    const sinCorreo = mesaPartesDigitalSchema.safeParse({
      tipoPersona: 'NATURAL',
      tipoDocumento: 'DNI',
      numeroDocumento: '70011223',
      nombres: 'Ana',
      apellidoPaterno: 'Lopez',
      correo: '',
      celular: '999888777',
      asunto: 'Certificado sin correo electrónico',
      registroVersionId: 'a0000000-0000-4000-8000-000000000001',
      modalidadEntrega: 'RECOJO_PRESENCIAL',
      documentos: [],
    });
    expect(sinCorreo.success).toBe(true);

    const correoMalo = mesaPartesDigitalSchema.safeParse({
      tipoPersona: 'NATURAL',
      tipoDocumento: 'DNI',
      numeroDocumento: '70011223',
      nombres: 'Ana',
      apellidoPaterno: 'Lopez',
      correo: 'correo-invalido',
      celular: '999888777',
      asunto: 'Certificado con correo inválido',
      registroVersionId: 'a0000000-0000-4000-8000-000000000001',
      modalidadEntrega: 'RECOJO_PRESENCIAL',
      documentos: [],
    });
    expect(correoMalo.success).toBe(false);

    expect(actualizarModalidadEntregaSchema.safeParse({ modalidad: 'CASILLA_CUENTA' }).success).toBe(true);
    expect(actualizarModalidadEntregaSchema.safeParse({ modalidad: 'INVALIDA' }).success).toBe(false);

    const pdf = await PDFDocument.create();
    pdf.addPage([400, 400]);
    const base64 = Buffer.from(await pdf.save()).toString('base64');

    const captured: Array<{ sql: string; params?: unknown[] }> = [];
    mockQuery.mockImplementation(async (sql: string, params?: unknown[]) => {
      captured.push({ sql, params });
      if (sql.includes('sigd_doc.tupa_registro_version') || sql.includes('estado_validacion')) {
        return {
          rows: [{
            registro_version_id: 'a0000000-0000-4000-8000-000000000001',
            estado_validacion: 'APROBADO',
            vigencia_desde: null,
            vigencia_hasta: null,
            id_procedimiento: 'p0000000-0000-4000-8000-000000000001',
            codigo_ref: 'p4-fila-06',
            denominacion: 'Certificado de Estudios',
            genera_expediente: true,
            activo: true,
          }],
        };
      }
      if (sql.includes('FROM sigd_auth.persona')) return { rows: [] };
      if (sql.includes('INSERT INTO sigd_auth.persona (tipo')) {
        return { rows: [{ id_persona: 'p0000000-0000-4000-8000-000000000009' }] };
      }
      if (sql.includes('tipo_documento WHERE vigente = TRUE')) {
        return { rows: [{ tipo_documental_id: 'd0000000-0000-4000-8000-000000000001' }] };
      }
      if (sql.includes('fn_generar_cut') || sql.includes('generar_cut_expediente')) {
        return { rows: [{ cut: 'EXP-2026-009004' }] };
      }
      if (sql.includes('INSERT INTO sigd_tra.expediente')) {
        return { rows: [{ expediente_id: 'e0000000-0000-4000-8000-000000000004' }] };
      }
      if (sql.includes('INSERT INTO sigd_doc.documento_adjunto')) {
        return { rows: [{ documento_adjunto_id: 'adj00000-0000-4000-8000-000000000001' }] };
      }
      return { rows: [] };
    });

    const mpdService = new MesaPartesDigitalService(mockPool, async () => []);
    const radRes = await mpdService.radicarDigital({
      tipoPersona: 'NATURAL',
      tipoDocumento: 'DNI',
      numeroDocumento: '70011223',
      nombres: 'Ana',
      apellidoPaterno: 'Lopez',
      correo: '',
      celular: '999888777',
      asunto: 'Certificado de Estudios sin correo',
      registroVersionId: 'a0000000-0000-4000-8000-000000000001',
      modalidadEntrega: 'RECOJO_PRESENCIAL',
      documentos: [{ nombreArchivo: 'sol.pdf', mimeType: 'application/pdf', base64Content: base64, totalPaginas: 1 }],
    });

    expect(radRes.modalidadEntrega).toBe('RECOJO_PRESENCIAL');
    expect(radRes.correoVerificado).toBe(false);
    const insCfg = captured.find((c) => c.sql.includes('INSERT INTO sigd_tra.expediente_entrega_configuracion'));
    expect(insCfg?.params?.[1]).toBe('RECOJO_PRESENCIAL');
    expect(insCfg?.params?.[2]).toBeNull();
  });

  it('EntregaExternaService.actualizarModalidadConAutorizacion exige vinculación/cuenta activa para CASILLA_CUENTA', async () => {
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM sigd_tra.expediente e')) {
        return {
          rows: [{
            numero_documento: '70011223',
            solicitante_id: 'p0000000-0000-4000-8000-000000000009',
            id_usuario_creador: null,
          }],
        };
      }
      if (sql.includes('FROM sigd_auth.cuenta_usuario')) {
        return { rows: [] };
      }
      return { rows: [] };
    });

    const service = new EntregaExternaService(mockPool);
    await expect(
      service.actualizarModalidadConAutorizacion({
        expedienteId: 'e0000000-0000-4000-8000-000000000004',
        modalidad: 'CASILLA_CUENTA',
        autorizadoPor: 'TITULAR_AUTENTICADO',
      }),
    ).rejects.toThrowError(ValidationError);

    expect(mockQuery).toHaveBeenCalledWith('ROLLBACK');
  });
});
