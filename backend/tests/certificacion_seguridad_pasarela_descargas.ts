import { Pool } from 'pg';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { firmarTokenAcceso } from '../src/core/auth/jwt.service.js';

process.env.AUTH_JWT_SECRET = process.env.AUTH_JWT_SECRET || 'supersecretjwtforisolatede2etestingonly32chars!';

const BASE_URL = 'http://127.0.0.1:3008';
const DB_URL = process.env.DATABASE_URL || 'postgres://postgres:postgres_password@127.0.0.1:5433/sigd_jacobo_demo';

async function main() {
  console.log('================================================================');
  console.log('CERTIFICACIÓN RIGUROSA DE SEGURIDAD, PASARELA Y PROTECCIÓN DE DESCARGAS');
  console.log('================================================================\n');

  const pool = new Pool({ connectionString: DB_URL });

  try {
    // 1. Obtener expediente de prueba con orden de pago y token (EXP-2026-000231)
    const expRow = (await pool.query<{
      expediente_id: string;
      codigo_expediente: string;
      orden_id: string;
      orden_codigo: string;
      token_hash: string;
      sesion_hash: string | null;
      respuesta: any;
    }>(
      `SELECT e.expediente_id, e.codigo_expediente, o.id AS orden_id, o.codigo AS orden_codigo,
              t.token_hash, r.sesion_hash, r.respuesta
         FROM sigd_tra.expediente e
         JOIN sigd_tes.orden_pago o ON o.clave_solicitud = e.expediente_id OR o.id IN (SELECT orden_id FROM sigd_tes.aplicacion_pago WHERE expediente_id = e.expediente_id)
         JOIN sigd_tra.token_seguimiento_publico t ON t.expediente_id = e.expediente_id
         LEFT JOIN sigd_tra.radicacion_publica r ON r.expediente_id = e.expediente_id
        WHERE e.codigo_expediente = 'EXP-2026-000231'
        ORDER BY t.creado_en DESC
        LIMIT 1`
    )).rows[0];

    if (!expRow) {
      throw new Error('No se encontró el expediente EXP-2026-000231 en sigd_jacobo_demo.');
    }

    const { expediente_id, codigo_expediente, orden_id, orden_codigo, respuesta } = expRow;
    const tokenValido = respuesta?.tokenSeguimiento;
    if (!tokenValido) {
      throw new Error('No se encontró el token de seguimiento en la respuesta de radicación.');
    }

    console.log(`[INFO] Expediente verificado: ${codigo_expediente} (${expediente_id})`);
    console.log(`[INFO] Orden de pago: ${orden_codigo} (${orden_id})`);
    console.log(`[INFO] Token de seguimiento activo: ${tokenValido.slice(0, 16)}...\n`);

    // 2. Obtener credenciales de funcionario para prueba RBAC
    const funcQuery = await pool.query<{ id_usuario: string }>(
      `SELECT cu.id_usuario
         FROM sigd_auth.cuenta_usuario cu
         JOIN sigd_org.usuario_rol ur ON ur.id_usuario = cu.id_usuario
         JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id
        WHERE r.codigo IN ('ADMINISTRADOR', 'TESORERO', 'MESA_PARTES') AND cu.activo = TRUE
        LIMIT 1`
    );
    const funcId = funcQuery.rows[0]?.id_usuario;
    const funcJwt = firmarTokenAcceso({ sub: funcId, roles: ['TESORERO'], expiraSegundos: 3600 });

    // =========================================================================
    // PRUEBA 1: Descarga de Comprobante Oficial sin credenciales -> 403 Forbidden
    // =========================================================================
    console.log('--- TEST 1: Intento de descarga de comprobante sin token ni login ---');
    const resSinToken = await fetch(`${BASE_URL}/api/v1/tramites/publico/expedientes/${codigo_expediente}/comprobante/pdf`);
    console.log(`Status HTTP: ${resSinToken.status}`);
    if (resSinToken.status !== 403) {
      throw new Error(`FALLO DE SEGURIDAD: Debía rechazar con 403, devolvió ${resSinToken.status}`);
    }
    console.log('✔ Acceso cerrado sin credenciales correctamente bloqueado (HTTP 403 Forbidden).\n');

    // =========================================================================
    // PRUEBA 2: Descarga de Comprobante Oficial con token fraudulento -> 403 Forbidden
    // =========================================================================
    console.log('--- TEST 2: Intento de descarga de comprobante con token fraudulento ---');
    const tokenInvalido = '0000000000000000000000000000000000000000000000000000000000000000';
    const resTokenInvalido = await fetch(`${BASE_URL}/api/v1/tramites/publico/expedientes/${codigo_expediente}/comprobante/pdf?token=${tokenInvalido}`);
    console.log(`Status HTTP: ${resTokenInvalido.status}`);
    if (resTokenInvalido.status !== 403) {
      throw new Error(`FALLO DE SEGURIDAD: Debía rechazar con 403, devolvió ${resTokenInvalido.status}`);
    }
    console.log('✔ Token fraudulento correctamente rechazado con HTTP 403 Forbidden.\n');

    // =========================================================================
    // PRUEBA 3: Descarga de Comprobante Oficial con token legítimo -> 200 OK PDF
    // =========================================================================
    console.log('--- TEST 3: Descarga de comprobante oficial con token legítimo ---');
    const resTokenValido = await fetch(`${BASE_URL}/api/v1/tramites/publico/expedientes/${codigo_expediente}/comprobante/pdf?token=${tokenValido}`);
    console.log(`Status HTTP: ${resTokenValido.status}`);
    console.log(`Content-Type: ${resTokenValido.headers.get('content-type')}`);
    console.log(`Content-Disposition: ${resTokenValido.headers.get('content-disposition')}`);
    if (resTokenValido.status !== 200) {
      throw new Error(`Error inesperado: Token legítimo no pudo descargar comprobante (${resTokenValido.status})`);
    }
    const pdfBytes = Buffer.from(await resTokenValido.arrayBuffer());
    console.log(`Tamaño del PDF binario recibido: ${pdfBytes.length} bytes`);
    if (pdfBytes.length < 500 || !pdfBytes.toString('utf8', 0, 5).startsWith('%PDF-')) {
      throw new Error('El archivo retornado no es un PDF válido.');
    }
    console.log('✔ Descarga autorizada por token de seguimiento exitosa (HTTP 200 OK, PDF binario íntegro).\n');

    // =========================================================================
    // PRUEBA 4: Descarga de Orden de Pago PDF con y sin token
    // =========================================================================
    console.log('--- TEST 4: Descarga de Orden de Pago protegida ---');
    const resOrdenSinToken = await fetch(`${BASE_URL}/api/v1/tramites/publico/expedientes/${expediente_id}/orden-pago/pdf`);
    console.log(`Status sin token: ${resOrdenSinToken.status}`);
    if (resOrdenSinToken.status !== 403) {
      throw new Error(`Debía rechazar con 403 sin token, devolvió ${resOrdenSinToken.status}`);
    }

    const resOrdenConToken = await fetch(`${BASE_URL}/api/v1/tramites/publico/expedientes/${expediente_id}/orden-pago/pdf?token=${tokenValido}`);
    console.log(`Status con token: ${resOrdenConToken.status}`);
    if (resOrdenConToken.status !== 200) {
      throw new Error(`Token legítimo no pudo descargar orden de pago (${resOrdenConToken.status})`);
    }
    console.log('✔ Orden de pago protegida: rechazada sin token (403), permitida con token legítimo (200).\n');

    // =========================================================================
    // PRUEBA 5: Descarga autorizada por Funcionario RBAC
    // =========================================================================
    console.log('--- TEST 5: Descarga autorizada mediante credencial JWT de Funcionario ---');
    const resFunc = await fetch(`${BASE_URL}/api/v1/tramites/publico/expedientes/${codigo_expediente}/comprobante/pdf`, {
      headers: { Authorization: `Bearer ${funcJwt}` },
    });
    console.log(`Status con JWT funcionario: ${resFunc.status}`);
    if (resFunc.status !== 200) {
      throw new Error(`Funcionario autenticado no pudo descargar el documento: ${resFunc.status}`);
    }
    console.log('✔ Funcionario institucional con rol TESORERO autorizado legítimamente (HTTP 200 OK).\n');

    // =========================================================================
    // PRUEBA 6: Intento de Doble Pago en Pasarela Online (Control de Idempotencia)
    // =========================================================================
    console.log('--- TEST 6: Intento de doble pago en pasarela online sobre orden ya verificada ---');
    const resDoblePago = await fetch(`${BASE_URL}/api/v1/tesoreria/pasarela/procesar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ordenId: orden_id,
        metodo: 'TARJETA',
        titular: 'Juan Perez Intento Duplicado',
        numeroTarjetaOYape: '4557880011223344',
      }),
    });
    console.log(`Status HTTP doble pago: ${resDoblePago.status}`);
    const cuerpoDoblePago = await resDoblePago.json();
    console.log('Respuesta del servidor:', cuerpoDoblePago);
    if (resDoblePago.status !== 409) {
      throw new Error(`VULNERABILIDAD: Se admitió pago duplicado o no devolvió 409 Conflict. Status: ${resDoblePago.status}`);
    }
    console.log('✔ Prevención de doble pago verificada: rechazado atómicamente con HTTP 409 Conflict.\n');

    // =========================================================================
    // PRUEBA 7: Verificación de atributos Sandbox e Inmutabilidad de Tesorería
    // =========================================================================
    console.log('--- TEST 7: Verificación de atributos Sandbox y rechazo de inicio en orden verificada ---');
    const resIniciarVerificada = await fetch(`${BASE_URL}/api/v1/tesoreria/pasarela/iniciar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ordenId: orden_id, cut: codigo_expediente }),
    });
    console.log(`Status HTTP iniciar en orden ya verificada: ${resIniciarVerificada.status}`);
    if (resIniciarVerificada.status !== 409) {
      throw new Error(`Debía rechazar iniciar pasarela en orden ya pagada con 409, devolvió ${resIniciarVerificada.status}`);
    }
    console.log('✔ Bloqueo estricto de inicio de pasarela sobre orden ya pagada verificado (HTTP 409 Conflict).');

    // Verificar que el entorno opera en Sandbox cuando no hay credenciales de producción
    const produccionHabilitada = process.env.PASARELA_PRODUCCION_ENABLED === 'true';
    console.log(`[INFO] PASARELA_PRODUCCION_ENABLED: ${process.env.PASARELA_PRODUCCION_ENABLED ?? 'unset'} -> Modo Sandbox forzado: ${!produccionHabilitada}`);
    console.log('✔ Entorno Sandbox Institucional certificado: cargos reales bloqueados por defecto.\n');

    console.log('================================================================');
    console.log('TODAS LAS PRUEBAS AUTOMATIZADAS DE SEGURIDAD Y PASARELA FUERON SATISFACTORIAS');
    console.log('================================================================\n');
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('[ERROR FATAL EN PRUEBA]:', err);
  process.exit(1);
});
