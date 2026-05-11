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
