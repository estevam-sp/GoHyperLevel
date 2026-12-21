// Fork Fôlego: Embedded Signup do WhatsApp (Meta). Troca o código por token, prova o acesso ao número, grava criptografado e isola por subconta.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { contentSecurityPolicy } from '../server/core/app.js';
import { startTestApp } from './helpers.js';

const TOKEN = 'EAAFakeEmbeddedToken1234567890abcdefghijkl'; // oss-check: allow (token falso de teste)
const SECRET = 'fake-app-secret-0123456789abcdef'; // oss-check: allow (segredo falso de teste)
let t: Awaited<ReturnType<typeof startTestApp>>;
let A = '';
let B = '';
let denyPhone = false;
let expired = false;
const calls: { method: string; url: string; body: string }[] = [];
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });

const fake = async (url: string, init?: RequestInit) => {
  const body = String(init?.body ?? '');
  calls.push({ method: init?.method ?? 'GET', url, body });
  if (url.includes('/oauth/access_token')) return body.includes('code=good') ? json({ access_token: TOKEN }) : json({ error: { message: 'Invalid verification code' } }, 400);
  if (expired) return json({ error: { message: 'Error validating access token', code: 190 } }, 401);
  if (/\/777\?/.test(url)) return denyPhone ? json({ error: { message: 'Unsupported get request', code: 100 } }, 400) : json({ display_phone_number: '+55 11 99999-0000', verified_name: 'Fôlego Teste', quality_rating: 'GREEN' });
  if (/\/888\?/.test(url)) return json({ name: 'Conta Fôlego' });
  if (url.endsWith('/777/register')) return json({ success: true });
  if (url.endsWith('/888/subscribed_apps')) return json({ success: true });
  return json({});
};

beforeAll(async () => {
  process.env.META_APP_ID = '123456789012345';
  process.env.META_EMBEDDED_CONFIG_ID = '987654321098765';
  t = await startTestApp();
  t.app.services.metaFetch = fake;
  await t.setup();
  A = t.api.location;
  B = (await t.api.post('/api/locations', { name: 'Outra firma' })).data.id;
});
afterAll(async () => {
  delete process.env.META_APP_ID;
  delete process.env.META_EMBEDDED_CONFIG_ID;
  await t.close();
});

const signup = (extra: Record<string, unknown> = {}) => t.api.post('/api/settings/meta/embedded', { code: 'good', phone_number_id: '777', waba_id: '888', ...extra });

describe('WhatsApp Embedded Signup', () => {
  it('só entrega IDs públicos ao navegador e libera o SDK da Meta na CSP', async () => {
    const c = (await t.api.get('/api/settings/meta/embedded')).data;
    expect(c).toMatchObject({ enabled: true, app_id: '123456789012345', config_id: '987654321098765' });
    expect(JSON.stringify(c)).not.toContain(SECRET);
    expect(contentSecurityPolicy(t.app)).toContain("script-src 'self' https://connect.facebook.net");
  });

  it('sem App Secret não conecta; código inválido não grava nada', async () => {
    expect((await signup()).status).toBe(409);
    await t.api.put('/api/settings/meta', { app_secret: SECRET });
    const bad = await signup({ code: 'ruim' });
    expect(bad.status).toBe(502);
    expect((await t.api.get('/api/settings/meta')).data.whatsapp.configured).toBe(false);
  });

  it('token sem acesso ao número não grava nada', async () => {
    denyPhone = true;
    const r = await signup();
    denyPhone = false;
    expect(r.status).toBe(502);
    expect((await t.api.get('/api/settings/meta')).data.whatsapp.phone_number_id).toBe('');
  });

  it('conecta: troca o código com o segredo no corpo, grava criptografado, registra e assina o webhook', async () => {
    calls.length = 0;
    const r = await signup();
    expect(r.status).toBe(200);
    expect(r.data).toMatchObject({ ok: true, display_phone: '+55 11 99999-0000', verified_name: 'Fôlego Teste', quality: 'GREEN' });
    expect(JSON.stringify(r.data)).not.toContain(TOKEN);
    const ex = calls.find((c) => c.url.includes('/oauth/access_token'))!;
    expect(ex.method).toBe('POST');
    expect(ex.url).not.toContain(SECRET);
    expect(ex.body).toContain('client_secret=');
    expect(ex.body).not.toContain('redirect_uri');
    expect(calls.some((c) => c.url.endsWith('/777/register') && /"pin":"\d{6}"/.test(c.body))).toBe(true);
    const s = (await t.api.get('/api/settings/meta')).data;
    expect(s.whatsapp).toMatchObject({ phone_number_id: '777', business_account_id: '888', configured: true, token_set: true });
    expect(JSON.stringify(s)).not.toContain(TOKEN);
    const row = t.app.db.get<any>('SELECT wa_token FROM meta_accounts WHERE location_id = ?', A)!;
    expect(row.wa_token).not.toContain(TOKEN);
    expect(r.data.steps.register.ok).toBe(true);
    // O modo manual continua aceitando o formulário.
    expect((await t.api.put('/api/settings/meta', { wa_phone_number_id: '777' })).status).toBe(200);
  });

  it('o mesmo número não pode ser conectado em outra subconta', async () => {
    t.api.setLocation(B);
    await t.api.put('/api/settings/meta', { app_secret: SECRET });
    expect((await signup()).status).toBe(409);
    expect((await t.api.get('/api/settings/meta')).data.whatsapp.configured).toBe(false);
    t.api.setLocation(A);
  });

  it('token vencido aparece como "reconectar" no teste de conexão', async () => {
    expired = true;
    const r = await t.api.post('/api/settings/meta/test');
    expired = false;
    expect(r.data.results.whatsapp).toMatchObject({ ok: false, reconnect: true });
  });

  it('sem as variáveis do servidor, o recurso fica desligado', async () => {
    const keep = [process.env.META_APP_ID, process.env.META_EMBEDDED_CONFIG_ID];
    delete process.env.META_EMBEDDED_CONFIG_ID;
    expect((await t.api.get('/api/settings/meta/embedded')).data.enabled).toBe(false);
    expect((await signup()).status).toBe(409);
    [process.env.META_APP_ID, process.env.META_EMBEDDED_CONFIG_ID] = keep as string[];
  });
});
