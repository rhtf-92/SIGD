/**
 * Soporte híbrido para Lector físico USB Bit4id miniLector EVO v2 y lectores CCID Smart Card
 * tanto en localhost como en el dominio público HTTPS (https://sigd-iestp-suiza.onrender.com):
 * 1) Intenta puente local Windows PC/SC (http://127.0.0.1:3000) si está activo en la PC.
 * 2) Usa WebUSB estándar del navegador (navigator.usb) para detectar en vivo la conexión/desconexión
 *    del cable USB del lector Bit4id y consultar el estado del slot CCID directamente desde Chrome/Edge.
 */

const VENDOR_IDS_LECTORES_SMARTCARD = [
  0x25dd, // Bit4id (miniLector EVO v2 / miniLector S)
  0x072f, // Advanced Card Systems (ACS ACR38 / ACR39)
  0x04e6, // Identiv / SCM Microsystems
  0x08e6, // Gemalto / Thales PC Twin
  0x0b97, // O2Micro SmartCardReader
  0x076b, // HID Global Omnikey
];

export interface EstadoWebUsbBit4id {
  soportado: boolean;
  lectorEmparejado: boolean;
  lectorNombre: string | null;
  tarjetaEnRanuraWebUsb: boolean | null;
  atrHex: string | null;
}

function esDispositivoLectorSmartCard(dev: any): boolean {
  if (!dev) return false;
  if (VENDOR_IDS_LECTORES_SMARTCARD.includes(Number(dev.vendorId))) {
    return true;
  }
  const configs = dev.configurations || [];
  for (const cfg of configs) {
    for (const iface of cfg.interfaces || []) {
      for (const alt of iface.alternates || []) {
        if (alt.interfaceClass === 0x0b) return true; // 0x0B = USB Smart Card CCID
      }
    }
  }
  return false;
}

export function soportaWebUsbNavegador(): boolean {
  return typeof navigator !== 'undefined' && Boolean((navigator as any).usb);
}

/**
 * Intenta consultar el estado físico del slot CCID vía WebUSB (0x65 PC_to_RDR_GetSlotStatus).
 * Si el servicio SCardSvr de Windows retiene la interfaz en exclusiva (habitual cuando hay tarjeta),
 * conserva la detección física del lector USB conectado sin lanzar error.
 */
async function consultarSlotCcidWebUsb(dev: any): Promise<{
  tarjetaPresente: boolean | null;
  atrHex: string | null;
}> {
  try {
    if (!dev.opened) {
      await dev.open();
    }
    if (!dev.configuration) {
      await dev.selectConfiguration(1);
    }

    let ifaceNum = 0;
    let epOut = 0;
    let epIn = 0;

    for (const iface of dev.configuration?.interfaces || []) {
      for (const alt of iface.alternates || []) {
        if (alt.interfaceClass === 0x0b || epOut === 0) {
          ifaceNum = iface.interfaceNumber;
          for (const ep of alt.endpoints || []) {
            if (ep.type === 'bulk' && ep.direction === 'out') epOut = ep.endpointNumber;
            if (ep.type === 'bulk' && ep.direction === 'in') epIn = ep.endpointNumber;
          }
        }
      }
    }

    if (!epOut || !epIn) {
      return { tarjetaPresente: null, atrHex: null };
    }

    await dev.claimInterface(ifaceNum);
    try {
      // CCID PC_to_RDR_IccPowerOn (0x62) para comprobar contacto real con el chip y leer su ATR
      const powerOn = new Uint8Array([0x62, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00]);
      await dev.transferOut(epOut, powerOn);
      const res = await dev.transferIn(epIn, 128);
      if (res?.data && res.data.byteLength >= 10) {
        const bytes = new Uint8Array(res.data.buffer, res.data.byteOffset, res.data.byteLength);
        const bStatus = bytes[7];
        const iccStatus = bStatus & 0x03; // 0 = presente y activo, 1 = presente inactivo, 2 = sin tarjeta
        const dataLen = bytes[1] | (bytes[2] << 8);
        if (iccStatus === 2) {
          return { tarjetaPresente: false, atrHex: null };
        }
        if (iccStatus === 0 && dataLen > 0 && bytes.length >= 10 + dataLen) {
          const atr = Array.from(bytes.slice(10, 10 + dataLen))
            .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
            .join(' ');
          return { tarjetaPresente: true, atrHex: atr };
        }
        return { tarjetaPresente: iccStatus === 0, atrHex: null };
      }
    } finally {
      try {
        await dev.releaseInterface(ifaceNum);
      } catch {
        // ignore
      }
    }
  } catch {
    // En Windows, SCardSvr suele tomar control exclusivo de la interfaz CCID: el lector USB sí está conectado.
  }
  return { tarjetaPresente: null, atrHex: null };
}

export async function consultarEstadoWebUsbEmparejado(): Promise<EstadoWebUsbBit4id> {
  if (!soportaWebUsbNavegador()) {
    return {
      soportado: false,
      lectorEmparejado: false,
      lectorNombre: null,
      tarjetaEnRanuraWebUsb: null,
      atrHex: null,
    };
  }

  try {
    const usb = (navigator as any).usb;
    const dispositivos: any[] = await usb.getDevices();
    const lector = dispositivos.find(esDispositivoLectorSmartCard);
    if (!lector) {
      return {
        soportado: true,
        lectorEmparejado: false,
        lectorNombre: null,
        tarjetaEnRanuraWebUsb: null,
        atrHex: null,
      };
    }

    const nombre =
      lector.productName ||
      (lector.vendorId === 0x25dd ? 'BIT4ID miniLector EVO v2' : 'Lector SmartCard DNIe USB');
    const ccid = await consultarSlotCcidWebUsb(lector);

    return {
      soportado: true,
      lectorEmparejado: true,
      lectorNombre: nombre,
      tarjetaEnRanuraWebUsb: ccid.tarjetaPresente,
      atrHex: ccid.atrHex,
    };
  } catch {
    return {
      soportado: true,
      lectorEmparejado: false,
      lectorNombre: null,
      tarjetaEnRanuraWebUsb: null,
      atrHex: null,
    };
  }
}

export async function solicitarVinculacionWebUsbBit4id(): Promise<EstadoWebUsbBit4id> {
  if (!soportaWebUsbNavegador()) {
    throw new Error(
      'Su navegador no soporta WebUSB. Utilice Google Chrome o Microsoft Edge para vincular el lector USB Bit4id.',
    );
  }

  const usb = (navigator as any).usb;
  const filtros = [
    ...VENDOR_IDS_LECTORES_SMARTCARD.map((vendorId) => ({ vendorId })),
    { classCode: 0x0b },
  ];

  const dispositivo = await usb.requestDevice({ filters: filtros });
  const nombre =
    dispositivo?.productName ||
    (dispositivo?.vendorId === 0x25dd ? 'BIT4ID miniLector EVO v2' : 'Lector SmartCard DNIe USB');
  const ccid = await consultarSlotCcidWebUsb(dispositivo);

  return {
    soportado: true,
    lectorEmparejado: Boolean(dispositivo),
    lectorNombre: nombre,
    tarjetaEnRanuraWebUsb: ccid.tarjetaPresente,
    atrHex: ccid.atrHex,
  };
}

/**
 * Consulta el agente local en http://127.0.0.1:3000 cuando la app está abierta desde el dominio Render
 * en la misma computadora donde corre el backend local Windows.
 */
export async function consultarAgenteLocalPcSc<T = any>(ruta = '/api/v1/firma/dnie/estado-lector'): Promise<T | null> {
  if (typeof window === 'undefined') return null;
  const esLocalhost = /^(localhost|127\.0\.0\.1)$/i.test(window.location.hostname);
  if (esLocalhost) return null;

  try {
    const resp = await fetch(`http://127.0.0.1:3000${ruta}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(900),
    });
    if (!resp.ok) return null;
    return (await resp.json()) as T;
  } catch {
    return null;
  }
}
