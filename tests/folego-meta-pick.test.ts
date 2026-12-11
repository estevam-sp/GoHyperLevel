// Fork Fôlego: escolher a página da Meta numa lista grava a página sem expor o token.
import { afterAll, describe, expect, it } from 'vitest';
import { saveConnection } from '../server/services/ads-store.js';
import { startTestApp } from './helpers.js';

let t: Awaited<ReturnType<typeof startTestApp>>;
afterAll(() => t?.close());
const TOKEN = 'fake-page-token-1234567890'; // oss-check: allow (token falso de teste)

describe('seleção de página da Meta', () => {
  it('lista sem token e grava a página escolhida', async () => {
    t = await startTestApp();
    await t.setup();
    expect((await t.api.get('/api/settings/meta/folego-pages')).data).toMatchObject({ connected: false });
    const loc = t.app.db.get('SELECT id FROM locations LIMIT 1')!.id;
    saveConnection(t.app, loc, 'meta', { config: { connected_via: 'oauth', scopes: ['pages_messaging', 'instagram_manage_messages'] }, secrets: { token: 'fake-user-token-1234567890' } });
    t.app.services.adsFetch = async () => new Response(JSON.stringify({ data: [{ id: '111', name: 'Fôlego', access_token: TOKEN, instagram_business_account: { id: '222', username: 'folego' } }] }), { headers: { 'content-type': 'application/json' } });
    const list = await t.api.get('/api/settings/meta/folego-pages');
    expect(list.data.pages[0]).toMatchObject({ id: '111', ig_username: 'folego' });
    expect(JSON.stringify(list.data)).not.toContain(TOKEN);
    expect((await t.api.post('/api/settings/meta/folego-pages', { page_id: '111' })).status).toBe(200);
    const s = (await t.api.get('/api/settings/meta')).data;
    expect(s.messenger).toMatchObject({ page_id: '111', page_name: 'Fôlego', configured: true });
    expect(s.instagram).toMatchObject({ account_id: '222', username: 'folego' });
  });
});
