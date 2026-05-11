# Koda Platform Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a self-hosted deployment platform (Vercel/Netlify clone) that listens to GitHub webhooks, builds projects in Docker, and exposes a minimal HTML dashboard.

**Architecture:** Single Node.js/Fastify monolith handling webhooks, REST API, GitHub OAuth, and an EJS dashboard. Projects are built and served as Docker containers. An in-memory queue serializes builds.

**Tech Stack:** Node.js 20, Fastify 4, EJS, PostgreSQL (pg), Dockerode, simple-git, dotenv

---

## File Structure

```
koda/
├── package.json
├── .env.example
├── docker-compose.yml
├── jest.config.js
└── src/
    ├── index.js                        — entry point
    ├── server.js                       — Fastify instance + plugin registration
    ├── db.js                           — pg pool + migration runner
    ├── migrations/
    │   └── 001_initial.sql
    ├── auth/
    │   └── github.js                   — OAuth flow (manual, no passport)
    ├── middleware/
    │   ├── requireAuth.js
    │   └── __tests__/
    │       └── requireAuth.test.js
    ├── build/
    │   ├── detect.js                   — project type auto-detection
    │   ├── docker.js                   — Dockerode client (cross-platform)
    │   ├── queue.js                    — in-memory build queue
    │   ├── runner.js                   — clone + build + run container
    │   └── __tests__/
    │       ├── detect.test.js
    │       ├── queue.test.js
    │       └── runner.test.js
    ├── routes/
    │   ├── dashboard.js                — EJS page routes
    │   ├── webhook.js                  — GitHub webhook handler
    │   ├── __tests__/
    │   │   └── webhook.test.js
    │   └── api/
    │       ├── projects.js             — CRUD + manual deploy
    │       └── deployments.js          — deployment detail (for polling)
    └── views/
        ├── index.ejs
        ├── projects/
        │   ├── new.ejs
        │   └── show.ejs
        └── deployments/
            └── show.ejs
```

---

## Task 1: Project Scaffold

**Files:**
- Create: `package.json`
- Create: `.env.example`
- Create: `docker-compose.yml`
- Create: `jest.config.js`
- Create: `src/index.js`

- [ ] **Step 1: Create package.json**

```json
{
  "name": "koda",
  "version": "1.0.0",
  "main": "src/index.js",
  "scripts": {
    "start": "node src/index.js",
    "dev": "node --watch src/index.js",
    "test": "jest --runInBand"
  },
  "dependencies": {
    "@fastify/cookie": "^9.0.0",
    "@fastify/formbody": "^7.0.0",
    "@fastify/session": "^10.0.0",
    "@fastify/view": "^9.0.0",
    "dockerode": "^4.0.0",
    "dotenv": "^16.0.0",
    "ejs": "^3.1.9",
    "fastify": "^4.0.0",
    "fastify-plugin": "^4.5.0",
    "pg": "^8.11.0",
    "simple-git": "^3.20.0"
  },
  "devDependencies": {
    "jest": "^29.0.0",
    "supertest": "^6.0.0"
  }
}
```

- [ ] **Step 2: Create .env.example**

```
DATABASE_URL=postgresql://postgres:password@localhost:5432/koda
GITHUB_CLIENT_ID=your_github_client_id
GITHUB_CLIENT_SECRET=your_github_client_secret
GITHUB_CALLBACK_URL=http://localhost:3000/auth/github/callback
SESSION_SECRET=change-me-to-a-random-string-of-at-least-32-characters
PORT=3000
```

- [ ] **Step 3: Create docker-compose.yml** (for local PostgreSQL only)

```yaml
version: '3.8'
services:
  db:
    image: postgres:15-alpine
    environment:
      POSTGRES_DB: koda
      POSTGRES_USER: postgres
      POSTGRES_PASSWORD: password
    ports:
      - "5432:5432"
    volumes:
      - pgdata:/var/lib/postgresql/data
volumes:
  pgdata:
```

- [ ] **Step 4: Create jest.config.js**

```js
module.exports = {
  testEnvironment: 'node',
  testMatch: ['**/__tests__/**/*.test.js']
};
```

- [ ] **Step 5: Create src/index.js**

```js
require('dotenv').config();
const { buildServer } = require('./server');
const { runMigrations } = require('./db');

async function start() {
  await runMigrations();
  const server = await buildServer();
  const port = parseInt(process.env.PORT || '3000');
  await server.listen({ port, host: '0.0.0.0' });
  console.log(`Koda running on http://0.0.0.0:${port}`);
}

start().catch(err => {
  console.error(err);
  process.exit(1);
});
```

- [ ] **Step 6: Install dependencies**

```bash
npm install
```

Expected: `node_modules/` created, no errors.

- [ ] **Step 7: Commit**

```bash
git init
git add .
git commit -m "feat: project scaffold"
```

---

## Task 2: Database Layer

**Files:**
- Create: `src/db.js`
- Create: `src/migrations/001_initial.sql`

- [ ] **Step 1: Create src/migrations/001_initial.sql**

```sql
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  github_id INTEGER UNIQUE NOT NULL,
  username TEXT NOT NULL,
  avatar_url TEXT,
  access_token TEXT NOT NULL,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS projects (
  id SERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  repo_full_name TEXT NOT NULL,
  branch TEXT NOT NULL DEFAULT 'main',
  build_command TEXT,
  output_dir TEXT DEFAULT '.',
  env_vars JSONB DEFAULT '{}',
  container_port INTEGER DEFAULT 3000,
  assigned_port INTEGER UNIQUE,
  container_id TEXT,
  webhook_secret TEXT NOT NULL,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS deployments (
  id SERIAL PRIMARY KEY,
  project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
  commit_sha TEXT NOT NULL,
  commit_message TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'queued',
  logs TEXT DEFAULT '',
  created_at TIMESTAMP DEFAULT NOW()
);
```

- [ ] **Step 2: Create src/db.js**

```js
const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

async function runMigrations() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TIMESTAMP DEFAULT NOW()
    )
  `);

  const migrationsDir = path.join(__dirname, 'migrations');
  const files = fs.readdirSync(migrationsDir)
    .filter(f => f.endsWith('.sql'))
    .sort();

  for (const file of files) {
    const version = parseInt(file.split('_')[0], 10);
    const { rows } = await pool.query(
      'SELECT 1 FROM schema_migrations WHERE version = $1',
      [version]
    );
    if (rows.length === 0) {
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      await pool.query(sql);
      await pool.query('INSERT INTO schema_migrations (version) VALUES ($1)', [version]);
      console.log(`Applied migration ${file}`);
    }
  }
}

module.exports = { pool, runMigrations };
```

- [ ] **Step 3: Start PostgreSQL and verify connection**

```bash
docker-compose up -d
node -e "require('dotenv').config(); const {pool,runMigrations}=require('./src/db'); runMigrations().then(()=>pool.end()).then(()=>console.log('OK')).catch(console.error)"
```

Expected: `Applied migration 001_initial.sql` then `OK`.

- [ ] **Step 4: Commit**

```bash
git add src/db.js src/migrations/001_initial.sql
git commit -m "feat: database layer with migrations"
```

---

## Task 3: Auth — GitHub OAuth + requireAuth Middleware

**Files:**
- Create: `src/auth/github.js`
- Create: `src/middleware/requireAuth.js`
- Create: `src/middleware/__tests__/requireAuth.test.js`

- [ ] **Step 1: Write the failing test for requireAuth**

Create `src/middleware/__tests__/requireAuth.test.js`:

```js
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
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npx jest requireAuth.test.js --no-coverage
```

Expected: FAIL — `Cannot find module '../requireAuth'`

- [ ] **Step 3: Create src/middleware/requireAuth.js**

```js
async function requireAuth(req, reply) {
  if (!req.user) {
    return reply.redirect('/auth/github');
  }
}

module.exports = { requireAuth };
```

- [ ] **Step 4: Run test to verify it passes**

```bash
npx jest requireAuth.test.js --no-coverage
```

Expected: PASS (2 tests)

- [ ] **Step 5: Create src/auth/github.js**

```js
const fp = require('fastify-plugin');
const { pool } = require('../db');

module.exports = fp(async function githubAuth(fastify) {
  fastify.get('/auth/github', async (req, reply) => {
    const params = new URLSearchParams({
      client_id: process.env.GITHUB_CLIENT_ID,
      redirect_uri: process.env.GITHUB_CALLBACK_URL,
      scope: 'repo'
    });
    return reply.redirect(`https://github.com/login/oauth/authorize?${params}`);
  });

  fastify.get('/auth/github/callback', async (req, reply) => {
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
    const tokenData = await tokenRes.json();
    const accessToken = tokenData.access_token;
    if (!accessToken) return reply.redirect('/auth/github');

    const userRes = await fetch('https://api.github.com/user', {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/vnd.github+json'
      }
    });
    const profile = await userRes.json();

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
    req.session.destroy();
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
```

- [ ] **Step 6: Commit**

```bash
git add src/auth/github.js src/middleware/
git commit -m "feat: GitHub OAuth and requireAuth middleware"
```

---

## Task 4: Project Type Detection (TDD)

**Files:**
- Create: `src/build/detect.js`
- Create: `src/build/__tests__/detect.test.js`

- [ ] **Step 1: Write the failing tests**

Create `src/build/__tests__/detect.test.js`:

```js
const fs = require('fs');
const os = require('os');
const path = require('path');
const { detectProjectType } = require('../detect');

describe('detectProjectType', () => {
  let dir;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koda-detect-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('returns dockerfile when Dockerfile present', () => {
    fs.writeFileSync(path.join(dir, 'Dockerfile'), 'FROM node:20');
    expect(detectProjectType(dir)).toBe('dockerfile');
  });

  test('returns node when package.json present', () => {
    fs.writeFileSync(path.join(dir, 'package.json'), '{}');
    expect(detectProjectType(dir)).toBe('node');
  });

  test('returns python when requirements.txt present', () => {
    fs.writeFileSync(path.join(dir, 'requirements.txt'), 'flask');
    expect(detectProjectType(dir)).toBe('python');
  });

  test('returns static when no recognized file', () => {
    expect(detectProjectType(dir)).toBe('static');
  });

  test('Dockerfile takes priority over package.json', () => {
    fs.writeFileSync(path.join(dir, 'Dockerfile'), 'FROM node:20');
    fs.writeFileSync(path.join(dir, 'package.json'), '{}');
    expect(detectProjectType(dir)).toBe('dockerfile');
  });

  test('node takes priority over python', () => {
    fs.writeFileSync(path.join(dir, 'package.json'), '{}');
    fs.writeFileSync(path.join(dir, 'requirements.txt'), 'flask');
    expect(detectProjectType(dir)).toBe('node');
  });
});
```

- [ ] **Step 2: Run to verify failure**

```bash
npx jest detect.test.js --no-coverage
```

Expected: FAIL — `Cannot find module '../detect'`

- [ ] **Step 3: Create src/build/detect.js**

```js
const fs = require('fs');
const path = require('path');

function detectProjectType(dir) {
  if (fs.existsSync(path.join(dir, 'Dockerfile'))) return 'dockerfile';
  if (fs.existsSync(path.join(dir, 'package.json'))) return 'node';
  if (fs.existsSync(path.join(dir, 'requirements.txt'))) return 'python';
  return 'static';
}

module.exports = { detectProjectType };
```

- [ ] **Step 4: Run to verify all pass**

```bash
npx jest detect.test.js --no-coverage
```

Expected: PASS (6 tests)

- [ ] **Step 5: Commit**

```bash
git add src/build/detect.js src/build/__tests__/detect.test.js
git commit -m "feat: project type auto-detection"
```

---

## Task 5: Webhook HMAC Verification (TDD)

**Files:**
- Create: `src/routes/webhook.js` (verifyWebhookSignature only for now)
- Create: `src/routes/__tests__/webhook.test.js`

- [ ] **Step 1: Write failing tests**

Create `src/routes/__tests__/webhook.test.js`:

```js
const crypto = require('crypto');
const { verifyWebhookSignature } = require('../webhook');

function sign(secret, payload) {
  const hmac = crypto.createHmac('sha256', secret);
  hmac.update(payload);
  return 'sha256=' + hmac.digest('hex');
}

describe('verifyWebhookSignature', () => {
  const secret = 'mysecret';
  const payload = '{"action":"push"}';

  test('returns true for valid signature', () => {
    expect(verifyWebhookSignature(secret, payload, sign(secret, payload))).toBe(true);
  });

  test('returns false for wrong secret', () => {
    expect(verifyWebhookSignature(secret, payload, sign('wrongsecret', payload))).toBe(false);
  });

  test('returns false for tampered payload', () => {
    expect(verifyWebhookSignature(secret, '{"action":"evil"}', sign(secret, payload))).toBe(false);
  });

  test('returns false for malformed signature', () => {
    expect(verifyWebhookSignature(secret, payload, 'not-a-sig')).toBe(false);
  });
});
```

- [ ] **Step 2: Run to verify failure**

```bash
npx jest webhook.test.js --no-coverage
```

Expected: FAIL — `Cannot find module '../webhook'`

- [ ] **Step 3: Create src/routes/webhook.js with only the signature function**

```js
const crypto = require('crypto');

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
  // Implemented in Task 9
}

module.exports = webhookRoutes;
module.exports.verifyWebhookSignature = verifyWebhookSignature;
```

- [ ] **Step 4: Run to verify all pass**

```bash
npx jest webhook.test.js --no-coverage
```

Expected: PASS (4 tests)

- [ ] **Step 5: Commit**

```bash
git add src/routes/webhook.js src/routes/__tests__/webhook.test.js
git commit -m "feat: webhook HMAC signature verification"
```

---

## Task 6: In-Memory Build Queue (TDD)

**Files:**
- Create: `src/build/queue.js`
- Create: `src/build/__tests__/queue.test.js`

- [ ] **Step 1: Write failing tests**

Create `src/build/__tests__/queue.test.js`:

```js
const { BuildQueue } = require('../queue');

describe('BuildQueue', () => {
  test('processes jobs in order', async () => {
    const queue = new BuildQueue();
    const results = [];

    queue.enqueue(async () => {
      await new Promise(r => setTimeout(r, 20));
      results.push('A');
    });
    queue.enqueue(async () => results.push('B'));

    await new Promise(r => setTimeout(r, 80));
    expect(results).toEqual(['A', 'B']);
  });

  test('does not run two jobs simultaneously', async () => {
    const queue = new BuildQueue();
    let concurrent = 0;
    let maxConcurrent = 0;

    const job = async () => {
      concurrent++;
      maxConcurrent = Math.max(maxConcurrent, concurrent);
      await new Promise(r => setTimeout(r, 20));
      concurrent--;
    };

    queue.enqueue(job);
    queue.enqueue(job);
    queue.enqueue(job);

    await new Promise(r => setTimeout(r, 120));
    expect(maxConcurrent).toBe(1);
  });

  test('size reflects queued (not yet started) jobs', () => {
    const queue = new BuildQueue();
    let holdRelease;
    queue.enqueue(() => new Promise(r => { holdRelease = r; }));
    queue.enqueue(async () => {});
    queue.enqueue(async () => {});
    // first job running, two pending
    expect(queue.size).toBe(2);
    holdRelease();
  });
});
```

- [ ] **Step 2: Run to verify failure**

```bash
npx jest queue.test.js --no-coverage
```

Expected: FAIL — `Cannot find module '../queue'`

- [ ] **Step 3: Create src/build/queue.js**

```js
class BuildQueue {
  constructor() {
    this._pending = [];
    this._running = false;
  }

  enqueue(job) {
    this._pending.push(job);
    if (!this._running) this._drain();
  }

  async _drain() {
    this._running = true;
    while (this._pending.length > 0) {
      const job = this._pending.shift();
      try {
        await job();
      } catch (err) {
        console.error('[BuildQueue] job error:', err.message);
      }
    }
    this._running = false;
  }

  get size() {
    return this._pending.length;
  }
}

const globalQueue = new BuildQueue();

function enqueueDeployment(project, deploymentId) {
  const { deploy } = require('./runner');
  globalQueue.enqueue(() => deploy(project, deploymentId));
}

module.exports = { BuildQueue, enqueueDeployment };
```

- [ ] **Step 4: Run to verify all pass**

```bash
npx jest queue.test.js --no-coverage
```

Expected: PASS (3 tests)

- [ ] **Step 5: Commit**

```bash
git add src/build/queue.js src/build/__tests__/queue.test.js
git commit -m "feat: in-memory build queue"
```

---

## Task 7: Docker Client + Build Runner

**Files:**
- Create: `src/build/docker.js`
- Create: `src/build/runner.js`
- Create: `src/build/__tests__/runner.test.js`

- [ ] **Step 1: Write failing tests for getDockerfileContent**

Create `src/build/__tests__/runner.test.js`:

```js
jest.mock('../docker', () => ({}));
jest.mock('../../db', () => ({ pool: { query: jest.fn() } }));

const { getDockerfileContent } = require('../runner');

describe('getDockerfileContent', () => {
  test('returns null for dockerfile type (use existing Dockerfile)', () => {
    expect(getDockerfileContent('dockerfile', null, 3000)).toBeNull();
  });

  test('node: uses npm install by default', () => {
    const result = getDockerfileContent('node', null, 3000);
    expect(result).toContain('FROM node:20-alpine');
    expect(result).toContain('npm install');
    expect(result).toContain('EXPOSE 3000');
  });

  test('node: uses custom build_command when provided', () => {
    const result = getDockerfileContent('node', 'npm ci && npm run build', 3000);
    expect(result).toContain('npm ci && npm run build');
    expect(result).not.toContain('npm install');
  });

  test('python: generates correct Dockerfile', () => {
    const result = getDockerfileContent('python', null, 8000);
    expect(result).toContain('FROM python:3.11-alpine');
    expect(result).toContain('pip install');
    expect(result).toContain('EXPOSE 8000');
  });

  test('static: uses nginx', () => {
    const result = getDockerfileContent('static', null, 80);
    expect(result).toContain('FROM nginx:alpine');
    expect(result).toContain('/usr/share/nginx/html');
  });
});
```

- [ ] **Step 2: Run to verify failure**

```bash
npx jest runner.test.js --no-coverage
```

Expected: FAIL — `Cannot find module '../runner'`

- [ ] **Step 3: Create src/build/docker.js**

```js
const Docker = require('dockerode');

const docker = new Docker(
  process.platform === 'win32'
    ? { socketPath: '//./pipe/docker_engine' }
    : { socketPath: '/var/run/docker.sock' }
);

module.exports = docker;
```

- [ ] **Step 4: Create src/build/runner.js**

```js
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
EXPOSE 80`;
    case 'dockerfile':
    default:
      return null;
  }
}

async function appendLog(deploymentId, text) {
  await pool.query(
    'UPDATE deployments SET logs = logs || $1 WHERE id = $2',
    [text, deploymentId]
  );
}

async function cloneRepo(repoFullName, token, commitSha, destDir) {
  const url = `https://${token}@github.com/${repoFullName}.git`;
  await simpleGit().clone(url, destDir, ['--depth', '1']);
  if (commitSha && commitSha !== 'manual') {
    await simpleGit(destDir).checkout(commitSha).catch(() => {});
  }
}

async function buildImage(tag, contextDir, deploymentId) {
  return new Promise((resolve, reject) => {
    docker.buildImage({ context: contextDir, src: ['.'] }, { t: tag }, (err, stream) => {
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
```

- [ ] **Step 5: Run tests to verify they pass**

```bash
npx jest runner.test.js --no-coverage
```

Expected: PASS (5 tests)

- [ ] **Step 6: Commit**

```bash
git add src/build/
git commit -m "feat: Docker client and build runner"
```

---

## Task 8: Projects and Deployments API Routes

**Files:**
- Create: `src/routes/api/projects.js`
- Create: `src/routes/api/deployments.js`

- [ ] **Step 1: Create src/routes/api/projects.js**

```js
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
```

- [ ] **Step 2: Create src/routes/api/deployments.js**

```js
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
```

- [ ] **Step 3: Commit**

```bash
git add src/routes/api/
git commit -m "feat: projects and deployments REST API"
```

---

## Task 9: Complete Webhook Route

**Files:**
- Modify: `src/routes/webhook.js`

- [ ] **Step 1: Replace the empty webhookRoutes function in src/routes/webhook.js**

Replace the file content:

```js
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
```

- [ ] **Step 2: Verify HMAC tests still pass**

```bash
npx jest webhook.test.js --no-coverage
```

Expected: PASS (4 tests)

- [ ] **Step 3: Commit**

```bash
git add src/routes/webhook.js
git commit -m "feat: complete webhook route with queue integration"
```

---

## Task 10: Dashboard Routes

**Files:**
- Create: `src/routes/dashboard.js`

- [ ] **Step 1: Create src/routes/dashboard.js**

```js
const crypto = require('crypto');
const { pool } = require('../db');
const { requireAuth } = require('../middleware/requireAuth');
const { createDeployment, allocatePort } = require('./api/projects');
const { enqueueDeployment } = require('../build/queue');
const { stopContainer } = require('../build/runner');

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
    return reply.view('projects/new.ejs', { user: req.user });
  });

  fastify.post('/projects', { preHandler: requireAuth }, async (req, reply) => {
    const { name, repo_full_name, branch, build_command, output_dir, container_port } = req.body;
    const webhookSecret = crypto.randomBytes(32).toString('hex');
    const assignedPort = await allocatePort();

    const { rows } = await pool.query(
      `INSERT INTO projects
         (user_id, name, repo_full_name, branch, build_command, output_dir, env_vars, container_port, assigned_port, webhook_secret)
       VALUES ($1,$2,$3,$4,$5,$6,'{}', $7,$8,$9) RETURNING *`,
      [
        req.user.id, name, repo_full_name,
        branch || 'main',
        build_command || null,
        output_dir || '.',
        container_port || 3000,
        assignedPort,
        webhookSecret
      ]
    );
    return reply.redirect(`/projects/${rows[0].id}`);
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
    if (rows[0].container_id) await stopContainer(rows[0].container_id).catch(() => {});
    await pool.query('DELETE FROM projects WHERE id = $1', [req.params.id]);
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
```

- [ ] **Step 2: Commit**

```bash
git add src/routes/dashboard.js
git commit -m "feat: dashboard routes"
```

---

## Task 11: EJS Views

**Files:**
- Create: `src/views/index.ejs`
- Create: `src/views/projects/new.ejs`
- Create: `src/views/projects/show.ejs`
- Create: `src/views/deployments/show.ejs`

- [ ] **Step 1: Create src/views/index.ejs**

```html
<!DOCTYPE html>
<html>
<head><title>Koda</title></head>
<body>
<h1>Koda</h1>
<p>Logged in as <strong><%= user.username %></strong> | <a href="/auth/logout">Logout</a></p>
<a href="/projects/new">+ New Project</a>
<hr>
<% if (projects.length === 0) { %>
  <p>No projects yet. <a href="/projects/new">Create one</a>.</p>
<% } %>
<% projects.forEach(function(p) { %>
  <div>
    <a href="/projects/<%= p.id %>"><strong><%= p.name %></strong></a>
    &mdash; <%= p.repo_full_name %>:<%= p.branch %>
    &mdash; port <%= p.assigned_port %>
    &mdash; <%= p.last_status || 'never deployed' %>
  </div>
<% }) %>
</body>
</html>
```

- [ ] **Step 2: Create src/views/projects/new.ejs**

```html
<!DOCTYPE html>
<html>
<head><title>New Project — Koda</title></head>
<body>
<h1>New Project</h1>
<a href="/">Back</a>
<hr>
<form method="POST" action="/projects">
  <p><label>Name: <input name="name" required></label></p>
  <p><label>GitHub Repo (owner/repo): <input name="repo_full_name" placeholder="owner/repo" required></label></p>
  <p><label>Branch: <input name="branch" value="main"></label></p>
  <p><label>Build command (leave blank for auto-detect): <input name="build_command"></label></p>
  <p><label>Container port: <input name="container_port" type="number" value="3000"></label></p>
  <p><button type="submit">Create Project</button></p>
</form>
</body>
</html>
```

- [ ] **Step 3: Create src/views/projects/show.ejs**

```html
<!DOCTYPE html>
<html>
<head><title><%= project.name %> — Koda</title></head>
<body>
<h1><%= project.name %></h1>
<a href="/">Back</a>
<hr>
<p>Repo: <code><%= project.repo_full_name %>:<%= project.branch %></code></p>
<p>Assigned port: <strong><%= project.assigned_port %></strong></p>
<p>Webhook URL: <code>http://YOUR_SERVER/webhook</code></p>
<p>Webhook secret: <code><%= project.webhook_secret %></code></p>

<form method="POST" action="/projects/<%= project.id %>/deploy">
  <button type="submit">Deploy Now</button>
</form>

<form method="POST" action="/projects/<%= project.id %>/delete"
      onsubmit="return confirm('Delete this project and stop its container?')">
  <button type="submit">Delete Project</button>
</form>

<h2>Deployments</h2>
<% if (deployments.length === 0) { %>
  <p>No deployments yet.</p>
<% } %>
<% deployments.forEach(function(d) { %>
  <div>
    <a href="/deployments/<%= d.id %>"><code><%= d.commit_sha.substring(0, 7) %></code></a>
    &mdash; <%= d.commit_message %>
    &mdash; <strong><%= d.status %></strong>
    &mdash; <%= d.created_at %>
  </div>
<% }) %>
</body>
</html>
```

- [ ] **Step 4: Create src/views/deployments/show.ejs**

```html
<!DOCTYPE html>
<html>
<head><title>Deployment <%= deployment.id %> — Koda</title></head>
<body>
<h1>Deployment #<%= deployment.id %></h1>
<a href="javascript:history.back()">Back</a>
<hr>
<p>Commit: <code><%= deployment.commit_sha %></code></p>
<p>Message: <%= deployment.commit_message %></p>
<p>Status: <strong id="status"><%= deployment.status %></strong></p>
<h2>Logs</h2>
<pre id="logs" style="white-space:pre-wrap"><%= deployment.logs %></pre>

<% if (deployment.status === 'queued' || deployment.status === 'building') { %>
<script>
(function() {
  var id = <%= deployment.id %>;
  var statusEl = document.getElementById('status');
  var logsEl = document.getElementById('logs');
  var timer = setInterval(function() {
    fetch('/api/deployments/' + id)
      .then(function(r) { return r.json(); })
      .then(function(d) {
        statusEl.textContent = d.status;
        logsEl.textContent = d.logs;
        logsEl.scrollTop = logsEl.scrollHeight;
        if (d.status !== 'queued' && d.status !== 'building') {
          clearInterval(timer);
        }
      });
  }, 2000);
})();
</script>
<% } %>
</body>
</html>
```

- [ ] **Step 5: Commit**

```bash
git add src/views/
git commit -m "feat: EJS dashboard views"
```

---

## Task 12: Wire Server.js — Final Integration

**Files:**
- Create: `src/server.js`

- [ ] **Step 1: Create src/server.js**

```js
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
```

- [ ] **Step 2: Copy .env.example to .env and fill in your values**

```bash
cp .env.example .env
```

Edit `.env` with:
- `DATABASE_URL` — pointing to your local PostgreSQL
- `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` — from a GitHub OAuth App (Settings → Developer settings → OAuth Apps → New). Set callback URL to `http://localhost:3000/auth/github/callback`
- `SESSION_SECRET` — any random string of 32+ characters

- [ ] **Step 3: Start the server**

```bash
npm start
```

Expected output:
```
Applied migration 001_initial.sql
Server listening at http://0.0.0.0:3000
```

- [ ] **Step 4: Smoke test the dashboard**

Open `http://localhost:3000` in a browser.

Expected: redirected to `https://github.com/login/oauth/authorize?...`

After GitHub auth: redirected to `/`, shows empty project list.

- [ ] **Step 5: Create a test project via the dashboard**

Navigate to `http://localhost:3000/projects/new`, fill in a real GitHub repo you own, submit.

Expected: redirected to `/projects/:id` showing the project with webhook secret.

- [ ] **Step 6: Test manual deploy**

Click "Deploy Now" on the project page.

Expected: redirected to `/deployments/:id`, logs show `Cloning...`, `Detected type:...`, build progress, then `Done. Running at http://localhost:<port>`.

- [ ] **Step 7: Run full test suite**

```bash
npm test
```

Expected: all tests pass (requireAuth x2, detect x6, webhook x4, queue x3 = 15 total)

- [ ] **Step 8: Final commit**

```bash
git add src/server.js .env.example
git commit -m "feat: wire server — Koda MVP complete"
```

---

## Setup Checklist (before first run)

1. Docker Desktop running (on Windows: named pipe `//./pipe/docker_engine`)
2. PostgreSQL running: `docker-compose up -d`
3. GitHub OAuth App created — callback URL: `http://localhost:3000/auth/github/callback`
4. `.env` filled in with real values
5. `npm install` done
