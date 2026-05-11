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
