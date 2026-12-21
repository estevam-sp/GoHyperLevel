import { describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';
import { cleanLayout, proposalPdf, DEFAULT_LAYOUT } from '../server/modules/folego-proposta.js';

describe('proposta em PDF', () => {
  it('gera um PDF com vários itens em mais de uma página e ignora blocos inválidos', () => {
    const items = Array.from({ length: 60 }, (_, i) => ({ id: `i${i}`, product_id: null, name: `Serviço ${i}`, description: 'Detalhe', qty: 1, unit: '', price_cents: 1000, discount_type: '' as any, discount_value: 0, tax_rate: 0, optional: false, selected: true }));
    const pdf = proposalPdf(DEFAULT_LAYOUT, { company: 'Fôlego', client: 'João', date: '2026-12-21', quote: { number: '1', title: 'Teste', currency: 'BRL', intro: '', terms: 'Mensal', valid_until: '2027-01-10', tax_mode: 'standard', selection: null, doc: { items, options: [] } } });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.toString('latin1').match(/\/Type \/Page\b/g)!.length).toBeGreaterThan(1);
    expect(cleanLayout({ color: 'red', blocks: [{ type: 'x' }] })).toEqual(DEFAULT_LAYOUT);
  });

  it('só existe na subconta com a função ligada', async () => {
    const t = await startTestApp();
    try {
      await t.setup();
      const off = await t.api.get('/api/quotes/folego/layout');
      expect(off.status).toBe(404);
      t.app.db.run("UPDATE feature_flags SET stage = 'all' WHERE name = 'folego_funil'");
      const saved = await t.api.put('/api/quotes/folego/layout', { layout: { ...DEFAULT_LAYOUT, color: '#112233' } });
      expect(saved.status).toBe(200);
      expect(saved.data.layout.color).toBe('#112233');
      const preview = await t.api.get('/api/quotes/folego/preview');
      expect(preview.status).toBe(200);
      const contact = await t.api.post('/api/contacts', { first_name: 'João' });
      const pipes = await t.api.get('/api/pipelines');
      const deal = await t.api.post('/api/opportunities', { name: 'Site', contact_id: contact.data.id, pipeline_id: pipes.data[0].id, stage_id: pipes.data[0].stages[0].id });
      const quote = await t.api.post('/api/quotes', { deal_id: deal.data.id });
      const pdf = await t.api.get(`/api/quotes/${quote.data.id}/folego-pdf`);
      expect(pdf.status).toBe(200);
      expect(pdf.headers.get('content-type')).toBe('application/pdf');
    } finally {
      await t.close();
    }
  });
});
