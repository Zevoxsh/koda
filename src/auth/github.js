const crypto = require('crypto');
const fp = require('fastify-plugin');
const { pool } = require('../db');

module.exports = fp(async function githubAuth(fastify) {
  fastify.get('/auth/github', async (req, reply) => {
    const params = new URLSearchParams({
      client_id: process.env.GITHUB_CLIENT_ID,
      redirect_uri: process.env.GITHUB_CALLBACK_URL,
      scope: 'repo'
    });
    const state = crypto.randomBytes(16).toString('hex');
    req.session.oauthState = state;
    params.append('state', state);
    return reply.redirect(`https://github.com/login/oauth/authorize?${params}`);
  });

  fastify.get('/auth/github/callback', async (req, reply) => {
    if (!req.query.state || req.query.state !== req.session.oauthState) {
      return reply.code(400).send('Invalid OAuth state');
    }
    delete req.session.oauthState;

    const { code } = req.query;
    if (!code) return reply.redirect('/auth/github');

    const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: process.env.GITHUB_CLIENT_ID,
        client_secret: process.env.GITHUB_CLIENT_SECRET,
        code
      })
    });
    if (!tokenRes.ok) return reply.redirect('/auth/github');
    const tokenData = await tokenRes.json();
    const accessToken = tokenData.access_token;
    if (!accessToken) return reply.redirect('/auth/github');

    const userRes = await fetch('https://api.github.com/user', {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/vnd.github+json'
      }
    });
    if (!userRes.ok) return reply.redirect('/auth/github');
    const profile = await userRes.json();
    if (!profile.id || !profile.login) return reply.redirect('/auth/github');

    // NOTE: access_token stored in plaintext. Acceptable for single-user self-hosted use.
    // For multi-user deployments, encrypt at rest with AES-256-GCM.
    const { rows } = await pool.query(
      `INSERT INTO users (github_id, username, avatar_url, access_token)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (github_id)
       DO UPDATE SET access_token = EXCLUDED.access_token, username = EXCLUDED.username
       RETURNING *`,
      [profile.id, profile.login, profile.avatar_url || null, accessToken]
    );

    req.session.userId = rows[0].id;
    return reply.redirect('/');
  });

  fastify.get('/auth/logout', async (req, reply) => {
    await req.session.destroy();
    return reply.redirect('/auth/github');
  });

  fastify.addHook('preHandler', async (req) => {
    if (req.session.userId) {
      const { rows } = await pool.query('SELECT * FROM users WHERE id = $1', [req.session.userId]);
      req.user = rows[0] || null;
    } else {
      req.user = null;
    }
  });
});
