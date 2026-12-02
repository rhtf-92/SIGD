import { describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import request from 'supertest';

import { construirApp } from '../../../../src/app.js';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';

function crearAppConPermisos(config: {
  rolJwt: string;
  usuarioId?: string;
  permisosDb: string[];
  rolesEnDb?: Array<{ rol_id: string; codigo: string }>;
  permisosEnDb?: Array<{ permiso_id: string; codigo: string }>;
  permisosPrevios?: string[];
  fallarEnDelete?: boolean;
}) {
  const usuarioId = config.usuarioId ?? '11111111-1111-4111-8111-111111111111';
  const queries: Array<{ sql: string; params?: unknown[] }> = [];
  const token = firmarTokenAcceso({
    sub: usuarioId,
    sid: 'sha256:test-session-id-1234567890',
    rolActivo: config.rolJwt,
    roles: [config.rolJwt],
    rolesAutorizados: [config.rolJwt],
  });

  const ejecutarQuery = async (sql: string, params?: unknown[]) => {
    queries.push({ sql, params });
    if (sql.includes('FROM sigd_auth.sesion_usuario s')) {
      return {
        rows: [{
          id_usuario: usuarioId,
          revocado_en: null,
          expira_en: new Date(Date.now() + 3_600_000).toISOString(),
          activo: true,
        }],
        rowCount: 1,
      };
    }
    if (sql.includes('SELECT r.codigo AS rol_codigo, ps.codigo AS permiso_codigo')) {
      return {
        rows: (config.permisosDb.length > 0 ? config.permisosDb : [null]).map((permiso_codigo) => ({
          rol_codigo: config.rolJwt,
          permiso_codigo,
        })),
        rowCount: Math.max(1, config.permisosDb.length),
      };
    }
    if (sql.includes('FROM sigd_auth.cuenta_usuario c') && sql.includes('WHERE c.id_usuario=$1 AND c.activo')) {
      return { rows: [{ id_usuario: usuarioId, id_persona: '22222222-2222-4222-8222-222222222222', area_id: null }], rowCount: 1 };
    }
    if (sql.includes('SELECT DISTINCT ps.codigo AS permiso_codigo')) {
      return { rows: config.permisosDb.map((permiso_codigo) => ({ permiso_codigo })), rowCount: config.permisosDb.length };
    }
    if (sql.includes('SELECT rol_id, codigo FROM sigd_org.rol_sistema')) {
      return { rows: config.rolesEnDb ?? [{ rol_id: '33333333-3333-4333-8333-333333333333', codigo: 'DIRECTOR' }], rowCount: 1 };
    }
    if (sql.includes('SELECT permiso_id, codigo FROM sigd_org.permiso_sistema')) {
      return { rows: config.permisosEnDb ?? [], rowCount: config.permisosEnDb?.length ?? 0 };
    }
    if (sql.includes('SELECT DISTINCT ps.codigo') && sql.includes('FROM sigd_org.rol_permiso rp')) {
      return { rows: (config.permisosPrevios ?? []).map((codigo) => ({ codigo })), rowCount: config.permisosPrevios?.length ?? 0 };
    }
    if (sql.includes('DELETE FROM sigd_org.rol_permiso') && config.fallarEnDelete) {
      throw new Error('fallo controlado');
    }
    if (sql.includes('FROM sigd_org.usuario_rol ur') && sql.includes('tiene_permiso_firma')) {
      return {
        rows: [{
          rol_codigo: config.rolJwt,
          tiene_permiso_firma: config.permisosDb.includes('FIRMA_FIRMAR'),
          tipo_resolucion: null,
          vigente: false,
          motivo_no_habilitado: null,
        }],
        rowCount: 1,
      };
    }
    if (sql.includes('INSERT INTO sigd_audit.bitacora_auditoria')) {
      return { rows: [{ id_auditoria: 'audit-1' }], rowCount: 1 };
    }
    if (sql.includes('FROM sigd_doc.resolucion r')) {
      return { rows: [], rowCount: 0 };
    }
    if (sql.includes('FROM sigd_tra.expediente WHERE expediente_id=$1')) {
      return { rows: [{ solicitante_id: '99999999-9999-4999-8999-999999999999', area_destino_id: null }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  };

  const client = { query: vi.fn(ejecutarQuery), release: vi.fn() };
  const pool = {
    query: vi.fn(ejecutarQuery),
    connect: vi.fn(async () => client),
  } as unknown as Pool;

  return { app: construirApp(pool), token, queries };
}

describe('RBAC · edición de matriz de permisos y aplicación efectiva', () => {
  it('impide a roles no SUPER_ADMIN modificar permisos de rol (403)', async () => {
    const { app, token } = crearAppConPermisos({
      rolJwt: 'DIRECTOR',
      permisosDb: ['admin:acceso', 'ADMIN_USUARIOS'],
    });
    const res = await request(app)
      .put('/api/v1/admin/roles/MESA_PARTES/permisos')
      .set('Authorization', `Bearer ${token}`)
      .send({ permisos: ['EXPEDIENTE_LEER'], sincronizarTodos: true });

    expect(res.status).toBe(403);
  });

  it('protege al rol SUPER_ADMIN / ADMINISTRADOR frente a modificaciones (422)', async () => {
    const { app, token } = crearAppConPermisos({
      rolJwt: 'SUPER_ADMIN',
      permisosDb: ['admin:acceso', 'ADMIN_USUARIOS'],
    });
    for (const codigo of ['SUPER_ADMIN', 'ADMINISTRADOR']) {
      const res = await request(app)
        .put(`/api/v1/admin/roles/${codigo}/permisos`)
        .set('Authorization', `Bearer ${token}`)
        .send({ permisos: ['EXPEDIENTE_LEER'], sincronizarTodos: true });
      expect(res.status).toBe(422);
      expect(res.body.code).toBe('ROL_PROTEGIDO');
    }
  });

  it('permite a SUPER_ADMIN actualizar permisos de otro rol reemplazando todos los previos y auditando', async () => {
    const { app, token, queries } = crearAppConPermisos({
      rolJwt: 'SUPER_ADMIN',
      permisosDb: ['admin:acceso', 'ADMIN_USUARIOS'],
      rolesEnDb: [{ rol_id: '44444444-4444-4444-8444-444444444444', codigo: 'MESA_PARTES' }],
      permisosEnDb: [
        { permiso_id: '55555555-5555-4555-8555-555555555551', codigo: 'EXPEDIENTE_LEER' },
        { permiso_id: '55555555-5555-4555-8555-555555555552', codigo: 'REPORTE_LEER' },
      ],
      permisosPrevios: ['EXPEDIENTE_LEER', 'admin:acceso'],
    });

    const res = await request(app)
      .put('/api/v1/admin/roles/MESA_PARTES/permisos')
      .set('Authorization', `Bearer ${token}`)
      .send({ permisos: ['EXPEDIENTE_LEER', 'REPORTE_LEER'], sincronizarTodos: true });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      codigo: 'MESA_PARTES',
      rolesActualizados: ['MESA_PARTES'],
      permisos: ['EXPEDIENTE_LEER', 'REPORTE_LEER'],
    });
    const sqls = queries.map((q) => q.sql);
    expect(sqls.some((sql) => sql.includes('DELETE FROM sigd_org.rol_permiso WHERE rol_id = ANY($1::uuid[])'))).toBe(true);
    expect(sqls.some((sql) => sql.includes('INSERT INTO sigd_audit.bitacora_auditoria'))).toBe(true);
  });

  it('aplica REPORTE_LEER dinámicamente en reportes (concede a MESA_PARTES y deniega a DIRECTOR si se revoca)', async () => {
    const mesaSinPermiso = crearAppConPermisos({ rolJwt: 'MESA_PARTES', permisosDb: ['EXPEDIENTE_LEER'] });
    const res1 = await request(mesaSinPermiso.app)
      .get('/api/v1/reportes/dashboard/unidades')
      .set('Authorization', `Bearer ${mesaSinPermiso.token}`);
    expect(res1.status).toBe(403);

    const mesaConPermiso = crearAppConPermisos({ rolJwt: 'MESA_PARTES', permisosDb: ['REPORTE_LEER'] });
    const res2 = await request(mesaConPermiso.app)
      .get('/api/v1/reportes/dashboard/unidades')
      .set('Authorization', `Bearer ${mesaConPermiso.token}`);
    expect(res2.status).toBe(200);

    const directorRevocado = crearAppConPermisos({ rolJwt: 'DIRECTOR', permisosDb: ['EXPEDIENTE_LEER'] });
    const res3 = await request(directorRevocado.app)
      .get('/api/v1/reportes/dashboard/unidades')
      .set('Authorization', `Bearer ${directorRevocado.token}`);
    expect(res3.status).toBe(403);
  });

  it('aplica EXPEDIENTE_DERIVAR y EXPEDIENTE_RESOLVER en actuaciones RutaDoc y workflow académico', async () => {
    const expedienteId = '00000000-0000-4000-8000-000000000012';
    const docSinDerivar = crearAppConPermisos({ rolJwt: 'DOCENTE', permisosDb: ['EXPEDIENTE_LEER'] });
    const resDerivar = await request(docSinDerivar.app)
      .post(`/api/v1/expedientes/${expedienteId}/derivar`)
      .set('Authorization', `Bearer ${docSinDerivar.token}`)
      .send({ destinos: [{ area_destino_id: 'a1a1a1a1-a1a1-41a1-81a1-a1a1a1a1a1a1' }], proveido: 'Derivar' });
    expect(resDerivar.status).toBe(403);

    const dirSinResolver = crearAppConPermisos({ rolJwt: 'DIRECTOR', permisosDb: ['EXPEDIENTE_LEER'] });
    const resAtender = await request(dirSinResolver.app)
      .post(`/api/v1/expedientes/${expedienteId}/atender`)
      .set('Authorization', `Bearer ${dirSinResolver.token}`)
      .send({ resultado_resumen: 'Atendido' });
    expect(resAtender.status).toBe(403);

    const resWorkflow = await request(dirSinResolver.app)
      .post('/api/v1/flujos/titulacion/1/transiciones')
      .set('Authorization', `Bearer ${dirSinResolver.token}`)
      .send({ transicion: 'tomar_revision' });
    expect(resWorkflow.status).toBe(403);
  });

  it('aplica FIRMA_FIRMAR dinámicamente en cola de firma digital', async () => {
    const dirSinFirma = crearAppConPermisos({ rolJwt: 'DIRECTOR', permisosDb: ['EXPEDIENTE_LEER'] });
    const res1 = await request(dirSinFirma.app)
      .get('/api/v1/firma/pendientes')
      .set('Authorization', `Bearer ${dirSinFirma.token}`);
    expect(res1.status).toBe(403);

    const docConFirma = crearAppConPermisos({ rolJwt: 'DOCENTE', permisosDb: ['FIRMA_FIRMAR'] });
    const res2 = await request(docConFirma.app)
      .get('/api/v1/firma/pendientes')
      .set('Authorization', `Bearer ${docConFirma.token}`);
    expect(res2.status).toBe(200);
  });
});
