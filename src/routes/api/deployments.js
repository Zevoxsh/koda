const { pool } = require('../../db');
const { requireAuth } = require('../../middleware/requireAuth');

async function deploymentsRoutes(fastify) {
  fastify.get('/deployments/:id', { preHandler: requireAuth }, async (req, reply) => {
    const { rows } = await pool.query(
      `SELECT d.* FROM deployments d
       JOIN projects p ON p.id = d.project_id
       WHERE d.id = $1 AND p.user_id = $2`,
      [req.params.id, req.user.id]
    );
    if (!rows[0]) return reply.code(404).send({ error: 'Not found' });
    return rows[0];
  });
}

module.exports = deploymentsRoutes;
