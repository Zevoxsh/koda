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
