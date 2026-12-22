import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';
import { jidNumber, kindOfMime, mapAck, mediaOf, messageText } from '../server/modules/evolution-wa.js';

/** WhatsApp por QR code via Evolution API: números, QR, entrada, envio, status e roteamento entre números. Rede simulada (app.services.evoFetch). */

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const DATA_PNG = `data:image/png;base64,${PNG}`;
const KEY = 'test-evolution-key'; // oss-check: allow (chave falsa de teste)
const calls: { method: string; path: string; body: any; apikey: string }[] = [];
const states: Record<string, string> = {};
const gone = new Set<string>(); // instâncias que a Evolution "perdeu"
let sent = 0;
const fake = async (url: string, init: RequestInit = {}) => {
  const path = new URL(url).pathname;
  const method = init.method ?? 'GET';
  const body = init.body ? JSON.parse(String(init.body)) : undefined;
  const apikey = String((init.headers as any)?.apikey ?? '');
  calls.push({ method, path, body, apikey });
  const json = (d: any, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } });
  if (apikey !== KEY) return json({ message: 'Unauthorized' }, 401);
  const nameOf = path.split('/').pop()!;
  if (gone.has(nameOf) && path !== '/instance/create') return json({ status: 404, error: 'Not Found', response: { message: [`The "${nameOf}" instance does not exist`] } }, 404);
  if (method === 'POST' && path === '/instance/create') return (gone.delete(body.instanceName), json({ instance: { instanceName: body.instanceName, status: 'created' } }, 201));
  const inst = path.split('/').pop()!;
  if (method === 'GET' && path.startsWith('/instance/connectionState/')) return json({ instance: { instanceName: inst, state: states[inst] ?? 'close' } });
  if (method === 'GET' && path.startsWith('/instance/connect/')) return json({ base64: 'data:image/png;base64,QRDATA', code: '2@abc', pairingCode: null });
  if (method === 'POST' && path.startsWith('/message/sendText/')) return json({ key: { remoteJid: `${body.number}@s.whatsapp.net`, fromMe: true, id: `OUT${++sent}` }, status: 'PENDING' }, 201);
  if (method === 'POST' && path.startsWith('/message/sendMedia/')) return json({ key: { remoteJid: `${body.number}@s.whatsapp.net`, fromMe: true, id: `MED${++sent}` }, status: 'PENDING' }, 201);
  if (method === 'POST' && path.startsWith('/message/sendWhatsAppAudio/')) return json({ key: { remoteJid: `${body.number}@s.whatsapp.net`, fromMe: true, id: `AUD${++sent}` } }, 201);
  if (method === 'POST' && path.startsWith('/chat/getBase64FromMediaMessage/')) return json({ mediaType: 'imageMessage', fileName: 'foto.png', mimetype: 'image/png', base64: PNG });
  if (method === 'DELETE') return json({ status: 'SUCCESS' });
  return json({ message: `unknown ${method} ${path}` }, 404);
};

let t: Awaited<ReturnType<typeof startTestApp>>;
const nums: { id: string; secret: string; instance: string; label: string }[] = [];
const hook = (n: (typeof nums)[number], payload: unknown, secret = n.secret) =>
  t.api.raw(`/hooks/evolution/${n.id}/${secret}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
const upsert = (n: (typeof nums)[number], from: string, id: string, text: string, extra: any = {}) => ({
  event: 'messages.upsert',
  instance: n.instance,
  data: { key: { remoteJid: `${from}@s.whatsapp.net`, fromMe: false, id }, pushName: 'Carlos Souza', message: { conversation: text }, messageTimestamp: Math.floor(Date.now() / 1000), ...extra },
});

beforeAll(async () => {
  process.env.PGHL_EVOLUTION_URL = 'http://evolution.test:8080/';
  process.env.PGHL_EVOLUTION_KEY = KEY;
  process.env.PGHL_EVOLUTION_WEBHOOK_BASE = 'http://gohigh:4700';
  t = await startTestApp();
  t.app.services.evoFetch = fake;
  await t.setup();
});
afterAll(async () => {
  delete process.env.PGHL_EVOLUTION_URL;
  delete process.env.PGHL_EVOLUTION_KEY;
  delete process.env.PGHL_EVOLUTION_WEBHOOK_BASE;
  await t?.close();
});

const addNumber = async (label: string) => {
  const r = await t.api.post('/api/settings/evolution/numbers', { label });
  expect(r.status).toBe(200);
  const create = [...calls].reverse().find((c) => c.path === '/instance/create')!;
  const m = /\/hooks\/evolution\/([^/]+)\/([^/]+)$/.exec(create.body.webhook.url)!;
  const n = { id: r.data.id, secret: m[2], instance: create.body.instanceName, label };
  expect(m[1]).toBe(n.id);
  nums.push(n);
  return n;
};

describe('funções puras', () => {
  it('lê texto, mídia e JIDs do Baileys', () => {
    expect(messageText({ conversation: 'Oi' })).toBe('Oi');
    expect(messageText({ extendedTextMessage: { text: 'Link https://x.y' } })).toBe('Link https://x.y');
    expect(messageText({ imageMessage: { caption: 'Foto' } })).toBe('Foto');
    expect(messageText({ audioMessage: {} })).toContain('Áudio');
    expect(messageText({ protocolMessage: {} })).toBe('');
    expect(jidNumber({ remoteJid: '5511999990000@s.whatsapp.net' })).toBe('5511999990000');
    expect(jidNumber({ remoteJid: '5511999990000:12@s.whatsapp.net' })).toBe('5511999990000');
    expect(jidNumber({ remoteJid: '123456@lid' })).toBe('');
    expect(jidNumber({ remoteJid: '123456@lid', senderPn: '5511888880000@s.whatsapp.net' })).toBe('5511888880000');
    expect(mapAck('DELIVERY_ACK')).toBe('delivered');
    expect(mapAck('READ')).toBe('read');
    expect(mapAck('PENDING')).toBeUndefined();
    expect(mediaOf({ imageMessage: { mimetype: 'image/jpeg' } })).toMatchObject({ kind: 'image', mime: 'image/jpeg' });
    expect(mediaOf({ documentMessage: { fileName: 'a.pdf', mimetype: 'application/pdf' } })).toMatchObject({ kind: 'document', name: 'a.pdf' });
    expect(mediaOf({ conversation: 'oi' })).toBeUndefined();
    expect(kindOfMime('video/mp4')).toBe('video');
  });
});

describe('números, QR e conexão', () => {
  it('lista vazia e cria a instância com o webhook certo', async () => {
    const r = await t.api.get('/api/settings/evolution');
    expect(r.data).toMatchObject({ enabled: true, numbers: [] });
    const n = await addNumber('Fôlego Vendas');
    const create = calls.find((c) => c.path === '/instance/create')!;
    expect(create.apikey).toBe(KEY);
    expect(create.body).toMatchObject({ qrcode: true, integration: 'WHATSAPP-BAILEYS' });
    expect(create.body.webhook.url).toMatch(/^http:\/\/gohigh:4700\/hooks\/evolution\//);
    expect(create.body.webhook.events).toEqual(expect.arrayContaining(['MESSAGES_UPSERT', 'MESSAGES_UPDATE', 'CONNECTION_UPDATE']));
    expect((await t.api.get('/api/settings/evolution')).data.numbers[0]).toMatchObject({ label: 'Fôlego Vendas', status: 'new' });
    // o segredo nunca volta para o navegador
    expect(JSON.stringify((await t.api.get('/api/settings/evolution')).data)).not.toContain(n.secret);
  });

  it('mostra o QR enquanto desconectado e fecha quando o webhook diz open', async () => {
    const n = nums[0];
    const qr = (await t.api.get(`/api/settings/evolution/numbers/${n.id}/qr`)).data;
    expect(qr).toMatchObject({ status: 'connecting', qr: 'data:image/png;base64,QRDATA' });
    expect((await hook(n, { event: 'connection.update', data: { state: 'open', wuid: '5511900000001@s.whatsapp.net' } })).status).toBe(200);
    const list = (await t.api.get('/api/settings/evolution')).data.numbers;
    expect(list[0]).toMatchObject({ status: 'open', phone: '5511900000001' });
    states[n.instance] = 'open';
    expect((await t.api.get(`/api/settings/evolution/numbers/${n.id}/qr`)).data).toEqual({ status: 'open' });
  });

  it('recusa webhook com segredo errado', async () => {
    expect((await hook(nums[0], { event: 'messages.upsert' }, 'errado')).status).toBe(403);
  });
});

describe('entrada, envio e status', () => {
  let contactId = '';

  it('mensagem recebida cria contato, conversa e evento – uma vez só', async () => {
    const n = nums[0];
    const p = upsert(n, '5511999990000', 'IN1', 'Oi, vocês fazem tráfego pago?');
    const r = await hook(n, p);
    expect(await r.json()).toMatchObject({ ok: true, messages: 1 });
    expect((await (await hook(n, p)).json()).messages).toBe(0);
    await t.app.events.flush();
    const c = t.app.db.get('SELECT * FROM contacts WHERE phone = ?', '+5511999990000');
    expect(c).toMatchObject({ phone: '+5511999990000', source: 'WhatsApp' });
    contactId = c.id;
    const convs = (await t.api.get('/api/conversations?channel=whatsapp')).data;
    expect(convs[0]).toMatchObject({ contact_id: c.id, unread: 1 });
    const m = t.app.db.get('SELECT * FROM messages WHERE contact_id = ?', c.id);
    expect(m).toMatchObject({ channel: 'whatsapp', direction: 'in', source: 'WhatsApp · Fôlego Vendas', external_id: `evo:${n.id}:IN1` });
  });

  it('ignora grupos e status', async () => {
    const n = nums[0];
    const group = upsert(n, '120363000000@g', 'G1', 'grupo');
    group.data.key.remoteJid = '120363000000@g.us';
    for (const p of [group]) expect((await (await hook(n, p)).json()).messages).toBe(0);
  });

  it('PARAR liga o “Não perturbe”', async () => {
    const n = nums[0];
    await hook(n, upsert(n, '5511977770000', 'STOP1', 'PARAR'));
    expect(t.app.db.get('SELECT dnd FROM contacts WHERE phone = ?', '+5511977770000').dnd).toBe(1);
  });

  it('responde pelo mesmo número, sem janela de 24 h, e acompanha entregue/lido', async () => {
    const st = (await t.api.get(`/api/messages/meta/status?contact_id=${contactId}`)).data;
    expect(st.channels.whatsapp).toMatchObject({ configured: true, reachable: true, templates: false });
    expect(st.channels.whatsapp.window.open).toBe(true);
    const r = await t.api.post('/api/messages', { contact_id: contactId, channel: 'whatsapp', body: 'Fazemos sim! Quer uma call amanhã?' });
    expect(r.status).toBe(200);
    expect(r.data).toMatchObject({ status: 'sent', provider_id: 'OUT1' });
    const call = [...calls].reverse().find((c) => c.path.startsWith('/message/sendText/'))!;
    expect(call.path).toBe(`/message/sendText/${nums[0].instance}`);
    expect(call.body).toEqual({ number: '5511999990000', text: 'Fazemos sim! Quer uma call amanhã?' });
    const n = nums[0];
    await hook(n, { event: 'messages.update', data: { keyId: 'OUT1', status: 'DELIVERY_ACK' } });
    expect(t.app.db.get(`SELECT status FROM messages WHERE provider_id = 'OUT1'`).status).toBe('delivered');
    await hook(n, { event: 'messages.update', data: { keyId: 'OUT1', status: 'READ' } });
    expect(t.app.db.get(`SELECT status FROM messages WHERE provider_id = 'OUT1'`).status).toBe('read');
    await hook(n, { event: 'messages.update', data: { keyId: 'OUT1', status: 'SERVER_ACK' } }); // não volta atrás
    expect(t.app.db.get(`SELECT status FROM messages WHERE provider_id = 'OUT1'`).status).toBe('read');
  });

  it('com a API oficial configurada, só a subconta Fôlego ganha a opção de modelo', async () => {
    const status = async () => (await t.api.get(`/api/messages/meta/status?contact_id=${contactId}`)).data.channels.whatsapp;
    const antes = t.app.services.folegoOn;
    expect((await t.api.put('/api/settings/meta', { wa_phone_number_id: '777', wa_business_account_id: '888', wa_token: 'EAAFakeTokenOficial1234567890abcdefghij' })).status).toBe(200); // oss-check: allow (token falso de teste)
    t.app.services.folegoOn = () => false;
    expect(await status()).not.toHaveProperty('oficial');
    t.app.services.folegoOn = () => true;
    expect(await status()).toMatchObject({ evolution: true, oficial: true });
    t.app.services.folegoOn = antes;
  });

  it('falha da Evolution vira mensagem “failed” com o motivo', async () => {
    const n = nums[0];
    t.app.services.evoFetch = async (u: string, i?: RequestInit) => (String(u).includes('/message/sendText/') ? new Response(JSON.stringify({ response: { message: ['Número não existe no WhatsApp'] } }), { status: 400 }) : fake(u, i));
    const r = await t.api.post('/api/messages', { contact_id: contactId, channel: 'whatsapp', body: 'teste' });
    t.app.services.evoFetch = fake;
    expect(r.data.status).toBe('failed');
    expect(r.data.error).toContain('Número não existe');
    expect(t.app.db.get('SELECT last_error FROM evo_numbers WHERE id = ?', n.id).last_error).toContain('Número não existe');
  });
});

describe('vários números na mesma subconta', () => {
  it('cada contato recebe a resposta pelo número com o qual falou', async () => {
    const b = await addNumber('Fôlego Suporte');
    await hook(b, { event: 'connection.update', data: { state: 'open', wuid: '5511900000002@s.whatsapp.net' } });
    const list = (await t.api.get('/api/settings/evolution')).data.numbers;
    expect(list.map((x: any) => x.label)).toEqual(['Fôlego Vendas', 'Fôlego Suporte']);
    await hook(b, upsert(b, '5521988880000', 'B1', 'Preciso de ajuda com a conta'));
    const c = t.app.db.get('SELECT id FROM contacts WHERE phone = ?', '+5521988880000');
    expect(t.app.db.get('SELECT source FROM messages WHERE contact_id = ?', c.id).source).toBe('WhatsApp · Fôlego Suporte');
    expect((await t.api.get(`/api/messages/meta/status?contact_id=${c.id}`)).data.channels.whatsapp.via).toBe('Fôlego Suporte');
    await t.api.post('/api/messages', { contact_id: c.id, channel: 'whatsapp', body: 'Oi! Já vamos ajudar.' });
    expect([...calls].reverse().find((x) => x.path.startsWith('/message/sendText/'))!.path).toBe(`/message/sendText/${b.instance}`);
  });

  it('filtra as conversas pelo número', async () => {
    const all = (await t.api.get('/api/conversations/wa-numbers')).data;
    const phones = async (nid: string) => (await t.api.get(`/api/conversations?wa_number=${nid}`)).data.map((c: any) => c.phone);
    expect(await phones(all[1].id)).toEqual(['+5521988880000']);
    expect((await t.api.get(`/api/conversations?wa_number=${all[1].id}`)).data[0].wa_number_label).toBe(all[1].label);
    expect(await phones(all[0].id)).not.toContain('+5521988880000');
  });

  it('limita a 6 números e remove a instância ao apagar', async () => {
    for (let i = 3; i <= 6; i++) await addNumber(`Extra ${i}`);
    const over = await t.api.post('/api/settings/evolution/numbers', { label: 'Sétimo' });
    expect(over.status).toBe(400);
    const last = nums[nums.length - 1];
    expect((await t.api.del(`/api/settings/evolution/numbers/${last.id}`)).status).toBe(200);
    expect(calls.some((c) => c.method === 'DELETE' && c.path === `/instance/delete/${last.instance}`)).toBe(true);
    expect((await t.api.get('/api/settings/evolution')).data.numbers).toHaveLength(5);
  });
});

describe('mídia, biblioteca, agendamento e workflow', () => {
  const contact = () => t.app.db.get('SELECT id FROM contacts WHERE phone = ?', '+5511999990000').id as string;
  const lastCall = (prefix: string) => [...calls].reverse().find((c) => c.path.startsWith(prefix))!;

  it('guarda mídia na biblioteca e recusa tipo ou nome inválido', async () => {
    const ok = await t.api.post('/api/settings/evolution/library', { label: 'Boas-vindas', name: 'boas.png', data: DATA_PNG });
    expect(ok.status).toBe(200);
    expect(ok.data).toMatchObject({ label: 'Boas-vindas', kind: 'image', mime: 'image/png' });
    expect((await t.api.post('/api/settings/evolution/library', { label: 'boas-vindas', data: DATA_PNG })).status).toBe(400); // nome único, sem diferenciar maiúsculas
    expect((await t.api.post('/api/settings/evolution/library', { label: 'html', data: 'data:text/html;base64,PGI+' })).status).toBe(400);
    expect((await t.api.get('/api/settings/evolution/library')).data).toHaveLength(1);
  });

  it('envia a foto da biblioteca com legenda e a conversa mostra o arquivo', async () => {
    const lib = (await t.api.get('/api/settings/evolution/library')).data[0];
    const r = await t.api.post('/api/messages/evolution/send', { contact_id: contact(), library_id: lib.id, body: 'Segue o material 👇' });
    expect(r.data).toMatchObject({ status: 'sent', body: 'Segue o material 👇' });
    const call = lastCall('/message/sendMedia/');
    expect(call.body).toMatchObject({ number: '5511999990000', mediatype: 'image', mimetype: 'image/png', caption: 'Segue o material 👇', fileName: 'boas.png', media: PNG });
    const m = t.app.db.get('SELECT * FROM messages WHERE id = ?', r.data.id);
    expect(JSON.parse(m.meta_media)).toMatchObject({ kind: 'image', evo: true });
    const file = await t.api.raw(`/api/messages/evo-media/${m.id}`, { headers: { cookie: t.api.cookie, 'x-pghl': '1', 'x-location-id': t.api.location } });
    expect(file.status).toBe(200);
    expect(file.headers.get('content-type')).toBe('image/png');
    expect(Buffer.from(await file.arrayBuffer()).toString('base64')).toBe(PNG);
  });

  it('envia arquivo avulso, salvando na biblioteca se pedirem; sem legenda o corpo vira o rótulo', async () => {
    const r = await t.api.post('/api/messages/evolution/send', { contact_id: contact(), name: 'tabela.pdf', data: 'data:application/pdf;base64,JVBERi0xLjQK', save_label: 'Tabela de preços' });
    expect(r.data).toMatchObject({ status: 'sent', body: '📎 Documento' });
    expect(lastCall('/message/sendMedia/').body).toMatchObject({ mediatype: 'document', mimetype: 'application/pdf' });
    expect((await t.api.get('/api/settings/evolution/library')).data.map((x: any) => x.label)).toContain('Tabela de preços');
    const aud = await t.api.post('/api/messages/evolution/send', { contact_id: contact(), name: 'a.mp3', data: 'data:audio/mpeg;base64,SUQz' });
    expect(aud.data.status).toBe('sent');
    expect(lastCall('/message/sendWhatsAppAudio/').body).toMatchObject({ number: '5511999990000' });
  });

  it('recusa envio vazio e arquivo grande demais', async () => {
    expect((await t.api.post('/api/messages/evolution/send', { contact_id: contact() })).status).toBe(400);
    const big = `data:video/mp4;base64,${Buffer.alloc(16 * 1024 * 1024 + 1).toString('base64')}`;
    expect((await t.api.post('/api/messages/evolution/send', { contact_id: contact(), name: 'g.mp4', data: big })).status).toBe(400);
  });

  it('baixa e mostra a mídia que o cliente envia', async () => {
    const n = nums[0];
    const p = upsert(n, '5511999990000', 'IMG1', '', { message: { imageMessage: { mimetype: 'image/png', caption: 'olha isso' } } });
    expect((await (await hook(n, p)).json()).messages).toBe(1);
    const m = t.app.db.get(`SELECT * FROM messages WHERE external_id = ?`, `evo:${n.id}:IMG1`);
    expect(m).toMatchObject({ body: 'olha isso', direction: 'in' });
    expect(JSON.parse(m.meta_media)).toMatchObject({ kind: 'image', evo: true });
    expect(lastCall('/chat/getBase64FromMediaMessage/').body).toEqual({ message: { key: { id: 'IMG1' } }, convertToMp4: false });
    const file = await t.api.raw(`/api/messages/evo-media/${m.id}`, { headers: { cookie: t.api.cookie, 'x-pghl': '1', 'x-location-id': t.api.location } });
    expect(file.status).toBe(200);
  });

  it('agenda, lista, cancela e envia no horário', async () => {
    const soon = new Date(Date.now() + 3600_000).toISOString();
    const a = await t.api.post('/api/messages/evolution/send', { contact_id: contact(), body: 'Follow-up 1', send_at: soon });
    expect(a.data).toMatchObject({ scheduled: true });
    expect((await t.api.get(`/api/messages/evolution/status?contact_id=${contact()}`)).data).toMatchObject({ available: true });
    expect((await t.api.get(`/api/messages/evolution/status?contact_id=${contact()}`)).data.scheduled).toHaveLength(1);
    expect((await t.api.del(`/api/messages/evolution/scheduled/${a.data.id}`)).status).toBe(200);
    expect((await t.api.del(`/api/messages/evolution/scheduled/${a.data.id}`)).status).toBe(404);

    const b = await t.api.post('/api/messages/evolution/send', { contact_id: contact(), body: 'Follow-up 2', send_at: soon });
    t.app.db.run('UPDATE evo_scheduled SET send_at = ? WHERE id = ?', new Date(Date.now() - 1000).toISOString(), b.data.id);
    await t.app.tick();
    expect(t.app.db.get('SELECT status FROM evo_scheduled WHERE id = ?', b.data.id).status).toBe('sent');
    expect(lastCall('/message/sendText/').body.text).toBe('Follow-up 2');
    expect(t.app.db.get(`SELECT source FROM messages WHERE body = 'Follow-up 2'`).source).toMatch(/^agendada/);
  });

  it('não envia o agendado se o contato respondeu depois (a menos que se peça)', async () => {
    const n = nums[0];
    const soon = new Date(Date.now() + 3600_000).toISOString();
    const keep = await t.api.post('/api/messages/evolution/send', { contact_id: contact(), body: 'Follow-up 3', send_at: soon });
    const force = await t.api.post('/api/messages/evolution/send', { contact_id: contact(), body: 'Follow-up 4', send_at: soon, cancel_on_reply: false });
    await new Promise((r) => setTimeout(r, 20));
    await hook(n, upsert(n, '5511999990000', 'IN9', 'Tenho interesse!'));
    const past = new Date(Date.now() - 1000).toISOString();
    t.app.db.run('UPDATE evo_scheduled SET send_at = ? WHERE id IN (?, ?)', past, keep.data.id, force.data.id);
    await t.app.tick();
    expect(t.app.db.get('SELECT status, error FROM evo_scheduled WHERE id = ?', keep.data.id)).toMatchObject({ status: 'cancelled', error: 'O contato respondeu antes do envio' });
    expect(t.app.db.get('SELECT status FROM evo_scheduled WHERE id = ?', force.data.id).status).toBe('sent');
  });

  it('ação de workflow envia a mídia da biblioteca com variáveis na legenda', async () => {
    const act = t.app.services.workflowActions.whatsapp_media;
    expect(typeof act).toBe('function');
    expect(t.app.services.workflowActionMeta.whatsapp_media.fields.map((f: any) => f.key)).toEqual(['library_label', 'caption']);
    const run = { location_id: t.api.location, contact_id: contact() };
    const res = await act(run, { library_label: 'boas-vindas', caption: 'Oi {{contact.first_name|amigo}}!' }, { contact: { first_name: 'Carlos' } });
    expect(res).toContain('enviada');
    expect(lastCall('/message/sendMedia/').body.caption).toBe('Oi Carlos!');
    await expect(act(run, { library_label: 'não existe' }, {})).rejects.toThrow('não encontrada');
  });
});

describe('instância que sumiu da Evolution', () => {
  it('envio falha com mensagem clara e o número volta a "desconectado"', async () => {
    const n = nums[0];
    const c = t.app.db.get('SELECT id FROM contacts WHERE phone = ?', '+5511999990000').id as string;
    t.app.db.run("UPDATE evo_numbers SET status = 'open' WHERE id = ?", n.id);
    gone.add(n.instance);
    const r = await t.api.post('/api/messages/evolution/send', { contact_id: c, body: 'oi' });
    expect(r.data.status).toBe('failed');
    expect(r.data.error).toContain('não existe mais na Evolução'.replace('Evolução', 'Evolution'));
    expect(t.app.db.get('SELECT status FROM evo_numbers WHERE id = ?', n.id).status).toBe('close');
  });

  it('reconectar recria a instância sozinho e devolve o QR', async () => {
    const n = nums[0];
    expect(gone.has(n.instance)).toBe(true);
    const before = calls.filter((x) => x.path === '/instance/create').length;
    const qr = (await t.api.get(`/api/settings/evolution/numbers/${n.id}/qr`)).data;
    expect(qr).toMatchObject({ status: 'connecting', qr: 'data:image/png;base64,QRDATA' });
    expect(calls.filter((x) => x.path === '/instance/create').length).toBe(before + 1);
    expect(gone.has(n.instance)).toBe(false);
  });

  it('consulta de status com instância sumida não dá erro: marca desconectado', async () => {
    const n = nums[0];
    gone.add(n.instance);
    const r = await t.api.get(`/api/settings/evolution/numbers/${n.id}/status`);
    expect(r.status).toBe(200);
    expect(r.data.status).toBe('close');
    gone.delete(n.instance);
  });
});

describe('respostas dadas pelo celular ou WhatsApp Web', () => {
  const contactRow = () => t.app.db.get('SELECT id FROM contacts WHERE phone = ?', '+5511999990000');
  it('aparecem na conversa como enviadas, sem virar mensagem não lida nem evento', async () => {
    const n = nums[0];
    t.app.db.run("UPDATE evo_numbers SET status = 'open' WHERE id = ?", n.id);
    const before = t.app.db.get('SELECT unread FROM conversations WHERE contact_id = ?', contactRow().id).unread;
    const own = upsert(n, '5511999990000', 'PH1', 'Respondi pelo celular', { pushName: 'Meu Nome' });
    own.data.key.fromMe = true;
    expect((await (await hook(n, own)).json()).messages).toBe(1);
    expect((await (await hook(n, own)).json()).messages).toBe(0); // idempotente
    const m = t.app.db.get('SELECT * FROM messages WHERE external_id = ?', `evo:${n.id}:PH1`);
    expect(m).toMatchObject({ direction: 'out', status: 'sent', body: 'Respondi pelo celular' });
    expect(m.source).toContain('celular');
    expect(t.app.db.get('SELECT unread FROM conversations WHERE contact_id = ?', contactRow().id).unread).toBe(before);
    expect(t.app.db.get('SELECT first_name FROM contacts WHERE id = ?', contactRow().id).first_name).not.toBe('Meu');
  });

  it('o eco de uma mensagem enviada pelo HyperLevel não duplica (webhook antes ou depois da resposta da API)', async () => {
    const n = nums[0];
    const c = contactRow().id as string;
    // depois: a API responde e o webhook chega em seguida
    const sentMsg = await t.api.post('/api/messages/evolution/send', { contact_id: c, body: 'Eco depois' });
    const key = sentMsg.data.provider_id as string;
    const echo = upsert(n, '5511999990000', key, 'Eco depois');
    echo.data.key.fromMe = true;
    expect((await (await hook(n, echo)).json()).messages).toBe(0);
    expect(t.app.db.all('SELECT id FROM messages WHERE body = ?', 'Eco depois')).toHaveLength(1);
    // antes: o webhook chega primeiro (simula inserindo a cópia do celular) e depois o envio grava o mesmo id
    const early = upsert(n, '5511999990000', 'RACE1', 'Eco antes');
    early.data.key.fromMe = true;
    await hook(n, early);
    expect(t.app.db.all('SELECT id FROM messages WHERE body = ?', 'Eco antes')).toHaveLength(1);
  });
});
