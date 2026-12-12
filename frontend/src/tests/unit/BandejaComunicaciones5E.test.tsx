import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BandejaComunicacionesPanel } from '../../components/docucore/BandejaComunicacionesPanel';
import { apiClient } from '../../api/client';

vi.mock('../../api/client', () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
    delete: vi.fn(),
  },
}));

describe('IMP-05 Etapa 5E — Respuestas, información complementaria, derivaciones y relaciones en UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('muestra Responder/Solicitar info/Derivar solo a PRINCIPAL, oculta a COPIA y permite derivar a área autorizada', async () => {
    const onAbrirContinuidadEditor = vi.fn();

    vi.mocked(apiClient.get).mockImplementation(async (url: string) => {
      if (url === '/api/v1/docucore/comunicaciones/recibidos') {
        return {
          data: {
            recibidos: [
              {
                entregaId: 'ent-principal',
                comunicacionId: 'com-1',
                documentoId: 'doc-1',
                versionDocumento: 1,
                tipoCodigo: 'REQUERIMIENTO_MATERIALES',
                tipoNombre: 'Requerimiento de materiales',
                numeroOficial: null,
                asunto: 'Solicitud de 2 bidones de agua para COORD_DSI',
                cutReferencia: null,
                areaEmisoraCodigo: 'COORD_DSI',
                areaEmisoraNombre: 'Coordinación DSI',
                enviadoPorNombre: 'DEMO Secretaria DSI',
                enviadoPorCargo: 'Secretaria de Apoyo',
                enviadoEn: '2026-11-30T10:00:00Z',
                areaDestinoCodigo: 'ABAST',
                areaDestinoNombre: 'Abastecimiento',
                usuarioDestinoNombre: null,
                esEnvioNominado: false,
                rolDestinatario: 'PRINCIPAL',
                finalidad: 'PARA_ATENCION',
                finalidadEtiqueta: 'Para atención',
                estadoDestinatario: 'RECEPCION_CONFIRMADA',
                estadoDestinatarioEtiqueta: 'Recepción confirmada',
                estadoComunicacion: 'EN_CURSO',
                estadoComunicacionEtiqueta: 'En curso',
                pendienteLectura: false,
                leido: true,
                pendienteConfirmacionRecepcion: false,
                recepcionConfirmada: true,
                pendienteAtencion: true,
                fechaLimite: null,
                leidoEn: '2026-11-30T10:01:00Z',
                leidoPorNombre: 'DEMO Responsable Abastecimiento',
                recibidoEn: '2026-11-30T10:02:00Z',
                recibidoPorNombre: 'DEMO Responsable Abastecimiento',
                recibidoPorCargo: 'Responsable de Abastecimiento',
                versionConcurrencia: 2,
                cantidadAdjuntos: 0,
                cantidadItems: 1,
                tienePdfDisponible: true,
                esDemostracionAcademica: true,
                emisionOficial: false,
                tipoRespaldoEmision: 'CONFIRMACION_AUTENTICADA',
                observacionEnvio: null,
                accionesPermitidas: {
                  verDetalle: true,
                  marcarLeido: false,
                  confirmarRecepcion: false,
                  descargarPdf: true,
                  verAdjuntos: false,
                  iniciarAtencion: true,
                  responder: true,
                  solicitarInfoComplementaria: true,
                  derivar: true,
                },
              },
              {
                entregaId: 'ent-copia',
                comunicacionId: 'com-2',
                documentoId: 'doc-2',
                versionDocumento: 1,
                tipoCodigo: 'MEMORANDUM',
                tipoNombre: 'Memorando',
                numeroOficial: null,
                asunto: 'Memorando informativo en copia',
                cutReferencia: null,
                areaEmisoraCodigo: 'UA',
                areaEmisoraNombre: 'Unidad Académica',
                enviadoPorNombre: 'DEMO Jefe UA',
                enviadoPorCargo: 'Jefe UA',
                enviadoEn: '2026-11-30T09:00:00Z',
                areaDestinoCodigo: 'ABAST',
                areaDestinoNombre: 'Abastecimiento',
                usuarioDestinoNombre: null,
                esEnvioNominado: false,
                rolDestinatario: 'COPIA',
                finalidad: 'PARA_CONOCIMIENTO',
                finalidadEtiqueta: 'Para conocimiento',
                estadoDestinatario: 'RECEPCION_CONFIRMADA',
                estadoDestinatarioEtiqueta: 'Recepción confirmada',
                estadoComunicacion: 'EN_CURSO',
                estadoComunicacionEtiqueta: 'En curso',
                pendienteLectura: false,
                leido: true,
                pendienteConfirmacionRecepcion: false,
                recepcionConfirmada: true,
                pendienteAtencion: false,
                fechaLimite: null,
                leidoEn: null,
                leidoPorNombre: null,
                recibidoEn: '2026-11-30T09:05:00Z',
                recibidoPorNombre: 'DEMO Responsable Abastecimiento',
                recibidoPorCargo: 'Responsable de Abastecimiento',
                versionConcurrencia: 2,
                cantidadAdjuntos: 0,
                cantidadItems: 0,
                tienePdfDisponible: true,
                esDemostracionAcademica: true,
                emisionOficial: false,
                tipoRespaldoEmision: 'CONFIRMACION_AUTENTICADA',
                observacionEnvio: null,
                accionesPermitidas: {
                  verDetalle: true,
                  marcarLeido: false,
                  confirmarRecepcion: false,
                  descargarPdf: true,
                  verAdjuntos: false,
                  iniciarAtencion: false,
                  responder: false,
                  solicitarInfoComplementaria: false,
                  derivar: false,
                },
              },
            ],
            contadores: {
              total: 2,
              pendienteLectura: 0,
              leidosPendienteConfirmar: 0,
              pendienteConfirmacion: 0,
              recepcionConfirmada: 2,
              pendienteAtencion: 1,
              enCopiaInformativa: 1,
            },
            paginacion: { total: 2, totalPaginas: 1 },
          },
        } as never;
      }

      if (url === '/api/v1/docucore/destinatarios-disponibles') {
        return {
          data: {
            dependencias: [
              { areaId: 'area-adm', codigo: 'ADM', nombre: 'Unidad Administrativa', esVacante: false, personalActivoCount: 1 },
              { areaId: 'area-vac', codigo: 'VAC', nombre: 'Oficina Vacante', esVacante: true, personalActivoCount: 0 },
            ],
            personalOperativo: [
              { usuarioId: 'u-adm', nombre: 'DEMO Jefe ADM', cargoNombre: 'Jefe ADM', areaId: 'area-adm' },
            ],
          },
        } as never;
      }

      if (url === '/api/v1/docucore/comunicaciones/com-1/detalle') {
        return {
          data: {
            comunicacionId: 'com-1',
            documentoId: 'doc-1',
            versionDocumento: 1,
            tipoNombre: 'Requerimiento de materiales',
            numeroOficial: null,
            fechaDocumento: '2026-11-30',
            asunto: 'Solicitud de 2 bidones de agua para COORD_DSI',
            referencia: null,
            cutReferencia: null,
            cuerpoHtml: '<p>Cuerpo</p>',
            conclusionesHtml: null,
            areaEmisoraCodigo: 'COORD_DSI',
            areaEmisoraNombre: 'Coordinación DSI',
            enviadoPorNombre: 'DEMO Secretaria DSI',
            enviadoPorCargo: 'Secretaria de Apoyo',
            enviadoEn: '2026-11-30T10:00:00Z',
            estadoComunicacionEtiqueta: 'En curso',
            tipoRespaldoEmision: 'CONFIRMACION_AUTENTICADA',
            esDemostracionAcademica: true,
            emisionOficial: false,
            observacionEnvio: null,
            tienePdfDisponible: true,
            esRemitente: false,
            entregaPropia: null,
            entregas: [],
            items: [],
            adjuntos: [],
            actuaciones: [],
            relacionesDocumentales: [
              {
                relacionId: 'rel-1',
                tipoRelacion: 'RESPUESTA',
                tipoRelacionEtiqueta: 'Respuesta formal',
                observacion: null,
                direccion: 'CONTINUIDAD',
                documentoRelacionado: {
                  documentoId: 'doc-resp-1',
                  tipoCodigo: 'INFORME',
                  tipoNombre: 'Informe',
                  numeroOficial: null,
                  asunto: 'Informe de atención de bidones',
                  estado: 'APROBADO',
                  areaEmisoraCodigo: 'ABAST',
                  emisorNombre: 'DEMO Responsable Abastecimiento',
                  emisorCargo: 'Responsable de Abastecimiento',
                  fechaDocumento: '2026-11-30',
                  comunicacionId: 'com-resp-1',
                  estadoComunicacionEtiqueta: 'Enviada',
                  puedeDescargarPdf: false,
                },
                creadoEn: '2026-11-30T11:00:00Z',
              },
            ],
            solicitudesInfoComplementaria: [
              {
                actuacionId: 'sol-1',
                entregaId: 'ent-principal',
                estado: 'PENDIENTE',
                actorNombre: 'DEMO Responsable Abastecimiento',
                actorCargo: 'Responsable de Abastecimiento',
                detalle: 'Confirmar ubicación exacta de entrega.',
                creadoEn: '2026-11-30T10:15:00Z',
                respuestaDetalle: null,
                respuestaActorNombre: null,
                respuestaFecha: null,
              },
            ],
            derivaciones: [],
            accionesPermitidas: {
              iniciarAtencion: false,
              responder: true,
              solicitarInfoComplementaria: true,
              responderInfoComplementaria: false,
              derivar: true,
            },
          },
        } as never;
      }

      return { data: {} } as never;
    });

    vi.mocked(apiClient.post).mockResolvedValue({
      data: { areaDestinoNombre: 'Unidad Administrativa', areaDestinoCodigo: 'ADM' },
    } as never);

    render(
      <BandejaComunicacionesPanel
        modo="RECIBIDOS"
        plantillas={[{ codigo: 'REQUERIMIENTO_MATERIALES', nombre: 'Requerimiento de materiales' }]}
        onAbrirContinuidadEditor={onAbrirContinuidadEditor}
      />,
    );

    await waitFor(() => expect(screen.getByText(/Solicitud de 2 bidones de agua/i)).toBeInTheDocument());

    // Solo hay 1 botón Responder / Derivar / Solicitar info (el de la fila PRINCIPAL, nunca COPIA)
    expect(screen.getAllByRole('button', { name: 'Responder' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Derivar' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Solicitar info complementaria' })).toHaveLength(1);

    // Probar Responder -> abre editor pre-vinculado
    fireEvent.click(screen.getByRole('button', { name: 'Responder' }));
    expect(onAbrirContinuidadEditor).toHaveBeenCalledWith(
      '/documentos/editor?origenComunicacionId=com-1&tipoRelacion=RESPUESTA&returnTo=%2Fdocumentos&entregaOrigenId=ent-principal',
    );

    // Probar Derivar -> carga áreas, bloquea vacante y envía derivación
    fireEvent.click(screen.getByRole('button', { name: 'Derivar' }));
    await waitFor(() => expect(screen.getByRole('dialog', { name: /Derivar comunicación institucional/i })).toBeInTheDocument());

    const selectArea = screen.getByLabelText(/Dependencia destino competente/i) as HTMLSelectElement;
    await waitFor(() => expect(screen.getByRole('option', { name: /Unidad Administrativa \(ADM\)/i })).toBeInTheDocument());
    const optVacante = screen.getByRole('option', { name: /Oficina Vacante \(VAC\)/i }) as HTMLOptionElement;
    expect(optVacante.disabled).toBe(true);

    fireEvent.change(selectArea, { target: { value: 'area-adm' } });
    fireEvent.change(screen.getByLabelText(/Motivo sustentado de la derivación/i), {
      target: { value: 'Requiere autorización presupuestal de Unidad Administrativa.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Derivar comunicación' }));

    await waitFor(() =>
      expect(apiClient.post).toHaveBeenCalledWith(
        '/api/v1/docucore/comunicaciones/entregas/ent-principal/derivar',
        expect.objectContaining({
          areaDestinoId: 'area-adm',
          motivo: 'Requiere autorización presupuestal de Unidad Administrativa.',
        }),
      ),
    );

    // Abrir detalle y comprobar relaciones + aviso de acceso restringido por documento
    fireEvent.click(screen.getAllByRole('button', { name: /Ver detalle/i })[0]);
    await waitFor(() => expect(screen.getByText(/Documentos relacionados y continuidad/i)).toBeInTheDocument());
    expect(screen.getByText(/Informe de atención de bidones/i)).toBeInTheDocument();
    expect(screen.getByText(/Acceso al documento restringido a sus participantes/i)).toBeInTheDocument();
    expect(screen.getByText(/Confirmar ubicación exacta de entrega\./i)).toBeInTheDocument();
  });
});
