import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ConsultaPublicaPage, {
  InsigniaEstadoTramite,
  LineaTiempoExpediente,
  type DtoConsultaPublica,
} from "./ConsultaPublicaPage";

vi.mock("../../api/client", () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

import { apiClient } from "../../api/client";

describe("LineaTiempoExpediente y ConsultaPublicaPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("ordena cronológicamente los eventos en la lista ordenada (<ol>): envío, radicación y proveídos", () => {
    // Proveídos en orden inverso para verificar que el componente los ordene cronológicamente
    const proveidos = [
      {
        numero: "002-2026",
        fechaEmision: "2026-03-26",
        resumen: "Emisión de informe final de procedencia",
      },
      {
        numero: "001-2026",
        fechaEmision: "2026-03-25",
        resumen: "Derivación a coordinación académica",
      },
    ];

    const { container } = render(
      <LineaTiempoExpediente
        fechaEnvioReal="2026-03-24T08:15:00.000Z"
        fechaRadicacionLegal="2026-03-24T09:30:00.000Z"
        proveidos={proveidos}
      />,
    );

    const ol = screen.getByRole("list");
    expect(ol).toBeInTheDocument();
    expect(ol.tagName.toLowerCase()).toBe("ol");

    const items = container.querySelectorAll("ol > li");
    expect(items).toHaveLength(4);

    // 1. Envío (24 de marzo 08:15)
    expect(items[0]).toHaveTextContent(/envío/i);
    // 2. Radicación Legal (24 de marzo 09:30)
    expect(items[1]).toHaveTextContent(/radicación legal/i);
    // 3. Proveído 001-2026 (25 de marzo)
    expect(items[2]).toHaveTextContent(/proveído 001-2026/i);
    expect(items[2]).toHaveTextContent(/coordinación académica/i);
    // 4. Proveído 002-2026 (26 de marzo)
    expect(items[3]).toHaveTextContent(/proveído 002-2026/i);
    expect(items[3]).toHaveTextContent(/informe final/i);
  });

  it("omite pasos que no cuentan con fecha registrada (fecha faltante omitida sin inventar datos)", () => {
    const proveidos = [
      {
        numero: "001-2026",
        fechaEmision: "2026-03-25",
        resumen: "Pase a Dirección",
      },
      {
        numero: "002-2026",
        fechaEmision: "", // Fecha vacía: debe ser omitido
        resumen: "Borrador de proveído sin emisión formal",
      },
    ];

    const { container } = render(
      <LineaTiempoExpediente
        fechaEnvioReal="2026-03-24T08:00:00.000Z"
        fechaRadicacionLegal={null} // Fecha faltante: debe ser omitido
        proveidos={proveidos}
      />,
    );

    const items = container.querySelectorAll("ol > li");
    expect(items).toHaveLength(2);

    // Envío y Proveído 001 deben existir
    expect(screen.getByText(/envío/i)).toBeInTheDocument();
    expect(screen.getByText(/proveído 001-2026/i)).toBeInTheDocument();

    // Radicación legal y Proveído 002 omitidos
    expect(screen.queryByText(/radicación legal/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/proveído 002-2026/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/borrador de proveído sin emisión/i)).not.toBeInTheDocument();
  });

  it("muestra la insignia del estado actual con color y texto explícito (no solo color)", () => {
    const { rerender } = render(<InsigniaEstadoTramite estado="REGISTRADO" />);

    const badge = screen.getByRole("status");
    expect(badge).toBeInTheDocument();
    expect(badge).toHaveTextContent("REGISTRADO");
    expect(badge).toHaveClass("text-blue-900", "bg-blue-100");

    // Probar otro estado normativo
    rerender(<InsigniaEstadoTramite estado="OBSERVADO" />);
    expect(screen.getByRole("status")).toHaveTextContent("OBSERVADO");
    expect(screen.getByRole("status")).toHaveClass("text-amber-900", "bg-amber-100");

    // Probar estado en trámite
    rerender(<InsigniaEstadoTramite estado="EN_TRAMITE" />);
    expect(screen.getByRole("status")).toHaveTextContent("EN_TRAMITE");
    expect(screen.getByRole("status")).toHaveClass("text-indigo-900", "bg-indigo-100");
  });

  it("ConsultaPublicaPage integra el estado visible y la línea de tiempo cronológica al consultar un CUT", async () => {
    const mockExpediente: DtoConsultaPublica = {
      cut: "EXP-2026-000104",
      anioFiscal: 2026,
      estadoTramite: "REGISTRADO",
      tipoTramite: "Certificado Modular",
      unidadOrganica: null,
      asunto: "Solicitud de Certificación",
      fechaEnvioReal: "2026-03-24T08:00:00.000Z",
      fechaRadicacionLegal: "2026-03-24T09:00:00.000Z",
      fueraDeHorario: false,
      canalRecepcion: "MESA_PARTES_VIRTUAL",
      totalFolios: 8,
      administrado: {
        documentoEnmascarado: "45***123",
        nombreEnmascarado: "J*** P*** S***",
      },
      documentos: [
        {
          nombreArchivo: "solicitud_firmada.pdf",
          contentType: "application/pdf",
          hashSha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
        },
      ],
      proveidos: [
        {
          numero: "001-2026-DIR",
          fechaEmision: "2026-03-25",
          resumen: "Pase a Dirección Académica",
        },
      ],
      mensajeLegal: "Información pública pursuant a la Ley N° 29733.",
    };

    vi.mocked(apiClient.get).mockResolvedValue({ data: mockExpediente });

    render(
      <MemoryRouter initialEntries={["/consulta/EXP-2026-000104"]}>
        <Routes>
          <Route path="/consulta/:cut" element={<ConsultaPublicaPage />} />
        </Routes>
      </MemoryRouter>,
    );

    // Esperar a que cargue la información del expediente
    await waitFor(() => {
      expect(screen.getByText("EXP-2026-000104")).toBeInTheDocument();
    });

    // Insignia de estado visible con texto
    const statusBadge = screen.getByRole("status");
    expect(statusBadge).toHaveTextContent("REGISTRADO");
    expect(statusBadge).toHaveClass("text-blue-900");

    // Folios mostrados
    expect(screen.getByText("8")).toBeInTheDocument();

    // Documento adjunto
    expect(screen.getByText("solicitud_firmada.pdf")).toBeInTheDocument();

    // Lista ordenada (<ol>) de la línea de tiempo
    const timelineList = screen.getByRole("list", {
      name: /línea de tiempo del expediente/i,
    });
    expect(timelineList.tagName.toLowerCase()).toBe("ol");

    // Pasos cronológicos dentro de la línea de tiempo
    expect(within(timelineList).getByText(/envío del trámite/i)).toBeInTheDocument();
    expect(within(timelineList).getByText(/radicación legal/i)).toBeInTheDocument();
    expect(within(timelineList).getByText(/proveído 001-2026-DIR/i)).toBeInTheDocument();
  });

  it('muestra fecha de envío y radicación legal en hora de Lima (día/mes/año hora:minuto), nunca el texto ISO', async () => {
    const mock: DtoConsultaPublica = {
      cut: 'EXP-2026-000201',
      anioFiscal: 2026,
      estadoTramite: 'REGISTRADO',
      tipoTramite: 'Certificado Modular',
      unidadOrganica: null,
      asunto: 'Solicitud',
      fechaEnvioReal: '2026-03-24T08:00:00.000Z',
      fechaRadicacionLegal: '2026-03-24T09:00:00.000Z',
      fueraDeHorario: false,
      canalRecepcion: 'PRESENCIAL',
      totalFolios: 1,
      administrado: {
        documentoEnmascarado: '45***123',
        nombreEnmascarado: 'J*** P***',
      },
      documentos: [],
      proveidos: [],
      mensajeLegal: 'Información pública.',
    };
    vi.mocked(apiClient.get).mockResolvedValue({ data: mock });
    render(
      <MemoryRouter initialEntries={['/consulta/EXP-2026-000201']}>
        <Routes>
          <Route path="/consulta/:cut" element={<ConsultaPublicaPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getByText('EXP-2026-000201')).toBeInTheDocument());
    // Nunca se muestra el texto ISO crudo
    expect(screen.queryByText('2026-03-24T08:00:00.000Z')).not.toBeInTheDocument();
    expect(screen.queryByText('2026-03-24T09:00:00.000Z')).not.toBeInTheDocument();
    // Se muestra formato corto con día, mes, año y hora:minutos
    expect(screen.getAllByText(/\d{2}\/\d{2}\/\d{4}/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/\d{2}:\d{2}/).length).toBeGreaterThanOrEqual(1);
  });

  it('muestra "Mesa de Partes Virtual" cuando canalRecepcion es MESA_VIRTUAL', async () => {
    const mock: DtoConsultaPublica = {
      cut: 'EXP-2026-000202',
      anioFiscal: 2026,
      estadoTramite: 'REGISTRADO',
      tipoTramite: 'Certificado Modular',
      unidadOrganica: null,
      asunto: 'Solicitud',
      fechaEnvioReal: '2026-03-24T08:00:00.000Z',
      fechaRadicacionLegal: '2026-03-24T09:00:00.000Z',
      fueraDeHorario: false,
      canalRecepcion: 'MESA_VIRTUAL',
      totalFolios: 1,
      administrado: {
        documentoEnmascarado: '45***123',
        nombreEnmascarado: 'J*** P***',
      },
      documentos: [],
      proveidos: [],
      mensajeLegal: 'Información pública.',
    };
    vi.mocked(apiClient.get).mockResolvedValue({ data: mock });
    render(
      <MemoryRouter initialEntries={['/consulta/EXP-2026-000202']}>
        <Routes>
          <Route path="/consulta/:cut" element={<ConsultaPublicaPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getByText('EXP-2026-000202')).toBeInTheDocument());
    expect(screen.getByText('Mesa de Partes Virtual')).toBeInTheDocument();
  });

  it('muestra la línea de unidad responsable cuando unidadOrganica no es null', async () => {
    const mockConUnidad: DtoConsultaPublica = {
      cut: 'EXP-2026-000203',
      anioFiscal: 2026,
      estadoTramite: 'REGISTRADO',
      tipoTramite: 'Certificado Modular',
      unidadOrganica: 'Dirección General',
      asunto: 'Solicitud',
      fechaEnvioReal: '2026-03-24T08:00:00.000Z',
      fechaRadicacionLegal: '2026-03-24T09:00:00.000Z',
      fueraDeHorario: false,
      canalRecepcion: 'PRESENCIAL',
      totalFolios: 1,
      administrado: {
        documentoEnmascarado: '45***123',
        nombreEnmascarado: 'J*** P***',
      },
      documentos: [],
      proveidos: [],
      mensajeLegal: 'Información pública.',
    };
    vi.mocked(apiClient.get).mockResolvedValue({ data: mockConUnidad });
    render(
      <MemoryRouter initialEntries={['/consulta/EXP-2026-000203']}>
        <Routes>
          <Route path="/consulta/:cut" element={<ConsultaPublicaPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getByText('EXP-2026-000203')).toBeInTheDocument());
    expect(screen.getByText('Unidad responsable (según catálogo)')).toBeInTheDocument();
    expect(screen.getByText('Dirección General')).toBeInTheDocument();
  });

  it('no muestra la línea de unidad responsable cuando unidadOrganica es null', async () => {
    const mockSinUnidad: DtoConsultaPublica = {
      cut: 'EXP-2026-000204',
      anioFiscal: 2026,
      estadoTramite: 'REGISTRADO',
      tipoTramite: 'Certificado Modular',
      unidadOrganica: null,
      asunto: 'Solicitud',
      fechaEnvioReal: '2026-03-24T08:00:00.000Z',
      fechaRadicacionLegal: '2026-03-24T09:00:00.000Z',
      fueraDeHorario: false,
      canalRecepcion: 'PRESENCIAL',
      totalFolios: 1,
      administrado: {
        documentoEnmascarado: '45***123',
        nombreEnmascarado: 'J*** P***',
      },
      documentos: [],
      proveidos: [],
      mensajeLegal: 'Información pública.',
    };
    vi.mocked(apiClient.get).mockResolvedValue({ data: mockSinUnidad });
    render(
      <MemoryRouter initialEntries={['/consulta/EXP-2026-000204']}>
        <Routes>
          <Route path="/consulta/:cut" element={<ConsultaPublicaPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getByText('EXP-2026-000204')).toBeInTheDocument());
    expect(screen.queryByText('Unidad responsable (según catálogo)')).not.toBeInTheDocument();
  });

  it('muestra aviso de fuera de horario cuando fueraDeHorario es true', async () => {
    const mock: DtoConsultaPublica = {
      cut: 'EXP-2026-000205',
      anioFiscal: 2026,
      estadoTramite: 'REGISTRADO',
      tipoTramite: 'Certificado Modular',
      unidadOrganica: null,
      asunto: 'Solicitud',
      fechaEnvioReal: '2026-03-24T17:00:00.000Z',
      fechaRadicacionLegal: '2026-03-24T09:00:00.000Z',
      fueraDeHorario: true,
      canalRecepcion: 'MESA_VIRTUAL',
      totalFolios: 1,
      administrado: {
        documentoEnmascarado: '45***123',
        nombreEnmascarado: 'J*** P***',
      },
      documentos: [],
      proveidos: [],
      mensajeLegal: 'Información pública.',
    };
    vi.mocked(apiClient.get).mockResolvedValue({ data: mock });
    render(
      <MemoryRouter initialEntries={['/consulta/EXP-2026-000205']}>
        <Routes>
          <Route path="/consulta/:cut" element={<ConsultaPublicaPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getByText('EXP-2026-000205')).toBeInTheDocument());
    expect(screen.getByText(/16:30/)).toBeInTheDocument();
    expect(screen.getByText(/siguiente día hábil/)).toBeInTheDocument();
  });

  it('muestra medios de pago activos y permite registrar comprobante en línea pasando a En verificación', async () => {
    const mockConPago: DtoConsultaPublica = {
      cut: 'EXP-2026-000301',
      anioFiscal: 2026,
      estadoTramite: 'RECEPCIONADO',
      tipoTramite: 'Constancia de egresado',
      unidadOrganica: 'Mesa de Partes',
      asunto: 'Solicito constancia de egresado',
      fechaEnvioReal: '2026-11-30T16:00:00.000Z',
      fechaRadicacionLegal: '2026-11-30T16:00:00.000Z',
      fueraDeHorario: false,
      canalRecepcion: 'MESA_VIRTUAL',
      totalFolios: 0,
      administrado: {
        documentoEnmascarado: '90***543',
        nombreEnmascarado: 'M***** A*****',
      },
      documentos: [],
      proveidos: [],
      pago: {
        codigoOrden: 'ORD-2026-000001',
        estado: 'PENDIENTE_PAGO',
        monto: 5,
        moneda: 'PEN',
        requierePago: true,
        medioPagoNombre: null,
        validadoEn: null,
        motivoObservacion: null,
        mediosPagoActivos: [
          {
            medioPagoId: 'mp-1',
            codigo: 'YAPE',
            nombre: 'Yape Institucional',
            activo: true,
            beneficiario: 'IESTP Suiza',
            entidadFinanciera: 'Yape (BCP)',
            numeroCuentaODestino: '999888777',
            instrucciones: 'Indique su CUT en el mensaje.',
            requiereNumeroOperacion: true,
            ordenVisual: 1,
            actualizadoEn: '2026-11-30T16:00:00.000Z',
          },
        ],
      },
      mensajeLegal: 'Información pública.',
    };

    vi.mocked(apiClient.get).mockResolvedValue({ data: mockConPago });
    vi.mocked(apiClient.post).mockResolvedValue({
      data: {
        pago: {
          ...mockConPago.pago!,
          estado: 'EN_VERIFICACION',
          medioPagoCodigo: 'YAPE',
          medioPagoNombre: 'Yape Institucional',
          numeroComprobante: 'OP-778899',
          montoPagado: 5,
          mediosPagoActivos: [],
        },
      },
    });

    render(
      <MemoryRouter initialEntries={['/consulta/EXP-2026-000301']}>
        <Routes>
          <Route path="/consulta/:cut" element={<ConsultaPublicaPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByText(/ORD-2026-000001/)).toBeInTheDocument());
    expect(screen.getByText(/Yape Institucional \(YAPE\)/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Número de operación o recibo'), {
      target: { value: 'OP-778899' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar comprobante para verificación' }));

    await waitFor(() => {
      expect(apiClient.post).toHaveBeenCalledWith(
        '/api/v1/tesoreria/consulta/EXP-2026-000301/comprobante',
        {
          medioPagoCodigo: 'YAPE',
          numeroComprobante: 'OP-778899',
          montoPagado: 5,
        },
      );
    });

    expect(await screen.findByText('En verificación')).toBeInTheDocument();
    expect(screen.getByText('OP-778899')).toBeInTheDocument();
  });
});
