import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';

/** Fork: título da reunião escrito à mão. */
let t: Awaited<ReturnType<typeof startTestApp>>;
const flag = (stage: string) => t.app.db.run(`UPDATE feature_flags SET stage = ? WHERE name = 'folego_funil'`, stage);
let cal = '';

beforeAll(async () => {
  t = await startTestApp();
  await t.setup();
  await t.api.get('/api/folego-funil');
  cal = (await t.api.post('/api/calendars', { name: 'Agenda', settings: { confirmation_email: true } })).data.id;
});
afterAll(async () => {
  await t?.close();
});

const book = async (email: string, hour: number) =>
  (await t.api.post('/api/appointments', { calendar_id: cal, contact: { email, first_name: 'Ana' }, title: 'Diagnóstico Fôlego', start: new Date(Date.now() + hour * 3_600_000).toISOString(), force: true })).data;

describe('título da reunião', () => {
  it('só vale com a função ligada', async () => {
    flag('off');
    expect((await book('a@example.com', 48)).title).toBe('Agenda – Ana');
    flag('all');
    const a = await book('b@example.com', 72);
    expect(a.title).toBe('Diagnóstico Fôlego');
    await new Promise((r) => setTimeout(r, 200));
    expect(t.app.db.get<any>(`SELECT subject FROM messages WHERE contact_id = ? AND channel = 'email'`, a.contact_id).subject).toContain('Diagnóstico Fôlego');
  });
});
