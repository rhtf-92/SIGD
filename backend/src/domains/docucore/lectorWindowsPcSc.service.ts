import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { AppError } from '../../shared/domain/errors/index.js';
import {
  ensamblarCmsSignedDataConFirmaExterna,
  inyectarCmsEnPdfIncremental,
  prepararRevisionIncrementalPdfPadesConEstampa,
} from './padesIncremental.util.js';

const execFileAsync = promisify(execFile);

const MARCADOR_INICIO = '__SIGD_PCSC_JSON_START__';
const MARCADOR_FIN = '__SIGD_PCSC_JSON_END__';

export interface CertificadoSmartCardWindows {
  id: string;
  subject: string;
  issuer: string;
  serialNumber: string;
  thumbprint: string;
  validFrom: string;
  validTo: string;
  dni: string;
  nombreCompleto: string;
  algoritmo: string;
  esVigente: boolean;
  provider: string;
  esFirmaDnie: boolean;
  pem: string;
}

export interface EstadoLectorPcScWindows {
  ok: true;
  enNubeSinUsbServidor: boolean;
  integracionPendiente: boolean;
  lectorConectado: boolean;
  lectorNombre: string | null;
  lectoresDetectados: string[];
  instanciaUsbActiva: string | null;
  claveRegistroWindows: string | null;
  grupoPCSC: string | null;
  protocolo: string | null;
  atrChip: string | null;
  estado:
    | 'LECTOR_NO_PRESENTE'
    | 'LECTOR_PRESENTE_SIN_TARJETA'
    | 'TARJETA_MUTE_MAL_INSERTADA'
    | 'TARJETA_PRESENTE'
    | 'CERTIFICADO_VALIDO'
    | 'ENTORNO_SIN_PCSC_WINDOWS';
  estadoRanura: string;
  tarjetaDetectada: boolean;
  tarjetaMalInsertada: boolean;
  escritorioWindows: string | null;
  escritorioInteractivoVisible: boolean;
  certificadoChip: {
    dni: string;
    nombreCompleto: string;
    issuer: string;
    serialNumber: string;
    thumbprint: string;
    validFrom: string;
    validTo: string;
    esVigente: boolean;
  } | null;
  certificados: CertificadoSmartCardWindows[];
  timestamp: string;
  mensaje: string;
}

export interface TitularTarjetaDnieLeido {
  dni: string;
  digitoVerificador: string;
  cuiCompleto: string;
  nombres: string;
  apellidoPaterno: string;
  apellidoMaterno: string;
  fechaNacimiento: string;
  sexo: string;
  estadoCivil: string;
  nacionalidad: string;
  fechaEmision: string;
  fechaCaducidad: string;
  numeroTarjeta: string;
  can: string;
  ubigeoNacimiento: string;
  departamento: string;
  provincia: string;
  distrito: string;
  direccion: string;
  direccionCompleta: string;
  grupoVotacion: string;
  mrzLinea1: string;
  mrzLinea2: string;
  mrzLinea3: string;
  correo: string;
  celular: string;
  rolInstitucional?: string;
  encontradoEnPadron?: boolean;
  certificadoThumbprint: string;
  certificadoIssuer: string;
  atrChip: string;
}

export interface ResultadoFirmaWindowsKsp {
  hashSha256: string;
  firmaB64: string;
  certificadoPem: string;
  certificadosCadenaPem: string[];
  thumbprint: string;
  subject: string;
  issuer: string;
  dni: string;
  nombreCompleto: string;
  algoritmo: 'SHA256withRSA';
  proveedor: 'WINDOWS_SMARTCARD_KSP';
  lectorNombre: string;
  instanciaUsbActiva: string | null;
}

export interface RespuestaPowerShellRaw {
  scardRc: number;
  desktopName?: string;
  readers: Array<{
    name: string;
    eventState: number;
    cardPresent: boolean;
    mute: boolean;
    atrHex: string | null;
  }>;
  pnpReaders: Array<{
    Status?: string;
    FriendlyName?: string;
    InstanceId?: string;
  }>;
  certs: Array<{
    Subject: string;
    Issuer: string;
    SerialNumber: string;
    Thumbprint: string;
    NotBefore: string;
    NotAfter: string;
    Provider: string;
    KeyUsage?: string;
    RawB64: string;
    ChainB64: string[];
  }>;
}

function derB64APem(b64: string): string {
  const lineas = b64.replace(/\s+/g, '').match(/.{1,64}/g) ?? [];
  return `-----BEGIN CERTIFICATE-----\n${lineas.join('\n')}\n-----END CERTIFICATE-----`;
}

function extraerCampoRdnSubject(subject: string, claves: string[]): string {
  const alt = claves.map((k) => k.replace(/\./g, '\\.')).join('|');
  const reQuoted = new RegExp(`(?:^|,\\s*|/)\\s*(?:${alt})="([^"]+)"`, 'i');
  const mQ = reQuoted.exec(subject);
  if (mQ?.[1]?.trim()) return mQ[1].trim();
  const rePlain = new RegExp(`(?:^|,\\s*|/)\\s*(?:${alt})=([^,/\\n]+)`, 'i');
  const mP = rePlain.exec(subject);
  return mP?.[1]?.trim() ?? '';
}

export function extraerDniYNombreDeSubject(subject: string): {
  dni: string;
  nombreCompleto: string;
  apellidos: string;
  nombres: string;
} {
  // Nota: en certificados RENIEC "S=" es Provincia/Departamento y "SN=" es Apellidos.
  const sn = extraerCampoRdnSubject(subject, ['SN', 'SURNAME', 'OID.2.5.4.4', '2.5.4.4']);
  const given = extraerCampoRdnSubject(subject, ['G', 'GN', 'GIVENNAME', 'OID.2.5.4.42', '2.5.4.42']);
  const cn = extraerCampoRdnSubject(subject, ['CN']);
  const serialMatch = extraerCampoRdnSubject(subject, ['SERIALNUMBER', 'OID.2.5.4.5', '2.5.4.5']);

  let dni = '';
  const serialLimpio = serialMatch.replace(/^(?:DNI|PNOPE|IDCPE)[:\-\s]*/i, '').trim();
  if (/^\d{8}$/.test(serialLimpio)) {
    dni = serialLimpio;
  } else {
    const matchCn = /\b(\d{8})\b/.exec(cn) ?? /\b(\d{8})\b/.exec(subject);
    if (matchCn) dni = matchCn[1];
  }

  const nombreCompleto =
    sn && given
      ? `${sn} ${given}`.replace(/\s+/g, ' ').trim()
      : cn
          .replace(/\((?:FIR|FIRMA|AUT|CIF|FA)\)|\b(?:FIR|FIRMA|AUT|CIF|FA|P_FAU|P_FA)\b/gi, '')
          .replace(/\b\d{8}\b|\bhard\b/gi, '')
          .replace(/\s+/g, ' ')
          .trim();

  return {
    dni,
    nombreCompleto,
    apellidos: sn,
    nombres: given,
  };
}

function calcularDigitoVerificadorDniPeru(dni: string): string {
  if (!/^\d{8}$/.test(dni)) return '';
  const pesos = [3, 2, 7, 6, 5, 4, 3, 2];
  let suma = 0;
  for (let i = 0; i < 8; i += 1) {
    suma += Number(dni[i]) * pesos[i];
  }
  const resto = suma % 11;
  const codigo = resto === 0 ? 0 : 11 - resto;
  const tabla = ['6', '7', '8', '9', '0', '1', '1', '2', '3', '4', '5'];
  return tabla[codigo] ?? '';
}

function parsearJsonEntreMarcadores<T>(stdout: string): T {
  const idxIni = stdout.indexOf(MARCADOR_INICIO);
  const idxFin = stdout.lastIndexOf(MARCADOR_FIN);
  if (idxIni === -1 || idxFin === -1 || idxFin <= idxIni) {
    throw new Error(`Salida inesperada de PowerShell PC/SC: ${stdout.slice(0, 300)}`);
  }
  const jsonTexto = stdout.slice(idxIni + MARCADOR_INICIO.length, idxFin).trim();
  return JSON.parse(jsonTexto) as T;
}

async function ejecutarPowerShellPcSc(
  script: string,
  opts: { interactivoPin?: boolean; timeoutMs?: number; envExtra?: Record<string, string> } = {},
): Promise<{ stdout: string; stderr: string }> {
  const scriptContenido =
    `\uFEFF$ProgressPreference = 'SilentlyContinue'\r\n` +
    `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\r\n` +
    `${script}\r\n`;
  const tmpScriptPath = path.join(os.tmpdir(), `sigd-pcsc-${crypto.randomUUID()}.ps1`);
  await fs.writeFile(tmpScriptPath, scriptContenido, { encoding: 'utf8', mode: 0o600 });

  const args = opts.interactivoPin
    ? ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-STA', '-File', tmpScriptPath]
    : [
        '-NoProfile',
        '-NonInteractive',
        '-InputFormat',
        'None',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        tmpScriptPath,
      ];

  try {
    return await execFileAsync('powershell.exe', args, {
      timeout: opts.timeoutMs ?? 15000,
      maxBuffer: 10 * 1024 * 1024,
      windowsHide: !opts.interactivoPin,
      env: {
        ...process.env,
        ...(opts.envExtra ?? {}),
      },
    });
  } finally {
    await fs.rm(tmpScriptPath, { force: true }).catch(() => undefined);
  }
}

const CSHARP_WINSCARD_COMMON = `
  [StructLayout(LayoutKind.Sequential)]
  public struct SCARD_READERSTATE {
    public IntPtr szReader;
    public IntPtr pvUserData;
    public uint dwCurrentState;
    public uint dwEventState;
    public uint cbAtr;
    [MarshalAs(UnmanagedType.ByValArray, SizeConst=36)]
    public byte[] rgbAtr;
  }
  [StructLayout(LayoutKind.Sequential)]
  public struct SCARD_IO_REQUEST {
    public uint dwProtocol;
    public uint cbPciLength;
  }
  [DllImport("winscard.dll")] public static extern uint SCardEstablishContext(uint dwScope, IntPtr r1, IntPtr r2, out IntPtr phContext);
  [DllImport("winscard.dll", CharSet=CharSet.Unicode)] public static extern uint SCardListReadersW(IntPtr hContext, string mszGroups, [Out] char[] mszReaders, ref uint pcchReaders);
  [DllImport("winscard.dll", CharSet=CharSet.Unicode)] public static extern uint SCardGetStatusChangeW(IntPtr hContext, uint dwTimeout, ref SCARD_READERSTATE rgReaderStates, uint cReaders);
  [DllImport("winscard.dll", CharSet=CharSet.Unicode)] public static extern uint SCardConnectW(IntPtr hContext, string szReader, uint dwShareMode, uint dwPreferredProtocols, out IntPtr phCard, out uint pdwActiveProtocol);
  [DllImport("winscard.dll")] public static extern uint SCardDisconnect(IntPtr hCard, uint dwDisposition);
  [DllImport("winscard.dll")] public static extern uint SCardBeginTransaction(IntPtr hCard);
  [DllImport("winscard.dll")] public static extern uint SCardEndTransaction(IntPtr hCard, uint dwDisposition);
  [DllImport("winscard.dll")] public static extern uint SCardTransmit(IntPtr hCard, ref SCARD_IO_REQUEST pioSendPci, byte[] pbSendBuffer, int cbSendLength, IntPtr pioRecvPci, byte[] pbRecvBuffer, ref int pcbRecvLength);
  [DllImport("winscard.dll")] public static extern uint SCardReleaseContext(IntPtr hContext);

  public static uint ConnectSharedWithRetry(IntPtr hContext, string szReader, out IntPtr phCard, out uint pdwActiveProtocol) {
    uint rc = 0;
    phCard = IntPtr.Zero;
    pdwActiveProtocol = 0;
    for (int i = 0; i < 4; i++) {
      rc = SCardConnectW(hContext, szReader, 2, 3, out phCard, out pdwActiveProtocol);
      if (rc == 0) return 0;
      if (rc != 0x8010000B && rc != 0x80100068) break;
      System.Threading.Thread.Sleep(150);
    }
    return rc;
  }

  public static byte[] TransmitWithSw(IntPtr hCard, uint proto, byte[] apdu, out ushort sw, bool throwOnTransportError) {
    var pci = new SCARD_IO_REQUEST { dwProtocol = proto, cbPciLength = 8 };
    byte[] recv = new byte[2048];
    int recvLen = recv.Length;
    uint rc = SCardTransmit(hCard, ref pci, apdu, apdu.Length, IntPtr.Zero, recv, ref recvLen);
    if (rc != 0) {
      if (throwOnTransportError) throw new Exception("SCARD_TRANSMIT_0x" + rc.ToString("X8"));
      sw = 0;
      return null;
    }
    if (recvLen < 2) {
      if (throwOnTransportError) throw new Exception("APDU_SHORT_RESPONSE");
      sw = 0;
      return null;
    }
    var acc = new List<byte>();
    for (int i = 0; i < recvLen - 2; i++) acc.Add(recv[i]);
    byte sw1 = recv[recvLen - 2];
    byte sw2 = recv[recvLen - 1];
    while (sw1 == 0x61) {
      byte[] getResp = new byte[] { 0x00, 0xC0, 0x00, 0x00, sw2 };
      recvLen = recv.Length;
      rc = SCardTransmit(hCard, ref pci, getResp, getResp.Length, IntPtr.Zero, recv, ref recvLen);
      if (rc != 0 || recvLen < 2) {
        if (throwOnTransportError) throw new Exception("SCARD_GET_RESPONSE_FAILED");
        break;
      }
      for (int i = 0; i < recvLen - 2; i++) acc.Add(recv[i]);
      sw1 = recv[recvLen - 2];
      sw2 = recv[recvLen - 1];
    }
    sw = (ushort)((sw1 << 8) | sw2);
    return acc.ToArray();
  }

  public static byte[] TransmitWithSw(IntPtr hCard, uint proto, byte[] apdu, out ushort sw) {
    return TransmitWithSw(hCard, proto, apdu, out sw, true);
  }

  public static byte[] TransmitWithSwQuiet(IntPtr hCard, uint proto, byte[] apdu, out ushort sw) {
    return TransmitWithSw(hCard, proto, apdu, out sw, false);
  }

  public static bool SelectAidFlexible(IntPtr hCard, uint proto, byte[] aid) {
    if (aid == null || aid.Length < 5 || aid.Length > 16) return false;
    byte[] apdu1 = new byte[5 + aid.Length];
    apdu1[0] = 0x00; apdu1[1] = 0xA4; apdu1[2] = 0x04; apdu1[3] = 0x0C; apdu1[4] = (byte)aid.Length;
    Array.Copy(aid, 0, apdu1, 5, aid.Length);
    ushort sw = 0;
    TransmitWithSwQuiet(hCard, proto, apdu1, out sw);
    if (sw == 0x9000) return true;
    byte[] apdu2 = new byte[6 + aid.Length];
    apdu2[0] = 0x00; apdu2[1] = 0xA4; apdu2[2] = 0x04; apdu2[3] = 0x00; apdu2[4] = (byte)aid.Length;
    Array.Copy(aid, 0, apdu2, 5, aid.Length);
    apdu2[apdu2.Length - 1] = 0x00;
    TransmitWithSwQuiet(hCard, proto, apdu2, out sw);
    return sw == 0x9000;
  }

  public static byte[] ReadBinaryRaw(IntPtr hCard, uint proto, byte p1, byte p2, int maxBytes) {
    return ReadBinaryRaw(hCard, proto, p1, p2, maxBytes, false);
  }

  public static byte[] ReadBinaryRaw(IntPtr hCard, uint proto, byte p1, byte p2, int maxBytes, bool stopAtDerEnd) {
    ushort sw = 0;
    bool selected = false;
    byte[][] selModes = new byte[][] {
      new byte[] { 0x00, 0xA4, 0x02, 0x0C, 0x02, p1, p2 },
      new byte[] { 0x00, 0xA4, 0x00, 0x0C, 0x02, p1, p2 },
      new byte[] { 0x00, 0xA4, 0x02, 0x04, 0x02, p1, p2, 0x00 }
    };
    byte[] firstChunk = null;
    ushort firstSw = 0;
    foreach (var selCmd in selModes) {
      TransmitWithSwQuiet(hCard, proto, selCmd, out sw);
      if (sw == 0x9000) {
        firstChunk = TransmitWithSwQuiet(hCard, proto, new byte[] { 0x00, 0xB0, 0x00, 0x00, 0x00 }, out firstSw);
        if ((firstSw & 0xFF00) == 0x6C00) {
          firstChunk = TransmitWithSwQuiet(hCard, proto, new byte[] { 0x00, 0xB0, 0x00, 0x00, (byte)(firstSw & 0xFF) }, out firstSw);
        }
        if (firstSw == 0x9000 || firstSw == 0x6282) {
          selected = true;
          break;
        }
      }
    }
    if (!selected || firstChunk == null) return null;
    var acc = new List<byte>(firstChunk);
    if (stopAtDerEnd && acc.Count >= 4 && acc[0] == 0x30) {
      int derLen = 0;
      if ((acc[1] & 0x80) == 0) derLen = 2 + acc[1];
      else if (acc[1] == 0x81) derLen = 3 + acc[2];
      else if (acc[1] == 0x82) derLen = 4 + ((acc[2] << 8) | acc[3]);
      if (derLen > 4 && derLen < maxBytes) maxBytes = derLen;
    }
    if (firstSw == 0x6282 || firstChunk.Length == 0 || acc.Count >= maxBytes) {
      return acc.ToArray();
    }
    int off = acc.Count;
    while (off < maxBytes) {
      int rem = maxBytes - off;
      byte le = (rem >= 256) ? (byte)0x00 : (byte)rem;
      byte[] chunk = TransmitWithSwQuiet(hCard, proto, new byte[] { 0x00, 0xB0, (byte)((off >> 8) & 0x7F), (byte)(off & 0xFF), le }, out sw);
      if ((sw & 0xFF00) == 0x6C00) {
        chunk = TransmitWithSwQuiet(hCard, proto, new byte[] { 0x00, 0xB0, (byte)((off >> 8) & 0x7F), (byte)(off & 0xFF), (byte)(sw & 0xFF) }, out sw);
      }
      if (chunk != null && chunk.Length > 0) {
        acc.AddRange(chunk);
        off += chunk.Length;
      }
      if (sw == 0x6282 || chunk == null || chunk.Length == 0 || sw != 0x9000) break;
    }
    return acc.ToArray();
  }

  public static byte[] ExtractDerSequence(byte[] raw) {
    if (raw == null || raw.Length < 4 || raw[0] != 0x30) return null;
    int totalLen = 0;
    if ((raw[1] & 0x80) == 0) totalLen = 2 + raw[1];
    else if (raw[1] == 0x81) totalLen = 3 + raw[2];
    else if (raw[1] == 0x82 && raw.Length >= 4) totalLen = 4 + ((raw[2] << 8) | raw[3]);
    else return null;
    if (totalLen <= 4 || totalLen > raw.Length) return null;
    byte[] buf = new byte[totalLen];
    Array.Copy(raw, 0, buf, 0, totalLen);
    return buf;
  }

  public static byte[] ReadDerFile(IntPtr hCard, uint proto, byte p1, byte p2) {
    return ExtractDerSequence(ReadBinaryRaw(hCard, proto, p1, p2, 16384, true));
  }

  public static List<byte[]> DiscoverEfDirAids(IntPtr hCard, uint proto) {
    var list = new List<byte[]>();
    var seen = new HashSet<string>();
    var chunks = new List<byte[]>();
    byte[] bin = ReadBinaryRaw(hCard, proto, 0x2F, 0x00, 2048);
    if (bin != null && bin.Length > 0) chunks.Add(bin);
    ushort sw = 0;
    TransmitWithSwQuiet(hCard, proto, new byte[] { 0x00, 0xA4, 0x02, 0x0C, 0x02, 0x2F, 0x00 }, out sw);
    if (sw != 0x9000) TransmitWithSwQuiet(hCard, proto, new byte[] { 0x00, 0xA4, 0x00, 0x0C, 0x02, 0x2F, 0x00 }, out sw);
    if (sw == 0x9000) {
      for (byte rec = 1; rec <= 8; rec++) {
        byte[] r = TransmitWithSwQuiet(hCard, proto, new byte[] { 0x00, 0xB2, rec, 0x04, 0x00 }, out sw);
        if (sw != 0x9000 || r == null || r.Length == 0) break;
        chunks.Add(r);
      }
    }
    foreach (var raw in chunks) {
      for (int i = 0; i + 4 < raw.Length; i++) {
        if (raw[i] == 0x4F) {
          int aidLen = raw[i + 1];
          if (aidLen >= 5 && aidLen <= 16 && i + 2 + aidLen <= raw.Length) {
            byte[] aid = new byte[aidLen];
            Array.Copy(raw, i + 2, aid, 0, aidLen);
            string hex = BitConverter.ToString(aid);
            if (seen.Add(hex)) list.Add(aid);
            i += 1 + aidLen;
          }
        }
      }
    }
    return list;
  }

  public static bool SelectAidPath(IntPtr hCard, uint proto, byte[][] aidPath) {
    if (aidPath == null || aidPath.Length == 0) return false;
    bool directOk = true;
    foreach (var aid in aidPath) {
      if (!SelectAidFlexible(hCard, proto, aid)) {
        directOk = false;
        break;
      }
    }
    if (directOk) return true;
    if (aidPath.Length == 1) {
      byte[] eidPeAid = new byte[] { 0xA0,0x00,0x00,0x00,0x77,0x03,0x0C,0x60,0x00,0x00,0x00,0xFE,0x00,0x00,0x05,0x00 };
      if (SelectAidFlexible(hCard, proto, eidPeAid) && SelectAidFlexible(hCard, proto, aidPath[0])) {
        return true;
      }
    }
    return false;
  }

  public static bool ParseTlv(byte[] data, int offset, out int tag, out int valStart, out int valLen, out int nextOffset) {
    tag = 0; valStart = 0; valLen = 0; nextOffset = offset;
    if (data == null) return false;
    while (offset < data.Length && (data[offset] == 0x00 || data[offset] == 0xFF)) offset++;
    if (offset + 2 > data.Length) { nextOffset = data.Length; return false; }
    int t = data[offset++];
    if ((t & 0x1F) == 0x1F) {
      if (offset >= data.Length) return false;
      t = (t << 8) | data[offset++];
    }
    if (offset >= data.Length) return false;
    int lb = data[offset++];
    int len = 0;
    if ((lb & 0x80) == 0) {
      len = lb;
    } else {
      int n = lb & 0x7F;
      if (n <= 0 || n > 3 || offset + n > data.Length) return false;
      for (int i = 0; i < n; i++) len = (len << 8) | data[offset++];
    }
    if (len < 0 || offset + len > data.Length) return false;
    tag = t; valStart = offset; valLen = len; nextOffset = offset + len;
    return true;
  }

  public static byte[] SliceBytes(byte[] src, int start, int len) {
    byte[] res = new byte[len];
    if (len > 0) Array.Copy(src, start, res, 0, len);
    return res;
  }

  public static bool FindFidPathInTlv(byte[] data, int start, int len, out byte fidHi, out byte fidLo) {
    fidHi = 0; fidLo = 0;
    int pos = start;
    int end = start + len;
    while (pos < end) {
      int t, vs, vl, nx;
      if (!ParseTlv(data, pos, out t, out vs, out vl, out nx) || nx > end) break;
      if (t == 0x04 && vl >= 2 && vl <= 12) {
        fidHi = data[vs + vl - 2];
        fidLo = data[vs + vl - 1];
        return true;
      }
      if (t == 0x30 || t == 0xA0 || t == 0xA1 || t == 0xA4 || t == 0xA5 || t == 0xA8) {
        if (FindFidPathInTlv(data, vs, vl, out fidHi, out fidLo)) return true;
      }
      pos = nx;
    }
    return false;
  }

  public static byte FindSha256AlgRefInTokenInfo(byte[] tokenInfo) {
    if (tokenInfo == null || tokenInfo.Length < 10) return 0x42;
    byte[] oidSha256 = new byte[] { 0x06, 0x09, 0x2A, 0x86, 0x48, 0x86, 0xF7, 0x0D, 0x01, 0x01, 0x0B };
    int pos = 0;
    int tRoot, rVs, rVl, rNx;
    if (!ParseTlv(tokenInfo, pos, out tRoot, out rVs, out rVl, out rNx) || tRoot != 0x30) return 0x42;
    int p = rVs;
    int rEnd = rVs + rVl;
    while (p < rEnd) {
      int t, vs, vl, nx;
      if (!ParseTlv(tokenInfo, p, out t, out vs, out vl, out nx) || nx > rEnd) break;
      if (t == 0xA2) {
        int ap = vs; int aEnd = vs + vl;
        while (ap < aEnd) {
          int at, avs, avl, anx;
          if (!ParseTlv(tokenInfo, ap, out at, out avs, out avl, out anx) || anx > aEnd) break;
          if (at == 0x30) {
            bool hasSha256 = false;
            for (int k = avs; k + oidSha256.Length <= avs + avl; k++) {
              bool m = true;
              for (int j = 0; j < oidSha256.Length; j++) { if (tokenInfo[k + j] != oidSha256[j]) { m = false; break; } }
              if (m) { hasSha256 = true; break; }
            }
            if (hasSha256) {
              int ft, fvs, fvl, fnx;
              if (ParseTlv(tokenInfo, avs, out ft, out fvs, out fvl, out fnx) && ft == 0x02 && fvl >= 1) {
                return tokenInfo[fvs + fvl - 1];
              }
            }
          }
          ap = anx;
        }
      }
      p = nx;
    }
    return 0x42;
  }

  public class SigdCardSlot {
    public byte[][] AidPath;
    public byte EfHi;
    public byte EfLo;
    public byte KeyRef;
    public byte LocalKeyRef;
    public byte PinRef;
    public byte AlgRef;
    public byte[] DerBytes;
  }

  public class SigdCardDiscovery {
    public List<SigdCardSlot> Slots = new List<SigdCardSlot>();
    public List<byte[]> CaDers = new List<byte[]>();
  }

  public static void TryReadClassicInCurrentDf(IntPtr hCard, uint proto, byte[][] aidPath, List<SigdCardSlot> slotsOut, List<byte[]> caOut) {
    byte[][] slotDefs = new byte[][] {
      new byte[] { 0x00, 0x1D, 0x01, 0x81, 0x81, 0x42 },
      new byte[] { 0x00, 0x1C, 0x02, 0x82, 0x82, 0x42 },
      new byte[] { 0xB0, 0x01, 0x01, 0x81, 0x81, 0x42 },
      new byte[] { 0xB0, 0x02, 0x02, 0x82, 0x82, 0x42 },
      new byte[] { 0x11, 0x01, 0x01, 0x81, 0x81, 0x42 },
      new byte[] { 0x11, 0x02, 0x02, 0x82, 0x82, 0x42 }
    };
    int before = slotsOut.Count;
    foreach (var sd in slotDefs) {
      byte[] der = ReadDerFile(hCard, proto, sd[0], sd[1]);
      if (der != null) {
        slotsOut.Add(new SigdCardSlot {
          AidPath = aidPath, EfHi = sd[0], EfLo = sd[1],
          KeyRef = sd[2], LocalKeyRef = sd[3], PinRef = sd[4], AlgRef = sd[5],
          DerBytes = der
        });
      }
    }
    if (slotsOut.Count > before) {
      foreach (var caEf in new byte[][] { new byte[]{0x00,0x18}, new byte[]{0x00,0x19}, new byte[]{0x00,0x1A} }) {
        byte[] caDer = ReadDerFile(hCard, proto, caEf[0], caEf[1]);
        if (caDer != null) caOut.Add(caDer);
      }
    }
  }

  public static void DiscoverPkcs15InCurrentDf(IntPtr hCard, uint proto, byte[][] aidPath, List<SigdCardSlot> slotsOut, List<byte[]> caOut) {
    byte[] odf = ReadBinaryRaw(hCard, proto, 0x50, 0x31, 1024);
    if (odf == null || odf.Length < 4) return;

    var prkFids = new List<byte[]>();
    var cdfFids = new List<byte[]>();
    var trustedFids = new List<byte[]>();
    var aodfFids = new List<byte[]>();
    int oPos = 0;
    while (oPos < odf.Length) {
      int t, vs, vl, nx;
      if (!ParseTlv(odf, oPos, out t, out vs, out vl, out nx)) break;
      byte fHi, fLo;
      if (FindFidPathInTlv(odf, vs, vl, out fHi, out fLo)) {
        if (t == 0xA0) prkFids.Add(new byte[] { fHi, fLo });
        else if (t == 0xA4) cdfFids.Add(new byte[] { fHi, fLo });
        else if (t == 0xA5) trustedFids.Add(new byte[] { fHi, fLo });
        else if (t == 0xA8) aodfFids.Add(new byte[] { fHi, fLo });
      }
      oPos = nx;
    }
    if (cdfFids.Count == 0) return;

    byte[] tokenInfo = ReadBinaryRaw(hCard, proto, 0x50, 0x32, 4096);
    byte sha256AlgRef = FindSha256AlgRefInTokenInfo(tokenInfo);

    // Map authId hex -> pinRef from AODF
    var pinByAuthId = new Dictionary<string, byte>();
    byte defaultPinRef = 0x81;
    bool hasDefaultPin = false;
    foreach (var af in aodfFids) {
      byte[] aodf = ReadBinaryRaw(hCard, proto, af[0], af[1], 4096);
      if (aodf == null || aodf.Length < 4) continue;
      int p = 0;
      while (p < aodf.Length) {
        int t, vs, vl, nx;
        if (!ParseTlv(aodf, p, out t, out vs, out vl, out nx)) break;
        if (t == 0x30) {
          string authHex = "";
          byte pinRef = 0;
          bool foundPinRef = false;
          bool isPuk = false;
          int cp = vs; int cEnd = vs + vl;
          int seqIdx = 0;
          while (cp < cEnd) {
            int ct, cvs, cvl, cnx;
            if (!ParseTlv(aodf, cp, out ct, out cvs, out cvl, out cnx) || cnx > cEnd) break;
            if (ct == 0x30) {
              seqIdx++;
              int ip = cvs; int iEnd = cvs + cvl;
              while (ip < iEnd) {
                int it, ivs, ivl, inx;
                if (!ParseTlv(aodf, ip, out it, out ivs, out ivl, out inx) || inx > iEnd) break;
                if (seqIdx == 1 && it == 0x0C && ivl > 0) {
                  string lbl = System.Text.Encoding.UTF8.GetString(aodf, ivs, ivl).ToUpperInvariant();
                  if (lbl.Contains("PUC") || lbl.Contains("PUK") || lbl.Contains("ADMIN")) isPuk = true;
                }
                if (seqIdx == 2 && it == 0x04 && ivl > 0 && authHex.Length == 0) {
                  authHex = BitConverter.ToString(SliceBytes(aodf, ivs, ivl));
                }
                ip = inx;
              }
            } else if (ct == 0xA1) {
              int pt, pvs, pvl, pnx;
              if (ParseTlv(aodf, cvs, out pt, out pvs, out pvl, out pnx) && pt == 0x30) {
                int ap = pvs; int aEnd = pvs + pvl;
                while (ap < aEnd) {
                  int at, avs, avl, anx;
                  if (!ParseTlv(aodf, ap, out at, out avs, out avl, out anx) || anx > aEnd) break;
                  if (at == 0x80 && avl >= 1) { pinRef = aodf[avs + avl - 1]; foundPinRef = true; }
                  ap = anx;
                }
              }
            }
            cp = cnx;
          }
          if (foundPinRef && authHex.Length > 0 && !pinByAuthId.ContainsKey(authHex)) {
            pinByAuthId[authHex] = pinRef;
          }
          if (foundPinRef && !isPuk && !hasDefaultPin) {
            defaultPinRef = pinRef;
            hasDefaultPin = true;
          }
        }
        p = nx;
      }
    }

    // Map key id hex -> (rawKeyRef, pinRef) from PrKDF
    var keyRefById = new Dictionary<string, byte>();
    var pinById = new Dictionary<string, byte>();
    foreach (var pf in prkFids) {
      byte[] prk = ReadBinaryRaw(hCard, proto, pf[0], pf[1], 4096);
      if (prk == null || prk.Length < 4) continue;
      int p = 0;
      while (p < prk.Length) {
        int t, vs, vl, nx;
        if (!ParseTlv(prk, p, out t, out vs, out vl, out nx)) break;
        if (t == 0x30) {
          string idHex = "";
          string authHex = "";
          byte rawKr = 0x01;
          int cp = vs; int cEnd = vs + vl;
          int seqIdx = 0;
          while (cp < cEnd) {
            int ct, cvs, cvl, cnx;
            if (!ParseTlv(prk, cp, out ct, out cvs, out cvl, out cnx) || cnx > cEnd) break;
            if (ct == 0x30) {
              seqIdx++;
              int ip = cvs; int iEnd = cvs + cvl;
              while (ip < iEnd) {
                int it, ivs, ivl, inx;
                if (!ParseTlv(prk, ip, out it, out ivs, out ivl, out inx) || inx > iEnd) break;
                if (seqIdx == 1 && it == 0x04 && ivl > 0) authHex = BitConverter.ToString(SliceBytes(prk, ivs, ivl));
                if (seqIdx == 2 && it == 0x04 && ivl > 0 && idHex.Length == 0) idHex = BitConverter.ToString(SliceBytes(prk, ivs, ivl));
                if (seqIdx == 2 && it == 0x02 && ivl >= 1) rawKr = prk[ivs + ivl - 1];
                ip = inx;
              }
            }
            cp = cnx;
          }
          if (idHex.Length > 0) {
            keyRefById[idHex] = rawKr;
            if (authHex.Length > 0 && pinByAuthId.ContainsKey(authHex)) pinById[idHex] = pinByAuthId[authHex];
            else if (hasDefaultPin) pinById[idHex] = defaultPinRef;
          }
        }
        p = nx;
      }
    }

    // Read certificates listed in CDF
    foreach (var cf in cdfFids) {
      byte[] cdf = ReadBinaryRaw(hCard, proto, cf[0], cf[1], 4096);
      if (cdf == null || cdf.Length < 4) continue;
      int p = 0;
      while (p < cdf.Length) {
        int t, vs, vl, nx;
        if (!ParseTlv(cdf, p, out t, out vs, out vl, out nx)) break;
        if (t == 0x30) {
          string idHex = "";
          byte efHi = 0, efLo = 0;
          bool hasPath = false;
          int cp = vs; int cEnd = vs + vl;
          int seqIdx = 0;
          while (cp < cEnd) {
            int ct, cvs, cvl, cnx;
            if (!ParseTlv(cdf, cp, out ct, out cvs, out cvl, out cnx) || cnx > cEnd) break;
            if (ct == 0x30) {
              seqIdx++;
              if (seqIdx == 2) {
                int ip = cvs; int iEnd = cvs + cvl;
                while (ip < iEnd) {
                  int it, ivs, ivl, inx;
                  if (!ParseTlv(cdf, ip, out it, out ivs, out ivl, out inx) || inx > iEnd) break;
                  if (it == 0x04 && ivl > 0 && idHex.Length == 0) {
                    idHex = BitConverter.ToString(SliceBytes(cdf, ivs, ivl));
                    break;
                  }
                  ip = inx;
                }
              }
            } else if (ct == 0xA1) {
              hasPath = FindFidPathInTlv(cdf, cvs, cvl, out efHi, out efLo);
            }
            cp = cnx;
          }
          if (hasPath) {
            byte[] der = ReadDerFile(hCard, proto, efHi, efLo);
            if (der != null) {
              byte rawKr = (idHex.Length > 0 && keyRefById.ContainsKey(idHex)) ? keyRefById[idHex] : (byte)0x01;
              byte kPrimary = (byte)(rawKr & 0x7F);
              if (kPrimary == 0) kPrimary = rawKr;
              byte kLocal = (byte)(0x80 | kPrimary);
              byte pRef = (idHex.Length > 0 && pinById.ContainsKey(idHex)) ? pinById[idHex] : defaultPinRef;
              slotsOut.Add(new SigdCardSlot {
                AidPath = aidPath, EfHi = efHi, EfLo = efLo,
                KeyRef = kPrimary, LocalKeyRef = kLocal, PinRef = pRef, AlgRef = sha256AlgRef,
                DerBytes = der
              });
            }
          }
        }
        p = nx;
      }
    }

    // Read CA certificates listed in TrustedCDF (A5)
    foreach (var tf in trustedFids) {
      byte[] tcdf = ReadBinaryRaw(hCard, proto, tf[0], tf[1], 4096);
      if (tcdf == null || tcdf.Length < 4) continue;
      int p = 0;
      while (p < tcdf.Length) {
        int t, vs, vl, nx;
        if (!ParseTlv(tcdf, p, out t, out vs, out vl, out nx)) break;
        if (t == 0x30) {
          byte efHi = 0, efLo = 0;
          if (FindFidPathInTlv(tcdf, vs, vl, out efHi, out efLo)) {
            byte[] caDer = ReadDerFile(hCard, proto, efHi, efLo);
            if (caDer != null) caOut.Add(caDer);
          }
        }
        p = nx;
      }
    }
  }

  public static SigdCardDiscovery DiscoverCardCertificates(IntPtr hCard, uint proto, List<byte[]> aidCandidates) {
    var disc = new SigdCardDiscovery();
    if (aidCandidates == null) return disc;
    foreach (var rootAid in aidCandidates) {
      if (!SelectAidFlexible(hCard, proto, rootAid)) continue;
      byte[][] rootPath = new byte[][] { rootAid };
      TryReadClassicInCurrentDf(hCard, proto, rootPath, disc.Slots, disc.CaDers);
      if (disc.Slots.Count > 0) return disc;

      if (SelectAidFlexible(hCard, proto, rootAid)) {
        DiscoverPkcs15InCurrentDf(hCard, proto, rootPath, disc.Slots, disc.CaDers);
        if (disc.Slots.Count > 0) return disc;
      }

      if (!SelectAidFlexible(hCard, proto, rootAid)) continue;
      var nestedAids = DiscoverEfDirAids(hCard, proto);
      foreach (var childAid in nestedAids) {
        byte[][] nestedPath = new byte[][] { rootAid, childAid };
        if (!SelectAidPath(hCard, proto, nestedPath)) continue;
        TryReadClassicInCurrentDf(hCard, proto, nestedPath, disc.Slots, disc.CaDers);
        if (disc.Slots.Count > 0) return disc;
        if (SelectAidPath(hCard, proto, nestedPath)) {
          DiscoverPkcs15InCurrentDf(hCard, proto, nestedPath, disc.Slots, disc.CaDers);
          if (disc.Slots.Count > 0) return disc;
        }
      }
    }
    return disc;
  }
`;

const PS_CERT_HELPERS = `
function Get-SigdAidList([System.Collections.Generic.List[byte[]]]$efDirAids) {
  $list = New-Object System.Collections.Generic.List[byte[]]
  $list.Add([byte[]]@(0xE8,0x28,0xBD,0x08,0x0F,0xD2,0x50,0x47,0x65,0x6E,0x65,0x72,0x69,0x63))
  $list.Add([byte[]]@(0xA0,0x00,0x00,0x00,0x77,0x03,0x0C,0x60,0x00,0x00,0x00,0xFE,0x00,0x00,0x05,0x00))
  $list.Add([byte[]]@(0xA0,0x00,0x00,0x00,0x63,0x50,0x4B,0x43,0x53,0x2D,0x31,0x35))
  $list.Add([byte[]]@(0xE8,0x28,0xBD,0x08,0x0F,0xA0,0x00,0x00,0x01,0x67,0x45,0x53,0x49,0x47,0x4E))
  $list.Add([byte[]]@(0xA0,0x00,0x00,0x00,0x77,0x01,0x08,0x00,0x07,0x00,0x00,0xFE,0x00,0x00,0x01,0x00))
  $list.Add([byte[]]@(0xA0,0x00,0x00,0x01,0x64,0x4C,0x50,0x4B,0x49,0x00,0x01))
  if ($null -ne $efDirAids) {
    foreach ($dirAid in $efDirAids) {
      $list.Add([byte[]]$dirAid)
    }
  }
  $dedup = New-Object System.Collections.Generic.List[byte[]]
  $seen = @{}
  foreach ($a in $list) {
    $hex = [BitConverter]::ToString([byte[]]$a)
    if (-not $seen.ContainsKey($hex)) {
      $seen[$hex] = $true
      $dedup.Add([byte[]]$a)
    }
  }
  return ,$dedup
}

function Get-SigdCertKeyInfo($c, [bool]$checkSilentPresence) {
  $kuExt = $c.Extensions | Where-Object { $_ -is [System.Security.Cryptography.X509Certificates.X509KeyUsageExtension] } | Select-Object -First 1
  $kuStr = if ($kuExt) { [string]$kuExt.KeyUsages } else { "" }
  $isEncOnly = (($kuStr -match "KeyEncipherment|DataEncipherment") -and ($kuStr -notmatch "NonRepudiation|DigitalSignature")) -or ($c.Subject -match '\\bCIF\\b')
  $isSigning = ($kuStr -match "NonRepudiation") -or (($c.Subject -match '\\bFIR(?:MA)?\\b|\\(FA\\)|_FA\\b|P_FA') -and ($c.Subject -notmatch '\\b(AUT|CIF)\\b'))
  $prov = ""
  $silentOk = $true
  if ($c.HasPrivateKey) {
    $rsa = $null
    try {
      $rsa = [System.Security.Cryptography.X509Certificates.RSACertificateExtensions]::GetRSAPrivateKey($c)
      if ($rsa -is [System.Security.Cryptography.RSACng]) {
        $prov = [string]$rsa.Key.Provider.Provider
        if ($checkSilentPresence) {
          $silentOpen = $null
          try {
            $silentOpen = [System.Security.Cryptography.CngKey]::Open($rsa.Key.KeyName, $rsa.Key.Provider, [System.Security.Cryptography.CngKeyOpenOptions]::Silent)
            $silentOk = ($null -ne $silentOpen)
          } catch {
            $silentOk = $false
          } finally {
            if ($silentOpen) { $silentOpen.Dispose() }
          }
        }
      } elseif ($rsa -is [System.Security.Cryptography.RSACryptoServiceProvider]) {
        $prov = [string]$rsa.CspKeyContainerInfo.ProviderName
        if ($checkSilentPresence) {
          $silentOk = -not [string]::IsNullOrWhiteSpace($prov)
        }
      } else {
        $silentOk = $false
      }
    } catch {
      $silentOk = $false
    } finally {
      if ($rsa) { try { $rsa.Dispose() } catch {} }
    }
  } else {
    $silentOk = $false
  }
  return @{
    ku = $kuStr
    isEncOnly = $isEncOnly
    isSigning = $isSigning
    provider = $prov
    silentOk = $silentOk
  }
}

function Convert-SigdDiscoveryToItems($discovery, $ahora) {
  $caB64List = @()
  $caThumbs = @{}
  foreach ($caDer in $discovery.CaDers) {
    try {
      $caObj = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new([byte[]]$caDer)
      $caTp = ([string]$caObj.Thumbprint).ToUpperInvariant()
      if (-not $caThumbs.ContainsKey($caTp)) {
        $caThumbs[$caTp] = $true
        $caB64List += [Convert]::ToBase64String([byte[]]$caDer)
      }
    } catch {}
  }
  $items = @()
  $thumbsSeen = @{}
  foreach ($sl in $discovery.Slots) {
    try {
      $x509 = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new([byte[]]$sl.DerBytes)
      $meta = Get-SigdCertKeyInfo $x509 $false
      if ($meta.isEncOnly) { continue }
      $tpUpper = ([string]$x509.Thumbprint).ToUpperInvariant()
      if (-not $thumbsSeen.ContainsKey($tpUpper)) {
        $thumbsSeen[$tpUpper] = $true
        $items += @{
          slot = $sl
          der = $sl.DerBytes
          cert = $x509
          meta = $meta
          isSigning = $meta.isSigning
          vigente = ($x509.NotBefore -le $ahora -and $x509.NotAfter -ge $ahora)
          chainB64 = @($caB64List)
        }
      }
    } catch {}
  }
  return @{
    items = @($items)
    caB64List = @($caB64List)
  }
}
`;

const SCRIPT_PROBE_WINSCARD = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Text;
using System.Runtime.InteropServices;
public class SigdWinSCard {
  ${CSHARP_WINSCARD_COMMON}
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern IntPtr GetThreadDesktop(uint dwThreadId);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern bool GetUserObjectInformationW(IntPtr hObj, int nIndex, StringBuilder pvInfo, uint nLength, out uint lpnLengthNeeded);
}
"@
${PS_CERT_HELPERS}

$desktopSb = New-Object System.Text.StringBuilder 256
[uint32]$deskLen = 0
$hDesk = [SigdWinSCard]::GetThreadDesktop([SigdWinSCard]::GetCurrentThreadId())
[void][SigdWinSCard]::GetUserObjectInformationW($hDesk, 2, $desktopSb, 256, [ref]$deskLen)
$desktopName = $desktopSb.ToString()

$readersOut = @()
$ctx = [IntPtr]::Zero
$rc = [SigdWinSCard]::SCardEstablishContext(2, [IntPtr]::Zero, [IntPtr]::Zero, [ref]$ctx)
try {
  if ($rc -eq 0 -and $ctx -ne [IntPtr]::Zero) {
    [uint32]$len = 0
    $rcList = [SigdWinSCard]::SCardListReadersW($ctx, $null, $null, [ref]$len)
    if ($rcList -eq 0 -and $len -gt 0) {
      $buf = New-Object char[] $len
      $rcList = [SigdWinSCard]::SCardListReadersW($ctx, $null, $buf, [ref]$len)
      if ($rcList -eq 0) {
        $names = @(((-join $buf) -split "\`0") | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
        foreach ($name in $names) {
          $ptr = [System.Runtime.InteropServices.Marshal]::StringToHGlobalUni($name)
          try {
            $st = New-Object SigdWinSCard+SCARD_READERSTATE
            $st.szReader = $ptr
            $st.dwCurrentState = 0
            $st.rgbAtr = New-Object byte[] 36
            $rcS = [SigdWinSCard]::SCardGetStatusChangeW($ctx, 0, [ref]$st, 1)
            $ev = [uint32]$st.dwEventState
            $present = ($rcS -eq 0) -and (($ev -band 0x20) -ne 0)
            $mute = ($rcS -eq 0) -and (($ev -band 0x200) -ne 0)
            $atrHex = $null
            if ($rcS -eq 0 -and $st.cbAtr -gt 0 -and $st.cbAtr -le 36) {
              $atrSlice = New-Object byte[] $st.cbAtr
              [Array]::Copy($st.rgbAtr, $atrSlice, [int]$st.cbAtr)
              $atrHex = [BitConverter]::ToString($atrSlice)
            }
            $readersOut += @{
              name = $name
              eventState = [int]$ev
              cardPresent = $present
              mute = $mute
              atrHex = $atrHex
            }
          } finally {
            [System.Runtime.InteropServices.Marshal]::FreeHGlobal($ptr)
          }
        }
      }
    }
  }

  $pnpOut = @(
    Get-PnpDevice -Class SmartCardReader -PresentOnly -ErrorAction SilentlyContinue |
      ForEach-Object {
        @{
          Status = [string]$_.Status
          FriendlyName = [string]$_.FriendlyName
          InstanceId = [string]$_.InstanceId
        }
      }
  )

  $lectorActivo = $null
  foreach ($r in $readersOut) {
    if ($r.cardPresent) { $lectorActivo = $r; break }
  }

  $certsOut = @()
  $thumbsSeen = @{}

  if ($null -ne $lectorActivo -and $ctx -ne [IntPtr]::Zero) {
    # Lectura directa PC/SC multi-perfil (DNIe 1.0/2.0/3.0 IAS-ECC + EF.DIR + PKCS#15 / EID PE)
    $hCard = [IntPtr]::Zero
    [uint32]$proto = 0
    $rcConn = [SigdWinSCard]::ConnectSharedWithRetry($ctx, $lectorActivo.name, [ref]$hCard, [ref]$proto)
    if ($rcConn -eq 0 -and $hCard -ne [IntPtr]::Zero) {
      try {
        if ([SigdWinSCard]::SCardBeginTransaction($hCard) -eq 0) {
          try {
            $aidList = Get-SigdAidList ([SigdWinSCard]::DiscoverEfDirAids($hCard, $proto))
            $discovery = [SigdWinSCard]::DiscoverCardCertificates($hCard, $proto, $aidList)
            $bundle = Convert-SigdDiscoveryToItems $discovery (Get-Date)
            foreach ($item in $bundle.items) {
              $tpUpper = ([string]$item.cert.Thumbprint).ToUpperInvariant()
              if (-not $thumbsSeen.ContainsKey($tpUpper)) {
                $thumbsSeen[$tpUpper] = $true
                $certsOut += @{
                  Subject = [string]$item.cert.Subject
                  Issuer = [string]$item.cert.Issuer
                  SerialNumber = [string]$item.cert.SerialNumber
                  Thumbprint = $tpUpper
                  NotBefore = $item.cert.NotBefore.ToString("o")
                  NotAfter = $item.cert.NotAfter.ToString("o")
                  Provider = "SIGD Native PC/SC IAS-ECC (winscard.dll)"
                  KeyUsage = [string]$item.meta.ku
                  RawB64 = [Convert]::ToBase64String([byte[]]$item.der)
                  ChainB64 = @($item.chainB64)
                }
              }
            }
          } finally {
            [void][SigdWinSCard]::SCardEndTransaction($hCard, 0)
          }
        }
      } finally {
        [void][SigdWinSCard]::SCardDisconnect($hCard, 0)
      }
    }

    # Respaldo Windows KSP/CSP solo si el chip no expuso certificados directamente; verifica disponibilidad silenciosa del hardware actual para evitar certificados cacheados de otras tarjetas
    if ($certsOut.Count -eq 0) {
      try {
        $store = New-Object System.Security.Cryptography.X509Certificates.X509Store("My", "CurrentUser")
        $store.Open([System.Security.Cryptography.X509Certificates.OpenFlags]::ReadOnly)
        foreach ($c in $store.Certificates) {
          $meta = Get-SigdCertKeyInfo $c $true
          if ($meta.silentOk -and -not $meta.isEncOnly -and ($meta.provider -match "Smart Card|Athena|RENIEC|Bit4id|Gemalto|Oberthur|IDEMIA|DNIe" -or $c.Issuer -match "RENIEC|ECEP|Bit4id")) {
            $tpUpper = ([string]$c.Thumbprint).ToUpperInvariant()
            if (-not $thumbsSeen.ContainsKey($tpUpper)) {
              $thumbsSeen[$tpUpper] = $true
              $certsOut += @{
                Subject = [string]$c.Subject
                Issuer = [string]$c.Issuer
                SerialNumber = [string]$c.SerialNumber
                Thumbprint = $tpUpper
                NotBefore = $c.NotBefore.ToString("o")
                NotAfter = $c.NotAfter.ToString("o")
                Provider = $meta.provider
                KeyUsage = [string]$meta.ku
                RawB64 = [Convert]::ToBase64String($c.RawData)
                ChainB64 = @()
              }
            }
          }
        }
        $store.Close()
      } catch {}
    }
  }

  $payload = @{
    scardRc = [int]$rc
    desktopName = $desktopName
    readers = @($readersOut)
    pnpReaders = @($pnpOut)
    certs = @($certsOut)
  } | ConvertTo-Json -Depth 6 -Compress

  [Console]::Out.WriteLine("${MARCADOR_INICIO}" + $payload + "${MARCADOR_FIN}")
} finally {
  if ($ctx -ne [IntPtr]::Zero) {
    [void][SigdWinSCard]::SCardReleaseContext($ctx)
  }
}
`;

const SCRIPT_SIGN_WINDOWS_KSP = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

public class SigdPcScSigner {
  ${CSHARP_WINSCARD_COMMON}

  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
  public struct CREDUI_INFO {
    public int cbSize;
    public IntPtr hwndParent;
    public string pszMessageText;
    public string pszCaptionText;
    public IntPtr hbmBanner;
  }

  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool AllowSetForegroundWindow(int dwProcessId);

  [DllImport("credui.dll", CharSet=CharSet.Unicode)]
  public static extern uint CredUIPromptForWindowsCredentials(
    ref CREDUI_INFO pUiInfo,
    uint dwAuthError,
    ref uint pulAuthPackage,
    IntPtr pvInAuthBuffer,
    uint ulInAuthBufferSize,
    out IntPtr ppvOutAuthBuffer,
    out uint pulOutAuthBufferSize,
    ref bool pfSave,
    uint dwFlags
  );

  [DllImport("credui.dll", CharSet=CharSet.Unicode)]
  public static extern bool CredPackAuthenticationBuffer(
    uint dwFlags,
    string pszUserName,
    string pszPassword,
    IntPtr pPackedCredentials,
    ref uint pcbPackedCredentials
  );

  [DllImport("credui.dll", CharSet=CharSet.Unicode)]
  public static extern bool CredUnPackAuthenticationBuffer(
    uint dwFlags,
    IntPtr pAuthBuffer,
    uint cbAuthBuffer,
    [Out] char[] pszUserName,
    ref uint pcchMaxUserName,
    [Out] char[] pszDomainName,
    ref uint pcchMaxDomainName,
    [Out] char[] pszPassword,
    ref uint pcchMaxPassword
  );

  [DllImport("ole32.dll")]
  public static extern void CoTaskMemFree(IntPtr pv);

  public static void ZeroNativeBuffer(IntPtr ptr, uint len) {
    if (ptr == IntPtr.Zero || len == 0) return;
    byte[] zeros = new byte[Math.Min((int)len, 4096)];
    int offset = 0;
    while (offset < (int)len) {
      int chunk = Math.Min(zeros.Length, (int)len - offset);
      Marshal.Copy(zeros, 0, IntPtr.Add(ptr, offset), chunk);
      offset += chunk;
    }
  }
}
"@
${PS_CERT_HELPERS}

$b64Input = $env:SIGD_KSP_INPUT_B64
$thumbObjetivo = $env:SIGD_KSP_THUMBPRINT
if ([string]::IsNullOrWhiteSpace($b64Input)) {
  throw "SIGD_KSP_INPUT_B64 vacio"
}
$bytesParaFirmar = [Convert]::FromBase64String($b64Input)
$aidPathSeleccionado = [byte[][]]@(,[byte[]]@(0xE8,0x28,0xBD,0x08,0x0F,0xD2,0x50,0x47,0x65,0x6E,0x65,0x72,0x69,0x63))

$ctx = [IntPtr]::Zero
$rcCtx = [SigdPcScSigner]::SCardEstablishContext(2, [IntPtr]::Zero, [IntPtr]::Zero, [ref]$ctx)
if ($rcCtx -ne 0 -or $ctx -eq [IntPtr]::Zero) {
  throw ("LECTOR_CONTEXTO_PCSC_0x{0:X8}" -f $rcCtx)
}

try {
  [uint32]$listLen = 0
  $rcL = [SigdPcScSigner]::SCardListReadersW($ctx, $null, $null, [ref]$listLen)
  if ($rcL -ne 0 -or $listLen -le 0) {
    throw "NO_CERTIFICADO_SMARTCARD_VALIDO"
  }
  $charsReaders = New-Object char[] $listLen
  [void][SigdPcScSigner]::SCardListReadersW($ctx, $null, $charsReaders, [ref]$listLen)
  $readerNames = @(((-join $charsReaders) -split "\`0") | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })

  $lectorObjetivo = $null
  foreach ($rn in $readerNames) {
    $ptr = [System.Runtime.InteropServices.Marshal]::StringToHGlobalUni($rn)
    try {
      $st = New-Object SigdPcScSigner+SCARD_READERSTATE
      $st.szReader = $ptr
      $st.dwCurrentState = 0
      $st.rgbAtr = New-Object byte[] 36
      $rcS = [SigdPcScSigner]::SCardGetStatusChangeW($ctx, 0, [ref]$st, 1)
      if ($rcS -eq 0 -and (([uint32]$st.dwEventState -band 0x20) -ne 0)) {
        $lectorObjetivo = $rn
        break
      }
    } finally {
      [System.Runtime.InteropServices.Marshal]::FreeHGlobal($ptr)
    }
  }

  if (-not $lectorObjetivo) {
    throw "NO_CERTIFICADO_SMARTCARD_VALIDO"
  }

  # 1) Preflight rapido de solo lectura: certificado del chip (multi-perfil DNIe 1.0/2.0/3.0), ruta de clave e intentos PIN restantes.
  # Se libera la transaccion ANTES de abrir Seguridad de Windows para evitar Event ID 623 (timeout 5s).
  $iasDetectado = $false
  $slotElegido = $null
  $certSeleccionado = $null
  $caChainChip = @()
  $intentosRestantes = $null
  $ahora = Get-Date

  $hPre = [IntPtr]::Zero
  [uint32]$protoPre = 0
  $rcPre = [SigdPcScSigner]::ConnectSharedWithRetry($ctx, $lectorObjetivo, [ref]$hPre, [ref]$protoPre)
  if ($rcPre -ne 0 -or $hPre -eq [IntPtr]::Zero) {
    throw ("SCARD_CONNECT_0x{0:X8}" -f $rcPre)
  }

  try {
    $rcTxPre = [SigdPcScSigner]::SCardBeginTransaction($hPre)
    if ($rcTxPre -ne 0) {
      throw ("SCARD_TX_0x{0:X8}" -f $rcTxPre)
    }
    try {
      $aidList = Get-SigdAidList ([SigdPcScSigner]::DiscoverEfDirAids($hPre, $protoPre))
      $discoveryPre = [SigdPcScSigner]::DiscoverCardCertificates($hPre, $protoPre, $aidList)
      $bundlePre = Convert-SigdDiscoveryToItems $discoveryPre $ahora
      $leidos = @($bundlePre.items)
      $caChainChip = @($bundlePre.caB64List)
      if ($leidos.Count -gt 0) {
        $iasDetectado = $true
        $aidPathSeleccionado = [byte[][]]$leidos[0].slot.AidPath
      }

      if ($iasDetectado -and $leidos.Count -gt 0) {
        if ($thumbObjetivo) {
          foreach ($item in $leidos) {
            if ($item.cert.Thumbprint -ieq $thumbObjetivo) {
              $slotElegido = $item
              break
            }
          }
        } else {
          $slotElegido = ($leidos | Where-Object { $_.isSigning -and $_.vigente } | Select-Object -First 1)
          if (-not $slotElegido) { $slotElegido = ($leidos | Where-Object { $_.vigente } | Select-Object -First 1) }
          if (-not $slotElegido) { $slotElegido = $leidos[0] }
        }

        if (-not $slotElegido) {
          throw "NO_CERTIFICADO_SMARTCARD_VALIDO"
        }

        $aidPathSeleccionado = [byte[][]]$slotElegido.slot.AidPath
        $certSeleccionado = $slotElegido.cert
        if ($certSeleccionado.NotBefore -gt $ahora -or $certSeleccionado.NotAfter -lt $ahora) {
          throw "TARJETA_CERTIFICADO_VENCIDO"
        }

        # Reseleccionar la ruta AID del slot elegido y consultar intentos PIN restantes (Lc=0)
        [void][SigdPcScSigner]::SelectAidPath($hPre, $protoPre, $aidPathSeleccionado)
        [uint16]$swCtr = 0
        [void][SigdPcScSigner]::TransmitWithSwQuiet($hPre, $protoPre, [byte[]]@(0x00,0x20,0x00,$slotElegido.slot.PinRef), [ref]$swCtr)
        if ($swCtr -eq 0x6983 -or $swCtr -eq 0x63C0) {
          throw "TARJETA_PIN_BLOQUEADO"
        }
        if (($swCtr -band 0xFFF0) -eq 0x63C0) {
          $intentosRestantes = ($swCtr -band 0x000F)
        }
      }
    } finally {
      [void][SigdPcScSigner]::SCardEndTransaction($hPre, 0)
    }
  } finally {
    [void][SigdPcScSigner]::SCardDisconnect($hPre, 0)
  }

  $firmaBytes = $null
  $pcscErrorDetail = $null

  # Si Windows ya cuenta con Minidriver/KSP/CSP registrado (p. ej. RENIEC CiaMD / Athena / Bit4id / Microsoft Smart Card),
  # priorizamos firma nativa de un solo dialogo antes del flujo APDU directo para no pedir el PIN dos veces.
  $certKsp = $null
  $thumbBusca = if ($thumbObjetivo) { $thumbObjetivo } elseif ($certSeleccionado) { [string]$certSeleccionado.Thumbprint } else { "" }
  $maxStoreTries = if ($iasDetectado -and $thumbBusca) { 4 } else { 1 }

  for ($intentoStore = 0; $intentoStore -lt $maxStoreTries; $intentoStore++) {
    $storeKsp = New-Object System.Security.Cryptography.X509Certificates.X509Store("My", "CurrentUser")
    $storeKsp.Open([System.Security.Cryptography.X509Certificates.OpenFlags]::ReadOnly)
    try {
      $candidatosKsp = @()
      foreach ($c in $storeKsp.Certificates) {
        if ($c.NotBefore -le $ahora -and $c.NotAfter -ge $ahora) {
          $checkSilent = -not ($iasDetectado -and $thumbBusca -and ($c.Thumbprint -ieq $thumbBusca))
          $meta = Get-SigdCertKeyInfo $c $checkSilent
          if ($meta.isEncOnly) { continue }
          if (-not [string]::IsNullOrWhiteSpace($meta.provider) -and ($meta.provider -match "Smart Card|Athena|RENIEC|Bit4id|Gemalto|Oberthur|IDEMIA|DNIe" -or $c.Issuer -match "RENIEC|ECEP|Bit4id")) {
            if ($thumbBusca -and ($c.Thumbprint -ieq $thumbBusca)) {
              $certKsp = $c
              break
            }
            if ($meta.silentOk) {
              $candidatosKsp += @{ cert = $c; isSigning = $meta.isSigning }
            }
          }
        }
      }
      if (-not $certKsp -and -not $iasDetectado -and $candidatosKsp.Count -gt 0) {
        $pref = ($candidatosKsp | Where-Object { $_.isSigning } | Select-Object -First 1)
        if ($pref) { $certKsp = $pref.cert } else { $certKsp = $candidatosKsp[0].cert }
      }
    } finally {
      $storeKsp.Close()
    }
    if ($null -ne $certKsp) { break }
    if ($intentoStore + 1 -lt $maxStoreTries) {
      Start-Sleep -Milliseconds 350
    }
  }

  if ($null -ne $certKsp) {
    $certSeleccionado = $certKsp
    $rsa = [System.Security.Cryptography.X509Certificates.RSACertificateExtensions]::GetRSAPrivateKey($certSeleccionado)
    if (-not $rsa) { throw "SIN_CLAVE_PRIVADA_SMARTCARD" }
    try {
      $ownerForm = New-Object System.Windows.Forms.Form
      $ownerForm.Text = "SIGD - Confirmacion de PIN DNIe"
      $ownerForm.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::FixedToolWindow
      $ownerForm.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
      $ownerForm.TopMost = $true
      $ownerForm.ShowInTaskbar = $false
      $ownerForm.Opacity = 0.01
      $ownerForm.Width = 10
      $ownerForm.Height = 10
      $ownerForm.Show()
      $ownerForm.Activate()
      [void][SigdPcScSigner]::AllowSetForegroundWindow(-1)
      [void][SigdPcScSigner]::SetForegroundWindow($ownerForm.Handle)
      [System.Windows.Forms.Application]::DoEvents()
      try {
        if ($rsa -is [System.Security.Cryptography.RSACng]) {
          try {
            $hwndBytes = [BitConverter]::GetBytes($ownerForm.Handle.ToInt64())
            $propHwnd = New-Object System.Security.Cryptography.CngProperty("HWND Handle", $hwndBytes, [System.Security.Cryptography.CngPropertyOptions]::None)
            $rsa.Key.SetProperty($propHwnd)
          } catch {}
        }
        $firmaBytes = $rsa.SignData($bytesParaFirmar, [System.Security.Cryptography.HashAlgorithmName]::SHA256, [System.Security.Cryptography.RSASignaturePadding]::Pkcs1)
      } finally {
        $ownerForm.Close()
        $ownerForm.Dispose()
      }
    } finally {
      try { $rsa.Dispose() } catch {}
    }
  } elseif ($iasDetectado) {
    # 2) Captura local del PIN mediante Seguridad de Windows (sin intermediarios Bit4id)
    $ownerForm = New-Object System.Windows.Forms.Form
    $ownerForm.Text = "SIGD - Confirmacion de PIN DNIe"
    $ownerForm.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::FixedToolWindow
    $ownerForm.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
    $ownerForm.TopMost = $true
    $ownerForm.ShowInTaskbar = $false
    $ownerForm.Opacity = 0.01
    $ownerForm.Width = 10
    $ownerForm.Height = 10
    $ownerForm.Show()
    $ownerForm.Activate()
    [void][SigdPcScSigner]::AllowSetForegroundWindow(-1)
    [void][SigdPcScSigner]::SetForegroundWindow($ownerForm.Handle)
    [System.Windows.Forms.Application]::DoEvents()

    [byte[]]$pinAscii = $null
    try {
      $cnMatch = [regex]::Match($certSeleccionado.Subject, '(?:^|,\\s*)CN=([^,]+)')
      $titularUi = if ($cnMatch.Success) {
        ($cnMatch.Groups[1].Value -replace '\\b(FIR|AUT|CIF)\\b|\\bhard\\b', '' -replace '\\s+', ' ').Trim()
      } else {
        "Titular DNIe"
      }
      $infoIntentos = if ($null -ne $intentosRestantes) { "Intentos disponibles en el chip: $intentosRestantes." } else { "" }

      $ui = New-Object SigdPcScSigner+CREDUI_INFO
      $ui.cbSize = [System.Runtime.InteropServices.Marshal]::SizeOf($ui)
      $ui.hwndParent = $ownerForm.Handle
      $ui.pszCaptionText = "Seguridad de Windows - Firma Digital DNIe"
      $ui.pszMessageText = "Ingrese el PIN de Firma de su DNIe ($titularUi). $infoIntentos"
      $ui.hbmBanner = [IntPtr]::Zero

      [uint32]$cbPack = 0
      [void][SigdPcScSigner]::CredPackAuthenticationBuffer(0, $titularUi, "", [IntPtr]::Zero, [ref]$cbPack)
      $inBuf = [IntPtr]::Zero
      if ($cbPack -gt 0) {
        $inBuf = [System.Runtime.InteropServices.Marshal]::AllocHGlobal([int]$cbPack)
        [void][SigdPcScSigner]::CredPackAuthenticationBuffer(0, $titularUi, "", $inBuf, [ref]$cbPack)
      }

      [IntPtr]$outBuf = [IntPtr]::Zero
      [uint32]$outSize = 0
      [uint32]$authPkg = 0
      [bool]$pfSave = $false
      try {
        # CREDUIWIN_GENERIC (0x01) | CREDUIWIN_IN_CRED_ONLY (0x20)
        $rcUi = [SigdPcScSigner]::CredUIPromptForWindowsCredentials([ref]$ui, 0, [ref]$authPkg, $inBuf, $cbPack, [ref]$outBuf, [ref]$outSize, [ref]$pfSave, 0x21)
        if ($rcUi -ne 0 -and $rcUi -ne 1223) {
          $authPkg = 0
          $pfSave = $false
          $outBuf = [IntPtr]::Zero
          $outSize = 0
          $rcUi = [SigdPcScSigner]::CredUIPromptForWindowsCredentials([ref]$ui, 0, [ref]$authPkg, $inBuf, $cbPack, [ref]$outBuf, [ref]$outSize, [ref]$pfSave, 0x01)
        }
        if ($rcUi -eq 1223) {
          throw "FIRMA_CANCELADA_USUARIO"
        }
        if ($rcUi -ne 0) {
          throw ("CREDUIPROMPT_0x{0:X8}" -f $rcUi)
        }

        $uBuf = New-Object char[] 256; [uint32]$uMax = 256
        $dBuf = New-Object char[] 256; [uint32]$dMax = 256
        $pBuf = New-Object char[] 256; [uint32]$pMax = 256
        $okUnpack = [SigdPcScSigner]::CredUnPackAuthenticationBuffer(0, $outBuf, $outSize, $uBuf, [ref]$uMax, $dBuf, [ref]$dMax, $pBuf, [ref]$pMax)
        try {
          if (-not $okUnpack) {
            throw "CREDUIPROMPT_UNPACK_ERROR"
          }
          $zeroIdx = [Array]::IndexOf($pBuf, [char]0)
          $pinLen = if ($zeroIdx -ge 0) { $zeroIdx } else { $pBuf.Length }
          if ($pinLen -eq 0) {
            throw "FIRMA_CANCELADA_USUARIO"
          }
          if ($pinLen -lt 4 -or $pinLen -gt 12) {
            throw "PIN_LONGITUD_INVALIDA"
          }
          for ($k = 0; $k -lt $pinLen; $k++) {
            $chCode = [int]$pBuf[$k]
            if ($chCode -lt 0x20 -or $chCode -gt 0x7E) {
              throw "PIN_LONGITUD_INVALIDA"
            }
          }
          $pinAscii = [System.Text.Encoding]::ASCII.GetBytes($pBuf, 0, $pinLen)
        } finally {
          [Array]::Clear($uBuf, 0, $uBuf.Length)
          [Array]::Clear($dBuf, 0, $dBuf.Length)
          [Array]::Clear($pBuf, 0, $pBuf.Length)
        }
      } finally {
        if ($inBuf -ne [IntPtr]::Zero) {
          [SigdPcScSigner]::ZeroNativeBuffer($inBuf, $cbPack)
          [System.Runtime.InteropServices.Marshal]::FreeHGlobal($inBuf)
        }
        if ($outBuf -ne [IntPtr]::Zero) {
          [SigdPcScSigner]::ZeroNativeBuffer($outBuf, $outSize)
          [SigdPcScSigner]::CoTaskMemFree($outBuf)
        }
      }
    } finally {
      $ownerForm.Close()
      $ownerForm.Dispose()
    }

    # 3) Transaccion PC/SC breve (<1s): VERIFY PIN + MSE:SET DST + PSO:CDS + VerifyHash matematico
    $hSign = [IntPtr]::Zero
    [uint32]$protoSign = 0
    $rcSignConn = [SigdPcScSigner]::ConnectSharedWithRetry($ctx, $lectorObjetivo, [ref]$hSign, [ref]$protoSign)
    if ($rcSignConn -ne 0 -or $hSign -eq [IntPtr]::Zero) {
      if ($null -ne $pinAscii) { [Array]::Clear($pinAscii, 0, $pinAscii.Length) }
      throw ("SCARD_CONNECT_SIGN_0x{0:X8}" -f $rcSignConn)
    }

    [byte[]]$verifyApdu = $null
    try {
      $rcTxSign = [SigdPcScSigner]::SCardBeginTransaction($hSign)
      if ($rcTxSign -ne 0) {
        throw ("SCARD_TX_SIGN_0x{0:X8}" -f $rcTxSign)
      }
      try {
        if (-not [SigdPcScSigner]::SelectAidPath($hSign, $protoSign, $aidPathSeleccionado)) {
          throw "IAS_AID_SW_6A82"
        }

        $derCheck = [SigdPcScSigner]::ReadDerFile($hSign, $protoSign, $slotElegido.slot.EfHi, $slotElegido.slot.EfLo)
        if ($null -eq $derCheck) {
          throw "TARJETA_CAMBIADA_DURANTE_FIRMA"
        }
        $certCheck = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new([byte[]]$derCheck)
        if ($certCheck.Thumbprint -ne $certSeleccionado.Thumbprint) {
          throw "TARJETA_CAMBIADA_DURANTE_FIRMA"
        }

        # Reseleccionar AID PKI tras leer el certificado para dejar el contexto DF limpio antes de MSE:SET + VERIFY
        if (-not [SigdPcScSigner]::SelectAidPath($hSign, $protoSign, $aidPathSeleccionado)) {
          throw "IAS_AID_SW_6A82"
        }

        $initAlg = [byte]$slotElegido.slot.AlgRef
        $kPrimary = [byte]$slotElegido.slot.KeyRef
        $kLocal = [byte]$slotElegido.slot.LocalKeyRef

        # En tarjetas IAS-ECC / SSCD / IDEMIA EID PE, MSE:SET (00 22 41 B6) se configura antes de VERIFY PIN.
        [uint16]$swMseInit = 0
        $mseInitApdu = [byte[]]@(0x00,0x22,0x41,0xB6,0x06,0x80,0x01,$initAlg,0x84,0x01,$kPrimary)
        [void][SigdPcScSigner]::TransmitWithSw($hSign, $protoSign, $mseInitApdu, [ref]$swMseInit)

        $verifyApdu = New-Object byte[] (5 + $pinAscii.Length)
        $verifyApdu[0] = 0x00; $verifyApdu[1] = 0x20; $verifyApdu[2] = 0x00; $verifyApdu[3] = $slotElegido.slot.PinRef; $verifyApdu[4] = [byte]$pinAscii.Length
        [Array]::Copy($pinAscii, 0, $verifyApdu, 5, $pinAscii.Length)

        [uint16]$swPin = 0
        [void][SigdPcScSigner]::TransmitWithSw($hSign, $protoSign, $verifyApdu, [ref]$swPin)

        # Solo si 6700 (Wrong length - no consume intento en ISO7816), probar relleno fijo storedLength 8 o 12
        if ($swPin -eq 0x6700 -and $pinAscii.Length -lt 12) {
          foreach ($padLen in @(8, 12)) {
            if ($pinAscii.Length -ge $padLen) { continue }
            foreach ($padB in @([byte]0xFF, [byte]0x00)) {
              [Array]::Clear($verifyApdu, 0, $verifyApdu.Length)
              $verifyApdu = New-Object byte[] (5 + $padLen)
              $verifyApdu[0] = 0x00; $verifyApdu[1] = 0x20; $verifyApdu[2] = 0x00; $verifyApdu[3] = $slotElegido.slot.PinRef; $verifyApdu[4] = [byte]$padLen
              for ($i = 0; $i -lt $padLen; $i++) { $verifyApdu[5 + $i] = $padB }
              [Array]::Copy($pinAscii, 0, $verifyApdu, 5, $pinAscii.Length)
              [void][SigdPcScSigner]::TransmitWithSw($hSign, $protoSign, $verifyApdu, [ref]$swPin)
              if ($swPin -ne 0x6700) { break }
            }
            if ($swPin -ne 0x6700) { break }
          }
        }

        [Array]::Clear($pinAscii, 0, $pinAscii.Length)

        if ($swPin -eq 0x6983 -or $swPin -eq 0x63C0) {
          throw "TARJETA_PIN_BLOQUEADO"
        }
        if (($swPin -band 0xFFF0) -eq 0x63C0) {
          $rest = ($swPin -band 0x000F)
          throw "PIN_INCORRECTO_ATTEMPTS_$rest"
        }
        if ($swPin -ne 0x9000) {
          throw ("VERIFY_PIN_SW_{0:X4}" -f $swPin)
        }

        # Hash SHA-256 + ASN.1 DigestInfo SHA-256 (PKCS#1 v1.5)
        $sha256Obj = [System.Security.Cryptography.SHA256]::Create()
        $sha256Hash = $sha256Obj.ComputeHash($bytesParaFirmar)
        $diPrefix = [byte[]]@(0x30,0x31,0x30,0x0d,0x06,0x09,0x60,0x86,0x48,0x01,0x65,0x03,0x04,0x02,0x01,0x05,0x00,0x04,0x20)
        $digestInfo = New-Object byte[] ($diPrefix.Length + $sha256Hash.Length)
        [Array]::Copy($diPrefix, 0, $digestInfo, 0, $diPrefix.Length)
        [Array]::Copy($sha256Hash, 0, $digestInfo, $diPrefix.Length, $sha256Hash.Length)

        $rsaPub = [System.Security.Cryptography.X509Certificates.RSACertificateExtensions]::GetRSAPublicKey($certSeleccionado)
        $modBytes = [int]($rsaPub.KeySize / 8)
        $paddedBlock = New-Object byte[] $modBytes
        $paddedBlock[0] = 0x00; $paddedBlock[1] = 0x01
        $psLen = $modBytes - 3 - $digestInfo.Length
        for ($i = 0; $i -lt $psLen; $i++) { $paddedBlock[2 + $i] = 0xFF }
        $paddedBlock[2 + $psLen] = 0x00
        [Array]::Copy($digestInfo, 0, $paddedBlock, 3 + $psLen, $digestInfo.Length)

        $trazas = New-Object System.Collections.Generic.List[string]
        $trazas.Add(("INIT_MSE_{0:X2}_{1:X2}={2:X4}" -f $initAlg, $kPrimary, $swMseInit))

        $combBrutas = @(
          @{ alg = $initAlg;    key = $kPrimary; mode = "DI51" },
          @{ alg = $initAlg;    key = $kPrimary; mode = "H32" },
          @{ alg = $initAlg;    key = $kPrimary; mode = "EXT256" },
          @{ alg = [byte]0x42;  key = $kPrimary; mode = "DI51" },
          @{ alg = [byte]0x42;  key = $kPrimary; mode = "H32" },
          @{ alg = [byte]0x42;  key = $kPrimary; mode = "EXT256" },
          @{ alg = [byte]0x42;  key = $kPrimary; mode = "HASH_CDS" },
          @{ alg = [byte]0x42;  key = $kLocal;   mode = "DI51" },
          @{ alg = [byte]0x42;  key = $kLocal;   mode = "H32" },
          @{ alg = [byte]0x42;  key = $kLocal;   mode = "EXT256" },
          @{ alg = [byte]0x02;  key = $kLocal;   mode = "DI51" },
          @{ alg = [byte]0x02;  key = $kLocal;   mode = "H32" },
          @{ alg = [byte]0x02;  key = $kLocal;   mode = "EXT256" },
          @{ alg = [byte]0x12;  key = $kPrimary; mode = "DI51" },
          @{ alg = [byte]0x12;  key = $kPrimary; mode = "EXT256" }
        )
        $combSeen = @{}
        $combinaciones = @()
        $esPrimeraComb = $true
        foreach ($cb in $combBrutas) {
          $ck = ("{0:X2}:{1:X2}:{2}" -f $cb.alg, $cb.key, $cb.mode)
          if ($combSeen.ContainsKey($ck)) { continue }
          $combSeen[$ck] = $true
          $combinaciones += @{ alg = $cb.alg; key = $cb.key; mode = $cb.mode; needReauth = (-not $esPrimeraComb) }
          $esPrimeraComb = $false
        }

        foreach ($comb in $combinaciones) {
          if ($comb.needReauth) {
            [uint16]$swMse = 0
            $mseApdu = [byte[]]@(0x00,0x22,0x41,0xB6,0x06,0x80,0x01,$comb.alg,0x84,0x01,$comb.key)
            [void][SigdPcScSigner]::TransmitWithSw($hSign, $protoSign, $mseApdu, [ref]$swMse)
            $trazas.Add(("MSE_{0:X2}_{1:X2}={2:X4}" -f $comb.alg, $comb.key, $swMse))
            if ($swMse -ne 0x9000) { continue }

            [uint16]$swRePin = 0
            [void][SigdPcScSigner]::TransmitWithSw($hSign, $protoSign, $verifyApdu, [ref]$swRePin)
            $trazas.Add(("REAUTH={0:X4}" -f $swRePin))
            if ($swRePin -ne 0x9000) {
              if (($swRePin -band 0xFFF0) -eq 0x63C0) {
                $restRe = ($swRePin -band 0x000F)
                throw "PIN_INCORRECTO_ATTEMPTS_$restRe"
              }
              throw ("VERIFY_REAUTH_SW_{0:X4}" -f $swRePin)
            }
          }

          $sigCand = $null
          [uint16]$swOp = 0
          if ($comb.mode -eq "DI51") {
            $apdu = New-Object byte[] (6 + $digestInfo.Length)
            $apdu[0]=0x00; $apdu[1]=0x2A; $apdu[2]=0x9E; $apdu[3]=0x9A; $apdu[4]=[byte]$digestInfo.Length
            [Array]::Copy($digestInfo, 0, $apdu, 5, $digestInfo.Length)
            $apdu[$apdu.Length - 1] = 0x00
            $sigCand = [SigdPcScSigner]::TransmitWithSw($hSign, $protoSign, $apdu, [ref]$swOp)
          } elseif ($comb.mode -eq "H32") {
            $apdu = New-Object byte[] (6 + $sha256Hash.Length)
            $apdu[0]=0x00; $apdu[1]=0x2A; $apdu[2]=0x9E; $apdu[3]=0x9A; $apdu[4]=[byte]$sha256Hash.Length
            [Array]::Copy($sha256Hash, 0, $apdu, 5, $sha256Hash.Length)
            $apdu[$apdu.Length - 1] = 0x00
            $sigCand = [SigdPcScSigner]::TransmitWithSw($hSign, $protoSign, $apdu, [ref]$swOp)
          } elseif ($comb.mode -eq "EXT256") {
            $apdu = New-Object byte[] (7 + $paddedBlock.Length + 2)
            $apdu[0]=0x00; $apdu[1]=0x2A; $apdu[2]=0x9E; $apdu[3]=0x9A
            $apdu[4]=0x00; $apdu[5]=[byte](($paddedBlock.Length -shr 8) -band 0xFF); $apdu[6]=[byte]($paddedBlock.Length -band 0xFF)
            [Array]::Copy($paddedBlock, 0, $apdu, 7, $paddedBlock.Length)
            $apdu[$apdu.Length - 2] = [byte](($modBytes -shr 8) -band 0xFF)
            $apdu[$apdu.Length - 1] = [byte]($modBytes -band 0xFF)
            $sigCand = [SigdPcScSigner]::TransmitWithSw($hSign, $protoSign, $apdu, [ref]$swOp)
          } elseif ($comb.mode -eq "HASH_CDS") {
            $hApdu = New-Object byte[] (5 + 2 + $sha256Hash.Length)
            $hApdu[0]=0x00; $hApdu[1]=0x2A; $hApdu[2]=0x90; $hApdu[3]=0xA0; $hApdu[4]=0x22
            $hApdu[5]=0x90; $hApdu[6]=0x20
            [Array]::Copy($sha256Hash, 0, $hApdu, 7, $sha256Hash.Length)
            [uint16]$swHash = 0
            [void][SigdPcScSigner]::TransmitWithSw($hSign, $protoSign, $hApdu, [ref]$swHash)
            $trazas.Add(("PSO_HASH_{0:X2}={1:X4}" -f $comb.alg, $swHash))
            $sigCand = [SigdPcScSigner]::TransmitWithSw($hSign, $protoSign, [byte[]]@(0x00,0x2A,0x9E,0x9A,0x00), [ref]$swOp)
          }

          $trazas.Add(("{0}_{1:X2}_{2:X2}={3:X4}" -f $comb.mode, $comb.alg, $comb.key, $swOp))
          if ($swOp -eq 0x9000 -and $null -ne $sigCand) {
            $lenGot = $sigCand.Length
            $okSig = ($lenGot -eq $modBytes) -and $rsaPub.VerifyHash($sha256Hash, $sigCand, [System.Security.Cryptography.HashAlgorithmName]::SHA256, [System.Security.Cryptography.RSASignaturePadding]::Pkcs1)
            $trazas.Add(("LEN={0};VFY={1}" -f $lenGot, $okSig))
            if ($okSig) {
              $firmaBytes = $sigCand
              break
            }
          }
        }

        if ($null -eq $firmaBytes) {
          $pcscErrorDetail = ("PSO_CDS_NO_VALID_SIG:" + ($trazas -join ";"))
        }
      } finally {
        if ($null -ne $verifyApdu) { [Array]::Clear($verifyApdu, 0, $verifyApdu.Length) }
        [void][SigdPcScSigner]::SCardEndTransaction($hSign, 0)
      }
    } finally {
      if ($null -ne $pinAscii) { [Array]::Clear($pinAscii, 0, $pinAscii.Length) }
      # SCARD_RESET_CARD (1): invalida el estado VERIFY PIN del chip al terminar la firma
      [void][SigdPcScSigner]::SCardDisconnect($hSign, 1)
    }
  }

  if ($null -eq $firmaBytes) {
    if ($pcscErrorDetail) { throw $pcscErrorDetail }
    throw "NO_CERTIFICADO_SMARTCARD_VALIDO"
  }

  $chainB64Out = @()
  $chainThumbsSeen = @{}
  foreach ($chipCaB64 in $caChainChip) {
    try {
      $chipCaObj = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new([Convert]::FromBase64String($chipCaB64))
      $tpChipCa = ([string]$chipCaObj.Thumbprint).ToUpperInvariant()
      if ($tpChipCa -ne ([string]$certSeleccionado.Thumbprint).ToUpperInvariant() -and -not $chainThumbsSeen.ContainsKey($tpChipCa)) {
        $chainThumbsSeen[$tpChipCa] = $true
        $chainB64Out += $chipCaB64
      }
    } catch {}
  }

  try {
    $xChain = New-Object System.Security.Cryptography.X509Certificates.X509Chain
    $xChain.ChainPolicy.RevocationMode = [System.Security.Cryptography.X509Certificates.X509RevocationMode]::NoCheck
    $xChain.ChainPolicy.VerificationFlags = [System.Security.Cryptography.X509Certificates.X509VerificationFlags]::AllFlags
    [void]$xChain.Build($certSeleccionado)
    foreach ($el in $xChain.ChainElements) {
      $elTp = ([string]$el.Certificate.Thumbprint).ToUpperInvariant()
      if ($elTp -ne ([string]$certSeleccionado.Thumbprint).ToUpperInvariant() -and -not $chainThumbsSeen.ContainsKey($elTp)) {
        $chainThumbsSeen[$elTp] = $true
        $chainB64Out += [Convert]::ToBase64String($el.Certificate.RawData)
      }
    }
    $xChain.Dispose()
  } catch {}

  if ($chainB64Out.Count -eq 0) {
    foreach ($locName in @("CurrentUser", "LocalMachine")) {
      foreach ($storeName in @("CA", "Root")) {
        try {
          $stAux = New-Object System.Security.Cryptography.X509Certificates.X509Store($storeName, $locName)
          $stAux.Open([System.Security.Cryptography.X509Certificates.OpenFlags]::ReadOnly)
          foreach ($caCert in $stAux.Certificates) {
            $caTp = ([string]$caCert.Thumbprint).ToUpperInvariant()
            if ($caCert.Subject -eq $certSeleccionado.Issuer -and $caTp -ne ([string]$certSeleccionado.Thumbprint).ToUpperInvariant() -and -not $chainThumbsSeen.ContainsKey($caTp)) {
              $chainThumbsSeen[$caTp] = $true
              $chainB64Out += [Convert]::ToBase64String($caCert.RawData)
            }
          }
          $stAux.Close()
        } catch {}
      }
    }
  }

  $resultado = @{
    firmaB64 = [Convert]::ToBase64String($firmaBytes)
    rawB64 = [Convert]::ToBase64String($certSeleccionado.RawData)
    chainB64 = @($chainB64Out)
    thumbprint = [string]$certSeleccionado.Thumbprint
    subject = [string]$certSeleccionado.Subject
    issuer = [string]$certSeleccionado.Issuer
    serialNumber = [string]$certSeleccionado.SerialNumber
  } | ConvertTo-Json -Depth 4 -Compress

  [Console]::Out.WriteLine("${MARCADOR_INICIO}" + $resultado + "${MARCADOR_FIN}")
} finally {
  if ($ctx -ne [IntPtr]::Zero) {
    [void][SigdPcScSigner]::SCardReleaseContext($ctx)
  }
}
`;

export function construirCertificadosNormalizados(certsRaw: RespuestaPowerShellRaw['certs']): CertificadoSmartCardWindows[] {
  const ahora = Date.now();
  const lista = certsRaw.map((c) => {
    const info = extraerDniYNombreDeSubject(c.Subject);
    const validFrom = new Date(c.NotBefore).toISOString();
    const validTo = new Date(c.NotAfter).toISOString();
    const esVigente = ahora >= Date.parse(validFrom) && ahora <= Date.parse(validTo);
    const ku = (c.KeyUsage ?? '').trim();
    const soloCifrado =
      (/KeyEncipherment|DataEncipherment/i.test(ku) && !/NonRepudiation|DigitalSignature/i.test(ku)) ||
      /\bCIF\b/i.test(c.Subject);
    const esFirmaDnie =
      !soloCifrado &&
      (/NonRepudiation/i.test(ku) ||
        (/\bFIR(?:MA)?\b|\(FA\)|_FA\b|P_FA/i.test(c.Subject) && !/\b(AUT|CIF)\b/i.test(c.Subject)));
    return {
      id: c.Thumbprint,
      subject: c.Subject,
      issuer: c.Issuer,
      serialNumber: c.SerialNumber,
      thumbprint: c.Thumbprint.toLowerCase(),
      validFrom,
      validTo,
      dni: info.dni,
      nombreCompleto: info.nombreCompleto || c.Subject,
      algoritmo: 'SHA256withRSA',
      esVigente,
      provider: c.Provider || 'Microsoft Smart Card Key Storage Provider',
      esFirmaDnie,
      pem: derB64APem(c.RawB64),
    };
  });

  return lista.sort((a, b) => {
    const diffVigencia = Number(b.esVigente) - Number(a.esVigente);
    if (diffVigencia !== 0) return diffVigencia;
    return Number(b.esFirmaDnie) - Number(a.esFirmaDnie);
  });
}

export async function consultarEstadoLectorWindows(): Promise<EstadoLectorPcScWindows> {
  const ahoraIso = new Date().toISOString();

  if (process.platform !== 'win32') {
    return {
      ok: true,
      enNubeSinUsbServidor: true,
      integracionPendiente: false,
      lectorConectado: false,
      lectorNombre: null,
      lectoresDetectados: [],
      instanciaUsbActiva: null,
      claveRegistroWindows: null,
      grupoPCSC: null,
      protocolo: null,
      atrChip: null,
      estado: 'ENTORNO_SIN_PCSC_WINDOWS',
      estadoRanura: 'ENTORNO_LINUX_SIN_USB_LOCAL',
      tarjetaDetectada: false,
      tarjetaMalInsertada: false,
      escritorioWindows: null,
      escritorioInteractivoVisible: false,
      certificadoChip: null,
      certificados: [],
      timestamp: ahoraIso,
      mensaje:
        'El servidor se ejecuta en un contenedor Linux sin acceso directo al puerto USB local del cliente.',
    };
  }

  const { stdout } = await ejecutarPowerShellPcSc(SCRIPT_PROBE_WINSCARD, { timeoutMs: 15000 });
  const raw = parsearJsonEntreMarcadores<RespuestaPowerShellRaw>(stdout);

  const lectores = Array.isArray(raw.readers) ? raw.readers : raw.readers ? [raw.readers] : [];
  const pnpLista = Array.isArray(raw.pnpReaders) ? raw.pnpReaders : raw.pnpReaders ? [raw.pnpReaders] : [];
  const certsListaRaw = Array.isArray(raw.certs) ? raw.certs : raw.certs ? [raw.certs] : [];
  const lectorConTarjeta = lectores.find((r) => r.cardPresent);
  const lectorPrincipal = lectorConTarjeta ?? lectores[0] ?? null;
  const lectorConectado = lectores.length > 0 || pnpLista.length > 0;
  const lectorNombre = lectorPrincipal?.name ?? pnpLista[0]?.FriendlyName ?? null;
  const instanciaUsbActiva = pnpLista[0]?.InstanceId ?? null;
  const tarjetaDetectada = Boolean(lectorPrincipal?.cardPresent);
  const tarjetaMalInsertada = Boolean(lectorPrincipal?.mute);
  const atrChip = lectorPrincipal?.atrHex ?? null;

  const certificadosNormalizados = tarjetaDetectada
    ? construirCertificadosNormalizados(certsListaRaw)
    : [];
  const certPreferido = certificadosNormalizados[0] ?? null;

  let estado: EstadoLectorPcScWindows['estado'] = 'LECTOR_NO_PRESENTE';
  let estadoRanura = 'DESCONECTADO';
  let mensaje = 'No se detectó ningún lector de tarjetas inteligentes USB conectado en Windows (PC/SC).';

  if (lectorConectado && !tarjetaDetectada && !tarjetaMalInsertada) {
    estado = 'LECTOR_PRESENTE_SIN_TARJETA';
    estadoRanura = 'RANURA_VACIA';
    mensaje = `Lector físico activo (${lectorNombre}). Inserte el DNI electrónico en la ranura para leer certificados y firmar.`;
  } else if (lectorConectado && tarjetaMalInsertada) {
    estado = 'TARJETA_MUTE_MAL_INSERTADA';
    estadoRanura = 'TARJETA_MUTE';
    mensaje = `El lector (${lectorNombre}) detecta tarjeta, pero no responde al ATR (limpie el chip o vuelva a insertarla).`;
  } else if (lectorConectado && tarjetaDetectada && certPreferido) {
    estado = 'CERTIFICADO_VALIDO';
    estadoRanura = 'DNIe_LISTO_WINDOWS_KSP';
    mensaje = `Lector activo (${lectorNombre}) y certificado real detectado (${certPreferido.nombreCompleto} · DNI ${certPreferido.dni}). Listo para firmar con diálogo PIN nativo de Windows.`;
  } else if (lectorConectado && tarjetaDetectada) {
    estado = 'TARJETA_PRESENTE';
    estadoRanura = 'ATR_DETECTADO_SIN_CERT_MY';
    mensaje = `Tarjeta detectada en ${lectorNombre} (ATR ${atrChip}), pero aún no figuran certificados SmartCard en el almacén Personal de Windows.`;
  }

  const escritorioWindows = raw.desktopName?.trim() || null;
  const escritorioInteractivoVisible = !escritorioWindows || escritorioWindows.toLowerCase() === 'default';

  return {
    ok: true,
    enNubeSinUsbServidor: false,
    integracionPendiente: false,
    lectorConectado,
    lectorNombre,
    lectoresDetectados: lectores.map((r) => r.name),
    instanciaUsbActiva,
    claveRegistroWindows: instanciaUsbActiva ? `HKLM\\SYSTEM\\CurrentControlSet\\Enum\\${instanciaUsbActiva}` : null,
    grupoPCSC: lectores.length > 0 ? 'SCard$DefaultReaders (WinSCard T=0/T=1)' : null,
    protocolo: tarjetaDetectada ? 'PC/SC + Microsoft Smart Card Key Storage Provider' : null,
    atrChip,
    estado,
    estadoRanura,
    tarjetaDetectada,
    tarjetaMalInsertada,
    escritorioWindows,
    escritorioInteractivoVisible,
    certificadoChip: certPreferido
      ? {
          dni: certPreferido.dni,
          nombreCompleto: certPreferido.nombreCompleto,
          issuer: certPreferido.issuer,
          serialNumber: certPreferido.serialNumber,
          thumbprint: certPreferido.thumbprint,
          validFrom: certPreferido.validFrom,
          validTo: certPreferido.validTo,
          esVigente: certPreferido.esVigente,
        }
      : null,
    certificados: certificadosNormalizados,
    timestamp: ahoraIso,
    mensaje,
  };
}

export async function leerTarjetaDnieWindows(
  codigoFiltro?: string,
): Promise<{
  ok: true;
  lectorConectado: boolean;
  tarjetaDetectada: boolean;
  atrChip: string | null;
  titular: TitularTarjetaDnieLeido | null;
  mensaje: string;
}> {
  const estado = await consultarEstadoLectorWindows();
  if (!estado.lectorConectado) {
    return {
      ok: true,
      lectorConectado: false,
      tarjetaDetectada: false,
      atrChip: null,
      titular: null,
      mensaje: estado.mensaje,
    };
  }
  if (!estado.tarjetaDetectada || !estado.certificadoChip) {
    return {
      ok: true,
      lectorConectado: true,
      tarjetaDetectada: estado.tarjetaDetectada,
      atrChip: estado.atrChip,
      titular: null,
      mensaje: estado.mensaje,
    };
  }

  const limpio = (codigoFiltro ?? '').trim().replace(/\D/g, '');
  const cert = estado.certificados[0];
  if (limpio.length === 8 && cert.dni && limpio !== cert.dni) {
    throw new AppError({
      status: 422,
      code: 'DNI_TARJETA_NO_COINCIDE',
      message: `El DNI ingresado (${limpio}) no coincide con el DNI del chip DNIe conectado en el lector (${cert.dni}).`,
    });
  }

  const infoSubj = extraerDniYNombreDeSubject(cert.subject);
  const partesAp = infoSubj.apellidos ? infoSubj.apellidos.split(/\s+/) : [];
  const apPaterno = partesAp[0] ?? '';
  const apMaterno = partesAp.slice(1).join(' ');
  const cuiVerif = calcularDigitoVerificadorDniPeru(cert.dni);

  return {
    ok: true,
    lectorConectado: true,
    tarjetaDetectada: true,
    atrChip: estado.atrChip,
    mensaje: `Certificado X.509 real leído desde ${estado.lectorNombre}.`,
    titular: {
      dni: cert.dni,
      digitoVerificador: cuiVerif,
      cuiCompleto: cuiVerif ? `${cert.dni}-${cuiVerif}` : cert.dni,
      nombres: infoSubj.nombres || cert.nombreCompleto,
      apellidoPaterno: apPaterno,
      apellidoMaterno: apMaterno,
      fechaNacimiento: '',
      sexo: '',
      estadoCivil: '',
      nacionalidad: 'PER',
      fechaEmision: cert.validFrom.slice(0, 10),
      fechaCaducidad: cert.validTo.slice(0, 10),
      numeroTarjeta: cert.serialNumber,
      can: limpio.length === 6 ? limpio : '',
      ubigeoNacimiento: '',
      departamento: '',
      provincia: '',
      distrito: '',
      direccion: '',
      direccionCompleta: 'Leído desde certificado X.509 RENIEC (sin exposición de domicilio privado)',
      grupoVotacion: '',
      mrzLinea1: `I<PER${cert.dni}<<${cert.serialNumber.slice(0, 10)}`.padEnd(30, '<'),
      mrzLinea2: `ECEP-RENIEC<FIR<VALIDO<HASTA<${cert.validTo.slice(0, 10)}`.padEnd(30, '<'),
      mrzLinea3: `${apPaterno}<${apMaterno}<<${(infoSubj.nombres || '').replace(/\s+/g, '<')}`.slice(0, 30),
      correo: '',
      celular: '',
      encontradoEnPadron: false,
      certificadoThumbprint: cert.thumbprint,
      certificadoIssuer: cert.issuer,
      atrChip: estado.atrChip ?? '',
    },
  };
}

export function mapearErrorWindowsKsp(err: unknown): AppError {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('NO_CERTIFICADO_SMARTCARD_VALIDO')) {
    return new AppError({
      status: 422,
      code: 'TARJETA_SIN_CERTIFICADO_VALIDO',
      message:
        'No se encontró un certificado DNIe vigente en el chip o lector conectado. Verifique que el DNIe esté bien insertado.',
    });
  }
  if (msg.includes('TARJETA_CERTIFICADO_VENCIDO')) {
    return new AppError({
      status: 422,
      code: 'TARJETA_CERTIFICADO_VENCIDO',
      message: 'El certificado digital de firma del DNIe se encuentra vencido o aún no vigente.',
    });
  }
  if (msg.includes('TARJETA_PIN_BLOQUEADO')) {
    return new AppError({
      status: 423,
      code: 'TARJETA_PIN_BLOQUEADO',
      message:
        'El PIN de firma del DNIe está bloqueado (0 intentos restantes). Debe desbloquearlo con su código PUK en un módulo MAC o RENIEC.',
    });
  }
  if (msg.includes('PIN_LONGITUD_INVALIDA')) {
    return new AppError({
      status: 422,
      code: 'PIN_LONGITUD_INVALIDA',
      message: 'El PIN del DNIe debe tener entre 4 y 8 caracteres válidos.',
    });
  }
  const matchPinIntentos = /PIN_INCORRECTO_ATTEMPTS_(\d+)/.exec(msg);
  if (matchPinIntentos) {
    return new AppError({
      status: 422,
      code: 'PIN_INCORRECTO',
      message: `El PIN de firma ingresado fue rechazado por el chip del DNIe. Intentos restantes: ${matchPinIntentos[1]}.`,
    });
  }
  if (msg.includes('TARJETA_CAMBIADA_DURANTE_FIRMA')) {
    return new AppError({
      status: 409,
      code: 'TARJETA_CAMBIADA_DURANTE_FIRMA',
      message: 'El DNIe fue retirado o cambiado durante el ingreso del PIN. Intente nuevamente.',
    });
  }
  if (/FIRMA_CANCELADA_USUARIO|canceled|cancelled|1223|8010006E|cancel/i.test(msg)) {
    return new AppError({
      status: 409,
      code: 'FIRMA_CANCELADA_USUARIO',
      message: 'La solicitud de firma fue cancelada en el diálogo de PIN de Windows.',
    });
  }
  if (msg.includes('PSO_CDS_NO_VALID_SIG')) {
    return new AppError({
      status: 422,
      code: 'CHIP_DNIE_REQUIERE_CANAL_MINIDRIVER',
      message:
        'El DNIe aceptó el PIN, pero este chip (NXP/RENIEC) rechazó firmar por APDU directo sin canal criptográfico del controlador (ISO 6985) y no hay un Minidriver/KSP de DNIe registrado en Windows para completar la firma.',
      detail: msg.slice(0, 500),
    });
  }
  const matchVerifySw = /VERIFY_(?:PIN|REAUTH)_SW_([0-9A-F]{4})/i.exec(msg);
  if (matchVerifySw) {
    return new AppError({
      status: 422,
      code: 'CHIP_DNIE_ESTADO_VERIFICACION',
      message: `El chip del DNIe rechazó la condición de verificación (código ISO ${matchVerifySw[1].toUpperCase()}).`,
      detail: msg.slice(0, 500),
    });
  }
  if (/\b(wrong\s+pin|incorrect\s+pin|pin\s+incorrecto|8010006B|SCARD_W_WRONG_CHV)\b/i.test(msg)) {
    return new AppError({
      status: 422,
      code: 'PIN_INCORRECTO',
      message: 'El chip del DNIe rechazó el PIN ingresado al intentar firmar.',
    });
  }
  if (/removed|no smart card|80100069|8010000C|communicat|SCARD_CONNECT|SCARD_TRANSMIT/i.test(msg)) {
    return new AppError({
      status: 409,
      code: 'LECTOR_O_TARJETA_DESCONECTADA',
      message:
        'No fue posible completar la comunicación PC/SC con el DNIe durante la firma. Mantenga la tarjeta insertada hasta concluir.',
    });
  }
  return new AppError({
    status: 500,
    code: 'ERROR_FIRMA_WINDOWS_KSP',
    message: 'No se pudo completar la operación criptográfica con el DNIe mediante PC/SC Windows.',
    detail: msg.slice(0, 500),
  });
}

/**
 * Ejecuta firma RSA-SHA256 real sobre bytes arbitrarios usando Microsoft Smart Card Key Storage Provider.
 * Windows muestra su diálogo nativo de PIN al usuario; el servidor jamás solicita ni recibe el PIN.
 */
export async function firmarBytesConWindowsKsp(params: {
  payloadBytes: Buffer;
  thumbprint?: string;
}): Promise<ResultadoFirmaWindowsKsp> {
  if (process.platform !== 'win32') {
    throw new AppError({
      status: 422,
      code: 'ENTORNO_SIN_PCSC_WINDOWS',
      message: 'La firma física directa requiere ejecutarse en una estación Windows con lector conectado.',
    });
  }

  const estado = await consultarEstadoLectorWindows();
  if (!estado.lectorConectado || !estado.tarjetaDetectada) {
    throw new AppError({
      status: 409,
      code: 'TARJETA_DNIE_NO_INSERTADA',
      message: estado.mensaje,
    });
  }
  if (!estado.escritorioInteractivoVisible) {
    throw new AppError({
      status: 409,
      code: 'BACKEND_EN_ESCRITORIO_AISLADO',
      message:
        `El puente local DNIe se ejecutó dentro del escritorio aislado '${estado.escritorioWindows ?? 'no-interactivo'}' y Windows bloquea mostrar el diálogo PIN en tu escritorio visible (WinSta0\\Default). ` +
        `Cierra esa instancia e inicia el puente desde tu propia ventana de Windows ejecutando Iniciar-Puente-DNIe-SIGD.bat (o "npm --prefix backend run dnie:bridge"), o utiliza la pestaña "Firma Externa (ReFirma PDF / Firma Perú)".`,
    });
  }

  let rawSign: {
    firmaB64: string;
    rawB64: string;
    chainB64: string[];
    thumbprint: string;
    subject: string;
    issuer: string;
    serialNumber: string;
  };

  try {
    const { stdout } = await ejecutarPowerShellPcSc(SCRIPT_SIGN_WINDOWS_KSP, {
      interactivoPin: true,
      timeoutMs: 120_000,
      envExtra: {
        SIGD_KSP_INPUT_B64: params.payloadBytes.toString('base64'),
        SIGD_KSP_THUMBPRINT: params.thumbprint?.trim() || '',
      },
    });
    rawSign = parsearJsonEntreMarcadores(stdout);
  } catch (err) {
    throw mapearErrorWindowsKsp(err);
  }

  const certPem = derB64APem(rawSign.rawB64);
  const infoSubj = extraerDniYNombreDeSubject(rawSign.subject);
  const chainB64Lista = Array.isArray(rawSign.chainB64)
    ? rawSign.chainB64
    : typeof rawSign.chainB64 === 'string' && rawSign.chainB64
      ? [rawSign.chainB64]
      : [];

  return {
    hashSha256: crypto.createHash('sha256').update(params.payloadBytes).digest('hex').toLowerCase(),
    firmaB64: rawSign.firmaB64,
    certificadoPem: certPem,
    certificadosCadenaPem: chainB64Lista.map(derB64APem),
    thumbprint: rawSign.thumbprint.toLowerCase(),
    subject: rawSign.subject,
    issuer: rawSign.issuer,
    dni: infoSubj.dni,
    nombreCompleto: infoSubj.nombreCompleto || rawSign.subject,
    algoritmo: 'SHA256withRSA',
    proveedor: 'WINDOWS_SMARTCARD_KSP',
    lectorNombre: estado.lectorNombre ?? 'Lector SmartCard Windows',
    instanciaUsbActiva: estado.instanciaUsbActiva,
  };
}

/**
 * Construye una actualización incremental PAdES real (`/ByteRange` + `/Contents` CMS PKCS#7),
 * solicita al chip DNIe firmar los atributos autenticados mediante diálogo PIN nativo de Windows
 * y devuelve el PDF firmado listo para `PadesVerifierService`.
 */
export async function firmarPdfPadesConWindowsKsp(params: {
  pdfPreparado: Buffer;
  thumbprint?: string;
  firmanteNombre?: string;
  firmanteDni?: string;
  motivo?: string;
}): Promise<{
  pdfFirmado: Buffer;
  pdfFirmadoB64: string;
  sha256Firmado: string;
  certificadoPem: string;
  thumbprint: string;
  dniTitular: string;
  nombreTitular: string;
  lectorNombre: string;
}> {
  let firmanteNombre = params.firmanteNombre?.trim() || '';
  let firmanteDni = params.firmanteDni?.trim() || '';
  if (!firmanteNombre || !firmanteDni) {
    const estadoChip = await consultarEstadoLectorWindows().catch(() => undefined);
    const certChip =
      estadoChip?.certificados?.find(
        (c) => params.thumbprint && c.thumbprint.toLowerCase() === params.thumbprint.trim().toLowerCase(),
      ) ?? estadoChip?.certificadoChip;
    if (!firmanteNombre && certChip?.nombreCompleto) firmanteNombre = certChip.nombreCompleto;
    if (!firmanteDni && certChip?.dni) firmanteDni = certChip.dni;
  }

  const rev = await prepararRevisionIncrementalPdfPadesConEstampa(params.pdfPreparado, {
    firmanteNombre: firmanteNombre || 'TITULAR DNIE',
    firmanteDni: firmanteDni || undefined,
    motivo: params.motivo?.trim() || 'Soy el autor del documento',
    fecha: new Date(),
  });
  const ksp = await firmarBytesConWindowsKsp({
    payloadBytes: rev.payloadParaFirmar,
    thumbprint: params.thumbprint,
  });

  const cmsDer = ensamblarCmsSignedDataConFirmaExterna({
    certificadoPem: ksp.certificadoPem,
    certificadosCadenaPem: ksp.certificadosCadenaPem,
    signedAttrsValueBytes: rev.signedAttrsValueBytes,
    firmaBytes: Buffer.from(ksp.firmaB64, 'base64'),
  });

  const pdfFirmado = inyectarCmsEnPdfIncremental(
    rev.plantillaBuf,
    rev.b,
    rev.contentsHexLen,
    cmsDer,
  );

  return {
    pdfFirmado,
    pdfFirmadoB64: pdfFirmado.toString('base64'),
    sha256Firmado: crypto.createHash('sha256').update(pdfFirmado).digest('hex').toLowerCase(),
    certificadoPem: ksp.certificadoPem,
    thumbprint: ksp.thumbprint,
    dniTitular: ksp.dni,
    nombreTitular: ksp.nombreCompleto,
    lectorNombre: ksp.lectorNombre,
  };
}
