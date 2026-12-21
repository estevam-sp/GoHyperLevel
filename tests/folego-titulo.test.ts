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

describe('páginas públicas da agenda', () => {
  it('em português e no fuso de São Paulo com a função ligada', async () => {
    flag('all');
    t.app.db.run(`UPDATE calendars SET timezone = 'Europe/Berlin' WHERE id = ?`, cal);
    const a = await book('c@example.com', 96);
    const slug = t.app.db.get<any>('SELECT slug FROM calendars WHERE id = ?', cal).slug;
    const manage = await (await t.api.raw(`/book/manage/${a.manage_token}`, {})).text();
    expect(manage).toContain('horário de Brasília');
    expect(manage).toContain('Cancelar reunião');
    expect(manage).not.toMatch(/Termin|abgesagt|bestätigt|Europe\/Berlin/);
    const page = await (await t.api.raw(`/book/${slug}`, {})).text();
    expect(page).toContain('Carregando horários');
    expect(page).not.toMatch(/Termin buchen|Lade freie|Vorname|de-DE| Uhr'/);
    flag('off');
    expect(await (await t.api.raw(`/book/manage/${a.manage_token}`, {})).text()).toContain('Termin absagen');
  });
});

describe('cliques e datas', () => {
  it('registra o clique na sala e em remarcar, ignora robô, e manda a data em português', async () => {
    flag('all');
    const a = await book('d@example.com', 120);
    t.app.db.run(`UPDATE appointments SET meeting_url = 'https://meet.google.com/abc-defg-hij' WHERE id = ?`, a.id);
    const vars = t.app.services.folegoApptVars!(t.api.location, a);
    expect(vars.meeting_url).toContain(`/book/sala/${a.manage_token}`);
    expect(vars.start_at).toContain('horário de Brasília');
    const open = (path: string, ua: string) => t.api.raw(path, { redirect: 'manual', headers: { 'user-agent': ua } });
    const acts = (type: string) => t.app.db.get<any>('SELECT COUNT(*) AS n FROM activities WHERE contact_id = ? AND type = ?', a.contact_id, type).n;
    await open(`/book/sala/${a.manage_token}`, 'WhatsApp/2.23');
    expect(acts('appointment.room_clicked')).toBe(0);
    const r = await open(`/book/sala/${a.manage_token}`, 'Mozilla/5.0 (iPhone)');
    expect(r.status).toBe(302);
    expect(r.headers.get('location')).toBe('https://meet.google.com/abc-defg-hij');
    await open(`/book/manage/${a.manage_token}`, 'Mozilla/5.0 (iPhone)');
    expect(acts('appointment.room_clicked')).toBe(1);
    expect(acts('appointment.manage_clicked')).toBe(1);
  });
});

describe('sala antes dos avisos', () => {
  it('só avisa depois de criar o Meet, sem repetir a confirmação do CRM', async () => {
    flag('all');
    t.app.db.insert('oauth_connections', { id: 'g1', purpose: 'calendar', provider: 'google', user_id: t.app.db.get<any>('SELECT id FROM users').id, location_id: t.api.location, status: 'ok', settings: '{}', created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
    t.app.services.funilMeet = async () => {
      await new Promise((r) => setTimeout(r, 100));
      return { url: 'https://meet.google.com/xxx-yyyy-zzz', ref: { provider: 'meet', event_id: 'e1' } };
    };
    const seen: string[] = [];
    t.app.events.on('appointment.booked', (e: any) => seen.push(e.data.appointment.meeting_url));
    const a = await book('e@example.com', 144);
    expect(seen).toEqual([]);
    await new Promise((r) => setTimeout(r, 300));
    expect(seen).toEqual(['https://meet.google.com/xxx-yyyy-zzz']);
    expect(t.app.db.get<any>(`SELECT COUNT(*) AS n FROM messages WHERE contact_id = ? AND source = 'Terminbestätigung'`, a.contact_id).n).toBe(0);
    expect(t.app.services.folegoGuest!(a)).toBe('e@example.com');
    flag('off');
    expect(t.app.services.folegoGuest!(a)).toBe('');
  });
});

describe('avaliação', () => {
  it('e-mail e página em português', async () => {
    flag('all');
    const c = (await t.api.post('/api/contacts', { first_name: 'Rê', email: 'r@example.com' })).data;
    await t.api.post('/api/reviews/request', { contact_id: c.id });
    const m = t.app.db.get<any>(`SELECT subject, body FROM messages WHERE contact_id = ?`, c.id);
    expect(m.subject).toContain('Como foi com a');
    const token = t.app.db.get<any>('SELECT token FROM review_requests WHERE contact_id = ?', c.id).token;
    const page = await (await t.api.raw(`/r/${token}`, {})).text();
    expect(page).toContain('Toque nas estrelas');
    expect(page).not.toMatch(/Wie war es|Sterne|Absenden|Bewertung/);
  });
});
