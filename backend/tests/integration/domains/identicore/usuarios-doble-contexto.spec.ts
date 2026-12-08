import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool, type PoolClient } from 'pg';
import supertest from 'supertest';
import type { Express } from 'express';
import { construirApp } from '../../../../src/app.js';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { Argon2Service } from '../../../../src/domains/identicore/argon2.service.js';

function crearTxPoolWrapper(cliente: PoolClient): Pool {
  let savepointIdx = 0;
  let qChain: Promise<unknown> = Promise.resolve();

  const runSerialized = (sql: unknown, params?: unknown) => {
    const next = qChain.then(async () => {
      const txt = typeof sql === 'string' ? sql.trim().toUpperCase() : '';
      if (txt === 'BEGIN' || txt.startsWith('BEGIN TRANSACTION') || txt.startsWith('BEGIN ISOLATION')) {
        savepointIdx += 1;
        return cliente.query(`SAVEPOINT sp_dc_${savepointIdx}`);
      }
      if (txt.startsWith('SET TRANSACTION')) {
        return { rows: [], rowCount: 0 };
      }
      if (txt === 'COMMIT') {
        if (savepointIdx > 0) {
          const id = savepointIdx;
          savepointIdx -= 1;
          return cliente.query(`RELEASE SAVEPOINT sp_dc_${id}`);
        }
        return { rows: [], rowCount: 0 };
      }
      if (txt === 'ROLLBACK') {
        if (savepointIdx > 0) {
          const id = savepointIdx;
          savepointIdx -= 1;
          return cliente.query(`ROLLBACK TO SAVEPOINT sp_dc_${id}`);
        }
        return { rows: [], rowCount: 0 };
      }
      return cliente.query(sql as string, params as unknown[]);
    });
    qChain = next.catch(() => undefined);
    return next;
  };

  return {
    query: (sql: unknown, params?: unknown) => runSerialized(sql, params),
    connect: async () => ({
      query: (sql: unknown, params?: unknown) => runSerialized(sql, params),
      release: () => undefined,
    }),
    end: async () => undefined,
    on: () => undefined,
  } as unknown as Pool;
}

describe('Integración — Alta Institucional y Dualidad de Contexto (IdentiCore + RutaDoc + Tesorería + TramiCore)', () => {
  let basePool: Pool;
  let txClient: PoolClient;
  let pool: Pool;
  let app: Express;

  const secret = process.env.AUTH_JWT_SECRET || 'test_secret_key_with_at_least_32_characters_long_for_security';
  process.env.AUTH_JWT_SECRET = secret;

  const tag = `${Date.now().toString().slice(-5)}${Math.floor(Math.random() * 9 + 1)}`;
  const rand4 = tag.slice(-4);
  const testDni = `79${tag}`;
  const testUsuario = `it_dual_${tag}`;
  const testCorreo = `it.dual.${tag}@iestpsuiza.edu.pe`;
  const testPassword = 'ClavePrueba!2026#Sigd';

  let adminToken: string;
  let citizenToken: string;
  let areaSdaId: string;
  let createdUserId: string | null = null;
  let createdPersonaId: string | null = null;
  let sampleExpId: string | null = null;
  let sampleExpPropioId: string | null = null;
  let sampleOrdenId: string | null = null;

  const loadEnvIfMissing = () => {
    if (process.env.DATABASE_URL) return;
    const envPath = path.resolve(process.cwd(), '.env');
    if (fs.existsSync(envPath)) {
      const content = fs.readFileSync(envPath, 'utf8');
      for (const line of content.split(/\r?\n/)) {
        const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
        if (m && !process.env[m[1]]) {
          process.env[m[1]] = m[2].trim();
        }
      }
    }
  };

  beforeAll(async () => {
    loadEnvIfMissing();
    const databaseUrl =
      process.env.DATABASE_URL ||
      'postgres://postgres:postgres_password@172.20.157.19:5432/sigd_prueba';
    basePool = new Pool({ connectionString: databaseUrl });
    txClient = await basePool.connect();
    await txClient.query('BEGIN');
    pool = crearTxPoolWrapper(txClient);
    app = construirApp(pool);

    const passHash = await Argon2Service.hash('DualCtxAdmin#2026');

    // Crear operador ADMINISTRADOR sintético habilitado (Migración 53) dentro de la TX
    const pAdmin = await pool.query<{ id_persona: string }>(
      `INSERT INTO sigd_auth.persona (tipo, id_documento) VALUES ('NATURAL', $1) RETURNING id_persona`,
      [`63${tag}`],
    );
    const idPersonaAdmin = pAdmin.rows[0].id_persona;
    await pool.query(
      `INSERT INTO sigd_auth.persona_natural (id_persona, nombres, apellidos, nombre_completo, correo)
       VALUES ($1::uuid, 'Admin', 'Dual Test', 'Admin Dual Test', $2)`,
      [idPersonaAdmin, `admin.dual.${tag}@iestpsuiza.edu.pe`],
    );
    const cAdmin = await pool.query<{ id_usuario: string }>(
      `INSERT INTO sigd_auth.cuenta_usuario (
         id_persona, usuario, correo, password_hash, activo, condicion_actor, estado_cuenta, token_version
       ) VALUES ($1::uuid, $2, $3, $4, TRUE, 'INTERNO', 'ACTIVA', 1) RETURNING id_usuario`,
      [idPersonaAdmin, `admin_dual_${tag}`, `admin.dual.${tag}@iestpsuiza.edu.pe`, passHash],
    );
    const adminId = cAdmin.rows[0].id_usuario;

    const rolAdm = await pool.query<{ rol_id: string }>(
      `SELECT rol_id FROM sigd_org.rol_sistema WHERE codigo = 'ADMINISTRADOR' LIMIT 1`,
    );
    const tvAdm = await pool.query<{ id_tipo_vinculo: number }>(
      `SELECT id_tipo_vinculo FROM sigd_auth.tipo_vinculo_institucional WHERE codigo = 'ADMINISTRATIVO' LIMIT 1`,
    );
    let idVincAdm: string | null = null;
    if (tvAdm.rows[0]) {
      const vAdm = await pool.query<{ id_vinculo: string }>(
        `INSERT INTO sigd_auth.vinculo_institucional (
           id_persona, id_tipo_vinculo, estado, vigente_desde, verificado, verificado_en, fuente_verificacion
         ) VALUES ($1::uuid, $2, 'ACTIVO', now(), TRUE, now(), 'TEST_DUAL') RETURNING id_vinculo`,
        [idPersonaAdmin, tvAdm.rows[0].id_tipo_vinculo],
      );
      idVincAdm = vAdm.rows[0]?.id_vinculo ?? null;
    }
    await pool.query(
      `INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id, area_id, vigente_desde)
       VALUES ($1::uuid, $2::uuid, NULL, now())`,
      [adminId, rolAdm.rows[0].rol_id],
    );
    await pool.query(
      `INSERT INTO sigd_org.habilitacion_institucional (
         id_persona, id_usuario, id_vinculo_origen, rol_id, area_id, ambito_delegado, estado, fecha_inicio, motivo
       ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, NULL, $5::jsonb, 'ACTIVA', now() - interval '1 minute', 'Admin dual test TX')`,
      [
        idPersonaAdmin,
        adminId,
        idVincAdm,
        rolAdm.rows[0].rol_id,
        JSON.stringify({ rolesPermitidos: ['MESA_PARTES', 'ESPECIALISTA', 'SECRETARIO', 'TESORERIA'] }),
      ],
    );

    // Crear cuenta ciudadana sintética real dentro de la TX para token CIUDADANO
    const pCiu = await pool.query<{ id_persona: string }>(
      `INSERT INTO sigd_auth.persona (tipo, id_documento) VALUES ('NATURAL', $1) RETURNING id_persona`,
      [`64${tag}`],
    );
    const idPersonaCiu = pCiu.rows[0].id_persona;
    await pool.query(
      `INSERT INTO sigd_auth.persona_natural (id_persona, nombres, apellidos, nombre_completo, correo)
       VALUES ($1::uuid, 'Ciudadano', 'Dual Test', 'Ciudadano Dual Test', $2)`,
      [idPersonaCiu, `ciu.dual.${tag}@test.pe`],
    );
    const cCiu = await pool.query<{ id_usuario: string }>(
      `INSERT INTO sigd_auth.cuenta_usuario (
         id_persona, usuario, correo, password_hash, activo, condicion_actor, estado_cuenta, token_version
       ) VALUES ($1::uuid, $2, $3, $4, TRUE, 'EXTERNO', 'ACTIVA', 1) RETURNING id_usuario`,
      [idPersonaCiu, `ciu_dual_${tag}`, `ciu.dual.${tag}@test.pe`, passHash],
    );
    const citizenId = cCiu.rows[0].id_usuario;

    adminToken = firmarTokenAcceso({
      sub: adminId,
      roles: ['ADMINISTRADOR'],
      ctx: 'INSTITUCIONAL',
      tv: 1,
      secreto: secret,
    });

    citizenToken = firmarTokenAcceso({
      sub: citizenId,
      roles: ['CIUDADANO'],
      ctx: 'PERSONAL',
      tv: 1,
      secreto: secret,
    });

    const areaRes = await pool.query<{ area_id: string }>(
      `SELECT area_id FROM sigd_org.area WHERE codigo = 'SDA' AND vigente = TRUE LIMIT 1`,
    );
    areaSdaId = areaRes.rows[0].area_id;

    // Expediente sintético ajeno en EN_REVISION + orden PENDIENTE dentro de la TX (sin mutar históricos)
    const tdRes = await pool.query<{ tipo_documental_id: string }>(
      `SELECT tipo_documental_id FROM sigd_doc.tipo_documento LIMIT 1`,
    );
    if (tdRes.rows[0]) {
      const pAjeno = await pool.query<{ id_persona: string }>(
        `INSERT INTO sigd_auth.persona (tipo, id_documento) VALUES ('NATURAL', $1) RETURNING id_persona`,
        [testDni === '00000000' ? '65000001' : `65${tag}`],
      );
      sampleExpId = crypto.randomUUID();
      await pool.query(
        `INSERT INTO sigd_tra.expediente (
           expediente_id, codigo_expediente, numero, dni_solicitante,
           tipo_documental_id, solicitante_id, id_usuario_creador, area_destino_id, estado, fecha_radicacion
         ) VALUES ($1::uuid, $2, $3, $4, $5::uuid, $6::uuid, NULL, $7::uuid, 'EN_REVISION', now())`,
        [
          sampleExpId,
          `EXP-2099-51${rand4}`,
          `${tag}901`,
          `65${tag}`,
          tdRes.rows[0].tipo_documental_id,
          pAjeno.rows[0].id_persona,
          areaSdaId,
        ],
      );
      const ordIns = await pool.query<{ orden_pago_id: string }>(
        `INSERT INTO sigd_tra.orden_pago (
           expediente_id, codigo_pago, solicitante_id, concepto, monto, moneda, estado, fecha_vencimiento
         ) VALUES ($1::uuid, $2, $3::uuid, 'Concepto Prueba Dual', 50.00, 'PEN', 'PENDIENTE', now() + interval '3 days')
         RETURNING orden_pago_id`,
        [sampleExpId, `PAG-2099-${tag}`, pAjeno.rows[0].id_persona],
      );
      sampleOrdenId = ordIns.rows[0]?.orden_pago_id ?? null;
    }
  });

  afterAll(async () => {
    try {
      if (txClient) {
        await txClient.query('ROLLBACK').catch(() => undefined);
        txClient.release();
      }
    } finally {
      await basePool?.end().catch(() => undefined);
    }
  });

  it('1. Bloquea alta de usuario desde rol CIUDADANO (403)', async () => {
    const res = await supertest(app)
      .post('/api/v1/admin/usuarios/institucional')
      .set('Authorization', `Bearer ${citizenToken}`)
      .send({
        tipoDocumento: 'DNI',
        numeroDocumento: testDni,
        nombres: 'Usuario',
        apellidos: 'No Autorizado',
        correo: testCorreo,
        usuario: testUsuario,
        password: testPassword,
        rolId: 'ESPECIALISTA',
        areaId: areaSdaId,
        activo: true,
      });

    expect(res.status).toBe(403);
  });

  it('2. ADMINISTRADOR no puede asignar rol DIRECTOR ni SUPERADMINISTRADOR (403 anti-escalamiento)', async () => {
    for (const rolProhibido of ['DIRECTOR', 'SUPERADMINISTRADOR']) {
      const res = await supertest(app)
        .post('/api/v1/admin/usuarios/institucional')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          tipoDocumento: 'DNI',
          numeroDocumento: testDni,
          nombres: 'Intento',
          apellidos: 'Escalamiento',
          correo: testCorreo,
          usuario: testUsuario,
          password: testPassword,
          rolId: rolProhibido,
          areaId: areaSdaId,
          activo: true,
        });

      expect(res.status).toBe(403);
    }
  });

  it('3. ADMINISTRADOR registra usuario institucional ESPECIALISTA en SDA y persiste en PostgreSQL', async () => {
    const res = await supertest(app)
      .post('/api/v1/admin/usuarios/institucional')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        tipoDocumento: 'DNI',
        numeroDocumento: testDni,
        nombres: 'Colaborador',
        apellidos: 'Integracion Dual',
        correo: testCorreo,
        usuario: testUsuario,
        password: testPassword,
        rolId: 'ESPECIALISTA',
        areaId: areaSdaId,
        activo: true,
      });

    expect(res.status).toBe(201);
    expect(res.body.usuario).toBe(testUsuario);
    expect(res.body.correo).toBe(testCorreo);
    createdUserId = res.body.idUsuario;

    const dbRes = await pool.query<{ id_persona: string; activo: boolean }>(
      `SELECT id_persona, activo FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1::uuid`,
      [createdUserId],
    );
    expect(dbRes.rows).toHaveLength(1);
    expect(dbRes.rows[0].activo).toBe(true);
    createdPersonaId = dbRes.rows[0].id_persona;

    const rolRes = await pool.query<{ codigo: string; area_id: string }>(
      `SELECT r.codigo, ur.area_id
         FROM sigd_org.usuario_rol ur
         JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id
        WHERE ur.id_usuario = $1::uuid`,
      [createdUserId],
    );
    expect(rolRes.rows[0].codigo).toBe('ESPECIALISTA');
    expect(rolRes.rows[0].area_id).toBe(areaSdaId);
  });

  it('4. Rechaza duplicidad de username, correo o DNI discrepante (409)', async () => {
    const dupUser = await supertest(app)
      .post('/api/v1/admin/usuarios/institucional')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        tipoDocumento: 'DNI',
        numeroDocumento: `78${tag}`,
        nombres: 'Otro',
        apellidos: 'Usuario',
        correo: `otro.distinto.${tag}@iestpsuiza.edu.pe`,
        usuario: testUsuario,
        password: testPassword,
        rolId: 'ESPECIALISTA',
        areaId: areaSdaId,
        activo: true,
      });
    expect(dupUser.status).toBe(409);

    const dupMail = await supertest(app)
      .post('/api/v1/admin/usuarios/institucional')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        tipoDocumento: 'DNI',
        numeroDocumento: `77${tag}`,
        nombres: 'Otro',
        apellidos: 'Correo',
        correo: testCorreo,
        usuario: `otro_user_${tag}`,
        password: testPassword,
        rolId: 'ESPECIALISTA',
        areaId: areaSdaId,
        activo: true,
      });
    expect(dupMail.status).toBe(409);

    const dupDniDiscrepante = await supertest(app)
      .post('/api/v1/admin/usuarios/institucional')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        tipoDocumento: 'DNI',
        numeroDocumento: testDni,
        nombres: 'Identidad',
        apellidos: 'Completamente Ajena',
        correo: `ajeno.dni.${tag}@iestpsuiza.edu.pe`,
        usuario: `ajeno_dni_${tag}`,
        password: testPassword,
        rolId: 'ESPECIALISTA',
        areaId: areaSdaId,
        activo: true,
      });
    expect(dupDniDiscrepante.status).toBe(409);
  });

  it('5. Login del usuario creado descubre doble contexto, alterna PERSONAL <-> INSTITUCIONAL y aplica bloqueo fail-closed en API', async () => {
    const loginRes = await supertest(app)
      .post('/api/v1/auth/login')
      .send({
        identificador: testUsuario,
        password: testPassword,
      });

    expect(loginRes.status).toBe(200);
    expect(loginRes.body.contextoActivo).toBe('INSTITUCIONAL');
    expect(loginRes.body.usuario.rol).toBe('ESPECIALISTA');
    expect(loginRes.body.usuario.areaId).toBe(areaSdaId);
    expect(loginRes.body.contextos).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ tipo: 'INSTITUCIONAL', rol: 'ESPECIALISTA', areaId: areaSdaId }),
        expect.objectContaining({ tipo: 'PERSONAL', rol: 'CIUDADANO' }),
      ]),
    );

    const instToken: string = loginRes.body.accessToken;

    const meInstRes = await supertest(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${instToken}`);
    expect(meInstRes.status).toBe(200);
    expect(meInstRes.body.contextoActivo).toBe('INSTITUCIONAL');
    expect(meInstRes.body.contextos).toHaveLength(2);

    const bandejaInstRes = await supertest(app)
      .get('/api/v1/expedientes?pestana=PENDIENTES&bandeja=AREA')
      .set('Authorization', `Bearer ${instToken}`);
    expect(bandejaInstRes.status).toBe(200);

    const tesInstRes = await supertest(app)
      .get('/api/v1/tesoreria/dashboard')
      .set('Authorization', `Bearer ${instToken}`);
    expect(tesInstRes.status).toBe(403);

    const admInstRes = await supertest(app)
      .get('/api/v1/admin/usuarios')
      .set('Authorization', `Bearer ${instToken}`);
    expect(admInstRes.status).toBe(403);

    // Cambiar a contexto PERSONAL
    const switchPersonalRes = await supertest(app)
      .post('/api/v1/auth/contexto')
      .set('Authorization', `Bearer ${instToken}`)
      .send({ contexto: 'PERSONAL' });

    expect(switchPersonalRes.status).toBe(200);
    expect(switchPersonalRes.body.contextoActivo).toBe('PERSONAL');
    expect(switchPersonalRes.body.usuario.rol).toBe('CIUDADANO');
    expect(switchPersonalRes.body.usuario.perfiles).toEqual([]);
    expect(switchPersonalRes.body.usuario.permisos).toEqual([]);
    const personalToken: string = switchPersonalRes.body.accessToken;

    // En PERSONAL: /auth/me marca contextoActivo = PERSONAL aunque se envíe header x-contexto-operacion: INSTITUCIONAL
    const mePersRes = await supertest(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${personalToken}`)
      .set('x-contexto-operacion', 'INSTITUCIONAL');
    expect(mePersRes.status).toBe(200);
    expect(mePersRes.body.contextoActivo).toBe('PERSONAL');
    expect(mePersRes.body.contextos).toHaveLength(2);
    expect(mePersRes.body.perfiles).toEqual([]);

    // Seguridad: cabecera x-contexto-operacion: INSTITUCIONAL NO puede convertir un JWT PERSONAL en sesión INSTITUCIONAL
    const bandejaPersRes = await supertest(app)
      .get('/api/v1/expedientes?pestana=PENDIENTES&bandeja=AREA')
      .set('Authorization', `Bearer ${personalToken}`)
      .set('x-contexto-operacion', 'INSTITUCIONAL');
    expect(bandejaPersRes.status).toBe(403);

    if (sampleExpId) {
      const derivarPersRes = await supertest(app)
        .post(`/api/v1/expedientes/${sampleExpId}/derivar`)
        .set('Authorization', `Bearer ${personalToken}`)
        .set('x-contexto-operacion', 'INSTITUCIONAL')
        .send({ destinos: [{ area_destino_id: areaSdaId, es_copia: false }], proveido: 'Prueba fail-closed' });
      expect(derivarPersRes.status).toBe(403);

      const reqsAjenoConHeader = await supertest(app)
        .get(`/api/v1/tramites/expedientes/${sampleExpId}/requisitos`)
        .set('Authorization', `Bearer ${personalToken}`)
        .set('x-contexto-operacion', 'INSTITUCIONAL');
      expect(reqsAjenoConHeader.status).toBe(403);
    }

    if (sampleOrdenId) {
      const cobrarPersRes = await supertest(app)
        .post(`/api/v1/tesoreria/ordenes/${sampleOrdenId}/confirmar`)
        .set('Authorization', `Bearer ${personalToken}`)
        .set('x-contexto-operacion', 'INSTITUCIONAL')
        .send({ metodoPago: 'EFECTIVO', montoRecibido: 100 });
      expect(cobrarPersRes.status).toBe(403);
    }

    // Aislamiento DNI/IDOR vs derechos personales legítimos:
    // Crear en TX un expediente distinto donde otro solicitante tiene un trámite ajeno y un trámite donde solo hay coincidencia de DNI (no vinculado) vs trámite propio de createdPersonaId
    const misExpInicial = await supertest(app)
      .get('/api/v1/tramites/mis-expedientes')
      .set('Authorization', `Bearer ${personalToken}`);
    expect(misExpInicial.status).toBe(200);
    const listaInicial = Array.isArray(misExpInicial.body) ? misExpInicial.body : (misExpInicial.body?.items ?? []);
    expect(listaInicial).toHaveLength(0);

    // Simular expediente externo NO vinculado al usuario (solo dni_solicitante coincidente, solicitante_id distinto)
    // vs expediente propio de createdPersonaId para confirmar conservación de derechos personales sin acceso institucional por DNI
    const tdRes = await pool.query<{ tipo_documental_id: string }>(
      `SELECT tipo_documental_id FROM sigd_doc.tipo_documento LIMIT 1`,
    );
    if (createdPersonaId && tdRes.rows[0]) {
      const personaHomominaRes = await pool.query<{ id_persona: string }>(
        `INSERT INTO sigd_auth.persona (tipo, id_documento) VALUES ('NATURAL', $1) RETURNING id_persona`,
        [`69${tag}`],
      );
      const expMismoDniOtraPersonaId = crypto.randomUUID();
      await pool.query(
        `INSERT INTO sigd_tra.expediente (
           expediente_id, codigo_expediente, numero, dni_solicitante,
           tipo_documental_id, solicitante_id, id_usuario_creador, area_destino_id, estado, fecha_radicacion
         ) VALUES ($1::uuid, $2, $3, $4, $5::uuid, $6::uuid, NULL, $7::uuid, 'EN_REVISION', now())`,
        [
          expMismoDniOtraPersonaId,
          `EXP-2099-58${rand4}`,
          `${tag}908`,
          testDni,
          tdRes.rows[0].tipo_documental_id,
          personaHomominaRes.rows[0].id_persona,
          areaSdaId,
        ],
      );

      sampleExpPropioId = crypto.randomUUID();
      await pool.query(
        `INSERT INTO sigd_tra.expediente (
           expediente_id, codigo_expediente, numero, dni_solicitante,
           tipo_documental_id, solicitante_id, id_usuario_creador, area_destino_id, estado, fecha_radicacion
         ) VALUES ($1::uuid, $2, $3, $4, $5::uuid, $6::uuid, $7::uuid, $8::uuid, 'EN_REVISION', now())`,
        [
          sampleExpPropioId,
          `EXP-2099-59${rand4}`,
          `${tag}909`,
          testDni,
          tdRes.rows[0].tipo_documental_id,
          createdPersonaId,
          createdUserId,
          areaSdaId,
        ],
      );

      // En contexto PERSONAL conserva derechos sobre SU propio trámite, sin acceder al otro expediente ni obtener privilegio institucional por coincidencia de DNI
      const misExpConPropio = await supertest(app)
        .get('/api/v1/tramites/mis-expedientes')
        .set('Authorization', `Bearer ${personalToken}`);
      expect(misExpConPropio.status).toBe(200);
      const listaPropia = Array.isArray(misExpConPropio.body)
        ? misExpConPropio.body
        : (misExpConPropio.body?.items ?? []);
      expect(listaPropia.some((e: any) => (e.expedienteId ?? e.expediente_id) === sampleExpPropioId)).toBe(true);
      expect(listaPropia.some((e: any) => (e.expedienteId ?? e.expediente_id) === expMismoDniOtraPersonaId)).toBe(false);

      const ajenoMismoDni = await supertest(app)
        .get(`/api/v1/tramites/expedientes/${expMismoDniOtraPersonaId}/requisitos`)
        .set('Authorization', `Bearer ${personalToken}`)
        .set('x-contexto-operacion', 'INSTITUCIONAL');
      expect(ajenoMismoDni.status).toBe(403);
    }

    // Regresar a contexto INSTITUCIONAL con el token PERSONAL
    const switchBackRes = await supertest(app)
      .post('/api/v1/auth/contexto')
      .set('Authorization', `Bearer ${personalToken}`)
      .send({ contexto: 'INSTITUCIONAL' });

    expect(switchBackRes.status).toBe(200);
    expect(switchBackRes.body.contextoActivo).toBe('INSTITUCIONAL');
    expect(switchBackRes.body.usuario.rol).toBe('ESPECIALISTA');
    expect(switchBackRes.body.usuario.areaId).toBe(areaSdaId);
  });
});
