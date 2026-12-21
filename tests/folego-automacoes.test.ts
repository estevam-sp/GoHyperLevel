import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';

/** Fôlego: passo "avisar equipe", número/limite nos passos de WhatsApp e parada ao mover o card. Sem a flag nada muda. */

const calls: { path: string; body: any }[] = [];
let sent = 0;
const fake = async (url: string, init: RequestInit = {}) => {
  const path = new URL(url).pathname;
  const body = init.body ? JSON.parse(String(init.body)) : undefined;
  calls.push({ path, body });
  const json = (d: any, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } });
  if (path === '/instance/create') return json({ instance: { instanceName: body.instanceName } }, 201);
  if (path.startsWith('/instance/connectionState/')) return json({ instance: { state: 'open' } });
  if (path.startsWith('/instance/connect/')) return json({ base64: 'data:image/png;base64,QR' });
  if (path.startsWith('/group/fetchAllGroups/')) return json([{ id: '999@g.us', subject: 'COMERCIAL FOLEGO' }]);
  if (path.startsWith('/message/sendText/')) return json({ key: { id: `OUT${++sent}`, fromMe: true }, status: 'PENDING' }, 201);
  return json({ message: 'unknown' }, 404);
};

let t: Awaited<ReturnType<typeof startTestApp>>;
let loc = '';
const numbers: any[] = [];
const wait = (ms = 150) => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => {
  process.env.PGHL_EVOLUTION_URL = 'http://evolution.test';
  process.env.PGHL_EVOLUTION_KEY = 'test-key'; // oss-check: allow (chave falsa de teste)
  process.env.PGHL_EVOLUTION_WEBHOOK_BASE = 'http://gohigh:4700';
  t = await startTestApp();
  t.app.services.evoFetch = fake;
  await t.setup();
  loc = t.api.location;
  for (const label of ['teste', 'SDR FOLEGO']) {
    expect((await t.api.post('/api/settings/evolution/numbers', { label })).status).toBe(200);
  }
  t.app.db.run(`UPDATE evo_numbers SET status = 'open'`);
  numbers.push(...t.app.db.all(`SELECT * FROM evo_numbers ORDER BY created_at, rowid`));
});
afterAll(async () => {
  delete process.env.PGHL_EVOLUTION_URL;
  delete process.env.PGHL_EVOLUTION_KEY;
  delete process.env.PGHL_EVOLUTION_WEBHOOK_BASE;
  await t?.close();
});

const workflow = async (steps: any[], settings: any = {}) => {
  const w = (await t.api.post('/api/workflows', { name: `w${Math.random()}` })).data;
  const r = await t.api.patch(`/api/workflows/${w.id}`, { steps, settings, status: 'active' });
  expect(r.status).toBe(200);
  return w.id as string;
};
const enroll = async (wid: string, contactId: string) => {
  const r = await t.api.post(`/api/workflows/${wid}/enroll`, { contact_ids: [contactId] });
  expect(r.status).toBe(200);
  await wait();
  return t.app.db.get('SELECT * FROM workflow_runs WHERE workflow_id = ? AND contact_id = ?', wid, contactId)!;
};
const texts = () => calls.filter((c) => c.path.startsWith('/message/sendText/'));
const contact = async (name: string, phone: string) => (await t.api.post('/api/contacts', { first_name: name, phone, company: 'Metalúrgica X' })).data;

describe('sem a flag', () => {
  it('passo de equipe não aparece nem envia; WhatsApp usa o número de sempre', async () => {
    const cat = await t.api.get('/api/workflow-catalog');
    expect(cat.data.actions.some((a: any) => a.type === 'folego_team_notify')).toBe(false);
    const c = await contact('Ana', '+5511911112222');
    calls.length = 0;
    await enroll(await workflow([{ type: 'folego_team_notify', to: 'COMERCIAL FOLEGO', message: 'oi' }]), c.id);
    expect(texts()).toHaveLength(0);
    await enroll(await workflow([{ type: 'whatsapp_send', mode: 'text', body: 'olá' }]), c.id);
    expect(texts()[0].path.endsWith(numbers[0].instance)).toBe(true);
  });
});

describe('com a flag', () => {
  let c: any;
  beforeAll(async () => {
    t.app.services.funilGate(loc);
    t.app.db.run(`UPDATE feature_flags SET stage = 'all' WHERE name = 'folego_funil'`);
    c = await contact('Bruno', '+5511933334444');
  });

  it('avisa o grupo pelo número escolhido, sem criar contato nem conversa', async () => {
    const count = () => [t.app.db.get('SELECT COUNT(*) AS n FROM contacts')!.n, t.app.db.get('SELECT COUNT(*) AS n FROM messages')!.n];
    const before = count();
    calls.length = 0;
    const run = await enroll(await workflow([{ type: 'folego_team_notify', from_label: 'sdr folego', to: 'Comercial Folego', message: '{{contact.first_name}} ({{contact.company}}) {{reuniao.quando}}' }]), c.id);
    expect(run.status).toBe('completed');
    expect(texts()[0].path.endsWith(numbers[1].instance)).toBe(true);
    expect(texts()[0].body).toMatchObject({ number: '999@g.us', text: 'Bruno (Metalúrgica X) sem reunião marcada' });
    expect(count()).toEqual(before);
  });

  it('aviso para número: o eco do envio não vira contato', async () => {
    calls.length = 0;
    await enroll(await workflow([{ type: 'folego_team_notify', from_label: 'SDR FOLEGO', to: '(11) 97777-6666', message: 'Aviso interno' }]), c.id);
    expect(texts()[0].body.number).toBe('5511977776666');
    const n = numbers[1];
    const before = t.app.db.get('SELECT COUNT(*) AS n FROM contacts')!.n;
    const r = await t.api.raw(`/hooks/evolution/${n.id}/${n.secret}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ event: 'messages.upsert', instance: n.instance, data: { key: { remoteJid: '551177776666@s.whatsapp.net', fromMe: true, id: 'ECO1' }, message: { conversation: 'Aviso interno' } } }),
    });
    expect(r.status).toBe(200);
    await wait();
    expect(t.app.db.get('SELECT COUNT(*) AS n FROM contacts')!.n).toBe(before);
  });

  it('passo de texto usa o número das automações', async () => {
    expect((await t.api.put('/api/folego-funil/settings', { auto_number_id: numbers[1].id })).status).toBe(200);
    calls.length = 0;
    await enroll(await workflow([{ type: 'whatsapp_send', mode: 'text', body: 'olá' }]), c.id);
    expect(texts()[0].path.endsWith(numbers[1].instance)).toBe(true);
  });

  it('fora da janela o passo espera e não perde a mensagem', async () => {
    const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: t.app.location(loc)!.timezone }).format(new Date()));
    const closed = hour === 0 ? { start_hour: 1, end_hour: 2 } : { start_hour: 0, end_hour: 1 };
    expect((await t.api.put('/api/folego-funil/settings', { limit_on: true, ...closed })).status).toBe(200);
    calls.length = 0;
    const run = await enroll(await workflow([{ type: 'whatsapp_send', mode: 'text', body: 'depois' }]), c.id);
    expect(texts()).toHaveLength(0);
    expect(run.status).toBe('waiting');
    expect((await t.api.put('/api/folego-funil/settings', { limit_on: false, start_hour: 8, end_hour: 20 })).status).toBe(200);
  });

  it('opção da automação: para quando o card chega em Respondeu ou depois', async () => {
    await t.api.put('/api/folego-funil/settings', { cadence_on: true });
    await t.api.put('/api/folego-funil/settings', { cadence_on: false });
    const pipe = (await t.api.get('/api/pipelines')).data.find((p: any) => p.stages.some((s: any) => s.name === 'Respondeu'));
    const stage = (name: string) => pipe.stages.find((s: any) => s.name === name).id;
    const d = await contact('Caio', '+5511955556666');
    const opp = (await t.api.post('/api/opportunities', { pipeline_id: pipe.id, contact_id: d.id })).data;
    const steps = [{ type: 'wait', amount: 2, unit: 'days' }, { type: 'whatsapp_send', mode: 'text', body: 'follow' }];
    const on = await workflow(steps, { folego_stop_on_reply: true });
    const off = await workflow(steps);
    await enroll(on, d.id);
    await enroll(off, d.id);
    const status = (wid: string) => t.app.db.get('SELECT status FROM workflow_runs WHERE workflow_id = ? AND contact_id = ?', wid, d.id)!.status;
    await t.api.patch(`/api/opportunities/${opp.id}`, { stage_id: stage('Follow 2') });
    await wait();
    expect(status(on)).toBe('waiting');
    await t.api.patch(`/api/opportunities/${opp.id}`, { stage_id: stage('Proposta') });
    await wait();
    expect(status(on)).toBe('stopped');
    expect(status(off)).toBe('waiting');
  });
});
