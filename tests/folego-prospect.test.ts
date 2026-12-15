import { afterAll, describe, expect, it } from 'vitest';
import { brPhone, prospectsFromCsv } from '../server/modules/folego-prospect.js';
import { startTestApp } from './helpers.js';

describe('prospecção', () => {
  const apps: any[] = [];
  afterAll(async () => {
    for (const t of apps) await t.close();
  });

  it('normaliza telefone brasileiro e lê a lista', () => {
    expect(brPhone('(47) 99999-8888')).toBe('+5547999998888');
    expect(brPhone('047 3333-4444 / 3333-5555')).toBe('+554733334444');
    expect(brPhone('+55 47 3333-4444')).toBe('+554733334444');
    expect(brPhone('123')).toBe('');
    const rows = prospectsFromCsv('Razão Social;Nome Fantasia;Telefone;E-mail;Município\nA LTDA;Metal A;47999998888;A@x.com;Joinville\n;;;;');
    expect(rows).toEqual([{ name: 'Metal A', phone: '+5547999998888', email: 'a@x.com', website: '', address: '', city: 'Joinville', cnpj: '' }]);
  });

  it('busca, importa sem duplicar e guarda a chave do Google cifrada', async () => {
    const t = await startTestApp();
    apps.push(t);
    await t.setup();
    const csv = 'nome,telefone\nUsinagem Teste,47988887777\nUsinagem Teste,47988887777';
    const found = await t.api.post('/api/folego/prospect/search', { source: 'list', csv });
    expect(found.status).toBe(200);
    expect(found.data.rows).toHaveLength(1);
    expect(found.data.rows[0].known).toBe(false);
    expect((await t.api.post('/api/folego/prospect/import', { rows: found.data.rows })).data).toEqual({ created: 1, skipped: 0 });
    expect((await t.api.post('/api/folego/prospect/import', { rows: found.data.rows })).data).toEqual({ created: 0, skipped: 1 });

    expect((await t.api.put('/api/folego/prospect/config', { google_key: 'chave-teste' })).status).toBe(200);
    expect(t.app.db.get('SELECT google_key FROM folego_prospect_config')!.google_key).not.toContain('chave-teste');
    t.app.services.adsFetch = (async () => new Response(JSON.stringify({ places: [{ displayName: { text: 'Metal Google' }, nationalPhoneNumber: '(47) 3333-4444' }] }), { status: 200 })) as typeof fetch;
    const google = await t.api.post('/api/folego/prospect/search', { source: 'google', term: 'metalúrgica', city: 'Joinville' });
    expect(google.data.rows[0]).toMatchObject({ name: 'Metal Google', phone: '+554733334444' });
  });
});
