const crypto = require('crypto');
const { verifyWebhookSignature } = require('../webhook');

function sign(secret, payload) {
  const hmac = crypto.createHmac('sha256', secret);
  hmac.update(payload);
  return 'sha256=' + hmac.digest('hex');
}

describe('verifyWebhookSignature', () => {
  const secret = 'mysecret';
  const payload = '{"action":"push"}';

  test('returns true for valid signature', () => {
    expect(verifyWebhookSignature(secret, payload, sign(secret, payload))).toBe(true);
  });

  test('returns false for wrong secret', () => {
    expect(verifyWebhookSignature(secret, payload, sign('wrongsecret', payload))).toBe(false);
  });

  test('returns false for tampered payload', () => {
    expect(verifyWebhookSignature(secret, '{"action":"evil"}', sign(secret, payload))).toBe(false);
  });

  test('returns false for malformed signature', () => {
    expect(verifyWebhookSignature(secret, payload, 'not-a-sig')).toBe(false);
  });
});
