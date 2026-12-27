import { afterAll, beforeAll, expect, test } from 'vitest';
import { testApp, type TestApp } from '../helpers/app';

let t: TestApp;
beforeAll(async () => {
  t = await testApp();
  t.app.get('/api/v1/boom', async () => {
    throw new Error('secret');
  });
});
afterAll(() => t?.close());

test('health reports a working database', async () => {
  const res = await t.app.inject('/api/v1/health');
  expect(res.statusCode).toBe(200);
  expect(res.json()).toEqual({ ok: true, database: true });
});

test('an unknown API path is not_found', async () => {
  const res = await t.app.inject('/api/v1/x');
  expect(res.statusCode).toBe(404);
  expect(res.json().error.code).toBe('not_found');
});

test('an unexpected error does not leak its message', async () => {
  const res = await t.app.inject('/api/v1/boom');
  expect(res.statusCode).toBe(500);
  expect(res.json().error.code).toBe('internal');
  expect(res.body).not.toContain('secret');
});
