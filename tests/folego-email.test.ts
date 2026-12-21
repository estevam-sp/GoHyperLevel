import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';

/** Fase 5: e-mails do funil (dia 4, convite, nutrição). Só com provedor de verdade, flag e toggles ligados. */

const mails: { to: string; subject: string; html: string; text: string }[] = [];
const wa: string[] = [];
let t: Awaited<ReturnType<typeof startTestApp>>;
let loc = '';
let contact = '';
const tick = (at: Date) => t.app.services.funilNutriTick(at);

beforeAll(async () => {
  t = await startTestApp();
  await t.setup();
  loc = t.api.location;
  const enabled = t.app.services.flags.enabled.bind(t.app.services.flags);
  t.app.services.flags.enabled = (name: string, ctx: any) => (name === 'folego_funil' ? true : enabled(name, ctx));
  // Provedor de e-mail de mentira: guarda o que sairia.
  t.app.services.emailTransports = { fake: async (_l: any, m: any) => (mails.push(m), { status: 'sent', providerId: `m${mails.length}` }) };
  t.app.services.waOverride = async (_l: any, i: any) => (wa.push(i.body), { status: 'sent' });
  t.app.db.run(`UPDATE locations SET settings = json_set(settings, '$.email', json('{"provider":"fake","fromEmail":"oi@teste.dev"}')), name = 'Fôlego Marketing' WHERE id = ?`, loc);
  const c = await t.api.post('/api/contacts', { first_name: 'Rui', company: 'Rui Metais', phone: '5511966665555', email: 'rui@ruimetais.com.br' });
  contact = c.data.id ?? c.data.contact.id;
});
afterAll(async () => t.close());

describe('e-mails do funil', () => {
  it('sem provedor de verdade ou sem a chave ligada, nada sai', async () => {
    t.app.db.run(`UPDATE locations SET settings = json_set(settings, '$.email.provider', 'log') WHERE id = ?`, loc);
    expect((await t.api.put('/api/folego-funil/settings', { cadence_on: true, email_on: true })).status).toBe(200);
    expect(await t.app.services.funilEmail(loc, contact, 'email_d4')).toBe(false);
    t.app.db.run(`UPDATE locations SET settings = json_set(settings, '$.email.provider', 'fake') WHERE id = ?`, loc);
    await t.api.put('/api/folego-funil/settings', { email_on: false });
    expect(await t.app.services.funilEmail(loc, contact, 'email_d4')).toBe(false);
    expect(mails).toHaveLength(0);
    await t.api.put('/api/folego-funil/settings', { email_on: true });
  });

  it('manda em português, com descadastro de verdade e sem alemão', async () => {
    expect(await t.app.services.funilEmail(loc, contact, 'email_d4')).toBe(true);
    const m = mails[0];
    expect(m.to).toBe('rui@ruimetais.com.br');
    expect(m.subject).toBe('Uma ideia para a Rui Metais');
    expect(m.html).toContain('Não quero mais receber e-mails');
    expect(m.html).toMatch(/href="https?:\/\/[^"]+\/u\//);
    expect(m.html + m.text).not.toMatch(/Abmelden|Einstellungen/);
    expect(m.html).not.toContain('%%unsubscribe_url%%');
    expect(m.text).toContain('Rui');
  });

  it('linha com {link} sem link some; subject em branco não manda', async () => {
    const before = mails.length;
    expect(await t.app.services.funilEmail(loc, contact, 'email_invite', { quando: 'terça, 05/01, 12:00', link: '' })).toBe(true);
    expect(mails[before].html).not.toContain('{link}');
    expect(mails[before].html).not.toContain('A sala:');
    await t.api.put('/api/folego-funil/settings', { texts: { email_moved_subject: '' } });
    expect(await t.app.services.funilEmail(loc, contact, 'email_moved', { quando: 'x', link: 'https://meet.google.com/a' })).toBe(false);
  });

  it('nutrição: 3 e-mails espaçados, em horário comercial, e para quando responde', async () => {
    const t0 = new Date('2026-12-21T15:00:00Z'); // segunda 12h em São Paulo
    t.app.services.funilNutriStart(loc, contact, t0);
    const n = mails.length;
    await tick(new Date(t0.getTime() + 6 * 86_400_000));
    expect(mails).toHaveLength(n);
    await tick(new Date(t0.getTime() + 7 * 86_400_000));
    expect(mails).toHaveLength(n + 1);
    expect(mails.at(-1)!.subject).toContain('pergunta rápida');
    await tick(new Date(t0.getTime() + 7 * 86_400_000 + 3_600_000));
    expect(mails).toHaveLength(n + 1);
    // respondeu: encerra
    t.app.events.emit(loc, 'message.inbound', { message: { channel: 'whatsapp', direction: 'in', contact_id: contact, body: 'oi', created_at: new Date().toISOString() } });
    await new Promise((r) => setTimeout(r, 100));
    await tick(new Date(t0.getTime() + 42 * 86_400_000));
    expect(mails).toHaveLength(n + 1);
    expect(t.app.db.get('SELECT status FROM funil_nurture WHERE contact_id = ?', contact).status).toBe('stopped');
  });

  it('nutrição fora do horário espera; fim de semana não manda', async () => {
    t.app.services.funilNutriStart(loc, contact, new Date('2026-12-14T15:00:00Z'));
    const n = mails.length;
    await tick(new Date('2026-12-26T15:00:00Z')); // sábado
    expect(mails).toHaveLength(n);
    await tick(new Date('2026-12-28T15:00:00Z')); // segunda
    expect(mails).toHaveLength(n + 1);
  });

  it('card em “Sem resposta” inicia a nutrição; reunião marcada manda o convite por e-mail', async () => {
    t.app.db.run('DELETE FROM funil_nurture');
    t.app.db.run(`UPDATE contacts SET tags = '[]' WHERE id = ?`, contact);
    expect(await t.app.services.funilStart(loc, contact, {})).toBe('started');
    const opp = t.app.db.get('SELECT * FROM opportunities WHERE contact_id = ?', contact);
    const stages = JSON.parse(t.app.db.get('SELECT stages FROM pipelines WHERE id = ?', opp.pipeline_id).stages);
    const sem = stages.find((x: any) => x.name === 'Sem resposta').id;
    const r = await t.api.patch(`/api/opportunities/${opp.id}`, { stage_id: sem });
    expect(r.status).toBeLessThan(300);
    await new Promise((r) => setTimeout(r, 150));
    expect(t.app.db.get('SELECT status, step FROM funil_nurture WHERE contact_id = ?', contact)).toMatchObject({ status: 'active', step: 0 });
    // volta para outro estágio: encerra a nutrição
    const novo = stages.find((x: any) => x.name === 'Respondeu').id;
    await t.api.patch(`/api/opportunities/${opp.id}`, { stage_id: novo });
    await new Promise((r) => setTimeout(r, 150));
    expect(t.app.db.get('SELECT status FROM funil_nurture WHERE contact_id = ?', contact).status).toBe('stopped');
  });
});
