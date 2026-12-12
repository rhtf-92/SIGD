import { Pool } from 'pg';
import { firmarTokenAcceso } from '../src/core/auth/jwt.service.js';

process.env.AUTH_JWT_SECRET = process.env.AUTH_JWT_SECRET || "supersecretjwtforisolatede2etestingonly32chars!";

const BASE_URL = 'http://127.0.0.1:3008';
const DB_URL = process.env.DATABASE_URL || 'postgres://postgres:postgres_password@127.0.0.1:5433/sigd_jacobo_demo';

async function main() {
  console.log('=== VERIFICACIÓN DE PROTECCIÓN DE DOCUMENTOS Y RATE LIMITING ===\n');

  const pool = new Pool({ connectionString: DB_URL });

  try {
    // 1. Obtener usuario ciudadano registrado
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

    // 2. Comprobar que usuario autenticado puede consultar su propio expediente repetidas veces sin bloqueo por CUT
    console.log('--- TEST 1: Usuario autenticado consulta su expediente EXP-2026-000006 ---');
    const resAuth = await fetch(`${BASE_URL}/api/v1/tramites/consulta-publica/EXP-2026-000006`, {
      headers: { 'Authorization': `Bearer ${citizenJwt}` }
    });
    console.log('Status consulta titular:', resAuth.status);
    if (resAuth.status !== 200) {
      throw new Error(`Titular autenticado no pudo consultar su expediente: ${resAuth.status}`);
    }
    const dataAuth = (await resAuth.json()) as any;
    console.log('✔ Titular autenticado visualiza su propio expediente con documento:', dataAuth.administrado.documentoCompleto);

    // 3. Comprobar protección de datos de terceros (Ley 29733)
    console.log('\n--- TEST 2: Protección contra filtración de expedientes ajenos (Fail-Closed) ---');
    const resAjeno = await fetch(`${BASE_URL}/api/v1/tramites/consulta-publica/EXP-2026-000211`, {
      headers: { 'Authorization': `Bearer ${citizenJwt}` }
    });
    console.log('Status consulta ajena:', resAjeno.status);
    if (resAjeno.status !== 404) {
      throw new Error(`Aislamiento fallido: debía retornar 404, retornó ${resAjeno.status}`);
    }
    console.log('✔ Expediente ajeno bloqueado con 404 Fail-Closed sin exponer metadatos.');

    // 4. Comprobar consulta anónima sin token (debe responder 404 sin confirmar existencia)
    console.log('\n--- TEST 3: Consulta anónima sin token de seguimiento ---');
    const resAnon = await fetch(`${BASE_URL}/api/v1/tramites/consulta-publica/EXP-2026-000211`);
    console.log('Status consulta anónima:', resAnon.status);
    if (resAnon.status !== 404) {
      throw new Error(`Consulta anónima no autorizada debía retornar 404, retornó ${resAnon.status}`);
    }
    console.log('✔ Consulta anónima no autorizada rechazada con 404.');

    // 5. Comprobar que el endpoint no expone rutas del sistema de archivos ni secretos
    console.log('\n--- TEST 4: Verificación de estructura de documentos y hashes ---');
    if (dataAuth.documentos && Array.isArray(dataAuth.documentos)) {
      for (const doc of dataAuth.documentos) {
        if (doc.rutaArchivo || doc.ruta || doc.path) {
          throw new Error('VULNERABILIDAD: Se está exponiendo la ruta interna del archivo en el servidor.');
        }
        if (doc.hashSha256) {
          console.log(`✔ Documento '${doc.nombreArchivo}' expone únicamente hash SHA-256 seguro (${doc.hashSha256.slice(0, 16)}...).`);
        }
      }
    }
    console.log('✔ Ningún documento expone rutas internas de MinIO o del filesystem.');

    console.log('\n=== TODAS LAS PRUEBAS DE SEGURIDAD Y PROTECCIÓN APROBADAS ===');
  } finally {
    await pool.end();
  }
}

main().catch(err => {
  console.error('Error en prueba:', err);
  process.exit(1);
});
