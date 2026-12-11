// Fork Fôlego: lista completa de contas de anúncios que o acesso da Meta enxerga.
// O básico (me/adaccounts) só traz a primeira página e deixa de fora contas de clientes ligadas pelo Business Manager.
import type { App } from '../core/app.js';
import { metaApi } from '../services/ads-meta.js';
import { META_ADS_VERSION, fetcherOf } from '../services/ads-store.js';

export interface MetaAccount {
  id: string;
  name: string;
  business: string;
}

const FIELDS = 'account_id,name,account_status';

export async function allAdAccounts(app: App, token: string): Promise<MetaAccount[]> {
  const api = metaApi(fetcherOf(app), META_ADS_VERSION, token, 20_000);
  const found = new Map<string, MetaAccount>();
  const add = (list: any[], business: string) => {
    for (const a of list) {
      const id = String(a?.account_id ?? '').replace(/^act_/, '');
      if (!id) continue;
      const old = found.get(id);
      found.set(id, { id, name: String(a.name ?? old?.name ?? id), business: business || old?.business || String(a.business?.name ?? '') });
    }
  };
  /** Segue as páginas (até 10 de 100) de uma lista da Meta. */
  const pages = async (path: string, business = '') => {
    let after = '';
    for (let i = 0; i < 10; i++) {
      const r = await api.call<any>('GET', `${path}${path.includes('?') ? '&' : '?'}limit=100${after ? `&after=${encodeURIComponent(after)}` : ''}`);
      add(Array.isArray(r?.data) ? r.data : [], business);
      after = r?.paging?.next ? String(r?.paging?.cursors?.after ?? '') : '';
      if (!after) break;
    }
  };
  await pages(`me/adaccounts?fields=${FIELDS},business{name}`).catch(() => {});
  // Contas dos clientes que estão no Business Manager (precisa da permissão business_management; sem ela segue só com as de cima).
  const biz = await api.call<any>('GET', 'me/businesses?fields=id,name&limit=50').catch(() => null);
  for (const b of Array.isArray(biz?.data) ? biz.data : []) {
    const bid = encodeURIComponent(String(b.id ?? ''));
    if (!bid) continue;
    await pages(`${bid}/owned_ad_accounts?fields=${FIELDS}`, String(b.name ?? '')).catch(() => {});
    await pages(`${bid}/client_ad_accounts?fields=${FIELDS}`, String(b.name ?? '')).catch(() => {});
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}
