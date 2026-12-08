import http from 'node:http';
import path from 'node:path';
import dotenv from 'dotenv';
import { Pool, type PoolClient } from 'pg';
import { PDFDocument } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { construirApp } from '../../../../src/app.js';
import { Argon2Service } from '../../../../src/domains/identicore/argon2.service.js';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

function crearTxPoolWrapper(cliente: PoolClient): Pool {
  let savepointIdx = 0;
  const txClientProxy = {
    query: async (sql: unknown, params?: unknown) => {
      const txt = typeof sql === 'string' ? sql.trim().toUpperCase() : '';
      if (txt === 'BEGIN' || txt.startsWith('BEGIN TRANSACTION') || txt.startsWith('BEGIN ISOLATION')) {
        savepointIdx += 1;
        return cliente.query(`SAVEPOINT sp_seg01_${savepointIdx}`);
      }
      if (txt.startsWith('SET TRANSACTION')) {
        return { rows: [], rowCount: 0 };
      }
      if (txt === 'COMMIT') {
        if (savepointIdx > 0) {
          const id = savepointIdx;
          savepointIdx -= 1;
          return cliente.query(`RELEASE SAVEPOINT sp_seg01_${id}`);
        }
        return { rows: [], rowCount: 0 };
      }
      if (txt === 'ROLLBACK') {
        if (savepointIdx > 0) {
          const id = savepointIdx;
          savepointIdx -= 1;
          return cliente.query(`ROLLBACK TO SAVEPOINT sp_seg01_${id}`);
        }
        return { rows: [], rowCount: 0 };
      }
      return cliente.query(sql as string, params as unknown[]);
    },
    release: () => undefined,
  };

  return {
    query: async (sql: unknown, params?: unknown) => cliente.query(sql as string, params as unknown[]),
    connect: async () => txClientProxy,
    end: async () => undefined,
    on: () => undefined,
  } as unknown as Pool;
}

describe('SEG-01 Integración HTTP Real + PostgreSQL (TX Aislada) — Retiro de rutas heredadas /api/*', () => {
  let realPool: Pool;
  let client: PoolClient;
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    realPool = new Pool({
      connectionString:
        process.env.DATABASE_URL ?? 'postgres://postgres:postgres_password@localhost:5432/sigd_prueba',
    });
    client = await realPool.connect();
    await client.query('BEGIN');

    const txPool = crearTxPoolWrapper(client);
    const app = construirApp(txPool);
    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('No se pudo obtener el puerto del servidor HTTP real.');
    }
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    if (client) {
      await client.query('ROLLBACK').catch(() => undefined);
      client.release();
    }
    if (realPool) {
      await realPool.end();
    }
  });

  it('bloquea rutas heredadas por HTTP real y preserva radicación Mesa de Partes, custodia/FSM RutaDoc, consulta CUT y validador CVD', async () => {
    const sufijo = `${Date.now().toString().slice(-6)}`;
    const passHash = await Argon2Service.hash('ClaveSeg01#2026', {
      type: 2,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 4,
    });

    async function crearUsuario(opts: {
      dni: string;
      usuario: string;
      rolCodigo: string;
      areaId: string | null;
      condicion?: 'INTERNO' | 'EXTERNO';
    }) {
      const pRes = await client.query<{ id_persona: string }>(
        `INSERT INTO sigd_auth.persona (tipo, id_documento) VALUES ('NATURAL', $1) RETURNING id_persona`,
        [opts.dni],
      );
      const idPersona = pRes.rows[0].id_persona;
      await client.query(
        `INSERT INTO sigd_auth.persona_natural (id_persona, nombres, apellidos, nombre_completo, correo)
         VALUES ($1::uuid, $2, 'SEG01', $3, $4)`,
        [idPersona, opts.usuario, `${opts.usuario} SEG01`, `${opts.usuario}@iestpsuiza.edu.pe`],
      );
      const cRes = await client.query<{ id_usuario: string }>(
        `INSERT INTO sigd_auth.cuenta_usuario (
           id_persona, usuario, correo, password_hash, activo, condicion_actor, estado_cuenta, token_version
         ) VALUES ($1::uuid, $2, $3, $4, TRUE, $5, 'ACTIVA', 1) RETURNING id_usuario`,
        [idPersona, opts.usuario, `${opts.usuario}@iestpsuiza.edu.pe`, passHash, opts.condicion ?? 'INTERNO'],
      );
      const idUsuario = cRes.rows[0].id_usuario;

      const rRes = await client.query<{ rol_id: string }>(
        `SELECT rol_id FROM sigd_org.rol_sistema WHERE codigo = $1 LIMIT 1`,
        [opts.rolCodigo],
      );
      const rolId = rRes.rows[0].rol_id;
      await client.query(
        `INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id, area_id, vigente_desde)
         VALUES ($1::uuid, $2::uuid, $3::uuid, now())`,
        [idUsuario, rolId, opts.areaId],
      );
      if ((opts.condicion ?? 'INTERNO') === 'INTERNO') {
        const tv = await client.query<{ id_tipo_vinculo: number }>(
          `SELECT id_tipo_vinculo FROM sigd_auth.tipo_vinculo_institucional WHERE codigo = 'ADMINISTRATIVO' LIMIT 1`,
        );
        const vIns = await client.query<{ id_vinculo: string }>(
          `INSERT INTO sigd_auth.vinculo_institucional (
             id_persona, id_tipo_vinculo, estado, vigente_desde, verificado, verificado_en, fuente_verificacion
           ) VALUES ($1::uuid, $2, 'ACTIVO', now(), TRUE, now(), 'LAB_TEST') RETURNING id_vinculo`,
          [idPersona, tv.rows[0].id_tipo_vinculo],
        );
        await client.query(
          `INSERT INTO sigd_org.habilitacion_institucional (
             id_persona, id_usuario, id_vinculo_origen, rol_id, area_id, ambito_delegado, estado, fecha_inicio, motivo
           ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, '{}'::jsonb, 'ACTIVA', now(), 'SEG-01')`,
          [idPersona, idUsuario, vIns.rows[0].id_vinculo, rolId, opts.areaId],
        );
      }
      return { idPersona, idUsuario };
    }

    const areasRes = await client.query<{ area_id: string; codigo: string }>(
      `SELECT area_id::text, codigo FROM sigd_org.area WHERE codigo IN ('DIR', 'SDA')`,
    );
    const byCodigo = new Map(areasRes.rows.map((a) => [a.codigo, a.area_id]));
    const areaDir = byCodigo.get('DIR')!;
    const areaSda = byCodigo.get('SDA')!;
    expect(areaDir).toBeTruthy();
    expect(areaSda).toBeTruthy();

    const opMesa = await crearUsuario({
      dni: `81${sufijo}`,
      usuario: `mesa_seg01_${sufijo}`,
      rolCodigo: 'MESA_PARTES',
      areaId: areaDir,
    });
    const secSda = await crearUsuario({
      dni: `82${sufijo}`,
      usuario: `sec_seg01_${sufijo}`,
      rolCodigo: 'SECRETARIO',
      areaId: areaSda,
    });
    const adminUser = await crearUsuario({
      dni: `83${sufijo}`,
      usuario: `adm_seg01_${sufijo}`,
      rolCodigo: 'ADMINISTRADOR',
      areaId: areaDir,
    });
    const ciudadano = await crearUsuario({
      dni: `84${sufijo}`,
      usuario: `ciu_seg01_${sufijo}`,
      rolCodigo: 'CIUDADANO',
      areaId: null,
      condicion: 'EXTERNO',
    });

    const tokenMesa = firmarTokenAcceso({ sub: opMesa.idUsuario, roles: ['MESA_PARTES'], ctx: 'INSTITUCIONAL' });
    const tokenSecSda = firmarTokenAcceso({ sub: secSda.idUsuario, roles: ['SECRETARIO'], ctx: 'INSTITUCIONAL' });
    const tokenAdmin = firmarTokenAcceso({ sub: adminUser.idUsuario, roles: ['ADMINISTRADOR'], ctx: 'INSTITUCIONAL' });
    const tokenCiudadano = firmarTokenAcceso({ sub: ciudadano.idUsuario, roles: ['CIUDADANO'], ctx: 'PERSONAL' });

    const countAreasAntes = Number((await client.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_org.area')).rows[0].c);
    const countExpAntes = Number((await client.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_tra.expediente')).rows[0].c);

    // 1. Peticiones HTTP reales a rutas heredadas deben responder 404 y no alterar BD
    const rAreaAnon = await fetch(`${baseUrl}/api/areas`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nombre: `AreaIlegal_${sufijo}` }),
    });
    expect(rAreaAnon.status).toBe(404);

    const rExpAnon = await fetch(`${baseUrl}/api/expedientes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ numero: `EXP-ILEGAL-${sufijo}` }),
    });
    expect(rExpAnon.status).toBe(404);

    const rDerivarAdmin = await fetch(`${baseUrl}/api/expedientes/derivar`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenAdmin}`,
      },
      body: JSON.stringify({
        expediente_id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
        area_destino_id: areaSda,
        proveido: 'Bypass',
      }),
    });
    expect(rDerivarAdmin.status).toBe(404);

    expect((await fetch(`${baseUrl}/api/protegido`, { headers: { 'x-auth': '1' } })).status).toBe(404);
    expect((await fetch(`${baseUrl}/api/accion-admin`, { method: 'POST', headers: { 'x-auth': '1', 'x-rol': 'admin' } })).status).toBe(404);
    expect((await fetch(`${baseUrl}/api/falla-critica`)).status).toBe(404);

    const countAreasDespues = Number((await client.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_org.area')).rows[0].c);
    const countExpDespues = Number((await client.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_tra.expediente')).rows[0].c);
    expect(countAreasDespues).toBe(countAreasAntes);
    expect(countExpDespues).toBe(countExpAntes);

    // 2. Usuario autenticado sin permisos en rutas alternativas / canónicas
    const canAreaCiudadano = await fetch(`${baseUrl}/api/v1/admin/organigrama/areas`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenCiudadano}` },
      body: JSON.stringify({ nombre: 'SinPermiso', codigo: 'SINPERM', codigoPadre: null }),
    });
    expect(canAreaCiudadano.status).toBe(403);

    // 3. Radicación válida por Mesa de Partes (flujo canónico real /api/v1/tramites/mesa-partes-digital)
    const tupaRes = await client.query<{ registro_version_id: string }>(
      `SELECT rv.registro_version_id
         FROM sigd_doc.tupa_registro_version rv
         JOIN sigd_doc.tupa_procedimiento p ON p.registro_version_id = rv.registro_version_id
         JOIN sigd_doc.tupa_version tv ON tv.id_version = p.id_version
        WHERE rv.referencia_fila = 'p1-fila-06' AND p.activo = TRUE
        ORDER BY tv.creado_en DESC LIMIT 1`,
    );
    const regVersionId = tupaRes.rows[0].registro_version_id;
    const pdfDoc = await PDFDocument.create();
    pdfDoc.addPage();
    const pdfBytes = Buffer.from(await pdfDoc.save());

    const radRes = await fetch(`${baseUrl}/api/v1/tramites/mesa-partes-digital`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tipoPersona: 'NATURAL',
        tipoDocumento: 'DNI',
        numeroDocumento: `89${sufijo}`,
        nombres: 'Postulante',
        apellidoPaterno: 'Seguridad',
        apellidoMaterno: 'Cero',
        correo: '',
        celular: '999888777',
        asunto: `Prueba Canonica SEG-01 ${sufijo}`,
        registroVersionId: regVersionId,
        modalidadEntrega: 'RECOJO_PRESENCIAL',
        documentos: [
          {
            nombreArchivo: 'solicitud.pdf',
            mimeType: 'application/pdf',
            base64Content: pdfBytes.toString('base64'),
            totalPaginas: 1,
          },
        ],
      }),
    });
    expect(radRes.status).toBe(201);
    const radBody = (await radRes.json()) as { expedienteId: string; cut: string };
    expect(radBody.expedienteId).toBeTruthy();
    expect(radBody.cut).toMatch(/^EXP-/);

    // Confirmar orden de pago en TX y calificar requisitos para probar derivación RutaDoc canónica
    await client.query(
      `UPDATE sigd_tra.orden_pago SET estado = 'CONFIRMADO', fecha_pago = now(), metodo_pago = 'EFECTIVO'
        WHERE expediente_id = $1::uuid`,
      [radBody.expedienteId],
    );
    await client.query(
      `UPDATE sigd_tra.expediente SET estado = 'REGISTRADO' WHERE expediente_id = $1::uuid`,
      [radBody.expedienteId],
    );
    await client.query(
      `UPDATE sigd_rut.estado_actual_expediente SET area_actual_id = $2::uuid, estado_nuevo = 'REGISTRADO'
        WHERE expediente_id = $1::uuid`,
      [radBody.expedienteId, areaDir],
    );

    const reqs = await client.query<{ id_requisito: string }>(
      `SELECT DISTINCT id_requisito::text
         FROM sigd_doc.documento_adjunto
        WHERE (expediente_tra_id = $1::uuid OR expediente_id = $1::uuid) AND id_requisito IS NOT NULL`,
      [radBody.expedienteId],
    );
    for (const r of reqs.rows) {
      await fetch(`${baseUrl}/api/v1/expedientes/${radBody.expedienteId}/requisitos/${r.id_requisito}/calificar`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenMesa}` },
        body: JSON.stringify({ estado: 'CONFORME', observacion: 'Conforme SEG-01' }),
      });
    }

    // 4. ADMINISTRADOR bloqueado en derivación canónica /api/v1
    const derivarAdminCanon = await fetch(`${baseUrl}/api/v1/expedientes/${radBody.expedienteId}/derivar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenAdmin}` },
      body: JSON.stringify({
        destinos: [{ area_destino_id: areaSda, es_copia: false }],
        proveido: 'No permitido',
      }),
    });
    expect(derivarAdminCanon.status).toBe(403);

    // 5. FSM canónica RutaDoc: Mesa de Partes deriva -> SDA recepciona (EN_REVISION)
    const derivarMesa = await fetch(`${baseUrl}/api/v1/expedientes/${radBody.expedienteId}/derivar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenMesa}` },
      body: JSON.stringify({
        destinos: [{ area_destino_id: areaSda, es_copia: false }],
        proveido: 'Derivación canónica verificada SEG-01',
      }),
    });
    expect(derivarMesa.status).toBe(200);

    const recSda = await fetch(`${baseUrl}/api/v1/expedientes/${radBody.expedienteId}/recepcionar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenSecSda}` },
      body: JSON.stringify({}),
    });
    expect(recSda.status).toBe(200);

    // 6. Consulta pública CUT + documento y Validador CVD legítimos intactos
    const dniPostulante = `89${sufijo}`;
    const consultaPost = await fetch(`${baseUrl}/api/v1/tramites/consulta-publica`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cut: radBody.cut, documento: dniPostulante }),
    });
    expect(consultaPost.status).toBe(200);
    const consultaBody = (await consultaPost.json()) as { cut: string; estadoTramite: string };
    expect(consultaBody.cut).toBe(radBody.cut);
    expect(consultaBody.estadoTramite).toBe('EN PROCESO');

    const consultaGet = await fetch(
      `${baseUrl}/api/v1/tramites/consulta-publica/${encodeURIComponent(radBody.cut)}?documento=${encodeURIComponent(dniPostulante)}`,
    );
    expect(consultaGet.status).toBe(200);

    const valCvd = await fetch(`${baseUrl}/api/v1/validador/cvd/CVD-INEXISTENTE-SEG01`);
    expect(valCvd.status).toBe(404);
  });
});
