import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';

/** Fork: métricas de e-mail e automações. */
let t: Awaited<ReturnType<typeof startTestApp>>;
const flag = (stage: string) => t.app.db.run(`UPDATE feature_flags SET stage = ? WHERE name = 'folego_funil'`, stage);
let wf = '';
let contact: any;

async function send() {
  await t.api.post(`/api/workflows/${wf}/enroll`, { contact_ids: [contact.id] });
  await new Promise((r) => setTimeout(r, 300));
}

beforeAll(async () => {
  t = await startTestApp();
  await t.setup();
  await t.api.get('/api/folego-funil'); // registra a função
  contact = (await t.api.post('/api/contacts', { first_name: 'Ana', email: 'ana@example.com' })).data;
  wf = (await t.api.post('/api/workflows', { name: 'Boas-vindas', trigger: { type: 'contact.tag_added', config: {} }, steps: [{ id: 'e1', type: 'send_email', purpose: 'transactional', subject: 'Oi {{contact.first_name}}', body: 'Olá' }] })).data.id;
  await t.api.patch(`/api/workflows/${wf}`, { status: 'active' });
});
afterAll(async () => {
  await t?.close();
});

describe('métricas', () => {
  it('sem a função ligada não grava nem mostra nada', async () => {
    flag('off');
    await send();
    expect(t.app.db.get<any>('SELECT COUNT(*) AS n FROM folego_email_wf').n).toBe(0);
    expect((await t.api.get('/api/campaigns/folego/metrics')).status).toBe(404);
  });

  it('com a função ligada mostra o e-mail da automação, quem abriu e quem clicou', async () => {
    flag('all');
    t.app.db.run('DELETE FROM messages');
    // outro contato: o primeiro já passou por esta automação
    contact = (await t.api.post('/api/contacts', { first_name: 'Bia', email: 'bia@example.com' })).data;
    await send();
    expect(t.app.db.get<any>('SELECT COUNT(*) AS n FROM folego_email_wf').n).toBe(1);
    t.app.db.run(`UPDATE messages SET status = 'sent', opened_at = created_at, clicked_at = created_at WHERE channel = 'email'`);
    const d = (await t.api.get('/api/campaigns/folego/metrics')).data;
    expect(d.total).toMatchObject({ sent: 1, opened: 1, clicked: 1, click_rate: 100 });
    expect(d.emails[0]).toMatchObject({ origin: 'Automação: Boas-vindas', title: 'Oi {{contact.first_name}}' });
    expect(d.workflows[0]).toMatchObject({ name: 'Boas-vindas', emails: 1, open_rate: 100 });
    const people = (await t.api.get(`/api/campaigns/folego/metrics/people?key=${encodeURIComponent(d.emails[0].key)}`)).data;
    expect(people[0]).toMatchObject({ name: 'Bia', email: 'bia@example.com' });
  });
});
