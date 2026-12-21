import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';

/** SDR configurável pela tela: independe da cadência, envia prova uma vez, divide em duas mensagens e simula sem WhatsApp. */

const sent: { path: string; body: any }[] = [];
const prompts: string[] = [];
let reply = 'Entendi.';
let proof = '';
let webhook = '';
let n = 0;
const fake = async (url: string, init: RequestInit = {}) => {
  const path = new URL(url).pathname;
  const body = init.body ? JSON.parse(String(init.body)) : undefined;
  const json = (d: any, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } });
  if (path === '/instance/create') return ((webhook = body.webhook.url), json({ instance: { status: 'created' } }, 201));
  if (path.startsWith('/message/')) {
    sent.push({ path, body });
    return json({ key: { id: `OUT${++n}` } });
  }
  return json({});
};

let t: Awaited<ReturnType<typeof startTestApp>>;
let loc = '';
let hook = '';
let contactId = '';
const wait = () => new Promise((r) => setTimeout(r, 400));
const inbound = async (text: string) => {
  const body = { event: 'messages.upsert', data: { key: { remoteJid: '5511988887777@s.whatsapp.net', fromMe: false, id: `IN${++n}` }, pushName: 'Ana', message: { conversation: text }, messageTimestamp: Math.floor(Date.now() / 1000) + 1 } };
  await t.api.raw(hook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  await wait();
};
const kinds = () => sent.map((m) => m.path.split('/')[2]);

beforeAll(async () => {
  process.env.PGHL_EVOLUTION_URL = 'http://evolution.test';
  process.env.PGHL_EVOLUTION_KEY = 'test-key'; // oss-check: allow (chave falsa de teste)
  process.env.PGHL_EVOLUTION_WEBHOOK_BASE = 'http://gohigh:4700';
  process.env.PGHL_WA_AI_DELAY_MS = '1';
  t = await startTestApp();
  t.app.services.evoFetch = fake;
  await t.setup();
  loc = t.api.location;
  await t.api.post('/api/settings/evolution/numbers', { label: 'SDR' });
  hook = new URL(webhook).pathname;
  t.app.db.run(`UPDATE evo_numbers SET status = 'open'`);
  t.app.services.aiReady = () => null;
  t.app.services.aiRun = async (input: any) => {
    prompts.push(input.user);
    return { text: JSON.stringify({ reply, proof, confidence: 0.9, handoff: false, handoff_reason: '', lead: { first_name: '', last_name: '', email: '', phone: '' }, buying_intent: false, intent_summary: '', book: { date: '', time: '' } }) };
  };
});
afterAll(async () => {
  for (const k of ['PGHL_WA_AI_DELAY_MS', 'PGHL_EVOLUTION_URL', 'PGHL_EVOLUTION_KEY', 'PGHL_EVOLUTION_WEBHOOK_BASE']) delete process.env[k];
  await t.close();
});

describe('tela do SDR', () => {
  it('não existe na subconta sem a flag', async () => {
    expect((await t.api.get('/api/folego-funil/sdr')).status).toBe(404);
    expect((await t.api.put('/api/folego-funil/sdr', { sdr_on: true })).status).toBe(404);
    expect((await t.api.post('/api/folego-funil/sdr/test', { messages: [] })).status).toBe(404);
  });

  it('salva a configuração e liga o SDR com a cadência desligada', async () => {
    t.app.services.funilGate(loc);
    t.app.db.run(`UPDATE feature_flags SET stage = 'all' WHERE name = 'folego_funil'`);
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    const lib = await t.api.post('/api/settings/evolution/library', { label: 'print-189', data: png, name: 'p.png' });
    expect(lib.status).toBeLessThan(300);
    const info = (await t.api.get('/api/folego-funil/sdr')).data;
    expect(info.config.banned).toContain('especialista');
    expect(info.config.proofs).toHaveLength(1);
    const r = await t.api.put('/api/folego-funil/sdr', { sdr_on: true, atendente: 'Bia', config: { ...info.config, instructions: 'Fale como a Bia.', questions: ['Qual é a cidade'] } });
    expect(r.status).toBe(200);
    expect(r.data.config.questions).toEqual(['Qual é a cidade']);
    expect((await t.api.get('/api/folego-funil')).data.settings.cadence_on).toBe(false);
  });

  it('passo "ligar IA" liga; responde em duas mensagens com "digitando" e a prova só uma vez', async () => {
    contactId = (await t.api.post('/api/contacts', { first_name: 'Ana', phone: '+5511988887777', company: 'Serralheria Sol' })).data.id;
    const w = (await t.api.post('/api/workflows', { name: 'ligar' })).data;
    await t.api.patch(`/api/workflows/${w.id}`, { status: 'active', steps: [{ type: 'folego_ai_on', mode: 'on' }] });
    expect((await t.api.post(`/api/workflows/${w.id}/enroll`, { contact_ids: [contactId] })).data.enrolled).toBe(1);
    await new Promise((r) => setTimeout(r, 50));
    reply = 'Entendo.\n\nQuanto vale um cliente novo pra você?';
    proof = 'print-189';
    await inbound('tá caro');
    expect(prompts.at(-1)).toContain('Fale como a Bia.');
    expect(prompts.at(-1)).toContain('Empresa: Serralheria Sol');
    expect(kinds()).toEqual(['sendText', 'sendMedia', 'sendText']);
    expect(sent[0].body.delay).toBeGreaterThan(0);
    sent.length = 0;
    reply = 'Certo.';
    await inbound('hum');
    expect(kinds()).toEqual(['sendText']);
  });

  it('simulação não envia WhatsApp e não responde "é robô?"', async () => {
    sent.length = 0;
    const messages = t.app.db.get('SELECT COUNT(*) AS n FROM messages')!.n;
    reply = 'De que cidade vocês são?';
    proof = '';
    const ok = await t.api.post('/api/folego-funil/sdr/test', { messages: [{ from: 'lead', text: 'oi' }] });
    expect(ok.data.reply).toBe('De que cidade vocês são?');
    const robot = await t.api.post('/api/folego-funil/sdr/test', { messages: [{ from: 'lead', text: 'você é um robô?' }] });
    expect(robot.data).toMatchObject({ reply: '', handoff: true });
    expect(sent).toHaveLength(0);
    expect(t.app.db.get('SELECT COUNT(*) AS n FROM messages')!.n).toBe(messages);
  });
});
