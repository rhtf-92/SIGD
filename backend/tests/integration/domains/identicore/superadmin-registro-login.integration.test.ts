import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import request from 'supertest';

import { construirApp } from '../../../../src/app.js';
import { verificarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { Argon2Service } from '../../../../src/domains/identicore/argon2.service.js';

process.env.AUTH_JWT_SECRET ??= 'test-only-jwt-secret-for-superadmin-auth-integration';

const SUPERADMIN_TEST_PASS = 'SuperAdminTest#2026!';
const USER_TEST_PASS = 'UsuarioNuevo#2026!';

describe('Integración real P0 — Registro por Superadmin → Persistencia → Login → Sesión → Autorización', () => {
  let pool: Pool;
  let app: ReturnType<typeof construirApp>;
  let superadminToken: string;
  let areaId: string;
  let cargos: Array<{ cargo_id: string; codigo: string }>;
  let rolesByCodigo: Map<string, string>;

  beforeAll(async () => {
    if (!process.env.TEST_DATABASE_URL) {
      throw new Error('TEST_DATABASE_URL no configurada por globalSetup');
    }
    pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
    app = construirApp(pool);

    // Configurar contraseña conocida para la cuenta superadmin de pruebas en el contenedor efímero
    const hashSuperadmin = await Argon2Service.hash(SUPERADMIN_TEST_PASS);
    await pool.query(
      `UPDATE sigd_auth.cuenta_usuario
          SET password_hash = $1, activo = TRUE, bloqueado_hasta = NULL, intentos_fallidos = 0
        WHERE usuario = 'superadmin'`,
      [hashSuperadmin],
    );

    // Asegurar al menos una área y cargos desde catálogos reales
    const areaRes = await pool.query<{ area_id: string }>(
      'SELECT area_id FROM sigd_org.area WHERE vigente = TRUE ORDER BY codigo LIMIT 1',
    );
    expect(areaRes.rows.length).toBeGreaterThan(0);
    areaId = areaRes.rows[0].area_id;

    const cargosRes = await pool.query<{ cargo_id: string; codigo: string }>(
      'SELECT cargo_id, codigo FROM sigd_org.cargo WHERE vigente = TRUE ORDER BY codigo',
    );
    expect(cargosRes.rows.length).toBeGreaterThan(0);
    cargos = cargosRes.rows;

    const rolesRes = await pool.query<{ rol_id: string; codigo: string }>(
      'SELECT rol_id, codigo FROM sigd_org.rol_sistema WHERE vigente = TRUE',
    );
    rolesByCodigo = new Map(rolesRes.rows.map((r) => [r.codigo, r.rol_id]));

    // Autenticar al Superadministrador mediante el endpoint real
    const loginSa = await request(app)
      .post('/api/v1/auth/login')
      .send({ identificador: 'superadmin', password: SUPERADMIN_TEST_PASS });
    expect(loginSa.status).toBe(200);
    expect(loginSa.body.requiresRoleSelection).toBe(false);
    expect(loginSa.body.usuario.rol).toBe('SUPER_ADMIN');
    superadminToken = loginSa.body.accessToken as string;
  });

  afterAll(async () => {
    await pool.end();
  });

  it('Prueba A, B y C: registra usuario desde Superadmin, persiste en BD, autentica y accede a rutas protegidas', async () => {
    const doc = 'CE80001001';
    const correo = 'usuario.prueba.p0@iestpsuiza.edu.pe';
    const rolSecretarioId = rolesByCodigo.get('SECRETARIO')!;
    const cargoAdminId = cargos.find((c) => c.codigo === 'PERSONAL_ADMINISTRATIVO')?.cargo_id ?? cargos[0].cargo_id;

    // Prueba A: Registro real desde Superadmin
    const registro = await request(app)
      .post('/api/v1/admin/usuarios')
      .set('Authorization', `Bearer ${superadminToken}`)
      .send({
        tipo: 'NATURAL',
        numeroDocumento: doc,
        nombres: 'Ana María',
        apellidos: 'Rojas Vela',
        telefono: '961000111',
        correo,
        passwordInicial: USER_TEST_PASS,
        areaId,
        cargoId: cargoAdminId,
        rolIds: [rolSecretarioId],
        estado: 'ACTIVO',
      });

    expect(registro.status).toBe(201);
    const idUsuario = registro.body.id as string;
    expect(idUsuario).toBeTruthy();
    expect(registro.body.estado).toBe('ACTIVO');
    expect(registro.body.roles).toHaveLength(1);

    // Verificar persistencia real en BD
    const dbCuenta = await pool.query<{
      id_usuario: string;
      usuario: string;
      correo: string;
      password_hash: string;
      activo: boolean;
      bloqueado_hasta: Date | null;
      ultimo_acceso: Date | null;
    }>(
      `SELECT id_usuario, usuario, correo, password_hash, activo, bloqueado_hasta, ultimo_acceso
         FROM sigd_auth.cuenta_usuario
        WHERE id_usuario = $1`,
      [idUsuario],
    );
    expect(dbCuenta.rows).toHaveLength(1);
    expect(dbCuenta.rows[0].usuario).toBe(doc);
    expect(dbCuenta.rows[0].correo).toBe(correo);
    expect(dbCuenta.rows[0].activo).toBe(true);
    expect(dbCuenta.rows[0].bloqueado_hasta).toBeNull();
    expect(dbCuenta.rows[0].password_hash.startsWith('$argon2id$')).toBe(true);
    expect(await Argon2Service.verify(dbCuenta.rows[0].password_hash, USER_TEST_PASS)).toBe(true);

    const dbRoles = await pool.query<{ codigo: string }>(
      `SELECT r.codigo
         FROM sigd_org.usuario_rol ur
         JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id
        WHERE ur.id_usuario = $1
          AND ur.vigente_desde <= now()
          AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())`,
      [idUsuario],
    );
    expect(dbRoles.rows.map((r) => r.codigo)).toEqual(['SECRETARIO']);

    // Prueba B: Login real con documento en minúsculas, correo y User-Agent largo (>512)
    const userAgentLargo = `Mozilla/5.0 ${'U'.repeat(600)}`;
    const loginDocLower = await request(app)
      .post('/api/v1/auth/login')
      .set('User-Agent', userAgentLargo)
      .send({ identificador: doc.toLowerCase(), password: USER_TEST_PASS });

    expect(loginDocLower.status).toBe(200);
    expect(loginDocLower.body.requiresRoleSelection).toBe(false);
    expect(loginDocLower.body.accessToken).toBeTruthy();
    expect(loginDocLower.body.refreshToken).toBeTruthy();
    expect(loginDocLower.body.usuario.id).toBe(idUsuario);
    expect(loginDocLower.body.usuario.rol).toBe('DOCENTE');
    expect(loginDocLower.body.usuario.permisos).toContain('EXPEDIENTE_LEER');

    const claims = verificarTokenAcceso(loginDocLower.body.accessToken);
    expect(claims.sub).toBe(idUsuario);
    expect(claims.rolActivo).toBe('DOCENTE');

    // Verificar sesión persistida y ultimo_acceso actualizado en BD
    const dbSesion = await pool.query<{ count: number }>(
      `SELECT count(*)::int AS count
         FROM sigd_auth.sesion_usuario
        WHERE id_usuario = $1 AND revocado_en IS NULL AND expira_en > now()`,
      [idUsuario],
    );
    expect(dbSesion.rows[0].count).toBeGreaterThanOrEqual(1);

    const dbUltimoAcceso = await pool.query<{ ultimo_acceso: Date | null }>(
      'SELECT ultimo_acceso FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1',
      [idUsuario],
    );
    expect(dbUltimoAcceso.rows[0].ultimo_acceso).not.toBeNull();

    // Login real también por correo institucional (mayúsculas mixtas)
    const loginEmail = await request(app)
      .post('/api/v1/auth/login')
      .send({ identificador: correo.toUpperCase(), password: USER_TEST_PASS });
    expect(loginEmail.status).toBe(200);
    expect(loginEmail.body.usuario.id).toBe(idUsuario);

    // Prueba C: Acceso a rutas protegidas con el token del nuevo usuario
    const tokenNuevo = loginEmail.body.accessToken as string;
    const me = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${tokenNuevo}`);
    expect(me.status).toBe(200);
    expect(me.body.id).toBe(idUsuario);
    expect(me.body.rol).toBe('DOCENTE');

    const casilla = await request(app)
      .get('/api/v1/casilla/notificaciones')
      .set('Authorization', `Bearer ${tokenNuevo}`);
    expect(casilla.status).toBe(200);

    const refresh = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: loginEmail.body.refreshToken });
    expect(refresh.status).toBe(200);
    expect(refresh.body.usuario.id).toBe(idUsuario);
  });

  it('Prueba D: permite registro, login y acceso autorizado para todos los roles institucionales sin restricción por cargo', async () => {
    const casos: Array<{ codigoRol: string; rolCanonicoEsperado: string; dni: string; rutaAutorizada: string }> = [
      { codigoRol: 'DIRECTOR', rolCanonicoEsperado: 'DIRECTOR', dni: '81000001', rutaAutorizada: '/api/v1/auth/me' },
      { codigoRol: 'SECRETARIO', rolCanonicoEsperado: 'DOCENTE', dni: '81000002', rutaAutorizada: '/api/v1/casilla/notificaciones' },
      { codigoRol: 'ESPECIALISTA', rolCanonicoEsperado: 'DOCENTE', dni: '81000003', rutaAutorizada: '/api/v1/casilla/notificaciones' },
      { codigoRol: 'MESA_PARTES', rolCanonicoEsperado: 'MESA_PARTES', dni: '81000004', rutaAutorizada: '/api/v1/casilla/notificaciones' },
      { codigoRol: 'CIUDADANO', rolCanonicoEsperado: 'ESTUDIANTE', dni: '81000005', rutaAutorizada: '/api/v1/casilla/notificaciones' },
      { codigoRol: 'ADMINISTRADOR', rolCanonicoEsperado: 'SUPER_ADMIN', dni: '81000006', rutaAutorizada: '/api/v1/admin/usuarios' },
    ];

    for (let i = 0; i < casos.length; i++) {
      const caso = casos[i];
      const rolId = rolesByCodigo.get(caso.codigoRol)!;
      const cargoId = cargos[i % cargos.length].cargo_id;
      const correo = `rol.${caso.codigoRol.toLowerCase()}@iestpsuiza.edu.pe`;

      const creado = await request(app)
        .post('/api/v1/admin/usuarios')
        .set('Authorization', `Bearer ${superadminToken}`)
        .send({
          tipo: 'NATURAL',
          numeroDocumento: caso.dni,
          nombres: 'Usuario',
          apellidos: caso.codigoRol,
          correo,
          passwordInicial: USER_TEST_PASS,
          areaId,
          cargoId,
          rolIds: [rolId],
          estado: 'ACTIVO',
        });
      expect(creado.status).toBe(201);

      const login = await request(app)
        .post('/api/v1/auth/login')
        .send({ identificador: correo, password: USER_TEST_PASS });
      expect(login.status).toBe(200);
      expect(login.body.usuario.rol).toBe(caso.rolCanonicoEsperado);

      const ruta = await request(app)
        .get(caso.rutaAutorizada)
        .set('Authorization', `Bearer ${login.body.accessToken}`);
      expect(ruta.status).toBe(200);
    }

    // Multirrol: select-role con código de BD 'SECRETARIO' y switch-role a 'DIRECTOR'
    const multi = await request(app)
      .post('/api/v1/admin/usuarios')
      .set('Authorization', `Bearer ${superadminToken}`)
      .send({
        tipo: 'NATURAL',
        numeroDocumento: '81000099',
        nombres: 'Usuario',
        apellidos: 'Multirrol',
        correo: 'rol.multirrol@iestpsuiza.edu.pe',
        passwordInicial: USER_TEST_PASS,
        areaId,
        cargoId: cargos[0].cargo_id,
        rolIds: [rolesByCodigo.get('DIRECTOR')!, rolesByCodigo.get('SECRETARIO')!],
        estado: 'ACTIVO',
      });
    expect(multi.status).toBe(201);

    const loginMulti = await request(app)
      .post('/api/v1/auth/login')
      .send({ identificador: '81000099', password: USER_TEST_PASS });
    expect(loginMulti.status).toBe(200);
    expect(loginMulti.body.requiresRoleSelection).toBe(true);

    const selectSec = await request(app)
      .post('/api/v1/auth/select-role')
      .send({ selectionToken: loginMulti.body.selectionToken, rol: 'SECRETARIO' });
    expect(selectSec.status).toBe(200);
    expect(selectSec.body.usuario.rol).toBe('DOCENTE');

    const switchDir = await request(app)
      .post('/api/v1/auth/switch-role')
      .set('Authorization', `Bearer ${selectSec.body.accessToken}`)
      .send({ rol: 'DIRECTOR', refreshToken: selectSec.body.refreshToken });
    expect(switchDir.status).toBe(200);
    expect(switchDir.body.usuario.rol).toBe('DIRECTOR');
  });

  it('Prueba E: controles de seguridad negativos (clave errónea, inexistente, bloqueado, inactivo, sin permisos, escalación)', async () => {
    const rolSecId = rolesByCodigo.get('SECRETARIO')!;
    const creado = await request(app)
      .post('/api/v1/admin/usuarios')
      .set('Authorization', `Bearer ${superadminToken}`)
      .send({
        tipo: 'NATURAL',
        numeroDocumento: '82000001',
        nombres: 'Control',
        apellidos: 'Seguridad',
        correo: 'seguridad.negativo@iestpsuiza.edu.pe',
        passwordInicial: USER_TEST_PASS,
        areaId,
        cargoId: cargos[0].cargo_id,
        rolIds: [rolSecId],
        estado: 'ACTIVO',
      });
    expect(creado.status).toBe(201);
    const idUsuario = creado.body.id as string;

    // 1. Contraseña incorrecta -> 401
    const wrongPass = await request(app)
      .post('/api/v1/auth/login')
      .send({ identificador: '82000001', password: 'PasswordErronea!' });
    expect(wrongPass.status).toBe(401);

    // 2. Usuario inexistente -> 401
    const unknownUser = await request(app)
      .post('/api/v1/auth/login')
      .send({ identificador: 'noexiste@iestpsuiza.edu.pe', password: USER_TEST_PASS });
    expect(unknownUser.status).toBe(401);

    // 3. Usuario activo sin permisos administrativos intenta acceder a endpoints admin y elevar privilegios -> 403
    const loginNormal = await request(app)
      .post('/api/v1/auth/login')
      .send({ identificador: '82000001', password: USER_TEST_PASS });
    expect(loginNormal.status).toBe(200);
    const tokenNormal = loginNormal.body.accessToken as string;

    expect((await request(app).get('/api/v1/admin/usuarios').set('Authorization', `Bearer ${tokenNormal}`)).status).toBe(403);
    expect((await request(app).post('/api/v1/admin/usuarios').set('Authorization', `Bearer ${tokenNormal}`).send({})).status).toBe(403);
    expect((await request(app).put('/api/v1/admin/roles/DOCENTE/permisos').set('Authorization', `Bearer ${tokenNormal}`).send({ permisos: ['ADMIN_USUARIOS'] })).status).toBe(403);
    expect((await request(app).post('/api/v1/auth/switch-role').set('Authorization', `Bearer ${tokenNormal}`).send({ rol: 'SUPER_ADMIN' })).status).toBe(403);

    // 4. Usuario bloqueado: revoca sesión activa (401) e impide login (423)
    const bloquear = await request(app)
      .put(`/api/v1/admin/usuarios/${idUsuario}`)
      .set('Authorization', `Bearer ${superadminToken}`)
      .send({ estado: 'BLOQUEADO' });
    expect(bloquear.status).toBe(200);

    expect((await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${tokenNormal}`)).status).toBe(401);
    const loginBloqueado = await request(app)
      .post('/api/v1/auth/login')
      .send({ identificador: '82000001', password: USER_TEST_PASS });
    expect(loginBloqueado.status).toBe(423);
    expect(loginBloqueado.body.code).toBe('ACCOUNT_LOCKED');

    // 5. Usuario inactivo: impide login (403 ACCOUNT_DISABLED)
    const inactivar = await request(app)
      .put(`/api/v1/admin/usuarios/${idUsuario}`)
      .set('Authorization', `Bearer ${superadminToken}`)
      .send({ estado: 'INACTIVO' });
    expect(inactivar.status).toBe(200);

    const loginInactivo = await request(app)
      .post('/api/v1/auth/login')
      .send({ identificador: '82000001', password: USER_TEST_PASS });
    expect(loginInactivo.status).toBe(403);
    expect(loginInactivo.body.code).toBe('ACCOUNT_DISABLED');
  });

  it('Prueba F: regresiones (Superadmin mantiene acceso y duplicados no generan registros inconsistentes)', async () => {
    // Superadmin sigue autenticándose y consultando administración
    const loginSaAgain = await request(app)
      .post('/api/v1/auth/login')
      .send({ identificador: 'SUPERADMIN', password: SUPERADMIN_TEST_PASS });
    expect(loginSaAgain.status).toBe(200);
    expect(loginSaAgain.body.usuario.rol).toBe('SUPER_ADMIN');

    const lista = await request(app)
      .get('/api/v1/admin/usuarios')
      .set('Authorization', `Bearer ${loginSaAgain.body.accessToken}`);
    expect(lista.status).toBe(200);
    expect(Array.isArray(lista.body.datos)).toBe(true);

    // Duplicado por documento (variante de mayúsculas/minúsculas) -> 409 sin dejar persona huérfana
    const antes = await pool.query<{ total: number }>('SELECT count(*)::int AS total FROM sigd_auth.persona');
    const dup = await request(app)
      .post('/api/v1/admin/usuarios')
      .set('Authorization', `Bearer ${loginSaAgain.body.accessToken}`)
      .send({
        tipo: 'NATURAL',
        numeroDocumento: 'ce80001001',
        nombres: 'Duplicado',
        apellidos: 'Inconsistente',
        correo: 'duplicado.inconsistente@iestpsuiza.edu.pe',
        passwordInicial: USER_TEST_PASS,
        areaId,
        cargoId: cargos[0].cargo_id,
        rolIds: [rolesByCodigo.get('SECRETARIO')!],
        estado: 'ACTIVO',
      });
    expect(dup.status).toBe(409);
    const despues = await pool.query<{ total: number }>('SELECT count(*)::int AS total FROM sigd_auth.persona');
    expect(despues.rows[0].total).toBe(antes.rows[0].total);
  });
});
