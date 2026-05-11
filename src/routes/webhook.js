const crypto = require('crypto');
const { pool } = require('../db');
const { createDeployment } = require('./api/projects');
const { enqueueDeployment } = require('../build/queue');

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
  fastify.addContentTypeParser(
    'application/json',
    { parseAs: 'buffer' },
    (_req, body, done) => done(null, body)
  );

  fastify.post('/webhook', async (req, reply) => {
    const signature = req.headers['x-hub-signature-256'] || '';
    const event = req.headers['x-github-event'];

    if (event !== 'push') return reply.send({ ok: true, skipped: 'not a push event' });

    let body;
    try {
      body = JSON.parse(req.body.toString());
    } catch {
      return reply.code(400).send({ error: 'Invalid JSON' });
    }

    const repoFullName = body.repository?.full_name;
    const branch = body.ref?.replace('refs/heads/', '');
    const commitSha = body.after;
    const commitMessage = body.head_commit?.message || '';

    if (!repoFullName || !branch || !commitSha) {
      return reply.code(400).send({ error: 'Invalid payload structure' });
    }

    const { rows } = await pool.query(
      'SELECT * FROM projects WHERE repo_full_name = $1 AND branch = $2',
      [repoFullName, branch]
    );

    if (!rows.length) return reply.send({ ok: true, skipped: 'no matching project' });

    const project = rows[0];

    if (!verifyWebhookSignature(project.webhook_secret, req.body, signature)) {
      return reply.code(401).send({ error: 'Invalid signature' });
    }

    const deployment = await createDeployment(project, commitSha, commitMessage);
    enqueueDeployment(project, deployment.id);

    return reply.send({ ok: true, deployment_id: deployment.id });
  });
}

module.exports = webhookRoutes;
module.exports.verifyWebhookSignature = verifyWebhookSignature;
