import { describe, it, expect, vi } from 'vitest';
import type { Pool } from 'pg';
import { validarDocumentacionTramite, leerRequisitosDocumentales } from '../../../../src/domains/tramicore/documentacionTramite.service.js';
import { radicacionVirtualSchema, type RadicacionVirtualInput } from '../../../../src/domains/tramicore/tramites.schemas.js';

const proc = '11111111-1111-4111-8111-111111111111';
const reqFut = '22222222-2222-4222-8222-222222222222';
const reqDni = '55555555-5555-4555-8555-555555555555';
const tipoFut = '33333333-3333-4333-8333-333333333333';
const tipoAnexo = '44444444-4444-4444-8444-444444444444';
const tipoDni = '66666666-6666-4666-8666-666666666666';
const filas = (dniObligatorio = true) => [
  { id: reqFut, codigo: 'REQ-SUZ26-035-FUT', nombre: 'Solicitud Formal Única de Trámite (FUT)', obligatorio: true,
    tipos: [{ id: tipoFut, codigo: 'FUT', nombre: 'FUT', condicion: null }] },
  { id: reqDni, codigo: 'DNI_SOLICITANTE', nombre: 'Copia del documento de identidad', obligatorio: dniObligatorio,
    tipos: [{ id: tipoDni, codigo: 'DNI', nombre: 'Documento de identidad', condicion: null }] },
];
function conexion(requisitos = filas()) {
  return { query: vi.fn(async (sql: string) => ({ rows: sql.includes('FROM sigd_doc.requisito') ? requisitos : [
    { id: tipoFut, codigo: 'FUT', nombre: 'FUT' }, { id: tipoAnexo, codigo: 'ANEXO', nombre: 'Anexo' },
  ] })) } as unknown as Pick<Pool, 'query'>;
}
function datos(documentos: RadicacionVirtualInput['documentos']): RadicacionVirtualInput {
  return { idTipoTramiteTupa: proc, asunto: 'Solicitud DEMOSTRACION', tipoDocumento: 'DNI', numeroDocumento: '00000001', nombreSolicitante: 'Prueba Demo', correo: 'qa@sandbox.invalid', totalFolios: documentos.length ? 3 : 0, declaracionVeracidad: true, documentos };
}
function doc(extra: Partial<RadicacionVirtualInput['documentos'][number]> = {}): RadicacionVirtualInput['documentos'][number] {
  return { nombreArchivo: 'identidad.pdf', contentType: 'application/pdf', tamanoBytes: 100, hashSha256: 'a'.repeat(64), clasificacion: 'EXPEDIENTE', requisitoId: reqDni, tipoDocumentalCodigo: 'DNI', ...extra };
}
describe('Requisitos TUPA para radicación digital', () => {
  it('excluye FUT del catálogo documental y conserva los demás requisitos', async () => {
    const requisitos = await leerRequisitosDocumentales(conexion(), proc);
    expect(requisitos.map((r) => r.codigo)).toEqual(['DNI_SOLICITANTE']);
  });
  it('valida los requisitos no FUT y resuelve su tipo documental', async () => {
    const r = await validarDocumentacionTramite(conexion(), datos([doc()]));
    expect(r.documentosClasificados).toEqual([{ tipoDocumentalId: tipoDni, requisitoId: reqDni, clasificacion: 'EXPEDIENTE' }]);
  });
  it('la ausencia de FUT no bloquea si los demás requisitos están cumplidos', async () => {
    const r = await validarDocumentacionTramite(conexion(), datos([doc()]));
    expect(r.documentosClasificados).toHaveLength(1);
  });
  it('un FUT legado no satisface ni elimina otros requisitos obligatorios', async () => {
    await expect(validarDocumentacionTramite(conexion(), datos([doc({ requisitoId: 'REQ-SUZ26-035-FUT', tipoDocumentalCodigo: undefined })])))
      .rejects.toMatchObject({ invalidParams: [expect.objectContaining({ reason: expect.stringMatching(/Copia del documento de identidad/) })] });
  });
  it('no bloquea cuando solo había FUT y este se omite', async () => {
    const soloFut = [filas()[0]];
    const r = await validarDocumentacionTramite(conexion(soloFut), datos([doc({ requisitoId: 'REQ-SUZ26-035-FUT', tipoDocumentalCodigo: undefined })]));
    expect(r.documentosClasificados).toEqual([{ tipoDocumentalId: tipoFut, clasificacion: 'EXPEDIENTE' }]);
  });
  it('acepta documentos vacios y cero folios cuando FUT era el unico requisito', async () => {
    const entrada = datos([]);
    expect(radicacionVirtualSchema.safeParse(entrada).success).toBe(true);
    const r = await validarDocumentacionTramite(conexion([filas()[0]]), entrada);
    expect(r.documentosClasificados).toEqual([]);
    expect(r.tipoPrincipalId).toBe(tipoFut);
  });
  it('rechaza documentos vacios si falta otro requisito obligatorio', async () => {
    await expect(validarDocumentacionTramite(conexion(), datos([])))
      .rejects.toMatchObject({ invalidParams: [expect.objectContaining({ reason: expect.stringMatching(/Copia del documento de identidad/) })] });
  });
  it('permite documentos vacios si solo quedan anexos opcionales', async () => {
    const opcional = [{ ...filas()[0] }, { ...filas()[1], codigo: 'ANEXO_COMPLEMENTARIO', nombre: 'Anexo opcional', obligatorio: false }];
    expect((await validarDocumentacionTramite(conexion(opcional), datos([]))).documentosClasificados).toEqual([]);
  });
  it('mantiene los anexos y las dos clasificaciones permitidas', async () => {
    const r = await validarDocumentacionTramite(conexion([]), datos([
      doc({ requisitoId: undefined, tipoDocumentalCodigo: undefined }),
      doc({ nombreArchivo: 'anexo.pdf', clasificacion: 'ANEXO', requisitoId: undefined, tipoDocumentalCodigo: undefined }),
    ]));
    expect(r.documentosClasificados[1]).toEqual({ tipoDocumentalId: tipoAnexo, clasificacion: 'ANEXO' });
    expect(radicacionVirtualSchema.safeParse(datos([{ ...doc(), clasificacion: 'COMPROBANTE_PAGO' } as never])).success).toBe(false);
  });
  it('mantiene los comprobantes exclusivamente en Tesorería', async () => {
    const economico = [{ ...filas()[1], codigo: 'COMPROBANTE_PAGO' }];
    expect(await leerRequisitosDocumentales(conexion(economico), proc)).toEqual([]);
    await expect(validarDocumentacionTramite(conexion(economico), datos([doc()])))
      .rejects.toMatchObject({ invalidParams: [expect.objectContaining({ reason: expect.stringMatching(/Tesorería/) })] });
  });
  it('no acepta requisitos de otro procedimiento ni una clasificación contradictoria', async () => {
    await expect(validarDocumentacionTramite(conexion(), datos([doc({ requisitoId: proc })]))).rejects.toThrow();
    await expect(validarDocumentacionTramite(conexion(), datos([doc(), doc({ clasificacion: 'ANEXO' })])))
      .rejects.toMatchObject({ invalidParams: [expect.objectContaining({ reason: expect.stringMatching(/clasificación/i) })] });
  });
  it('no permite modificar tarifas desde el DTO de radicación', () => {
    expect(radicacionVirtualSchema.safeParse({ ...datos([doc()]), importe: '0.00' }).success).toBe(false);
  });
});
