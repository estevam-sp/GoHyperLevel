import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { clampSettings, DEFAULTS, nextOpen } from '../server/modules/folego-funil.js';
import { startTestApp } from './helpers.js';

/** Funil da Fôlego, fase 1: sem a flag ou com o interruptor desligado nada muda; ligado, limita horário e envio diário. */

let t: Awaited<ReturnType<typeof startTestApp>>;
let loc = '';
beforeAll(async () => {
  t = await startTestApp();
  await t.setup();
  loc = t.api.location;
});
afterAll(async () => t.close?.());

describe('funil Fôlego – limite e janela', () => {
  it('subconta sem a flag: sempre pode enviar e nada é configurável', async () => {
    expect(t.app.services.funilGate(loc)).toEqual({ ok: true });
    expect((await t.api.get('/api/folego-funil')).data.available).toBe(false);
    expect((await t.api.put('/api/folego-funil/settings', { limit_on: true })).status).toBe(400);
    expect(t.app.services.funilGate(loc)).toEqual({ ok: true });
  });

  it('com a flag mas interruptor desligado: continua passando', () => {
    t.app.services.funilGate(loc); // cria a flag
    t.app.db.run(`UPDATE feature_flags SET stage = 'all' WHERE name = 'folego_funil'`);
    expect(t.app.services.funilGate(loc).ok).toBe(true);
  });

  it('ligado: fora do horário espera até abrir', async () => {
    const r = await t.api.put('/api/folego-funil/settings', { limit_on: true, start_hour: 0, end_hour: 1 });
    expect(r.status).toBe(200);
    const g = t.app.services.funilGate(loc);
    if (!g.ok) expect(Date.parse(g.until)).toBeGreaterThan(Date.now());
    const open = await t.api.put('/api/folego-funil/settings', { start_hour: 0, end_hour: 24 });
    expect(open.status).toBe(200);
    expect(t.app.services.funilGate(loc).ok).toBe(true);
  });

  it('valida a configuração', () => {
    expect(() => clampSettings({ start_hour: 20, end_hour: 8 }, DEFAULTS)).toThrow();
    expect(() => clampSettings({ weekdays: [] }, DEFAULTS)).toThrow();
    expect(clampSettings({ daily_limit: 25 }, DEFAULTS).daily_limit).toBe(25);
  });

  it('nextOpen acha o próximo horário dentro da janela', () => {
    const d = nextOpen({ start_hour: 8, end_hour: 20, weekdays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] }, new Date('2026-12-17T01:00:00Z'), 'America/Sao_Paulo');
    expect(d.getTime()).toBeGreaterThanOrEqual(Date.parse('2026-12-17T01:00:00Z'));
  });
});

describe('funil Fôlego – reunião marcada move o card', () => {
  it('com a flag e a cadência por código desligada, o card vai para "Reunião agendada"', async () => {
    expect((await t.api.put('/api/folego-funil/settings', { cadence_on: true })).status).toBe(200); // cria o funil
    expect((await t.api.put('/api/folego-funil/settings', { cadence_on: false })).status).toBe(200);
    const pipe = (await t.api.get('/api/pipelines')).data.find((p: any) => p.stages.some((s: any) => s.name === 'Reunião agendada'));
    const contact = (await t.api.post('/api/contacts', { first_name: 'Rita', phone: '+5511988887777' })).data;
    const opp = (await t.api.post('/api/opportunities', { pipeline_id: pipe.id, contact_id: contact.id })).data;
    const cal = (await t.api.post('/api/calendars', { name: 'Reunião', duration: 30 })).data;
    const r = await t.api.post('/api/appointments', { calendar_id: cal.id, contact_id: contact.id, start: new Date(Date.now() + 3 * 864e5).toISOString(), force: true });
    expect(r.status).toBe(200);
    await new Promise((done) => setTimeout(done, 100));
    const moved = t.app.db.get('SELECT stage_id FROM opportunities WHERE id = ?', opp.id)!.stage_id;
    expect(moved).toBe(pipe.stages.find((s: any) => s.name === 'Reunião agendada').id);
  });
});
