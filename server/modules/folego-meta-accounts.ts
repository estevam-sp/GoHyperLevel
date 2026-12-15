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

// Guardada por 5 minutos (e uma só busca por vez): a lista leva vários segundos e a tela do dashboard pede toda vez que abre.
const memos = new WeakMap<App, Map<string, { at: number; p: Promise<MetaAccount[]> }>>();
export function allAdAccounts(app: App, token: string): Promise<MetaAccount[]> {
  let memo = memos.get(app);
  if (!memo) memos.set(app, (memo = new Map()));
  const hit = memo.get(token);
  if (hit && Date.now() - hit.at < 300_000) return hit.p;
  const p = fetchAllAdAccounts(app, token);
  memo.set(token, { at: Date.now(), p });
  p.catch(() => memo!.delete(token));
  if (memo.size > 20) memo.delete(memo.keys().next().value as string);
  return p;
}

async function fetchAllAdAccounts(app: App, token: string): Promise<MetaAccount[]> {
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
  await Promise.all(
    (Array.isArray(biz?.data) ? biz.data : []).map(async (b: any) => {
      const bid = encodeURIComponent(String(b.id ?? ''));
      if (!bid) return;
      await Promise.all([
        pages(`${bid}/owned_ad_accounts?fields=${FIELDS}`, String(b.name ?? '')).catch(() => {}),
        pages(`${bid}/client_ad_accounts?fields=${FIELDS}`, String(b.name ?? '')).catch(() => {}),
      ]);
    }),
  );
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}
