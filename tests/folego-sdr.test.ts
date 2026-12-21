import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';
import { ROBOT } from '../server/services/folego-sdr.js';

/** Fase 3: SDR que marca reunião, não se passa por humano e avisa o dono. Só com a flag "folego_funil". */

const sent: { to: string; text: string }[] = [];
const prompts: string[] = [];
let webhook = '';
let hookUrl = '';
let book = { date: '', time: '' };
let n = 0;
const fake = async (url: string, init: RequestInit = {}) => {
  const path = new URL(url).pathname;
  const json = (d: any, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } });
  if (path === '/instance/create') return ((webhook = JSON.parse(String(init.body)).webhook.url), json({ instance: { status: 'created' } }, 201));
  if (path.startsWith('/message/sendText/')) {
    const b = JSON.parse(String(init.body));
    sent.push({ to: String(b.number), text: b.text });
    return json({ key: { id: `OUT${++n}` } });
  }
  return json({});
};

let t: Awaited<ReturnType<typeof startTestApp>>;
let loc = '';
let oppStage: () => string;
const wait = () => new Promise((r) => setTimeout(r, 300));
const inbound = async (text: string) => {
  const body = { event: 'messages.upsert', data: { key: { remoteJid: '5511988887777@s.whatsapp.net', fromMe: false, id: `IN${++n}` }, pushName: 'Ana', message: { conversation: text }, messageTimestamp: Math.floor(Date.now() / 1000) + 1 } };
  await t.api.raw(hookUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  await wait();
};
const toLead = () => sent.filter((m) => m.to.includes('5511988887777')).map((m) => m.text);
const toOwner = () => sent.filter((m) => m.to.includes('5511900001111')).map((m) => m.text);

beforeAll(async () => {
  process.env.PGHL_EVOLUTION_URL = 'http://evolution.test:8080';
  process.env.PGHL_EVOLUTION_KEY = 'test-evolution-key'; // oss-check: allow (chave falsa de teste)
  process.env.PGHL_WA_AI_DELAY_MS = '0';
  t = await startTestApp();
  t.app.services.evoFetch = fake;
  await t.setup();
  loc = t.api.location;
  process.env.PGHL_EVOLUTION_WEBHOOK_BASE = 'http://gohigh:4700';
  await t.api.post('/api/settings/evolution/numbers', { label: 'SDR' });
  hookUrl = new URL(webhook).pathname;
  await t.api.raw(hookUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ event: 'connection.update', data: { state: 'open' } }) });
  t.app.services.aiReady = () => null;
  t.app.services.aiRun = async (input: any) => {
    prompts.push(input.user);
    return { text: JSON.stringify({ reply: 'Pode ser.', confidence: 0.9, handoff: false, handoff_reason: '', lead: { first_name: '', last_name: '', email: '', phone: '' }, buying_intent: false, intent_summary: '', book }) };
  };
  const enabled = t.app.services.flags.enabled.bind(t.app.services.flags);
  t.app.services.flags.enabled = (name: string, ctx: any) => (name === 'folego_funil' ? true : enabled(name, ctx));
  const cal = await t.api.post('/api/calendars', { name: 'Reunião Fôlego', duration: 30 });
  expect(cal.status).toBeLessThan(300);
  const res = await t.api.put('/api/folego-funil/settings', { cadence_on: true, sdr_on: true, notify_phone: '11900001111', calendar_id: cal.data.id ?? cal.data.calendar?.id });
  expect(res.status).toBe(200);
  oppStage = () => {
    const o = t.app.db.get('SELECT * FROM opportunities WHERE location_id = ?', loc)!;
    const p = t.app.db.get('SELECT stages FROM pipelines WHERE id = ?', o.pipeline_id)!;
    return JSON.parse(p.stages).find((s: any) => s.id === o.stage_id).name;
  };
});
afterAll(async () => {
  delete process.env.PGHL_WA_AI_DELAY_MS;
  delete process.env.PGHL_EVOLUTION_URL;
  delete process.env.PGHL_EVOLUTION_KEY;
  delete process.env.PGHL_EVOLUTION_WEBHOOK_BASE;
  await t.close();
});

describe('SDR do funil', () => {
  let contactId = '';
  it('classe C: a IA puxa a conversa, sem aviso de ligação', async () => {
    const c = await t.api.post('/api/contacts', { first_name: 'Ana', phone: '5511988887777', tags: ['classe-C'] });
    contactId = c.data.id ?? c.data.contact.id;
    await t.app.services.funilStart(loc, contactId, { classe: 'C' });
    await t.app.services.funilTick(new Date(Date.now() + 40 * 60_000));
    expect(toLead()).toHaveLength(2);
    expect(toLead()[1]).toContain('o que você está procurando resolver');
    expect(toOwner().join('\n')).toContain('A IA conversa primeiro');
    expect(toOwner().join('\n')).not.toContain('Ligar agora');
  });

  it('oferece horários livres e marca quando a pessoa aceita', async () => {
    await inbound('fabricamos portões em Campinas');
    expect(prompts.at(-1)).toContain('Horários livres');
    expect(toLead().at(-1)).toBe('Pode ser.');
    const [, date, time] = prompts.at(-1)!.match(/\(date (\d{4}-\d\d-\d\d)\): (\d\d:\d\d)/)!;
    book = { date, time };
    await inbound('pode ser esse primeiro');
    book = { date: '', time: '' };
    expect(toLead().at(-1)).toContain('Ficou marcada');
    expect(t.app.db.get('SELECT COUNT(*) n FROM appointments WHERE contact_id = ?', contactId)!.n).toBe(1);
    expect(oppStage()).toBe('Reunião agendada');
    expect(toOwner().join('\n')).toContain('Reunião marcada');
    await inbound('obrigada');
    expect(prompts.at(-1)).toContain('JÁ TEM conversa marcada');
  });

  it('pergunta de robô: não responde e passa a conversa', async () => {
    const count = toLead().length;
    await inbound('você é um robô?');
    expect(toLead()).toHaveLength(count);
    expect(toOwner().at(-1)).toContain('robô');
    const before = toLead().length;
    await inbound('ah tá');
    expect(toLead()).toHaveLength(before);
  });

  it('não confunde frases comuns com pergunta de robô', () => {
    for (const s of ['é uma empresa de portões', 'você é de onde?', 'a máquina de solda quebrou', 'sou o dono']) expect(ROBOT.test(s), s).toBe(false);
    for (const s of ['vc é um robô?', 'isso é bot?', 'você é uma pessoa de verdade?', 'é uma IA?']) expect(ROBOT.test(s), s).toBe(true);
  });

  it('textos são da subconta: padrão neutro, editável, e o robô continua honesto', async () => {
    const info = (await t.api.get('/api/folego-funil')).data;
    expect(JSON.stringify(info.defaults)).not.toMatch(/Estevam|Mariana|Suprindo|189/);
    expect((await t.api.put('/api/folego-funil/settings', { texts: { robot: 'Sou o João, gente de verdade.' } })).status).toBe(400);
    const saved = await t.api.put('/api/folego-funil/settings', { atendente: 'Bia', texts: { ...info.defaults.texts, confirmation: 'Oi {nome}, aqui é {atendente}.' } });
    expect(saved.data.settings.texts).toEqual({ confirmation: 'Oi {nome}, aqui é {atendente}.' });
    const c = await t.api.post('/api/contacts', { first_name: 'Rui', phone: '5511977776666' });
    await t.app.services.funilStart(loc, c.data.id ?? c.data.contact.id);
    expect(sent.some((m) => m.text === 'Oi Rui, aqui é Bia.')).toBe(true);
  });
});
