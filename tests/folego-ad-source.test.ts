// Fork Fôlego: mensagem vinda de anúncio marca o contato e registra a campanha.
import { afterAll, describe, expect, it } from 'vitest';
import { cloudAd, evolutionAd } from '../server/modules/folego-ad-source.js';
import { saveConnection } from '../server/services/ads-store.js';
import { startTestApp } from './helpers.js';

let t: Awaited<ReturnType<typeof startTestApp>>;
afterAll(() => t?.close());

describe('origem por anúncio', () => {
  it('lê os dois formatos e ignora prévia de link comum', () => {
    expect(evolutionAd({ message: { extendedTextMessage: { text: 'Oi', contextInfo: { externalAdReply: { sourceType: 'ad', sourceId: '12345678', title: 'Peça orçamento' } } } } })).toMatchObject({ adId: '12345678', title: 'Peça orçamento' });
    expect(evolutionAd({ message: { extendedTextMessage: { text: 'x', contextInfo: { externalAdReply: { title: 'um link' } } } } })).toBeUndefined();
    expect(cloudAd({ source_type: 'ad', source_id: '99', headline: 'H' })).toMatchObject({ adId: '99', title: 'H' });
    expect(cloudAd({ source_type: 'post' })).toBeUndefined();
  });

  it('marca o contato e liga a campanha', async () => {
    t = await startTestApp();
    await t.setup();
    const loc = t.app.db.get('SELECT id FROM locations LIMIT 1')!.id;
    const contact = (await t.api.post('/api/contacts', { first_name: 'Ana' })).data;
    saveConnection(t.app, loc, 'meta', { config: { connected_via: 'oauth' }, secrets: { token: 'fake-user-token-1234567890' } });
    t.app.services.adsFetch = async () => new Response(JSON.stringify({ name: 'Criativo 1', adset: { id: '555', name: 'Condomínios SJC' }, campaign: { id: '777', name: 'Leads dezembro' } }), { headers: { 'content-type': 'application/json' } });
    await t.app.services.adSource(loc, contact.id, { adId: '12345678', title: 'Peça orçamento', url: 'https://fb.me/x' });
    expect(t.app.db.get('SELECT last_campaign FROM attribution_contacts WHERE contact_id = ?', contact.id)?.last_campaign).toBe('777');
    expect(t.app.db.get('SELECT tags FROM contacts WHERE id = ?', contact.id)!.tags).toContain('anúncio');
    const full = (await t.api.get(`/api/contacts/${contact.id}`)).data;
    expect(full.activities.find((a: any) => a.type === 'ads.message').data).toEqual({ campaign: 'Leads dezembro', adset: 'Condomínios SJC', ad: 'Criativo 1' });
    expect(full.notes[0].body).toContain('Campanha: Leads dezembro\nConjunto: Condomínios SJC\nAnúncio: Criativo 1');
  });
});
