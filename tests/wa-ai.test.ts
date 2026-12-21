import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';

/** Botão "IA" na conversa do WhatsApp: desligado por padrão, responde quando ligado, para quando o time responde ou pedem um humano. */

const sent: string[] = [];
const prompts: string[] = [];
let state = 'close';
let webhook = '';
let n = 0;
const fake = async (url: string, init: RequestInit = {}) => {
  const path = new URL(url).pathname;
  const json = (d: any, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } });
  if (path === '/instance/create') return ((webhook = JSON.parse(String(init.body)).webhook.url), json({ instance: { status: 'created' } }, 201));
  if (path.startsWith('/instance/connectionState/')) return json({ instance: { state } });
  if (path.startsWith('/message/sendText/')) return (sent.push(JSON.parse(String(init.body)).text), json({ key: { id: `OUT${++n}` } }));
  if (path.startsWith('/chat/getBase64FromMediaMessage/')) return json({ base64: Buffer.from('OggS-falso').toString('base64'), mimetype: 'audio/ogg' });
  return json({});
};

let t: Awaited<ReturnType<typeof startTestApp>>;
let hookUrl = '';
const wait = () => new Promise((r) => setTimeout(r, 250));
const inbound = async (text: string) => {
  const body = { event: 'messages.upsert', data: { key: { remoteJid: '5511999990000@s.whatsapp.net', fromMe: false, id: `IN${++n}` }, pushName: 'Carlos', message: { conversation: text }, messageTimestamp: Math.floor(Date.now() / 1000) } };
  await t.api.raw(hookUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  await wait();
};

beforeAll(async () => {
  process.env.PGHL_EVOLUTION_URL = 'http://evolution.test:8080';
  process.env.PGHL_EVOLUTION_KEY = 'test-evolution-key'; // oss-check: allow (chave falsa de teste)
  process.env.PGHL_WA_AI_DELAY_MS = '0';
  t = await startTestApp();
  t.app.services.evoFetch = fake;
  await t.setup();
  process.env.PGHL_EVOLUTION_WEBHOOK_BASE = 'http://gohigh:4700';
  expect((await t.api.post('/api/settings/evolution/numbers', { label: 'SDR' })).status).toBe(200);
  hookUrl = new URL(webhook).pathname;
  state = 'open';
  await t.api.raw(hookUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ event: 'connection.update', data: { state: 'open' } }) });
  // IA simulada: o que importa aqui é quando ela é chamada e o que é enviado.
  t.app.services.aiReady = () => null;
  t.app.services.aiRun = async (input: any) => {
    prompts.push(input.user);
    return { text: JSON.stringify({ reply: 'Oi! Qual serviço você procura?', confidence: 0.9, handoff: false, handoff_reason: '', lead: { first_name: '', last_name: '', email: '', phone: '' }, buying_intent: false, intent_summary: '' }) };
  };
});
afterAll(async () => {
  delete process.env.PGHL_WA_AI_DELAY_MS;
  delete process.env.PGHL_EVOLUTION_URL;
  delete process.env.PGHL_EVOLUTION_KEY;
  delete process.env.PGHL_EVOLUTION_WEBHOOK_BASE;
  await t.close();
});

describe('IA no WhatsApp', () => {
  let conv = '';
  it('fica desligada por padrão', async () => {
    await inbound('oi');
    conv = t.app.db.get('SELECT id FROM conversations LIMIT 1')!.id;
    expect((await t.api.get(`/api/wa-ai/${conv}`)).data.active).toBe(false);
    expect(sent).toEqual([]);
  });
  it('responde quando ligada e para quando o time responde', async () => {
    expect((await t.api.put(`/api/wa-ai/${conv}`, { active: true })).data.active).toBe(true);
    await wait();
    await inbound('quero um orçamento');
    expect(sent).toEqual(['Oi! Qual serviço você procura?']);
    const contact = t.app.db.get('SELECT contact_id FROM conversations WHERE id = ?', conv)!.contact_id;
    await t.api.post('/api/messages', { contact_id: contact, channel: 'whatsapp', body: 'Aqui é o Estevam' });
    await inbound('beleza');
    expect(sent).toHaveLength(2);
    expect((await t.api.get(`/api/wa-ai/${conv}`)).data).toMatchObject({ active: false, reason: 'Alguém do time respondeu' });
  });
  it('passa para o time quando pedem um humano, sem enviar nada', async () => {
    await t.api.put(`/api/wa-ai/${conv}`, { active: true });
    await wait();
    const before = sent.length;
    await inbound('quero falar com um atendente');
    expect(sent).toHaveLength(before);
    expect((await t.api.get(`/api/wa-ai/${conv}`)).data.active).toBe(false);
  });

  it('ouve o áudio e, se não conseguir, passa para o time', async () => {
    const audio = async () => {
      const body = { event: 'messages.upsert', data: { key: { remoteJid: '5511999990000@s.whatsapp.net', fromMe: false, id: `IN${++n}` }, pushName: 'Carlos', message: { audioMessage: { mimetype: 'audio/ogg' } }, messageTimestamp: Math.floor(Date.now() / 1000) } };
      await t.api.raw(hookUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      await wait();
    };
    t.app.services.waTranscribe = async () => 'tenho uma serralheria em Campinas';
    await t.api.put(`/api/wa-ai/${conv}`, { active: true });
    await wait();
    const before = sent.length;
    await audio();
    expect(sent.length).toBe(before + 1);
    expect(prompts.at(-1)).toContain('tenho uma serralheria em Campinas');
    t.app.services.waTranscribe = async () => {
      throw new Error('sem conexão de transcrição');
    };
    await audio();
    expect(sent.length).toBe(before + 1);
    const state = (await t.api.get(`/api/wa-ai/${conv}`)).data;
    expect(state.active).toBe(false);
    expect(state.reason).toContain('áudio');
  });

  it('funil (flag) sem SDR: mensagem de automação não desliga a IA; manual desliga', async () => {
    const enabled = t.app.services.flags.enabled.bind(t.app.services.flags);
    t.app.services.flags.enabled = (name: string, ctx: any) => (name === 'folego_funil' ? true : enabled(name, ctx));
    const contact = t.app.db.get('SELECT contact_id FROM conversations WHERE id = ?', conv)!.contact_id;
    const loc = t.api.location;
    await t.api.put(`/api/wa-ai/${conv}`, { active: true });
    await wait();
    await t.app.services.waOverride(loc, { contactId: contact, channel: 'whatsapp', body: 'Mensagem da automação', source: 'Workflow' });
    const before = sent.length;
    await inbound('ok, me conta mais');
    expect(sent.length).toBe(before + 1);
    expect((await t.api.get(`/api/wa-ai/${conv}`)).data.active).toBe(true);
    await t.api.post('/api/messages', { contact_id: contact, channel: 'whatsapp', body: 'Agora sou eu' });
    await inbound('certo');
    expect((await t.api.get(`/api/wa-ai/${conv}`)).data.active).toBe(false);
    t.app.services.flags.enabled = enabled;
  });
});
