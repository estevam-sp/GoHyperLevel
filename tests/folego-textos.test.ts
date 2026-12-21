// Fork Fôlego: os e-mails automáticos saem em português com a função ligada e ficam como antes sem ela.
import { afterAll, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../server/modules/calendars.js';
import { DEFAULT_FOLLOWUP, DEFAULT_NOSHOW, DEFAULT_SMS_REMINDER } from '../server/services/booking-rules.js';
import { DEFAULT_REVIEW_MESSAGE } from '../server/services/reviews.js';
import { emailCancelada, emPortugues } from '../server/services/folego-textos.js';
import { startTestApp } from './helpers.js';

let t: Awaited<ReturnType<typeof startTestApp>>;
afterAll(() => t?.close());

describe('mensagens automáticas em português', () => {
  it('cobre todos os textos padrão, só com a função ligada', async () => {
    t = await startTestApp();
    await t.setup();
    const loc = t.app.db.get('SELECT id FROM locations LIMIT 1')!.id;
    const all = [DEFAULT_SETTINGS.confirmation_subject, DEFAULT_SETTINGS.confirmation_body, DEFAULT_SETTINGS.reminder_subject, DEFAULT_SETTINGS.reminder_body, DEFAULT_SMS_REMINDER, ...Object.values(DEFAULT_FOLLOWUP), ...Object.values(DEFAULT_NOSHOW), DEFAULT_REVIEW_MESSAGE, 'Wie war es bei {{location.name}}?'];
    for (const s of all) expect(emPortugues(t.app, loc, s)).toBe(s);
    t.app.db.run("UPDATE feature_flags SET stage = 'all' WHERE name = 'folego_funil'");
    for (const s of all) expect(emPortugues(t.app, loc, s)).not.toBe(s);
    expect(emPortugues(t.app, loc, 'Meu texto próprio')).toBe('Meu texto próprio');
    const tz = 'America/Sao_Paulo';
    const m = emailCancelada(t.app, loc, { calendar: 'Reunião', start: '2026-12-21T20:00:00.000Z', tz, book: 'x', porNos: true }, { subject: 'de', body: 'de' });
    expect(m.subject).toBe('Reunião cancelada: Reunião');
    expect(m.body).toContain('17:00');
    expect(m.body).toContain('horário de Brasília');
  });
});
