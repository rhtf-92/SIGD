import 'dotenv/config';
import { afterAll, describe, expect, it } from 'vitest';
import type { PoolClient } from 'pg';
import { crearPool } from '../../../../src/database.js';
import {
  AsignacionesResponsabilidadesService,
  calcularEstadoEfectivo,
} from '../../../../src/domains/organicore/asignacionesResponsabilidades.service.js';
import { OrganigramaService } from '../../../../src/domains/organicore/organigrama.service.js';

const dbUrl = process.env.DATABASE_URL ?? 'postgresql://postgres:sigd_dev_pass@localhost:5433/sigd_jacobo_demo';
const pool = crearPool(dbUrl);
const service = new AsignacionesResponsabilidadesService(pool);
const organigramaService = new OrganigramaService(pool);

afterAll(async () => {
  await pool.end();
});

async function conTransaccionRevertida(fn: (client: PoolClient) => Promise<void>): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await fn(client);
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
}

async function obtenerContextoPrueba(client: PoolClient) {
  const adminRes = await client.query<{ id_usuario: string; institucion_id: string }>(`
    SELECT cu.id_usuario::text AS id_usuario, ui.institucion_id::text AS institucion_id
      FROM sigd_auth.cuenta_usuario cu
      JOIN sigd_auth.usuario_institucion ui ON ui.id_usuario = cu.id_usuario AND ui.activo = TRUE
      JOIN sigd_org.usuario_rol ur ON ur.id_usuario = cu.id_usuario AND ur.vigente_hasta IS NULL
      JOIN sigd_org.rol_sistema rs ON rs.rol_id = ur.rol_id AND rs.codigo = 'ADMINISTRADOR' AND rs.vigente = TRUE
     WHERE cu.activo = TRUE
     LIMIT 1
  `);
  const actor = adminRes.rows[0];
  expect(actor).toBeDefined();

  const usersRes = await client.query<{ id_usuario: string }>(`
    SELECT cu.id_usuario::text AS id_usuario
      FROM sigd_auth.cuenta_usuario cu
      JOIN sigd_auth.usuario_institucion ui ON ui.id_usuario = cu.id_usuario AND ui.institucion_id = $1::uuid AND ui.activo = TRUE
     WHERE cu.activo = TRUE
     ORDER BY cu.usuario ASC
     LIMIT 3
  `, [actor.institucion_id]);

  const areasRes = await client.query<{ area_id: string; codigo: string }>(`
    SELECT area_id::text AS area_id, codigo
      FROM sigd_org.area
     WHERE institucion_id = $1::uuid AND vigente = TRUE
     ORDER BY path ASC
     LIMIT 5
  `, [actor.institucion_id]);

  const cargosRes = await client.query<{ cargo_id: string; codigo: string }>(`
    SELECT cargo_id::text AS cargo_id, codigo
      FROM sigd_org.cargo
     WHERE institucion_id = $1::uuid AND vigente = TRUE
     ORDER BY codigo ASC
     LIMIT 5
  `, [actor.institucion_id]);

  return {
    actorId: actor.id_usuario,
    institucionId: actor.institucion_id,
    personaA: usersRes.rows[0].id_usuario,
    personaB: usersRes.rows[1]?.id_usuario ?? usersRes.rows[0].id_usuario,
    areaDsi: areasRes.rows[1]?.area_id ?? areasRes.rows[0].area_id,
    areaAsi: areasRes.rows[2]?.area_id ?? areasRes.rows[0].area_id,
    cargoDocente: cargosRes.rows[0].cargo_id,
    cargoCoord: cargosRes.rows[1]?.cargo_id ?? cargosRes.rows[0].cargo_id,
  };
}

describe('M46 OrganiCore: Asignaciones (A), Responsables Formales (B) y Encargaturas Temporales (C)', () => {
  it('verifica preservación de las 14 asignaciones históricas y ausencia de responsables ficticios en organigrama', async () => {
    const counts = await pool.query<{ asigs: number; resps: number; encs: number }>(`
      SELECT
        (SELECT COUNT(*)::int FROM sigd_org.asignacion_personal) AS asigs,
        (SELECT COUNT(*)::int FROM sigd_org.unidad_responsable) AS resps,
        (SELECT COUNT(*)::int FROM sigd_org.unidad_encargatura) AS encs
    `);
    expect(counts.rows[0].asigs).toBe(14);
    expect(counts.rows[0].resps).toBe(0);
    expect(counts.rows[0].encs).toBe(0);

    const arbol = await organigramaService.obtenerOrganigrama(null, false);
    const nodos: typeof arbol = [];
    const recorrer = (items: typeof arbol) => {
      for (const n of items) {
        nodos.push(n);
        if (n.children.length > 0) recorrer(n.children);
      }
    };
    recorrer(arbol);
    expect(nodos.length).toBeGreaterThanOrEqual(28);
    expect(nodos.every((n) => (n.responsables?.length ?? 0) === 0)).toBe(true);
  });

  it('Bloque A: permite múltiples asignaciones legítimas por persona, impide duplicado solapado, finaliza sin DELETE y no altera permisos RBAC', async () => {
    await conTransaccionRevertida(async (client) => {
      const ctx = await obtenerContextoPrueba(client);
      const rolesAntes = await client.query<{ count: number }>(
        'SELECT COUNT(*)::int AS count FROM sigd_org.usuario_rol WHERE id_usuario = $1::uuid',
        [ctx.personaA]
      );

      // Asignación 1: DOCENTE en DSI
      const asig1 = await service.crearAsignacion(
        ctx.actorId,
        {
          usuarioId: ctx.personaA,
          areaId: ctx.areaDsi,
          cargoId: ctx.cargoDocente,
          documentoSustento: 'MEMO-TEST-001',
        },
        client
      );
      expect(asig1.estadoTemporal).toBe('VIGENTE');

      // Asignación 2 simultánea: COORDINADOR_ACADEMICO en DSI para la MISMA persona
      const asig2 = await service.crearAsignacion(
        ctx.actorId,
        {
          usuarioId: ctx.personaA,
          areaId: ctx.areaDsi,
          cargoId: ctx.cargoCoord,
          documentoSustento: 'RD-TEST-002',
        },
        client
      );
      expect(asig2.idAsignacion).not.toBe(asig1.idAsignacion);

      // Intento de duplicado solapado exacto (misma persona, cargo y área) -> 409 bajo SAVEPOINT
      await client.query('SAVEPOINT sp_dup');
      await expect(
        service.crearAsignacion(
          ctx.actorId,
          { usuarioId: ctx.personaA, areaId: ctx.areaDsi, cargoId: ctx.cargoDocente },
          client
        )
      ).rejects.toMatchObject({ status: 409, code: 'ASIGNACION_SOLAPADA' });
      await client.query('ROLLBACK TO SAVEPOINT sp_dup');

      // Finalizar sin borrar
      const fin = new Date(Date.now() + 60_000).toISOString();
      const finalizada = await service.finalizarAsignacion(
        ctx.actorId,
        asig1.idAsignacion,
        { fechaFin: fin, motivoFinalizacion: 'Cierre de rotación de prueba controlada' },
        client
      );
      expect(finalizada.vigenteHasta).toBeTruthy();

      // Bloqueo WORM a DELETE físico
      await client.query('SAVEPOINT sp_del');
      await expect(
        client.query('DELETE FROM sigd_org.asignacion_personal WHERE id_asignacion = $1::uuid', [asig1.idAsignacion])
      ).rejects.toThrow(/OPERACION_PROHIBIDA/);
      await client.query('ROLLBACK TO SAVEPOINT sp_del');

      // RBAC intacto
      const rolesDespues = await client.query<{ count: number }>(
        'SELECT COUNT(*)::int AS count FROM sigd_org.usuario_rol WHERE id_usuario = $1::uuid',
        [ctx.personaA]
      );
      expect(rolesDespues.rows[0].count).toBe(rolesAntes.rows[0].count);
    });
  });

  it('Bloque B: designa responsable titular vinculado a asignación, bloquea titular solapado y revoca conservando historial', async () => {
    await conTransaccionRevertida(async (client) => {
      const ctx = await obtenerContextoPrueba(client);
      const asigTitular = await service.crearAsignacion(
        ctx.actorId,
        { usuarioId: ctx.personaA, areaId: ctx.areaAsi, cargoId: ctx.cargoCoord },
        client
      );
      const asigOtro = await service.crearAsignacion(
        ctx.actorId,
        { usuarioId: ctx.personaB, areaId: ctx.areaAsi, cargoId: ctx.cargoDocente },
        client
      );

      const resp = await service.designarResponsable(
        ctx.actorId,
        {
          areaId: ctx.areaAsi,
          idAsignacion: asigTitular.idAsignacion,
          tipoResponsabilidad: 'TITULAR',
          documentoSustento: 'R.D. N° 088-2026-SUIZA',
        },
        client
      );
      expect(resp.estadoEfectivo).toBe('VIGENTE');
      expect(resp.esEfectivo).toBe(true);

      // Segundo titular simultáneo en la misma unidad -> 409 CONFLICT
      await client.query('SAVEPOINT sp_tit_dup');
      await expect(
        service.designarResponsable(
          ctx.actorId,
          {
            areaId: ctx.areaAsi,
            idAsignacion: asigOtro.idAsignacion,
            tipoResponsabilidad: 'TITULAR',
            documentoSustento: 'R.D. N° 089-2026-SUIZA',
          },
          client
        )
      ).rejects.toMatchObject({ status: 409, code: 'RESPONSABLE_TITULAR_SOLAPADO' });
      await client.query('ROLLBACK TO SAVEPOINT sp_tit_dup');

      // Revocación y reemplazo conservando historial
      const revocado = await service.cerrarResponsable(
        ctx.actorId,
        resp.responsableId,
        { accion: 'REVOCAR', motivo: 'Designación de reemplazo por reestructuración temporal' },
        client
      );
      expect(revocado.estadoEfectivo).toBe('REVOCADA');
      expect(revocado.esEfectivo).toBe(false);

      const reemplazo = await service.designarResponsable(
        ctx.actorId,
        {
          areaId: ctx.areaAsi,
          idAsignacion: asigOtro.idAsignacion,
          tipoResponsabilidad: 'TITULAR',
          documentoSustento: 'R.D. N° 090-2026-SUIZA',
        },
        client
      );
      expect(reemplazo.esEfectivo).toBe(true);

      const historial = await service.listarResponsables(ctx.actorId, { areaId: ctx.areaAsi, incluirHistorial: true }, client);
      expect(historial.length).toBe(2);
    });
  });

  it('Bloque C: separa autoridad de registrador, calcula estado efectivo por fecha/revocación, bloquea solapamiento y no modifica al titular', async () => {
    expect(
      calcularEstadoEfectivo({
        inicio: new Date(Date.now() + 86_400_000),
        fin: new Date(Date.now() + 2 * 86_400_000),
        revocadoEn: null,
      })
    ).toBe('PROGRAMADA');
    expect(
      calcularEstadoEfectivo({
        inicio: new Date(Date.now() - 2 * 86_400_000),
        fin: new Date(Date.now() - 86_400_000),
        revocadoEn: null,
      })
    ).toBe('FINALIZADA');

    await conTransaccionRevertida(async (client) => {
      const ctx = await obtenerContextoPrueba(client);
      const asigTit = await service.crearAsignacion(
        ctx.actorId,
        { usuarioId: ctx.personaA, areaId: ctx.areaDsi, cargoId: ctx.cargoCoord },
        client
      );
      const titular = await service.designarResponsable(
        ctx.actorId,
        {
          areaId: ctx.areaDsi,
          idAsignacion: asigTit.idAsignacion,
          tipoResponsabilidad: 'TITULAR',
          documentoSustento: 'R.D. N° 101-2026-SUIZA',
        },
        client
      );

      const inicioFutura = new Date(Date.now() + 3600_000).toISOString();
      const finFutura = new Date(Date.now() + 5 * 86_400_000).toISOString();
      const encProg = await service.crearEncargatura(
        ctx.actorId,
        {
          areaId: ctx.areaDsi,
          idUsuarioEncargado: ctx.personaB,
          cargoId: ctx.cargoCoord,
          responsableTitularId: titular.responsableId,
          tipoEncargatura: 'VACACIONES',
          motivoEncargatura: 'Vacaciones programadas del titular académico',
          documentoSustento: 'MEMO-ENC-001',
          autoridadAutorizaId: ctx.personaA,
          fechaInicio: inicioFutura,
          fechaFin: finFutura,
        },
        client
      );
      expect(encProg.estadoEfectivo).toBe('PROGRAMADA');
      expect(encProg.esEfectiva).toBe(false);
      expect(encProg.autoridadAutorizaId).toBe(ctx.personaA);
      expect(encProg.registradoPor).toBe(ctx.actorId);

      // Solapamiento bloqueado -> 409
      await client.query('SAVEPOINT sp_enc_dup');
      await expect(
        service.crearEncargatura(
          ctx.actorId,
          {
            areaId: ctx.areaDsi,
            idUsuarioEncargado: ctx.personaB,
            cargoId: ctx.cargoCoord,
            tipoEncargatura: 'LICENCIA',
            motivoEncargatura: 'Intento solapado sobre mismo período',
            documentoSustento: 'MEMO-ENC-002',
            autoridadAutorizaId: ctx.personaA,
            fechaInicio: new Date(Date.now() + 7200_000).toISOString(),
            fechaFin: new Date(Date.now() + 6 * 86_400_000).toISOString(),
          },
          client
        )
      ).rejects.toMatchObject({ status: 409, code: 'ENCARGATURA_SOLAPADA' });
      await client.query('ROLLBACK TO SAVEPOINT sp_enc_dup');

      // Revocación anticipada conserva titular e historial
      const revocada = await service.cerrarEncargatura(
        ctx.actorId,
        encProg.encargaturaUnidadId,
        { accion: 'REVOCAR', motivo: 'Suspensión de vacaciones por necesidad institucional' },
        client
      );
      expect(revocada.estadoEfectivo).toBe('REVOCADA');
      expect(revocada.esEfectiva).toBe(false);

      // Titular continúa vigente intacto
      const titularesActuales = await service.listarResponsables(ctx.actorId, { areaId: ctx.areaDsi }, client);
      expect(titularesActuales.find((t) => t.responsableId === titular.responsableId)?.esEfectivo).toBe(true);
    });
  });
});
