// Fork Fôlego: painel de contas de anúncios e aviso de saldo pré-pago.
import { describe, expect, it } from 'vitest';
import { alertText, amountFromText } from '../server/modules/folego-ad-accounts.js';
import { startTestApp } from './helpers.js';

describe('leitura do saldo', () => {
  it('entende os formatos da Meta', () => {
    expect(amountFromText('Saldo disponível (R$ 350,00)')).toBe(35000);
    expect(amountFromText('Available balance (R$1,234.50)')).toBe(123450);
    expect(amountFromText('Saldo disponível (R$ 1.234,56 BRL)')).toBe(123456);
    expect(amountFromText('Saldo (R$1.234)')).toBe(123400);
    expect(amountFromText('Cartão final 4242')).toBe(424200);
    expect(amountFromText('')).toBeNull();
  });
  it('preenche o texto do aviso', () => {
    expect(alertText('{{conta}} {{ saldo }}', { conta: 'A', saldo: 'R$ 90', limite: 'R$ 100' })).toBe('A R$ 90');
    expect(alertText('', { conta: 'A', saldo: 'R$ 90', limite: 'R$ 100' })).toContain('R$ 90');
  });
});

describe('painel e aviso', () => {
  it('mostra as contas com métricas, avisa uma vez e só de novo depois da recarga', async () => {
    const { saveConnection } = await import('../server/services/ads-store.js');
    const t = await startTestApp();
    await t.setup();
    const loc = t.app.db.get('SELECT id FROM locations LIMIT 1')!.id;
    t.app.db.insert('evo_numbers', { id: 'n1', location_id: loc, label: 'Agência', instance: 'hl-n1', secret: 's', status: 'open', created_at: new Date().toISOString() });
    saveConnection(t.app, loc, 'meta', { config: { ad_account_id: '111' }, secrets: { token: 'tok' } });
    let balance = 'Saldo disponível (R$ 80,00)';
    t.app.services.adsFetch = (async (url: string) => {
      if (url.includes('me/adaccounts')) return new Response(JSON.stringify({ data: [{ account_id: '111', name: 'Pré-pago', currency: 'BRL', account_status: 1 }, { account_id: '222', name: 'Cartão', currency: 'BRL', account_status: 1 }] }));
      if (url.includes('/insights')) return new Response(JSON.stringify({ data: [{ spend: '50.00', impressions: '1000', clicks: '10', account_currency: 'BRL', date_start: '2026-01-01', actions: [{ action_type: 'lead', value: '5' }] }] }));
      if (url.includes('act_111?')) return new Response(JSON.stringify({ name: 'Pré-pago', currency: 'BRL', account_status: 1, is_prepay_account: true, funding_source_details: { type: 20, display_string: balance } }));
      return new Response(JSON.stringify({ name: 'Cartão', currency: 'BRL', account_status: 1, is_prepay_account: false }));
    }) as typeof fetch;
    const sent: string[] = [];
    t.app.services.evoSend = async (_n: string, _to: string, text: string) => void sent.push(text);

    const panel = (await t.api.get('/api/folego/accounts-panel')).data;
    expect(panel.rows).toHaveLength(2);
    const prepaid = panel.rows.find((r: any) => r.id === '111');
    expect(prepaid.balance_cents).toBe(8000);
    expect(prepaid.total.spend_cents).toBe(5000);
    expect(panel.rows.find((r: any) => r.id === '222').prepaid).toBe(false);

    await t.api.put('/api/folego/accounts-panel/prefs', { shown: ['222'], metrics: ['spend', 'cpl'], period: '30d' });
    const only = (await t.api.get('/api/folego/accounts-panel')).data;
    expect(only.rows.map((r: any) => r.id)).toEqual(['222']);
    expect(only.prefs.metrics).toEqual(['spend', 'cpl']);

    const body = { account_id: '111', account_name: 'Pré-pago', threshold: '100', number_id: 'n1', recipients: '11 98929-4147' };
    expect((await t.api.post('/api/folego/balance-alerts', { ...body, threshold: '0' })).status).toBe(400);
    expect((await t.api.post('/api/folego/balance-alerts', { ...body, template: '{{xyz}}' })).status).toBe(400);
    const a = (await t.api.post('/api/folego/balance-alerts', body)).data;
    await t.app.tick();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('Pré-pago');
    expect(sent[0]).toMatch(/R\$\s80,00/);
    // não repete enquanto o saldo continua baixo
    t.app.db.run('UPDATE folego_balance_alerts SET last_checked_at = NULL');
    await t.app.tick();
    expect(sent).toHaveLength(1);
    // recarregou: volta a vigiar; cai de novo: avisa
    balance = 'Saldo disponível (R$ 500,00)';
    t.app.db.run('UPDATE folego_balance_alerts SET last_checked_at = NULL');
    await t.app.tick();
    expect(t.app.db.get('SELECT state FROM folego_balance_alerts').state).toBe('ok');
    balance = 'Saldo disponível (R$ 60,00)';
    t.app.db.run('UPDATE folego_balance_alerts SET last_checked_at = NULL');
    await t.app.tick();
    expect(sent).toHaveLength(2);
    expect((await t.api.post(`/api/folego/balance-alerts/${a.id}/test`, {})).data.status).toContain('Aviso enviado');
    expect(sent).toHaveLength(3);
    t.close();
  });
});

describe('lista de contas', () => {
  it('segue as páginas e inclui as contas de clientes do Business Manager', async () => {
    const { allAdAccounts } = await import('../server/modules/folego-meta-accounts.js');
    const t = await startTestApp();
    await t.setup();
    t.app.services.adsFetch = (async (url: string) => {
      if (url.includes('me/adaccounts')) {
        return new Response(JSON.stringify(url.includes('after=c1') ? { data: [{ account_id: '2', name: 'Segunda' }] } : { data: [{ account_id: '1', name: 'Primeira' }], paging: { cursors: { after: 'c1' }, next: 'x' } }));
      }
      if (url.includes('me/businesses')) return new Response(JSON.stringify({ data: [{ id: '9', name: 'BM Fôlego' }] }));
      if (url.includes('9/client_ad_accounts')) return new Response(JSON.stringify({ data: [{ account_id: 'act_3', name: 'Cliente BM' }] }));
      return new Response(JSON.stringify({ data: [] }));
    }) as typeof fetch;
    const list = await allAdAccounts(t.app, 'tok');
    expect(list.map((a) => a.id).sort()).toEqual(['1', '2', '3']);
    expect(list.find((a) => a.id === '3')!.business).toBe('BM Fôlego');
    t.close();
  });
});
