// Fork Fôlego: a conexão do Meta Ads lista todas as contas (2ª página e Business Manager), só com a função ligada.
import { afterAll, describe, expect, it } from 'vitest';
import { saveConnection } from '../server/services/ads-store.js';
import { startTestApp } from './helpers.js';

let t: Awaited<ReturnType<typeof startTestApp>>;
afterAll(() => t?.close());

const acc = (n: number) => ({ account_id: String(n), name: `Conta ${n}`, currency: 'BRL', account_status: 1 });
const json = (b: unknown) => new Response(JSON.stringify(b), { headers: { 'content-type': 'application/json' } });
const fake = async (url: string) => {
  const u = decodeURIComponent(String(url));
  if (u.includes('me/adaccounts')) return json(u.includes('after=') ? { data: [acc(101)] } : { data: [acc(1)], paging: { next: 'x', cursors: { after: 'c1' } } });
  if (u.includes('me/businesses')) return json({ data: [{ id: 'b1', name: 'Agência' }] });
  if (u.includes('client_ad_accounts')) return json({ data: [acc(202)] });
  if (u.includes('/me?')) return json({ id: '9', name: 'Pessoa' });
  return json({ data: [] });
};

describe('contas de anúncios na conexão', () => {
  it('traz todas com a função ligada e deixa como antes sem ela', async () => {
    t = await startTestApp();
    await t.setup();
    const loc = t.app.db.get('SELECT id FROM locations LIMIT 1')!.id;
    saveConnection(t.app, loc, 'meta', { config: { connected_via: 'oauth', scopes: ['ads_read'] }, secrets: { token: 'fake-user-token-1234567890' } });
    t.app.services.adsFetch = fake;
    const ids = async () => (await t.api.get('/api/ads/connections/meta/options')).data.ad_accounts.map((a: any) => a.id);
    expect(await ids()).toEqual(['1']);
    t.app.db.run("UPDATE feature_flags SET stage = 'all' WHERE name = 'folego_funil'");
    expect((await ids()).sort()).toEqual(['1', '101', '202']);
    expect((await t.api.put('/api/ads/connections/meta/selection', { ad_account_id: '202' })).status).toBe(200);
  });
});
