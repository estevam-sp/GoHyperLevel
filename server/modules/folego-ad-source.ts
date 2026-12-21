// Fork Fôlego: conversa iniciada por anúncio (Click-to-WhatsApp) guarda de qual anúncio e campanha veio.
// O relatório de anúncios já cruza `utm_campaign` com o gasto, então o lead entra no custo por lead da campanha.
import type { Module } from '../core/app.js';
import { metaApi } from '../services/ads-meta.js';
import { META_ADS_VERSION, fetcherOf, loadConnection, metaCreds } from '../services/ads-store.js';
import { addTags, logActivity } from '../services/contacts.js';
import { id, now } from '../core/util.js';

export interface AdClick {
  /** ID do anúncio na Meta. */
  adId: string;
  title: string;
  url: string;
}

const clip = (v: unknown, max = 200) => String(v ?? '').trim().slice(0, max);

/** Procura o contextInfo de anúncio em qualquer embrulho (temporária, visualização única…), sem olhar a mensagem citada. */
function adContext(node: any, depth = 0): any {
  if (!node || typeof node !== 'object' || depth > 6) return undefined;
  if (node.externalAdReply || /^ctwa/i.test(String(node.entryPointConversionSource ?? '')) || /_ads?$/i.test(String(node.conversionSource ?? ''))) return node;
  for (const [k, v] of Object.entries(node)) {
    if (k === 'quotedMessage' || k === 'key') continue;
    const found = adContext(v, depth + 1);
    if (found) return found;
  }
  return undefined;
}

/** Mensagem da Evolution (Baileys): o anúncio vem em contextInfo. Prévia de link comum não conta. */
export function evolutionAd(data: any): AdClick | undefined {
  const ctx = adContext({ contextInfo: data?.contextInfo, message: data?.message });
  if (!ctx) return undefined;
  const ad = ctx.externalAdReply ?? {};
  const fromAd = ad.sourceType === 'ad' || !!ad.ctwaClid || /^ctwa/i.test(String(ctx.entryPointConversionSource ?? '')) || /_ads?$/i.test(String(ctx.conversionSource ?? ''));
  if (!fromAd) return undefined;
  return { adId: clip(ad.sourceId, 40), title: clip(ad.title || ad.body), url: clip(ad.sourceUrl, 500) };
}

/** WhatsApp oficial (Cloud API): o anúncio vem em `referral`. */
export function cloudAd(referral: any): AdClick | undefined {
  if (!referral || referral.source_type !== 'ad') return undefined;
  return { adId: clip(referral.source_id, 40), title: clip(referral.headline || referral.body), url: clip(referral.source_url, 500) };
}

export const folegoAdSourceModule: Module = {
  name: 'folego-ad-source',
  register(app) {
    app.services.adSource = async (loc: string, contactId: string, ad: AdClick) => {
      try {
        let adName = '';
        let adset = '';
        let campaign = { id: '', name: '' };
        const token = metaCreds(loadConnection(app, loc, 'meta')).token;
        if (token && /^\d{5,30}$/.test(ad.adId)) {
          // Sem permissão sobre o anúncio (outra conta), fica o título que veio na mensagem.
          const r = await metaApi(fetcherOf(app), META_ADS_VERSION, token, 8000).call<any>('GET', `${ad.adId}?fields=name,adset{id,name},campaign{id,name}`).catch(() => null);
          adName = clip(r?.name);
          adset = clip(r?.adset?.name);
          campaign = { id: clip(r?.campaign?.id, 40), name: clip(r?.campaign?.name) };
        }
        const source = /instagram/i.test(ad.url) ? 'instagram' : 'facebook';
        app.services.attribution?.capture(undefined, loc, contactId, 'ad_message', {
          params: { utm_source: source, utm_medium: 'cpc', utm_campaign: campaign.id || ad.title || ad.adId, utm_content: ad.adId },
        });
        const label = adName || ad.title || ad.adId || 'sem título';
        const short = label.replace(/\s+/g, ' ').replace(/,/g, ' ').slice(0, 60).trim();
        addTags(app, loc, contactId, ['anúncio', `anúncio: ${short}`]);
        // Nota no lead, uma vez por anúncio (a mesma pessoa pode voltar por outro).
        const note = [
          '📣 Este lead veio de um anúncio da Meta',
          campaign.name ? `Campanha: ${campaign.name}` : '',
          adset ? `Conjunto: ${adset}` : '',
          `Anúncio: ${label}`,
          ad.adId ? `ID do anúncio: ${ad.adId}` : '',
          ad.url ? `Link: ${ad.url}` : '',
        ].filter(Boolean).join('\n');
        if (!app.db.get('SELECT 1 FROM notes WHERE location_id = ? AND contact_id = ? AND body = ?', loc, contactId, note))
          app.db.insert('notes', { id: id(), location_id: loc, contact_id: contactId, body: note, user_id: null, created_at: now() });
        logActivity(app, loc, contactId, 'ads.message', `Conversa veio do anúncio “${label}”${adset ? ` · conjunto “${adset}”` : ''}${campaign.name ? ` · campanha “${campaign.name}”` : ''}`,
          // A ficha do lead mostra cada nível numa linha própria.
          { campaign: campaign.name, adset, ad: label });
      } catch (e) {
        console.error('[folego-ad-source]', (e as Error).message);
      }
    };
  },
};
