// Fork Fôlego: disparos no WhatsApp com regras.
import { afterAll, describe, expect, it } from 'vitest';
import { dailyCap, fill, inWindow } from '../server/modules/folego-blast.js';
import { upsertContact } from '../server/services/contacts.js';
import { startTestApp } from './helpers.js';

describe('disparos', () => {
  const apps: any[] = [];
  afterAll(async () => {
    for (const t of apps) await t.close();
  });

  it('aquece o chip, respeita o horário e preenche variáveis', () => {
    const at = new Date('2026-12-15T15:00:00Z'); // terça, 12h em São Paulo
    const rules = { daily_limit: 30, warmup: true };
    expect(dailyCap(rules, null, at)).toBe(10);
    expect(dailyCap(rules, '2026-12-06T12:00:00Z', at)).toBe(20);
    expect(dailyCap(rules, '2026-11-01T12:00:00Z', at)).toBe(30);
    const window = { start_hour: 9, end_hour: 18, weekdays: ['tue'] };
    expect(inWindow(window, at, 'America/Sao_Paulo')).toBe(true);
    expect(inWindow(window, new Date('2026-12-15T23:00:00Z'), 'America/Sao_Paulo')).toBe(false);
    expect(fill('{{empresa}} em {{cidade}}', { company: 'Metal A' })).toBe('Metal A em sua cidade');
  });

  it('envia um por intervalo, troca de número quando um cai e respeita SAIR', async () => {
    const t = await startTestApp();
    apps.push(t);
    await t.setup();
    const { db } = t.app;
    const loc = db.get('SELECT id FROM locations LIMIT 1')!.id as string;
    for (const n of ['n1', 'n2']) db.insert('evo_numbers', { id: n, location_id: loc, label: n, instance: `hl-${n}`, secret: 's', status: 'open', created_at: new Date().toISOString() });
    const ids = ['a', 'b', 'c'].map((x, i) => upsertContact(t.app, loc, { first_name: x, company: x, phone: `+55479999900${i}0` }, { tags: ['prospecção'] }).contact.id);
    const sent: any[] = [];
    t.app.services.waOverride = async (_loc: string, input: any) => (sent.push(input), { status: 'sent' });

    const body = { name: 'Teste', tag: 'prospecção', number_ids: ['n1', 'n2'], messages: ['Oi {{empresa}}'], min_gap: 2, max_gap: 2, start_hour: 0, end_hour: 24, weekdays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] };
    const made = await t.api.post('/api/folego/blasts', body);
    expect(made.status).toBe(200);
    expect(made.data.pending).toBe(3);
    await t.app.tick();
    expect(sent).toHaveLength(0); // pausado até alguém clicar em Iniciar
    await t.api.put(`/api/folego/blasts/${made.data.id}`, { status: 'running' });
    await t.app.tick();
    expect(sent.map((s) => [s.numberId, s.body])).toEqual([['n1', 'Oi a']]);
    db.run(`UPDATE evo_numbers SET status = 'close' WHERE id = 'n2'`);
    await t.app.tick();
    expect(sent).toHaveLength(1); // o único número conectado está no intervalo
    db.run('UPDATE folego_blast_numbers SET next_at = NULL');

    t.app.events.emit(loc, 'message.inbound', { contactId: ids[1], message: { channel: 'whatsapp', body: 'Sair' } });
    await t.app.events.flush();
    expect(db.get('SELECT dnd FROM contacts WHERE id = ?', ids[1])!.dnd).toBe(1);
    await t.app.tick();
    expect(sent.map((s) => s.body)).toEqual(['Oi a', 'Oi c']);
  });
});
