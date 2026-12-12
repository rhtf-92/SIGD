import { describe, expect, it, vi } from 'vitest';
import { ServicioTrazabilidadRutaDoc } from '../../../../src/domains/rutadoc/trazabilidad.service.js';
import type { RepositorioTrazabilidadRutaDoc } from '../../../../src/domains/rutadoc/trazabilidad.types.js';
import type { ActorRutaDoc } from '../../../../src/domains/rutadoc/rutadoc.types.js';

describe('Bloque D — Trazabilidad visible, custodia vs pago, DERIVADO/RECEPCIONADO y niveles de privacidad', () => {
  const crearRepo = (): RepositorioTrazabilidadRutaDoc => ({
    existeExpediente: async () => true,
    obtenerResumen: async () => ({
      expedienteId: 'exp-239',
      cut: 'EXP-2026-000239',
      procedimientoCodigo: 'SUZ26-006',
      procedimientoNombre: 'Certificado de Inglés',
      estadoDocumentario: 'OBSERVADO',
      estadoEconomico: 'PAGADO',
      detalleEstadoEconomico: 'Pago verificado en Tesorería (Recibo N.º 32). La confirmación económica no traslada custodia física a Tesorería.',
      ordenPagoCodigo: 'OP-3ACB78B4',
      reciboNumero: '32',
      reciboReferencia: 'DEMO-RC-32',
      tieneComprobante: true,
      areaActualConfirmada: 'Secretaría Académica',
      derivadoPendienteRecepcion: false,
      areaDestinoPendienteRecepcion: null,
      fechaUltimaRecepcionConfirmada: '2026-11-24T22:50:00.000Z',
    }),
    listar: async () => [
      {
        movimientoId: 'm1',
        secuencia: '1',
        fechaHora: '2026-11-24T22:00:00.000Z',
        estadoAnterior: 'INICIO',
        evento: 'RADICACION_ASIENTO_REGISTRAL',
        estadoNuevo: 'REGISTRADO',
        usuarioOperadorId: 'sol-1',
        usuarioOperadorNombre: 'Estudiante Titular',
        areaAnteriorId: null,
        areaDestinoId: 'mp',
        remitente: null,
        destinatario: 'Mesa de Partes',
        proveido: null,
        datosAsociados: {},
        tipoActuacion: 'REGISTRAL',
        origen: 'TRAMICORE',
        unidadOrganica: 'Mesa de Partes',
        rol: null,
      },
      {
        movimientoId: 'm2',
        secuencia: '2',
        fechaHora: '2026-11-24T22:30:00.000Z',
        estadoAnterior: 'PENDIENTE_PAGO',
        evento: 'PAGO_CONFIRMADO',
        estadoNuevo: 'REGISTRADO',
        usuarioOperadorId: 'tes-1',
        usuarioOperadorNombre: 'Cajero Carlos Pérez',
        areaAnteriorId: null,
        areaDestinoId: null,
        remitente: 'Tesorería (caja de recaudo)',
        destinatario: 'Habilitación económica del trámite (sin traslado de custodia física)',
        proveido: 'Recibo N.º 32',
        datosAsociados: { numeroRecibo: '32' },
        tipoActuacion: 'FINANCIERO',
        origen: 'TESORERIA',
        unidadOrganica: 'Unidad de Tesorería',
        rol: null,
      },
      {
        movimientoId: 'm3',
        secuencia: '3',
        fechaHora: '2026-11-24T22:45:00.000Z',
        estadoAnterior: 'EN_CALIFICACION',
        evento: 'DERIVACION',
        estadoNuevo: 'DERIVADO',
        usuarioOperadorId: 'mp-1',
        usuarioOperadorNombre: 'Ana Operadora Mesa',
        areaAnteriorId: 'mp',
        areaDestinoId: 'sec',
        remitente: 'Mesa de Partes',
        destinatario: 'Secretaría Académica',
        proveido: 'Pase para verificación académica',
        datosAsociados: { tipo_documento_sustento: 'PROVEIDO', numero_documento_sustento: 'PROV-001' },
        tipoActuacion: 'NORMAL',
        origen: 'RUTADOC',
        unidadOrganica: 'Secretaría Académica',
        rol: 'MESA_PARTES',
      },
      {
        movimientoId: 'm4',
        secuencia: '4',
        fechaHora: '2026-11-24T22:50:00.000Z',
        estadoAnterior: 'DERIVADO',
        evento: 'RECEPCION',
        estadoNuevo: 'RECEPCIONADO',
        usuarioOperadorId: 'sec-1',
        usuarioOperadorNombre: 'Lic. Lucía Secretaria',
        areaAnteriorId: 'sec',
        areaDestinoId: 'sec',
        remitente: 'Mesa de Partes',
        destinatario: 'Secretaría Académica',
        proveido: null,
        datosAsociados: {},
        tipoActuacion: 'NORMAL',
        origen: 'RUTADOC',
        unidadOrganica: 'Secretaría Académica',
        rol: 'SECRETARIO',
      },
    ],
  });

  it('distingue movimiento económico (sin custodia) de transferencia de custodia, DERIVADO vs RECEPCIONADO y "No registrado" ante faltantes', async () => {
    const funcionario: ActorRutaDoc = {
      id: 'sec-1',
      roles: ['SECRETARIO'],
      permisos: [{ codigo: 'EXPEDIENTE_LEER', ambito: 'AREA', areaId: 'sec' }],
      puedeVerExpediente: async () => true,
    };

    const res = await new ServicioTrazabilidadRutaDoc(crearRepo()).obtener('exp-239', funcionario);
    expect(res.resumen?.cut).toBe('EXP-2026-000239');
    expect(res.resumen?.areaActualConfirmada).toBe('Secretaría Académica');

    // Hito 1 sin remitente ni sustento -> "No registrado" sin inventar
    expect(res.actuaciones[0].areaOrigenVisible).toBe('No registrado');
    expect(res.actuaciones[0].documentoSustento).toBe('No registrado');

    // Hito 2 pago -> MOVIMIENTO_ECONOMICO y trasladaCustodia = false
    expect(res.actuaciones[1].categoriaMovimiento).toBe('MOVIMIENTO_ECONOMICO');
    expect(res.actuaciones[1].trasladaCustodia).toBe(false);
    expect(res.actuaciones[1].documentoSustento).toBe('Recibo N.º 32');

    // Hito 3 derivación seguida de recepción en m4 -> indica fecha de recepción posterior + sustento
    expect(res.actuaciones[2].categoriaMovimiento).toBe('TRANSFERENCIA_CUSTODIA');
    expect(res.actuaciones[2].trasladaCustodia).toBe(true);
    expect(res.actuaciones[2].fechaRecepcion).toBe('2026-11-24T22:50:00.000Z');
    expect(res.actuaciones[2].estadoRecepcion).toBe('RECEPCIONADO');
    expect(res.actuaciones[2].documentoSustento).toBe('PROVEIDO PROV-001');
    expect(res.actuaciones[2].responsableVisible).toBe('Ana Operadora Mesa');
  });

  it('oculta nombre individual del responsable al solicitante ciudadano/personal y marca DERIVADO pendiente si aún no fue recepcionado', async () => {
    const repoPendiente: RepositorioTrazabilidadRutaDoc = {
      existeExpediente: async () => true,
      listar: vi.fn(async () => [
        {
          movimientoId: 'm10',
          secuencia: '1',
          fechaHora: '2026-11-25T10:00:00.000Z',
          estadoAnterior: 'EN_CALIFICACION',
          evento: 'DERIVACION',
          estadoNuevo: 'DERIVADO',
          usuarioOperadorId: 'u-op',
          usuarioOperadorNombre: 'Ana Operadora Privada',
          areaAnteriorId: 'mp',
          areaDestinoId: 'dg',
          remitente: 'Mesa de Partes',
          destinatario: 'Dirección General',
          proveido: null,
          datosAsociados: {},
          tipoActuacion: 'NORMAL' as const,
          origen: 'RUTADOC',
          unidadOrganica: 'Dirección General',
          rol: null,
        },
      ]),
    };

    const ciudadano: ActorRutaDoc = {
      id: 'ciu-1',
      roles: ['CIUDADANO'],
      permisos: [],
      puedeVerExpediente: async () => true,
    };

    const res = await new ServicioTrazabilidadRutaDoc(repoPendiente).obtener('exp-pend', ciudadano);
    expect(res.actuaciones[0].estadoRecepcion).toBe('DERIVADO_PENDIENTE_RECEPCION');
    expect(res.actuaciones[0].fechaRecepcion).toBeNull();
    expect(res.actuaciones[0].responsableVisible).toBe('Dirección General');
    expect(res.actuaciones[0].usuarioOperadorNombre).not.toContain('Ana Operadora');
  });
});
