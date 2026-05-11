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
