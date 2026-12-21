// Fork Fôlego: "Embedded Signup" do WhatsApp (API oficial da Meta). O cliente clica em "Conectar WhatsApp", entra no Facebook,
// escolhe ou cria o número e o CRM grava tudo sozinho. O modo manual (colar IDs e token) continua valendo.
// Só aparece quando META_APP_ID e META_EMBEDDED_CONFIG_ID estão definidos no servidor: sem eles nada muda para ninguém.
import { randomInt } from 'node:crypto';
import type { Module } from '../core/app.js';
import { HttpError, bad, str } from '../core/http.js';
import { agencyAds } from '../services/ads-store.js';
import { DEFAULT_GRAPH_VERSION, GRAPH_BASE, MetaApiError, graphCall, type FetchLike } from '../services/meta.js';
import { openSecret } from './mail-sync.js';

const env = () => ({
  appId: (process.env.META_APP_ID || process.env.PGHL_META_APP_ID || '').trim(),
  configId: (process.env.META_EMBEDDED_CONFIG_ID || '').trim(),
});

export const folegoMetaEmbeddedModule: Module = {
  name: 'folego-meta-embedded',
  register(app) {
    // O SDK do Facebook precisa ser carregado pelo navegador: só libera esses endereços quando o recurso está ligado.
    if (env().appId && env().configId) {
      const csp = app.services.cspExtra ?? {};
      app.services.cspExtra = {
        ...csp,
        script: [...(csp.script ?? []), 'https://connect.facebook.net'],
        connect: [...(csp.connect ?? []), 'https://connect.facebook.net', 'https://www.facebook.com', 'https://web.facebook.com', 'https://graph.facebook.com'],
      };
    }
    const fetcher = (): FetchLike => app.services.metaFetch ?? ((u: string, i?: RequestInit) => fetch(u, i));
    const version = (loc: string) => app.db.get<{ api_version: string }>('SELECT api_version FROM meta_accounts WHERE location_id = ?', loc)?.api_version || DEFAULT_GRAPH_VERSION;

    /** App-Secret: o da própria subconta, senão o da agência (o mesmo do login da Meta em Anúncios). */
    const secretFor = (loc: string): string => {
      const sealed = app.db.get<{ app_secret: string }>('SELECT app_secret FROM meta_accounts WHERE location_id = ?', loc)?.app_secret;
      if (sealed) {
        try {
          const s = openSecret(app, sealed);
          if (s) return s;
        } catch {
          /* segredo do servidor mudou: cai para o da agência */
        }
      }
      return agencyAds(app).meta.app_secret || process.env.META_APP_SECRET || '';
    };

    // O navegador só recebe o que o SDK precisa (IDs públicos); nunca segredo.
    app.router.get('/api/settings/meta/embedded', 'location', (ctx) => {
      const e = env();
      return { enabled: !!(e.appId && e.configId), app_id: e.appId, config_id: e.configId, api_version: version(ctx.locationId) };
    });

    app.router.post('/api/settings/meta/embedded', 'location', async (ctx) => {
      const e = env();
      if (!e.appId || !e.configId) throw new HttpError(409, 'O login da Meta para WhatsApp ainda não foi ligado neste servidor');
      const loc = ctx.locationId;
      const b = ctx.body ?? {};
      const code = str(b.code, 'Código', { required: true, max: 2000 });
      const phone = str(b.phone_number_id, 'ID do número', { required: true, max: 40 }).replace(/\s+/g, '');
      const waba = str(b.waba_id, 'ID da conta', { required: true, max: 40 }).replace(/\s+/g, '');
      if (!/^\d{3,40}$/.test(phone) || !/^\d{3,40}$/.test(waba)) throw bad('IDs do WhatsApp inválidos');
      const secret = secretFor(loc);
      if (!secret) throw new HttpError(409, 'Falta o App Secret da Meta (Configurações → Canais ou Anúncios)');
      const ver = version(loc);

      // 1) Troca o código por um token. POST com o segredo no corpo: nada de segredo em URL nem em log.
      let token = '';
      try {
        const r = await fetcher()(`${GRAPH_BASE}/${ver}/oauth/access_token`, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ client_id: e.appId, client_secret: secret, code }).toString(),
          signal: AbortSignal.timeout(15_000),
        });
        const j: any = await r.json().catch(() => ({}));
        if (!r.ok || !j?.access_token) throw new Error(String(j?.error?.message ?? 'a Meta não aceitou o código (ele vale poucos minutos)').replace(/[A-Za-z0-9_|-]{40,}/g, '…'));
        token = String(j.access_token);
      } catch (err) {
        throw new HttpError(502, `Não foi possível concluir o login: ${(err as Error).message}`);
      }
      const call = (method: string, path: string, body?: unknown) => graphCall<any>(fetcher(), ver, token, method, path, body);
      const fail = (what: string, err: unknown): never => {
        throw new HttpError(502, `${what}: ${err instanceof MetaApiError ? err.message : (err as Error).message}`);
      };

      // 2) Prova que o token enxerga esta conta e este número antes de gravar qualquer coisa (barra IDs de terceiros).
      let info: any;
      try {
        info = await call('GET', `${phone}?fields=display_phone_number,verified_name,quality_rating`);
        await call('GET', `${waba}?fields=name`);
      } catch (err) {
        return fail('Este login não dá acesso ao número escolhido', err);
      }
      const taken = app.db.get<{ location_id: string }>('SELECT location_id FROM meta_accounts WHERE wa_phone_number_id = ? AND location_id != ?', phone, loc);
      if (taken) throw new HttpError(409, 'Este número já está conectado em outra subconta');

      // 3) Registra o número na Cloud API. Número que a Meta já registrou no fluxo não é erro.
      const steps: Record<string, { ok: boolean; info?: string; error?: string }> = {};
      try {
        await call('POST', `${phone}/register`, { messaging_product: 'whatsapp', pin: String(randomInt(100000, 1000000)) });
        steps.register = { ok: true, info: 'Número registrado na API oficial' };
      } catch (err) {
        steps.register = { ok: false, error: (err as Error).message };
      }

      // 4) Grava (criptografado como os campos manuais) e assina o webhook com a mesma lógica do botão existente.
      steps.subscribe = await app.services.metaSaveWhatsApp(loc, { phone_number_id: phone, business_account_id: waba, token, app_secret: secret });
      app.db.run('UPDATE meta_accounts SET wa_display_phone = ?, wa_verified_name = ? WHERE location_id = ?', String(info?.display_phone_number ?? '').slice(0, 40), String(info?.verified_name ?? '').slice(0, 120), loc);
      return { ok: true, display_phone: info?.display_phone_number ?? '', verified_name: info?.verified_name ?? '', quality: info?.quality_rating ?? '', steps };
    });
  },
};
