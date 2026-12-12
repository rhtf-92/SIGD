import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import ExpedienteTimeline from '../../components/expedientes/ExpedienteTimeline';
import type { ActuacionRutaDoc, ResumenTrazabilidadExpediente } from '../../types/trazabilidadExpediente';

describe('Bloque D — ExpedienteTimeline visibilidad de custodia, pago y faltantes', () => {
  it('muestra resumen completo, distingue movimiento económico vs custodia y usa "No registrado" ante datos faltantes', () => {
    const resumen: ResumenTrazabilidadExpediente = {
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
    };

    const actuaciones: ActuacionRutaDoc[] = [
      {
        movimientoId: 'm-pago',
        secuencia: '1',
        fechaHora: '2026-11-24T22:30:00.000Z',
        estadoAnterior: 'PENDIENTE_PAGO',
        evento: 'PAGO_CONFIRMADO',
        estadoNuevo: 'REGISTRADO',
        usuarioOperadorId: 'tes-1',
        usuarioOperadorNombre: 'Carlos Cajero',
        areaAnteriorId: null,
        areaDestinoId: null,
        remitente: 'Tesorería (caja de recaudo)',
        destinatario: 'Habilitación económica del trámite (sin traslado de custodia física)',
        proveido: 'Recibo N.º 32',
        datosAsociados: { numeroRecibo: '32' },
        duracionMs: 900_000,
        duracionMinutos: 15,
        tipoActuacion: 'FINANCIERO',
        origen: 'TESORERIA',
        unidadOrganica: 'Unidad de Tesorería',
        rol: null,
        categoriaMovimiento: 'MOVIMIENTO_ECONOMICO',
        trasladaCustodia: false,
        areaOrigenVisible: 'Tesorería (caja de recaudo)',
        areaDestinoVisible: 'Habilitación económica del trámite (sin traslado de custodia física)',
        responsableVisible: 'Carlos Cajero',
        fechaRecepcion: null,
        estadoRecepcion: 'NO_APLICA',
        documentoSustento: 'Recibo N.º 32',
      },
      {
        movimientoId: 'm-der',
        secuencia: '2',
        fechaHora: '2026-11-24T22:45:00.000Z',
        estadoAnterior: 'EN_CALIFICACION',
        evento: 'DERIVACION',
        estadoNuevo: 'DERIVADO',
        usuarioOperadorId: 'mp-1',
        usuarioOperadorNombre: 'Mesa Operador',
        areaAnteriorId: 'mp',
        areaDestinoId: 'sec',
        remitente: null,
        destinatario: 'Secretaría Académica',
        proveido: 'Pase académico',
        datosAsociados: {},
        duracionMs: null,
        duracionMinutos: null,
        tipoActuacion: 'NORMAL',
        origen: 'RUTADOC',
        unidadOrganica: 'Secretaría Académica',
        rol: 'MESA_PARTES',
        categoriaMovimiento: 'TRANSFERENCIA_CUSTODIA',
        trasladaCustodia: true,
        areaOrigenVisible: 'No registrado',
        areaDestinoVisible: 'Secretaría Académica',
        responsableVisible: 'Mesa Operador',
        fechaRecepcion: null,
        estadoRecepcion: 'DERIVADO_PENDIENTE_RECEPCION',
        documentoSustento: 'No registrado',
      },
    ];

    render(<ExpedienteTimeline eventos={actuaciones} resumen={resumen} />);

    expect(screen.getByText('EXP-2026-000239')).toBeInTheDocument();
    expect(screen.getAllByText(/Secretaría Académica/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Movimiento económico \(sin traslado físico a Tesorería\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Transferencia de custodia/i)).toBeInTheDocument();
    expect(screen.getByText(/DERIVADO · Pendiente de recepción/i)).toBeInTheDocument();
    expect(screen.getAllByText('No registrado').length).toBeGreaterThanOrEqual(2);
  });
});
