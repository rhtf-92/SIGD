import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { formatearFechaHoraPeru, formatearFechaPeru, formatearHoraPeru } from '@/utils/fechaPeru';
import {
  evaluarRequisitosTramite,
  validarAdjuntosRequisitos,
} from '@/services/documentacionTramiteService';
import CargoDigitalModal from '@/components/tramite/CargoDigitalModal';
import { VerificacionIdentidadCard } from '@/components/tramite/VerificacionIdentidadCard';
import type { DocumentacionTramite } from '@/types/documentacionTramite';
import type { ArchivoTramite, CargoDigitalResponse } from '@/types/tramiteWizardState';

const reqDni = {
  id: 'aaaa1111-1111-4111-8111-111111111111',
  codigo: 'DNI_AMBAS_CARAS',
  nombre: 'Copia del Documento Nacional de Identidad (DNI - ambas caras)',
  obligatorio: true,
  clasificacion: 'EXPEDIENTE' as const,
  formatosAdmitidos: ['application/pdf', 'image/jpeg', 'image/png'],
  tipos: [{ id: 'bbbb1111-1111-4111-8111-111111111111', codigo: 'ANEXO', nombre: 'Anexo', condicion: null }],
};

const detalleDni: DocumentacionTramite = {
  id: 'cccc1111-1111-4111-8111-111111111111',
  codigo: 'SUZ26-035',
  denominacion: 'Certificado de Estudios Superiores',
  condicionFinanciera: 'SUJETO_PAGO',
  tarifa: { importe: '124.00', moneda: 'PEN', concepto: 'Certificado de Estudios Superiores' },
  requisitos: [reqDni],
  anexos: [],
  nota: '',
};

const baseArchivo = (over: Partial<ArchivoTramite>): ArchivoTramite => ({
  nombre: 'dni.pdf',
  peso: 45_000,
  hashSha256: 'a'.repeat(64),
  storageUrl: 'expedientes/2026/11111111-1111-4111-8111-111111111111.pdf',
  clasificacion: 'EXPEDIENTE',
  requisitoId: reqDni.id,
  paginas: 2,
  ...over,
});

describe('SIGD-RENATO WEB — Mejoras de Anexos, Identidad, Fecha Perú y Pantalla Final', () => {
  it('1. Formatea fecha y hora en Perú (America/Lima) sin formato ISO técnico T/Z', () => {
    const iso = '2026-12-06T20:50:00.000Z';
    expect(formatearFechaPeru(iso).toLowerCase()).toContain('6 de diciembre de 2026');
    expect(formatearHoraPeru(iso).toLowerCase()).toMatch(/03:50\s*p\.\s*m\./);
    expect(formatearFechaHoraPeru(iso)).not.toContain('T');
    expect(formatearFechaHoraPeru(iso)).not.toContain('Z');
  });

  it('2. Asociación automática de DNI: permite 1 PDF con ambas caras o 2 archivos JPG/PNG (frontal + posterior) y bloquea si falta una cara', () => {
    // 2a. Un PDF con ambas caras
    const unPdf = [baseArchivo({ nombre: 'mi_dni.pdf', caraDocumento: 'AMBAS_CARAS' })];
    expect(validarAdjuntosRequisitos(detalleDni, unPdf)).toBeNull();
    expect(evaluarRequisitosTramite(detalleDni, unPdf)[0].estado).toBe('PRESENTADO');

    // 2b. Solo cara frontal -> bloquea con mensaje claro
    const soloFrontal = [
      baseArchivo({
        nombre: 'dni_frontal.jpg',
        storageUrl: 'expedientes/2026/11111111-1111-4111-8111-111111111111.jpg',
        caraDocumento: 'FRONTAL',
        paginas: 1,
      }),
    ];
    const msgFaltaPosterior = validarAdjuntosRequisitos(detalleDni, soloFrontal);
    expect(msgFaltaPosterior).toContain('cara posterior');

    // 2c. Cara frontal (JPG) + Cara posterior (PNG) -> cumplido
    const dosCaras = [
      ...soloFrontal,
      baseArchivo({
        nombre: 'dni_posterior.png',
        storageUrl: 'expedientes/2026/22222222-2222-4222-8222-222222222222.png',
        hashSha256: 'b'.repeat(64),
        caraDocumento: 'POSTERIOR',
        paginas: 1,
      }),
    ];
    expect(validarAdjuntosRequisitos(detalleDni, dosCaras)).toBeNull();
    expect(evaluarRequisitosTramite(detalleDni, dosCaras)[0].estado).toBe('PRESENTADO');

    // 2d. Procedimiento sin anexos obligatorios -> permite continuar sin archivos
    const sinObligatorios: DocumentacionTramite = { ...detalleDni, requisitos: [], anexos: [] };
    expect(validarAdjuntosRequisitos(sinObligatorios, [])).toBeNull();
  });

  it('3. VerificacionIdentidadCard muestra mensaje privado neutro y las 4 acciones funcionales', () => {
    render(
      <VerificacionIdentidadCard
        identificacion={{
          tipoDocumento: 'DNI',
          numeroDocumento: '74123456',
          nombres: 'Luis',
          apellidos: 'García',
          correo: 'luis@example.com',
          telefono: '961112233',
        }}
        onRevisarDatos={vi.fn()}
      />,
    );

    expect(screen.getByText('Necesitamos verificar tus datos')).toBeInTheDocument();
    expect(screen.getByText('Iniciar sesión')).toBeInTheDocument();
    expect(screen.getByText('Recuperar acceso')).toBeInTheDocument();
    expect(screen.getByText('Contactar con soporte')).toBeInTheDocument();
    expect(screen.getByText('Revisar mis datos')).toBeInTheDocument();
  });

  it('4. Pantalla final (CargoDigitalModal) muestra hora Perú, área destinataria, adaptación externo/interno y ventas/alquileres sin ticket térmico', () => {
    const cargoBase: CargoDigitalResponse = {
      cut: 'EXP-2026-000123',
      numeroExpediente: 'EXP-2026-000123',
      procedimientoNombre: 'SUZ26-035 — Certificado de Estudios Superiores',
      categoriaProcedimiento: 'TRAMITE',
      areaDestinatariaNombre: 'Secretaría Académica',
      areaActualNombre: 'Secretaría Académica',
      etapaActual: 'Pendiente de pago y recepción formal',
      estadoExpediente: 'REGISTRADO',
      esUsuarioExterno: true,
      fechaRadicacion: '2026-12-06T20:50:00.000Z',
      fechaRecepcionOficial: '2026-12-06T20:50:00.000Z',
      asunto: 'Solicitud de Certificado de Estudios Superiores',
      remitente: 'Carlos Mendoza Vela',
      totalFolios: 3,
      hashTransaccion: 'c'.repeat(64),
      qrValidationUrl: 'https://sigd-renato.onrender.com/tramites/consulta-publica/EXP-2026-000123#constancia=' + 'd'.repeat(64),
      tesoreria: {
        estado: 'PENDIENTE_PAGO',
        codigo: 'OP-2026-000123',
        importe: '124.00',
        moneda: 'PEN',
        concepto: 'Certificado de Estudios Superiores',
        mensaje: 'Pago en Tesorería',
      },
    };

    const { rerender } = render(
      <CargoDigitalModal isOpen onClose={vi.fn()} cargo={cargoBase} modoPublico />,
    );

    expect(screen.getByText('Solicitud registrada correctamente')).toBeInTheDocument();
    expect(screen.getAllByText('EXP-2026-000123').length).toBeGreaterThan(0);
    expect(screen.getByText(/6 de diciembre de 2026/i)).toBeInTheDocument();
    expect(screen.queryByText(/2026-12-06T20:50/)).not.toBeInTheDocument();
    expect(screen.getAllByText('Secretaría Académica').length).toBeGreaterThan(0);
    expect(screen.getByText('OP-2026-000123')).toBeInTheDocument();
    expect(screen.getByText('Consultar mi solicitud')).toBeInTheDocument();
    expect(screen.queryByText(/Ticket Térmico/i)).not.toBeInTheDocument();

    // Venta de mangos dirigida a Forestal -> pago todavía no habilitado
    rerender(
      <CargoDigitalModal
        isOpen
        onClose={vi.fn()}
        modoPublico
        cargo={{
          ...cargoBase,
          categoriaProcedimiento: 'VENTA',
          areaDestinatariaNombre: 'Manejo Forestal',
          areaActualNombre: 'Manejo Forestal',
          recursoSolicitado: 'Mangos',
          tesoreria: { estado: 'PENDIENTE_DISPONIBILIDAD', mensaje: 'Pendiente de stock' },
        }}
      />,
    );
    expect(screen.getByText('Pago todavía no habilitado')).toBeInTheDocument();
    expect(screen.getAllByText('Manejo Forestal').length).toBeGreaterThan(0);

    // Usuario interno -> Mis Expedientes y Casilla Institucional
    rerender(
      <CargoDigitalModal
        isOpen
        onClose={vi.fn()}
        modoPublico={false}
        cargo={{
          ...cargoBase,
          esUsuarioExterno: false,
        }}
      />,
    );
    expect(screen.getByText('Ir a Mis Expedientes')).toBeInTheDocument();
    expect(screen.getByText('Casilla Institucional')).toBeInTheDocument();
  });
});
