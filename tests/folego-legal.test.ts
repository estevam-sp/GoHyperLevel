import { get } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';

/** Páginas exigidas pelo Google: públicas, só no domínio da agência. */

let t: Awaited<ReturnType<typeof startTestApp>>;
beforeAll(async () => {
  t = await startTestApp();
  await t.setup();
});
afterAll(async () => t.close());

describe('páginas legais', () => {
  it('abrem sem login e citam o uso limitado do Google', async () => {
    for (const path of ['/sobre', '/privacidade', '/termos']) {
      const r = await t.api.raw(path);
      expect(r.status).toBe(200);
      const body = await r.text();
      expect(body).toContain('href="/privacidade"');
      if (path === '/privacidade') expect(body).toContain('Limited Use');
    }
  });

  it('em domínio de cliente não existem', async () => {
    const base = new URL((await t.api.raw('/sobre')).url);
    const status = await new Promise((done) => get({ host: base.hostname, port: base.port, path: '/sobre', headers: { host: 'crm.cliente.com.br' } }, (r) => done(r.statusCode)));
    expect(status).not.toBe(200);
  });
});
