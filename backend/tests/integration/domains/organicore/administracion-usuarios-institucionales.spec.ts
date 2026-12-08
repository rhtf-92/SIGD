import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool, type PoolClient } from 'pg';
import supertest from 'supertest';
import express, { type Express } from 'express';
import { crearUsuariosAdminRouter } from '../../../../src/domains/organicore/usuariosAdmin.routes.js';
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
        return cliente.query(`SAVEPOINT sp_adm_${savepointIdx}`);
      }
      if (txt.startsWith('SET TRANSACTION')) {
        return { rows: [], rowCount: 0 };
      }
      if (txt === 'COMMIT') {
        if (savepointIdx > 0) {
          const id = savepointIdx;
          savepointIdx -= 1;
          return cliente.query(`RELEASE SAVEPOINT sp_adm_${id}`);
        }
        return { rows: [], rowCount: 0 };
      }
      if (txt === 'ROLLBACK') {
        if (savepointIdx > 0) {
          const id = savepointIdx;
          savepointIdx -= 1;
          return cliente.query(`ROLLBACK TO SAVEPOINT sp_adm_${id}`);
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

describe('Integración — Administración de Usuarios Institucionales (IdentiCore ↔ OrganiCore)', () => {
  let basePool: Pool;
  let txClient: PoolClient;
  let pool: Pool;
  let app: Express;
  const SECRET_KEY = 'test_secret_key_with_at_least_32_characters_long_for_security';
  process.env.AUTH_JWT_SECRET = SECRET_KEY;

  const tag = `${Date.now().toString().slice(-5)}${Math.floor(Math.random() * 9 + 1)}`;
  const testDni1 = `87${tag}`;
  const testUsuario1 = `test_docente_${tag}`;
  const testCorreo1 = `test.docente.${tag}@iestpsuiza.edu.pe`;

  const testDniCiudadano = `88${tag}`;
  const testUsuarioEspConCiudadano = `test_esp_ciu_${tag}`;
  const testCorreoEspConCiudadano = `test.esp.ciu.${tag}@iestpsuiza.edu.pe`;

  let adminToken: string;
  let superadminToken: string;
  let personalCtxToken: string;
  let adminUserId: string;
  let superAdminUserId: string;

  let areaSdaId: string;
  let otraAreaId: string | null = null;
  let rolEspecialistaId: string;
  let rolDirectorId: string;
  let createdUserId1: string;
  let userIdDos: string;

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

  async function crearOperadorAdminSintetico(opts: {
    dni: string;
    usuario: string;
    correo: string;
    nombre: string;
    rolCodigo: 'ADMINISTRADOR' | 'SUPERADMINISTRADOR';
    ambitoDelegado?: Record<string, unknown>;
  }): Promise<string> {
    const passHash = await Argon2Service.hash('AdminTest#2026');
    const pRes = await pool.query<{ id_persona: string }>(
      `INSERT INTO sigd_auth.persona (tipo, id_documento) VALUES ('NATURAL', $1) RETURNING id_persona`,
      [opts.dni],
    );
    const idPersona = pRes.rows[0].id_persona;

    await pool.query(
      `INSERT INTO sigd_auth.persona_natural (id_persona, nombres, apellidos, nombre_completo, correo)
       VALUES ($1::uuid, $2, 'Test', $3, $4)`,
      [idPersona, opts.nombre, `${opts.nombre} Test`, opts.correo],
    );

    const cRes = await pool.query<{ id_usuario: string }>(
      `INSERT INTO sigd_auth.cuenta_usuario (
         id_persona, usuario, correo, password_hash, activo, condicion_actor, estado_cuenta, token_version
       ) VALUES ($1::uuid, $2, $3, $4, TRUE, 'INTERNO', 'ACTIVA', 1) RETURNING id_usuario`,
      [idPersona, opts.usuario, opts.correo, passHash],
    );
    const idUsuario = cRes.rows[0].id_usuario;

    const tvRes = await pool.query<{ id_tipo_vinculo: number }>(
      `SELECT id_tipo_vinculo FROM sigd_auth.tipo_vinculo_institucional WHERE codigo = 'ADMINISTRATIVO' LIMIT 1`,
    );
    let idVinculo: string | null = null;
    if (tvRes.rows[0]) {
      const vRes = await pool.query<{ id_vinculo: string }>(
        `INSERT INTO sigd_auth.vinculo_institucional (
           id_persona, id_tipo_vinculo, estado, vigente_desde, verificado, verificado_en, fuente_verificacion
         ) VALUES ($1::uuid, $2, 'ACTIVO', now(), TRUE, now(), 'TEST_SUITE') RETURNING id_vinculo`,
        [idPersona, tvRes.rows[0].id_tipo_vinculo],
      );
      idVinculo = vRes.rows[0]?.id_vinculo ?? null;
    }

    const rolRes = await pool.query<{ rol_id: string }>(
      `SELECT rol_id FROM sigd_org.rol_sistema WHERE codigo = $1 LIMIT 1`,
      [opts.rolCodigo],
    );
    const rolId = rolRes.rows[0].rol_id;

    await pool.query(
      `INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id, area_id, vigente_desde)
       VALUES ($1::uuid, $2::uuid, NULL, now())`,
      [idUsuario, rolId],
    );
    await pool.query(
      `INSERT INTO sigd_org.habilitacion_institucional (
         id_persona, id_usuario, id_vinculo_origen, rol_id, area_id, ambito_delegado, estado, fecha_inicio, motivo
       ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, NULL, $5::jsonb, 'ACTIVA', now() - interval '1 minute', 'Operador admin sintético TX')`,
      [idPersona, idUsuario, idVinculo, rolId, JSON.stringify(opts.ambitoDelegado ?? {})],
    );

    return idUsuario;
  }

  beforeAll(async () => {
    loadEnvIfMissing();
    const databaseUrl =
      process.env.DATABASE_URL ||
      'postgres://postgres:postgres_password@172.20.157.19:5432/sigd_prueba';
    basePool = new Pool({ connectionString: databaseUrl });
    txClient = await basePool.connect();
    await txClient.query('BEGIN');
    pool = crearTxPoolWrapper(txClient);

    const areaRes = await pool.query<{ area_id: string }>(
      `SELECT area_id FROM sigd_org.area WHERE codigo = 'SDA' AND vigente = TRUE LIMIT 1`,
    );
    areaSdaId = areaRes.rows[0]?.area_id;

    const otraAreaRes = await pool.query<{ area_id: string }>(
      `SELECT area_id FROM sigd_org.area WHERE area_id <> $1::uuid AND vigente = TRUE LIMIT 1`,
      [areaSdaId],
    );
    otraAreaId = otraAreaRes.rows[0]?.area_id ?? null;

    const rolEspRes = await pool.query<{ rol_id: string }>(
      `SELECT rol_id FROM sigd_org.rol_sistema WHERE codigo = 'ESPECIALISTA' LIMIT 1`,
    );
    rolEspecialistaId = rolEspRes.rows[0]?.rol_id;

    const rolDirRes = await pool.query<{ rol_id: string }>(
      `SELECT rol_id FROM sigd_org.rol_sistema WHERE codigo = 'DIRECTOR' LIMIT 1`,
    );
    rolDirectorId = rolDirRes.rows[0]?.rol_id;

    // Actores reales aislados en TX y compatibles con Migración 53
    adminUserId = await crearOperadorAdminSintetico({
      dni: `61${tag}`,
      usuario: `admin_tx_${tag}`,
      correo: `admin.tx.${tag}@iestpsuiza.edu.pe`,
      nombre: 'Admin Delegado',
      rolCodigo: 'ADMINISTRADOR',
      ambitoDelegado: {
        rolesPermitidos: ['MESA_PARTES', 'ESPECIALISTA', 'SECRETARIO', 'TESORERIA'],
        areasPermitidas: [areaSdaId],
      },
    });
    superAdminUserId = await crearOperadorAdminSintetico({
      dni: `62${tag}`,
      usuario: `superadmin_tx_${tag}`,
      correo: `superadmin.tx.${tag}@iestpsuiza.edu.pe`,
      nombre: 'SuperAdmin',
      rolCodigo: 'SUPERADMINISTRADOR',
    });

    adminToken = firmarTokenAcceso({
      sub: adminUserId,
      roles: ['ADMINISTRADOR'],
      ctx: 'INSTITUCIONAL',
      tv: 1,
      secreto: SECRET_KEY,
    });
    superadminToken = firmarTokenAcceso({
      sub: superAdminUserId,
      roles: ['SUPERADMINISTRADOR'],
      ctx: 'INSTITUCIONAL',
      tv: 1,
      secreto: SECRET_KEY,
    });
    personalCtxToken = firmarTokenAcceso({
      sub: adminUserId,
      roles: ['CIUDADANO'],
      ctx: 'PERSONAL',
      tv: 1,
      secreto: SECRET_KEY,
    });

    app = express();
    app.locals.__sigdPool = pool;
    app.use(express.json());
    app.use('/api/v1/admin/usuarios', crearUsuariosAdminRouter(pool));
    app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      res.status(err.status ?? err.statusCode ?? 500).json({
        message: err.message,
        code: err.code,
        status: err.status ?? 500,
      });
    });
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

  it('1. POST /api/v1/admin/usuarios registra un usuario institucional individual sin crear vínculos de estudiante', async () => {
    const res = await supertest(app)
      .post('/api/v1/admin/usuarios')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        tipoDocumento: 'DNI',
        numeroDocumento: testDni1,
        nombres: 'Carlos',
        apellidos: 'Bustamante',
        correo: testCorreo1,
        usuario: testUsuario1,
        password: 'PasswordSegura2026!',
        rolId: 'ESPECIALISTA',
        areaId: areaSdaId,
        activo: true,
      });

    expect(res.status).toBe(201);
    expect(res.body).toHaveProperty('idUsuario');
    expect(res.body.usuario).toBe(testUsuario1);
    expect(res.body.correo).toBe(testCorreo1);
    createdUserId1 = res.body.idUsuario;

    const cuentaBd = await pool.query<{ id_usuario: string; id_persona: string; activo: boolean; condicion_actor: string }>(
      `SELECT id_usuario, id_persona, activo, condicion_actor FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1::uuid`,
      [createdUserId1],
    );
    expect(cuentaBd.rows.length).toBe(1);
    const idPersona = cuentaBd.rows[0].id_persona;
    expect(cuentaBd.rows[0].activo).toBe(true);
    expect(cuentaBd.rows[0].condicion_actor).toBe('INTERNO');

    // NO crear vínculos académicos de estudiante (id_tipo_vinculo = 2)
    const vinculosEstudiante = await pool.query(
      `SELECT * FROM sigd_auth.vinculo_institucional WHERE id_persona = $1::uuid AND id_tipo_vinculo = 2`,
      [idPersona],
    );
    expect(vinculosEstudiante.rows.length).toBe(0);

    // Vínculo laboral formal ADMINISTRATIVO activo y habilitación institucional activa (Migración 53)
    const vinculoLaboral = await pool.query(
      `SELECT vi.*
         FROM sigd_auth.vinculo_institucional vi
         JOIN sigd_auth.tipo_vinculo_institucional tv ON tv.id_tipo_vinculo = vi.id_tipo_vinculo
        WHERE vi.id_persona = $1::uuid AND tv.codigo = 'ADMINISTRATIVO' AND vi.estado = 'ACTIVO'`,
      [idPersona],
    );
    expect(vinculoLaboral.rows.length).toBe(1);

    const habBd = await pool.query<{ estado: string }>(
      `SELECT estado FROM sigd_org.habilitacion_institucional WHERE id_usuario = $1::uuid`,
      [createdUserId1],
    );
    expect(habBd.rows[0]?.estado).toBe('ACTIVA');

    const rolBd = await pool.query(
      `SELECT * FROM sigd_org.usuario_rol WHERE id_usuario = $1::uuid AND rol_id = $2::uuid`,
      [createdUserId1, rolEspecialistaId],
    );
    expect(rolBd.rows.length).toBe(1);
  });

  it('2. POST /api/v1/admin/usuarios/institucional no duplica la Persona al registrar otra función con el mismo DNI', async () => {
    const usuarioDos = `test_worker_${tag}`;
    const correoDos = `test.dos.${tag}@iestpsuiza.edu.pe`;

    const res = await supertest(app)
      .post('/api/v1/admin/usuarios/institucional')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        tipoDocumento: 'DNI',
        numeroDocumento: testDni1,
        nombres: 'Carlos',
        apellidos: 'Bustamante',
        correo: correoDos,
        usuario: usuarioDos,
        password: 'PasswordSegura2026!',
        rolId: 'ESPECIALISTA',
        areaId: areaSdaId,
        activo: true,
      });

    expect(res.status).toBe(201);
    userIdDos = res.body.idUsuario;

    const personasRes = await pool.query<{ id_persona: string }>(
      `SELECT id_persona FROM sigd_auth.persona WHERE id_documento = $1`,
      [testDni1],
    );
    expect(personasRes.rows.length).toBe(1);

    // Alcance de área delegado: ADMINISTRADOR limitado a SDA no puede crear en área ajena (403)
    if (otraAreaId) {
      const resAreaFuera = await supertest(app)
        .post('/api/v1/admin/usuarios/institucional')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          tipoDocumento: 'DNI',
          numeroDocumento: `86${tag}`,
          nombres: 'Fuera',
          apellidos: 'Ambito',
          correo: `fuera.${tag}@iestpsuiza.edu.pe`,
          usuario: `fuera_${tag}`,
          password: 'PasswordSegura2026!',
          rolId: 'ESPECIALISTA',
          areaId: otraAreaId,
          activo: true,
        });
      expect(resAreaFuera.status).toBe(403);
      expect(resAreaFuera.body.code).toBe('AREA_FUERA_DE_AMBITO_DELEGADO');
    }
  });

  it('3. PUT /api/v1/admin/usuarios/:id bloquea auto-escalamiento si el solicitante intenta modificarse a sí mismo', async () => {
    const res = await supertest(app)
      .put(`/api/v1/admin/usuarios/${adminUserId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        rol: 'DIRECTOR',
      });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('AUTO_ESCALACION_PROHIBIDA');
  });

  it('4. PUT /api/v1/admin/usuarios/:id bloquea asignar rol DIRECTOR si el solicitante no es SUPERADMINISTRADOR', async () => {
    const res = await supertest(app)
      .put(`/api/v1/admin/usuarios/${createdUserId1}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        rolId: rolDirectorId,
      });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('PRIVILEGIO_INSUFICIENTE_ASIGNACION_ROL');
  });

  it('5. PUT /api/v1/admin/usuarios/:id actualiza estado a INACTIVO y revoca sesiones', async () => {
    await pool.query(
      `INSERT INTO sigd_auth.sesion_usuario (id_usuario, refresh_token, emitido_en, expira_en)
       VALUES ($1::uuid, $2, now(), now() + interval '1 day')`,
      [createdUserId1, `dummy_token_${tag}`],
    );

    const res = await supertest(app)
      .put(`/api/v1/admin/usuarios/${createdUserId1}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        estado: 'INACTIVO',
      });

    expect(res.status).toBe(200);
    expect(res.body.estado).toBe('INACTIVO');

    const cuentaBd = await pool.query<{ activo: boolean }>(
      `SELECT activo FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1::uuid`,
      [createdUserId1],
    );
    expect(cuentaBd.rows[0].activo).toBe(false);

    const sesionBd = await pool.query<{ revocado_en: Date | null }>(
      `SELECT revocado_en FROM sigd_auth.sesion_usuario WHERE id_usuario = $1::uuid`,
      [createdUserId1],
    );
    expect(sesionBd.rows[0].revocado_en).not.toBeNull();
  });

  it('6. PUT /api/v1/admin/usuarios/:id actualiza nombres, correo institucional y reactiva la cuenta', async () => {
    const nuevoCorreo = `carlos.bustamante.nuevo.${tag}@iestpsuiza.edu.pe`;
    const res = await supertest(app)
      .put(`/api/v1/admin/usuarios/${createdUserId1}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        nombres: 'Carlos Alberto',
        apellidos: 'Bustamante Flores',
        correo: nuevoCorreo,
        estado: 'ACTIVO',
      });

    expect(res.status).toBe(200);
    expect(res.body.nombre).toBe('Carlos Alberto Bustamante Flores');
    expect(res.body.correo).toBe(nuevoCorreo);
    expect(res.body.estado).toBe('ACTIVO');

    const personaNat = await pool.query<{ nombre_completo: string; correo: string }>(
      `SELECT pn.nombre_completo, pn.correo FROM sigd_auth.persona_natural pn
       INNER JOIN sigd_auth.cuenta_usuario cu ON cu.id_persona = pn.id_persona
       WHERE cu.id_usuario = $1::uuid`,
      [createdUserId1],
    );
    expect(personaNat.rows[0].nombre_completo).toBe('Carlos Alberto Bustamante Flores');
    expect(personaNat.rows[0].correo).toBe(nuevoCorreo);
  });

  it('7. PUT /api/v1/admin/usuarios/:id permite a SUPERADMINISTRADOR asignar rol DIRECTOR', async () => {
    const res = await supertest(app)
      .put(`/api/v1/admin/usuarios/${createdUserId1}`)
      .set('Authorization', `Bearer ${superadminToken}`)
      .send({
        rolId: rolDirectorId,
      });

    expect(res.status).toBe(200);
    expect(res.body.rol).toBe('Director');

    const rolActual = await pool.query<{ codigo: string }>(
      `SELECT rs.codigo FROM sigd_org.usuario_rol ur
       INNER JOIN sigd_org.rol_sistema rs ON rs.rol_id = ur.rol_id
       WHERE ur.id_usuario = $1::uuid AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())`,
      [createdUserId1],
    );
    expect(rolActual.rows[0].codigo).toBe('DIRECTOR');
  });

  it('8. POST /api/v1/admin/usuarios rechaza crear usuario si el DNI pertenece a una persona con identidad discrepante', async () => {
    const res = await supertest(app)
      .post('/api/v1/admin/usuarios')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        tipoDocumento: 'DNI',
        numeroDocumento: testDni1,
        nombres: 'Roberto',
        apellidos: 'Gomez Bolaños',
        correo: `roberto.gomez.${tag}@iestpsuiza.edu.pe`,
        usuario: `roberto_gomez_${tag}`,
        password: 'PasswordSegura2026!',
        rolId: 'ESPECIALISTA',
        areaId: areaSdaId,
        activo: true,
      });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('DISCREPANCIA_IDENTIDAD_DOCUMENTO');
  });

  it('9. Protege jerarquía sobre DIRECTOR y bloquea sobrescritura de identidad ciudadana cuando ADMINISTRADOR gestiona un ESPECIALISTA', async () => {
    // 9a. createdUserId1 ahora es DIRECTOR: ADMINISTRADOR no puede modificarlo (403 PRIVILEGIO_INSUFICIENTE_JERARQUIA)
    const resJerarquia = await supertest(app)
      .put(`/api/v1/admin/usuarios/${createdUserId1}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        nombres: 'Intento Jerarquia',
        apellidos: 'Sobre Director',
      });
    expect(resJerarquia.status).toBe(403);
    expect(resJerarquia.body.code).toBe('PRIVILEGIO_INSUFICIENTE_JERARQUIA');

    // 9b. Usuario ESPECIALISTA vinculado a una persona con cuenta ciudadana preexistente:
    // ADMINISTRADOR tiene competencia sobre ESPECIALISTA, por lo que alcanza y aplica SOBRESCRITURA_IDENTIDAD_CIUDADANA_PROHIBIDA
    const resEsp = await supertest(app)
      .post('/api/v1/admin/usuarios/institucional')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        tipoDocumento: 'DNI',
        numeroDocumento: testDniCiudadano,
        nombres: 'Lucia',
        apellidos: 'Paredes',
        correo: testCorreoEspConCiudadano,
        usuario: testUsuarioEspConCiudadano,
        password: 'PasswordSegura2026!',
        rolId: 'ESPECIALISTA',
        areaId: areaSdaId,
        activo: true,
      });
    expect(resEsp.status).toBe(201);
    const idUsuarioEsp = resEsp.body.idUsuario;

    const validHash = await Argon2Service.hash('PasswordSegura2026!');
    const cuentaCiudadanoRes = await pool.query<{ id_usuario: string }>(
      `INSERT INTO sigd_auth.cuenta_usuario (id_persona, usuario, correo, password_hash, activo, condicion_actor, estado_cuenta)
       VALUES (
         (SELECT id_persona FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1::uuid),
         $2,
         $3,
         $4,
         true,
         'EXTERNO',
         'ACTIVA'
       ) RETURNING id_usuario`,
      [idUsuarioEsp, `ciudadano_${tag}`, `ciudadano.personal.${tag}@gmail.com`, validHash],
    );
    const idCuentaCiudadano = cuentaCiudadanoRes.rows[0].id_usuario;

    const rolCiudadanoRes = await pool.query<{ rol_id: string }>(
      `SELECT rol_id FROM sigd_org.rol_sistema WHERE codigo = 'CIUDADANO' LIMIT 1`,
    );
    if (rolCiudadanoRes.rows[0]) {
      await pool.query(
        `INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id, vigente_desde)
         VALUES ($1::uuid, $2::uuid, now())`,
        [idCuentaCiudadano, rolCiudadanoRes.rows[0].rol_id],
      );
    }

    const resSobrescritura = await supertest(app)
      .put(`/api/v1/admin/usuarios/${idUsuarioEsp}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        nombres: 'Lucia Mutada',
        apellidos: 'Apellidos Ficticios',
      });

    expect(resSobrescritura.status).toBe(403);
    expect(resSobrescritura.body.code).toBe('SOBRESCRITURA_IDENTIDAD_CIUDADANA_PROHIBIDA');
  });

  it('10. Revocación de habilitaciones institucionales y rechazo de contexto PERSONAL en rutas admin', async () => {
    // Contexto PERSONAL rechazado con 403 en ruta admin
    const resPersonal = await supertest(app)
      .get('/api/v1/admin/usuarios')
      .set('Authorization', `Bearer ${personalCtxToken}`);
    expect(resPersonal.status).toBe(403);

    // Revocar habilitación de adminSintetico por parte de SUPERADMINISTRADOR invalida su token institucional
    const habRes = await pool.query<{ habilitacion_id: string }>(
      `SELECT habilitacion_id FROM sigd_org.habilitacion_institucional
        WHERE id_usuario = $1::uuid AND estado = 'ACTIVA' LIMIT 1`,
      [adminUserId],
    );
    const habAdminId = habRes.rows[0].habilitacion_id;

    const resRevocar = await supertest(app)
      .patch(`/api/v1/admin/usuarios/${adminUserId}/habilitaciones/${habAdminId}/estado`)
      .set('Authorization', `Bearer ${superadminToken}`)
      .send({
        estado: 'REVOCADA',
        motivo: 'Fin temporal de delegación administrativa en prueba TX',
      });
    expect(resRevocar.status).toBe(200);

    // El JWT previo con tv=1 debe ser rechazado con 401 por incremento de token_version
    const resTokenViejo = await supertest(app)
      .get('/api/v1/admin/usuarios')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(resTokenViejo.status).toBe(401);

    // Incluso un JWT nuevo con tv=2 pero sin habilitación institucional vigente debe recibir 403
    const tokenAdminSinHab = firmarTokenAcceso({
      sub: adminUserId,
      roles: ['ADMINISTRADOR'],
      ctx: 'INSTITUCIONAL',
      tv: 2,
      secreto: SECRET_KEY,
    });
    const resSinHab = await supertest(app)
      .get('/api/v1/admin/usuarios')
      .set('Authorization', `Bearer ${tokenAdminSinHab}`);
    expect(resSinHab.status).toBe(403);
  });
});
