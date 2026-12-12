import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { Pool, PoolClient } from 'pg';
import {
  formatearFechaHoraPeru,
  formatearFechaPeru,
  formatearHoraPeru,
} from '../../../../src/shared/utils/fechaPeru.js';
import { radicacionPublicaSchema } from '../../../../src/domains/tramicore/radicacionPublica.schemas.js';
import { RadicacionVirtualService } from '../../../../src/domains/tramicore/radicacionVirtual.service.js';
import { CATALOGO_DOCUMENTAL_TUPA_2026 } from '../../../../src/domains/tramicore/catalogoDocumentalTupa2026.js';
import { construirRequerimientosYAnexosProcedimiento } from '../../../../src/domains/tramicore/requerimientosAnexosTupa.service.js';

describe('SIGD-RENATO WEB — Mejoras de Radicación, Anexos, Identidad, Hora Perú y 72 TUPA', () => {
  it('1. Formatea fechas y horas en zona horaria institucional America/Lima en español sin ISO T/Z', () => {
    const isoUtc = '2026-12-06T20:50:00.000Z';
    const fecha = formatearFechaPeru(isoUtc);
    const hora = formatearHoraPeru(isoUtc);
    const combinado = formatearFechaHoraPeru(isoUtc);

    expect(fecha.toLowerCase()).toContain('6 de diciembre de 2026');
    expect(hora.toLowerCase()).toMatch(/03:50\s*p\.\s*m\./);
    expect(combinado).not.toContain('T');
    expect(combinado).not.toContain('Z');
  });

  it('2. radicacionPublicaSchema admite DNI en 1 PDF o 2 imágenes JPG/JPEG/PNG y rechaza formatos prohibidos', () => {
    const base = {
      asunto: 'Solicito Certificado de Estudios Superiores completos',
      idTipoTramiteTupa: '11111111-1111-4111-8111-111111111111',
      tipoDocumento: 'DNI' as const,
      numeroDocumento: '74123456',
      nombres: 'María Elena',
      apellidos: 'Paredes Ríos',
      nombreSolicitante: 'María Elena Paredes Ríos',
      correo: 'maria.paredes@example.com',
      telefono: '961234567',
      totalFolios: 2,
      declaracionVeracidad: true as const,
      aceptaTerminos: true as const,
      documentos: [
        {
          nombreArchivo: 'dni_frontal.jpg',
          contentType: 'image/jpeg',
          tamanoBytes: 120_000,
          hashSha256: 'a'.repeat(64),
          storagePath: 'expedientes/2026/11111111-1111-4111-8111-111111111111.jpg',
          clasificacion: 'EXPEDIENTE' as const,
        },
        {
          nombreArchivo: 'dni_posterior.png',
          contentType: 'image/png',
          tamanoBytes: 130_000,
          hashSha256: 'b'.repeat(64),
          storagePath: 'expedientes/2026/22222222-2222-4222-8222-222222222222.png',
          clasificacion: 'EXPEDIENTE' as const,
        },
      ],
    };

    const ok = radicacionPublicaSchema.safeParse(base);
    expect(ok.success).toBe(true);

    const invalido = radicacionPublicaSchema.safeParse({
      ...base,
      documentos: [
        {
          ...base.documentos[0],
          nombreArchivo: 'archivo.docx',
          contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        },
      ],
    });
    expect(invalido.success).toBe(false);
  });

  it('3. Detección inteligente de identidad: bloquea con mensaje privado neutro cuando DNI tiene cuenta activa, tolera ciudadano sin cuenta y no mezcla por correo/teléfono', async () => {
    const dummyPool = {} as Pool;
    const svc = new RadicacionVirtualService(dummyPool);

    // 3a. Ciudadano con cuenta activa registrada -> VERIFICACION_IDENTIDAD_REQUERIDA (409) sin filtrar datos
    const mockClientCuentaActiva = {
      query: vi
        .fn()
        .mockResolvedValueOnce({ rows: [] }) // INSERT ON CONFLICT DO NOTHING
        .mockResolvedValueOnce({
          rows: [{ id_persona: 'p-1', nombre_completo: 'CARLOS SECRETO PEREZ', tiene_cuenta_activa: true }],
        }),
    } as unknown as PoolClient;

    await expect(
      svc.resolverPersonaDeclarada(mockClientCuentaActiva, {
        tipoDocumento: 'DNI',
        numeroDocumento: '70112233',
        nombres: 'Carlos',
        apellidos: 'Perez',
        nombreSolicitante: 'Carlos Perez',
        correo: 'otro@example.com',
        telefono: '961000001',
      }),
    ).rejects.toMatchObject({
      status: 409,
      code: 'VERIFICACION_IDENTIDAD_REQUERIDA',
      message: 'Necesitamos verificar tus datos',
    });

    // Asegurar que el mensaje de error NO filtra el nombre real guardado
    try {
      await svc.resolverPersonaDeclarada(
        {
          query: vi
            .fn()
            .mockResolvedValueOnce({ rows: [] })
            .mockResolvedValueOnce({
              rows: [{ id_persona: 'p-1', nombre_completo: 'NOMBRE RESERVADO TERCERO', tiene_cuenta_activa: false }],
            }),
        } as unknown as PoolClient,
        {
          tipoDocumento: 'DNI',
          numeroDocumento: '70112233',
          nombres: 'Persona',
          apellidos: 'Distinta',
          nombreSolicitante: 'Persona Distinta',
          correo: 'persona@example.com',
          telefono: '961000002',
        },
      );
      expect.unreachable();
    } catch (err: any) {
      expect(err.code).toBe('VERIFICACION_IDENTIDAD_REQUERIDA');
      expect(String(err.detail)).not.toContain('NOMBRE RESERVADO TERCERO');
    }

    // 3b. Ciudadano externo recurrente sin cuenta activa (con variación de tildes/mayúsculas) -> permitido
    const mockClientSinCuenta = {
      query: vi
        .fn()
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({
          rows: [{ id_persona: 'p-ext-2', nombre_completo: 'María José Ríos Vela', tiene_cuenta_activa: false }],
        }),
    } as unknown as PoolClient;

    const idResuelto = await svc.resolverPersonaDeclarada(mockClientSinCuenta, {
      tipoDocumento: 'DNI',
      numeroDocumento: '72334455',
      nombres: 'MARIA JOSE',
      apellidos: 'RIOS VELA',
      nombreSolicitante: 'MARIA JOSE RIOS VELA',
      correo: 'correo.compartido@example.com',
      telefono: '961000003',
    });
    expect(idResuelto).toBe('p-ext-2');
  });

  it('4. Migración 63 es estrictamente aditiva con incidencia_identidad y clave única permanente de correo', () => {
    const sqlPath = path.resolve(
      process.cwd(),
      'migraciones/63_sigd_auth_incidencia_identidad_y_correo_permanente.sql',
    );
    const sql = fs.readFileSync(sqlPath, 'utf8');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS sigd_auth.incidencia_identidad');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS sigd_tra.notificacion_correo_evento_maestro');
    expect(sql).toContain('clave_evento_unica VARCHAR(160) PRIMARY KEY');
    expect(sql).not.toMatch(/DROP\s+TABLE|TRUNCATE/i);
  });

  it('5. Los 72 procedimientos TUPA tienen configuración individual diferenciando requerimientos y anexos sin FUT manual ni comprobante', () => {
    expect(CATALOGO_DOCUMENTAL_TUPA_2026.length).toBe(72);

    const categoriasVistas = new Set<string>();
    for (const proc of CATALOGO_DOCUMENTAL_TUPA_2026) {
      const activos = [...proc.requisitos, ...proc.anexos].filter(
        (r) => r.codigo !== 'FUT' && !r.codigo.endsWith('-FUT') && r.codigo !== 'COMPROBANTE_PAGO',
      );
      const res = construirRequerimientosYAnexosProcedimiento({
        codigo: proc.codigoInterno,
        denominacion: proc.nombre,
        condicionFinanciera: 'SUJETO_PAGO',
        importeTarifa: '10.00',
        requisitosDocumentalesActivos: activos.map((r) => ({
          id: r.id,
          codigo: r.codigo,
          nombre: r.nombre,
          descripcion: r.descripcion,
          obligatorio: r.obligatorio,
          clasificacion: r.clasificacion,
          formatosAdmitidos: r.formatosAdmitidos,
        })),
      });
      categoriasVistas.add(res.categoria);
      expect(res.requerimientosProcedimiento.length).toBeGreaterThan(0);
      for (const anx of res.anexosProcedimiento) {
        expect(anx.codigo).not.toBe('FUT');
        expect(anx.codigo).not.toBe('COMPROBANTE_PAGO');
      }
    }

    expect(categoriasVistas.has('ACADEMICO_ADMINISTRATIVO')).toBe(true);
    expect(categoriasVistas.has('VENTA_SERVICIO_PRODUCTIVO')).toBe(true);
    expect(categoriasVistas.has('ALQUILER')).toBe(true);
    expect(categoriasVistas.has('CENTRO_IDIOMAS')).toBe(true);
  });
});
