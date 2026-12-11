// Fork Fôlego: escolher a Página/Instagram da lista (com o login da Meta já feito em Anúncios) em vez de digitar IDs e token.
import type { Module } from '../core/app.js';
import { HttpError, bad, str } from '../core/http.js';
import { metaApi } from '../services/ads-meta.js';
import { META_ADS_VERSION, agencyAds, fetcherOf, loadConnection, metaCreds, relay } from '../services/ads-store.js';

export const folegoMetaPickModule: Module = {
  name: 'folego-meta-pick',
  register(app) {
    const pagesFor = async (loc: string) => {
      const conn = loadConnection(app, loc, 'meta');
      const token = metaCreds(conn).token;
      const scopes: string[] = Array.isArray(conn?.config.scopes) ? conn!.config.scopes : [];
      if (!token) return { connected: false, messaging: false, instagram: false, pages: [] as any[] };
      const api = metaApi(fetcherOf(app), META_ADS_VERSION, token);
      const r = await relay(() => api.call<any>('GET', 'me/accounts?fields=id,name,access_token,instagram_business_account{id,username}&limit=100'));
      const pages = (Array.isArray(r?.data) ? r.data : []).map((p: any) => ({
        id: String(p.id),
        name: String(p.name ?? ''),
        token: String(p.access_token ?? ''),
        ig_id: String(p.instagram_business_account?.id ?? ''),
        ig_username: String(p.instagram_business_account?.username ?? ''),
      }));
      return { connected: true, messaging: scopes.includes('pages_messaging'), instagram: scopes.includes('instagram_manage_messages'), pages };
    };

    // Os tokens ficam no servidor: o navegador só recebe nomes e IDs.
    app.router.get('/api/settings/meta/folego-pages', 'location', async (ctx) => {
      const found = await pagesFor(ctx.locationId);
      return { ...found, pages: found.pages.map(({ token: _, ...p }: Record<string, string>) => p) };
    });

    app.router.post('/api/settings/meta/folego-pages', 'location', async (ctx) => {
      const found = await pagesFor(ctx.locationId);
      if (!found.messaging) throw new HttpError(409, 'Falta a permissão de mensagens: conecte de novo com a Meta');
      const page = found.pages.find((p: { id: string }) => p.id === str(ctx.body?.page_id, 'Página', { required: true }));
      if (!page?.token) throw bad('Página não encontrada neste login da Meta');
      app.services.metaSavePage(ctx.locationId, {
        page_id: page.id,
        page_name: page.name,
        page_token: page.token,
        ig_account_id: found.instagram ? page.ig_id : '',
        ig_username: found.instagram ? page.ig_username : '',
        app_secret: agencyAds(app).meta.app_secret,
      });
      return { ok: true };
    });
  },
};
