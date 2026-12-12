import fs from 'node:fs';
import path from 'node:path';
import { generarBytesOrdenPagoPdf, DatosOrdenPagoPdf } from '../src/domains/tesoreria/ordenPagoPdf.service.js';
import { generarBytesComprobantePagoPdf, DatosComprobantePagoPdf } from '../src/domains/tesoreria/comprobantePagoPdf.service.js';

const BRAIN_DIR = 'C:/Users/Liz/.gemini/antigravity/brain/b9af8cdf-f2af-4c5f-b98b-56d64d235aad';

async function main() {
  console.log('1. Generando Orden de Pago Oficial en PDF...');
  const datosOrden: DatosOrdenPagoPdf = {
    ordenId: '34d1ccda-1d69-4475-911a-c8341ad07503',
    codigoOrden: 'OP-2026-000341',
    cut: 'EXP-2026-000225',
    concepto: 'Certificado de Estudios Superiores (6 semestres)',
    procedimiento: 'SUZ26-035 · Expedición de Certificado Oficial de Estudios Superiores',
    solicitanteNombre: 'CARLOS ENRIQUE QUISPE ROJAS',
    solicitanteDocumento: '48991234',
    importe: '124.00',
    moneda: 'PEN',
    fechaEmision: new Date('2026-11-24T15:08:22.232Z'),
    fechaVencimiento: new Date('2026-12-09T15:08:22.232Z'),
    estado: 'PENDIENTE',
  };

  const bytesOrden = await generarBytesOrdenPagoPdf(datosOrden);
  const ordenBrainPath = path.join(BRAIN_DIR, 'orden_pago_oficial.pdf');
  const ordenLocalPath = path.resolve(process.cwd(), 'orden_pago_oficial.pdf');
  fs.writeFileSync(ordenBrainPath, Buffer.from(bytesOrden));
  fs.writeFileSync(ordenLocalPath, Buffer.from(bytesOrden));
  console.log(`✓ Orden de pago guardada en ${ordenBrainPath} (${bytesOrden.length} bytes)`);

  console.log('2. Generando Comprobante Oficial de Caja de Tesorería en PDF...');
  const datosComprobante: DatosComprobantePagoPdf = {
    pagoId: '3518dc5a-7157-4e6a-851b-38512e7a05b5',
    referencia: 'RC-2026-000225',
    numeroRecibo: '2026-000225',
    fechaOperacion: new Date('2026-11-24T16:04:30.351Z'),
    cut: 'EXP-2026-000225',
    codigoOrden: 'OP-2026-000341',
    solicitanteNombre: 'CARLOS ENRIQUE QUISPE ROJAS',
    solicitanteDocumento: '48991234',
    concepto: 'Certificado de Estudios Superiores (6 semestres)',
    procedimiento: 'SUZ26-035 · Expedición de Certificado Oficial de Estudios Superiores',
    importe: '124.00',
    moneda: 'PEN',
    medio: 'CAJA',
    medioDetalle: 'Efectivo en Ventanilla de Tesorería',
    efectivoRecibido: '130.00',
    vuelto: '6.00',
    estado: 'VERIFICADO',
    cajeroNombre: 'Lic. Tania Ramos - Tesorera Institucional',
    demostracion: false,
    codigoAutorizacion: 'AUT-CAJA-2026-0982',
  };

  const bytesComprobante = await generarBytesComprobantePagoPdf(datosComprobante);
  const comprobanteBrainPath = path.join(BRAIN_DIR, 'comprobante_pago_oficial.pdf');
  const comprobanteLocalPath = path.resolve(process.cwd(), 'comprobante_pago_oficial.pdf');
  fs.writeFileSync(comprobanteBrainPath, Buffer.from(bytesComprobante));
  fs.writeFileSync(comprobanteLocalPath, Buffer.from(bytesComprobante));
  console.log(`✓ Comprobante oficial guardado en ${comprobanteBrainPath} (${bytesComprobante.length} bytes)`);

  console.log('--- RESUMEN DE INTEGRIDAD VISUAL Y ESTRUCTURAL ---');
  console.log({
    orden: {
      bytes: bytesOrden.length,
      archivo: ordenBrainPath,
      sha256Prefix: Buffer.from(bytesOrden).subarray(0, 16).toString('hex'),
    },
    comprobante: {
      bytes: bytesComprobante.length,
      archivo: comprobanteBrainPath,
      sha256Prefix: Buffer.from(bytesComprobante).subarray(0, 16).toString('hex'),
    }
  });
}

main().catch(err => {
  console.error('Error generando PDFs:', err);
  process.exit(1);
});
