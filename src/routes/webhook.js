const crypto = require('crypto');

function verifyWebhookSignature(secret, payload, signature) {
  if (!signature || !signature.startsWith('sha256=')) return false;
  const hmac = crypto.createHmac('sha256', secret);
  hmac.update(payload);
  const expected = 'sha256=' + hmac.digest('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
  } catch {
    return false;
  }
}

async function webhookRoutes(fastify) {
  // Implemented in Task 9
}

module.exports = webhookRoutes;
module.exports.verifyWebhookSignature = verifyWebhookSignature;
