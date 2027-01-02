import { WebhookProvider } from '@valvelane/shared';
import { createHmac } from 'crypto';
import { timingSafeEqualStrings, verifyHmacHex } from '../../../common/security/crypto.util';

const STRIPE_TOLERANCE_SECONDS = 300;

function readHeader(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string | undefined {
  const value = headers[name.toLowerCase()];
  if (Array.isArray(value)) {
    return value[0];
  }
  return value;
}

function parseTimestampedSignature(
  headerValue: string,
): { timestamp: number; signatures: string[] } | null {
  let timestamp: number | null = null;
  const signatures: string[] = [];

  for (const part of headerValue.split(',')) {
    const [key, value] = part.trim().split('=');
    if (!key || !value) {
      continue;
    }
    if (key === 't') {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) {
        timestamp = parsed;
      }
    } else if (key === 'v1') {
      signatures.push(value);
    }
  }

  if (timestamp === null || signatures.length === 0) {
    return null;
  }

  return { timestamp, signatures };
}

function verifyWithSecret(
  provider: WebhookProvider,
  rawBody: Buffer,
  headers: Record<string, string | string[] | undefined>,
  secret: string,
  nowSeconds: number,
): boolean {
  switch (provider) {
    case WebhookProvider.PAYSTACK: {
      const sig = readHeader(headers, 'x-paystack-signature');
      if (!sig) return false;
      return verifyHmacHex('sha512', secret, rawBody, sig.trim());
    }

    case WebhookProvider.FLUTTERWAVE: {
      const sig = readHeader(headers, 'verif-hash');
      if (!sig) return false;
      return timingSafeEqualStrings(sig.trim(), secret);
    }

    case WebhookProvider.STRIPE: {
      const sigHeader = readHeader(headers, 'stripe-signature');
      if (!sigHeader) return false;
      const parsed = parseTimestampedSignature(sigHeader);
      if (!parsed) return false;
      if (Math.abs(nowSeconds - parsed.timestamp) > STRIPE_TOLERANCE_SECONDS) {
        return false;
      }
      const signedPayload = `${parsed.timestamp}.${rawBody.toString('utf8')}`;
      return parsed.signatures.some((sig) => verifyHmacHex('sha256', secret, signedPayload, sig));
    }

    case WebhookProvider.GITHUB: {
      const sig = readHeader(headers, 'x-hub-signature-256');
      if (!sig || !sig.startsWith('sha256=')) return false;
      return verifyHmacHex('sha256', secret, rawBody, sig.slice(7).trim());
    }

    case WebhookProvider.SHOPIFY: {
      const sig = readHeader(headers, 'x-shopify-hmac-sha256');
      if (!sig) return false;
      const expected = createHmac('sha256', secret).update(rawBody).digest('base64');
      return timingSafeEqualStrings(expected, sig.trim());
    }

    case WebhookProvider.GENERIC:
    default: {
      const sigHeader = readHeader(headers, 'x-valvelane-signature');
      if (!sigHeader) return false;
      const parsed = parseTimestampedSignature(sigHeader);
      if (parsed) {
        if (Math.abs(nowSeconds - parsed.timestamp) > STRIPE_TOLERANCE_SECONDS) {
          return false;
        }
        const signedPayload = `${parsed.timestamp}.${rawBody.toString('utf8')}`;
        return parsed.signatures.some((sig) => verifyHmacHex('sha256', secret, signedPayload, sig));
      }
      return verifyHmacHex('sha256', secret, rawBody, sigHeader.trim());
    }
  }
}

export function verifyProviderSignature(
  provider: WebhookProvider,
  rawBody: Buffer,
  headers: Record<string, string | string[] | undefined>,
  secrets: string[],
  nowSeconds = Math.floor(Date.now() / 1000),
): boolean {
  if (secrets.length === 0) {
    return false;
  }
  return secrets.some((secret) => verifyWithSecret(provider, rawBody, headers, secret, nowSeconds));
}

export function extractProviderMetadata(
  provider: WebhookProvider,
  headers: Record<string, string | string[] | undefined>,
  rawBody: Buffer,
): {
  providerEventId: string | null;
  idempotencyKey: string | null;
  eventType: string | null;
} {
  let body: Record<string, unknown> | null = null;
  try {
    const parsed = JSON.parse(rawBody.toString('utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      body = parsed as Record<string, unknown>;
    }
  } catch {
    body = null;
  }

  const explicitIdempotency = readHeader(headers, 'x-idempotency-key') ?? null;

  let providerEventId: string | null = null;
  if (provider === WebhookProvider.GITHUB) {
    providerEventId = readHeader(headers, 'x-github-delivery') ?? null;
  } else if (provider === WebhookProvider.SHOPIFY) {
    providerEventId = readHeader(headers, 'x-shopify-webhook-id') ?? null;
  } else if (body && typeof body.id === 'string') {
    providerEventId = body.id;
  } else if (body && typeof body.id === 'number') {
    providerEventId = String(body.id);
  }

  let eventType: string | null = null;
  if (provider === WebhookProvider.GITHUB) {
    eventType = readHeader(headers, 'x-github-event') ?? null;
  } else if (provider === WebhookProvider.SHOPIFY) {
    eventType = readHeader(headers, 'x-shopify-topic') ?? null;
  } else if (body && typeof body.event === 'string') {
    eventType = body.event;
  } else if (body && typeof body.type === 'string') {
    eventType = body.type;
  }

  const idempotencyKey = explicitIdempotency ?? providerEventId;

  return {
    providerEventId: providerEventId ? providerEventId.slice(0, 255) : null,
    idempotencyKey: idempotencyKey ? idempotencyKey.slice(0, 255) : null,
    eventType: eventType ? eventType.slice(0, 255) : null,
  };
}
