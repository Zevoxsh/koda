const fs = require('fs');
const path = require('path');

function detectProjectType(dir) {
  if (fs.existsSync(path.join(dir, 'Dockerfile'))) return 'dockerfile';
  if (fs.existsSync(path.join(dir, 'package.json'))) return 'node';
  if (fs.existsSync(path.join(dir, 'requirements.txt'))) return 'python';
  return 'static';
}

module.exports = { detectProjectType };
