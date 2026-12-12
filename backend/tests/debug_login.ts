import 'dotenv/config';
import { crearPool } from '../src/database.js';
import crypto from 'node:crypto';
import { z } from 'zod';
import { firmarTokenAcceso } from '../src/core/auth/jwt.service.js';
import { Argon2Service } from '../src/domains/identicore/argon2.service.js';
import { obtenerAutorizacionCuenta } from '../src/core/auth/auth.guard.js';
import { listarContextosDisponibles } from '../src/core/auth/contexto.service.js';

async function testLogin(identificador: string, passwordPlana: string) {
  const pool = crearPool(process.env.DATABASE_URL!);
  try {
    const query = `
      SELECT c.id_usuario, c.id_persona, c.usuario, c.correo,
             c.password_hash, c.activo,
             COALESCE(pn.nombre_completo, pj.razon_social, c.usuario) AS nombre_completo,
             r.codigo AS rol_codigo,
             p.area_id
        FROM sigd_auth.cuenta_usuario c
        LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = c.id_persona
        LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = c.id_persona
        LEFT JOIN sigd_org.usuario_rol ur ON ur.id_usuario = c.id_usuario AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
        LEFT JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id
        LEFT JOIN sigd_auth.perfil_usuario p ON p.id_usuario = c.id_usuario
        LEFT JOIN sigd_auth.correos_adicionales ca ON c.id_usuario = ca.id_usuario AND LOWER(ca.correo) = LOWER($1) AND ca.verificado = TRUE
       WHERE (c.usuario = $1 OR LOWER(c.correo) = LOWER($1) OR ca.id_correo_adicional IS NOT NULL)
       LIMIT 1;
    `;

    const resultado = await pool.query(query, [identificador.trim()]);
    const usuario = resultado.rows[0];
    console.log('1. Usuario obtenido:', usuario.usuario);

    const passwordValida = await Argon2Service.verify(usuario.password_hash, passwordPlana);
    console.log('2. Password valida?:', passwordValida);

    const autorizacion = await obtenerAutorizacionCuenta(pool, usuario.id_usuario);
    console.log('3. Autorizacion:', autorizacion?.roles);

    const contextos = await listarContextosDisponibles(pool, usuario.id_usuario);
    console.log('4. Contextos length:', contextos.length);

    let contextoActivo = contextos[0];
    const rolFallback = usuario.rol_codigo ?? '';
    const rol = contextoActivo?.codigo || (contextos.length <= 1 ? (autorizacion?.roles?.[0] ?? rolFallback) : '');
    const rolesToken = contextoActivo?.codigo ? [contextoActivo.codigo] : [];

    console.log('5. Firmando token...');
    const accessToken = firmarTokenAcceso({
      sub: usuario.id_usuario,
      roles: rolesToken,
      ctx: contextoActivo?.idAsignacion,
      rol: contextoActivo?.codigo,
      expiraSegundos: 1140,
    });
    console.log('6. Token firmado OK:', accessToken.slice(0, 20));

    const refreshToken = crypto.randomBytes(32).toString('hex');
    const expiraEn = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

    console.log('7. Insertando sesion...');
    await pool.query(
      `INSERT INTO sigd_auth.sesion_usuario (id_usuario, refresh_token, ip_origen, user_agent, expira_en)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (refresh_token) DO NOTHING;`,
      [usuario.id_usuario, refreshToken, '127.0.0.1', 'curl/8.0', expiraEn],
    );
    console.log('8. Sesion insertada OK!');
  } catch (err) {
    console.error('ERROR EN LOGIN SIMULADO:', err);
  } finally {
    await pool.end();
  }
}

const identificadorArg = process.env.DEMO_TEST_IDENTIFICADOR || process.argv[2] || 'ventanilla.demo';
const passwordArg = process.env.DEMO_TEST_PASSWORD || process.argv[3];
if (!passwordArg) {
  throw new Error('Defina DEMO_TEST_PASSWORD en el entorno o pase la contraseña por argumento.');
}
testLogin(identificadorArg, passwordArg);
