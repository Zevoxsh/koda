const crypto = require('crypto');
const { pool } = require('../db');
const { requireAuth } = require('../middleware/requireAuth');
const { createDeployment, allocatePort } = require('./api/projects');
const { enqueueDeployment } = require('../build/queue');
const { stopContainer } = require('../build/runner');
const { listUserRepos, getRepoDefaultBranch, registerWebhook, deleteWebhook } = require('../github');

async function dashboardRoutes(fastify) {
  fastify.get('/', { preHandler: requireAuth }, async (req, reply) => {
    const { rows: projects } = await pool.query(
      `SELECT p.*,
         (SELECT status FROM deployments WHERE project_id = p.id ORDER BY created_at DESC LIMIT 1) AS last_status
       FROM projects p
       WHERE user_id = $1
       ORDER BY created_at DESC`,
      [req.user.id]
    );
    return reply.view('index.ejs', { user: req.user, projects });
  });

  fastify.get('/projects/new', { preHandler: requireAuth }, async (req, reply) => {
    const repos = await listUserRepos(req.user.access_token);
    return reply.view('projects/new.ejs', { user: req.user, repos });
  });

  fastify.post('/projects', { preHandler: requireAuth }, async (req, reply) => {
    const { repo_full_name, build_command, container_port } = req.body;
    if (!repo_full_name) {
      return reply.code(400).send('repo_full_name is required');
    }

    const name = repo_full_name.split('/')[1];
    const branch = await getRepoDefaultBranch(repo_full_name, req.user.access_token);
    const webhookSecret = crypto.randomBytes(32).toString('hex');
    const assignedPort = await allocatePort();

    const { rows } = await pool.query(
      `INSERT INTO projects
         (user_id, name, repo_full_name, branch, build_command, output_dir, env_vars, container_port, assigned_port, webhook_secret)
       VALUES ($1,$2,$3,$4,$5,'.',  '{}', $6,$7,$8) RETURNING *`,
      [
        req.user.id, name, repo_full_name, branch,
        build_command || null,
        container_port || 3000,
        assignedPort,
        webhookSecret
      ]
    );
    const project = rows[0];

    // Register webhook on GitHub automatically
    if (process.env.WEBHOOK_BASE_URL) {
      const hookId = await registerWebhook(repo_full_name, req.user.access_token, webhookSecret)
        .catch(e => { console.error('Webhook registration failed:', e.message); return null; });
      if (hookId) {
        await pool.query('UPDATE projects SET github_hook_id = $1 WHERE id = $2', [hookId, project.id]);
      }
    }

    return reply.redirect(`/projects/${project.id}`);
  });

  fastify.get('/projects/:id', { preHandler: requireAuth }, async (req, reply) => {
    const { rows } = await pool.query(
      'SELECT * FROM projects WHERE id = $1 AND user_id = $2',
      [req.params.id, req.user.id]
    );
    if (!rows[0]) return reply.code(404).send('Not found');

    const { rows: deployments } = await pool.query(
      'SELECT id, commit_sha, commit_message, status, created_at FROM deployments WHERE project_id = $1 ORDER BY created_at DESC LIMIT 20',
      [req.params.id]
    );
    return reply.view('projects/show.ejs', { user: req.user, project: rows[0], deployments });
  });

  fastify.post('/projects/:id/deploy', { preHandler: requireAuth }, async (req, reply) => {
    const { rows } = await pool.query(
      'SELECT * FROM projects WHERE id = $1 AND user_id = $2',
      [req.params.id, req.user.id]
    );
    if (!rows[0]) return reply.code(404).send('Not found');
    const deployment = await createDeployment(rows[0], 'manual', 'Manual deploy');
    enqueueDeployment(rows[0], deployment.id);
    return reply.redirect(`/deployments/${deployment.id}`);
  });

  fastify.post('/projects/:id/delete', { preHandler: requireAuth }, async (req, reply) => {
    const { rows } = await pool.query(
      'SELECT * FROM projects WHERE id = $1 AND user_id = $2',
      [req.params.id, req.user.id]
    );
    if (!rows[0]) return reply.code(404).send('Not found');
    const project = rows[0];

    // Stop container
    if (project.container_id) await stopContainer(project.container_id).catch(() => {});

    // Remove GitHub webhook
    if (project.github_hook_id) {
      await deleteWebhook(project.repo_full_name, project.github_hook_id, req.user.access_token).catch(() => {});
    }

    await pool.query('DELETE FROM projects WHERE id = $1', [project.id]);
    return reply.redirect('/');
  });

  fastify.get('/deployments/:id', { preHandler: requireAuth }, async (req, reply) => {
    const { rows } = await pool.query(
      `SELECT d.* FROM deployments d
       JOIN projects p ON p.id = d.project_id
       WHERE d.id = $1 AND p.user_id = $2`,
      [req.params.id, req.user.id]
    );
    if (!rows[0]) return reply.code(404).send('Not found');
    return reply.view('deployments/show.ejs', { user: req.user, deployment: rows[0] });
  });
}

module.exports = dashboardRoutes;
