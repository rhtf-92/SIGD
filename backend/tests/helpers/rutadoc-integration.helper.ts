import { randomBytes, randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { Pool } from 'pg';
import { ejecutarMigraciones } from '../../src/db/migrate.js';
import { asegurarBaseTemporalAislada } from './ephemeral-postgres.helper.js';

export interface EntornoRutaDocIntegracion {
  contenedor: StartedPostgreSqlContainer;
  pool: Pool;
  actorId: string;
  areaId: string;
  areaDestinoId: string;
  personaId: string;
  tipoDocumentalId: string;
  detener(): Promise<void>;
}

export interface OpcionesExpedienteIntegracion {
  numero?: number;
  fechaRadicacion?: string;
  asunto?: string;
  areaId?: string | null;
}

/** IDs estables, UUID válidos y ordenables para fixtures que prueban paginación. */
export function uuidRutaDoc(numero: number): string {
  if (!Number.isSafeInteger(numero) || numero < 0 || numero > 0xffffffffffff) {
    throw new Error(`ID de fixture RutaDoc fuera de rango: ${numero}`);
  }
  return `00000000-0000-4000-8000-${numero.toString(16).padStart(12, '0')}`;
}

export async function iniciarPostgresRutaDocIntegracion(): Promise<EntornoRutaDocIntegracion> {
  const base = `sigd_tmp_${randomBytes(10).toString('hex')}`;
  const password = randomBytes(32).toString('base64url');
  const contenedor = await new PostgreSqlContainer('postgres:18-alpine')
    .withDatabase(base)
    .withUsername('postgres')
    .withPassword(password)
    .start();
  const pool = new Pool({ connectionString: contenedor.getConnectionUri(), max: 10 });

  try {
    const identidad = await pool.query<{ database: string; puerto: number; version: string }>(
      `SELECT current_database() AS database, inet_server_port() AS puerto,
              current_setting('server_version_num') AS version`,
    );
    const servidor = identidad.rows[0];
    if (servidor.database !== base || servidor.puerto !== 5432 || !servidor.version.startsWith('18')) {
      throw new Error('RutaDoc requiere la base temporal asignada en PostgreSQL 18/5432.');
    }

    const token = randomUUID();
    await pool.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
    await pool.query(`CREATE TABLE public._sigd_ephemeral_isolation_marker (
      isolation_token uuid PRIMARY KEY, db_name text NOT NULL
    )`);
    await pool.query('INSERT INTO public._sigd_ephemeral_isolation_marker VALUES ($1::uuid, $2)', [token, base]);
    await asegurarBaseTemporalAislada(pool, {
      expectedDbName: base,
      expectedToken: token,
      allowedHost: contenedor.getHost(),
      allowedPort: contenedor.getPort(),
      expectedServerPort: 5432,
    });
    await ejecutarMigraciones(pool);

    const area = await pool.query<{ area_id: string }>(
      `INSERT INTO sigd_org.area (codigo, nombre, vigente)
       VALUES ($1, 'Área de pruebas RutaDoc', TRUE) RETURNING area_id`,
      [`RD_${randomBytes(8).toString('hex')}`],
    );
    const areaDestino = await pool.query<{ area_id: string }>(
      `INSERT INTO sigd_org.area (codigo, nombre, vigente)
       VALUES ($1, 'Área destino RutaDoc', TRUE) RETURNING area_id`,
      [`RDD_${randomBytes(8).toString('hex')}`],
    );
    const persona = await pool.query<{ id_persona: string }>(
      `INSERT INTO sigd_auth.persona (tipo, id_documento)
       VALUES ('NATURAL', $1) RETURNING id_persona`,
      [String(10_000_000 + Number.parseInt(randomBytes(4).toString('hex'), 16) % 90_000_000)],
    );
    const personaId = persona.rows[0].id_persona;
    await pool.query(`INSERT INTO sigd_auth.persona_natural
      (id_persona, nombres, apellidos, nombre_completo)
      VALUES ($1, 'Ana', 'Quispe Ramos', 'Ana Quispe Ramos')`, [personaId]);
    const sufijo = randomBytes(8).toString('hex');
    const passwordHash = await argon2.hash(randomBytes(24).toString('base64url'), { type: argon2.argon2id });
    const cuenta = await pool.query<{ id_usuario: string }>(
      `INSERT INTO sigd_auth.cuenta_usuario (id_persona, usuario, correo, password_hash)
       VALUES ($1, $2, $3, $4) RETURNING id_usuario`,
      [personaId, `rutadoc_${sufijo}`, `rutadoc_${sufijo}@example.test`, passwordHash],
    );
    const actorId = cuenta.rows[0].id_usuario;
    await pool.query('INSERT INTO sigd_auth.perfil_usuario (id_usuario, area_id) VALUES ($1, $2)',
      [actorId, area.rows[0].area_id]);
    const rol = await pool.query<{ rol_id: string }>(
      "SELECT rol_id FROM sigd_org.rol_sistema WHERE codigo = 'MESA_PARTES' AND vigente",
    );
    if (rol.rowCount !== 1) throw new Error('La migración MGD no instaló el rol canónico MESA_PARTES.');
    await pool.query('INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id, area_id) VALUES ($1, $2, $3)',
      [actorId, rol.rows[0].rol_id, area.rows[0].area_id]);

    const tipo = await pool.query<{ tipo_documental_id: string }>(
      "SELECT tipo_documental_id FROM sigd_doc.tipo_documento WHERE codigo = 'SOLICITUD' AND vigente",
    );
    if (tipo.rowCount !== 1) throw new Error('La migración MGD no instaló el tipo documental SOLICITUD.');

    return {
      contenedor,
      pool,
      actorId,
      areaId: area.rows[0].area_id,
      areaDestinoId: areaDestino.rows[0].area_id,
      personaId,
      tipoDocumentalId: tipo.rows[0].tipo_documental_id,
      async detener() {
        await pool.end();
        await contenedor.stop();
      },
    };
  } catch (error) {
    await pool.end().catch(() => undefined);
    await contenedor.stop();
    throw error;
  }
}

export async function insertarExpedienteRutaDoc(
  pool: Pool,
  referencias: Pick<EntornoRutaDocIntegracion, 'areaId' | 'personaId' | 'tipoDocumentalId'>,
  numero: number,
  opciones: OpcionesExpedienteIntegracion = {},
): Promise<string> {
  const expedienteId = uuidRutaDoc(numero);
  const cut = `EXP-2026-${String(numero).padStart(6, '0')}`;
  const fechaRadicacion = opciones.fechaRadicacion ?? '2026-09-24T09:00:00Z';
  const asunto = opciones.asunto ?? `Asunto ${numero}`;
  await pool.query(`INSERT INTO sigd_tra.expediente
    (expediente_id, codigo_expediente, numero, tipo_documental_id, solicitante_id,
     area_destino_id, fecha_radicacion)
    VALUES ($1::uuid, $2, $3, $4::uuid, $5::uuid, $6::uuid, $7::timestamptz)`,
  [expedienteId, cut, `RD-${String(numero).padStart(6, '0')}`, referencias.tipoDocumentalId,
    referencias.personaId, opciones.areaId === undefined ? referencias.areaId : opciones.areaId, fechaRadicacion]);
  await pool.query(`INSERT INTO sigd_tra.tramite (expediente_id, asunto)
    VALUES ($1::uuid, $2)`, [expedienteId, asunto]);
  return expedienteId;
}

export async function eliminarExpedienteRutaDoc(pool: Pool, numero: number): Promise<void> {
  const expedienteId = uuidRutaDoc(numero);
  await pool.query('DELETE FROM sigd_tra.tramite WHERE expediente_id = $1::uuid', [expedienteId]);
  await pool.query('DELETE FROM sigd_tra.expediente WHERE expediente_id = $1::uuid', [expedienteId]);
}

export async function insertarMovimientoRutaDoc(
  pool: Pool,
  actorId: string,
  expedienteId: string,
  transicion: readonly [estadoAnterior: string, evento: string, estadoNuevo: string],
  opciones: { fechaHora?: string; datos?: Record<string, unknown> } = {},
): Promise<void> {
  await pool.query(`INSERT INTO sigd_rut.movimiento_tramite
    (expediente_id, estado_anterior, evento, estado_nuevo, usuario_operador_id, fecha_hora, datos)
    VALUES ($1::uuid, $2, $3, $4, $5::uuid, $6::timestamptz, $7::jsonb)`,
  [expedienteId, ...transicion, actorId,
    opciones.fechaHora ?? '2026-09-25T10:00:00Z', JSON.stringify(opciones.datos ?? {})]);
}
