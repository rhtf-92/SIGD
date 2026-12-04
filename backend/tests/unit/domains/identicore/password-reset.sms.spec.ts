import { afterEach, describe, expect, it, vi } from 'vitest';
import { crearTwilioSmsSender } from '../../../../src/domains/identicore/password-reset.sms.js';

const ACCOUNT_SID = `AC${'a'.repeat(32)}`;
const AUTH_TOKEN = 'twilio-test-auth-token';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('crearTwilioSmsSender', () => {
  it('no crea el emisor cuando Twilio no está configurado', () => {
    expect(crearTwilioSmsSender({})).toBeNull();
  });

  it('rechaza configuración parcial o remitentes inválidos', () => {
    expect(() => crearTwilioSmsSender({ TWILIO_ACCOUNT_SID: ACCOUNT_SID })).toThrow(
      /deben configurarse juntos/,
    );
    expect(() =>
      crearTwilioSmsSender({
        TWILIO_ACCOUNT_SID: ACCOUNT_SID,
        TWILIO_AUTH_TOKEN: AUTH_TOKEN,
        TWILIO_FROM: '987654321',
      }),
    ).toThrow(/E\.164/);
  });

  it('envía SMS mediante Twilio con autenticación y campos de formulario', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);
    const sender = crearTwilioSmsSender({
      TWILIO_ACCOUNT_SID: ACCOUNT_SID,
      TWILIO_AUTH_TOKEN: AUTH_TOKEN,
      TWILIO_FROM: '+15005550006',
    });
    if (!sender) throw new Error('Twilio sender should be configured.');

    await sender.send('+51987654321', 'Código de prueba 123456');

    const [url, options] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(
      `https://api.twilio.com/2010-04-01/Accounts/${ACCOUNT_SID}/Messages.json`,
    );
    expect(options.method).toBe('POST');
    expect(new Headers(options.headers).get('authorization')).toBe(
      `Basic ${Buffer.from(`${ACCOUNT_SID}:${AUTH_TOKEN}`).toString('base64')}`,
    );
    const form = new URLSearchParams(String(options.body));
    expect(form.get('To')).toBe('+51987654321');
    expect(form.get('From')).toBe('+15005550006');
    expect(form.get('Body')).toBe('Código de prueba 123456');
  });

  it('propaga rechazo del proveedor sin ocultar el error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 429 })));
    const sender = crearTwilioSmsSender({
      TWILIO_ACCOUNT_SID: ACCOUNT_SID,
      TWILIO_AUTH_TOKEN: AUTH_TOKEN,
      TWILIO_MESSAGING_SERVICE_SID: `MG${'b'.repeat(32)}`,
    });
    if (!sender) throw new Error('Twilio sender should be configured.');

    await expect(sender.send('+51987654321', 'Código de prueba')).rejects.toThrow('HTTP 429');
  });
});
