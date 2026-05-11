async function requireAuth(req, reply) {
  if (!req.user) {
    return reply.redirect('/auth/github');
  }
}

module.exports = { requireAuth };
