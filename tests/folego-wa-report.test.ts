// Fork Fôlego: relatório de campanhas por WhatsApp.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { formatReport, nextAt, periodOf, recipientOf, unknownVariables } from '../server/modules/folego-wa-report.js';
import { startTestApp } from './helpers.js';

let t: Awaited<ReturnType<typeof startTestApp>>;
const sent: { number: string; text: string }[] = [];

beforeAll(async () => {
  t = await startTestApp();
  await t.setup();
});
afterAll(() => t?.close());

describe('contas', () => {
  it('período, próximo envio e destino', () => {
    expect(periodOf('7d', '2026-12-11')).toEqual({ from: '2026-12-04', to: '2026-12-10' });
    expect(periodOf('last_month', '2026-12-11')).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    // sexta 11/12 12:00Z = 09:00 em São Paulo: o próximo "segunda 09:00" é 14/12
    expect(nextAt({ frequency: 'weekly', weekday: 1, day: 1, time: '09:00' }, 'America/Sao_Paulo', new Date('2026-12-11T12:00:00Z'))).toBe('2026-12-14T12:00:00.000Z');
    expect(recipientOf('11 98929-4147')).toBe('5511989294147');
    expect(recipientOf('120363012345678901@g.us')).toBe('120363012345678901@g.us');
    expect(() => recipientOf('abc')).toThrow();
  });
  it('preenche o modelo com as variáveis', () => {
    const n = { spend_cents: 10000, impressions: 1000, clicks: 10, conversations: 5, leads: 4, sales: 0, revenue_cents: 0 };
    const text = formatReport({ title: 'Semana', intro: '', template: '{{conta}}: {{ CPL }} / {{impressões}}\n{{campanhas}}', account: 'Uchaki', from: '2026-12-04', to: '2026-12-10', currency: 'BRL', metrics: ['spend'], total: n, campaigns: [{ ...n, name: 'C1' }] });
    expect(text).toMatch(/^Uchaki: R\$\s25,00 \/ 1\.000\n📌 \*C1\*/);
    expect(unknownVariables('{{cpl}} {{xyz}}')).toEqual(['{{xyz}}']);
  });
  it('escreve só os dados marcados', () => {
    const n = { spend_cents: 10000, impressions: 1000, clicks: 10, conversations: 5, leads: 4, sales: 0, revenue_cents: 0 };
    const text = formatReport({ title: 'Semana', intro: '', from: '2026-12-04', to: '2026-12-10', currency: 'BRL', metrics: ['spend', 'cpl'], total: n, campaigns: [] });
    expect(text).toMatch(/Investimento: \*R\$\s100,00\*/);
    expect(text).toMatch(/CPL\): \*R\$\s25,00\*/);
    expect(text).not.toContain('Cliques');
  });
});

describe('agendamento', () => {
  it('cria, mostra a prévia, envia no horário e não repete', async () => {
    const loc = t.app.db.get('SELECT id FROM locations LIMIT 1')!.id;
    t.app.db.insert('evo_numbers', { id: 'n1', location_id: loc, label: 'Agência', instance: 'hl-n1', secret: 's', status: 'open', created_at: new Date().toISOString() });
    t.app.services.evoSend = async (_n: string, number: string, text: string) => void sent.push({ number, text });
    t.app.services.adsSync = async () => {};
    t.app.services.adsReport = () => ({ rows: [{ platform: 'google', campaign_id: '1', campaign_name: 'Leads', spend_cents: 5000, impressions: 100, clicks: 3, crm_leads: 0, platform_leads: 2, deals_won: 0, revenue_cents: 0, currency: 'BRL' }] });
    const body = { number_id: 'n1', recipients: '11 98929-4147', metrics: ['spend', 'leads'], time: '09:00', by_campaign: true };
    expect((await t.api.post('/api/settings/wa-reports/preview', body)).data.text).toContain('Leads: *2*');
    const r = (await t.api.post('/api/settings/wa-reports', body)).data;
    expect(r.recipients).toEqual(['5511989294147']);
    t.app.db.run("UPDATE folego_wa_reports SET next_at = '2000-01-01T00:00:00.000Z'");
    await t.app.tick();
    await t.app.tick();
    expect(sent).toHaveLength(1);
    expect(t.app.db.get('SELECT last_status FROM folego_wa_reports').last_status).toBe('Enviado');
    expect((await t.api.put(`/api/settings/wa-reports/${r.id}`, { active: false })).data.active).toBe(false);
  });
});

describe('com a Meta simulada, sem trocar o relatório de anúncios', () => {
  it('lê a conta ligada e outra conta escolhida', async () => {
    const { saveConnection } = await import('../server/services/ads-store.js');
    const app = await startTestApp();
    await app.setup();
    const loc = app.app.db.get('SELECT id FROM locations LIMIT 1')!.id;
    app.app.db.insert('evo_numbers', { id: 'n1', location_id: loc, label: 'Agência', instance: 'hl-n1', secret: 's', status: 'open', created_at: new Date().toISOString() });
    saveConnection(app.app, loc, 'meta', { config: { ad_account_id: '111', ad_account_name: 'Fôlego' }, secrets: { token: 'tok' } });
    const row = { campaign_id: '9', campaign_name: 'Mensagens', spend: '50.00', impressions: '100', clicks: '4', account_currency: 'BRL', actions: [{ action_type: 'onsite_conversion.messaging_conversation_started_7d', value: '5' }] };
    app.app.services.adsFetch = (async (url: string) => {
      const date = new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10);
      return new Response(JSON.stringify({ data: [{ ...row, date_start: date, campaign_name: url.includes('act_222') ? 'Do cliente' : 'Mensagens' }] }));
    }) as typeof fetch;
    const body = { number_id: 'n1', recipients: '11 98929-4147', metrics: ['spend', 'conversations'], by_campaign: true };
    const own = (await app.api.post('/api/settings/wa-reports/preview', body)).data.text;
    expect(own).toMatch(/Investimento: \*R\$\s50,00\*/);
    expect(own).toContain('Conversas iniciadas: *5*');
    const other = (await app.api.post('/api/settings/wa-reports/preview', { ...body, account_id: '222', account_name: 'Cliente', template: '{{conta}} {{custo_conversa}} {{campanhas}}' })).data.text;
    expect(other).toMatch(/^Cliente R\$\s10,00 📌 \*Do cliente\*/);
    app.close();
  });
});

const t_views = (a: Awaited<ReturnType<typeof startTestApp>>) => Number(a.app.db.get('SELECT views FROM folego_dashboards')!.views);

describe('dashboard do cliente', () => {
  it('link público só com a senha, só números, e o link vai na mensagem', async () => {
    const { saveConnection } = await import('../server/services/ads-store.js');
    const app = await startTestApp();
    await app.setup();
    const loc = app.app.db.get('SELECT id FROM locations LIMIT 1')!.id;
    app.app.db.insert('evo_numbers', { id: 'n1', location_id: loc, label: 'Agência', instance: 'hl-n1', secret: 's', status: 'open', created_at: new Date().toISOString() });
    saveConnection(app.app, loc, 'meta', { config: { ad_account_id: '111' }, secrets: { token: 'tok' } });
    app.app.services.adsFetch = (async (url: string) => {
      const date = new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10);
      if (url.includes('ids=')) return new Response(JSON.stringify({ '77': { creative: { thumbnail_url: 'https://img.example/c.jpg' } } }));
      if (url.includes('level%22%3A') || url.includes('level=ad')) return new Response(JSON.stringify({ data: [{ ad_id: '77', ad_name: 'Criativo <i>1</i>', adset_id: '5', adset_name: 'Conjunto A', spend: '50.00', impressions: '100', clicks: '4', account_currency: 'BRL', date_start: date, actions: [{ action_type: 'lead', value: '3' }] }] }));
      if (url.includes('/campaigns?')) return new Response(JSON.stringify({ data: [{ id: '9', name: '<b>Ativa</b>', daily_budget: '3000' }] }));
      return new Response(JSON.stringify({ data: [{ campaign_id: '9', campaign_name: '<script>x</script>', spend: '50.00', impressions: '100', clicks: '4', account_currency: 'BRL', date_start: date }] }));
    }) as typeof fetch;
    const d = (await app.api.post('/api/settings/dashboards', { name: 'Cliente X', metrics: ['spend', 'clicks'], sections: ['funnel', 'chart', 'active', 'table', 'creatives'], password: 'segredo1' })).data;
    const path = new URL(d.url).pathname;
    const url = `${app.base}${path}`;
    const locked = await (await fetch(url)).text();
    expect(locked).toContain('Digite a senha');
    expect(locked).not.toContain('50,00');
    const post = (password: string) => fetch(url, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ password }) });
    expect((await post('errada1')).status).toBe(401);
    const ok = await post('segredo1');
    expect(ok.status).toBe(303);
    const page = await (await fetch(url, { headers: { cookie: ok.headers.get('set-cookie')!.split(';')[0] } })).text();
    expect(page).toContain('50,00');
    expect(page).toContain('Campanhas ativas agora (1)');
    expect(page).not.toContain('<script>');
    expect(page).toContain('Meta Ads');
    expect(page).toContain('/brand/folego-logo-white.svg');
    expect(page).toContain('Conjunto A');
    expect(page).toContain('https://img.example/c.jpg');
    expect(page).toContain('★ Destaque');
    expect(page).not.toContain('<i>1</i>');
    const again = await fetch(url, { headers: { cookie: ok.headers.get('set-cookie')!.split(';')[0], 'x-partial': '1' } });
    expect(again.headers.get('content-security-policy')).toMatch(/script-src 'nonce-/);
    expect(t_views(app)).toBe(1);
    expect(page).not.toContain('<b>Ativa</b>');
    const preview = await app.api.post('/api/settings/wa-reports/preview', { number_id: 'n1', recipients: '11 98929-4147', metrics: ['spend'], dashboard_id: d.id });
    expect(preview.data.text).toContain(path);
    await app.api.put(`/api/settings/dashboards/${d.id}`, { active: false });
    expect((await fetch(url)).status).toBe(404);
    app.close();
  });
});
