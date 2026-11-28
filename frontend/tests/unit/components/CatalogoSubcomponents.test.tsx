import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { CatalogoMarcoLegal } from '../../../src/components/administracion/catalogo/CatalogoMarcoLegal';
import { CatalogoModalEdicion } from '../../../src/components/administracion/catalogo/CatalogoModalEdicion';
import { CatalogoModalPrepararPublicacion } from '../../../src/components/administracion/catalogo/CatalogoModalPrepararPublicacion';
import { CatalogoModalPublicarResolucion } from '../../../src/components/administracion/catalogo/CatalogoModalPublicarResolucion';
import { CatalogoModalHistorial } from '../../../src/components/administracion/catalogo/CatalogoModalHistorial';
import { CatalogoModalComparador } from '../../../src/components/administracion/catalogo/CatalogoModalComparador';
import { CatalogoModalConcepto } from '../../../src/components/administracion/catalogo/CatalogoModalConcepto';
import * as catalogoService from '../../../src/services/catalogoInstitucionalService';

describe('Subcomponentes Modulares de Catálogos Institucionales', () => {
  describe('CatalogoMarcoLegal (Acordeón Plegable)', () => {
    it('inicia plegado/cerrado por defecto y no muestra el texto completo de normas', () => {
      render(<CatalogoMarcoLegal catalogoActivo="SUIZA-BSP" />);
      expect(screen.getByText(/Marco Legal y Sustento Normativo Institucional/i)).toBeInTheDocument();
      expect(screen.queryByText(/Ley General del Sistema Nacional de Tesorería/i)).not.toBeInTheDocument();
    });

    it('se despliega al hacer clic mostrando íntegramente las normas legales', () => {
      render(<CatalogoMarcoLegal catalogoActivo="SUIZA-BSP" />);
      const btn = screen.getByRole('button');
      fireEvent.click(btn);
      expect(screen.getByText(/Ley General del Sistema Nacional de Tesorería/i)).toBeInTheDocument();
      expect(screen.getByText(/Ley de Institutos y Escuelas de Educación Superior/i)).toBeInTheDocument();
    });
  });

  describe('CatalogoModalEdicion', () => {
    it('permite crear una nueva edición anual configurando año y motivo', () => {
      const onCrear = vi.fn().mockResolvedValue(undefined);
      const onCerrar = vi.fn();
      render(
        <CatalogoModalEdicion
          tipo="EDICION"
          codigoCatalogo="SUIZA-BSP"
          anioActual={2026}
          publicacionesPrevias={[]}
          onCerrar={onCerrar}
          onCrear={onCrear}
        />
      );
      expect(screen.getByText(/Nueva Edición Anual/i)).toBeInTheDocument();
      const motivoInput = screen.getByPlaceholderText(/Apertura de tarifario para el año lectivo 2027/i);
      fireEvent.change(motivoInput, { target: { value: 'Apertura tarifario 2027' } });
      const submitBtn = screen.getByRole('button', { name: /Crear Edición Anual/i });
      fireEvent.click(submitBtn);
      expect(onCrear).toHaveBeenCalledWith(
        expect.objectContaining({
          anio: 2027,
          motivo: 'Apertura tarifario 2027',
        })
      );
    });
  });

  describe('CatalogoModalPrepararPublicacion', () => {
    it('muestra el hash criptográfico SHA-256, firma HMAC y botón para continuar a publicación', () => {
      const onContinuar = vi.fn();
      const onCerrar = vi.fn();
      const prep: any = {
        preparacion_id: 'prep-uuid-1',
        borrador_id: 'borr-uuid-1',
        codigo_catalogo: 'SUIZA-BSP' as const,
        anio: 2026,
        numero_version: 1,
        hash_integridad: 'a1b2c3d4e5f67890abcdef1234567890abcdef1234567890abcdef1234567890',
        firma_hmac: 'fedcba0987654321',
        total_conceptos: 33,
        total_conceptos_modificados: 2,
        total_conceptos_nuevos: 1,
        total_conceptos_retirados: 0,
        fecha_expiracion: new Date(Date.now() + 86400000).toISOString(),
        items_resumen: [
          {
            codigo: 'SUIZA-BSP-01-01',
            nombre: 'Leche fresca entera',
            rubro: 'Producción Agropecuaria',
            monto_texto: 'S/. 3.50',
            estado_concepto: 'ACTIVO',
            es_nuevo: false,
            modificado: true,
          },
        ],
      };

      render(
        <CatalogoModalPrepararPublicacion
          preparacion={prep}
          onCerrar={onCerrar}
          onContinuarPublicacion={onContinuar}
        />
      );

      expect(screen.getByText(/Integridad Criptográfica Verificada/i)).toBeInTheDocument();
      expect(screen.getByText(/a1b2c3d4e5f67890abcdef1234567890abcdef1234567890abcdef1234567890/i)).toBeInTheDocument();
      expect(screen.getByText(/33 conceptos/i)).toBeInTheDocument();
      const btn = screen.getByRole('button', { name: /Continuar a Publicación Formal/i });
      fireEvent.click(btn);
      expect(onContinuar).toHaveBeenCalled();
    });
  });

  describe('CatalogoModalPublicarResolucion', () => {
    it('valida que la Resolución Directoral sea ingresada antes de publicar', () => {
      const onPublicar = vi.fn().mockResolvedValue(undefined);
      const onCerrar = vi.fn();
      render(
        <CatalogoModalPublicarResolucion
          codigoCatalogo="SUIZA-BSP"
          anio={2026}
          numeroVersion={1}
          preparacion={null}
          onCerrar={onCerrar}
          onPublicar={onPublicar}
        />
      );

      const submitBtn = screen.getByRole('button', { name: /Confirmar y Publicar Oficialmente/i });
      fireEvent.click(submitBtn);
      // Sin número de resolución, no debe ejecutar onPublicar
      expect(onPublicar).not.toHaveBeenCalled();

      // Completar campos requeridos
      const resInput = screen.getByPlaceholderText(/R\.D\. N\.° 050-2026-IESTP-SUIZA/i);
      fireEvent.change(resInput, { target: { value: 'R.D. N.° 050-2026-IESTP-SUIZA' } });

      fireEvent.click(submitBtn);
      expect(onPublicar).toHaveBeenCalledWith(
        expect.objectContaining({
          resolucion: 'R.D. N.° 050-2026-IESTP-SUIZA',
          autoridad_emisora: 'Dirección General - IESTP Suiza',
        })
      );
    });
  });

  describe('CatalogoModalHistorial', () => {
    it('muestra las ediciones y publicaciones con su estado WORM y resolución', () => {
      const onCerrar = vi.fn();
      render(
        <CatalogoModalHistorial
          codigoCatalogo="SUIZA-BSP"
          publicaciones={[
            {
              publicacion_id: 'pub-1',
              codigo_catalogo: 'SUIZA-BSP',
              anio: 2026,
              numero_version: 1,
              denominacion: 'Catálogo SUIZA-BSP 2026-V1',
              fecha_publicacion: '2026-11-17',
              vigente: true,
              total_conceptos: 33,
              motivo: 'Aprobación oficial',
              resolucion: 'R.D. N.° 050-2026-IESTP-SUIZA',
              autoridad_emisora: 'Dirección General',
              publicado_por: 'admin',
              usuario_nombre: 'Administrador',
              metadatos: {},
              creado_en: '2026-11-17T00:00:00Z',
            },
          ]}
          borradores={[]}
          onCerrar={onCerrar}
        />
      );

      expect(screen.getByText(/Catálogo SUIZA-BSP 2026-V1/i)).toBeInTheDocument();
      expect(screen.getByText(/R\.D\. N\.° 050-2026-IESTP-SUIZA/i)).toBeInTheDocument();
      expect(screen.getByText(/PUBLICACIÓN OFICIAL VIGENTE/i)).toBeInTheDocument();
    });

    it('separa los borradores DESCARTADO en una sección inactiva de auditoría sin botón Abrir Borrador', () => {
      render(
        <CatalogoModalHistorial
          codigoCatalogo="TUPA"
          publicaciones={[]}
          borradores={[
            {
              borrador_id: 'b-desc',
              codigo_catalogo: 'TUPA',
              anio: 2027,
              numero_version: 2,
              denominacion: 'Catálogo TUPA 2027 - Revisión V2',
              tipo_edicion: 'NUEVA_VERSION',
              origen_publicacion_id: null,
              estado: 'DESCARTADO',
              motivo: 'Revisión inicial',
              observaciones: null,
              creado_por: 'usr-1',
              usuario_nombre: 'Admin',
              creado_en: '2026-11-27T10:00:00Z',
              actualizado_en: '2026-11-27T12:00:00Z',
              descartado_por_nombre: 'Administrador General',
              descartado_en: '2026-11-27T12:00:00Z',
              motivo_descarte: 'Creado por error',
              total_conceptos: 72,
            },
          ]}
          onCerrar={vi.fn()}
          onSeleccionarBorrador={vi.fn()}
        />
      );

      expect(screen.getByText(/Borradores Descartados \(1\)/i)).toBeInTheDocument();
      expect(screen.getByText('DESCARTADO')).toBeInTheDocument();
      expect(screen.getByText(/Creado por error/i)).toBeInTheDocument();
      expect(screen.getByText(/Descartado por: Administrador General/i)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Abrir Borrador/i })).not.toBeInTheDocument();
    });
  });

  describe('CatalogoModalConcepto', () => {
    it('muestra los dos únicos tipos de concepto y valida campos obligatorios y duplicados', async () => {
      const onGuardar = vi.fn().mockResolvedValue(undefined);
      const onCerrar = vi.fn();
      render(
        <CatalogoModalConcepto
          modo="CREAR"
          codigoCatalogo="TUPA"
          borradorVersion="TUPA 2026-V2 (Borrador)"
          codigosExistentes={['TUPA-01', 'SUIZA-BSP-01-01']}
          onCerrar={onCerrar}
          onGuardar={onGuardar}
        />
      );

      // 1. Título y dos opciones exclusivas
      expect(screen.getByText(/AGREGAR CONCEPTO INSTITUCIONAL/i)).toBeInTheDocument();
      expect(screen.getByText(/Procedimiento administrativo/i)).toBeInTheDocument();
      expect(screen.getByText(/Bien o servicio productivo/i)).toBeInTheDocument();

      // 2. Intentar guardar vacío -> error de validación
      const submitBtn = screen.getByRole('button', { name: /Guardar Concepto en Borrador/i });
      const form = submitBtn.closest('form')!;
      fireEvent.submit(form);
      expect(screen.getByText(/El código del concepto es obligatorio/i)).toBeInTheDocument();
      expect(onGuardar).not.toHaveBeenCalled();

      // 3. Validar código duplicado
      const codigoInput = screen.getByPlaceholderText(/TUPA-40/i);
      fireEvent.change(codigoInput, { target: { value: 'TUPA-01' } });
      const nombreInput = screen.getByPlaceholderText(/Nombre formal del procedimiento/i);
      fireEvent.change(nombreInput, { target: { value: 'Nuevo Trámite de Certificación' } });

      fireEvent.submit(form);
      expect(await screen.findByText(/ya existe en este catálogo/i)).toBeInTheDocument();
      expect(onGuardar).not.toHaveBeenCalled();

      // 4. Ingresar código válido y guardar exitosamente
      fireEvent.change(codigoInput, { target: { value: 'TUPA-40' } });
      fireEvent.submit(form);

      expect(onGuardar).toHaveBeenCalledWith(
        expect.objectContaining({
          codigo: 'TUPA-40',
          nombre: 'Nuevo Trámite de Certificación',
          tipo_catalogo: 'PROCEDIMIENTO_ADMINISTRATIVO',
        })
      );
    });
  });

  describe('CatalogoModalComparador', () => {
    it('identifica claramente las versiones descartadas en el selector y el resumen de comparación', async () => {
      vi.spyOn(catalogoService, 'compararAvanzado').mockResolvedValue({
        versionA: {
          id: 'pub-1',
          codigo_catalogo: 'TUPA',
          anio: 2026,
          numero_version: 1,
          estado: 'PUBLICADO',
        },
        versionB: {
          id: 'bor-desc',
          codigo_catalogo: 'TUPA',
          anio: 2027,
          numero_version: 2,
          estado: 'DESCARTADO',
          motivo_descarte: 'Revisión descartada por error',
          descartado_por_nombre: 'Administrador General',
        },
        modificados: [],
        agregados: [],
        eliminados: [],
        variacionesTarifarias: [],
        resumen: {
          totalModificados: 0,
          totalAgregados: 0,
          totalEliminados: 0,
          totalVariacionesTarifarias: 0,
        },
      });

      render(
        <CatalogoModalComparador
          codigoCatalogo="TUPA"
          publicaciones={[
            {
              publicacion_id: 'pub-1',
              denominacion: 'TUPA 2026 Oficial',
              anio: 2026,
              numero_version: 1,
              fecha_publicacion: '2026-01-15T00:00:00Z',
              vigente: true,
              total_conceptos: 72,
              motivo: 'Oficial',
              resolucion: 'R.D. N.° 048-2026-IESTP-SUIZA',
              publicado_por: 'admin',
              usuario_nombre: 'Admin',
              usuario_responsable: 'Admin',
              metadatos: {},
              creado_en: '2026-01-15T00:00:00Z',
            },
          ]}
          borradores={[
            {
              borrador_id: 'bor-desc',
              codigo_catalogo: 'TUPA',
              anio: 2027,
              numero_version: 2,
              denominacion: 'TUPA 2027 - Revisión V2',
              tipo_edicion: 'NUEVA_VERSION',
              origen_publicacion_id: null,
              estado: 'DESCARTADO',
              motivo: 'Prueba',
              observaciones: null,
              creado_por: 'usr-1',
              usuario_nombre: 'Admin',
              creado_en: '2026-11-27T10:00:00Z',
              actualizado_en: '2026-11-27T12:00:00Z',
              motivo_descarte: 'Revisión descartada por error',
            },
          ]}
          onCerrar={vi.fn()}
        />
      );

      expect(screen.getAllByText(/\[DESCARTADO\] TUPA 2027 - Revisión V2 \(2027-V2\)/i).length).toBeGreaterThanOrEqual(1);
      expect(await screen.findByText(/VERSIÓN DESCARTADA EN COMPARACIÓN/i)).toBeInTheDocument();
      expect(screen.getByText(/Revisión descartada por error/i)).toBeInTheDocument();
    });
  });
});
