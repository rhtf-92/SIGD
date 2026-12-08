import type { DniHardwareAdapter } from './dnieAdapter.types';
import { MockDniProvider, type ConfiguracionMockDnie } from './MockDniProvider';
import { LocalBridgeDniProvider } from './LocalBridgeDniProvider';

let adaptadorActivo: DniHardwareAdapter | null = null;

export function obtenerAdaptadorDnie(): DniHardwareAdapter {
  if (adaptadorActivo) {
    return adaptadorActivo;
  }

  const envVite = typeof window !== 'undefined' ? (import.meta as any).env : undefined;
  const bridgeUrl = (
    envVite?.VITE_DNIE_BRIDGE_URL ??
    (typeof process !== 'undefined' ? process.env.VITE_DNIE_BRIDGE_URL : '') ??
    ''
  ).trim();
  const esTest =
    envVite?.MODE === 'test' ||
    (typeof window !== 'undefined' && Boolean((window as any).__VITEST__));

  if (!esTest && (Boolean(bridgeUrl) || envVite?.PROD)) {
    adaptadorActivo = new LocalBridgeDniProvider();
  } else {
    adaptadorActivo = new MockDniProvider();
  }

  return adaptadorActivo;
}

export function establecerAdaptadorDnie(adaptador: DniHardwareAdapter | null): void {
  adaptadorActivo = adaptador;
}

export function configurarMockDnie(config: ConfiguracionMockDnie): MockDniProvider {
  const mock = new MockDniProvider(config);
  adaptadorActivo = mock;
  return mock;
}
