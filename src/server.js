const path = require('path');
const fastify = require('fastify')({ logger: true });

async function buildServer() {
  await fastify.register(require('@fastify/cookie'));
  await fastify.register(require('@fastify/session'), {
    secret: process.env.SESSION_SECRET,
    cookie: { secure: false, httpOnly: true }
  });
  await fastify.register(require('@fastify/view'), {
    engine: { ejs: require('ejs') },
    root: path.join(__dirname, 'views')
  });
  await fastify.register(require('@fastify/formbody'));

  // Auth (registers /auth/github, /auth/github/callback, /auth/logout, preHandler hook)
  await fastify.register(require('./auth/github'));

  // Webhook (no auth, HMAC only)
  await fastify.register(require('./routes/webhook'));

  // REST API
  await fastify.register(require('./routes/api/projects'), { prefix: '/api' });
  await fastify.register(require('./routes/api/deployments'), { prefix: '/api' });

  // Dashboard (HTML pages)
  await fastify.register(require('./routes/dashboard'));

  return fastify;
}

module.exports = { buildServer };
