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
        return cliente.query(`SAVEPOINT sp_seg03_${savepointIdx}`);
      }
      if (txt.startsWith('SET TRANSACTION')) {
        return { rows: [], rowCount: 0 };
      }
      if (txt === 'COMMIT') {
        if (savepointIdx > 0) {
          const id = savepointIdx;
          savepointIdx -= 1;
          return cliente.query(`RELEASE SAVEPOINT sp_seg03_${id}`);
        }
        return { rows: [], rowCount: 0 };
      }
      if (txt === 'ROLLBACK') {
        if (savepointIdx > 0) {
          const id = savepointIdx;
          savepointIdx -= 1;
          return cliente.query(`ROLLBACK TO SAVEPOINT sp_seg03_${id}`);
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

function hashRefreshToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

describe('SEG-03 · Revocación Uniforme de Sesiones, Token Version y Habilitaciones (HTTP Real + PostgreSQL TX Aislada)', () => {
  let basePool: Pool;
  let txClient: PoolClient;
  let pool: Pool;
  let app: Express;

  const secret = process.env.AUTH_JWT_SECRET || 'test_secret_key_with_at_least_32_characters_long_for_security';
  process.env.AUTH_JWT_SECRET = secret;

  const tag = `${Date.now().toString().slice(-5)}${Math.floor(Math.random() * 9 + 1)}`;

  let idPersonaAdmin: string;
  let idUsuarioAdmin: string;
  let idPersonaTesorero: string;
  let idUsuarioTesorero: string;
  let idPersonaDirector: string;
  let idUsuarioDirector: string;
  let idPersonaRevocado: string;
  let idUsuarioRevocado: string;
  let idPersonaVencido: string;
  let idUsuarioVencido: string;
  let idPersonaDesactivado: string;
  let idUsuarioDesactivado: string;
  let idPersonaCiudadano: string;
  let idUsuarioCiudadano: string;

  let rolAdminId: string;
  let rolTesoreriaId: string;
  let rolDirectorId: string;
  let rolEspecialistaId: string;
  let rolCiudadanoId: string;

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

    const passHash = await Argon2Service.hash('Seg03Secret#2026');

    // Consultar IDs de roles existentes en sigd_org.rol_sistema
    const rAdmin = await pool.query<{ rol_id: string }>(
      `SELECT rol_id FROM sigd_org.rol_sistema WHERE codigo = 'ADMINISTRADOR' LIMIT 1`,
    );
    const rTeso = await pool.query<{ rol_id: string }>(
      `SELECT rol_id FROM sigd_org.rol_sistema WHERE codigo = 'TESORERIA' LIMIT 1`,
    );
    const rDir = await pool.query<{ rol_id: string }>(
      `SELECT rol_id FROM sigd_org.rol_sistema WHERE codigo = 'DIRECTOR' LIMIT 1`,
    );
    const rEsp = await pool.query<{ rol_id: string }>(
      `SELECT rol_id FROM sigd_org.rol_sistema WHERE codigo = 'ESPECIALISTA' LIMIT 1`,
    );
    const rCiu = await pool.query<{ rol_id: string }>(
      `SELECT rol_id FROM sigd_org.rol_sistema WHERE codigo = 'CIUDADANO' LIMIT 1`,
    );

    rolAdminId = rAdmin.rows[0].rol_id;
    rolTesoreriaId = rTeso.rows[0].rol_id;
    rolDirectorId = rDir.rows[0].rol_id;
    rolEspecialistaId = rEsp.rows[0].rol_id;
    rolCiudadanoId = rCiu.rows[0]?.rol_id ?? rolAdminId;

    const tvAdm = await pool.query<{ id_tipo_vinculo: number }>(
      `SELECT id_tipo_vinculo FROM sigd_auth.tipo_vinculo_institucional WHERE codigo = 'ADMINISTRATIVO' LIMIT 1`,
    );
    const idTipoVinculo = tvAdm.rows[0]?.id_tipo_vinculo ?? 1;

    // Helper para crear persona y usuario
    async function crearUsuarioFixture(
      dni: string,
      nombres: string,
      apellidos: string,
      usuario: string,
      correo: string,
      opts: {
        activo?: boolean;
        estadoCuenta?: string;
        condicionActor?: string;
        tokenVersion?: number;
      } = {},
    ): Promise<{ idPersona: string; idUsuario: string }> {
      const p = await pool.query<{ id_persona: string }>(
        `INSERT INTO sigd_auth.persona (tipo, id_documento) VALUES ('NATURAL', $1) RETURNING id_persona`,
        [dni],
      );
      const idP = p.rows[0].id_persona;
      await pool.query(
        `INSERT INTO sigd_auth.persona_natural (id_persona, nombres, apellidos, nombre_completo, correo)
         VALUES ($1::uuid, $2, $3, $4, $5)`,
        [idP, nombres, apellidos, `${nombres} ${apellidos}`, correo],
      );
      const u = await pool.query<{ id_usuario: string }>(
        `INSERT INTO sigd_auth.cuenta_usuario (
           id_persona, usuario, correo, password_hash, activo, condicion_actor, estado_cuenta, token_version
         ) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8) RETURNING id_usuario`,
        [
          idP,
          usuario,
          correo,
          passHash,
          opts.activo ?? true,
          opts.condicionActor ?? 'INTERNO',
          opts.estadoCuenta ?? 'ACTIVA',
          opts.tokenVersion ?? 1,
        ],
      );
      return { idPersona: idP, idUsuario: u.rows[0].id_usuario };
    }

    // 1. Usuario ADMINISTRADOR activo
    const adminFix = await crearUsuarioFixture(
      `81${tag}`,
      'Admin',
      'Seg03',
      `admin_seg03_${tag}`,
      `admin.seg03.${tag}@iestpsuiza.edu.pe`,
    );
    idPersonaAdmin = adminFix.idPersona;
    idUsuarioAdmin = adminFix.idUsuario;

    const vAdmin = await pool.query<{ id_vinculo: string }>(
      `INSERT INTO sigd_auth.vinculo_institucional (
         id_persona, id_tipo_vinculo, estado, vigente_desde, verificado, verificado_en, fuente_verificacion
       ) VALUES ($1::uuid, $2, 'ACTIVO', now(), TRUE, now(), 'TEST_SEG03') RETURNING id_vinculo`,
      [idPersonaAdmin, idTipoVinculo],
    );
    await pool.query(
      `INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id, area_id, vigente_desde)
       VALUES ($1::uuid, $2::uuid, NULL, now())`,
      [idUsuarioAdmin, rolAdminId],
    );
    await pool.query(
      `INSERT INTO sigd_org.habilitacion_institucional (
         id_persona, id_usuario, id_vinculo_origen, rol_id, area_id, ambito_delegado, estado, fecha_inicio, motivo
       ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, NULL, $5::jsonb, 'ACTIVA', now() - interval '1 minute', 'Admin activo SEG03')`,
      [
        idPersonaAdmin,
        idUsuarioAdmin,
        vAdmin.rows[0].id_vinculo,
        rolAdminId,
        JSON.stringify({ rolesPermitidos: ['ADMINISTRADOR'] }),
      ],
    );

    // 2. Usuario TESORERO activo
    const tesoFix = await crearUsuarioFixture(
      `82${tag}`,
      'Tesorero',
      'Seg03',
      `teso_seg03_${tag}`,
      `teso.seg03.${tag}@iestpsuiza.edu.pe`,
    );
    idPersonaTesorero = tesoFix.idPersona;
    idUsuarioTesorero = tesoFix.idUsuario;

    await pool.query(
      `INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id, area_id, vigente_desde)
       VALUES ($1::uuid, $2::uuid, NULL, now())`,
      [idUsuarioTesorero, rolTesoreriaId],
    );
    await pool.query(
      `INSERT INTO sigd_org.habilitacion_institucional (
         id_persona, id_usuario, id_vinculo_origen, rol_id, area_id, ambito_delegado, estado, fecha_inicio, motivo
       ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, NULL, $5::jsonb, 'ACTIVA', now() - interval '1 minute', 'Tesorero activo SEG03')`,
      [
        idPersonaTesorero,
        idUsuarioTesorero,
        vAdmin.rows[0].id_vinculo,
        rolTesoreriaId,
        JSON.stringify({ rolesPermitidos: ['TESORERIA'] }),
      ],
    );

    // 3. Usuario DIRECTOR activo
    const dirFix = await crearUsuarioFixture(
      `83${tag}`,
      'Director',
      'Seg03',
      `dir_seg03_${tag}`,
      `dir.seg03.${tag}@iestpsuiza.edu.pe`,
    );
    idPersonaDirector = dirFix.idPersona;
    idUsuarioDirector = dirFix.idUsuario;

    await pool.query(
      `INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id, area_id, vigente_desde)
       VALUES ($1::uuid, $2::uuid, NULL, now())`,
      [idUsuarioDirector, rolDirectorId],
    );
    await pool.query(
      `INSERT INTO sigd_org.habilitacion_institucional (
         id_persona, id_usuario, id_vinculo_origen, rol_id, area_id, ambito_delegado, estado, fecha_inicio, motivo
       ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, NULL, $5::jsonb, 'ACTIVA', now() - interval '1 minute', 'Director activo SEG03')`,
      [
        idPersonaDirector,
        idUsuarioDirector,
        vAdmin.rows[0].id_vinculo,
        rolDirectorId,
        JSON.stringify({ rolesPermitidos: ['DIRECTOR'] }),
      ],
    );

    // 4. Usuario con HABILITACION REVOCADA
    const revFix = await crearUsuarioFixture(
      `84${tag}`,
      'Funcionario',
      'Revocado',
      `revocado_seg03_${tag}`,
      `revocado.seg03.${tag}@iestpsuiza.edu.pe`,
    );
    idPersonaRevocado = revFix.idPersona;
    idUsuarioRevocado = revFix.idUsuario;

    await pool.query(
      `INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id, area_id, vigente_desde)
       VALUES ($1::uuid, $2::uuid, NULL, now())`,
      [idUsuarioRevocado, rolEspecialistaId],
    );
    await pool.query(
      `INSERT INTO sigd_org.habilitacion_institucional (
         id_persona, id_usuario, id_vinculo_origen, rol_id, area_id, ambito_delegado, estado, fecha_inicio, motivo
       ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, NULL, $5::jsonb, 'REVOCADA', now() - interval '10 days', 'Revocado por cese de funciones')`,
      [
        idPersonaRevocado,
        idUsuarioRevocado,
        vAdmin.rows[0].id_vinculo,
        rolEspecialistaId,
        JSON.stringify({ rolesPermitidos: ['ESPECIALISTA'] }),
      ],
    );

    // 5. Usuario con HABILITACION VENCIDA
    const vencFix = await crearUsuarioFixture(
      `85${tag}`,
      'Funcionario',
      'Vencido',
      `vencido_seg03_${tag}`,
      `vencido.seg03.${tag}@iestpsuiza.edu.pe`,
    );
    idPersonaVencido = vencFix.idPersona;
    idUsuarioVencido = vencFix.idUsuario;

    await pool.query(
      `INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id, area_id, vigente_desde)
       VALUES ($1::uuid, $2::uuid, NULL, now())`,
      [idUsuarioVencido, rolEspecialistaId],
    );
    await pool.query(
      `INSERT INTO sigd_org.habilitacion_institucional (
         id_persona, id_usuario, id_vinculo_origen, rol_id, area_id, ambito_delegado, estado, fecha_inicio, fecha_fin, motivo
       ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, NULL, $5::jsonb, 'ACTIVA', now() - interval '30 days', now() - interval '1 hour', 'Contrato finalizado')`,
      [
        idPersonaVencido,
        idUsuarioVencido,
        vAdmin.rows[0].id_vinculo,
        rolEspecialistaId,
        JSON.stringify({ rolesPermitidos: ['ESPECIALISTA'] }),
      ],
    );

    // 6. Usuario con CUENTA DESACTIVADA / SUSPENDIDA
    const desFix = await crearUsuarioFixture(
      `86${tag}`,
      'Cuenta',
      'Desactivada',
      `desact_seg03_${tag}`,
      `desact.seg03.${tag}@iestpsuiza.edu.pe`,
      { activo: false, estadoCuenta: 'SUSPENDIDA' },
    );
    idPersonaDesactivado = desFix.idPersona;
    idUsuarioDesactivado = desFix.idUsuario;

    // 7. Usuario CIUDADANO (cuenta activa, sin habilitación institucional)
    const ciuFix = await crearUsuarioFixture(
      `87${tag}`,
      'Ciudadano',
      'Comun',
      `ciu_seg03_${tag}`,
      `ciu.seg03.${tag}@gmail.com`,
      { condicionActor: 'EXTERNO' },
    );
    idPersonaCiudadano = ciuFix.idPersona;
    idUsuarioCiudadano = ciuFix.idUsuario;
  });

  afterAll(async () => {
    if (txClient) {
      await txClient.query('ROLLBACK');
      txClient.release();
    }
    if (basePool) {
      await basePool.end();
    }
  });

  describe('1. Sesión institucional válida con habilitación activa', () => {
    it('permite acceso a endpoints institucionales y autenticación cuando sesión y habilitación están activas', async () => {
      const token = firmarTokenAcceso({
        sub: idUsuarioAdmin,
        roles: ['ADMINISTRADOR'],
        ctx: 'INSTITUCIONAL',
        tv: 1,
        expiraSegundos: 300,
      });

      const resMe = await supertest(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${token}`);
      expect(resMe.status).toBe(200);
      expect(resMe.body.id).toBe(idUsuarioAdmin);

      const resAreas = await supertest(app)
        .get('/api/v1/organigrama/areas-activas')
        .set('Authorization', `Bearer ${token}`);
      expect(resAreas.status).toBe(200);
      expect(Array.isArray(resAreas.body)).toBe(true);

      const resUsuarios = await supertest(app)
        .get('/api/v1/admin/usuarios')
        .set('Authorization', `Bearer ${token}`);
      expect(resUsuarios.status).toBe(200);
    });
  });

  describe('2. Bypass de token_version eliminado: tokens sin claim tv son rechazados', () => {
    it('rechaza incondicionalmente con 401 TOKEN_VERSION_REQUERIDO si el claim tv es omitido o null', async () => {
      // Token emitido sin claim tv
      const tokenSinTv = firmarTokenAcceso({
        sub: idUsuarioAdmin,
        roles: ['ADMINISTRADOR'],
        ctx: 'INSTITUCIONAL',
        tv: null, // fuerza omisión del claim tv
        expiraSegundos: 300,
      });

      // Debe ser rechazado en /auth/me
      const resMe = await supertest(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${tokenSinTv}`);
      expect(resMe.status).toBe(401);
      expect(JSON.stringify(resMe.body)).toContain('TOKEN_VERSION_REQUERIDO');

      // Debe ser rechazado en Tesorería
      const resTeso = await supertest(app)
        .get('/api/v1/tesoreria/ordenes')
        .set('Authorization', `Bearer ${tokenSinTv}`);
      expect(resTeso.status).toBe(401);

      // Debe ser rechazado en Casilla
      const resCasilla = await supertest(app)
        .get('/api/v1/casilla/notificaciones')
        .set('Authorization', `Bearer ${tokenSinTv}`);
      expect(resCasilla.status).toBe(401);

      // Debe ser rechazado en Storage
      const resStorage = await supertest(app)
        .post('/api/v1/storage/presigned-url')
        .set('Authorization', `Bearer ${tokenSinTv}`)
        .send({ key: 'test.pdf', contentType: 'application/pdf', accion: 'subir' });
      expect(resStorage.status).toBe(401);

      // Debe ser rechazado en RutaDoc
      const resRutaDoc = await supertest(app)
        .get('/api/v1/expedientes')
        .set('Authorization', `Bearer ${tokenSinTv}`);
      expect(resRutaDoc.status).toBe(401);
    });
  });

  describe('3. Revocación inmediata por incremento de token_version', () => {
    it('rechaza con 401 TOKEN_REVOCADO en la siguiente petición inmediata cuando token_version cambia en BD', async () => {
      // 1. Emitir token con tv = 1
      const token = firmarTokenAcceso({
        sub: idUsuarioAdmin,
        roles: ['ADMINISTRADOR'],
        ctx: 'INSTITUCIONAL',
        tv: 1,
        expiraSegundos: 300,
      });

      // 2. Primera petición: responde 200 OK
      const resInicial = await supertest(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${token}`);
      expect(resInicial.status).toBe(200);

      // 3. Incrementar token_version en BD (simulando revocación administrativa o cambio de clave)
      await pool.query(
        `UPDATE sigd_auth.cuenta_usuario SET token_version = token_version + 1 WHERE id_usuario = $1::uuid`,
        [idUsuarioAdmin],
      );

      // 4. Siguiente petición HTTP con el mismo token previo: debe ser rechazada de inmediato
      const resRevocadoMe = await supertest(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${token}`);
      expect(resRevocadoMe.status).toBe(401);
      expect(JSON.stringify(resRevocadoMe.body)).toContain('TOKEN_REVOCADO');

      // 5. Comprobar que routers secundarios también rechazan de inmediato
      const resRevocadoAreas = await supertest(app)
        .get('/api/v1/organigrama/areas-activas')
        .set('Authorization', `Bearer ${token}`);
      expect(resRevocadoAreas.status).toBe(401);

      const resRevocadoUsuarios = await supertest(app)
        .get('/api/v1/admin/usuarios')
        .set('Authorization', `Bearer ${token}`);
      expect(resRevocadoUsuarios.status).toBe(401);

      // Restaurar token_version para no afectar otros tests del usuario admin
      await pool.query(
        `UPDATE sigd_auth.cuenta_usuario SET token_version = 1 WHERE id_usuario = $1::uuid`,
        [idUsuarioAdmin],
      );
    });
  });

  describe('4. Cuentas suspendidas o desactivadas en PostgreSQL', () => {
    it('responde 403 ACCOUNT_DISABLED a cualquier petición de una cuenta suspendida o desactivada', async () => {
      const tokenDesactivado = firmarTokenAcceso({
        sub: idUsuarioDesactivado,
        roles: ['CIUDADANO'],
        ctx: 'PERSONAL',
        tv: 1,
        expiraSegundos: 300,
      });

      const resMe = await supertest(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${tokenDesactivado}`);
      expect(resMe.status).toBe(403);
      expect(JSON.stringify(resMe.body)).toContain('ACCOUNT_DISABLED');

      const resCasilla = await supertest(app)
        .get('/api/v1/casilla/notificaciones')
        .set('Authorization', `Bearer ${tokenDesactivado}`);
      expect(resCasilla.status).toBe(403);
      expect(JSON.stringify(resCasilla.body)).toContain('ACCOUNT_DISABLED');

      const resMisExp = await supertest(app)
        .get('/api/v1/tramites/mis-expedientes')
        .set('Authorization', `Bearer ${tokenDesactivado}`);
      expect(resMisExp.status).toBe(403);
    });
  });

  describe('5. Habilitación institucional revocada (estado = REVOCADA)', () => {
    it('deniega acceso con 403 a endpoints institucionales si la habilitación está revocada', async () => {
      const tokenRevocado = firmarTokenAcceso({
        sub: idUsuarioRevocado,
        roles: ['ESPECIALISTA'],
        ctx: 'INSTITUCIONAL',
        tv: 1,
        expiraSegundos: 300,
      });

      const resAreas = await supertest(app)
        .get('/api/v1/organigrama/areas-activas')
        .set('Authorization', `Bearer ${tokenRevocado}`);
      expect(resAreas.status).toBe(403);
      expect(JSON.stringify(resAreas.body)).toContain('revocada, suspendida o venció');

      const resExpedientes = await supertest(app)
        .get('/api/v1/expedientes')
        .set('Authorization', `Bearer ${tokenRevocado}`);
      expect([401, 403]).toContain(resExpedientes.status);
    });
  });

  describe('6. Habilitación institucional vencida (fecha_fin < now())', () => {
    it('deniega acceso con 403 a endpoints institucionales si la fecha_fin ya expiró', async () => {
      const tokenVencido = firmarTokenAcceso({
        sub: idUsuarioVencido,
        roles: ['ESPECIALISTA'],
        ctx: 'INSTITUCIONAL',
        tv: 1,
        expiraSegundos: 300,
      });

      const resAreas = await supertest(app)
        .get('/api/v1/organigrama/areas-activas')
        .set('Authorization', `Bearer ${tokenVencido}`);
      expect(resAreas.status).toBe(403);
      expect(JSON.stringify(resAreas.body)).toContain('revocada, suspendida o venció');
    });
  });

  describe('7. Rol institucional retirado o no correspondiente', () => {
    it('deniega acceso si el token posee un rol que ya no figura en la habilitación activa', async () => {
      // El usuario admin tiene habilitado ADMINISTRADOR, pero intenta usar un token con rol DIRECTOR
      const tokenRolInvalido = firmarTokenAcceso({
        sub: idUsuarioAdmin,
        roles: ['DIRECTOR'],
        ctx: 'INSTITUCIONAL',
        tv: 1,
        expiraSegundos: 300,
      });

      const resAreas = await supertest(app)
        .get('/api/v1/organigrama/areas-activas')
        .set('Authorization', `Bearer ${tokenRolInvalido}`);
      expect(resAreas.status).toBe(403);
      expect(JSON.stringify(resAreas.body)).toContain('ya no se encuentra habilitado');
    });
  });

  describe('8. Contexto PERSONAL intentando acceder a endpoints institucionales', () => {
    it('deniega con 403 si un token con ctx=PERSONAL intenta ejecutar funciones institucionales', async () => {
      // Usuario administrador usando token PERSONAL
      const tokenPersonal = firmarTokenAcceso({
        sub: idUsuarioAdmin,
        roles: ['CIUDADANO'],
        ctx: 'PERSONAL',
        tv: 1,
        expiraSegundos: 300,
      });

      const resUsuarios = await supertest(app)
        .get('/api/v1/admin/usuarios')
        .set('Authorization', `Bearer ${tokenPersonal}`);
      expect(resUsuarios.status).toBe(403);

      const resAreas = await supertest(app)
        .get('/api/v1/organigrama/areas-activas')
        .set('Authorization', `Bearer ${tokenPersonal}`);
      expect(resAreas.status).toBe(403);

      const resTeso = await supertest(app)
        .get('/api/v1/tesoreria/ordenes')
        .set('Authorization', `Bearer ${tokenPersonal}`);
      expect(resTeso.status).toBe(403);
    });
  });

  describe('9. Inviolabilidad del contexto firmado ante cabecera x-contexto-operacion', () => {
    it('no permite escalar privilegios enviando x-contexto-operacion: INSTITUCIONAL con token PERSONAL', async () => {
      const tokenPersonal = firmarTokenAcceso({
        sub: idUsuarioAdmin,
        roles: ['CIUDADANO'],
        ctx: 'PERSONAL',
        tv: 1,
        expiraSegundos: 300,
      });

      const res = await supertest(app)
        .get('/api/v1/admin/usuarios')
        .set('Authorization', `Bearer ${tokenPersonal}`)
        .set('x-contexto-operacion', 'INSTITUCIONAL');
      expect(res.status).toBe(403);
    });
  });

  describe('10. Preservación de derechos del contexto PERSONAL tras revocación institucional', () => {
    it('permite a un funcionario revocado acceder a su casilla y trámites personales con token PERSONAL', async () => {
      // El funcionario revocado tiene su habilitación institucional REVOCADA,
      // pero su cuenta de ciudadano sigue activa.
      const tokenPersonalRevocado = firmarTokenAcceso({
        sub: idUsuarioRevocado,
        roles: ['CIUDADANO'],
        ctx: 'PERSONAL',
        tv: 1,
        expiraSegundos: 300,
      });

      // Su acceso personal en /auth/me responde 200 OK
      const resMe = await supertest(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${tokenPersonalRevocado}`);
      expect(resMe.status).toBe(200);
      expect(resMe.body.id).toBe(idUsuarioRevocado);

      // Su casilla personal responde 200 OK
      const resCasilla = await supertest(app)
        .get('/api/v1/casilla/notificaciones')
        .set('Authorization', `Bearer ${tokenPersonalRevocado}`);
      expect(resCasilla.status).toBe(200);

      // Sus trámites personales responden 200 OK
      const resMisExp = await supertest(app)
        .get('/api/v1/tramites/mis-expedientes')
        .set('Authorization', `Bearer ${tokenPersonalRevocado}`);
      expect(resMisExp.status).toBe(200);

      // Pero si intenta funciones institucionales, es bloqueado con 403
      const resInst = await supertest(app)
        .get('/api/v1/organigrama/areas-activas')
        .set('Authorization', `Bearer ${tokenPersonalRevocado}`);
      expect(resInst.status).toBe(403);
    });
  });

  describe('11. Fail-closed ante fallos de conectividad o indisponibilidad de PostgreSQL', () => {
    it('responde 503 DATABASE_UNAVAILABLE ante caída o error irrecuperable de base de datos (nunca 200)', async () => {
      const poolCaido = {
        query: async () => {
          const err: any = new Error('connect ECONNREFUSED 127.0.0.1:5432');
          err.code = 'ECONNREFUSED';
          throw err;
        },
        connect: async () => {
          const err: any = new Error('connect ECONNREFUSED 127.0.0.1:5432');
          err.code = 'ECONNREFUSED';
          throw err;
        },
        end: async () => undefined,
        on: () => undefined,
      } as unknown as Pool;

      const appCaida = construirApp(poolCaido);

      const token = firmarTokenAcceso({
        sub: idUsuarioAdmin,
        roles: ['ADMINISTRADOR'],
        ctx: 'INSTITUCIONAL',
        tv: 1,
        expiraSegundos: 300,
      });

      const res = await supertest(appCaida)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${token}`);
      expect(res.status).toBe(503);
      expect(JSON.stringify(res.body)).toContain('DATABASE_UNAVAILABLE');
    });
  });

  describe('12. Protección exhaustiva en routers Tesorería, Casilla, Storage, TramiCore, RutaDoc y DocuCore', () => {
    it('Tesoreria: rechaza si el token no es de tesorería institucional o está revocado', async () => {
      const tokenTesorero = firmarTokenAcceso({
        sub: idUsuarioTesorero,
        roles: ['TESORERIA'],
        ctx: 'INSTITUCIONAL',
        tv: 1,
        expiraSegundos: 300,
      });

      // Tesorero legítimo con sesión activa -> 200 OK
      const resOk = await supertest(app)
        .get('/api/v1/tesoreria/ordenes')
        .set('Authorization', `Bearer ${tokenTesorero}`);
      expect(resOk.status).toBe(200);

      // Token con tv incorrecto (revocado) -> 401
      const tokenMalo = firmarTokenAcceso({
        sub: idUsuarioTesorero,
        roles: ['TESORERIA'],
        ctx: 'INSTITUCIONAL',
        tv: 999,
        expiraSegundos: 300,
      });
      const resMalo = await supertest(app)
        .get('/api/v1/tesoreria/ordenes')
        .set('Authorization', `Bearer ${tokenMalo}`);
      expect(resMalo.status).toBe(401);
    });

    it('Casilla: rechaza con 401 ante tv desfasado', async () => {
      const tokenMalo = firmarTokenAcceso({
        sub: idUsuarioCiudadano,
        roles: ['CIUDADANO'],
        ctx: 'PERSONAL',
        tv: 999,
        expiraSegundos: 300,
      });
      const res = await supertest(app)
        .get('/api/v1/casilla/notificaciones')
        .set('Authorization', `Bearer ${tokenMalo}`);
      expect(res.status).toBe(401);
    });

    it('Storage: autenticarActorStorage rechaza tokens revocados o sin tv', async () => {
      const tokenMalo = firmarTokenAcceso({
        sub: idUsuarioAdmin,
        roles: ['ADMINISTRADOR'],
        ctx: 'INSTITUCIONAL',
        tv: 888,
        expiraSegundos: 300,
      });
      const res = await supertest(app)
        .post('/api/v1/storage/presigned-url')
        .set('Authorization', `Bearer ${tokenMalo}`)
        .send({ key: 'test.pdf', contentType: 'application/pdf', accion: 'subir' });
      expect(res.status).toBe(401);
    });

    it('DocuCore: proyección/aprobación de resoluciones protegida contra sesión revocada', async () => {
      const tokenMalo = firmarTokenAcceso({
        sub: idUsuarioDirector,
        roles: ['DIRECTOR'],
        ctx: 'INSTITUCIONAL',
        tv: 777,
        expiraSegundos: 300,
      });
      const res = await supertest(app)
        .post('/api/v1/resoluciones/proyectar')
        .set('Authorization', `Bearer ${tokenMalo}`)
        .send({
          expedienteId: '00000000-0000-4000-8000-000000000001',
          tipoResolucion: 'DIRECTORAL',
          visto: 'Visto el informe de resoluciones institucionales',
          considerandos: ['Considerando que cumple con los requisitos vigentes'],
          articulos: [{ numero: 1, texto: 'Articulo primero aprobar la resolucion' }],
        });
      expect(res.status).toBe(401);
    });

    it('TramiCore: entrega presencial institucional rechaza contexto PERSONAL', async () => {
      const tokenPersonal = firmarTokenAcceso({
        sub: idUsuarioAdmin,
        roles: ['CIUDADANO'],
        ctx: 'PERSONAL',
        tv: 1,
        expiraSegundos: 300,
      });
      const res = await supertest(app)
        .post('/api/v1/tramites/expedientes/00000000-0000-4000-8000-000000000001/recojo-presencial/entregar')
        .set('Authorization', `Bearer ${tokenPersonal}`)
        .send({ codigoRecojo: 'TKT-1234' });
      expect(res.status).toBe(403);
    });
  });

  describe('13. Refresh token rotation y validación de sesiones revocadas', () => {
    it('POST /auth/refresh rechaza con 401 si la sesión fue revocada o el refresh token no existe', async () => {
      const res = await supertest(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: 'un-token-inexistente-que-tiene-al-menos-20-caracteres' });
      expect(res.status).toBe(401);
    });

    it('POST /auth/refresh rechaza con 403 ACCOUNT_DISABLED si la cuenta está suspendida', async () => {
      const rawRefresh = crypto.randomBytes(32).toString('hex');
      const hash = hashRefreshToken(rawRefresh);
      const exp = new Date(Date.now() + 24 * 60 * 60 * 1000);

      await pool.query(
        `INSERT INTO sigd_auth.sesion_usuario (id_usuario, refresh_token, expira_en)
         VALUES ($1::uuid, $2, $3)`,
        [idUsuarioDesactivado, hash, exp],
      );

      const res = await supertest(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: rawRefresh });
      expect(res.status).toBe(403);
      expect(JSON.stringify(res.body)).toContain('ACCOUNT_DISABLED');
    });
  });

  describe('14. Rutas públicas legítimas operativas sin credenciales', () => {
    it('mantiene abiertas y funcionales las rutas públicas CUT, CVD y modalidades de entrega', async () => {
      // 1. Modalidades disponibles de entrega
      const resModalidades = await supertest(app)
        .get('/api/v1/tramites/entrega/modalidades-disponibles');
      expect(resModalidades.status).toBe(200);
      expect(resModalidades.body.modalidadesSinCuenta).toBeDefined();

      // 2. Validador público de CVD (debe responder 404 documento no encontrado, NUNCA 401/403)
      const resCvd = await supertest(app)
        .get('/api/v1/validador/cvd/CVD-TEST-INEXISTENTE-99999');
      expect(resCvd.status).toBe(404);
      expect(resCvd.status).not.toBe(401);
      expect(resCvd.status).not.toBe(403);

      // 3. Consulta pública de expedientes CUT (responde 404 o 400 por no encontrado, NUNCA 401/403)
      const resCut = await supertest(app)
        .get('/api/v1/tramites/consulta-publica?cut=EXP-2026-999999');
      expect(resCut.status).not.toBe(401);
      expect(resCut.status).not.toBe(403);
    });
  });

  describe('15. Administrador sin autoridad documental de negocio en Resoluciones', () => {
    it('impide a un Administrador proyectar o emitir resoluciones directorales si no ostenta rol DIRECTOR', async () => {
      const tokenAdmin = firmarTokenAcceso({
        sub: idUsuarioAdmin,
        roles: ['ADMINISTRADOR'],
        ctx: 'INSTITUCIONAL',
        tv: 1,
        expiraSegundos: 300,
      });

      const res = await supertest(app)
        .post('/api/v1/resoluciones/proyectar')
        .set('Authorization', `Bearer ${tokenAdmin}`)
        .send({
          expedienteId: '00000000-0000-4000-8000-000000000001',
          tipoResolucion: 'DIRECTORAL',
          visto: 'Visto el informe de resoluciones institucionales',
          considerandos: ['Considerando que cumple con los requisitos vigentes'],
          articulos: [{ numero: 1, texto: 'Articulo primero aprobar la resolucion' }],
        });
      expect(res.status).toBe(403);
      expect(JSON.stringify(res.body)).toContain('PODER_TECNICO_SIN_AUTORIDAD_NEGOCIO');
    });
  });
});
