import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';

/** Reunião online: só existe na subconta com a flag do funil. */

let t: Awaited<ReturnType<typeof startTestApp>>;
beforeAll(async () => {
  t = await startTestApp();
  await t.setup();
});
afterAll(async () => t.close());

describe('reunião online', () => {
  it('sem a flag as rotas não existem', async () => {
    expect((await t.api.get('/api/folego-funil/google')).status).toBe(404);
  });
});
