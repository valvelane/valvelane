import { WebhookProvider } from '@valvelane/shared';
import { createHmac } from 'crypto';
import { verifyProviderSignature } from './provider-verifiers';

describe('provider-verifiers', () => {
  const secret = 'whsec_test_secret_12345';
  const payload = Buffer.from(JSON.stringify({ id: 'evt_1', event: 'charge.success' }));

  it('verifies Paystack HMAC-SHA512 signature', () => {
    const sig = createHmac('sha512', secret).update(payload).digest('hex');
    expect(
      verifyProviderSignature(
        WebhookProvider.PAYSTACK,
        payload,
        { 'x-paystack-signature': sig },
        [secret],
      ),
    ).toBe(true);
    expect(
      verifyProviderSignature(
        WebhookProvider.PAYSTACK,
        payload,
        { 'x-paystack-signature': 'deadbeef' },
        [secret],
      ),
    ).toBe(false);
  });

  it('verifies Flutterwave verif-hash', () => {
    expect(
      verifyProviderSignature(
        WebhookProvider.FLUTTERWAVE,
        payload,
        { 'verif-hash': secret },
        [secret],
      ),
    ).toBe(true);
    expect(
      verifyProviderSignature(
        WebhookProvider.FLUTTERWAVE,
        payload,
        { 'verif-hash': 'wrong' },
        [secret],
      ),
    ).toBe(false);
  });

  it('verifies Stripe timestamped signature and rejects expired timestamps', () => {
    const now = 1_700_000_000;
    const v1 = createHmac('sha256', secret)
      .update(`${now}.${payload.toString('utf8')}`)
      .digest('hex');
    expect(
      verifyProviderSignature(
        WebhookProvider.STRIPE,
        payload,
        { 'stripe-signature': `t=${now},v1=${v1}` },
        [secret],
        now + 10,
      ),
    ).toBe(true);
    expect(
      verifyProviderSignature(
        WebhookProvider.STRIPE,
        payload,
        { 'stripe-signature': `t=${now},v1=${v1}` },
        [secret],
        now + 400,
      ),
    ).toBe(false);
  });

  it('verifies GitHub sha256 signature', () => {
    const sig = createHmac('sha256', secret).update(payload).digest('hex');
    expect(
      verifyProviderSignature(
        WebhookProvider.GITHUB,
        payload,
        { 'x-hub-signature-256': `sha256=${sig}` },
        [secret],
      ),
    ).toBe(true);
  });

  it('verifies Shopify base64 HMAC-SHA256 signature', () => {
    const sig = createHmac('sha256', secret).update(payload).digest('base64');
    expect(
      verifyProviderSignature(
        WebhookProvider.SHOPIFY,
        payload,
        { 'x-shopify-hmac-sha256': sig },
        [secret],
      ),
    ).toBe(true);
  });

  it('verifies Generic signature against primary or secondary secret', () => {
    const secondary = 'whsec_old_secret';
    const sig = createHmac('sha256', secondary).update(payload).digest('hex');
    expect(
      verifyProviderSignature(
        WebhookProvider.GENERIC,
        payload,
        { 'x-valvelane-signature': sig },
        [secret, secondary],
      ),
    ).toBe(true);
  });
});
