import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { classify, dueAt, STEPS } from '../server/services/folego-cadencia.js';
import { startTestApp } from './helpers.js';

/** Funil da Fôlego, fase 2: quiz → classe → cadência; resposta e mudança de etapa param as mensagens. */

const sent: { number: string; text: string }[] = [];
const fake = async (url: string, init: RequestInit = {}) => {
  const path = new URL(url).pathname;
  const json = (d: any, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } });
  if (path === '/instance/create') return json({ instance: { status: 'created' } }, 201);
  if (path.startsWith('/instance/connectionState/')) return json({ instance: { state: 'open' } });
  if (path.startsWith('/message/sendText/')) return (sent.push(JSON.parse(String(init.body))), json({ key: { id: `K${sent.length}` } }));
  return json({});
};

let t: Awaited<ReturnType<typeof startTestApp>>;
let loc = '';
const wait = () => new Promise((r) => setTimeout(r, 150));
const lead = (contactId: string) => t.app.db.get('SELECT * FROM funil_leads WHERE contact_id = ?', contactId);
const stageOf = (contactId: string) => {
  const o = t.app.db.get('SELECT * FROM opportunities WHERE contact_id = ?', contactId);
  const p = t.app.db.get('SELECT stages FROM pipelines WHERE id = ?', o.pipeline_id);
  return JSON.parse(p.stages).find((s: any) => s.id === o.stage_id).name;
};
const quiz = (over: Record<string, unknown> = {}) => t.api.post(`/api/public/folego-quiz/${loc}`, { nicho: 'serralheria', cargo: 'dono', faturamento: 2, equipe: '5a9', nome: 'Carlos Silva', whatsapp: '(11) 98888-0000', empresa: 'Silva Serralheria', ...over });

beforeAll(async () => {
  process.env.PGHL_EVOLUTION_URL = 'http://evolution.test:8080';
  process.env.PGHL_EVOLUTION_KEY = 'test-evolution-key'; // oss-check: allow (chave falsa de teste)
  t = await startTestApp();
  t.app.services.evoFetch = fake;
  await t.setup();
  loc = t.api.location;
  await t.api.post('/api/settings/evolution/numbers', { label: 'Automacao' });
  t.app.db.run(`UPDATE evo_numbers SET status = 'open'`);
});
afterAll(async () => t.close?.());

describe('regras', () => {
  it('classifica A/B/C/D', () => {
    expect(classify({ cargo: 'dono', faturamento: 60000, equipe: '5a9' }, 30000)).toBe('A');
    expect(classify({ cargo: 'socio', faturamento: 60000, equipe: '2a4' }, 30000)).toBe('B');
    expect(classify({ cargo: 'gerente', faturamento: 60000, equipe: '10' }, 30000)).toBe('C');
    expect(classify({ cargo: 'dono', faturamento: 30000, equipe: '10' }, 30000)).toBe('C');
    expect(classify({ cargo: 'funcionario', faturamento: 150000, equipe: '10' }, 30000)).toBe('D');
    expect(classify({ cargo: 'dono', faturamento: 0, equipe: '10' }, 30000)).toBe('D');
  });
  it('ligação de fim de semana vai para segunda 8h30; lead da noite começa no dia seguinte', () => {
    const tz = 'America/Sao_Paulo';
    const sunday = new Date('2026-12-20T15:00:00Z');
    expect(dueAt(STEPS[0], sunday, tz)!.toISOString()).toBe('2026-12-21T11:30:00.000Z');
    const night = new Date('2026-12-17T23:30:00Z'); // 20h30
    expect(dueAt(STEPS[0], night, tz)!.toISOString()).toBe('2026-12-18T11:30:00.000Z');
  });
});

describe('quiz e cadência', () => {
  it('desligado: a página não existe e nada entra', async () => {
    expect((await quiz()).status).toBe(404);
    expect((await t.api.raw(`/q/folego/${loc}`)).status).toBe(404);
  });

  it('ligado: cria lead com classe, funil e confirmação; repetir não reinicia', async () => {
    t.app.services.funilGate(loc);
    t.app.db.run(`UPDATE feature_flags SET stage = 'all' WHERE name = 'folego_funil'`);
    expect((await t.api.put('/api/folego-funil/settings', { cadence_on: true, notify_phone: '11 97777-0000' })).status).toBe(200);
    expect((await t.api.raw(`/q/folego/${loc}`)).status).toBe(200);
    const r = await quiz();
    expect(r.data).toEqual({ ok: true, fits: true });
    const c = t.app.db.get('SELECT * FROM contacts WHERE location_id = ?', loc);
    expect(JSON.parse(c.tags)).toEqual(expect.arrayContaining(['classe-A', 'nicho-serralheria', 'origem-quiz']));
    expect(lead(c.id).status).toBe('active');
    expect(stageOf(c.id)).toBe('Novo lead');
    expect(sent.some((m) => m.number === '5511977770000' && m.text.includes('Lead novo'))).toBe(true);
    expect(sent.some((m) => m.number === '5511988880000' && m.text.startsWith('Olá, Carlos!'))).toBe(true);
    const before = sent.length;
    await quiz();
    expect(sent.slice(before).some((m) => m.text.startsWith('Olá'))).toBe(false);
    expect(t.app.db.get('SELECT COUNT(*) AS n FROM contacts WHERE location_id = ?', loc).n).toBe(1);
  });

  it('o tick manda os passos vencidos e move o card; resposta para tudo e vai para Respondeu', async () => {
    const c = t.app.db.get('SELECT * FROM contacts WHERE location_id = ?', loc);
    const inDays = (n: number) => new Date(Date.now() + n * 86_400_000);
    await t.app.services.funilTick(inDays(1)); // aviso de ligar
    await t.app.services.funilTick(inDays(1)); // recado
    expect(sent.some((m) => m.text.startsWith('Tentei te ligar'))).toBe(true);
    expect(stageOf(c.id)).toBe('Follow 1');
    t.app.events.emit(loc, 'message.inbound', { message: { channel: 'whatsapp', direction: 'in', contact_id: c.id, body: 'oi', created_at: new Date().toISOString() } });
    await wait();
    expect(lead(c.id).kind).toBe('sumiu');
    expect(stageOf(c.id)).toBe('Respondeu');
    expect(sent.some((m) => m.text.includes('respondeu'))).toBe(true);
  });

  it('classe D não entra em cadência', async () => {
    const r = await quiz({ cargo: 'funcionario', nome: 'Joao', whatsapp: '11911112222' });
    expect(r.data).toEqual({ ok: true, fits: false });
    const c = t.app.db.get(`SELECT * FROM contacts WHERE first_name = 'Joao'`);
    expect(lead(c.id)).toBeUndefined();
  });

  it('mover o card para Reunião agendada encerra', async () => {
    await quiz({ nome: 'Ana', whatsapp: '11922223333' });
    const c = t.app.db.get(`SELECT * FROM contacts WHERE first_name = 'Ana'`);
    const o = t.app.db.get('SELECT * FROM opportunities WHERE contact_id = ?', c.id);
    const stages = JSON.parse(t.app.db.get('SELECT stages FROM pipelines WHERE id = ?', o.pipeline_id).stages);
    await t.api.patch(`/api/opportunities/${o.id}`, { stage_id: stages.find((s: any) => s.name === 'Reunião agendada').id });
    expect(lead(c.id).status).toBe('stopped');
  });
});
