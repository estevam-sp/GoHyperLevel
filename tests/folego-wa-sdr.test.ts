import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';

/** SDR de IA: a ação wa_ai_message escreve e envia, liga a IA da conversa e para quando o lead responde. */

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
    return { text: '"Oi! Vi que você pediu orçamento, ainda faz sentido?"' };
  };
});
afterAll(async () => {
  delete process.env.PGHL_WA_AI_DELAY_MS;
  delete process.env.PGHL_EVOLUTION_URL;
  delete process.env.PGHL_EVOLUTION_KEY;
  delete process.env.PGHL_EVOLUTION_WEBHOOK_BASE;
  await t.close();
});

describe('SDR de IA no WhatsApp', () => {
  const act = (contact: any, step: any, created_at: string) => (t.app.services.workflowActions as any).wa_ai_message({ location_id: contact.location_id, contact_id: contact.id, created_at }, step, {}, {});
  let contact: any;
  it('a ação e as receitas estão registradas', async () => {
    expect((t.app.services.workflowActionMeta as any).wa_ai_message.label).toContain('WhatsApp');
    expect(Object.keys(t.app.services.workflowRecipes as any)).toEqual(expect.arrayContaining(['sdr_followup', 'sdr_reativacao']));
  });
  it('escreve com a IA, envia, liga a IA da conversa e não repete as aspas', async () => {
    await inbound('oi');
    contact = t.app.db.get('SELECT * FROM contacts LIMIT 1')!;
    t.app.db.run('DELETE FROM messages');
    const start = new Date().toISOString();
    expect(await act(contact, { goal: 'retomar orçamento' }, start)).toContain('Enviado (tentativa 1)');
    expect(sent).toEqual(['Oi! Vi que você pediu orçamento, ainda faz sentido?']);
    expect(prompts.at(-1)).toContain('retomar orçamento');
    const conv = t.app.db.get('SELECT id FROM conversations WHERE contact_id = ?', contact.id)!.id;
    expect((await t.api.get(`/api/wa-ai/${conv}`)).data.active).toBe(true);
    await wait();
    expect(await act(contact, { goal: 'segundo toque' }, start)).toContain('tentativa 2');
  });
  it('não envia se o lead já respondeu e marca a tag', async () => {
    const start = new Date(Date.now() - 1000).toISOString();
    await inbound('quero sim');
    const before = sent.length;
    expect(await act(contact, { goal: 'follow-up' }, start)).toMatchObject({ end: true });
    expect(sent).toHaveLength(before);
    expect(String(t.app.db.get('SELECT tags FROM contacts WHERE id = ?', contact.id)!.tags)).toContain('sdr-respondeu');
  });
  it('recusa sem objetivo e em Não perturbe', async () => {
    await expect(act(contact, { goal: '' }, new Date().toISOString())).rejects.toThrow('objetivo');
    t.app.db.run('UPDATE contacts SET dnd = 1 WHERE id = ?', contact.id);
    await expect(act(contact, { goal: 'x' }, new Date(Date.now() + 5000).toISOString())).rejects.toThrow('Não perturbe');
  });
});
