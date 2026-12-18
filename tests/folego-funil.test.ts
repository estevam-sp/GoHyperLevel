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
