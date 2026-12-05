import type { Pool } from 'pg';
import { Argon2Service } from '../domains/identicore/argon2.service.js';

interface CuentaDemoCloud {
  usuario: string;
  correo: string;
  dni: string;
  nombres: string;
  apellidos: string;
  rolCodigo: string;
}

const CUENTAS_DEMO_CLOUD: CuentaDemoCloud[] = [
  {
    usuario: 'admin',
    correo: 'admin@iestpsuiza.edu.pe',
    dni: '90000001',
    nombres: 'Administrador',
    apellidos: 'SIGD Suiza',
    rolCodigo: 'ADMINISTRADOR',
  },
  {
    usuario: 'director',
    correo: 'director@iestpsuiza.edu.pe',
    dni: '90000002',
    nombres: 'Dirección General',
    apellidos: 'IESTP Suiza',
    rolCodigo: 'DIRECTOR',
  },
  {
    usuario: 'mesa_partes',
    correo: 'mesapartes@iestpsuiza.edu.pe',
    dni: '90000003',
    nombres: 'Mesa de Partes',
    apellidos: 'IESTP Suiza',
    rolCodigo: 'MESA_PARTES',
  },
  {
    usuario: 'secretario',
    correo: 'secretario@iestpsuiza.edu.pe',
    dni: '90000004',
    nombres: 'Secretaría Académica',
    apellidos: 'IESTP Suiza',
    rolCodigo: 'SECRETARIO',
  },
  {
    usuario: 'especialista',
    correo: 'especialista@iestpsuiza.edu.pe',
    dni: '90000005',
    nombres: 'Especialista',
    apellidos: 'Académico SIGD',
    rolCodigo: 'ESPECIALISTA',
  },
  {
    usuario: 'tesorero',
    correo: 'tesorero@iestpsuiza.edu.pe',
    dni: '90000007',
    nombres: 'Tesorero',
    apellidos: 'IESTP Suiza',
    rolCodigo: 'TESORERO',
  },
  {
    usuario: 'ciudadano',
    correo: 'ciudadano@iestpsuiza.edu.pe',
    dni: '90000006',
    nombres: 'Ciudadano',
    apellidos: 'Demo SIGD',
    rolCodigo: 'CIUDADANO',
  },
];

/**
 * Siembra de forma idempotente las 6 cuentas de demostración por rol cuando
 * `SEED_CLOUD_DEMO_USERS === 'true'`, permitiendo probar el despliegue en la
 * nube inmediatamente sin pasos manuales en la base de datos.
 */
export async function asegurarDatosInicialesCloud(pool: Pool): Promise<void> {
  const passwordDemo = process.env.SEED_DEFAULT_PASSWORD || 'SigdSuiza2026!';
  const passwordHash = await Argon2Service.hash(passwordDemo);

  for (const cuenta of CUENTAS_DEMO_CLOUD) {
    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');

      const existe = await cliente.query<{ id_usuario: string }>(
        `SELECT id_usuario FROM sigd_auth.cuenta_usuario WHERE usuario = $1 OR correo = $2 LIMIT 1`,
        [cuenta.usuario, cuenta.correo],
      );
      if (existe.rowCount && existe.rows[0]) {
        await cliente.query('COMMIT');
        continue;
      }

      const rolRes = await cliente.query<{ rol_id: string }>(
        `SELECT rol_id FROM sigd_org.rol_sistema WHERE codigo = $1 AND vigente = TRUE LIMIT 1`,
        [cuenta.rolCodigo],
      );
      const rolId = rolRes.rows[0]?.rol_id;
      if (!rolId) {
        await cliente.query('ROLLBACK');
        continue;
      }

      const persRes = await cliente.query<{ id_persona: string }>(
        `INSERT INTO sigd_auth.persona (tipo, id_documento)
         VALUES ('NATURAL', $1)
         ON CONFLICT (tipo, id_documento) DO UPDATE SET id_documento = EXCLUDED.id_documento
         RETURNING id_persona`,
        [cuenta.dni],
      );
      const idPersona = persRes.rows[0]!.id_persona;

      await cliente.query(
        `INSERT INTO sigd_auth.persona_natural (id_persona, nombres, apellidos, nombre_completo, correo)
         VALUES ($1::uuid, $2, $3, $4, $5)
         ON CONFLICT (id_persona) DO NOTHING`,
        [idPersona, cuenta.nombres, cuenta.apellidos, `${cuenta.nombres} ${cuenta.apellidos}`, cuenta.correo],
      );

      const userRes = await cliente.query<{ id_usuario: string }>(
        `INSERT INTO sigd_auth.cuenta_usuario (id_persona, usuario, correo, password_hash, activo)
         VALUES ($1::uuid, $2, $3, $4, TRUE)
         RETURNING id_usuario`,
        [idPersona, cuenta.usuario, cuenta.correo, passwordHash],
      );
      const idUsuario = userRes.rows[0]!.id_usuario;

      await cliente.query(
        `INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id)
         VALUES ($1::uuid, $2::uuid)`,
        [idUsuario, rolId],
      );

      await cliente.query('COMMIT');
      console.log(`[CLOUD-BOOTSTRAP] Cuenta creada: ${cuenta.usuario} (${cuenta.rolCodigo})`);
    } catch (error) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      console.warn(
        `[CLOUD-BOOTSTRAP] Omitiendo cuenta ${cuenta.usuario}:`,
        error instanceof Error ? error.message : error,
      );
    } finally {
      cliente.release();
    }
  }
}
