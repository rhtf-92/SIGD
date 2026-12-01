import React, { useState, useEffect, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { apiClient } from '../../api/client';
import { contarPaginasPdfArchivo } from '../../utils/foliacionPdf';
import { generarFutDigitalBase64 } from '../../utils/generarFutDigital';
import { generarPdfRequisitoOficialSuiza } from '../../utils/generarPdfRequisitoSuiza';
import {
  LectorDnieBit4idModal,
  limpiarCacheHistoricaLectorDnie,
  type PerfilDniLector,
} from '../../components/firma/LectorDnieBit4idModal';
import {
  obtenerCatalogoAmpliadoMesaPartes,
  obtenerRequisitosProcedimiento,
  type DtoRequisitosProcedimiento,
  type DtoRequisitoTupa,
} from '../../services/procedimientosTupa.service';
import NuevoTramiteInterareaModal from '../../components/expedientes/NuevoTramiteInterareaModal';
import type { ProcedimientoTupa } from '../../types/procedimientoTupa';
import { Button } from '../../components/ui/Button';
import { ProcessStepper } from '../../components/ui/ProcessStepper';
import { ContextualHelp } from '../../components/ui/ContextualHelp';
import {
  sanitizarNumeroDocumento,
  validarNumeroDocumento,
  obtenerTextoAyudaDocumento,
  obtenerPlaceholderDocumento,
} from '../../utils/documentValidation';
import { useAuthStore } from '../../stores/authStore';
import { ModuleHero, MesaPartesIllustration } from '../../components/tramite/ModuleHero';
import {
  MACROPROCESOS_MPA_REGIMEN_ACADEMICO,
  obtenerFichaNormativaProcedimiento,
  type CodigoMacroprocesoMpa,
} from '../../data/jerarquiaNormativaIes';

interface ArchivoAdjuntoState {
  idRequisito?: string;
  esSolicitudPrincipal?: boolean;
  nombreArchivo: string;
  archivo: File;
  paginas: number;
  folioInicio: number;
  folioFin: number;
  base64: string;
}

interface ResultadoRadicacionPublica {
  expedienteId: string;
  cut: string;
  anioFiscal: number;
  fechaEnvioReal: string;
  fechaRadicacionLegal: string;
  diferidoPorCorte: boolean;
  totalFolios: number;
  trackingUrl: string;
  cargoDigital: {
    codigo: string;
    qrContenido: string;
    totalFolios: number;
  };
  ordenPago?: {
    ordenPagoId: string;
    codigoPago: string;
    monto: number;
    concepto: string;
    fechaVencimiento: string;
  };
  mensajeLegal: string;
}

export default function MesaPartesDigitalPage() {
  const [searchParams] = useSearchParams();
  const paramProcedimiento =
    searchParams.get('procedimiento') ||
    searchParams.get('codigo') ||
    searchParams.get('tupa') ||
    searchParams.get('registroVersionId') ||
    searchParams.get('id') ||
    '';
  const usuario = useAuthStore((s) => s.usuario);
  const token = useAuthStore((s) => s.accessToken);
  const contextoActivo = useAuthStore((s) => s.contextoActivo);
  const cambiarContexto = useAuthStore((s) => s.cambiarContexto);
  const esContextoInstitucional = Boolean(
    token && (usuario?.contexto === 'INSTITUCIONAL' || contextoActivo === 'INSTITUCIONAL')
  );
  const [identidadBloqueada, setIdentidadBloqueada] = useState(false);

  const [paso, setPaso] = useState<number>(1);

  // 1. Datos del Solicitante
  const [tipoPersona, setTipoPersona] = useState<'NATURAL' | 'JURIDICA'>('NATURAL');
  const [tipoDocumento, setTipoDocumento] = useState<'DNI' | 'CE' | 'RUC'>('DNI');
  const [numeroDocumento, setNumeroDocumento] = useState('');
  const [errorDocumento, setErrorDocumento] = useState<string | null>(null);
  const [nombres, setNombres] = useState('');
  const [apellidoPaterno, setApellidoPaterno] = useState('');
  const [apellidoMaterno, setApellidoMaterno] = useState('');
  const [razonSocial, setRazonSocial] = useState('');
  const [representanteLegal, setRepresentanteLegal] = useState('');
  const [dniRepresentante, setDniRepresentante] = useState('');
  const [errorDniRepresentante, setErrorDniRepresentante] = useState<string | null>(null);
  const [correo, setCorreo] = useState('');
  const [celular, setCelular] = useState('');
  const [direccion, setDireccion] = useState('');

  // 2. Procedimiento TUPA y Jerarquía Normativa MPA (Ley 30512 / D.S. 010-2017 / RVM 103-2022)
  const [catalogoTupa, setCatalogoTupa] = useState<ProcedimientoTupa[]>([]);
  const [busquedaTupa, setBusquedaTupa] = useState('');
  const [macroprocesoFiltro, setMacroprocesoFiltro] = useState<'TODOS' | CodigoMacroprocesoMpa>('TODOS');
  const [procedimientoSeleccionado, setProcedimientoSeleccionado] = useState<ProcedimientoTupa | null>(null);
  const [cambiandoTramite, setCambiandoTramite] = useState(false);
  const [requisitosEstructurados, setRequisitosEstructurados] = useState<DtoRequisitosProcedimiento | null>(null);
  const [cargandoRequisitos, setCargandoRequisitos] = useState(false);
  const [errorRequisitos, setErrorRequisitos] = useState<string | null>(null);
  const [cargandoCatalogo, setCargandoCatalogo] = useState(false);
  const [asunto, setAsunto] = useState('');

  const fichaNormativaSeleccionada = useMemo(() => {
    if (!procedimientoSeleccionado) return null;
    const codigoRef =
      procedimientoSeleccionado.fuente?.referenciaFila ||
      procedimientoSeleccionado.codigo ||
      '';
    return obtenerFichaNormativaProcedimiento(
      codigoRef,
      undefined,
      procedimientoSeleccionado.denominacion,
    );
  }, [procedimientoSeleccionado]);

  // 3. Documentos y Foliación
  const [adjuntos, setAdjuntos] = useState<ArchivoAdjuntoState[]>([]);
  const [procesandoArchivo, setProcesandoArchivo] = useState(false);
  const [errorValidacionDocumentos, setErrorValidacionDocumentos] = useState<string | null>(null);

  // Identifica si un requisito documental corresponde al Formulario Único de Trámite (FUT),
  // el cual se genera automáticamente a partir de los datos ingresados en los Pasos 1 y 2.
  const esRequisitoFutAutomatico = (r: { nombre: string }): boolean =>
    /\b(fut|formulario\s+[uú]nico\s+de\s+tr[aá]mite)\b|^solicitud\s+en\s+fut\b/i.test(r.nombre);

  // Clasificación de requisitos por tipología y obligatoriedad (combina BD con Jerarquía Normativa TUPA 2026 / D.S. 010-2017)
  const {
    requisitosDocumentales,
    requisitosAdjuntables,
    requisitosFinancieros,
    requisitosInternos,
    tieneSolicitudEspecifica,
    tieneRequisitosObligatoriosAdjuntables,
  } = useMemo(() => {
    const reqs = requisitosEstructurados?.requisitos ?? [];
    let documentales: DtoRequisitoTupa[] = reqs.filter(
      (r) =>
        r.tipoRequisito === 'DOCUMENTAL' ||
        (r.esAnexoDigital && r.tipoRequisito !== 'FINANCIERO' && r.tipoRequisito !== 'INTERNO'),
    );

    const documentalesSinFut = documentales.filter((r) => !esRequisitoFutAutomatico(r));

    // Si el backend aún no retorna requisitos probatorios (distintos del FUT) para un trámite que por TUPA 2026 y Cap. VIII D.S. 010-2017 sí exige PDFs
    if (
      documentalesSinFut.length === 0 &&
      fichaNormativaSeleccionada?.requisitosDocumentalesPdf &&
      fichaNormativaSeleccionada.requisitosDocumentalesPdf.length > 0 &&
      procedimientoSeleccionado
    ) {
      const normativos: DtoRequisitoTupa[] = fichaNormativaSeleccionada.requisitosDocumentalesPdf.map(
        (reqNorm, idx) => ({
          idRequisito: `norm-doc-${reqNorm.codigo}`,
          idProcedimiento: procedimientoSeleccionado.id || procedimientoSeleccionado.registroVersionId,
          registroVersionId: procedimientoSeleccionado.registroVersionId,
          nombre: reqNorm.nombre,
          descripcion: reqNorm.descripcion,
          tipoRequisito: 'DOCUMENTAL',
          esAnexoDigital: true,
          obligatorio: reqNorm.obligatorio,
          orden: documentales.length + idx + 1,
          formatosPermitidos: 'application/pdf',
          activo: true,
          fuenteOriginal: reqNorm.nombre,
          idAnexo: null,
          anexo: null,
        }),
      );
      documentales = [...documentales, ...normativos];
    }

    const adjuntables = documentales.filter((r) => !esRequisitoFutAutomatico(r));
    const tieneObligatoriosAdjuntables = adjuntables.some((r) => r.obligatorio);

    const financieros = reqs.filter((r) => r.tipoRequisito === 'FINANCIERO');
    const internos = reqs.filter(
      (r) => r.tipoRequisito === 'INTERNO' || r.tipoRequisito === 'DECLARATIVO' || r.tipoRequisito === 'AMBIGUO',
    );
    const tieneSol = documentales.some((r) =>
      /solicitud|fut|formulario único|petitorio/i.test(r.nombre),
    );

    return {
      requisitosDocumentales: documentales,
      requisitosAdjuntables: adjuntables,
      requisitosFinancieros: financieros,
      requisitosInternos: internos,
      tieneSolicitudEspecifica: tieneSol,
      tieneRequisitosObligatoriosAdjuntables: tieneObligatoriosAdjuntables,
    };
  }, [requisitosEstructurados, fichaNormativaSeleccionada, procedimientoSeleccionado]);

  // 4. Envío y Resultados
  const [declaracionAceptada, setDeclaracionAceptada] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [errorEnvio, setErrorEnvio] = useState<string | null>(null);
  const [resultado, setResultado] = useState<ResultadoRadicacionPublica | null>(null);
  const [modalLectorBit4idAbierto, setModalLectorBit4idAbierto] = useState(false);
  const [modalInterareaAbierto, setModalInterareaAbierto] = useState(false);
  const [cantidadBien, setCantidadBien] = useState<number>(1);

  useEffect(() => {
    limpiarCacheHistoricaLectorDnie();
  }, []);

  const aplicarPerfilDniDesdeLector = (perfil: PerfilDniLector) => {
    setTipoPersona('NATURAL');
    setTipoDocumento('DNI');
    setNumeroDocumento(perfil.dni);
    setErrorDocumento(null);
    setNombres(perfil.nombres || '');
    setApellidoPaterno(perfil.apellidoPaterno || '');
    setApellidoMaterno(perfil.apellidoMaterno || '');
    setCorreo(perfil.correo || '');
    setCelular(perfil.celular || '');
    setDireccion(perfil.direccionCompleta || perfil.direccion || '');
  };

  // Inicializar y bloquear identidad del usuario si está autenticado
  useEffect(() => {
    if (!token) {
      setIdentidadBloqueada(false);
      return;
    }
    const controller = new AbortController();
    fetch('/api/v1/auth/me', {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) throw new Error('No se pudo obtener el perfil autenticado.');
        return res.json() as Promise<{
          idPersona?: string;
          numeroDocumento?: string;
          tipoDocumento?: 'DNI' | 'CE' | 'RUC';
          nombres?: string;
          apellidos?: string;
          correo?: string;
          telefono?: string;
          direccion?: string;
        }>;
      })
      .then((perfil) => {
        if (controller.signal.aborted) return;
        if (perfil.numeroDocumento && perfil.tipoDocumento) {
          setTipoPersona(perfil.tipoDocumento === 'RUC' ? 'JURIDICA' : 'NATURAL');
          setTipoDocumento(perfil.tipoDocumento);
          setNumeroDocumento(perfil.numeroDocumento);
          if (perfil.nombres) setNombres(perfil.nombres);
          if (perfil.apellidos) {
            const partes = perfil.apellidos.trim().split(/\s+/);
            if (partes.length >= 2) {
              setApellidoPaterno(partes.slice(0, -1).join(' '));
              setApellidoMaterno(partes[partes.length - 1]);
            } else {
              setApellidoPaterno(perfil.apellidos);
            }
          }
          if (perfil.correo) setCorreo((prev) => prev || perfil.correo!);
          if (perfil.telefono) setCelular((prev) => prev || perfil.telefono!);
          if (perfil.direccion) setDireccion((prev) => prev || perfil.direccion!);
          setIdentidadBloqueada(true);
        }
      })
      .catch(() => {
        // Fallback defensivo a datos de sesión en authStore
        if (usuario && usuario.nombreCompleto) {
          const partes = usuario.nombreCompleto.trim().split(/\s+/);
          if (partes.length >= 3) {
            setNombres((prev) => prev || partes.slice(0, -2).join(' '));
            setApellidoPaterno((prev) => prev || partes[partes.length - 2]);
            setApellidoMaterno((prev) => prev || partes[partes.length - 1]);
          } else if (partes.length === 2) {
            setNombres((prev) => prev || partes[0]);
            setApellidoPaterno((prev) => prev || partes[1]);
          } else {
            setNombres((prev) => prev || usuario.nombreCompleto);
          }
          if (usuario.correo) setCorreo((prev) => prev || usuario.correo);
        }
      });
    return () => controller.abort();
  }, [token, usuario]);

  // Cargar catálogo de procedimientos y preseleccionar según parámetro de URL
  useEffect(() => {
    async function cargarProcedimientos() {
      setCargandoCatalogo(true);
      try {
        const datos = await obtenerCatalogoAmpliadoMesaPartes();
        setCatalogoTupa(datos);

        if (paramProcedimiento && datos.length > 0) {
          const match = datos.find(
            (p) =>
              p.codigo?.toLowerCase() === paramProcedimiento.toLowerCase() ||
              p.registroVersionId?.toLowerCase() === paramProcedimiento.toLowerCase() ||
              p.fuente?.referenciaFila?.toLowerCase() === paramProcedimiento.toLowerCase()
          );
          if (match) {
            void handleSeleccionarProcedimiento(match);
          }
        }
      } catch (err) {
        console.error('Error al cargar catálogo TUPA:', err);
      } finally {
        setCargandoCatalogo(false);
      }
    }
    void cargarProcedimientos();
  }, [paramProcedimiento]);

  // Al seleccionar procedimiento, cargar sus requisitos estructurados
  const handleSeleccionarProcedimiento = async (proc: ProcedimientoTupa) => {
    setProcedimientoSeleccionado(proc);
    setCambiandoTramite(false);
    setRequisitosEstructurados(null);
    setAdjuntos([]);
    setCantidadBien(1);
    setErrorValidacionDocumentos(null);
    setAsunto(
      proc.categoria === 'BIEN_PRODUCTIVO'
        ? `Adquisición y autorización de salida TUPA: ${proc.denominacion}`
        : `Solicitud de ${proc.denominacion}`,
    );

    const idParaBuscar = proc.registroVersionId || proc.codigo;
    if (idParaBuscar) {
      setCargandoRequisitos(true);
      setErrorRequisitos(null);
      try {
        const res = await obtenerRequisitosProcedimiento(idParaBuscar);
        if (res && Array.isArray(res.requisitos)) {
          setRequisitosEstructurados(res);
        }
      } catch (err) {
        console.warn('No se pudieron obtener requisitos estructurados del backend:', err);
        setErrorRequisitos('No se pudieron cargar los requisitos en línea. Se presentará el formulario estándar.');
      } finally {
        setCargandoRequisitos(false);
      }
    }
  };

  const MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB por archivo individual
  const MAX_TOTAL_SIZE_BYTES = 35 * 1024 * 1024; // 35 MB total combinado para resguardar la expansión base64

  const limpiarTexto = (texto?: string | null): string => {
    if (!texto) return '';
    return texto
      .replace(/Actuaci\?n/gi, 'Actuación')
      .replace(/verificaci\?n/gi, 'verificación')
      .replace(/secretar\?a/gi, 'secretaría')
      .replace(/t\?cnica/gi, 'técnica')
      .replace(/Tesorer\?a/gi, 'Tesorería')
      .replace(/cat\?logo/gi, 'catálogo')
      .replace(/Condici\?n/gi, 'Condición')
      .replace(/instituci\?n/gi, 'institución')
      .replace(/\s+/g, ' ')
      .trim();
  };

  // Cargar archivo PDF y calcular páginas
  const handleAdjuntarArchivo = async (
    e: React.ChangeEvent<HTMLInputElement>,
    idRequisito?: string,
    nombreRequisito?: string,
    esSolicitudPrincipal?: boolean,
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      alert('Solo se admiten documentos en formato PDF.');
      return;
    }

    if (file.size > MAX_FILE_SIZE_BYTES) {
      alert('El archivo seleccionado supera el límite técnico institucional de 25 MB permitido por documento.');
      return;
    }

    const tamanoAcumulado = adjuntos
      .filter((a) => {
        if (esSolicitudPrincipal) return !a.esSolicitudPrincipal;
        if (idRequisito) return a.idRequisito !== idRequisito;
        return a.nombreArchivo !== file.name;
      })
      .reduce((acc, a) => acc + (a.archivo?.size || 0), 0);

    if (tamanoAcumulado + file.size > MAX_TOTAL_SIZE_BYTES) {
      alert('El conjunto de documentos supera el límite máximo acumulado de 35 MB permitido para la radicación digital.');
      return;
    }

    setProcesandoArchivo(true);
    setErrorValidacionDocumentos(null);
    try {
      const paginas = await contarPaginasPdfArchivo(file);

      // Convertir a base64
      const reader = new FileReader();
      reader.onload = () => {
        const res = reader.result as string;
        const base64 = res.includes(',') ? res.split(',')[1] : res;

        // Un mismo archivo (mismo contenido/SHA-256) no puede registrarse dos veces en el mismo expediente (RN-ADJ-005).
        const esMismaRanura = (a: ArchivoAdjuntoState) =>
          esSolicitudPrincipal
            ? Boolean(a.esSolicitudPrincipal)
            : idRequisito
              ? a.idRequisito === idRequisito
              : a.nombreArchivo === file.name;
        const duplicado = adjuntos.find((a) => a.base64 === base64 && !esMismaRanura(a));
        if (duplicado) {
          setErrorValidacionDocumentos(
            `El archivo «${file.name}» ya fue adjuntado en otro requisito de esta solicitud (${duplicado.nombreArchivo}). Cada requisito debe tener un PDF distinto; seleccione un archivo diferente.`,
          );
          return;
        }

        setAdjuntos((prev) => {
          // Reemplazar si ya existía para ese requisito o solicitud principal
          const sinActual = prev.filter((a) => {
            if (esSolicitudPrincipal) return !a.esSolicitudPrincipal;
            if (idRequisito) return a.idRequisito !== idRequisito;
            return a.nombreArchivo !== file.name;
          });

          const nuevo: ArchivoAdjuntoState = {
            idRequisito,
            esSolicitudPrincipal,
            nombreArchivo: nombreRequisito ? `${nombreRequisito} - ${file.name}` : file.name,
            archivo: file,
            paginas,
            folioInicio: 1,
            folioFin: paginas,
            base64,
          };

          // Ordenar: primero Solicitud Principal, luego requisitos documentales
          const todos = [...sinActual, nuevo];
          todos.sort((a, b) => {
            if (a.esSolicitudPrincipal && !b.esSolicitudPrincipal) return -1;
            if (!a.esSolicitudPrincipal && b.esSolicitudPrincipal) return 1;
            return 0;
          });

          let cursor = 0;
          return todos.map((item) => {
            const actual = {
              ...item,
              folioInicio: cursor + 1,
              folioFin: cursor + item.paginas,
            };
            cursor += item.paginas;
            return actual;
          });
        });
      };
      reader.readAsDataURL(file);
    } catch (err) {
      console.error('Error al procesar el archivo PDF:', err);
      alert('No se pudo procesar el archivo PDF. Verifique que no esté dañado o protegido con contraseña.');
    } finally {
      setProcesandoArchivo(false);
      e.target.value = '';
    }
  };

  // Generar y adjuntar (o descargar) automáticamente un PDF Oficial del IESTP "Suiza" para el requisito
  const handleGenerarPdfRequisitoSuiza = async (
    req: DtoRequisitoTupa,
    idx: number,
    descargarEnEquipo = false,
  ) => {
    setProcesandoArchivo(true);
    setErrorValidacionDocumentos(null);
    try {
      const refProc =
        procedimientoSeleccionado?.fuente?.referenciaFila ||
        procedimientoSeleccionado?.codigo ||
        'TUPA-2026';
      const nombreTitular =
        tipoPersona === 'NATURAL'
          ? `${nombres} ${apellidoPaterno} ${apellidoMaterno}`.trim()
          : razonSocial.trim() || 'NATALIA VILLACORTA MANGIA';

      const pdfGenerado = await generarPdfRequisitoOficialSuiza({
        indiceRequisito: idx,
        idRequisito: req.idRequisito,
        nombreRequisito: req.nombre,
        procedimientoDenominacion:
          procedimientoSeleccionado?.denominacion || 'Procedimiento TUPA 2026',
        codigoProcedimiento: refProc,
        titularNombre: nombreTitular || 'NATALIA VILLACORTA MANGIA',
        titularDocumento: numeroDocumento.trim() || '00117623',
        tipoDocumento: tipoDocumento || 'DNI',
        correo: correo.trim() || 'administrado@iestpsuiza.edu.pe',
      });

      const bin = atob(pdfGenerado.base64Content);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) {
        bytes[i] = bin.charCodeAt(i);
      }
      const blob = new Blob([bytes], { type: 'application/pdf' });
      const file = new File([blob], pdfGenerado.nombreArchivo, { type: 'application/pdf' });

      if (descargarEnEquipo && typeof document !== 'undefined') {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = pdfGenerado.nombreArchivo;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      }

      setAdjuntos((prev) => {
        const sinActual = prev.filter((a) => a.idRequisito !== req.idRequisito);
        const nuevo: ArchivoAdjuntoState = {
          idRequisito: req.idRequisito,
          esSolicitudPrincipal: false,
          nombreArchivo: `${req.nombre} - ${pdfGenerado.nombreArchivo}`,
          archivo: file,
          paginas: pdfGenerado.totalPaginas,
          folioInicio: 1,
          folioFin: pdfGenerado.totalPaginas,
          base64: pdfGenerado.base64Content,
        };
        const todos = [...sinActual, nuevo];
        let cursor = 0;
        return todos.map((item) => {
          const actual = {
            ...item,
            folioInicio: cursor + 1,
            folioFin: cursor + item.paginas,
          };
          cursor += item.paginas;
          return actual;
        });
      });
    } catch (err) {
      console.error('Error al generar PDF Oficial del IESTP Suiza:', err);
    } finally {
      setProcesandoArchivo(false);
    }
  };

  const handleDescargarAdjunto = (adj: ArchivoAdjuntoState) => {
    try {
      const bin = atob(adj.base64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) {
        bytes[i] = bin.charCodeAt(i);
      }
      const blob = new Blob([bytes], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = adj.archivo?.name || adj.nombreArchivo;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error('No se pudo descargar el PDF adjunto:', err);
    }
  };

  const handleRemoverAdjunto = (index: number) => {
    setAdjuntos((prev) => {
      const filtrados = prev.filter((_, i) => i !== index);
      let cursor = 0;
      return filtrados.map((item) => {
        const itemActualizado = {
          ...item,
          folioInicio: cursor + 1,
          folioFin: cursor + item.paginas,
        };
        cursor += item.paginas;
        return itemActualizado;
      });
    });
    setErrorValidacionDocumentos(null);
  };

  const esFlujoBienOServicioEspecial = Boolean(
    procedimientoSeleccionado &&
      (procedimientoSeleccionado.generaExpediente === false ||
        ['BIEN_PRODUCTIVO', 'SERVICIO_COMERCIAL', 'SERVICIO_ACADEMICO'].includes(
          procedimientoSeleccionado.categoria || '',
        )),
  );

  const handleAvanzarAPaso4 = () => {
    setErrorValidacionDocumentos(null);

    // Los bienes productivos y servicios especiales generan su Pedido / Papeleta TUPA automáticamente
    if (!esFlujoBienOServicioEspecial && requisitosDocumentales.length > 0) {
      if (!tieneSolicitudEspecifica && !tieneRequisitosObligatoriosAdjuntables && !adjuntos.some((a) => a.esSolicitudPrincipal)) {
        setErrorValidacionDocumentos(
          'Debe adjuntar la Solicitud o Escrito de Petición formal en formato PDF (Art. 113 LPAG — D.S. 006-2026-JUS) como documento principal.',
        );
        return;
      }

      // Validar requisitos documentales probatorios obligatorios (excluyendo el FUT que es automático)
      const faltantes = requisitosAdjuntables.filter(
        (r) => r.obligatorio && !adjuntos.some((a) => a.idRequisito === r.idRequisito),
      );

      if (faltantes.length > 0) {
        const nombres = faltantes.map((f) => `«${f.nombre}»`).join(', ');
        setErrorValidacionDocumentos(
          `Debe adjuntar los siguientes requisitos obligatorios antes de continuar: ${nombres}.`,
        );
        return;
      }
    }

    setPaso(4);
  };

  const totalFolios = adjuntos.reduce((acc, curr) => acc + curr.paginas, 0);

  // Enviar radicación digital
  const handleRadicar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!procedimientoSeleccionado?.registroVersionId) {
      setErrorEnvio('Debe seleccionar un procedimiento TUPA vigente.');
      return;
    }
    if (!esFlujoBienOServicioEspecial && requisitosAdjuntables.some((r) => r.obligatorio) && adjuntos.length === 0) {
      setErrorEnvio('Debe adjuntar los documentos probatorios obligatorios del procedimiento en formato PDF.');
      return;
    }
    if (!declaracionAceptada) {
      setErrorEnvio('Debe aceptar la declaración jurada de veracidad documentaria.');
      return;
    }
    if (esContextoInstitucional && !esFlujoBienOServicioEspecial) {
      setErrorEnvio('Para trámites internos entre áreas o requerimientos de abastecimiento use el botón «Trámite entre Áreas / Abastecimiento», o cambie a Contexto Personal para solicitudes personales.');
      return;
    }

    setEnviando(true);
    setErrorEnvio(null);

    let documentosParaEnvio = adjuntos.map((a) => ({
      idRequisito:
        a.idRequisito && a.idRequisito.trim() !== '' && !a.idRequisito.startsWith('norm-doc-')
          ? a.idRequisito.trim()
          : undefined,
      nombreArchivo: a.nombreArchivo,
      mimeType: 'application/pdf',
      base64Content: a.base64,
      totalPaginas: a.paginas,
    }));

    // Generar siempre automáticamente el Formulario Único de Trámite (FUT Digital — Folio 1)
    // a partir de los datos personales del Paso 1 y la solicitud del Paso 2, salvo que haya subido una solicitud manual
    const tieneSolicitudManual = adjuntos.some((a) => a.esSolicitudPrincipal);
    if (!tieneSolicitudManual) {
      try {
        const futBase64 = await generarFutDigitalBase64({
          solicitante: tipoPersona === 'NATURAL' ? `${nombres} ${apellidoPaterno} ${apellidoMaterno}`.trim() : (razonSocial || 'Administrado'),
          tipoPersona,
          tipoDocumento,
          numeroDocumento: numeroDocumento.trim(),
          correo: correo.trim().toLowerCase(),
          celular: celular.trim(),
          direccion: direccion.trim() || undefined,
          procedimiento: procedimientoSeleccionado.denominacion,
          asunto: asunto.trim(),
          cantidadAnexosDocumentales: adjuntos.length,
        });
        const reqFutBd = requisitosDocumentales.find(
          (r) => esRequisitoFutAutomatico(r) && !r.idRequisito.startsWith('norm-doc-'),
        );
        documentosParaEnvio = [
          {
            idRequisito: reqFutBd?.idRequisito,
            nombreArchivo: `Solicitud_Digital_FUT_${numeroDocumento.trim()}.pdf`,
            mimeType: 'application/pdf',
            base64Content: futBase64,
            totalPaginas: 1,
          },
          ...documentosParaEnvio,
        ];
      } catch (errFut) {
        console.warn('Fallback al generar FUT Digital automático:', errFut);
      }
    }

    const payload = {
      tipoPersona,
      tipoDocumento,
      numeroDocumento: numeroDocumento.trim(),
      nombres: tipoPersona === 'NATURAL' ? nombres.trim() : undefined,
      apellidoPaterno: tipoPersona === 'NATURAL' ? apellidoPaterno.trim() : undefined,
      apellidoMaterno: tipoPersona === 'NATURAL' ? apellidoMaterno.trim() : undefined,
      razonSocial: tipoPersona === 'JURIDICA' ? razonSocial.trim() : undefined,
      representanteLegal: tipoPersona === 'JURIDICA' ? representanteLegal.trim() : undefined,
      dniRepresentante: tipoPersona === 'JURIDICA' ? dniRepresentante.trim() : undefined,
      correo: correo.trim().toLowerCase(),
      celular: celular.trim(),
      direccion: direccion.trim() || undefined,
      asunto: asunto.trim(),
      registroVersionId: procedimientoSeleccionado.registroVersionId,
      documentos: documentosParaEnvio,
    };

    try {
      if (esFlujoBienOServicioEspecial) {
        const resBien = await apiClient.post<ResultadoRadicacionPublica>(
          '/api/v1/tramites/bienes-servicios-tupa',
          {
            ...payload,
            codigoRef: procedimientoSeleccionado.fuente?.referenciaFila || procedimientoSeleccionado.codigo,
            cantidad: cantidadBien,
          },
        );
        setResultado(resBien.data);
      } else {
        const res = await apiClient.post<ResultadoRadicacionPublica>(
          '/api/v1/tramites/mesa-partes-digital',
          payload,
        );
        setResultado(res.data);
      }
    } catch (err: any) {
      const resp = err?.problemDetails || err?.response?.data;
      let mensaje = resp?.detail || resp?.message || err?.message;
      if (resp?.invalidParams && Array.isArray(resp.invalidParams) && resp.invalidParams.length > 0) {
        const detalles = resp.invalidParams.map((p: any) => p.reason || p.message || p.name).join('. ');
        mensaje = detalles;
      }
      setErrorEnvio(mensaje || 'Ocurrió un error al procesar la radicación digital. Verifique los datos ingresados.');
    } finally {
      setEnviando(false);
    }
  };

  // Filtrado de procedimientos por texto y Jerarquía de Macroprocesos MPA (incluyendo relaciones transversales)
  const perteneceAMacroproceso = (p: ProcedimientoTupa, codMpa: CodigoMacroprocesoMpa): boolean => {
    const ref = p.fuente?.referenciaFila || p.codigo || '';
    const ficha = obtenerFichaNormativaProcedimiento(ref, undefined, p.denominacion);
    return (
      ficha.codigoMacroproceso === codMpa ||
      Boolean(ficha.macroprocesosRelacionados?.includes(codMpa))
    );
  };

  const procedimientosFiltrados = catalogoTupa.filter((p) => {
    const ref = p.fuente?.referenciaFila || p.codigo || '';
    if (macroprocesoFiltro !== 'TODOS' && !perteneceAMacroproceso(p, macroprocesoFiltro)) {
      return false;
    }
    const term = busquedaTupa.toLowerCase().trim();
    if (!term) return true;
    return (
      p.denominacion.toLowerCase().includes(term) ||
      ref.toLowerCase().includes(term)
    );
  });

  return (
    <main className="w-full bg-surface-page py-4 sm:py-6 px-4 sm:px-6 lg:px-8 text-slate-900">
      <div className="max-w-5xl mx-auto space-y-5">
        {/* Cabecera Oficial Institucional */}
        <ModuleHero
          eyebrow='Sede Digital Oficial · IESTP "Suiza" — Pucallpa, Ucayali'
          title={<>Mesa de Partes <span className="text-amber-300">Digital</span></>}
          subtitle='Presenta tus solicitudes y expedientes al IESTP "Suiza" de Pucallpa con foliación digital automática, asignación inmediata de CUT y cargo oficial con código QR.'
          illustration={<MesaPartesIllustration className="h-40 w-auto" />}
          actions={
            <>
              <Link
                to="/tupa"
                className="inline-flex items-center gap-1.5 rounded-xl border border-white bg-white px-3.5 py-1.5 text-xs font-bold text-blue-950 shadow-sm transition hover:bg-blue-50"
              >
                Ver Catálogo TUPA 2026
              </Link>
              <Link
                to="/consulta"
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-300 px-3.5 py-1.5 text-xs font-bold text-blue-950 shadow-sm transition hover:bg-amber-200"
              >
                Consultar Estado CUT
              </Link>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-white/15 px-3 py-1 text-[11px] font-bold text-white backdrop-blur">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-300 animate-pulse" />
                Recepción Digital 24/7 · Ley N° 27444
              </span>
            </>
          }
          footer={
            <p className="text-[11px] sm:text-xs text-blue-100 font-medium">
              IESTP &quot;Suiza&quot; de Pucallpa (R.D. N° 0778-2006-ED) · Av. Túpac Amaru s/n, Coronel Portillo – Ucayali · Horario hábil LPAG: Lun–Vie 08:00 a 16:30 hrs
            </p>
          }
        />

        {/* Banner directo para personal institucional que desea iniciar Trámites entre Áreas o Abastecimiento */}
        {esContextoInstitucional && !resultado && (
          <div className="rounded-2xl border-2 border-emerald-300 bg-emerald-50/90 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 shadow-xs">
            <div className="space-y-0.5">
              <p className="text-xs font-extrabold uppercase tracking-wider text-emerald-950">
                🏢 Sesión Institucional Detectada — Trámites entre Áreas y Abastecimiento
              </p>
              <p className="text-xs text-emerald-900">
                ¿Necesita solicitar <strong>Abastecimiento de Bienes/Insumos</strong> (ej. bidones de agua, papel, tóner) o derivar un <strong>Memorándum entre Carreras y Áreas</strong> del IESTP «Suiza»?
              </p>
            </div>
            <button
              type="button"
              onClick={() => setModalInterareaAbierto(true)}
              className="shrink-0 rounded-xl bg-emerald-800 hover:bg-emerald-900 px-4 py-2 text-xs font-extrabold text-white shadow-xs transition cursor-pointer"
            >
              ➕ Iniciar Trámite entre Áreas / Abastecimiento
            </button>
          </div>
        )}

        <NuevoTramiteInterareaModal
          abierto={modalInterareaAbierto}
          onCerrar={() => setModalInterareaAbierto(false)}
        />

        {/* Stepper Oficial */}
        {!resultado && (
          <section className="rounded-2xl border border-blue-100 bg-white p-4 sm:p-5 shadow-xs space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
              <span className="text-xs font-extrabold uppercase tracking-wider text-blue-950">
                Progreso de tu Solicitud Documentaria
              </span>
              <span className="inline-flex items-center rounded-full bg-blue-50 px-3 py-0.5 text-xs font-bold text-blue-900 border border-blue-200">
                Paso {paso} de 4
              </span>
            </div>
            <ProcessStepper
              steps={[
                {
                  id: '1',
                  title: 'Tus datos',
                  description: 'Identificación',
                  status: paso === 1 ? 'current' : paso > 1 ? 'completed' : 'pending',
                },
                {
                  id: '2',
                  title: 'Tu trámite',
                  description: 'Procedimiento',
                  status: paso === 2 ? 'current' : paso > 2 ? 'completed' : 'pending',
                },
                {
                  id: '3',
                  title: 'Documentos',
                  description: 'Requisitos PDF',
                  status: paso === 3 ? 'current' : paso > 3 ? 'completed' : 'pending',
                },
                {
                  id: '4',
                  title: 'Confirmación',
                  description: 'Revisión final',
                  status: paso === 4 ? 'current' : 'pending',
                },
              ]}
            />
          </section>
        )}

        {/* Formulario o Resultado */}
        {resultado ? (
          <div className="rounded-3xl border border-emerald-200 bg-emerald-50/50 p-6 sm:p-8 space-y-6 shadow-sm">
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 rounded-2xl bg-emerald-600 text-white flex items-center justify-center text-2xl font-black">
                ✓
              </div>
              <div>
                <h2 className="text-2xl font-bold text-emerald-950">
                  ¡Trámite Presentado Exitosamente!
                </h2>
                <p className="text-sm text-emerald-800">
                  Su expediente ha ingresado oficialmente a través de la Mesa de Partes Digital.
                </p>
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-emerald-100 p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <span className="text-xs text-slate-400 font-semibold uppercase">Código Único de Trámite (CUT)</span>
                  <div className="text-2xl font-black text-cyan-900 tracking-wide font-mono">
                    {resultado.cut}
                  </div>
                </div>
                <div>
                  <span className="text-xs text-slate-400 font-semibold uppercase">Folios Registrados</span>
                  <div className="text-xl font-bold text-slate-800">
                    {resultado.totalFolios} páginas foliadas
                  </div>
                </div>
                <div>
                  <span className="text-xs text-slate-400 font-semibold uppercase">Fecha y Hora Legal</span>
                  <div className="text-sm font-semibold text-slate-700">
                    {new Date(resultado.fechaRadicacionLegal).toLocaleString('es-PE')}
                  </div>
                </div>
                <div>
                  <span className="text-xs text-slate-400 font-semibold uppercase">Notificación</span>
                  <div className="text-sm font-semibold text-slate-700">
                    {correo}
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-emerald-200 bg-emerald-50/90 p-3.5 text-xs text-emerald-900 flex items-start gap-2.5 shadow-xs">
                <span className="text-base shrink-0">📧</span>
                <div className="space-y-0.5">
                  <p className="font-bold text-emerald-950">Confirmación despachada a su correo electrónico</p>
                  <p className="text-[11px] text-emerald-800">
                    Se remitió el comprobante de radicación al correo <strong>{correo}</strong> con el CUT <strong>{resultado.cut}</strong> y el enlace de seguimiento en vivo.
                  </p>
                </div>
              </div>

              {resultado.ordenPago && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-amber-900 uppercase">Orden de Pago Generada</span>
                    <span className="text-lg font-black text-amber-950 font-mono">{resultado.ordenPago.codigoPago}</span>
                  </div>
                  <p className="text-xs text-amber-800">
                    Concepto: <strong>{resultado.ordenPago.concepto}</strong> — Importe oficial: <strong>S/ {resultado.ordenPago.monto.toFixed(2)}</strong>.
                  </p>
                  <p className="text-xs text-amber-700">
                    Vence el {new Date(resultado.ordenPago.fechaVencimiento).toLocaleDateString('es-PE')}. Puede cancelar en la ventanilla de Tesorería del instituto o mediante los canales de pago autorizados.
                  </p>
                </div>
              )}

              <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-600">
                {resultado.mensajeLegal}
              </div>
            </div>

            {token ? (
              <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-4 text-xs text-blue-900 flex flex-col sm:flex-row items-center justify-between gap-3">
                <div>
                  <p className="font-bold text-blue-950">✓ Expediente vinculado a su cuenta ciudadana</p>
                  <p className="text-[11px] text-blue-800">
                    Puede revisar las actuaciones y notificaciones en tiempo real desde sus bandejas oficiales.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Link
                    to="/mis-expedientes"
                    className="px-3.5 py-2 rounded-lg bg-blue-700 text-white font-bold text-xs hover:bg-blue-800 transition"
                  >
                    Mis Expedientes
                  </Link>
                  <Link
                    to="/casilla"
                    className="px-3.5 py-2 rounded-lg border border-blue-300 bg-white text-blue-800 font-bold text-xs hover:bg-blue-50 transition"
                  >
                    Casilla Electrónica
                  </Link>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700 flex flex-col sm:flex-row items-center justify-between gap-3">
                <p>
                  ¿Desea hacer seguimiento centralizado y recibir notificaciones oficiales en línea?
                </p>
                <Link
                  to="/registro"
                  className="px-3.5 py-2 rounded-lg bg-cyan-700 text-white font-bold text-xs hover:bg-cyan-800 transition shrink-0"
                >
                  Crear mi cuenta ciudadana
                </Link>
              </div>
            )}

            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2">
              <Link
                to={`/consulta/${encodeURIComponent(resultado.cut)}?documento=${encodeURIComponent(numeroDocumento)}`}
                className="w-full sm:w-auto text-center px-6 py-3 rounded-xl bg-cyan-800 text-white font-semibold text-sm hover:bg-cyan-900 transition shadow-sm"
              >
                Ir al Seguimiento en Línea
              </Link>
              {token && (
                <Link
                  to="/mis-expedientes"
                  className="w-full sm:w-auto text-center px-6 py-3 rounded-xl bg-blue-700 text-white font-semibold text-sm hover:bg-blue-800 transition shadow-sm"
                >
                  Ver en Mis Expedientes
                </Link>
              )}
              <button
                type="button"
                onClick={() => {
                  setResultado(null);
                  setPaso(1);
                  setAdjuntos([]);
                  setProcedimientoSeleccionado(null);
                  if (!identidadBloqueada) setNumeroDocumento('');
                }}
                className="w-full sm:w-auto text-center px-5 py-3 rounded-xl border border-slate-300 bg-white text-slate-700 font-semibold text-sm hover:bg-slate-50 transition"
              >
                Presentar Otra Solicitud
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleRadicar} className="space-y-4">
            {errorEnvio && (
              <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
                <strong>Error al procesar:</strong> {errorEnvio}
              </div>
            )}

            {/* PASO 1: Tus datos personales / Datos de la entidad */}
            {paso === 1 && (
              <div className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-7 space-y-5 shadow-xs">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
                  <div className="flex items-start gap-3">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-blue-900 text-sm font-black text-white shadow-2xs">
                      1
                    </span>
                    <div>
                      <h2 className="text-lg font-bold text-slate-900 tracking-tight">
                        {identidadBloqueada
                          ? 'Verifica tus datos'
                          : tipoPersona === 'NATURAL'
                          ? 'Tus datos personales'
                          : 'Datos de la entidad o empresa'}
                      </h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {identidadBloqueada
                          ? 'Sus datos oficiales han sido precargados desde su sesión verificada.'
                          : 'Comienza indicando quién presenta la solicitud ante el IESTP "Suiza" de Pucallpa.'}
                      </p>
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-3 py-1 text-[11px] font-bold text-blue-900">
                    🔒 Protección de Datos · Ley N° 29733
                  </span>
                </div>

                {/* Selector visual segmentado de Tipo de Persona */}
                <div className="inline-flex flex-wrap rounded-xl bg-slate-100 p-1 border border-slate-200">
                  <button
                    type="button"
                    disabled={identidadBloqueada}
                    onClick={() => {
                      setTipoPersona('NATURAL');
                      setTipoDocumento('DNI');
                      setNumeroDocumento('');
                      setErrorDocumento(null);
                    }}
                    className={`rounded-lg px-4 py-2 text-xs font-bold transition ${
                      tipoPersona === 'NATURAL'
                        ? 'bg-white text-blue-950 shadow-2xs border border-slate-200/80'
                        : 'text-slate-600 hover:text-slate-900'
                    } ${identidadBloqueada ? 'cursor-not-allowed opacity-75' : 'cursor-pointer'}`}
                  >
                    👤 Persona Natural (Estudiante / Egresado / Ciudadano)
                  </button>
                  <button
                    type="button"
                    disabled={identidadBloqueada}
                    onClick={() => {
                      setTipoPersona('JURIDICA');
                      setTipoDocumento('RUC');
                      setNumeroDocumento('');
                      setErrorDocumento(null);
                    }}
                    className={`rounded-lg px-4 py-2 text-xs font-bold transition ${
                      tipoPersona === 'JURIDICA'
                        ? 'bg-white text-blue-950 shadow-2xs border border-slate-200/80'
                        : 'text-slate-600 hover:text-slate-900'
                    } ${identidadBloqueada ? 'cursor-not-allowed opacity-75' : 'cursor-pointer'}`}
                  >
                    🏢 Persona Jurídica (Empresa / Entidad)
                  </button>
                </div>

                {esContextoInstitucional && (
                  <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-900 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-2xs">
                    <div className="flex items-start gap-2.5">
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-600 text-white font-bold text-xs mt-0.5">!</span>
                      <div>
                        <strong className="font-bold text-amber-950">Sesión activa en Contexto Institucional ({usuario?.rol})</strong>
                        <p className="text-[11px] text-amber-800 mt-0.5">
                          Para radicar trámites personales como administrado y darles seguimiento en Mis Expedientes, debe operar en <strong>Contexto Personal</strong>.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await cambiarContexto('PERSONAL');
                        } catch (e) {
                          console.error('Error al cambiar a contexto personal:', e);
                        }
                      }}
                      className="shrink-0 px-3 py-1.5 rounded-lg bg-amber-700 text-white font-bold hover:bg-amber-800 transition cursor-pointer text-xs"
                    >
                      Cambiar a Contexto Personal
                    </button>
                  </div>
                )}

                {identidadBloqueada && (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 p-3 text-xs text-emerald-900 flex items-center gap-2.5">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white font-bold text-xs">✓</span>
                    <div>
                      <strong className="font-bold text-emerald-950">Identidad oficial verificada de su sesión activa</strong>
                      <p className="text-[11px] text-emerald-800">
                        Sus datos de identidad ({tipoDocumento}: {numeroDocumento}) han sido precargados conforme a su cuenta verificada. El expediente será vinculado automáticamente a su perfil para seguimiento inmediato.
                      </p>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <div className="flex items-center mb-1">
                      <label className="block text-xs font-semibold text-slate-700">Tipo de solicitante *</label>
                      <ContextualHelp
                        title="Tipo de solicitante"
                        content="Indique si realiza el trámite a título personal (persona natural) o en representación de una empresa, asociación o entidad pública (persona jurídica)."
                      />
                    </div>
                    <select
                      value={tipoPersona}
                      disabled={identidadBloqueada}
                      onChange={(e) => {
                        const val = e.target.value as 'NATURAL' | 'JURIDICA';
                        setTipoPersona(val);
                        setTipoDocumento(val === 'NATURAL' ? 'DNI' : 'RUC');
                        setNumeroDocumento('');
                        setErrorDocumento(null);
                      }}
                      className={`w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-cyan-500 ${
                        identidadBloqueada ? 'bg-slate-50 cursor-not-allowed text-slate-700' : ''
                      }`}
                    >
                      <option value="NATURAL">Persona natural</option>
                      <option value="JURIDICA">Empresa o entidad (Persona jurídica)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Tipo de Documento *</label>
                    <select
                      value={tipoDocumento}
                      disabled={identidadBloqueada}
                      onChange={(e) => {
                        const val = e.target.value as any;
                        setTipoDocumento(val);
                        setNumeroDocumento('');
                        setErrorDocumento(null);
                      }}
                      className={`w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-cyan-500 ${
                        identidadBloqueada ? 'bg-slate-50 cursor-not-allowed text-slate-700' : ''
                      }`}
                    >
                      {tipoPersona === 'NATURAL' ? (
                        <>
                          <option value="DNI">DNI</option>
                          <option value="CE">Carné de Extranjería (CE)</option>
                        </>
                      ) : (
                        <option value="RUC">RUC</option>
                      )}
                    </select>
                  </div>

                  <div className="sm:col-span-2 space-y-2">
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-semibold text-slate-700">Número de Documento *</label>
                      <span className="text-[11px] text-slate-400 font-mono">
                        {numeroDocumento.length} / {tipoDocumento === 'RUC' ? '11 dígitos' : (tipoDocumento === 'CE' ? '8-12 car.' : '8 dígitos')}
                      </span>
                    </div>
                    <input
                      type="text"
                      inputMode={tipoDocumento === 'CE' ? 'text' : 'numeric'}
                      maxLength={tipoDocumento === 'RUC' ? 11 : (tipoDocumento === 'CE' ? 12 : 8)}
                      required
                      readOnly={identidadBloqueada}
                      value={numeroDocumento}
                      onChange={(e) => {
                        if (identidadBloqueada) return;
                        const sanitizado = sanitizarNumeroDocumento(e.target.value, tipoDocumento);
                        setNumeroDocumento(sanitizado);
                        if (errorDocumento) {
                          const res = validarNumeroDocumento(sanitizado, tipoDocumento);
                          if (res.esValido) setErrorDocumento(null);
                        }
                      }}
                      onBlur={() => {
                        if (numeroDocumento && !identidadBloqueada) {
                          const val = validarNumeroDocumento(numeroDocumento, tipoDocumento);
                          if (!val.esValido) setErrorDocumento(val.mensajeError || null);
                        }
                      }}
                      placeholder={obtenerPlaceholderDocumento(tipoDocumento)}
                      className={`w-full px-3 py-2 rounded-xl border text-sm focus:ring-2 focus:ring-cyan-500 font-mono transition ${
                        identidadBloqueada
                          ? 'border-slate-200 bg-slate-50 cursor-not-allowed text-slate-700'
                          : errorDocumento
                          ? 'border-rose-400 bg-rose-50/30 text-rose-900 focus:border-rose-500 focus:ring-rose-200'
                          : 'border-slate-200 bg-white'
                      }`}
                    />
                    {errorDocumento ? (
                      <p className="mt-1 text-xs font-medium text-rose-600 flex items-center gap-1">
                        <span>⚠</span> {errorDocumento}
                      </p>
                    ) : (
                      <p className="mt-1 text-[11px] text-slate-500">
                        {obtenerTextoAyudaDocumento(tipoDocumento)}
                      </p>
                    )}
                  </div>

                  {tipoPersona === 'NATURAL' ? (
                    <>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">Nombres *</label>
                        <input
                          type="text"
                          required
                          value={nombres}
                          onChange={(e) => setNombres(e.target.value)}
                          placeholder="Ej. Rick"
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-cyan-500 bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">Apellido Paterno *</label>
                        <input
                          type="text"
                          required
                          value={apellidoPaterno}
                          onChange={(e) => setApellidoPaterno(e.target.value)}
                          placeholder="Ej. Grimes"
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-cyan-500 bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">Apellido Materno</label>
                        <input
                          type="text"
                          value={apellidoMaterno}
                          onChange={(e) => setApellidoMaterno(e.target.value)}
                          placeholder="Ej. Villa"
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-cyan-500 bg-white"
                        />
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="sm:col-span-2">
                        <label className="block text-xs font-semibold text-slate-700 mb-1">Razón Social *</label>
                        <input
                          type="text"
                          required
                          readOnly={identidadBloqueada}
                          value={razonSocial}
                          onChange={(e) => {
                            if (!identidadBloqueada) setRazonSocial(e.target.value);
                          }}
                          className={`w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-cyan-500 ${
                            identidadBloqueada ? 'bg-slate-50 cursor-not-allowed text-slate-700' : ''
                          }`}
                        />
                      </div>
                      <div>
                        <div className="flex items-center mb-1">
                          <label className="block text-xs font-semibold text-slate-700">Representante legal *</label>
                          <ContextualHelp
                            title="Representante legal"
                            content="Nombre y apellidos de la persona acreditada con facultades de representación legal inscritas en SUNARP o poder formal ante la institución."
                          />
                        </div>
                        <input
                          type="text"
                          required
                          readOnly={identidadBloqueada}
                          value={representanteLegal}
                          onChange={(e) => {
                            if (!identidadBloqueada) setRepresentanteLegal(e.target.value);
                          }}
                          className={`w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-cyan-500 ${
                            identidadBloqueada ? 'bg-slate-50 cursor-not-allowed text-slate-700' : ''
                          }`}
                        />
                      </div>
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="block text-xs font-semibold text-slate-700">DNI del Representante *</label>
                          <span className="text-[11px] text-slate-400 font-mono">{dniRepresentante.length} / 8 dígitos</span>
                        </div>
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={8}
                          required
                          readOnly={identidadBloqueada}
                          value={dniRepresentante}
                          onChange={(e) => {
                            if (identidadBloqueada) return;
                            const sanitizado = sanitizarNumeroDocumento(e.target.value, 'DNI');
                            setDniRepresentante(sanitizado);
                            if (errorDniRepresentante) {
                              const res = validarNumeroDocumento(sanitizado, 'DNI');
                              if (res.esValido) setErrorDniRepresentante(null);
                            }
                          }}
                          onBlur={() => {
                            if (dniRepresentante) {
                              const val = validarNumeroDocumento(dniRepresentante, 'DNI');
                              if (!val.esValido) setErrorDniRepresentante(val.mensajeError || null);
                            }
                          }}
                          placeholder="45872315"
                          className={`w-full px-3 py-2 rounded-xl border text-sm focus:ring-2 focus:ring-cyan-500 font-mono transition ${
                            errorDniRepresentante
                              ? 'border-rose-400 bg-rose-50/30 text-rose-900 focus:border-rose-500 focus:ring-rose-200'
                              : 'border-slate-200 bg-white'
                          }`}
                        />
                        {errorDniRepresentante ? (
                          <p className="mt-1 text-xs font-medium text-rose-600 flex items-center gap-1">
                            <span>⚠</span> {errorDniRepresentante}
                          </p>
                        ) : (
                          <p className="mt-1 text-[11px] text-slate-500">Ingresa los 8 dígitos del DNI</p>
                        )}
                      </div>
                    </>
                  )}

                  <div>
                    <div className="flex items-center mb-1">
                      <label className="block text-xs font-semibold text-slate-700">Correo para avisos y constancias *</label>
                      <ContextualHelp
                        title="Notificaciones oficiales"
                        content="A esta casilla electrónica enviaremos el cargo digital de presentación, el código CUT y las comunicaciones oficiales emitidas por la institución."
                      />
                    </div>
                    <input
                      type="email"
                      required
                      value={correo}
                      onChange={(e) => setCorreo(e.target.value)}
                      placeholder="ejemplo@correo.com"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-cyan-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Número de teléfono celular *</label>
                    <input
                      type="tel"
                      required
                      value={celular}
                      onChange={(e) => setCelular(e.target.value)}
                      placeholder="987654321"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-cyan-500"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Dirección o domicilio</label>
                    <input
                      type="text"
                      value={direccion}
                      onChange={(e) => setDireccion(e.target.value)}
                      placeholder="Av. Ucayali 123, Pucallpa"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-cyan-500"
                    />
                  </div>
                </div>

                <div className="flex justify-end pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      const valDoc = validarNumeroDocumento(numeroDocumento, tipoDocumento);
                      if (!valDoc.esValido) {
                        setErrorDocumento(valDoc.mensajeError || 'Documento inválido.');
                        return;
                      }
                      if (tipoPersona === 'JURIDICA') {
                        const valDniRep = validarNumeroDocumento(dniRepresentante, 'DNI');
                        if (!valDniRep.esValido) {
                          setErrorDniRepresentante(valDniRep.mensajeError || 'DNI de representante inválido.');
                          return;
                        }
                      }
                      if (!correo || !celular) {
                        alert('Por favor complete los campos obligatorios de identificación y contacto.');
                        return;
                      }
                      setErrorDocumento(null);
                      setErrorDniRepresentante(null);
                      setPaso(2);
                    }}
                    className="px-6 py-2.5 rounded-xl bg-cyan-800 text-white font-semibold text-sm hover:bg-cyan-900 transition"
                  >
                    Continuar: Elegir trámite →
                  </button>
                </div>
              </div>
            )}

            {/* PASO 2: Tu trámite */}
            {paso === 2 && (
              <div className="rounded-2xl border border-slate-200/90 bg-white p-4 sm:p-6 space-y-4 shadow-2xs">
                <div>
                  <h2 className="text-lg font-bold text-slate-900 tracking-tight">Tu trámite</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Selecciona el procedimiento en el catálogo institucional y describe el motivo de tu solicitud.
                  </p>
                </div>

                {!procedimientoSeleccionado || cambiandoTramite ? (
                  <div className="space-y-4">
                    {/* Filtro de Jerarquía por Macroproceso del Régimen Académico (MPA — RVM 103-2022 MV5 / D.S. 010-2017) */}
                    <div className="rounded-xl border border-indigo-100 bg-indigo-50/40 p-3 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-extrabold uppercase tracking-wider text-indigo-950">
                          🏛️ Jerarquía del Régimen Académico (MPA · RVM 103-2022 MV5 · Ley 30512 · D.S. 010-2017)
                        </span>
                        <span className="text-[11px] font-semibold text-indigo-700">
                          {procedimientosFiltrados.length} procedimientos disponibles
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => setMacroprocesoFiltro('TODOS')}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                            macroprocesoFiltro === 'TODOS'
                              ? 'bg-indigo-900 text-white shadow-2xs'
                              : 'bg-white text-slate-700 border border-slate-200 hover:border-indigo-300'
                          }`}
                        >
                          Todos los Macroprocesos ({catalogoTupa.length})
                        </button>
                        {MACROPROCESOS_MPA_REGIMEN_ACADEMICO.map((mp) => {
                          const cantidadMpa = catalogoTupa.filter((p) => perteneceAMacroproceso(p, mp.codigo)).length;
                          return (
                            <button
                              key={mp.codigo}
                              type="button"
                              onClick={() => setMacroprocesoFiltro(mp.codigo)}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                                macroprocesoFiltro === mp.codigo
                                  ? 'bg-indigo-900 text-white shadow-2xs'
                                  : 'bg-white text-slate-700 border border-slate-200 hover:border-indigo-300'
                              }`}
                            >
                              {mp.numero} · {mp.nombreCorto.replace(/^\d+\.\s*/, '')} ({cantidadMpa})
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Buscar en el catálogo de trámites</label>
                      <input
                        type="text"
                        value={busquedaTupa}
                        onChange={(e) => setBusquedaTupa(e.target.value)}
                        placeholder="Escriba el nombre del trámite (ej. certificado, constancia, rectificación)..."
                        className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-cyan-500"
                      />
                    </div>

                    <div className="max-h-72 overflow-y-auto space-y-2 border border-slate-100 rounded-2xl p-2 bg-slate-50/50">
                      {cargandoCatalogo ? (
                        <div className="p-4 text-center text-xs text-slate-400">Cargando catálogo de trámites...</div>
                      ) : procedimientosFiltrados.length === 0 ? (
                        <div className="p-4 text-center text-xs text-slate-400">No se encontraron trámites coincidentes.</div>
                      ) : (
                        procedimientosFiltrados.map((proc) => {
                          const sel = procedimientoSeleccionado?.registroVersionId === proc.registroVersionId;
                          const refCodigo = proc.fuente?.referenciaFila || proc.codigo || '';
                          const ficha = obtenerFichaNormativaProcedimiento(refCodigo, undefined, proc.denominacion);
                          const etiquetaTramite = proc.codigo && !proc.codigo.toLowerCase().includes('fila')
                            ? proc.codigo
                            : refCodigo.toUpperCase() || 'Trámite Oficial';

                          return (
                            <div
                              key={proc.registroVersionId || proc.id}
                              onClick={() => handleSeleccionarProcedimiento(proc)}
                              className={`p-3 rounded-xl border cursor-pointer transition flex items-start justify-between gap-3 ${
                                sel
                                  ? 'border-cyan-600 bg-cyan-50 text-cyan-950 font-bold'
                                  : 'border-white bg-white hover:border-cyan-200 text-slate-800'
                              }`}
                            >
                              <div className="space-y-1 min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-[11px] text-cyan-800 font-bold font-mono">{etiquetaTramite}</span>
                                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-800 border border-indigo-200">
                                    {ficha.macroprocesoNombre}
                                  </span>
                                  {(ficha.requisitosDocumentalesPdf?.length ?? 0) > 0 ? (
                                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-50 text-amber-900 border border-amber-300">
                                      ✨ FUT Digital + 📎 Adjuntar {ficha.requisitosDocumentalesPdf!.filter((r) => r.obligatorio).length} PDF(s)
                                    </span>
                                  ) : (
                                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200">
                                      ✨ FUT Digital Automático (Sin PDFs adicionales)
                                    </span>
                                  )}
                                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-slate-100 text-slate-700">
                                    {ficha.instrumentoRector}
                                  </span>
                                </div>
                                <div className="text-sm font-semibold">{proc.denominacion}</div>
                                <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                  <span>⚖️ {ficha.baseLegalEspecifica}</span>
                                  <span>•</span>
                                  <span>🏛️ Instruye: {ficha.organoInstructorLey30512}</span>
                                </div>
                              </div>
                              <div className="text-right shrink-0">
                                <span className="inline-block px-2.5 py-1 rounded-md text-xs font-bold bg-slate-100 text-slate-800 border border-slate-200">
                                  {proc.monto || 'Gratuito'}
                                </span>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>

                    {cambiandoTramite && procedimientoSeleccionado && (
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => setCambiandoTramite(false)}
                          className="text-xs text-slate-500 hover:text-slate-800 underline font-medium"
                        >
                          Cancelar cambio y mantener trámite seleccionado
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="rounded-2xl border border-cyan-200 bg-cyan-50/70 p-4 sm:p-5 space-y-4 shadow-2xs">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <span className="text-[11px] font-bold text-cyan-800 uppercase tracking-wider block">
                          Trámite seleccionado:
                        </span>
                        <h3 className="text-base font-extrabold text-cyan-950">
                          {procedimientoSeleccionado.denominacion}
                        </h3>
                        <p className="text-xs text-cyan-800">
                          Tarifa oficial: <strong>{procedimientoSeleccionado.monto || 'Gratuito'}</strong> • Plazo legal: <strong>30 días hábiles</strong>
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold px-3 py-1.5 rounded-xl bg-white text-cyan-900 border border-cyan-200 shadow-2xs">
                          Tarifa: {procedimientoSeleccionado.monto || 'Gratuito'}
                        </span>
                        <button
                          type="button"
                          onClick={() => setCambiandoTramite(true)}
                          className="text-xs font-semibold px-3 py-1.5 rounded-xl border border-cyan-300 bg-white hover:bg-cyan-100/70 text-cyan-900 transition shadow-2xs cursor-pointer"
                        >
                          Cambiar trámite
                        </button>
                      </div>
                    </div>

                    {/* Ficha de Jerarquía Normativa e Institucional del Trámite (Ley 30512 · D.S. 010-2017 · RVM 103-2022 CBC I) */}
                    {fichaNormativaSeleccionada && (
                      <div className="rounded-xl border border-indigo-200 bg-white p-3.5 space-y-3 text-xs shadow-2xs">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                          <span className="font-extrabold text-indigo-950 uppercase tracking-wider text-[11px]">
                            🏛️ Jerarquía Normativa y Flujo Institucional del Procedimiento
                          </span>
                          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-50 text-indigo-900 border border-indigo-200">
                            {fichaNormativaSeleccionada.macroprocesoNombre}
                          </span>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-100">
                            <span className="text-[10px] font-bold uppercase text-slate-400 block">
                              Nivel 1 · Instrumento de Gestión (Art. 137 / CBC I RVM 103-2022)
                            </span>
                            <span className="font-bold text-slate-800">
                              {fichaNormativaSeleccionada.instrumentoRector}
                            </span>
                          </div>
                          <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-100">
                            <span className="text-[10px] font-bold uppercase text-slate-400 block">
                              Nivel 2 · Órgano Instructor (Art. 29 Ley 30512)
                            </span>
                            <span className="font-bold text-slate-800">
                              {fichaNormativaSeleccionada.organoInstructorLey30512}
                            </span>
                          </div>
                          <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-100">
                            <span className="text-[10px] font-bold uppercase text-slate-400 block">
                              Nivel 3 · Base Legal Específica
                            </span>
                            <span className="font-semibold text-slate-800">
                              {fichaNormativaSeleccionada.baseLegalEspecifica}
                            </span>
                          </div>
                          <div className="p-2.5 rounded-lg bg-emerald-50/60 border border-emerald-200">
                            <span className="text-[10px] font-bold uppercase text-emerald-700 block">
                              Acto Resolutivo / Producto Oficial
                            </span>
                            <span className="font-bold text-emerald-950">
                              {fichaNormativaSeleccionada.actoSalida}
                            </span>
                          </div>
                        </div>

                        {fichaNormativaSeleccionada.reglaEspecialNormativa && (
                          <div className="rounded-lg border border-amber-200 bg-amber-50/80 p-2.5 text-[11px] text-amber-950">
                            <strong>⚖️ Regla Normativa Obligatoria:</strong> {fichaNormativaSeleccionada.reglaEspecialNormativa}
                          </div>
                        )}

                        <div className="pt-1 border-t border-slate-100">
                          <span className="text-[10px] font-bold uppercase text-slate-500 block mb-1.5">
                            Ruta Jerárquica de Atención en el IESTP &quot;Suiza&quot;:
                          </span>
                          {procedimientoSeleccionado?.categoria === 'BIEN_PRODUCTIVO' ? (
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold text-slate-700">
                              <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-900 border border-emerald-200">1. Pago en Tesorería + Boleta A5</span>
                              <span>→</span>
                              <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200">2. Unidad Administrativa (ADM)</span>
                              <span>→</span>
                              <span className="px-2 py-0.5 rounded bg-orange-50 text-orange-900 border border-orange-200">3. Proyectos Productivos / Agropecuaria (PROD)</span>
                              <span>→</span>
                              <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-900 border border-amber-200">4. Abastecimiento y Patrimonio (Papeleta 3 Firmas)</span>
                              <span>→</span>
                              <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-900 border border-blue-200">5. Supervisión de Salida - Vigilancia (VIG)</span>
                            </div>
                          ) : (
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold text-slate-700">
                              <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200">1. Mesa de Partes (CUT y Foliación)</span>
                              <span>→</span>
                              <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200">2. Tesorería (Tasa RDR Art. 98)</span>
                              <span>→</span>
                              <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-900 border border-blue-200">3. Subdirección / Secretaría Académica</span>
                              <span>→</span>
                              <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-900 border border-indigo-200">4. {fichaNormativaSeleccionada.organoInstructorLey30512}</span>
                              <span>→</span>
                              <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-900 border border-emerald-200">5. Dirección General (Firma Digital / RD)</span>
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {procedimientoSeleccionado?.categoria === 'BIEN_PRODUCTIVO' && (
                      <div className="rounded-xl border border-amber-300 bg-amber-50/70 p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs">
                        <div>
                          <p className="font-extrabold text-amber-950">
                            📦 Cantidad del Bien Productivo Solicitado (TUPA Pág. 2-3)
                          </p>
                          <p className="text-[11px] text-amber-900">
                            El importe de la Orden de Pago en Tesorería se calculará automáticamente según la cantidad solicitada.
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <label className="font-bold text-amber-950">Cantidad:</label>
                          <input
                            type="number"
                            min={1}
                            max={500}
                            value={cantidadBien}
                            onChange={(e) => setCantidadBien(Math.max(1, Number(e.target.value || 1)))}
                            className="w-24 rounded-lg border border-amber-400 bg-white px-2.5 py-1.5 text-center text-sm font-black text-slate-900"
                          />
                        </div>
                      </div>
                    )}

                    <div className="pt-3 border-t border-cyan-200/70">
                      <div className="flex items-center mb-1">
                        <label className="block text-xs font-semibold text-slate-700">
                          ¿Qué solicita en este trámite? (Asunto) *
                        </label>
                        <ContextualHelp
                          title="Asunto de la solicitud"
                          content="Escriba un resumen breve y claro de su pedido (por ejemplo: 'Solicito emisión de certificado de estudios del ciclo IV de Contabilidad')."
                        />
                      </div>
                      <textarea
                        required
                        rows={2}
                        value={asunto}
                        onChange={(e) => setAsunto(e.target.value)}
                        placeholder="Describa brevemente el objeto de su petición..."
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-cyan-500 bg-white"
                      />
                    </div>
                  </div>
                )}

                <div className="flex justify-between pt-2">
                  <button
                    type="button"
                    onClick={() => setPaso(1)}
                    className="px-4 py-2 rounded-xl border border-slate-200 text-slate-600 text-sm hover:bg-slate-50"
                  >
                    ← Volver
                  </button>
                  <button
                    type="button"
                    disabled={!procedimientoSeleccionado || !asunto.trim()}
                    onClick={() => setPaso(3)}
                    className="px-6 py-2.5 rounded-xl bg-cyan-800 text-white font-semibold text-sm hover:bg-cyan-900 transition disabled:opacity-50"
                  >
                    Continuar: Adjuntar documentos →
                  </button>
                </div>
              </div>
            )}

            {/* PASO 3: Documentos */}
            {paso === 3 && (
              <div className="rounded-2xl border border-slate-200/90 bg-white p-4 sm:p-6 space-y-4 shadow-2xs">
                <div>
                  <div className="flex items-center">
                    <h2 className="text-lg font-bold text-slate-900 tracking-tight">Documentos y requisitos</h2>
                    <ContextualHelp
                      title="Documentos en formato PDF"
                      content="Adjunte cada documento en archivo PDF legible (máximo 25 MB). El sistema organizará y foliará las páginas de manera automática para su expediente oficial."
                    />
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Presenta los documentos requeridos para tu trámite. El sistema organizará la foliación oficial en orden correlativo.
                  </p>
                </div>

                {/* Banner de procedimiento seleccionado + Requisitos Normativos D.S. 010-2017-MINEDU Cap. VIII */}
                {procedimientoSeleccionado && (
                  <div className="rounded-2xl border border-cyan-200 bg-cyan-50/70 p-3.5 space-y-3 shadow-2xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-[11px] font-bold text-cyan-800 uppercase tracking-wider block">
                          Trámite Seleccionado:
                        </span>
                        <p className="text-sm font-extrabold text-cyan-950">
                          {procedimientoSeleccionado.denominacion}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold px-2.5 py-1 rounded-lg bg-cyan-100 text-cyan-900 border border-cyan-200">
                          Tarifa: {procedimientoSeleccionado.monto || 'Gratuito'}
                        </span>
                        <span className="text-xs font-semibold px-2.5 py-1 rounded-lg bg-white text-slate-700 border border-slate-200">
                          Plazo: 30 días hábiles
                        </span>
                      </div>
                    </div>

                    {fichaNormativaSeleccionada && (
                      <div className="rounded-xl border border-indigo-200 bg-white p-3 space-y-2 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-bold text-indigo-950">
                            ⚖️ Requisitos y Reglas del Régimen Académico ({fichaNormativaSeleccionada.baseLegalEspecifica})
                          </span>
                          <span className="text-[11px] font-semibold text-indigo-700">
                            {fichaNormativaSeleccionada.instrumentoRector}
                          </span>
                        </div>
                        <ul className="list-disc pl-4 space-y-1 text-[11px] text-slate-700">
                          {fichaNormativaSeleccionada.requisitosNormativosDs010.map((reqNorm, idxNorm) => (
                            <li key={idxNorm}>{reqNorm}</li>
                          ))}
                        </ul>
                        {fichaNormativaSeleccionada.reglaEspecialNormativa && (
                          <div className="rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-[11px] text-amber-950">
                            <strong>Regla Especial D.S. 010-2017-MINEDU:</strong> {fichaNormativaSeleccionada.reglaEspecialNormativa}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Estados de carga o error de requisitos */}
                {cargandoRequisitos && (
                  <div className="flex items-center gap-2 p-3 bg-cyan-50 border border-cyan-200 rounded-xl text-xs text-cyan-800 animate-pulse">
                    <span className="animate-spin">●</span>
                    <span>Consultando requisitos oficiales del catálogo TUPA...</span>
                  </div>
                )}
                {errorRequisitos && (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-800">
                    <span>ℹ️ {errorRequisitos}</span>
                  </div>
                )}

                {/* SECCIÓN 1: Solicitud en FUT Digital generada automáticamente con los Pasos 1 y 2 */}
                {requisitosDocumentales.length > 0 && tieneRequisitosObligatoriosAdjuntables && !tieneSolicitudEspecifica && (
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 space-y-2 shadow-2xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white text-xs font-black">
                          ✓
                        </span>
                        <span className="text-xs font-extrabold text-emerald-950 uppercase tracking-wide">
                          1. Formulario Único de Trámite (FUT Digital — Art. 113 LPAG)
                        </span>
                      </div>
                      <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-900 border border-emerald-300">
                        ✓ Generado Automáticamente (Folio 1)
                      </span>
                    </div>
                    <p className="text-xs text-emerald-900 leading-relaxed pl-8">
                      Sus datos personales ingresados en el <strong>Paso 1</strong> (DNI, nombres, apellidos, correo, teléfono y dirección) y la fundamentación de su pedido del <strong>Paso 2</strong> conforman oficialmente su <strong>Solicitud en FUT Digital</strong> dirigida al Director General del IESTP &quot;Suiza&quot;. <strong>No necesita subir ningún archivo PDF para el FUT</strong>; solo adjunte a continuación los documentos probatorios específicos del trámite.
                    </p>
                  </div>
                )}

                {requisitosDocumentales.length > 0 && !tieneSolicitudEspecifica && !tieneRequisitosObligatoriosAdjuntables && (
                  <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3 shadow-2xs">
                    <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-2">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-slate-900">
                            1. Solicitud o Escrito de Petición (Documento Principal)
                          </span>
                          <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded bg-rose-100 text-rose-700 border border-rose-200">
                            Obligatorio *
                          </span>
                        </div>
                        <p className="text-[11px] font-medium text-slate-500">
                          Base legal: Art. 113 del TUO de la Ley N° 27444 (LPAG — D.S. N.° 006-2026-JUS)
                        </p>
                      </div>
                      <span className="text-[11px] font-mono text-slate-400">Formato PDF (Máx. 25 MB)</span>
                    </div>
                    <p className="text-xs text-slate-600">
                      Documento formal en formato PDF dirigido al IESTP Suiza donde expone de manera clara y fundamentada su petitorio (motivo del trámite, hechos y solicitud concreta).
                    </p>

                    {adjuntos.find((a) => a.esSolicitudPrincipal) ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 bg-emerald-50/60 p-3 rounded-xl border border-emerald-200">
                        <div className="flex items-center gap-2 overflow-hidden">
                          <span className="text-emerald-700 font-bold text-xs">✓ PDF Adjuntado:</span>
                          <span className="text-xs font-bold text-slate-800 truncate max-w-xs sm:max-w-md">
                            {adjuntos.find((a) => a.esSolicitudPrincipal)?.nombreArchivo}
                          </span>
                          <span className="text-xs bg-emerald-100 text-emerald-900 px-2 py-0.5 rounded font-mono font-bold">
                            Folio {adjuntos.find((a) => a.esSolicitudPrincipal)?.folioInicio} al {adjuntos.find((a) => a.esSolicitudPrincipal)?.folioFin} ({adjuntos.find((a) => a.esSolicitudPrincipal)?.paginas} {adjuntos.find((a) => a.esSolicitudPrincipal)?.paginas === 1 ? 'pág' : 'págs'})
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const idx = adjuntos.findIndex((a) => a.esSolicitudPrincipal);
                            if (idx !== -1) handleRemoverAdjunto(idx);
                          }}
                          className="text-xs text-rose-600 hover:text-rose-800 hover:underline font-semibold"
                        >
                          Quitar
                        </button>
                      </div>
                    ) : (
                      <label className="flex items-center justify-center p-3.5 border-2 border-dashed border-cyan-300 rounded-xl cursor-pointer hover:border-cyan-600 bg-cyan-50/30 hover:bg-cyan-50/60 transition">
                        <span className="text-xs text-cyan-900 font-bold">
                          + Adjuntar Solicitud en PDF (Obligatorio)
                        </span>
                        <input
                          type="file"
                          accept=".pdf,application/pdf"
                          className="hidden"
                          onChange={(e) =>
                            handleAdjuntarArchivo(
                              e,
                              undefined,
                              `Solicitud - ${procedimientoSeleccionado?.denominacion || 'Trámite'}`,
                              true,
                            )
                          }
                        />
                      </label>
                    )}
                  </div>
                )}

                {/* SECCIÓN 2: Requisitos Documentales Específicos del Catálogo TUPA */}
                {requisitosDocumentales.length > 0 ? (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                        Requisitos Documentales Específicos del Trámite
                      </h3>
                      <span className="text-xs font-semibold text-slate-500">
                        {adjuntos.filter((a) => a.idRequisito && requisitosAdjuntables.some((r) => r.idRequisito === a.idRequisito)).length} de {requisitosAdjuntables.length} documento(s) probatorio(s) adjuntado(s)
                      </span>
                    </div>

                    {requisitosDocumentales.map((req, idx) => {
                      const esFutAuto = esRequisitoFutAutomatico(req);
                      const adjunto = adjuntos.find((a) => a.idRequisito === req.idRequisito);
                      const esObligatorio = req.obligatorio;
                      const numeroItem = tieneSolicitudEspecifica ? idx + 1 : idx + 2;

                      if (esFutAuto) {
                        return (
                          <div
                            key={req.idRequisito}
                            className="p-4 rounded-2xl border border-emerald-200 bg-emerald-50/60 space-y-2 shadow-2xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white text-[11px] font-black">
                                  ✓
                                </span>
                                <span className="text-xs font-bold text-emerald-950">
                                  {numeroItem}. {req.nombre}
                                </span>
                              </div>
                              <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-900 border border-emerald-300">
                                ✓ FUT Digital Automático (Folio 1 — Pasos 1 y 2)
                              </span>
                            </div>
                            <p className="text-xs text-emerald-900 pl-7">
                              Cubierto automáticamente con los datos personales que llenaste en el <strong>Paso 1</strong> y la solicitud del <strong>Paso 2</strong>. No necesitas adjuntar un archivo PDF para el FUT.
                            </p>
                          </div>
                        );
                      }

                      return (
                        <div
                          key={req.idRequisito}
                          className={`p-4 rounded-2xl border transition space-y-2.5 ${
                            adjunto
                              ? 'border-emerald-300 bg-emerald-50/30'
                              : esObligatorio
                              ? 'border-slate-200 bg-white hover:border-cyan-300'
                              : 'border-slate-200 bg-slate-50/50'
                          }`}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="space-y-0.5">
                              <div className="flex items-center gap-2">
                                <span className="text-xs font-bold text-slate-900">
                                  {numeroItem}. {req.nombre}
                                </span>
                                {esObligatorio ? (
                                  <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded bg-rose-100 text-rose-700 border border-rose-200">
                                    Obligatorio *
                                  </span>
                                ) : (
                                  <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200">
                                    Opcional
                                  </span>
                                )}
                              </div>
                            </div>
                            <span className="text-[11px] font-mono text-slate-400">Formato PDF (Máx. 25 MB)</span>
                          </div>

                          {req.descripcion && (
                            <p className="text-xs text-slate-600">{req.descripcion}</p>
                          )}

                          {/* Descarga de plantilla oficial si existe archivo válido y activo */}
                          {req.anexo && req.anexo.esDescargable && req.anexo.activo && (
                            <div className="pt-1">
                              <a
                                href={`/api/v1/tramites/tupa/anexos/${encodeURIComponent(req.anexo.codigo)}/descargar`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 text-xs font-semibold text-cyan-800 hover:text-cyan-950 underline"
                              >
                                <span>📥</span> Descargar plantilla oficial: {req.anexo.nombre} (.pdf)
                              </a>
                            </div>
                          )}

                          {adjunto ? (
                            <div className="flex flex-wrap items-center justify-between gap-2 bg-emerald-50/60 p-3 rounded-xl border border-emerald-200">
                              <div className="flex items-center gap-2 overflow-hidden">
                                <span className="text-emerald-700 font-bold text-xs">✓ PDF Adjuntado:</span>
                                <span className="text-xs font-bold text-slate-800 truncate max-w-xs sm:max-w-md">
                                  {adjunto.nombreArchivo}
                                </span>
                                <span className="text-xs bg-emerald-100 text-emerald-900 px-2 py-0.5 rounded font-mono font-bold">
                                  Folio {adjunto.folioInicio} al {adjunto.folioFin} ({adjunto.paginas} {adjunto.paginas === 1 ? 'pág' : 'págs'})
                                </span>
                              </div>
                              <div className="flex items-center gap-3">
                                <button
                                  type="button"
                                  onClick={() => handleDescargarAdjunto(adjunto)}
                                  className="text-xs text-blue-800 hover:text-blue-950 hover:underline font-bold"
                                >
                                  📥 Descargar PDF Oficial
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleRemoverAdjunto(adjuntos.indexOf(adjunto))}
                                  className="text-xs text-rose-600 hover:text-rose-800 hover:underline font-semibold"
                                >
                                  Quitar
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                              <label className="flex items-center justify-center p-3 border-2 border-dashed border-slate-300 rounded-xl cursor-pointer hover:border-cyan-500 bg-white transition">
                                <span className="text-xs text-cyan-900 font-semibold">
                                  + Adjuntar PDF para este requisito {esObligatorio ? '(Obligatorio)' : '(Opcional)'}
                                </span>
                                <input
                                  type="file"
                                  accept=".pdf,application/pdf"
                                  className="hidden"
                                  onChange={(e) => handleAdjuntarArchivo(e, req.idRequisito, req.nombre, false)}
                                />
                              </label>
                              <button
                                type="button"
                                onClick={() => void handleGenerarPdfRequisitoSuiza(req, idx, false)}
                                className="flex items-center justify-center gap-1.5 p-3 rounded-xl border border-blue-200 bg-blue-50/80 hover:bg-blue-100 text-xs font-bold text-blue-950 transition shadow-2xs cursor-pointer"
                              >
                                <span>⚡</span>
                                <span>Generar y Adjuntar PDF Oficial IESTP Suiza</span>
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="rounded-2xl border border-sky-200 bg-gradient-to-br from-sky-50/70 via-white to-blue-50/40 p-4 sm:p-5 space-y-3 shadow-2xs">
                    <div className="flex items-start gap-3">
                      <span className="text-xl">✨</span>
                      <div>
                        <h4 className="text-xs font-bold uppercase tracking-wider text-sky-950">
                          Trámite 100% Digital Simplificado (Sin requisitos documentales adicionales)
                        </h4>
                        <p className="text-[11px] text-sky-800 mt-0.5">
                          Conforme al TUPA oficial vigente, este procedimiento no exige que adjunte documentos externos ni solicitudes escaneadas obligatorias.
                        </p>
                      </div>
                    </div>
                    <div className="p-3 bg-white/80 border border-sky-100 rounded-xl text-xs text-slate-700 space-y-1">
                      <p>
                        Sus datos de identificación y petitorio registrados en este formulario constituyen formalmente su <strong>Solicitud Digital Oficial (FUT Digital — Art. 113 LPAG)</strong>.
                      </p>
                      <p className="text-[11px] text-slate-500">
                        El sistema generará automáticamente su expediente y cargo digital con 1 folio certificado. Puede continuar directamente al paso de confirmación.
                      </p>
                    </div>

                    {/* Adjunto opcional para el administrado si desea presentar sustento voluntario */}
                    {adjuntos.length > 0 ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 bg-emerald-50/60 p-3 rounded-xl border border-emerald-200">
                        <div className="flex items-center gap-2 overflow-hidden">
                          <span className="text-emerald-700 font-bold text-xs">✓ Documento opcional adjuntado:</span>
                          <span className="text-xs font-bold text-slate-800 truncate max-w-xs sm:max-w-md">
                            {adjuntos[0].nombreArchivo}
                          </span>
                          <span className="text-xs bg-emerald-100 text-emerald-900 px-2 py-0.5 rounded font-mono font-bold">
                            Folio {adjuntos[0].folioInicio} al {adjuntos[0].folioFin}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoverAdjunto(0)}
                          className="text-xs text-rose-600 hover:text-rose-800 hover:underline font-semibold"
                        >
                          Quitar
                        </button>
                      </div>
                    ) : (
                      <label className="flex items-center justify-center p-3 border border-dashed border-sky-300 rounded-xl cursor-pointer hover:border-sky-500 bg-sky-50/40 hover:bg-sky-50/70 transition">
                        <span className="text-xs text-sky-900 font-semibold">
                          + Adjuntar documento o sustento adicional (Opcional)
                        </span>
                        <input
                          type="file"
                          accept=".pdf,application/pdf"
                          className="hidden"
                          onChange={(e) =>
                            handleAdjuntarArchivo(
                              e,
                              undefined,
                              `Sustento Opcional - ${procedimientoSeleccionado?.denominacion || 'Trámite'}`,
                              true,
                            )
                          }
                        />
                      </label>
                    )}
                  </div>
                )}

                {/* SECCIÓN 3: Requisitos Financieros y Gestión de Pago */}
                {(requisitosFinancieros.length > 0 || (procedimientoSeleccionado && procedimientoSeleccionado.monto && procedimientoSeleccionado.monto !== 'Gratuito')) && (
                  <div className="rounded-2xl border border-sky-200 bg-sky-50/50 p-4 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-base">💳</span>
                        <h3 className="text-xs font-bold uppercase tracking-wider text-sky-950">
                          Información Financiera y Orden de Pago Oficial
                        </h3>
                      </div>
                      <span className="text-xs font-extrabold px-2.5 py-0.5 rounded bg-sky-100 text-sky-900 border border-sky-200">
                        Tarifa: {procedimientoSeleccionado?.monto || 'Gratuito'}
                      </span>
                    </div>

                    <div className="text-xs text-sky-900 space-y-1">
                      {requisitosFinancieros.map((rf) => (
                        <p key={rf.idRequisito} className="font-semibold">
                          • {limpiarTexto(rf.nombre)}: {limpiarTexto(rf.descripcion) || 'Tasa oficial liquidada mediante orden de pago en Tesorería.'}
                        </p>
                      ))}
                      <p className="text-slate-600 text-[11px] pt-1">
                        <strong>Aviso importante:</strong> La orden de pago oficial se generará automáticamente tras la radicación digital de su solicitud. Podrá cancelarla en la ventanilla de Tesorería del IESTP Suiza o a través de los canales autorizados. <em>El pago previo no es obligatorio para presentar su trámite.</em>
                      </p>
                    </div>

                    {/* Opción voluntaria de adjuntar comprobante previo si el usuario ya canceló */}
                    {requisitosFinancieros.length > 0 && (() => {
                      const reqFin = requisitosFinancieros[0];
                      const adjFin = adjuntos.find((a) => a.idRequisito === reqFin.idRequisito);

                      return (
                        <div className="pt-2 border-t border-sky-200/60">
                          <p className="text-[11px] font-semibold text-sky-950 mb-1.5">
                            ¿Ya canceló el derecho previamente en caja o banco? (Opcional):
                          </p>
                          {adjFin ? (
                            <div className="flex items-center justify-between bg-white p-2.5 rounded-xl border border-sky-200">
                              <div className="flex items-center gap-2">
                                <span className="text-xs font-bold text-emerald-700">✓ Comprobante previo:</span>
                                <span className="text-xs font-semibold text-slate-800 truncate max-w-xs">
                                  {adjFin.nombreArchivo}
                                </span>
                                <span className="text-xs bg-sky-100 text-sky-900 px-2 py-0.5 rounded font-mono font-bold">
                                  Folio {adjFin.folioInicio} al {adjFin.folioFin}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => handleRemoverAdjunto(adjuntos.indexOf(adjFin))}
                                className="text-xs text-rose-600 hover:underline font-semibold"
                              >
                                Quitar
                              </button>
                            </div>
                          ) : (
                            <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-sky-300 bg-white hover:bg-sky-50 text-xs font-semibold text-sky-900 cursor-pointer transition">
                              <span>+ Adjuntar Comprobante de Pago previo (Opcional)</span>
                              <input
                                type="file"
                                accept=".pdf,application/pdf"
                                className="hidden"
                                onChange={(e) => handleAdjuntarArchivo(e, reqFin.idRequisito, 'Comprobante de Pago', false)}
                              />
                            </label>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                )}

                {/* SECCIÓN 4: Actuaciones y Verificaciones Internas */}
                {requisitosInternos.length > 0 && (
                  <div className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4 space-y-2">
                    <div className="flex items-center gap-2">
                      <span className="text-base">🏛️</span>
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                        Actuaciones y Verificaciones Internas Institucionales
                      </h3>
                    </div>
                    <div className="text-xs text-slate-600 space-y-1">
                      {requisitosInternos.map((ri) => (
                        <div key={ri.idRequisito} className="flex items-start gap-1.5">
                          <span className="text-slate-400 font-bold">•</span>
                          <div>
                            <span className="font-bold text-slate-800">{limpiarTexto(ri.nombre)}:</span>{' '}
                            <span>
                              {limpiarTexto(ri.descripcion) ||
                                'Actuación o verificación interna institucional. No requiere trámite del administrado.'}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Alerta de validación de documentos */}
                {errorValidacionDocumentos && (
                  <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 font-medium flex items-center gap-2">
                    <span className="text-base">⚠️</span>
                    <span>{errorValidacionDocumentos}</span>
                  </div>
                )}

                {/* Resumen de Foliación Automática */}
                {adjuntos.length > 0 && (
                  <div className="rounded-2xl border border-cyan-200 bg-cyan-50/70 p-4 space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center">
                        <span className="text-xs font-bold text-cyan-950 uppercase tracking-wide">
                          Foliación oficial de su expediente
                        </span>
                        <ContextualHelp
                          title="¿Qué es la foliación?"
                          content="De acuerdo con la Ley N° 27444, cada página del expediente debe numerarse correlativamente desde la primera hasta la última para garantizar la integridad de los actuados."
                        />
                      </div>
                      <span className="text-sm font-black text-cyan-900">
                        Total: {totalFolios} {totalFolios === 1 ? 'folio' : 'folios'}
                      </span>
                    </div>
                    <ul className="text-xs text-cyan-900 space-y-1">
                      {adjuntos.map((a, idx) => (
                        <li key={idx} className="flex justify-between border-b border-cyan-100/60 pb-1">
                          <span className="truncate max-w-sm">{a.nombreArchivo}</span>
                          <span className="font-mono font-bold">
                            F. {a.folioInicio} a {a.folioFin} ({a.paginas} {a.paginas === 1 ? 'pág' : 'págs'})
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="flex justify-between pt-2">
                  <button
                    type="button"
                    onClick={() => setPaso(2)}
                    className="px-4 py-2 rounded-xl border border-slate-200 text-slate-600 text-sm hover:bg-slate-50"
                  >
                    ← Volver
                  </button>
                  <button
                    type="button"
                    disabled={
                      procesandoArchivo ||
                      (requisitosDocumentales.length > 0 && (
                        (!tieneSolicitudEspecifica && !tieneRequisitosObligatoriosAdjuntables && !adjuntos.some((a) => a.esSolicitudPrincipal)) ||
                        requisitosAdjuntables.some((r) => r.obligatorio && !adjuntos.some((a) => a.idRequisito === r.idRequisito))
                      ))
                    }
                    onClick={handleAvanzarAPaso4}
                    className="px-6 py-2.5 rounded-xl bg-cyan-800 text-white font-semibold text-sm hover:bg-cyan-900 transition disabled:opacity-50"
                  >
                    Continuar: Revisar y presentar →
                  </button>
                </div>
              </div>
            )}

            {/* PASO 4: Confirmación */}
            {paso === 4 && (
              <div className="rounded-2xl border border-slate-200/90 bg-white p-4 sm:p-6 space-y-4 shadow-2xs">
                <div>
                  <h2 className="text-lg font-bold text-slate-900 tracking-tight">Confirmación de la solicitud</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Verifica cuidadosamente tus datos y documentos antes de enviar la solicitud formal.
                  </p>
                </div>

                <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 space-y-3 text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <span className="text-slate-400 font-semibold">Solicitante:</span>
                      <div className="font-bold text-slate-800">
                        {tipoPersona === 'NATURAL' ? `${nombres} ${apellidoPaterno} ${apellidoMaterno}` : razonSocial}
                      </div>
                    </div>
                    <div>
                      <span className="text-slate-400 font-semibold">{tipoDocumento}:</span>
                      <div className="font-bold text-slate-800 font-mono">{numeroDocumento}</div>
                    </div>
                    <div>
                      <span className="text-slate-400 font-semibold">Correo de Notificación:</span>
                      <div className="font-bold text-slate-800">{correo}</div>
                    </div>
                    <div>
                      <span className="text-slate-400 font-semibold">Procedimiento:</span>
                      <div className="font-bold text-slate-800">{procedimientoSeleccionado?.denominacion}</div>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-200 space-y-1.5">
                    <div className="flex justify-between items-center">
                      <span className="text-slate-600 font-semibold">Total de páginas foliadas:</span>
                      <span className="text-sm font-black text-cyan-900 font-mono">
                        {adjuntos.length === 0 ? '1 folio (FUT Digital)' : `${totalFolios} ${totalFolios === 1 ? 'folio' : 'folios'}`}
                      </span>
                    </div>
                    <ul className="text-[11px] text-slate-500 space-y-0.5">
                      {adjuntos.length === 0 ? (
                        <li className="flex justify-between">
                          <span className="truncate max-w-xs sm:max-w-md">• Solicitud_Digital_FUT.pdf (Generado digitalmente)</span>
                          <span className="font-mono font-bold text-slate-700">F. 1 a 1 (1 pág)</span>
                        </li>
                      ) : (
                        adjuntos.map((a, i) => (
                          <li key={i} className="flex justify-between">
                            <span className="truncate max-w-xs sm:max-w-md">• {a.nombreArchivo}</span>
                            <span className="font-mono font-bold text-slate-700">
                              F. {a.folioInicio} a {a.folioFin} ({a.paginas} {a.paginas === 1 ? 'pág' : 'págs'})
                            </span>
                          </li>
                        ))
                      )}
                    </ul>
                  </div>
                </div>

                <div className="p-4 rounded-2xl border border-cyan-200 bg-cyan-50/50 space-y-2">
                  <label className="flex items-start gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={declaracionAceptada}
                      onChange={(e) => setDeclaracionAceptada(e.target.checked)}
                      className="mt-0.5 rounded text-cyan-800 focus:ring-cyan-500 w-4 h-4"
                    />
                    <span className="text-xs text-slate-700 leading-relaxed">
                      <strong>Declaración Jurada de Veracidad:</strong> Declaro bajo juramento que los datos y
                      documentos adjuntos corresponden a la verdad, sujetándome a las sanciones administrativas y
                      penales previstas en el TUO de la Ley N° 27444. Acepto recibir notificaciones en el correo electrónico consignado.
                    </span>
                  </label>
                </div>

                <div className="flex justify-between items-center pt-2">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setPaso(3)}
                  >
                    ← Modificar Archivos
                  </Button>
                  <Button
                    type="submit"
                    variant="primary"
                    size="md"
                    disabled={enviando || !declaracionAceptada}
                    isLoading={enviando}
                    loadingText="Registrando trámite..."
                  >
                    Presentar trámite
                  </Button>
                </div>
              </div>
            )}
          </form>
        )}

        {/* Diálogo Institucional de Procesamiento Documental */}
        {enviando && (
          <div
            role="status"
            aria-live="polite"
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
          >
            <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl border border-slate-200 text-center space-y-4 animate-in fade-in zoom-in-95 duration-150">
              <div className="mx-auto flex justify-center">
                <MesaPartesIllustration className="h-28 w-auto" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">Procesando radicación digital</h3>
                <p className="text-xs text-slate-500 mt-0.5">Sistema de Gestión Documentaria — IESTP Suiza</p>
              </div>
              <div className="space-y-2 text-xs text-slate-700 text-left bg-slate-50 p-3.5 rounded-xl border border-slate-200/80">
                <p className="flex items-center gap-2 text-emerald-700 font-semibold">
                  <span>✓</span> Validando información y requisitos
                </p>
                <p className="flex items-center gap-2 text-suiza-primary font-semibold">
                  <span className="animate-pulse">●</span> Registrando expediente y foliación
                </p>
                <p className="flex items-center gap-2 text-slate-400">
                  <span>○</span> Generando Código Único de Trámite (CUT)
                </p>
              </div>
              <p className="text-[11px] text-slate-400 italic">
                Por favor no cierre la ventana mientras se completa la radicación.
              </p>
            </div>
          </div>
        )}

        <LectorDnieBit4idModal
          abierto={modalLectorBit4idAbierto}
          onCerrar={() => setModalLectorBit4idAbierto(false)}
          onAplicarDatosEnFormulario={aplicarPerfilDniDesdeLector}
          dniInicialConsulta={numeroDocumento}
        />
      </div>
    </main>
  );
}
