import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';
import { evolutionAd } from '../server/modules/folego-ad-source.js';

/** Fork: anúncio na conversa, mensagem apagada para todos e importação do histórico (WhatsApp por QR). */

const nowS = () => Math.floor(Date.now() / 1000);
let webhook = '';
const asked: any[] = [];
const history = [
  { key: { remoteJid: '5511977770000@s.whatsapp.net', fromMe: false, id: 'H1' }, pushName: 'Ana', message: { conversation: 'conversa antiga' }, messageTimestamp: nowS() - 86_400 },
  { key: { remoteJid: '5511977770000@s.whatsapp.net', fromMe: true, id: 'H2' }, message: { conversation: 'resposta antiga' }, messageTimestamp: nowS() - 86_000 },
  { key: { remoteJid: '5511977770000@s.whatsapp.net', fromMe: false, id: 'H4' }, message: { imageMessage: { mimetype: 'image/jpeg' } }, messageTimestamp: nowS() - 85_000 },
  { key: { remoteJid: '123@g.us', fromMe: false, id: 'H3' }, message: { conversation: 'grupo' }, messageTimestamp: nowS() - 100 },
];
const fake = async (url: string, init: RequestInit = {}) => {
  const path = new URL(url).pathname;
  const body = init.body ? JSON.parse(String(init.body)) : undefined;
  const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } });
  if (path === '/instance/create') webhook = new URL(body.webhook.url).pathname;
  if (path.startsWith('/chat/findMessages/')) return json({ messages: { total: history.length, pages: 1, currentPage: 1, records: history } });
  if (path.startsWith('/chat/findContacts/'))
    return json([
      { remoteJid: '5511955550000@s.whatsapp.net', pushName: 'Bruna' },
      { remoteJid: '5511955550001@s.whatsapp.net', pushName: '5511955550001' },
      { remoteJid: '123@g.us', pushName: 'Grupo' },
      { remoteJid: '999@lid', pushName: 'Oculto' },
      { remoteJid: '5511955550002@s.whatsapp.net', pushName: 'Membro', type: 'group_member' },
    ]);
  if (path.startsWith('/chat/getBase64FromMediaMessage/')) asked.push(body);
  if (path.startsWith('/chat/getBase64FromMediaMessage/')) return json({ base64: Buffer.from('conteudo').toString('base64'), mimetype: 'image/jpeg' });
  if (path.startsWith('/chat/fetchProfilePictureUrl/')) return json({ profilePictureUrl: 'https://pps.whatsapp.net/foto.jpg' });
  if (path === '/foto.jpg') return new Response('bytes-da-foto');
  return json({});
};

let t: Awaited<ReturnType<typeof startTestApp>>;
let numberId = '';
const hook = (event: string, data: unknown) => t.api.raw(webhook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ event, data }) });
const msg = (id: string, extra: object = {}) => ({ key: { remoteJid: '5511999990000@s.whatsapp.net', fromMe: false, id }, pushName: 'Carlos', message: { conversation: `texto ${id}` }, messageTimestamp: nowS(), ...extra });
const row = (keyId: string) => t.app.db.get<any>('SELECT * FROM messages WHERE external_id = ?', `evo:${numberId}:${keyId}`);
const flag = (stage: string) => t.app.db.run(`UPDATE feature_flags SET stage = ? WHERE name = 'folego_funil'`, stage);

beforeAll(async () => {
  process.env.PGHL_EVOLUTION_URL = 'http://evolution.test:8080';
  process.env.PGHL_EVOLUTION_KEY = 'test-evolution-key'; // oss-check: allow (chave falsa de teste)
  t = await startTestApp();
  t.app.services.evoFetch = fake;
  await t.setup();
  numberId = (await t.api.post('/api/settings/evolution/numbers', { label: 'Comercial' })).data.id;
  await t.api.get('/api/folego-funil'); // registra a função
});
afterAll(async () => {
  delete process.env.PGHL_EVOLUTION_URL;
  delete process.env.PGHL_EVOLUTION_KEY;
  await t?.close();
});

describe('anúncio', () => {
  it('acha o anúncio em mensagem embrulhada e ignora o anúncio citado', () => {
    const ad = { externalAdReply: { sourceType: 'ad', sourceId: '123456', title: 'Oferta' } };
    expect(evolutionAd({ message: { ephemeralMessage: { message: { extendedTextMessage: { contextInfo: ad } } } } })).toMatchObject({ adId: '123456', title: 'Oferta' });
    expect(evolutionAd({ contextInfo: { entryPointConversionSource: 'ctwa_ad' } })).toBeTruthy();
    expect(evolutionAd({ message: { extendedTextMessage: { contextInfo: { quotedMessage: { extendedTextMessage: { contextInfo: ad } } } } } })).toBeUndefined();
  });
  it('grava o anúncio na mensagem', async () => {
    await hook('messages.upsert', msg('AD1', { contextInfo: { externalAdReply: { sourceType: 'ad', sourceId: '99', title: 'Campanha X' } } }));
    expect(row('AD1').folego_ad).toBe('Campanha X');
  });
});

describe('sem a função ligada', () => {
  it('não marca apagada nem importa histórico', async () => {
    flag('off');
    await hook('messages.upsert', msg('OFF1'));
    await hook('messages.delete', { id: 'OFF1' });
    expect(row('OFF1').deleted_at).toBeNull();
    expect((await t.api.post(`/api/settings/evolution/numbers/${numberId}/history`, {})).status).toBe(404);
    // sem foto de perfil e sem buscar arquivo na hora de abrir
    const off = row('OFF1');
    expect((await t.api.get(`/api/messages/evo-avatar/${off.contact_id}`)).status).toBe(404);
    t.app.db.run('UPDATE messages SET meta_media = ? WHERE id = ?', JSON.stringify({ kind: 'image', evo: true }), off.id);
    expect((await t.api.get(`/api/messages/evo-media/${off.id}`)).status).toBe(404);
    t.app.db.run('UPDATE messages SET meta_media = NULL WHERE id = ?', off.id);
  });
});

describe('com a função ligada', () => {
  it('mensagem apagada para todos continua salva, com a marca', async () => {
    flag('all');
    for (const k of ['DEL1', 'DEL2']) await hook('messages.upsert', msg(k));
    await hook('messages.delete', { remoteJid: '5511999990000@s.whatsapp.net', fromMe: false, id: 'DEL1' });
    await hook('messages.upsert', msg('REV', { message: { protocolMessage: { type: 'REVOKE', key: { id: 'DEL2' } } } }));
    for (const k of ['DEL1', 'DEL2']) expect(row(k)).toMatchObject({ body: `texto ${k}`, deleted_at: expect.any(String) });
  });
  it('importa o histórico sem duplicar, sem não lida e sem disparar eventos', async () => {
    const events = () => t.app.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM activities WHERE type = 'whatsapp.received'`)!.n;
    const before = events();
    const skip = await t.api.post(`/api/settings/evolution/numbers/${numberId}/history`, {});
    expect(skip.data).toMatchObject({ imported: 0, contacts: 0 });
    const r = await t.api.post(`/api/settings/evolution/numbers/${numberId}/history`, { create_contacts: true });
    expect(r.data).toMatchObject({ imported: 3, contacts: 1, conversations: 1 });
    // a foto antiga é baixada quando se abre, e a foto de perfil vem do WhatsApp
    const photo = row('H4');
    expect(JSON.parse(photo.meta_media)).toMatchObject({ kind: 'image', evo: true });
    expect((await t.api.get(`/api/messages/evo-media/${photo.id}`)).data).toContain('conteudo');
    t.app.db.run("UPDATE evo_numbers SET status = 'open' WHERE id = ?", numberId);
    const av = await t.api.get(`/api/messages/evo-avatar/${photo.contact_id}`);
    expect(av.data).toContain('bytes-da-foto');
    expect((await t.api.get('/api/conversations')).data[0].contact_id).toBeTruthy();
    expect((await t.api.post(`/api/settings/evolution/numbers/${numberId}/history`, { create_contacts: true })).data.imported).toBe(0);
    const conv = t.app.db.get<any>('SELECT * FROM conversations WHERE id = ?', row('H1').conversation_id);
    expect(conv).toMatchObject({ unread: 0, last_message: '📷 Imagem' });
    expect(events()).toBe(before);
  });
});

describe('lead de anúncio', () => {
  it('ganha a tag com o nome e uma nota, uma vez por anúncio', async () => {
    const ad = { contextInfo: { externalAdReply: { sourceType: 'ad', sourceId: '555', title: 'Promo de Verão' } } };
    for (const k of ['N1', 'N2']) await hook('messages.upsert', msg(k, ad));
    const c = t.app.db.get<any>('SELECT * FROM contacts WHERE id = ?', row('N1').contact_id);
    expect(JSON.parse(c.tags)).toEqual(expect.arrayContaining(['anúncio', 'anúncio: Promo de Verão']));
    const notes = t.app.db.all<any>(`SELECT body FROM notes WHERE contact_id = ? AND body LIKE '%Promo de Verão%'`, c.id);
    expect(notes).toHaveLength(1);
  });
});

describe('importar contatos do WhatsApp', () => {
  const importar = () => t.api.post(`/api/settings/evolution/numbers/${numberId}/contacts`, {});
  it('não existe sem a função ligada', async () => {
    flag('off');
    expect((await importar()).status).toBe(404);
    flag('all');
  });
  it('traz só pessoas com número, uma vez, com a tag', async () => {
    flag('all');
    expect((await importar()).data).toMatchObject({ created: 2 });
    expect((await importar()).data).toMatchObject({ created: 0 });
    const rows = t.app.db.all<any>("SELECT first_name, phone FROM contacts WHERE phone LIKE '+55119555%' ORDER BY phone");
    expect(rows.map((r) => r.phone)).toEqual(['+5511955550000', '+5511955550001']);
    expect(rows[0].first_name).toBe('Bruna');
    expect(rows[1].first_name ?? '').not.toContain('5511');
  });
});

describe('mídia recebida', () => {
  it('pede o arquivo com a mensagem inteira (a Evolution não guarda as novas)', async () => {
    flag('all');
    asked.length = 0;
    await hook('messages.upsert', msg('M9', { message: { audioMessage: { mimetype: 'audio/ogg' } } }));
    await new Promise((r) => setTimeout(r, 200));
    expect(asked.at(-1)?.message?.message?.audioMessage).toBeDefined();
    expect(t.app.db.get('SELECT 1 AS ok FROM evo_media WHERE message_id = ?', row('M9').id)).toBeDefined();
  });
});

describe('download de arquivos', () => {
  it('planilha baixa como anexo, e arquivo perdido mostra aviso em português', async () => {
    flag('all');
    await hook('messages.upsert', msg('PLAN1', { message: { documentMessage: { mimetype: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', fileName: 'orçamento.xlsx' } } }));
    await new Promise((r) => setTimeout(r, 200));
    const id = row('PLAN1').id;
    t.app.db.run(`UPDATE evo_media SET mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', name = 'orçamento.xlsx' WHERE message_id = ?`, id);
    const r = await t.api.get(`/api/messages/evo-media/${id}`);
    expect(r.headers.get('content-disposition')).toContain('attachment');
    expect(r.headers.get('content-security-policy')).not.toContain('sandbox');
    const lost = await t.api.get('/api/messages/evo-media/nao-existe', { accept: 'text/html' });
    expect(String(lost.data)).toContain('Arquivo indisponível');
  });
});
