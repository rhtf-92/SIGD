import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import SeccionDesplegableExpediente from "../../../src/components/expedientes/SeccionDesplegableExpediente";

describe("SeccionDesplegableExpediente", () => {
  it("inicia contraída por defecto, despliega/oculta y conserva datos de formulario y archivo seleccionado", () => {
    render(
      <SeccionDesplegableExpediente
        titulo="Sección Operativa de Prueba"
        resumenEstado={<span>0 registros</span>}
      >
        <form>
          <select aria-label="Tipo">
            <option value="SEGUIMIENTO">Seguimiento</option>
            <option value="SUPERVISION">Supervisión</option>
          </select>
          <textarea aria-label="Detalle" />
          <input aria-label="Adjunto" type="file" />
        </form>
      </SeccionDesplegableExpediente>,
    );

    const boton = screen.getByRole("button", { name: /Ver detalles/i });
    expect(boton).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("textbox", { name: "Detalle" })).not.toBeInTheDocument();

    // Desplegar
    fireEvent.click(boton);
    expect(boton).toHaveAttribute("aria-expanded", "true");
    expect(boton).toHaveTextContent("Ocultar detalles");

    const select = screen.getByRole("combobox", { name: "Tipo" }) as HTMLSelectElement;
    const textarea = screen.getByRole("textbox", { name: "Detalle" }) as HTMLTextAreaElement;
    const fileInput = screen.getByLabelText("Adjunto") as HTMLInputElement;

    const archivoPrueba = new File(["%PDF-1.4"], "constancia.pdf", { type: "application/pdf" });
    fireEvent.change(select, { target: { value: "SUPERVISION" } });
    fireEvent.change(textarea, { target: { value: "Borrador técnico conservado al contraer" } });
    fireEvent.change(fileInput, { target: { files: [archivoPrueba] } });

    expect(select.value).toBe("SUPERVISION");
    expect(textarea.value).toBe("Borrador técnico conservado al contraer");
    expect(fileInput.files?.[0]?.name).toBe("constancia.pdf");

    // Contraer: controles ocultos inaccesibles pero DOM montado
    fireEvent.click(boton);
    expect(boton).toHaveAttribute("aria-expanded", "false");
    expect(boton).toHaveTextContent("Ver detalles");
    expect(screen.queryByRole("textbox", { name: "Detalle" })).not.toBeInTheDocument();

    // Volver a desplegar: todos los datos y archivo siguen intactos
    fireEvent.click(boton);
    expect((screen.getByRole("combobox", { name: "Tipo" }) as HTMLSelectElement).value).toBe("SUPERVISION");
    expect((screen.getByRole("textbox", { name: "Detalle" }) as HTMLTextAreaElement).value).toBe(
      "Borrador técnico conservado al contraer",
    );
    expect((screen.getByLabelText("Adjunto") as HTMLInputElement).files?.[0]?.name).toBe("constancia.pdf");
  });
});
