const fs = require('fs');
const os = require('os');
const path = require('path');
const simpleGit = require('simple-git');
const docker = require('./docker');
const { detectProjectType } = require('./detect');
const { pool } = require('../db');

function getDockerfileContent(type, buildCommand, containerPort) {
  switch (type) {
    case 'node':
      return `FROM node:20-alpine
WORKDIR /app
COPY . .
RUN ${buildCommand || 'npm install'}
EXPOSE ${containerPort}
CMD ["npm", "start"]`;
    case 'python':
      return `FROM python:3.11-alpine
WORKDIR /app
COPY . .
RUN pip install --no-cache-dir -r requirements.txt
EXPOSE ${containerPort}
CMD ["python", "app.py"]`;
    case 'static':
      return `FROM nginx:alpine
COPY . /usr/share/nginx/html
EXPOSE ${containerPort}`;
    case 'dockerfile':
    default:
      return null;
  }
}

async function appendLog(deploymentId, text) {
  await pool.query(
    'UPDATE deployments SET logs = COALESCE(logs, \'\') || $1 WHERE id = $2',
    [text, deploymentId]
  );
}

async function cloneRepo(repoFullName, token, commitSha, destDir) {
  const url = `https://${token}@github.com/${repoFullName}.git`;
  await simpleGit().clone(url, destDir, ['--depth', '1']);
  if (commitSha && commitSha !== 'manual') {
    await simpleGit(destDir).checkout(commitSha).catch(e => console.warn('checkout failed:', e.message));
  }
}

async function buildImage(tag, contextDir, deploymentId) {
  return new Promise((resolve, reject) => {
    docker.buildImage({ context: contextDir, src: require('fs').readdirSync(contextDir) }, { t: tag }, (err, stream) => {
      if (err) return reject(err);
      docker.modem.followProgress(
        stream,
        async (err, output) => {
          if (err) return reject(err);
          const logs = output.map(o => o.stream || o.error || '').join('');
          await appendLog(deploymentId, logs);
          resolve();
        },
        event => { if (event.stream) process.stdout.write(event.stream); }
      );
    });
  });
}

async function stopContainer(containerId) {
  const c = docker.getContainer(containerId);
  await c.stop().catch(() => {});
  await c.remove().catch(() => {});
}

async function runContainer(tag, name, hostPort, containerPort, envVars) {
  const Env = Object.entries(envVars || {}).map(([k, v]) => `${k}=${v}`);
  const container = await docker.createContainer({
    Image: tag,
    name,
    Env,
    ExposedPorts: { [`${containerPort}/tcp`]: {} },
    HostConfig: {
      PortBindings: { [`${containerPort}/tcp`]: [{ HostPort: String(hostPort) }] },
      RestartPolicy: { Name: 'unless-stopped' }
    }
  });
  await container.start();
  return container.id;
}

async function deploy(project, deploymentId) {
  const parentDir = fs.mkdtempSync(path.join(os.tmpdir(), 'koda-build-'));
  const repoDir = path.join(parentDir, 'repo');

  try {
    await pool.query('UPDATE deployments SET status = $1 WHERE id = $2', ['building', deploymentId]);

    const { rows: [deployment] } = await pool.query('SELECT * FROM deployments WHERE id = $1', [deploymentId]);
    if (!deployment) throw new Error(`Deployment ${deploymentId} not found`);
    const { rows: [user] } = await pool.query('SELECT * FROM users WHERE id = $1', [project.user_id]);

    await appendLog(deploymentId, `Cloning ${project.repo_full_name}@${project.branch}...\n`);
    await cloneRepo(project.repo_full_name, user.access_token, deployment.commit_sha, repoDir);

    const type = detectProjectType(repoDir);
    await appendLog(deploymentId, `Detected type: ${type}\n`);

    if (type !== 'dockerfile') {
      const content = getDockerfileContent(type, project.build_command, project.container_port);
      fs.writeFileSync(path.join(repoDir, 'Dockerfile'), content);
    }

    const tag = `koda-${project.id}:${deployment.commit_sha.substring(0, 7)}`;
    const containerName = `koda-${project.id}`;

    await appendLog(deploymentId, `Building image ${tag}...\n`);
    await buildImage(tag, repoDir, deploymentId);

    if (project.container_id) {
      await appendLog(deploymentId, 'Stopping previous container...\n');
      await stopContainer(project.container_id).catch(() => {});
    }

    await appendLog(deploymentId, `Starting container on port ${project.assigned_port}...\n`);
    const containerId = await runContainer(
      tag, containerName,
      project.assigned_port, project.container_port,
      project.env_vars || {}
    );

    await pool.query('UPDATE projects SET container_id = $1 WHERE id = $2', [containerId, project.id]);
    await pool.query('UPDATE deployments SET status = $1 WHERE id = $2', ['success', deploymentId]);
    await appendLog(deploymentId, `Done. Running at http://localhost:${project.assigned_port}\n`);

  } catch (err) {
    await appendLog(deploymentId, `ERROR: ${err.message}\n`).catch(() => {});
    await pool.query('UPDATE deployments SET status = $1 WHERE id = $2', ['failed', deploymentId]).catch(() => {});
  } finally {
    fs.rmSync(parentDir, { recursive: true, force: true });
  }
}

module.exports = { deploy, stopContainer, buildImage, runContainer, cloneRepo, getDockerfileContent };
