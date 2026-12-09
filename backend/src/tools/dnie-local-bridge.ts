import crypto from 'node:crypto';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import {
  consultarEstadoLectorWindows,
  firmarBytesConWindowsKsp,
} from '../domains/docucore/lectorWindowsPcSc.service.js';
import { validarAlgoritmoYVerificarFirma } from '../domains/docucore/dnieFirma.service.js';

const PUERTO = Number(process.env.DNIE_BRIDGE_PORT ?? 4789);
const HOST = '127.0.0.1';
const CACHE_ESTADO_TTL_MS = 4000;

type EstadoLectorBridgePayload = {
  estado:
    | 'LECTOR_NO_PRESENTE'
    | 'LECTOR_PRESENTE_SIN_TARJETA'
    | 'TARJETA_PRESENTE'
    | 'CERTIFICADO_VALIDO'
    | 'BRIDGE_NO_DISPONIBLE';
  mensaje: string;
  lectorNombre?: string;
  tarjetaDetectada: boolean;
  certificados: Array<{
    id: string;
    subject: string;
    issuer: string;
    serialNumber: string;
    thumbprint: string;
    validFrom: string;
    validTo: string;
    dni: string | null;
    nombreCompleto: string;
    algoritmo: string;
    esVigente: boolean;
    pem: string;
  }>;
};

let estadoCache: { payload: EstadoLectorBridgePayload; expiraEn: number } | null = null;
let estadoEnVuelo: Promise<EstadoLectorBridgePayload> | null = null;

async function obtenerEstadoLectorCacheado(): Promise<EstadoLectorBridgePayload> {
  const ahora = Date.now();
  if (estadoCache && estadoCache.expiraEn > ahora) {
    return estadoCache.payload;
  }
  if (estadoEnVuelo) {
    return estadoEnVuelo;
  }

  estadoEnVuelo = (async () => {
    const estado = await consultarEstadoLectorWindows();
    let estadoBridge: EstadoLectorBridgePayload['estado'] = 'LECTOR_NO_PRESENTE';

    if (estado.estado === 'ENTORNO_SIN_PCSC_WINDOWS') {
      estadoBridge = 'BRIDGE_NO_DISPONIBLE';
    } else if (estado.estado === 'CERTIFICADO_VALIDO') {
      estadoBridge = 'CERTIFICADO_VALIDO';
    } else if (estado.estado === 'TARJETA_PRESENTE') {
      estadoBridge = 'TARJETA_PRESENTE';
    } else if (estado.estado === 'LECTOR_PRESENTE_SIN_TARJETA') {
      estadoBridge = 'LECTOR_PRESENTE_SIN_TARJETA';
    }

    const payload: EstadoLectorBridgePayload = {
      estado: estadoBridge,
      mensaje: estado.mensaje,
      lectorNombre: estado.lectorNombre ?? undefined,
      tarjetaDetectada: estado.tarjetaDetectada,
      certificados: estado.certificados.map((c) => ({
        id: c.id,
        subject: c.subject,
        issuer: c.issuer,
        serialNumber: c.serialNumber,
        thumbprint: c.thumbprint,
        validFrom: c.validFrom,
        validTo: c.validTo,
        dni: c.dni,
        nombreCompleto: c.nombreCompleto,
        algoritmo: c.algoritmo,
        esVigente: c.esVigente,
        pem: c.pem,
      })),
    };

    estadoCache = {
      payload,
      expiraEn: Date.now() + CACHE_ESTADO_TTL_MS,
    };
    return payload;
  })();

  try {
    return await estadoEnVuelo;
  } finally {
    estadoEnVuelo = null;
  }
}

const ORIGENES_PERMITIDOS_BASE = [
  'https://sigd-suiza.duckdns.org',
  'http://localhost:5174',
  'http://localhost:5173',
  'http://127.0.0.1:5174',
  'http://127.0.0.1:5173',
];

function obtenerOrigenesPermitidos(): Set<string> {
  const extras = (process.env.DNIE_BRIDGE_ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  return new Set([...ORIGENES_PERMITIDOS_BASE, ...extras]);
}

function aplicarCabecerasCors(req: IncomingMessage, res: ServerResponse): boolean {
  const origin = req.headers.origin;
  const permitidos = obtenerOrigenesPermitidos();

  if (origin) {
    if (!permitidos.has(origin)) {
      return false;
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }

  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
  return true;
}

function responderJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

async function leerJsonBody(req: IncomingMessage, maxBytes = 65536): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw Object.assign(new Error('Payload demasiado grande para el puente DNIe.'), { status: 413 });
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

const server = http.createServer(async (req, res) => {
  const corsOk = aplicarCabecerasCors(req, res);
  if (!corsOk) {
    responderJson(res, 403, { code: 'ORIGEN_NO_PERMITIDO', message: 'Origen no autorizado en puente local DNIe.' });
    return;
  }

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  const url = new URL(req.url ?? '/', `http://${HOST}:${PUERTO}`);

  try {
    if (req.method === 'GET' && (url.pathname === '/estado' || url.pathname === '/health')) {
      const payload = await obtenerEstadoLectorCacheado();
      responderJson(res, 200, payload);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/firmar') {
      estadoCache = null;
      const body = await leerJsonBody(req);
      const hashRaw = String(body.hashSha256 ?? body.hashHex ?? '').trim();
      if (!/^[0-9a-fA-F]{64}$/.test(hashRaw)) {
        responderJson(res, 400, {
          code: 'HASH_INVALIDO',
          message: 'Se requiere hashSha256 hexadecimal válido de 64 caracteres.',
        });
        return;
      }

      const thumbRaw = String(body.thumbprint ?? body.certificadoId ?? '').trim();
      const thumbObjetivo = /^[0-9a-fA-F]{40,64}$/.test(thumbRaw) ? thumbRaw.toLowerCase() : undefined;

      const firmado = await firmarBytesConWindowsKsp({
        payloadBytes: Buffer.from(hashRaw, 'hex'),
        thumbprint: thumbObjetivo,
      });

      const certObj = new crypto.X509Certificate(firmado.certificadoPem);
      const firmaValida = validarAlgoritmoYVerificarFirma(
        hashRaw,
        firmado.firmaB64,
        certObj,
        firmado.algoritmo,
      );
      if (!firmaValida) {
        responderJson(res, 422, {
          code: 'FIRMA_HARDWARE_NO_VERIFICABLE',
          message: 'La firma devuelta por el chip no superó la verificación criptográfica RSA-SHA256.',
        });
        return;
      }

      responderJson(res, 200, {
        hashSha256: hashRaw.toLowerCase(),
        firmaB64: firmado.firmaB64,
        certificadoPem: firmado.certificadoPem,
        algoritmo: firmado.algoritmo,
        proveedor: 'WINDOWS_SMARTCARD_KSP',
        thumbprint: firmado.thumbprint,
        dniTitular: firmado.dni,
        nombreTitular: firmado.nombreCompleto,
        lectorNombre: firmado.lectorNombre,
      });
      return;
    }

    responderJson(res, 404, { code: 'RUTA_NO_ENCONTRADA', message: 'Endpoint no disponible en puente local DNIe.' });
  } catch (err: unknown) {
    const e = err as { status?: number; statusCode?: number; code?: string; message?: string };
    const status = e?.status ?? e?.statusCode ?? 500;
    responderJson(res, status, {
      code: e?.code ?? 'ERROR_PUENTE_DNIE',
      message: e?.message ?? 'Error inesperado en puente local DNIe Windows.',
    });
  }
});

server.listen(PUERTO, HOST, () => {
  console.log(`[DNIE_BRIDGE] Puente local Windows PC/SC activo en http://${HOST}:${PUERTO}`);
  console.log(`[DNIE_BRIDGE] Orígenes autorizados: ${[...obtenerOrigenesPermitidos()].join(', ')}`);
});
