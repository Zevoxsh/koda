const { requireAuth } = require('../requireAuth');

describe('requireAuth', () => {
  test('redirects to /auth/github when user is null', async () => {
    const req = { user: null };
    const reply = { redirect: jest.fn() };
    await requireAuth(req, reply);
    expect(reply.redirect).toHaveBeenCalledWith('/auth/github');
  });

  test('does not redirect when user exists', async () => {
    const req = { user: { id: 1, username: 'alice' } };
    const reply = { redirect: jest.fn() };
    await requireAuth(req, reply);
    expect(reply.redirect).not.toHaveBeenCalled();
  });
});
