import { createHash } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import type { Pool } from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { contextMiddleware } from '../../../src/middleware/context-middleware.js';
import { errorMiddleware } from '../../../src/middleware/error-middleware.js';
import { firmarTokenAcceso } from '../../../src/core/auth/jwt.service.js';
import { crearRouterTramites } from '../../../src/domains/tramicore/tramites.controller.js';
import { crearRouterStorage } from '../../../src/core/storage/storage.router.js';
import * as s3Storage from '../../../src/core/storage/s3-storage.service.js';

const CUT_239 = 'EXP-2026-000239';
const EXP_239 = '12825328-76f5-49e0-b4e6-2ac2bea6f8bc';
const DOC_239 = 'aaaaaaaa-1111-4111-8111-111111111111';
const USER_TITULAR = '6d766f49-ed3e-4264-bc32-1bcfa98ae9d0';
const PERSONA_TITULAR = 'b1eb647a-ade7-46f5-bfcc-05c3e9d6676c';
const USER_SEC = '00000000-0000-0000-0000-000000000060';
const CTX_SEC = '648b8221-fadb-4f38-a020-8ca1687a00f2';
const USER_MP_FUERA = 'f6905305-582a-4871-af75-c8b961d70a9e';
const CTX_MP = '5afd80fd-888a-4032-a328-5b5d8389902e';
const USER_DOCENTE_NO = '550c1903-f622-4051-b210-58c29c89e15d';
const TOKEN_SEGUIMIENTO = 'a'.repeat(64);
const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

function buildMockPool(): Pool {
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    if (sql.includes("to_regclass('sigd_tra.token_seguimiento_publico')")) {
      return { rows: [{ existe: 'sigd_tra.token_seguimiento_publico' }] };
    }
    if (sql.includes('FROM sigd_tra.token_seguimiento_publico t')) {
      return {
        rows: [{
          id_token: '90000000-0000-4000-8000-000000000001',
          expediente_id: EXP_239,
          token_hash: sha256(TOKEN_SEGUIMIENTO),
          expira_en: new Date(Date.now() + 86400_000),
          revocado: false,
          motivo_revocacion: null,
        }],
      };
    }
    if (sql.includes('SELECT r.sesion_hash') && sql.includes('FROM sigd_tra.radicacion_publica r')) {
      return { rows: [] }; // sin registro en radicacion_publica -> alcanza Canal 4 cuando no hay credencial
    }
    if (sql.includes('SELECT te.codigo_expediente AS cut')) {
      return {
        rows: [{
          cut: CUT_239,
          anio_fiscal: 2026,
          estado_tramite: 'OBSERVADO',
          tipo_tramite: 'Certificado de Inglés',
          asunto: 'Solicitud personal Juan Perez DNI 78945111 correo test@suiza.pe',
          fecha_envio_real: new Date('2026-11-20T10:00:00Z'),
          fecha_radicacion_legal: new Date('2026-11-20T10:00:00Z'),
          fuera_de_horario: false,
          canal_recepcion: 'MESA_VIRTUAL',
          total_folios: 4,
          tipo_documento: 'FUT',
          numero_documento: '78945111',
          nombres: 'GERALD',
          apellido_paterno: 'SALAS',
          apellido_materno: 'ORMENO',
          orden_id: '3acb78b4-0524-412d-bc53-102e3e76763e',
          orden_codigo: 'OP-3ACB78B4-0524-412D-BC53-102E3E76763E',
          orden_importe: '100.00',
          orden_moneda: 'PEN',
          orden_fecha: new Date('2026-11-20T10:05:00Z'),
          pago_verificado: true,
          estado_pago: 'VERIFICADO',
          tarifa_importe: 100,
        }],
      };
    }
    if (sql.includes('FROM sigd_doc.documento_adjunto da')) {
      return {
        rows: [{
          nombre_archivo: 'fut_firmado_privado_78945111.pdf',
          content_type: 'application/pdf',
          hash_sha256: 'b'.repeat(64),
        }],
      };
    }
    if (sql.includes("m.datos->>'proveido' IS NOT NULL")) {
      return {
        rows: [{
          fecha_hora: new Date('2026-11-21T12:00:00Z'),
          datos: { proveido: 'PROVEIDO RESERVADO: Evaluar observaciones de Juan Perez 78945111' },
        }],
      };
    }
    if (sql.includes('FROM sigd_rut.movimiento_tramite m')) {
      return {
        rows: [
          {
            secuencia: 1,
            fecha_hora: new Date('2026-11-20T10:00:00Z'),
            evento: 'RECEPCION',
            estado_anterior: 'REGISTRADO',
            estado_nuevo: 'RECEPCIONADO',
            datos: { responsable: 'Operador Secreto Uno', remitente: 'Ciudadano Privado' },
            area_nombre: 'Mesa de Partes',
            area_origen_nombre: null,
            area_destino_nombre: 'Mesa de Partes',
          },
          {
            secuencia: 2,
            fecha_hora: new Date('2026-11-21T12:00:00Z'),
            evento: 'OBSERVACION',
            estado_anterior: 'EN_REVISION',
            estado_nuevo: 'OBSERVADO',
            datos: {
              proveido: 'CONTENIDO_PROVEIDO_PRIVADO',
              observacion: 'Detalle interno confidencial del observador',
              responsable: 'Mg. Docente Evaluador Privado',
              cvd: 'CVD-SECRETO-9999',
            },
            area_nombre: 'Secretaría Académica',
            area_origen_nombre: 'Mesa de Partes',
            area_destino_nombre: 'Secretaría Académica',
          },
        ],
      };
    }
    if (sql.includes('SELECT COALESCE(te.expediente_id, de.expediente_id)::text AS expediente_id')) {
      return { rows: [{ expediente_id: EXP_239 }] };
    }
    if (sql.includes('FROM sigd_auth.cuenta_usuario cu') && sql.includes('LEFT JOIN sigd_org.usuario_rol ur')) {
      const idUsuario = String(params[0] ?? '');
      if (idUsuario === USER_TITULAR) return { rows: [{ roles: ['CIUDADANO'], permisos: [], unidad_organica_id: null }] };
      if (idUsuario === USER_SEC) return { rows: [{ roles: ['COORDINADOR_AREA'], permisos: [{ codigo: 'EXPEDIENTE_LEER', ambito: 'GLOBAL', areaId: null }], unidad_organica_id: 'sec-area' }] };
      if (idUsuario === USER_MP_FUERA) return { rows: [{ roles: ['COORDINADOR_AREA'], permisos: [{ codigo: 'EXPEDIENTE_LEER', ambito: 'GLOBAL', areaId: null }], unidad_organica_id: 'mp-area' }] };
      if (idUsuario === USER_DOCENTE_NO) return { rows: [{ roles: ['DOCENTE'], permisos: [{ codigo: 'EXPEDIENTE_LEER', ambito: 'GLOBAL', areaId: null }], unidad_organica_id: 'sec-area' }] };
      return { rows: [] };
    }
    if (sql.includes("r.codigo = 'TESORERO' AND p.codigo = 'TESORERIA_LEER'") && !sql.includes('FROM sigd_doc.documento_adjunto a')) {
      const idUsuario = String(params[0] ?? '');
      return { rows: [{ autorizado: idUsuario === USER_SEC }] };
    }
    if (sql.includes('vinculacion_expediente_cuenta') && sql.includes('FROM sigd_tra.expediente e')) {
      return { rows: [{ autorizado: String(params[1] ?? '') === USER_TITULAR }] };
    }
    // Storage auth mocks
    if (sql.includes('FROM sigd_auth.cuenta_usuario cu') && !sql.includes('LEFT JOIN sigd_org.usuario_rol ur')) {
      const u = String(params[0] ?? '');
      return {
        rows: [{
          id_usuario: u,
          id_persona: u === USER_TITULAR ? PERSONA_TITULAR : '99999999-9999-4999-8999-999999999999',
          contexto_revocado: false,
          requiere_seleccion_contexto: false,
        }],
      };
    }
    if (sql.includes('FROM sigd_doc.documento_adjunto a')) {
      const idUsuario = String(params[2] ?? '');
      if (idUsuario === USER_TITULAR || idUsuario === USER_SEC) {
        return {
          rows: [{
            documento_adjunto_id: DOC_239,
            expediente_id: EXP_239,
            sha256: 'c'.repeat(64),
            s3_bucket: 'sigd-docs',
            s3_key: 'expedientes/2026/privado.pdf',
            es_titular: idUsuario === USER_TITULAR,
          }],
        };
      }
      return { rows: [] };
    }
    return { rows: [] };
  });
  const connect = vi.fn(async () => ({ query, release: vi.fn() }));
  return { query, connect } as unknown as Pool;
}

describe('Bloque B · Consulta Pública Canal 4 Segura y endpoints alternativos', () => {
  beforeEach(() => {
    process.env.AUTH_JWT_SECRET = 'supersecretjwtforisolatede2etestingonly32chars!';
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function buildApp() {
    const pool = buildMockPool();
    const app = express();
    app.use(express.json());
    app.use(contextMiddleware);
    app.use('/api/v1', crearRouterTramites(pool));
    app.use('/api/v1', crearRouterStorage(pool));
    app.use(errorMiddleware);
    return app;
  }

  it('1. Canal 4 (sin credencial) limita respuesta y omite DNI, nombres privados, correos, adjuntos, órdenes, recibos, proveídos, responsables y URLs', async () => {
    const app = buildApp();
    const res = await request(app).get(`/api/v1/tramites/consulta-publica/${CUT_239}`);
    expect(res.status).toBe(200);

    const body = res.body;
    const raw = JSON.stringify(body);

    expect(body.cut).toBe(CUT_239);
    expect(body.estadoTramite).toBe('OBSERVADO');
    expect(body.tipoTramite).toBe('Certificado de Inglés');
    expect(body.administrado.documentoEnmascarado).toBeNull();
    expect(body.administrado.nombreEnmascarado).toBeNull();
    expect(body.administrado.documentoCompleto).toBeUndefined();
    expect(body.administrado.nombreCompleto).toBeUndefined();
    expect(body.documentos).toEqual([]);
    expect(body.proveidos).toEqual([]);
    expect(body.ordenPago).toBeNull();
    expect(body.condicionEconomica).toBeNull();

    // Ninguna fuga de datos privados ni metadatos sensibles
    expect(raw).not.toContain('78945111');
    expect(raw).not.toContain('GERALD');
    expect(raw).not.toContain('SALAS');
    expect(raw).not.toContain('test@suiza.pe');
    expect(raw).not.toContain('fut_firmado_privado');
    expect(raw).not.toContain('OP-3ACB78B4');
    expect(raw).not.toContain('100.00');
    expect(raw).not.toContain('CONTENIDO_PROVEIDO_PRIVADO');
    expect(raw).not.toContain('PROVEIDO RESERVADO');
    expect(raw).not.toContain('Operador Secreto Uno');
    expect(raw).not.toContain('Mg. Docente Evaluador Privado');
    expect(raw).not.toContain('CVD-SECRETO-9999');
    expect(raw).not.toContain('http://');
    expect(raw).not.toContain('X-Amz-Signature');

    // Movimientos cronológicos conservados de forma sanitizada
    expect(body.movimientos.map((m: any) => m.secuencia)).toEqual([1, 2]);
    expect(body.movimientos[1].responsable).toBeUndefined();
    expect(body.movimientos[1].observaciones).toBeUndefined();
  });

  it('2. Token válido de seguimiento devuelve consulta detallada enmascarada (Ley 29733) con orden, documentos, proveídos y trazabilidad cronológica', async () => {
    const app = buildApp();
    const res = await request(app)
      .get(`/api/v1/tramites/consulta-publica/${CUT_239}`)
      .set('X-SIGD-Public-Tracking-Token', TOKEN_SEGUIMIENTO);

    expect(res.status).toBe(200);
    expect(res.body.administrado.documentoEnmascarado).toBe('78***111');
    expect(res.body.administrado.documentoCompleto).toBeUndefined();
    expect(res.body.documentos).toHaveLength(1);
    expect(res.body.proveidos).toHaveLength(1);
    expect(res.body.ordenPago.codigo).toBe('OP-3ACB78B4-0524-412D-BC53-102E3E76763E');
    expect(res.body.movimientos.map((m: any) => m.secuencia)).toEqual([1, 2]);
  });

  it('3. Titular autenticado y operador de ámbito válido reciben vista detallada; operador fuera de ámbito o docente no asignado fallan cerrado (404)', async () => {
    const app = buildApp();
    const jwtTitular = firmarTokenAcceso({ sub: USER_TITULAR, roles: ['CIUDADANO'] });
    const jwtSec = firmarTokenAcceso({ sub: USER_SEC, roles: ['COORDINADOR_AREA'], ctx: CTX_SEC });
    const jwtMp = firmarTokenAcceso({ sub: USER_MP_FUERA, roles: ['COORDINADOR_AREA'], ctx: CTX_MP });
    const jwtDocNo = firmarTokenAcceso({ sub: USER_DOCENTE_NO, roles: ['DOCENTE'] });

    const rTitular = await request(app).get(`/api/v1/tramites/consulta-publica/${CUT_239}`).set('Authorization', `Bearer ${jwtTitular}`);
    expect(rTitular.status).toBe(200);
    expect(rTitular.body.administrado.documentoCompleto).toBe('78945111');
    expect(rTitular.body.documentos).toHaveLength(1);

    const rSec = await request(app).get(`/api/v1/tramites/consulta-publica/${CUT_239}`).set('Authorization', `Bearer ${jwtSec}`);
    expect(rSec.status).toBe(200);
    expect(rSec.body.administrado.nombreCompleto).toContain('GERALD');

    expect((await request(app).get(`/api/v1/tramites/consulta-publica/${CUT_239}`).set('Authorization', `Bearer ${jwtMp}`)).status).toBe(404);
    expect((await request(app).get(`/api/v1/tramites/consulta-publica/${CUT_239}`).set('Authorization', `Bearer ${jwtDocNo}`)).status).toBe(404);
  });

  it('4. Endpoint alternativo /api/v1/storage/documentos/:id/download rechaza docente no asignado / x-contexto-id manipulado y permite titular/operador SEC', async () => {
    vi.spyOn(s3Storage, 'generarUrlPresigned').mockReturnValue('https://almacen.invalid/descarga-segura?X-Amz-Signature=ok');
    const app = buildApp();
    const jwtTitular = firmarTokenAcceso({ sub: USER_TITULAR, roles: ['CIUDADANO'] });
    const jwtSec = firmarTokenAcceso({ sub: USER_SEC, roles: ['COORDINADOR_AREA'], ctx: CTX_SEC });
    const jwtDocNo = firmarTokenAcceso({ sub: USER_DOCENTE_NO, roles: ['DOCENTE'] });
    const jwtSpoof = firmarTokenAcceso({ sub: USER_MP_FUERA, roles: ['COORDINADOR_AREA'], ctx: CTX_MP });

    expect((await request(app).get(`/api/v1/storage/documentos/${DOC_239}/download`)).status).toBe(401);
    expect((await request(app).get(`/api/v1/storage/documentos/${DOC_239}/download`).set('Authorization', `Bearer ${jwtDocNo}`)).status).toBe(403);
    expect((await request(app).get(`/api/v1/storage/documentos/${DOC_239}/download`).set('Authorization', `Bearer ${jwtSpoof}`).set('x-contexto-id', CTX_SEC)).status).toBe(403);
    expect((await request(app).get(`/api/v1/storage/documentos/${DOC_239}/download`).set('Authorization', `Bearer ${jwtTitular}`)).status).toBe(200);
    expect((await request(app).get(`/api/v1/storage/documentos/${DOC_239}/download`).set('Authorization', `Bearer ${jwtSec}`)).status).toBe(200);
  });
});
