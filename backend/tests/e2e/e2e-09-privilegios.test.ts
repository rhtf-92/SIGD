import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { obtenerAgente, limpiarAmbiente, cerrarAmbiente } from '../helpers/app.helper.js';
import { authHeader } from '../helpers/tokens.js';

describe('E2E-09 · Privilegios insuficientes (operador → acción de administrador)', () => {
  beforeAll(async () => {
    await limpiarAmbiente();
  });

  afterAll(async () => {
    await cerrarAmbiente();
  });

  it('responde 403 Forbidden indicando privilegios insuficientes', async () => {
    const respuesta = await obtenerAgente()
      .post('/api/accion-admin')
      .set(authHeader('CIUDADANO'));
    expect(respuesta.status).toBe(403);
    expect(respuesta.body.code).toBe('FORBIDDEN');
  });

  it('responde 401 sin token', async () => {
    const sinToken = await obtenerAgente().post('/api/accion-admin');
    expect(sinToken.status).toBe(401);
  });

  it('rechaza las cabeceras x-auth / x-rol falsificadas (ya no autorizan)', async () => {
    const falsificado = await obtenerAgente()
      .post('/api/accion-admin')
      .set('x-auth', 't'.repeat(16))
      .set('x-rol', 'admin');
    expect(falsificado.status).toBe(401);
  });

  it('responde 200 con un JWT real de administrador', async () => {
    const admin = await obtenerAgente()
      .post('/api/accion-admin')
      .set(authHeader('ADMINISTRADOR'));
    expect(admin.status).toBe(200);
  });
});