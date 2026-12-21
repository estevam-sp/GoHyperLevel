import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';

/** Fase 4: convite com Meet, grupo, lembretes que seguem o horário e recuperação de no-show. Só com a flag "folego_funil". */

const sent: { to: string; text: string }[] = [];
const calls: string[] = [];
let n = 0;
const fake = async (url: string, init: RequestInit = {}) => {
  const path = new URL(url).pathname;
  const json = (d: any, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } });
  calls.push(`${init.method ?? 'GET'} ${path}`);
  if (path === '/instance/create') return json({ instance: { status: 'created' } }, 201);
  if (path.startsWith('/instance/connectionState/')) return json({ instance: { state: 'open' } });
  if (path.startsWith('/group/create/')) return json({ id: '120363000000@g.us' });
  if (path.startsWith('/group/inviteCode/')) return json({ inviteUrl: 'https://chat.whatsapp.com/ABC123' });
  if (path.startsWith('/message/sendText/')) {
    const b = JSON.parse(String(init.body));
    sent.push({ to: String(b.number), text: b.text });
    return json({ key: { id: `K${++n}` } });
  }
  return json({});
};

let t: Awaited<ReturnType<typeof startTestApp>>;
let loc = '';
let cal = '';
let contact = '';
let appt: any;
const to = (who: string) => sent.filter((m) => m.to.includes(who)).map((m) => m.text);
const lead = () => to('5511966665555');
const owner = () => to('5511900001111');
const tick = (at: Date) => t.app.services.funilReuniaoTick(at);
const row = () => t.app.db.get('SELECT * FROM appointments WHERE id = ?', appt.id);
const stage = () => {
  const o = t.app.db.get('SELECT * FROM opportunities WHERE contact_id = ?', contact);
  const p = t.app.db.get('SELECT stages FROM pipelines WHERE id = ?', o.pipeline_id);
  return JSON.parse(p.stages).find((s: any) => s.id === o.stage_id).name;
};

beforeAll(async () => {
  process.env.PGHL_EVOLUTION_URL = 'http://evolution.test:8080';
  process.env.PGHL_EVOLUTION_KEY = 'test-evolution-key'; // oss-check: allow (chave falsa de teste)
  t = await startTestApp();
  t.app.services.evoFetch = fake;
  await t.setup();
  loc = t.api.location;
  await t.api.post('/api/settings/evolution/numbers', { label: 'Automacao' });
  t.app.db.run(`UPDATE evo_numbers SET status = 'open'`);
  const enabled = t.app.services.flags.enabled.bind(t.app.services.flags);
  t.app.services.flags.enabled = (name: string, ctx: any) => (name === 'folego_funil' ? true : enabled(name, ctx));
  // Sala de mentira: no teste não há Google.
  t.app.services.funilMeet = async () => ({ url: 'https://meet.google.com/abc-defg-hij', ref: { provider: 'meet', event_id: 'ev1' } });
  const c = await t.api.post('/api/calendars', { name: 'Reunião', duration: 45, timezone: 'America/Sao_Paulo' });
  cal = c.data.id ?? c.data.calendar?.id;
  expect((await t.api.put('/api/folego-funil/settings', { cadence_on: true, meeting_on: true, group_on: true, notify_phone: '11900001111', calendar_id: cal })).status).toBe(200);
  const p = await t.api.post('/api/contacts', { first_name: 'Rui', company: 'Rui Metais', phone: '5511966665555', tags: ['classe-B'] });
  contact = p.data.id ?? p.data.contact.id;
  await t.app.services.funilStart(loc, contact, { classe: 'B' });
  sent.length = 0;
});
afterAll(async () => {
  delete process.env.PGHL_EVOLUTION_URL;
  delete process.env.PGHL_EVOLUTION_KEY;
  await t.close();
});

describe('depois de marcar a reunião', () => {
  const weekday = (days: number) => {
    const d = new Date(Date.now() + days * 86_400_000);
    d.setUTCHours(15, 0, 0, 0); // 12h em São Paulo
    while ([0, 6].includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() + 1);
    return d;
  };
  const start = weekday(3);
  it('manda convite com a sala e o grupo, e avisa você', async () => {
    const r = await t.api.post('/api/appointments', { calendar_id: cal, contact_id: contact, start: start.toISOString() });
    expect(r.status).toBeLessThan(300);
    appt = r.data.appointment ?? r.data;
    await new Promise((r) => setTimeout(r, 300));
    await tick(new Date());
    expect(row().meeting_url).toBe('https://meet.google.com/abc-defg-hij');
    expect(calls.some((c) => c.includes('/group/create/'))).toBe(true);
    expect(lead()[0]).toContain('https://meet.google.com/abc-defg-hij');
    expect(lead()[0]).toContain('Quem decide');
    expect(lead().some((m) => m.includes('chat.whatsapp.com/ABC123'))).toBe(true);
    expect(owner().join('\n')).toContain('Convite enviado');
    expect(stage()).toBe('Reunião agendada');
    const before = lead().length;
    await tick(new Date());
    expect(lead()).toHaveLength(before); // não repete
  });

  it('lembretes seguem o horário e não repetem', async () => {
    await tick(new Date(start.getTime() - 20 * 3_600_000)); // véspera ~16h? (12h - 20h = 16h do dia anterior): ainda não
    expect(lead().some((m) => m.startsWith('Boa tarde'))).toBe(false);
    await tick(new Date(start.getTime() - 18.5 * 3_600_000)); // 17h30 da véspera
    expect(lead().some((m) => m.startsWith('Boa tarde'))).toBe(true);
    await tick(new Date(start.getTime() - 3.5 * 3_600_000)); // 8h30
    await tick(new Date(start.getTime() - 3_300_000)); // 1h antes
    expect(lead().some((m) => m.includes('daqui a 1 hora'))).toBe(true);
    await tick(new Date(start.getTime() - 25 * 60_000));
    expect(owner().join('\n')).toContain('Em 30 min');
    await tick(new Date(start.getTime() - 9 * 60_000));
    expect(sent.some((m) => m.to.includes('@g.us') && m.text.includes('10 minutos'))).toBe(true);
    const count = lead().length;
    await tick(new Date(start.getTime() - 9 * 60_000));
    expect(lead()).toHaveLength(count);
  });

  it('falta: recupera em etapas, para quando responde, e a segunda falta vai para Perdido', async () => {
    const after = (min: number) => new Date(start.getTime() + min * 60_000);
    await tick(after(5));
    expect(lead().some((m) => m.includes('te esperando'))).toBe(false); // ainda dentro dos 10 min
    await tick(after(11));
    expect(lead().some((m) => m.includes('te esperando'))).toBe(true);
    await tick(after(11 + 190));
    expect(lead().some((m) => m.includes('remarcar para'))).toBe(true);
    // respondeu: encerra e avisa
    t.app.events.emit(loc, 'message.inbound', { message: { channel: 'whatsapp', direction: 'in', contact_id: contact, body: 'desculpa, esqueci', created_at: new Date().toISOString() } });
    await new Promise((r) => setTimeout(r, 200));
    expect(owner().join('\n')).toContain('respondeu depois de faltar');
    expect(t.app.db.get('SELECT done FROM funil_meetings WHERE appointment_id = ?', appt.id).done).toBe(1);

    // segunda reunião, segunda falta
    t.app.db.run(`UPDATE appointments SET status = 'noshow' WHERE id = ?`, appt.id);
    const s2 = weekday(8);
    const r2 = await t.api.post('/api/appointments', { calendar_id: cal, contact_id: contact, start: s2.toISOString() });
    const a2 = r2.data.appointment ?? r2.data;
    await new Promise((r) => setTimeout(r, 300));
    t.app.db.run(`UPDATE appointments SET status = 'noshow' WHERE id = ?`, a2.id);
    await tick(new Date(s2.getTime() + 60 * 60_000));
    expect(stage()).toBe('Perdido');
  });

  it('remarcar: avisa o lead com a mesma sala e recalcula os lembretes', async () => {
    const s1 = weekday(12);
    const r = await t.api.post('/api/appointments', { calendar_id: cal, contact_id: contact, start: s1.toISOString() });
    const a = r.data.appointment ?? r.data;
    await new Promise((r) => setTimeout(r, 300));
    await tick(new Date());
    const before = lead().length;
    const s2 = new Date(s1);
    do s2.setUTCDate(s2.getUTCDate() + 1);
    while ([0, 6].includes(s2.getUTCDay()));
    expect(s2.getTime()).toBeGreaterThan(s1.getTime());
    expect((await t.api.patch(`/api/appointments/${a.id}`, { start: s2.toISOString(), end: new Date(s2.getTime() + 45 * 60_000).toISOString() })).status).toBeLessThan(300);
    await tick(new Date());
    expect(lead().length).toBe(before + 1);
    expect(lead().at(-1)).toContain('remarquei');
    expect(lead().at(-1)).toContain('https://meet.google.com/abc-defg-hij');
    expect(t.app.db.get('SELECT start_at FROM funil_meetings WHERE appointment_id = ?', a.id).start_at).toBe(s2.toISOString());
  });

  it('quem não é do funil não recebe nada', async () => {
    const other = await t.api.post('/api/contacts', { first_name: 'Cliente', phone: '5511955554444' });
    const before = sent.length;
    const s3 = weekday(9);
    await t.api.post('/api/appointments', { calendar_id: cal, contact_id: other.data.id ?? other.data.contact.id, start: s3.toISOString() });
    await new Promise((r) => setTimeout(r, 300));
    await tick(new Date());
    expect(sent.length).toBe(before);
  });
});
