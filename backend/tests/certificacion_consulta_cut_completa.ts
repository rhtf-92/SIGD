import 'dotenv/config';
import { Pool } from 'pg';
import { firmarTokenAcceso } from '../src/core/auth/jwt.service.js';
import { TokenSeguimientoService } from '../src/domains/tramicore/tokenSeguimiento.service.js';

const JWT_SECRET = process.env.AUTH_JWT_SECRET || "supersecretjwtforisolatede2etestingonly32chars!";
process.env.AUTH_JWT_SECRET = JWT_SECRET;

const BASE_URL = 'http://127.0.0.1:3008';
const pool = new Pool({ connectionString: 'postgres://postgres:postgres_password@127.0.0.1:5433/sigd_jacobo_demo' });

async function main() {
  console.log('=== INICIANDO CERTIFICACIÓN HTTP DE CONSULTA DE TRÁMITES POR CUT ===\n');

  // 1. Obtener datos de usuario interno (Admin)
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
  const adminJwt = firmarTokenAcceso({ sub: adminId, roles: adminRoles, expiraSegundos: 3600 });
  console.log('✔ Credencial Usuario Interno (ADMINISTRADOR) generada.');

  // 2. Obtener datos de ciudadano registrado (titular de EXP-2026-000006)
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
  const citizenJwt = firmarTokenAcceso({ sub: citizenId, roles: citizenRoles, expiraSegundos: 3600 });
  console.log('✔ Credencial Ciudadano Registrado (EXP-2026-000006) generada.');

  // 3. Crear o emitir token público para expediente externo (ej. EXP-2026-000211)
  const exp211Query = await pool.query(`SELECT expediente_id FROM sigd_tra.expediente WHERE codigo_expediente = 'EXP-2026-000211'`);
  const exp211Id = exp211Query.rows[0].expediente_id;
  const tokenService = new TokenSeguimientoService(pool);
  const emision = await tokenService.emitirToken(pool, exp211Id);
  const tokenExterno = emision.token;
  console.log('✔ Token criptográfico emitido para expediente externo EXP-2026-000211.');

  // CASO 1: Usuario Interno consulta expediente con CUT EXP-2026-000211
  console.log('\n--- CASO 1: Usuario Interno consulta EXP-2026-000211 ---');
  const res1 = await fetch(`${BASE_URL}/api/v1/tramites/consulta-publica/EXP-2026-000211`, {
    headers: { 'Authorization': `Bearer ${adminJwt}` }
  });
  console.log('HTTP Status:', res1.status);
  const data1 = (await res1.json()) as any;
  console.log('Response body 1:', data1);
  console.log('CUT:', data1.cut, '| Estado:', data1.estadoTramite);
  console.log('Solicitante:', data1.administrado);
  console.log('Movimientos:', data1.movimientos?.length, 'movimientos');
  if (data1.movimientos && data1.movimientos.length > 0) {
    console.log('Último paso:', data1.movimientos[data1.movimientos.length - 1]);
  }
  if (res1.status !== 200 || !data1.cut || !data1.movimientos?.length) {
    throw new Error('Fallo en Caso 1: Usuario interno debe consultar expediente por CUT.');
  }

  // CASO 2: Ciudadano Registrado consulta su propio expediente EXP-2026-000006
  console.log('\n--- CASO 2: Ciudadano Registrado consulta expediente propio EXP-2026-000006 ---');
  const res2 = await fetch(`${BASE_URL}/api/v1/tramites/consulta-publica/EXP-2026-000006`, {
    headers: { 'Authorization': `Bearer ${citizenJwt}` }
  });
  console.log('HTTP Status:', res2.status);
  const data2 = (await res2.json()) as any;
  console.log('CUT:', data2.cut, '| Estado:', data2.estadoTramite);
  console.log('Solicitante propio:', data2.administrado);
  console.log('Condición económica:', data2.condicionEconomica);
  if (res2.status !== 200 || data2.cut !== 'EXP-2026-000006') {
    throw new Error('Fallo en Caso 2: Ciudadano debe poder consultar su propio expediente.');
  }

  // CASO 3: Ciudadano Registrado intenta consultar expediente ajeno sin token (EXP-2026-000211)
  console.log('\n--- CASO 3: Ciudadano Registrado consulta expediente ajeno (Debe rechazar con 404 Fail-closed) ---');
  const res3 = await fetch(`${BASE_URL}/api/v1/tramites/consulta-publica/EXP-2026-000211`, {
    headers: { 'Authorization': `Bearer ${citizenJwt}` }
  });
  console.log('HTTP Status:', res3.status);
  if (res3.status !== 404) {
    throw new Error(`Fallo en Caso 3: Debe rechazar con 404 Fail-closed, obtuvo: ${res3.status}`);
  }
  console.log('✔ Aislamiento de titularidad validado: 404 recibido correctamente.');

  // CASO 4: Ciudadano Externo sin cuenta consulta con token criptográfico válido
  console.log('\n--- CASO 4: Ciudadano Externo consulta con token seguro ---');
  const res4 = await fetch(`${BASE_URL}/api/v1/tramites/consulta-publica/EXP-2026-000211`, {
    headers: { 'X-SIGD-Public-Tracking-Token': tokenExterno }
  });
  console.log('HTTP Status:', res4.status);
  const data4 = (await res4.json()) as any;
  console.log('CUT:', data4.cut, '| Estado:', data4.estadoTramite);
  console.log('Datos personales enmascarados Ley 29733:', data4.administrado);
  console.log('Movimientos públicos:', data4.movimientos?.length);
  if (res4.status !== 200 || !data4.administrado.nombreEnmascarado || data4.administrado.nombreCompleto !== undefined) {
    throw new Error('Fallo en Caso 4: Externo con token debe ver datos enmascarados sin revelar nombre completo.');
  }
  console.log('✔ Protección Ley 29733 acreditada.');

  // CASO 5: Consulta pública sin credenciales y sin token (Acceso no autorizado a CUT)
  console.log('\n--- CASO 5: Consulta no autorizada sin token ni sesión (Fail-Closed) ---');
  const res5 = await fetch(`${BASE_URL}/api/v1/tramites/consulta-publica/EXP-2026-000211`);
  console.log('HTTP Status:', res5.status);
  if (res5.status !== 404) {
    throw new Error(`Fallo en Caso 5: Debe denegar con 404 Fail-Closed, obtuvo: ${res5.status}`);
  }
  console.log('✔ Fail-Closed validado: 404 sin enumeración de expediente.');

  // CASO 6: Consulta de CUT inexistente
  console.log('\n--- CASO 6: CUT inexistente (EXP-2026-999999) ---');
  const res6 = await fetch(`${BASE_URL}/api/v1/tramites/consulta-publica/EXP-2026-999999`, {
    headers: { 'Authorization': `Bearer ${adminJwt}` }
  });
  console.log('HTTP Status:', res6.status);
  if (res6.status !== 404) {
    throw new Error(`Fallo en Caso 6: Debe retornar 404 Not Found para CUT inexistente.`);
  }
  console.log('✔ Manejo de CUT inexistente validado.');

  console.log('\n=== TODOS LOS CASOS DE CERTIFICACIÓN BACKEND APROBADOS CON ÉXITO ===');
  await pool.end();
  process.exit(0);
}

main().catch((err) => {
  console.error('ERROR EN CERTIFICACIÓN:', err);
  pool.end();
  process.exit(1);
});
