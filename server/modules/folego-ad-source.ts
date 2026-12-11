// Fork Fôlego: conversa iniciada por anúncio (Click-to-WhatsApp) guarda de qual anúncio e campanha veio.
// O relatório de anúncios já cruza `utm_campaign` com o gasto, então o lead entra no custo por lead da campanha.
import type { Module } from '../core/app.js';
import { metaApi } from '../services/ads-meta.js';
import { META_ADS_VERSION, fetcherOf, loadConnection, metaCreds } from '../services/ads-store.js';
import { addTags, logActivity } from '../services/contacts.js';

export interface AdClick {
  /** ID do anúncio na Meta. */
  adId: string;
  title: string;
  url: string;
}

const clip = (v: unknown, max = 200) => String(v ?? '').trim().slice(0, max);

/** Mensagem da Evolution (Baileys): o anúncio vem em contextInfo.externalAdReply. Prévia de link comum não conta. */
export function evolutionAd(data: any): AdClick | undefined {
  const m = data?.message ?? {};
  const ctx = [data?.contextInfo, ...Object.values<any>(m).map((x) => x?.contextInfo)].find((c) => c?.externalAdReply);
  const ad = ctx?.externalAdReply;
  if (!ad || !(ad.sourceType === 'ad' || ad.ctwaClid || ctx.entryPointConversionSource === 'ctwa_ad')) return undefined;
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
        let campaign = { id: '', name: '' };
        const token = metaCreds(loadConnection(app, loc, 'meta')).token;
        if (token && /^\d{5,30}$/.test(ad.adId)) {
          // Sem permissão sobre o anúncio (outra conta), fica o título que veio na mensagem.
          const r = await metaApi(fetcherOf(app), META_ADS_VERSION, token, 8000).call<any>('GET', `${ad.adId}?fields=name,campaign{id,name}`).catch(() => null);
          adName = clip(r?.name);
          campaign = { id: clip(r?.campaign?.id, 40), name: clip(r?.campaign?.name) };
        }
        const source = /instagram/i.test(ad.url) ? 'instagram' : 'facebook';
        app.services.attribution?.capture(undefined, loc, contactId, 'ad_message', {
          params: { utm_source: source, utm_medium: 'cpc', utm_campaign: campaign.id || ad.title || ad.adId, utm_content: ad.adId },
        });
        addTags(app, loc, contactId, ['anúncio']);
        const label = adName || ad.title || ad.adId || 'sem título';
        logActivity(app, loc, contactId, 'ads.message', `Conversa veio do anúncio “${label}”${campaign.name ? ` · campanha “${campaign.name}”` : ''}`);
      } catch (e) {
        console.error('[folego-ad-source]', (e as Error).message);
      }
    };
  },
};
