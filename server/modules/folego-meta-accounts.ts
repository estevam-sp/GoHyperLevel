// Fork Fôlego: lista completa de contas de anúncios que o acesso da Meta enxerga.
// O básico (me/adaccounts) só traz a primeira página e deixa de fora contas de clientes ligadas pelo Business Manager.
import type { App } from '../core/app.js';
import { metaApi } from '../services/ads-meta.js';
import { META_ADS_VERSION, fetcherOf } from '../services/ads-store.js';

export interface MetaAccount {
  id: string;
  name: string;
  business: string;
  currency?: string;
  status?: number;
}

const FIELDS = 'account_id,name,account_status,currency';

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
      found.set(id, { id, name: String(a.name ?? old?.name ?? id), business: business || old?.business || String(a.business?.name ?? ''), currency: String(a.currency ?? old?.currency ?? ''), status: Number(a.account_status ?? old?.status ?? 0) });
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

const STATUS: Record<number, string> = { 1: 'aktiv', 2: 'deaktiviert', 3: 'Zahlung offen', 7: 'wird geprüft', 8: 'Zahlungsfrist', 9: 'Nachfrist', 100: 'wird geschlossen', 101: 'geschlossen', 201: 'beliebig aktiv', 202: 'beliebig geschlossen' };

/** Completa a lista da conexão de anúncios (só 1ª página de me/adaccounts) com todas as contas; só com a função ligada. */
export async function withAllAccounts<T extends { id: string; name: string; currency: string; status: string; business: string }>(app: App, locationId: string, token: string, list: T[]) {
  if (!app.services.folegoOn?.(locationId)) return list;
  const have = new Set(list.map((a) => a.id));
  const extra = (await allAdAccounts(app, token).catch(() => []))
    .filter((a) => !have.has(a.id))
    .map((a) => ({ id: a.id, name: a.name, currency: a.currency || 'BRL', status: STATUS[a.status ?? 0] ?? 'unbekannt', business: a.business }));
  return [...list, ...extra];
}
