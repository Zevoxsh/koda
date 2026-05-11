async function githubFetch(path, token, options = {}) {
  const res = await fetch(`https://api.github.com${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      ...(options.headers || {})
    }
  });
  return res;
}

async function listUserRepos(token) {
  const res = await githubFetch('/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator', token);
  if (!res.ok) return [];
  return res.json();
}

async function getRepoDefaultBranch(repoFullName, token) {
  const res = await githubFetch(`/repos/${repoFullName}`, token);
  if (!res.ok) return 'main';
  const data = await res.json();
  return data.default_branch || 'main';
}

async function registerWebhook(repoFullName, token, webhookSecret) {
  const baseUrl = process.env.WEBHOOK_BASE_URL;
  const res = await githubFetch(`/repos/${repoFullName}/hooks`, token, {
    method: 'POST',
    body: JSON.stringify({
      name: 'web',
      active: true,
      events: ['push'],
      config: {
        url: `${baseUrl}/webhook`,
        content_type: 'json',
        secret: webhookSecret
      }
    })
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(`GitHub webhook registration failed: ${err.message || res.status}`);
  }
  const data = await res.json();
  return data.id;
}

async function deleteWebhook(repoFullName, hookId, token) {
  if (!hookId) return;
  await githubFetch(`/repos/${repoFullName}/hooks/${hookId}`, token, {
    method: 'DELETE'
  });
}

module.exports = { listUserRepos, getRepoDefaultBranch, registerWebhook, deleteWebhook };
