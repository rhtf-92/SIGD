import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ShieldCheck, FileDown, AlertTriangle, Clock, CheckCircle2 } from 'lucide-react';
import { apiClient } from '../../api/client';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';

interface DetalleEnlaceTemporal {
  cut: string;
  tipoTramite: string | null;
  numeroResolucion: string | null;
  cvd: string | null;
  expiraEn: string;
  requiereVerificacionTitular: boolean;
}

interface RespuestaDescargaTemporal {
  downloadUrl: string;
  nombreArchivo: string;
  numeroResolucion: string | null;
  sha256: string | null;
  cvd: string | null;
  tamanoBytes: number | null;
  expiraEnSegundos: number;
}

export default function EntregaSeguraPage() {
  const { token = '' } = useParams<{ token: string }>();
  const [cargando, setCargando] = useState(true);
  const [detalle, setDetalle] = useState<DetalleEnlaceTemporal | null>(null);
  const [errorEnlace, setErrorEnlace] = useState<{ code?: string; message: string } | null>(null);

  const [documentoIdentidad, setDocumentoIdentidad] = useState('');
  const [correo, setCorreo] = useState('');
  const [validando, setValidando] = useState(false);
  const [errorDescarga, setErrorDescarga] = useState<string | null>(null);
  const [descargaOk, setDescargaOk] = useState<RespuestaDescargaTemporal | null>(null);

  useEffect(() => {
    let activo = true;
    const cargar = async () => {
      setCargando(true);
      setErrorEnlace(null);
      try {
        const res = await apiClient.get<DetalleEnlaceTemporal>(
          `/api/v1/entrega-segura/${encodeURIComponent(token)}`,
        );
        if (activo) setDetalle(res.data);
      } catch (err: any) {
        if (!activo) return;
        const status = err?.response?.status;
        const data = err?.response?.data;
        if (status === 410 || data?.code === 'ENLACE_CADUCADO') {
          setErrorEnlace({
            code: 'ENLACE_CADUCADO',
            message: data?.message || 'Este enlace temporal ha caducado o fue revocado.',
          });
        } else {
          setErrorEnlace({
            code: 'NO_DISPONIBLE',
            message: data?.detail || data?.message || 'El enlace de entrega no es válido o no existe.',
          });
        }
      } finally {
        if (activo) setCargando(false);
      }
    };
    if (token) void cargar();
    else {
      setCargando(false);
      setErrorEnlace({ message: 'Falta el token de verificación en el enlace.' });
    }
    return () => {
      activo = false;
    };
  }, [token]);

  const handleVerificarYDescargar = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorDescarga(null);

    const docLimpio = documentoIdentidad.trim().replace(/[-\s]/g, '');
    if (docLimpio.length < 8) {
      setErrorDescarga('Ingrese su número de documento de identidad válido (DNI/CE/RUC).');
      return;
    }

    setValidando(true);
    try {
      const res = await apiClient.post<RespuestaDescargaTemporal>(
        `/api/v1/entrega-segura/${encodeURIComponent(token)}/descargar`,
        {
          documentoIdentidad: docLimpio,
          ...(correo.trim() ? { correo: correo.trim().toLowerCase() } : {}),
        },
      );
      setDescargaOk(res.data);

      const link = document.createElement('a');
      link.href = res.data.downloadUrl;
      link.download = res.data.nombreArchivo || 'resolucion.pdf';
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch (err: any) {
      const status = err?.response?.status;
      const data = err?.response?.data;
      if (status === 410 || data?.code === 'ENLACE_CADUCADO') {
        setErrorEnlace({
          code: 'ENLACE_CADUCADO',
          message: data?.message || 'El enlace temporal ha caducado.',
        });
      } else {
        setErrorDescarga(
          data?.detail ||
            data?.message ||
            'No se pudo validar su identidad o el documento no se encuentra disponible.',
        );
      }
    } finally {
      setValidando(false);
    }
  };

  return (
    <main className="min-h-screen bg-surface-page py-8 px-4 sm:px-6 text-slate-900">
      <div className="max-w-xl mx-auto space-y-6">
        <header className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs space-y-2">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">
            <ShieldCheck className="h-3.5 w-3.5 text-suiza-primary" />
            Entrega Digital Segura — IESTP «Suiza»
          </div>
          <h1 className="text-xl font-bold text-slate-900">
            Descarga Verificada de Resultado Oficial
          </h1>
          <p className="text-xs text-slate-600 leading-relaxed">
            Por protección de datos personales (Ley N° 29733), valide su titularidad antes de acceder al documento resolutivo.
          </p>
        </header>

        {cargando && (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            Verificando vigencia del enlace temporal...
          </div>
        )}

        {!cargando && errorEnlace && (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="h-6 w-6 text-rose-600 shrink-0 mt-0.5" />
              <div>
                <h2 className="text-base font-bold text-rose-950">
                  {errorEnlace.code === 'ENLACE_CADUCADO' ? 'Enlace Temporal Caducado' : 'Enlace No Disponible'}
                </h2>
                <p className="text-xs text-rose-800 mt-1">{errorEnlace.message}</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 pt-2">
              <Link
                to="/consulta"
                className="inline-flex items-center rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 transition"
              >
                Ir a Consulta Pública CUT
              </Link>
              <Link
                to="/login"
                className="inline-flex items-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition"
              >
                Ingresar o vincular cuenta SIGD
              </Link>
            </div>
          </div>
        )}

        {!cargando && !errorEnlace && detalle && (
          <section className="rounded-2xl border border-slate-200 bg-white p-6 space-y-5 shadow-xs">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <span className="text-slate-400 font-semibold uppercase block text-[10px]">Expediente (CUT)</span>
                <span className="font-mono font-bold text-slate-900 text-sm">{detalle.cut}</span>
              </div>
              <div>
                <span className="text-slate-400 font-semibold uppercase block text-[10px]">Resolución</span>
                <span className="font-mono font-semibold text-slate-800">
                  {detalle.numeroResolucion || 'Emitida'}
                </span>
              </div>
              {detalle.tipoTramite && (
                <div className="sm:col-span-2">
                  <span className="text-slate-400 font-semibold uppercase block text-[10px]">Procedimiento</span>
                  <span className="font-medium text-slate-800">{detalle.tipoTramite}</span>
                </div>
              )}
              <div className="sm:col-span-2 flex items-center gap-1.5 text-[11px] text-amber-800">
                <Clock className="h-3.5 w-3.5 shrink-0" />
                <span>Enlace vigente hasta: {new Date(detalle.expiraEn).toLocaleString('es-PE')}</span>
              </div>
            </div>

            {descargaOk && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 space-y-2 text-xs">
                <div className="flex items-center gap-2 font-bold text-emerald-900">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  Identidad verificada y archivo listo
                </div>
                <p className="text-emerald-800">
                  Si la descarga no inició automáticamente, utilice el siguiente enlace temporal (900 segundos):
                </p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <a
                    href={descargaOk.downloadUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    download={descargaOk.nombreArchivo}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 font-semibold text-white hover:bg-emerald-800 transition"
                  >
                    <FileDown className="h-3.5 w-3.5" /> Descargar PDF ({descargaOk.nombreArchivo})
                  </a>
                  {descargaOk.cvd && (
                    <Link
                      to={`/validador-cvd?cvd=${encodeURIComponent(descargaOk.cvd)}`}
                      className="inline-flex items-center rounded-lg border border-emerald-300 bg-white px-3 py-1.5 font-semibold text-emerald-900 hover:bg-emerald-100 transition"
                    >
                      Verificar CVD →
                    </Link>
                  )}
                </div>
                {descargaOk.sha256 && (
                  <p className="font-mono text-[10px] text-emerald-700 break-all pt-1">
                    SHA-256: {descargaOk.sha256}
                  </p>
                )}
              </div>
            )}

            <form onSubmit={handleVerificarYDescargar} className="space-y-4">
              <Input
                id="doc-titular"
                label="Documento de identidad del titular (DNI / CE / RUC) *"
                value={documentoIdentidad}
                onChange={(e) => setDocumentoIdentidad(e.target.value)}
                placeholder="Ej. 45678901"
                required
              />
              <Input
                id="correo-titular"
                type="email"
                label="Correo electrónico verificado (confirmación adicional)"
                value={correo}
                onChange={(e) => setCorreo(e.target.value)}
                placeholder="ejemplo@correo.com"
              />

              {errorDescarga && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800" role="alert">
                  {errorDescarga}
                </div>
              )}

              <Button
                type="submit"
                variant="primary"
                className="w-full"
                isLoading={validando}
                loadingText="Validando identidad..."
              >
                <FileDown className="h-4 w-4 mr-1.5" />
                Verificar identidad y descargar documento PDF
              </Button>
            </form>
          </section>
        )}
      </div>
    </main>
  );
}
