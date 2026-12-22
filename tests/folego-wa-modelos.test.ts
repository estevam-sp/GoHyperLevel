// Fork Fôlego: criação de modelos do WhatsApp oficial pelo CRM – só na subconta com a flag.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';

let t: Awaited<ReturnType<typeof startTestApp>>;
const calls: { method: string; url: string; body: any }[] = [];
let on = true;
const json = (o: unknown) => new Response(JSON.stringify(o), { headers: { 'content-type': 'application/json' } });

beforeAll(async () => {
  t = await startTestApp();
  t.app.services.metaFetch = async (url: string, init?: RequestInit) => {
    calls.push({ method: init?.method ?? 'GET', url, body: init?.body ? JSON.parse(String(init.body)) : null });
    if (init?.method === 'POST') return json({ id: '1', status: 'PENDING' });
    return json({ data: [{ name: 'recusado', language: 'pt_BR', status: 'REJECTED', category: 'UTILITY', rejected_reason: 'INVALID_FORMAT', components: [{ type: 'BODY', text: 'Oi' }] }] });
  };
  await t.setup();
  t.app.services.folegoOn = () => on;
  await t.api.put('/api/settings/meta', { wa_phone_number_id: '777', wa_business_account_id: '888', wa_token: 'EAAFakeTokenModelos1234567890abcdefghij' }); // oss-check: allow (token falso de teste)
});
afterAll(() => t.close());

const criar = (extra: Record<string, unknown> = {}) => t.api.post('/api/settings/meta/templates', { name: 'confirmacao', category: 'UTILITY', language: 'pt_BR', body: 'Olá {{1}}, até já!', examples: ['Maria'], ...extra });

describe('modelos do WhatsApp pelo CRM', () => {
  it('lista todas as situações com o motivo da recusa', async () => {
    const r = await t.api.get('/api/settings/meta/templates');
    expect(r.data.templates[0]).toMatchObject({ name: 'recusado', status: 'REJECTED', rejected_reason: 'INVALID_FORMAT' });
  });

  it('envia o modelo à Meta com os exemplos', async () => {
    calls.length = 0;
    expect((await criar()).data).toEqual({ ok: true, status: 'PENDING' });
    expect(calls[0].url).toContain('/888/message_templates');
    expect(calls[0].body).toMatchObject({ name: 'confirmacao', components: [{ type: 'BODY', text: 'Olá {{1}}, até já!', example: { body_text: [['Maria']] } }] });
  });

  it('recusa antes de chamar a Meta: nome, campo na ponta, fora de ordem, sem exemplo', async () => {
    calls.length = 0;
    for (const extra of [{ name: 'Com Espaço' }, { body: '{{1}} oi' }, { body: 'oi {{2}} tchau' }, { examples: [] }]) expect((await criar(extra)).status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it('subconta sem a flag não vê nem cria', async () => {
    on = false;
    calls.length = 0;
    expect((await t.api.get('/api/settings/meta/templates')).data).toEqual({ enabled: false, templates: [] });
    expect((await criar()).status).toBe(404);
    expect(calls).toHaveLength(0);
    on = true;
  });
});
