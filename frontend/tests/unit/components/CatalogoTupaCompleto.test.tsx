// @vitest-environment jsdom
import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import CatalogoTupaCompleto, { extraerTextoRequisito, extraerTextoTarifa } from "../../../src/components/administracion/CatalogoTupaCompleto";
import * as catalogoService from "../../../src/services/catalogoInstitucionalService";

vi.mock("../../../src/services/catalogoInstitucionalService");

describe("CatalogoTupaCompleto - Módulo TUPA Unificado", () => {
  const mockConceptos = [
    {
      catalogo_id: "cat-bsp-1",
      codigo: "SUIZA-BSP-01-01",
      nombre: "Módulo Bovinos de Leche - Leche fresca",
      tipo_catalogo: "BIEN_SERVICIO_PRODUCTIVO" as const,
      pagina_origen: 1,
      rubro: "Producción Agropecuaria",
      sub_rubro: "Bovinos",
      dependencia: "Área de Producción",
      autoridad: "Jefatura de Producción",
      vigente: true,
      version_publicada_id: "pub-vigente-1",
      version_publicada_numero: 1,
      version_numero: 1,
      requisitos: [{ descripcion: "Comprobante de pago en Tesorería" }],
      tarifas: [{ concepto: "Litro de leche", monto: 3.5, unidad: "litro" }],
      monto_texto: "S/. 3.50 por litro",
      base_legal: "Ley 28693",
      fuente: "SUIZA_PRODUCTIVOS",
      vigente_desde: "2026-01-01",
      vigente_hasta: null,
    },
    {
      catalogo_id: "cat-proc-1",
      codigo: "TUPA-01",
      nombre: "Certificado de estudios",
      tipo_catalogo: "PROCEDIMIENTO_ADMINISTRATIVO" as const,
      pagina_origen: 5,
      rubro: "Académico",
      sub_rubro: null,
      dependencia: "Secretaría Académica",
      autoridad: "Dirección General",
      vigente: true,
      version_publicada_id: "pub-vigente-1",
      version_publicada_numero: 1,
      version_numero: 1,
      requisitos: [{ requisito: "Solicitud en FUT" }, { descripcion: "Recibo de pago BN" }],
      tarifas: [{ monto: 11.0 }],
      monto_texto: "S/. 11.00",
      base_legal: "Ley 30512",
      fuente: "TUPA_OFICIAL",
      vigente_desde: "2026-01-01",
      vigente_hasta: null,
    },
    {
      catalogo_id: "cat-proc-2",
      codigo: "TUPA-02",
      nombre: "Convalidación de estudios",
      tipo_catalogo: "PROCEDIMIENTO_ADMINISTRATIVO" as const,
      pagina_origen: 5,
      rubro: "Académico",
      sub_rubro: null,
      dependencia: "Unidad Académica",
      autoridad: "Unidad Académica",
      vigente: true,
      version_publicada_id: "pub-vigente-1",
      version_publicada_numero: 1,
      version_numero: 1,
      requisitos: ["Certificados oficiales de estudios visados"],
      tarifas: [],
      monto_texto: "S/. 25.00",
      base_legal: null,
      fuente: "TUPA_OFICIAL",
      vigente_desde: "2026-01-01",
      vigente_hasta: null,
    },
  ];

  const mockVigente = {
    publicacion_id: "pub-vigente-1",
    denominacion: "TUPA 2026 - INSTITUTO DE EDUCACIÓN SUPERIOR TECNOLÓGICO PÚBLICO SUIZA",
    anio: 2026,
    numero_version: 1,
    fecha_publicacion: "2026-10-15T10:00:00Z",
    vigente: true,
    total_conceptos: 72,
    motivo: "Aprobación oficial formal",
    resolucion: "R.D. N.° 048-2026-IESTP-SUIZA",
    publicado_por: "usr-1",
    usuario_nombre: "Dirección General",
    usuario_responsable: "Dirección General",
    metadatos: {},
    creado_en: "2026-10-15T10:00:00Z",
  };

  const mockPublicaciones = [mockVigente];

  const mockEdicionesResp = {
    codigo_catalogo: "TUPA" as const,
    publicaciones: mockPublicaciones,
    borradores: [],
    tiene_borrador_activo: false,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(catalogoService.listarCatalogoAdministrativo).mockResolvedValue(mockConceptos);
    vi.mocked(catalogoService.obtenerPublicacionVigente).mockResolvedValue(mockVigente);
    vi.mocked(catalogoService.listarPublicacionesCatalogo).mockResolvedValue(mockPublicaciones);
    vi.mocked(catalogoService.listarEdicionesYVersiones).mockResolvedValue(mockEdicionesResp);
    vi.mocked(catalogoService.exportarCatalogoPdf).mockResolvedValue({
      blob: new Blob(["pdf"]),
      filename: "TUPA_2026.pdf",
    });
    vi.mocked(catalogoService.exportarCatalogoExcel).mockResolvedValue({
      blob: new Blob(["excel"]),
      filename: "TUPA_2026.xlsx",
    });
  });

  describe("Formateadores robustos de tarifas y requisitos", () => {
    it("extrae texto de requisitos tanto si es string como si es objeto (evita [object Object])", () => {
      expect(extraerTextoRequisito("Solicitud FUT")).toBe("Solicitud FUT");
      expect(extraerTextoRequisito({ descripcion: "Pago en ventanilla" })).toBe("Pago en ventanilla");
      expect(extraerTextoRequisito({ requisito: "Copia de DNI" })).toBe("Copia de DNI");
      expect(extraerTextoRequisito({ denominacion: "Voucher BN" })).toBe("Voucher BN");
      expect(extraerTextoRequisito(null)).toBe("");
    });

    it("extrae texto de tarifas numéricas u objetos sin corromper la salida", () => {
      expect(extraerTextoTarifa(35)).toBe("S/. 35.00");
      expect(extraerTextoTarifa({ monto: 12.5, descripcion: "Trámite regular" })).toBe("Trámite regular: S/. 12.50");
      expect(extraerTextoTarifa({ monto: 5, unidad: "kilo" })).toBe("S/. 5.00 / kilo");
      expect(extraerTextoTarifa("Gratuito")).toBe("Gratuito");
    });
  });

  describe("Renderizado y Navegación Unificada", () => {
    it("1. Renderiza la cabecera unificada con la denominación oficial del TUPA y R.D. 048-2026", async () => {
      render(<CatalogoTupaCompleto />);

      expect(
        await screen.findByText("TUPA – INSTITUTO DE EDUCACIÓN SUPERIOR TECNOLÓGICO PÚBLICO SUIZA")
      ).toBeInTheDocument();
      expect(screen.getAllByText("R.D. N.° 048-2026-IESTP-SUIZA").length).toBeGreaterThan(0);
      expect(screen.getByText("UIT: S/. 5,500.00")).toBeInTheDocument();
      expect(screen.getByText("IESTP SUIZA – PUCALLPA")).toBeInTheDocument();
    });

    it("2. Muestra en el panel lateral 'TUPA – Versiones' con la versión oficial 2026-V1 y elimina la bifurcación SUIZA-BSP", async () => {
      render(<CatalogoTupaCompleto />);

      expect(await screen.findByText("TUPA – Versiones")).toBeInTheDocument();
      expect(screen.getByText("TUPA 2026-V1")).toBeInTheDocument();
      expect(screen.getByText("Publicado (vigente)")).toBeInTheDocument();
      expect(screen.getByText("72 conceptos oficiales")).toBeInTheDocument();

      // No debe existir el modal de bloqueo ni la tarjeta separada SUIZA-BSP
      expect(screen.queryByText(/Publicación Bloqueada Institucionalmente/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/Catálogo Institucional Permanente/i)).not.toBeInTheDocument();
    });

    it("3. Muestra en la misma tabla tanto Procedimientos como Bienes y Servicios sin referencias a páginas físicas del PDF", async () => {
      render(<CatalogoTupaCompleto />);

      // Bien o servicio
      expect(await screen.findByText("Módulo Bovinos de Leche - Leche fresca")).toBeInTheDocument();
      expect(screen.getByText("SUIZA-BSP-01-01")).toBeInTheDocument();
      expect(screen.getByText("Bien o servicio")).toBeInTheDocument();

      // Procedimiento administrativo
      expect(screen.getByText("Certificado de estudios")).toBeInTheDocument();
      expect(screen.getByText("TUPA-01")).toBeInTheDocument();
      expect(screen.getAllByText("Procedimiento").length).toBe(2);

      // Limpieza de interfaz: no debe mostrar referencias a páginas físicas del PDF
      expect(screen.queryByText("Pág. 1")).not.toBeInTheDocument();
      expect(screen.queryByText("Pág. 5")).not.toBeInTheDocument();
      expect(screen.queryByText("Páginas 1 a 5")).not.toBeInTheDocument();

      // Verificación de requisitos sin [object Object]
      expect(screen.getByText("Comprobante de pago en Tesorería")).toBeInTheDocument();
      expect(screen.queryByText(/\[object Object\]/)).not.toBeInTheDocument();
    });

    it("4. Permite filtrar por Tipo de Concepto (Todos, Procedimientos, Bienes y Servicios)", async () => {
      render(<CatalogoTupaCompleto />);

      await screen.findByText("Módulo Bovinos de Leche - Leche fresca");

      // Filtrar por Procedimientos Administrativos
      const selectTipo = screen.getByLabelText("Filtro Tipo de Concepto");
      fireEvent.change(selectTipo, { target: { value: "PROCEDIMIENTO_ADMINISTRATIVO" } });

      expect(screen.getByText("Certificado de estudios")).toBeInTheDocument();
      expect(screen.getByText("Convalidación de estudios")).toBeInTheDocument();
      expect(screen.queryByText("Módulo Bovinos de Leche - Leche fresca")).not.toBeInTheDocument();

      // Filtrar por Bienes y Servicios
      fireEvent.change(selectTipo, { target: { value: "BIEN_SERVICIO_PRODUCTIVO" } });
      expect(screen.getByText("Módulo Bovinos de Leche - Leche fresca")).toBeInTheDocument();
      expect(screen.queryByText("Certificado de estudios")).not.toBeInTheDocument();
    });

    it("5. Verifica limpieza de interfaz: sin filtro ni columna de página física, pero con paginación de tabla", async () => {
      render(<CatalogoTupaCompleto />);

      await screen.findByText("Módulo Bovinos de Leche - Leche fresca");

      // No debe existir el filtro de página documental ni la columna Pág.
      expect(screen.queryByLabelText("Filtro Página Documental")).not.toBeInTheDocument();
      expect(screen.queryByRole("columnheader", { name: "Pág." })).not.toBeInTheDocument();
      expect(screen.queryByText("Páginas 1 a 5")).not.toBeInTheDocument();

      // Debe existir la paginación propia de la tabla
      expect(screen.getByLabelText("Filas por página")).toBeInTheDocument();
      expect(screen.getByText(/Mostrando 1 - 3 de 3 conceptos/i)).toBeInTheDocument();
    });

    it("6. Ejecuta la descarga de PDF y Excel institucionales unificados", async () => {
      render(<CatalogoTupaCompleto />);

      const btnPdf = await screen.findByRole("button", { name: /Descargar PDF/i });
      fireEvent.click(btnPdf);
      expect(catalogoService.exportarCatalogoPdf).toHaveBeenCalledWith("TUPA", undefined);

      const btnExcel = screen.getByRole("button", { name: /Descargar Excel/i });
      fireEvent.click(btnExcel);
      expect(catalogoService.exportarCatalogoExcel).toHaveBeenCalledWith("TUPA", undefined);
    });

    it("7. Muestra el botón verde destacado AGREGAR CONCEPTO y ofrece apertura de TUPA 2026-V2 protegiendo V1", async () => {
      render(<CatalogoTupaCompleto />);

      await screen.findByText("TUPA – Versiones");

      // Único botón visible en cabecera
      const btnsAgregar = screen.getAllByRole("button", { name: /AGREGAR CONCEPTO/i });
      expect(btnsAgregar.length).toBe(1);

      // Al pulsarlo visualizando V1 publicado sin borrador activo -> debe ofrecer crear V2
      fireEvent.click(btnsAgregar[0]);

      expect(await screen.findByText("Apertura de Versión de Trabajo: TUPA 2026-V2")).toBeInTheDocument();
      expect(screen.getByText(/TUPA 2026-V1 es una versión oficial publicada/i)).toBeInTheDocument();
      expect(screen.getByText(/Se creará el borrador de revisión/i)).toBeInTheDocument();

      // Al confirmar creación de V2
      const btnConfirmar = screen.getByRole("button", { name: /Crear TUPA 2026-V2 y Agregar Concepto/i });
      fireEvent.click(btnConfirmar);

      expect(catalogoService.crearNuevaVersion).toHaveBeenCalledWith(
        expect.objectContaining({
          codigo_catalogo: "TUPA",
          anio: 2026,
        })
      );
    });

    it("8. Control de versionado: muestra 'Crear nueva versión (V2)' en V1", async () => {
      render(<CatalogoTupaCompleto />);

      await screen.findByText("TUPA – Versiones");

      // En V1 (publicación vigente)
      const btnVersion = screen.getByRole("button", { name: /Crear nueva versión \(V2\)/i });
      expect(btnVersion).toBeInTheDocument();
      expect(btnVersion).not.toBeDisabled();
    });

    it("9. Menú de tres puntos: muestra 'Descartar borrador' en BORRADOR/EN_REVISION, protege PUBLICADO/HISTORICO y confirma descarte con motivo obligatorio", async () => {
      const mockBorradorActivo = {
        borrador_id: "bor-2027-v2",
        codigo_catalogo: "TUPA" as const,
        anio: 2027,
        numero_version: 2,
        denominacion: "Catálogo Institucional TUPA 2027 - Revisión V2",
        tipo_edicion: "NUEVA_VERSION" as const,
        origen_publicacion_id: null,
        estado: "BORRADOR" as const,
        motivo: "Revisión de prueba",
        observaciones: null,
        creado_por: "usr-1",
        usuario_nombre: "Administrador General",
        creado_en: "2026-11-27T10:00:00Z",
        actualizado_en: "2026-11-27T10:00:00Z",
        total_conceptos: 72,
      };

      vi.mocked(catalogoService.listarEdicionesYVersiones).mockResolvedValue({
        codigo_catalogo: "TUPA",
        publicaciones: mockPublicaciones,
        borradores: [mockBorradorActivo],
        tiene_borrador_activo: true,
      });
      vi.mocked(catalogoService.obtenerBorrador).mockResolvedValue({
        ...mockBorradorActivo,
        items: [],
      });
      vi.mocked(catalogoService.descartarBorrador).mockResolvedValue({
        ...mockBorradorActivo,
        estado: "DESCARTADO",
        motivo_descarte: "Creado por error",
      });

      render(<CatalogoTupaCompleto />);

      await screen.findByText("TUPA 2027-V2");

      // 1. Menú de versión publicada oficial -> NO debe tener opción de descartar
      const btnMenuPub = screen.getByRole("button", { name: "Acciones para TUPA 2026-V1" });
      fireEvent.click(btnMenuPub);
      expect(screen.getByText(/Protegida \(Solo lectura\)/i)).toBeInTheDocument();
      expect(screen.queryByRole("menuitem", { name: /Descartar borrador/i })).not.toBeInTheDocument();

      // 2. Menú de borrador -> SÍ muestra "Descartar borrador"
      const btnMenuBor = screen.getByRole("button", { name: "Acciones para TUPA 2027-V2" });
      fireEvent.click(btnMenuBor);
      const itemDescartar = screen.getByRole("menuitem", { name: /Descartar borrador/i });
      fireEvent.click(itemDescartar);

      // 3. Modal muestra año/versión, advertencia y exige motivo obligatorio
      expect(screen.getByText("Descartar Borrador de Catálogo")).toBeInTheDocument();
      expect(screen.getByText(/Año 2027 · Versión V2/i)).toBeInTheDocument();
      expect(screen.getByText(/no podrá utilizarse, editarse ni publicarse como versión activa/i)).toBeInTheDocument();

      const btnConfirmar = screen.getByRole("button", { name: /Confirmar Descarte/i });
      expect(btnConfirmar).toBeDisabled();

      const textareaMotivo = screen.getByLabelText(/Motivo obligatorio del descarte/i);
      fireEvent.change(textareaMotivo, { target: { value: "Versión generada por error operativo" } });
      expect(btnConfirmar).not.toBeDisabled();

      fireEvent.click(btnConfirmar);

      expect(catalogoService.descartarBorrador).toHaveBeenCalledWith(
        "bor-2027-v2",
        "Versión generada por error operativo"
      );
    });

    it("10. Renderiza y filtra correctamente caracteres especiales UTF-8 (Á É Í Ó Ú á é í ó ú Ñ ñ) sin signos dañados", async () => {
      const mockUtf8Conceptos = [
        {
          ...mockConceptos[0],
          catalogo_id: "cat-utf8-1",
          codigo: "01",
          nombre: "Prácticas Iniciales — Área Académica",
          dependencia: "Área Académica / Tesorería",
          rubro: "Gestión de Recursos",
          sub_rubro: "Diseño y Campaña Ñañez (Á É Í Ó Ú á é í ó ú Ñ ñ)",
          requisitos: [{ descripcion: "Control en el Área Académica y Tesorería" }],
        },
      ];
      vi.mocked(catalogoService.listarCatalogoAdministrativo).mockResolvedValue(mockUtf8Conceptos);

      render(<CatalogoTupaCompleto />);

      expect(await screen.findByText("Prácticas Iniciales — Área Académica")).toBeInTheDocument();
      expect(screen.getByText("Área Académica / Tesorería")).toBeInTheDocument();
      expect(screen.getByText("Gestión de Recursos")).toBeInTheDocument();
      expect(screen.getByText("Diseño y Campaña Ñañez (Á É Í Ó Ú á é í ó ú Ñ ñ)")).toBeInTheDocument();
      expect(screen.getByText("Control en el Área Académica y Tesorería")).toBeInTheDocument();
      expect(screen.queryByText(/\?\?/)).not.toBeInTheDocument();
      expect(screen.queryByText(/Ã¡|Ã©|Ã±/)).not.toBeInTheDocument();

      const inputBuscar = screen.getByPlaceholderText(/Buscar por código, denominación/i);
      fireEvent.change(inputBuscar, { target: { value: "Prácticas" } });
      expect(screen.getByText("Prácticas Iniciales — Área Académica")).toBeInTheDocument();
    });
  });
});
