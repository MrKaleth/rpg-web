import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { assertLocalDevelopment, getDatabaseUrl } from './database-config.js';

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('POSTGRES_HOST', '127.0.0.1');
  vi.stubEnv('POSTGRES_PORT', '5432');
  vi.stubEnv('POSTGRES_USER', 'user@local');
  vi.stubEnv('POSTGRES_PASSWORD', 'abc:/?#@ %25');
  vi.stubEnv('POSTGRES_DB', 'db/name');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

it('keeps special characters inside their connection components', () => {
  const url = new URL(getDatabaseUrl());
  expect(url.host).toBe('127.0.0.1:5432');
  expect(decodeURIComponent(url.username)).toBe('user@local');
  expect(decodeURIComponent(url.password)).toBe('abc:/?#@ %25');
  expect(url.pathname).toBe('/db%2Fname');
});

it.each(['0', '-1', '65536', '5432/foo'])('rejects invalid port %s', (port) => {
  vi.stubEnv('POSTGRES_PORT', port);
  expect(getDatabaseUrl).toThrow('POSTGRES_PORT');
});

it('reports missing credentials by variable name', () => {
  vi.stubEnv('POSTGRES_PASSWORD', undefined);
  expect(getDatabaseUrl).toThrow('POSTGRES_PASSWORD');
});

it('blocks production and remote servers for development writes', () => {
  expect(assertLocalDevelopment).not.toThrow();
  vi.stubEnv('NODE_ENV', 'production');
  expect(assertLocalDevelopment).toThrow();
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('POSTGRES_HOST', 'db.example.org');
  expect(assertLocalDevelopment).toThrow();
});
