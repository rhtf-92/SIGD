import { Pool } from 'pg';
import { firmarTokenAcceso } from '../src/core/auth/jwt.service.js';
import { TokenSeguimientoService } from '../src/domains/tramicore/tokenSeguimiento.service.js';
import fs from 'node:fs';

import 'dotenv/config';

if (!process.env.AUTH_JWT_SECRET) {
  throw new Error('Defina AUTH_JWT_SECRET en backend/.env o en el entorno.');
}
if (!process.env.DATABASE_URL) {
  throw new Error('Defina DATABASE_URL en backend/.env o en el entorno.');
}
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

async function main() {
  // 1. Admin
  const adminQuery = await pool.query(`
    SELECT cu.id_usuario, array_agg(r.codigo) as roles
    FROM sigd_auth.cuenta_usuario cu
    JOIN sigd_org.usuario_rol ur ON ur.id_usuario = cu.id_usuario
    JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id
    WHERE r.codigo = 'ADMINISTRADOR' AND cu.activo = TRUE
    GROUP BY cu.id_usuario
    LIMIT 1
  `);
  const adminId = adminQuery.rows[0].id_usuario;
  const adminRoles = adminQuery.rows[0].roles;
  const adminJwt = firmarTokenAcceso({ sub: adminId, roles: adminRoles, expiraSegundos: 7200 });

  // 2. Ciudadano titular de EXP-2026-000006
  const citizenQuery = await pool.query(`
    SELECT cu.id_usuario, array_agg(r.codigo) as roles
    FROM sigd_auth.cuenta_usuario cu
    JOIN sigd_org.usuario_rol ur ON ur.id_usuario = cu.id_usuario
    JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id
    JOIN sigd_doc.expediente e ON e.solicitante_id = cu.id_persona
    WHERE e.codigo_expediente = 'EXP-2026-000006' AND cu.activo = TRUE
    GROUP BY cu.id_usuario
    LIMIT 1
  `);
  const citizenId = citizenQuery.rows[0].id_usuario;
  const citizenRoles = citizenQuery.rows[0].roles;
  const citizenJwt = firmarTokenAcceso({ sub: citizenId, roles: citizenRoles, expiraSegundos: 7200 });

  // 3. Token seguimiento externo EXP-2026-000211
  const exp211Query = await pool.query(`SELECT expediente_id FROM sigd_tra.expediente WHERE codigo_expediente = 'EXP-2026-000211'`);
  const exp211Id = exp211Query.rows[0].expediente_id;
  const tokenService = new TokenSeguimientoService(pool);
  const emision = await tokenService.emitirToken(pool, exp211Id);
  const tokenExterno = emision.token;

  console.log('Tokens listos:');
  console.log('adminJwt:', adminJwt);
  console.log('citizenJwt:', citizenJwt);
  console.log('tokenExterno:', tokenExterno);

  const html = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <title>Launcher de Pruebas E2E - Consulta por CUT</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #f8fafc; padding: 2rem; max-width: 600px; margin: auto; }
    button { display: block; width: 100%; padding: 0.75rem 1rem; margin-bottom: 1rem; font-size: 1rem; font-weight: bold; border-radius: 8px; border: 1px solid #cbd5e1; cursor: pointer; text-align: left; background: white; }
    button:hover { background: #f1f5f9; }
    .btn-admin { border-left: 6px solid #2563eb; }
    .btn-citizen { border-left: 6px solid #10b981; }
    .btn-token { border-left: 6px solid #8b5cf6; }
    .btn-anon { border-left: 6px solid #64748b; }
    pre { background: #e2e8f0; padding: 0.5rem; border-radius: 4px; font-size: 0.75rem; word-break: break-all; }
  </style>
</head>
<body>
  <h2>SIGD RENATO — Panel de Comprobación de Consulta por CUT</h2>
  <p>Seleccione un escenario para configurar la sesión en el navegador:</p>

  <button id="btn-anon" class="btn-anon" onclick="probarAnonimo()">
    1. Público / Anónimo (Sin Sesión) → /consulta
  </button>

  <button id="btn-token" class="btn-token" onclick="probarTokenExterno()">
    2. Ciudadano Externo con Token Seguro → /consulta/EXP-2026-000211
  </button>

  <button id="btn-citizen" class="btn-citizen" onclick="iniciarCiudadano()">
    3. Ciudadano Registrado (Titular EXP-2026-000006) → /consulta
  </button>

  <button id="btn-admin" class="btn-admin" onclick="iniciarAdmin()">
    4. Usuario Interno (Administrador / Funcionario) → /consulta
  </button>

  <script>
    const adminJwt = '${adminJwt}';
    const citizenJwt = '${citizenJwt}';
    const tokenExterno = '${tokenExterno}';

    function probarAnonimo() {
      localStorage.clear();
      sessionStorage.clear();
      window.location.href = '/consulta';
    }

    function probarTokenExterno() {
      localStorage.clear();
      sessionStorage.clear();
      window.location.href = '/consulta/EXP-2026-000211#token=' + tokenExterno;
    }

    function iniciarCiudadano() {
      localStorage.clear();
      localStorage.setItem('sigd_token', citizenJwt);
      localStorage.setItem('token', citizenJwt);
      localStorage.setItem('sigd_rol', 'CIUDADANO');
      localStorage.setItem('sigd_roles', JSON.stringify(['CIUDADANO']));
      localStorage.setItem('sigd_auth', JSON.stringify({
        state: {
          accessToken: citizenJwt,
          refreshToken: citizenJwt,
          isAuthenticated: true,
          usuario: {
            id: '${citizenId}',
            nombreCompleto: 'Sr. Ciudadano Administrado Demo',
            correo: 'ciudadano.demo@sandbox.invalid',
            rol: 'CIUDADANO',
            roles: ['CIUDADANO'],
            permisos: []
          }
        },
        version: 0
      }));
      window.location.href = '/consulta';
    }

    function iniciarAdmin() {
      localStorage.clear();
      localStorage.setItem('sigd_token', adminJwt);
      localStorage.setItem('token', adminJwt);
      localStorage.setItem('sigd_rol', 'ADMINISTRADOR');
      localStorage.setItem('sigd_roles', JSON.stringify(['ADMINISTRADOR']));
      localStorage.setItem('sigd_auth', JSON.stringify({
        state: {
          accessToken: adminJwt,
          refreshToken: adminJwt,
          isAuthenticated: true,
          usuario: {
            id: '${adminId}',
            nombreCompleto: 'Administrador del Sistema',
            correo: 'admin@iestp-suiza.edu.pe',
            rol: 'ADMINISTRADOR',
            roles: ['ADMINISTRADOR'],
            permisos: [{ codigo: 'EXPEDIENTE_LEER', ambito: 'GLOBAL', areaId: null }]
          }
        },
        version: 0
      }));
      window.location.href = '/consulta';
    }
  </script>
</body>
</html>`;

  fs.writeFileSync('frontend/public/test-e2e-consulta.html', html, 'utf8');
  console.log('✔ Archivo frontend/public/test-e2e-consulta.html generado.');
  await pool.end();
}

main().catch(console.error);
