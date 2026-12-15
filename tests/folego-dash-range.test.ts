import { describe, expect, it } from 'vitest';
import { metaLeadSplit } from '../server/services/ads.js';
import { customRange, renderPage } from '../server/modules/folego-client-dash.js';
import { formatters, periodOf, rowFromMeta, totalsOf } from '../server/modules/folego-wa-report.js';

describe('dashboard do cliente: datas e dados', () => {
  it('"hoje" cobre só o dia de hoje e "ontem" só o de ontem', () => {
    expect(periodOf('today', '2026-12-15')).toEqual({ from: '2026-12-15', to: '2026-12-15' });
    expect(periodOf('yesterday', '2026-12-15')).toEqual({ from: '2026-12-14', to: '2026-12-14' });
  });

  it('aceita datas escolhidas, corta no dia de hoje e recusa o que não faz sentido', () => {
    expect(customRange('2026-12-01', '2026-12-10', '2026-12-15')).toBe('2026-12-01_2026-12-10');
    expect(customRange('2026-12-01', '2027-01-30', '2026-12-15')).toBe('2026-12-01_2026-12-15');
    expect(customRange('2026-12-10', '2026-12-01', '2026-12-15')).toBe('');
    expect(customRange('2026-02-31', '2026-03-01', '2026-12-15')).toBe('');
    expect(customRange("2026-12-01'><script>", '2026-12-10', '2026-12-15')).toBe('');
    expect(customRange('2024-01-01', '2026-12-10', '2026-12-15')).toBe('');
  });

  it('separa leads de formulário e do site, e calcula os custos', () => {
    const actions = [{ action_type: 'lead', value: '10' }, { action_type: 'offsite_conversion.fb_pixel_lead', value: '4' }, { action_type: 'onsite_conversion.lead_grouped', value: '6' }, { action_type: 'link_click', value: '50' }, { action_type: 'landing_page_view', value: '30' }];
    expect(metaLeadSplit(actions)).toEqual({ form: 6, site: 4 });
    const row = rowFromMeta({ campaign_id: '1', campaign_name: 'A', date_start: '2026-12-15', spend: '100', impressions: '2000', clicks: '100', actions, account_currency: 'BRL' });
    const total = totalsOf([row, row]);
    const f = formatters('BRL');
    expect(total.leads_form).toBe(12);
    expect(total.leads_site).toBe(8);
    expect(f.leads_site(total)).toBe('8');
    expect(f.cpl_site(total).replace(/\s/g, ' ')).toContain('25,00');
    expect(f.cpc(total).replace(/\s/g, ' ')).toContain('1,00');
    expect(f.cpm(total).replace(/\s/g, ' ')).toContain('50,00');
  });

  it('a página mostra Hoje, Ontem e o formulário de datas, e só os dados escolhidos', () => {
    const total = { spend_cents: 1000, impressions: 100, clicks: 10, conversations: 0, leads: 5, leads_site: 3, sales: 0, revenue_cents: 0 };
    const html = renderPage({ name: 'Cliente', account_id: '', account_name: '', metrics: ['spend', 'leads_site'], sections: [], pipeline_id: '', period: '7d', intro: '' }, { from: '2026-12-15', to: '2026-12-15', currency: 'BRL', total, platforms: [], crm: null }, '/painel/x', 'today');
    expect(html).toContain('>Hoje<');
    expect(html).toContain('>Ontem<');
    expect(html).toContain('name="from" value="2026-12-15"');
    expect(html).toContain('Leads do site (pixel)');
    expect(html).not.toContain('Leads de formulário');
  });
});
