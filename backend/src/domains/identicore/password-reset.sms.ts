export interface PasswordResetSmsSender {
  send(to: string, body: string): Promise<void>;
}

export function crearTwilioSmsSender(
  env: NodeJS.ProcessEnv = process.env,
): PasswordResetSmsSender | null {
  const accountSid = env.TWILIO_ACCOUNT_SID?.trim();
  const authToken = env.TWILIO_AUTH_TOKEN?.trim();
  const from = env.TWILIO_FROM?.trim();
  const messagingServiceSid = env.TWILIO_MESSAGING_SERVICE_SID?.trim();

  if (!accountSid && !authToken && !from && !messagingServiceSid) return null;
  if (!accountSid || !authToken) {
    throw new Error('TWILIO_ACCOUNT_SID y TWILIO_AUTH_TOKEN deben configurarse juntos.');
  }
  if (Boolean(from) === Boolean(messagingServiceSid)) {
    throw new Error('Configura TWILIO_FROM o TWILIO_MESSAGING_SERVICE_SID, pero no ambos.');
  }
  if (from && !/^\+[1-9]\d{7,14}$/.test(from)) {
    throw new Error('TWILIO_FROM debe ser un número E.164.');
  }
  if (messagingServiceSid && !/^MG[a-fA-F0-9]{32}$/.test(messagingServiceSid)) {
    throw new Error('TWILIO_MESSAGING_SERVICE_SID no es válido.');
  }

  return {
    async send(to, body) {
      const datos = new URLSearchParams({ To: to, Body: body });
      if (messagingServiceSid) datos.set('MessagingServiceSid', messagingServiceSid);
      else if (from) datos.set('From', from);
      else throw new Error('Configura un remitente Twilio válido.');

      const response = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`,
        {
          method: 'POST',
          headers: {
            Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: datos,
          signal: AbortSignal.timeout(10_000),
        },
      );

      if (!response.ok) {
        throw new Error(`Twilio rechazó el envío de SMS (HTTP ${response.status}).`);
      }
    },
  };
}
