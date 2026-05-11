const crypto = require('crypto');
const { pool } = require('../../db');
const { requireAuth } = require('../../middleware/requireAuth');
const { stopContainer } = require('../../build/runner');
const { enqueueDeployment } = require('../../build/queue');

async function allocatePort() {
  const { rows } = await pool.query(
    'SELECT COALESCE(MAX(assigned_port), 3999) AS max FROM projects'
  );
  return rows[0].max + 1;
}

async function createDeployment(project, commitSha, commitMessage) {
  const { rows } = await pool.query(
    `INSERT INTO deployments (project_id, commit_sha, commit_message, status)
     VALUES ($1, $2, $3, 'queued') RETURNING *`,
    [project.id, commitSha, commitMessage || '']
  );
  return rows[0];
}

async function projectsRoutes(fastify) {
  fastify.get('/projects', { preHandler: requireAuth }, async (req) => {
    const { rows } = await pool.query(
      'SELECT * FROM projects WHERE user_id = $1 ORDER BY created_at DESC',
      [req.user.id]
    );
    return rows;
  });

  fastify.post('/projects', { preHandler: requireAuth }, async (req, reply) => {
    const { name, repo_full_name, branch, build_command, output_dir, env_vars, container_port } = req.body;
    if (!name || !repo_full_name) {
      return reply.code(400).send({ error: 'name and repo_full_name are required' });
    }
    const webhookSecret = crypto.randomBytes(32).toString('hex');
    const assignedPort = await allocatePort();

    const { rows } = await pool.query(
      `INSERT INTO projects
         (user_id, name, repo_full_name, branch, build_command, output_dir, env_vars, container_port, assigned_port, webhook_secret)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [
        req.user.id, name, repo_full_name,
        branch || 'main',
        build_command || null,
        output_dir || '.',
        JSON.stringify(env_vars || {}),
        container_port || 3000,
        assignedPort,
        webhookSecret
      ]
    );
    return reply.code(201).send(rows[0]);
  });

  fastify.get('/projects/:id', { preHandler: requireAuth }, async (req, reply) => {
    const { rows } = await pool.query(
      'SELECT * FROM projects WHERE id = $1 AND user_id = $2',
      [req.params.id, req.user.id]
    );
    if (!rows[0]) return reply.code(404).send({ error: 'Not found' });

    const { rows: deployments } = await pool.query(
      'SELECT * FROM deployments WHERE project_id = $1 ORDER BY created_at DESC LIMIT 20',
      [req.params.id]
    );
    return { ...rows[0], deployments };
  });

  fastify.delete('/projects/:id', { preHandler: requireAuth }, async (req, reply) => {
    const { rows } = await pool.query(
      'SELECT * FROM projects WHERE id = $1 AND user_id = $2',
      [req.params.id, req.user.id]
    );
    if (!rows[0]) return reply.code(404).send({ error: 'Not found' });
    if (rows[0].container_id) await stopContainer(rows[0].container_id).catch(() => {});
    await pool.query('DELETE FROM projects WHERE id = $1', [req.params.id]);
    return reply.code(204).send();
  });

  fastify.post('/projects/:id/deploy', { preHandler: requireAuth }, async (req, reply) => {
    const { rows } = await pool.query(
      'SELECT * FROM projects WHERE id = $1 AND user_id = $2',
      [req.params.id, req.user.id]
    );
    if (!rows[0]) return reply.code(404).send({ error: 'Not found' });
    const deployment = await createDeployment(rows[0], 'manual', 'Manual deploy');
    enqueueDeployment(rows[0], deployment.id);
    return reply.code(202).send({ deployment_id: deployment.id });
  });
}

module.exports = projectsRoutes;
module.exports.createDeployment = createDeployment;
module.exports.allocatePort = allocatePort;
