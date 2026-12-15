import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';

// Fork Fôlego: áreas "channels" (conectar WhatsApp/Meta) e "team" (equipe da subconta).
let t: Awaited<ReturnType<typeof startTestApp>>;
let loc: string;
let other: string;
const PASS = 'senha-bem-longa-123';

beforeEach(async () => {
  t = await startTestApp();
  await t.setup();
  loc = t.api.location;
  other = (await t.api.post('/api/locations', { name: 'Outro cliente' })).data.id;
});
afterEach(async () => {
  await t.close();
});

async function create(email: string, permissions: string[] | null, locations = [loc]) {
  const u = await t.api.post('/api/users', { email, name: email, password: PASS, role: 'member', locations, permissions });
  expect(u.status).toBe(200);
  return u.data.id as string;
}
async function as(email: string, password = PASS) {
  t.api.clearCookie();
  const r = await t.api.post('/api/auth/login', { email, password });
  expect(r.status).toBe(200);
}

describe('canais', () => {
  it('quem tem "channels" conecta WhatsApp/Meta sem ganhar as outras configurações', async () => {
    await create('cliente@example.com', ['dashboard', 'channels']);
    await as('cliente@example.com');
    for (const path of ['/api/settings/meta', '/api/settings/evolution', '/api/ads/connections']) expect((await t.api.get(path)).status, path).toBe(200);
    expect((await t.api.get('/api/api-keys')).status).toBe(403);
    expect((await t.api.put('/api/ads/settings', { max_daily_budget_cents: 5000 })).status).toBe(403);
  });

  it('sem "channels" nem "settings" continua bloqueado; "settings" continua conectando', async () => {
    await create('sem@example.com', ['dashboard']);
    await create('cfg@example.com', ['settings']);
    await as('sem@example.com');
    expect((await t.api.get('/api/settings/meta')).status).toBe(403);
    await as('chef@example.com', 'geheim123');
    await as('cfg@example.com');
    expect((await t.api.get('/api/settings/evolution')).status).toBe(200);
  });
});

describe('equipe da subconta', () => {
  it('gerente cadastra, edita e exclui só dentro da subconta e do próprio acesso', async () => {
    await create('gerente@example.com', ['dashboard', 'contacts', 'channels', 'team']);
    await as('gerente@example.com');

    const tooMuch = await t.api.post('/api/folego/team', { email: 'a@example.com', password: PASS, permissions: ['settings'] });
    expect(tooMuch.status).toBe(403);
    const made = await t.api.post('/api/folego/team', { email: 'Func@Example.com', name: 'Func', password: PASS, permissions: ['contacts'], role: 'admin', locations: [other] });
    expect(made.status).toBe(200);
    const list = (await t.api.get('/api/folego/team')).data;
    const func = list.members.find((m: any) => m.id === made.data.id);
    expect(func).toMatchObject({ email: 'func@example.com', editable: true, permissions: ['contacts', 'tasks'] });
    expect(list.areas).not.toContain('settings');
    // Nunca vira admin nem ganha outra subconta.
    const row = t.app.db.get('SELECT role, locations FROM users WHERE id = ?', made.data.id)!;
    expect(row).toMatchObject({ role: 'member', locations: JSON.stringify([loc]) });

    expect((await t.api.put(`/api/folego/team/${made.data.id}`, { permissions: ['dashboard'] })).status).toBe(200);
    expect((await t.api.del(`/api/folego/team/${made.data.id}`)).status).toBe(200);
  });

  it('não toca em admin, em quem tem mais acesso, em quem atende outras subcontas nem em si mesmo', async () => {
    const boss = await create('gerente@example.com', ['dashboard', 'team']);
    const stronger = await create('forte@example.com', ['dashboard', 'settings']);
    const unrestricted = await create('tudo@example.com', null);
    const shared = await create('agencia@example.com', ['dashboard'], [loc, other]);
    const outside = await create('fora@example.com', ['dashboard'], [other]);
    const admin = t.app.db.get('SELECT id FROM users WHERE email = ?', 'chef@example.com')!.id as string;
    await as('gerente@example.com');
    const ids = (await t.api.get('/api/folego/team')).data.members.map((m: any) => m.id);
    expect(ids).not.toContain(admin);
    expect(ids).not.toContain(shared);
    expect(ids).not.toContain(outside);
    for (const uid of [boss, stronger, unrestricted, shared]) {
      expect((await t.api.put(`/api/folego/team/${uid}`, { password: 'outra-senha-longa-456' })).status, uid).toBe(403);
      expect((await t.api.del(`/api/folego/team/${uid}`)).status, uid).toBe(403);
    }
    // Admin e gente de outra subconta nem aparecem.
    expect((await t.api.del(`/api/folego/team/${admin}`)).status).toBe(404);
    expect((await t.api.del(`/api/folego/team/${outside}`)).status).toBe(404);
    // Outra subconta: o próprio login não tem acesso.
    expect((await t.api.get('/api/folego/team', { 'x-location-id': other })).status).toBe(403);
    // E-mail que já existe não é sobrescrito.
    expect((await t.api.post('/api/folego/team', { email: 'chef@example.com', password: PASS, permissions: ['dashboard'] })).status).toBe(400);
  });

  it('sem a área "team" não entra', async () => {
    await create('func@example.com', ['dashboard', 'contacts']);
    await as('func@example.com');
    expect((await t.api.get('/api/folego/team')).status).toBe(403);
  });
});
