// Fork Fôlego: relatório de campanhas por WhatsApp.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { formatReport, nextAt, periodOf, recipientOf } from '../server/modules/folego-wa-report.js';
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
    t.app.services.adsReport = () => ({ campaigns: [{ campaign_id: '1', campaign_name: 'Leads', spend_cents: 5000, impressions: 100, clicks: 3, crm_leads: 0, platform_leads: 2, deals_won: 0, revenue_cents: 0, currency: 'BRL' }] });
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
