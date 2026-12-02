import type { Pool } from 'pg';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { construirApp } from '../../../../src/app.js';
import type { ActorRutaDoc } from '../../../../src/domains/rutadoc/rutadoc.types.js';

function app(actor: ActorRutaDoc | null) {
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const pool = { query: async (sql: string) => {
    if (sql.includes('fecha_radicacion AT TIME ZONE')) return { rows: [{ fecha_inicio: hoy }] };
    if (sql.includes('FROM sigd_tra.expediente e')) return { rows: [] };
    throw new Error('No se esperaba acceso a PostgreSQL');
  }, connect: async () => ({
    query: async () => ({ rowCount: 0, rows: [] }),
    release: () => undefined,
  }) } as unknown as Pool;
  return construirApp(pool, { actorProviderRutaDoc: { obtenerActor: () => actor } });
}

const idExpediente = 'a1a1a1a1-a1a1-41a1-81a1-a1a1a1a1a1a1';

describe('endpoints de lectura RutaDoc', () => {
  it.each([
    `/api/v1/expedientes/${idExpediente}/trazabilidad`,
    `/api/v1/expedientes/${idExpediente}/foliacion`,
    `/api/v1/expedientes/${idExpediente}/sla-status`,
    '/api/v1/expedientes/clasificador-ccd',
  ])('responde 401 sin actor autenticado: %s', async (path) => {
    const response = await request(app(null)).get(path);
    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ status: 401, code: 'UNAUTHORIZED' });
  });

  it('deniega el CCD a un actor autenticado fuera de las políticas del módulo', async () => {
    const response = await request(app({ id: '8', roles: ['INVITADO'] })).get('/api/v1/expedientes/clasificador-ccd');
    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ status: 403 });
  });

  it('resuelve la ruta CCD estática antes de /expedientes/:id y devuelve el catálogo predeterminado', async () => {
    const response = await request(app({ id: '8', roles: ['SUPER_ADMIN'] })).get('/api/v1/expedientes/clasificador-ccd');
    expect(response.status).toBe(200);
    expect(response.body.elementos).toMatchObject([
      { tipo: 'SERIE', codigo: 'CCD-DG-RES' },
      { tipo: 'SERIE', codigo: 'CCD-SA-ACTA' },
      { tipo: 'SERIE', codigo: 'CCD-SA-TIT' },
    ]);
    expect(response.body.elementos[0].hijos).toEqual([]);
  });

  it('sla-status responde con el calendario predeterminado sin requerir un port externo', async () => {
    const response = await request(app({ id: '8', roles: ['SUPER_ADMIN'], puedeVerExpediente: async () => true }))
      .get(`/api/v1/expedientes/${idExpediente}/sla-status`);
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ diasHabilesTranscurridos: 0, estado: 'VERDE' });
  });

  it.each([
    [`/api/v1/expedientes/${idExpediente}/derivar`, { destinos: [{ area_destino_id: 'a1a1a1a1-a1a1-41a1-81a1-a1a1a1a1a1a1' }], proveido: 'Derivar' }],
    [`/api/v1/expedientes/${idExpediente}/atender`, { resultado_resumen: 'Atendido' }],
    [`/api/v1/expedientes/${idExpediente}/archivar`, { estante: 'A', balda: '1', caja: '1' }],
  ])('registra la operación RutaDoc de main y exige identidad verificada: %s', async (path, body) => {
    const sinActor = await request(app(null)).post(path).set('x-usuario-id', 'no-verificado').send(body);
    expect(sinActor.status).toBe(401);

    const conActor = await request(app({ id: '00000000-0000-4000-8000-000000000007', roles: ['SUPER_ADMIN'] })).post(path).send(body);
    // La ruta autenticó al actor y consultó el expediente; la base de prueba indica que no existe.
    expect(conActor.status).toBe(404);
  });

  it.each([
    ['DIRECTOR', 1],
    ['ADMINISTRADOR', 1],
    ['SECRETARIO', 0],
    ['MESA_PARTES', 0],
    ['DOCENTE', 0],
  ])(
    'indicadores responde 200 sin 403 para %s aunque no tenga área asignada',
    async (rol, volumenEsperado) => {
      const response = await request(app({ id: '8', roles: [rol], unidadOrganicaId: null }))
        .get('/api/v1/expedientes/indicadores');
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ volumenActivo: volumenEsperado, urgentes: 0, proximosAVencer: 0 });
    },
  );
});
