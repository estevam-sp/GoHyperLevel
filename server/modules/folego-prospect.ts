// Fork Fôlego: prospecção. Traz empresas de uma lista (CSV), do OpenStreetMap ou da API oficial do Google Places e
// põe as escolhidas nos contatos (e, se quiser, numa etapa do funil). Nada é enviado para ninguém daqui.
import type { Module } from '../core/app.js';
import { parseCsv } from '../core/csv.js';
import { HttpError, bad, str, type Ctx } from '../core/http.js';
import { openWith, sealWith } from '../core/secrets.js';
import { normalizeEmail, now } from '../core/util.js';
import { fetcherOf } from '../services/ads-store.js';
import { upsertContact } from '../services/contacts.js';
import { createOpportunity } from '../services/opportunities.js';

export interface Prospect {
  name: string;
  phone: string;
  email: string;
  website: string;
  address: string;
  city: string;
  cnpj: string;
  /** Já existe nos contatos (mesmo telefone, e-mail ou nome de empresa). */
  known?: boolean;
}

const TAG = 'prospecção';
const MAX_ROWS = 500;

/** Telefone brasileiro no formato internacional; devolve '' quando não parece um número. */
export function brPhone(value: unknown): string {
  // Várias listas trazem "número1 / número2": vale o primeiro.
  const first = String(value ?? '').split(/[/;|]| ou /)[0];
  let d = first.replace(/\D/g, '');
  if (first.trim().startsWith('+') && !d.startsWith('55')) return d.length >= 8 ? `+${d}` : '';
  d = d.replace(/^0+/, '');
  if (d.startsWith('55') && (d.length === 12 || d.length === 13)) return `+${d}`;
  return d.length === 10 || d.length === 11 ? `+55${d}` : '';
}

const plain = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** Nomes de coluna aceitos (sem acento, minúsculos). */
const COLUMNS: Record<Exclude<keyof Prospect, 'known'>, RegExp> = {
  name: /^(nome|empresa|razao social|nome fantasia|nome da empresa|name|company|title)/,
  phone: /(telefone|celular|whatsapp|fone|phone|tel\b)/,
  email: /(e-?mail)/,
  website: /^(site|website|url|pagina)/,
  address: /^(endereco|logradouro|rua|address)/,
  city: /^(cidade|municipio|city)/,
  cnpj: /cnpj/,
};

export function prospectsFromCsv(csv: string): Prospect[] {
  const rows = parseCsv(csv);
  if (rows.length < 2) throw bad('A lista precisa de uma linha de títulos e pelo menos uma empresa');
  const head = rows[0].map(plain);
  const col = Object.fromEntries(Object.entries(COLUMNS).map(([k, re]) => [k, head.findIndex((h) => re.test(h))])) as Record<keyof typeof COLUMNS, number>;
  // "Nome fantasia" é melhor que "razão social" quando as duas vêm.
  const fantasy = head.findIndex((h) => h.startsWith('nome fantasia'));
  if (col.name < 0 && fantasy < 0) throw bad('Não achei a coluna com o nome da empresa (use "nome" ou "empresa")');
  return rows
    .slice(1, MAX_ROWS + 1)
    .map((r) => {
      const get = (i: number) => (i >= 0 ? (r[i] ?? '').trim() : '');
      return { name: get(fantasy) || get(col.name), phone: brPhone(get(col.phone)), email: normalizeEmail(get(col.email)), website: get(col.website), address: get(col.address), city: get(col.city), cnpj: get(col.cnpj) };
    })
    .filter((p) => p.name);
}

/** Expressão que acha o termo com ou sem acento. */
const loose = (s: string) =>
  plain(s)
    .replace(/[^a-z0-9 ]/g, '')
    .replace(/[aeiouc]/g, (c) => ({ a: '[aáàâã]', e: '[eéê]', i: '[ií]', o: '[oóôõ]', u: '[uúü]', c: '[cç]' })[c]!);

export const folegoProspectModule: Module = {
  name: 'folego-prospect',
  migrations: [['folego-prospect-1', 'CREATE TABLE folego_prospect_config (location_id TEXT PRIMARY KEY, google_key TEXT NOT NULL, updated_at TEXT NOT NULL)']],
  register(app) {
    const { db, router } = app;
    const isAdmin = (ctx: Ctx) => ctx.user?.role === 'admin';
    const keyOf = (loc: string) => {
      const row = db.get<{ google_key: string }>('SELECT google_key FROM folego_prospect_config WHERE location_id = ?', loc);
      return row ? openWith(app.config, row.google_key) : '';
    };

    const json = async (url: string, init: RequestInit, source: string, ms = 30_000): Promise<any> => {
      let res: Response;
      try {
        res = await fetcherOf(app)(url, { ...init, signal: AbortSignal.timeout(ms) });
      } catch {
        throw new HttpError(502, `${source} não respondeu. Tente de novo em um minuto.`);
      }
      const data: any = await res.json().catch(() => null);
      if (!res.ok || data === null) throw new HttpError(502, `${source} recusou a busca (${res.status})${data?.error?.message ? `: ${String(data.error.message).slice(0, 200)}` : ''}`);
      return data;
    };

    const fromOsm = async (term: string, city: string): Promise<Prospect[]> => {
      const agent = { 'User-Agent': 'folego-crm' };
      const places = await json(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&countrycodes=br&q=${encodeURIComponent(city)}`, { headers: agent }, 'OpenStreetMap');
      const area = (places as any[]).find((p) => p.osm_type === 'relation');
      if (!area) throw bad('Não achei essa cidade. Escreva assim: Joinville, SC');
      const re = loose(term);
      if (!re) throw bad('Digite o tipo de empresa');
      const id = 3_600_000_000 + Number(area.osm_id);
      const filters = ['name', 'craft', 'industrial', 'shop', 'amenity', 'office'].map((k) => `nwr["name"]["${k}"~"${re}",i](area.a);`).join('');
      const data = await json('https://overpass-api.de/api/interpreter', { method: 'POST', headers: { ...agent, 'Content-Type': 'application/x-www-form-urlencoded' }, body: `data=${encodeURIComponent(`[out:json][timeout:25];area(${id})->.a;(${filters});out center 200;`)}` }, 'OpenStreetMap', 75_000); // o servidor público costuma demorar
      // Ruas, pontos de ônibus, bairros etc. também têm nome: não são empresas.
      const notBusiness = ['highway', 'public_transport', 'place', 'boundary', 'waterway', 'railway'];
      return (data.elements ?? []).filter((e: any) => !notBusiness.some((k) => e.tags?.[k])).map((e: any) => {
        const t = e.tags ?? {};
        return {
          name: String(t.name ?? ''),
          phone: brPhone(t.phone ?? t['contact:phone'] ?? t['contact:whatsapp'] ?? t['contact:mobile']),
          email: normalizeEmail(t.email ?? t['contact:email'] ?? ''),
          website: String(t.website ?? t['contact:website'] ?? ''),
          address: [t['addr:street'], t['addr:housenumber']].filter(Boolean).join(', '),
          city: String(t['addr:city'] ?? area.name ?? ''),
          cnpj: '',
        };
      });
    };

    const fromGoogle = async (key: string, term: string, city: string): Promise<Prospect[]> => {
      const out: Prospect[] = [];
      let pageToken = '';
      // A API devolve 20 por página, no máximo 60 por busca. Cada página conta como uma chamada na cobrança.
      for (let page = 0; page < 3; page++) {
        const data = await json(
          'https://places.googleapis.com/v1/places:searchText',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'places.displayName,places.nationalPhoneNumber,places.websiteUri,places.formattedAddress,nextPageToken' },
            body: JSON.stringify({ textQuery: `${term} em ${city}`, languageCode: 'pt-BR', regionCode: 'BR', pageSize: 20, ...(pageToken ? { pageToken } : {}) }),
          },
          'Google Places',
        );
        for (const p of data.places ?? []) out.push({ name: String(p.displayName?.text ?? ''), phone: brPhone(p.nationalPhoneNumber), email: '', website: String(p.websiteUri ?? ''), address: String(p.formattedAddress ?? ''), city, cnpj: '' });
        pageToken = data.nextPageToken ?? '';
        if (!pageToken) break;
      }
      return out;
    };

    /** Marca quem já é contato e tira repetidos da própria lista. */
    const mark = (loc: string, list: Prospect[]): Prospect[] => {
      const known = db.all<{ phone: string; email: string; company: string }>('SELECT phone, email, company FROM contacts WHERE location_id = ?', loc);
      const tail = (p: string) => p.replace(/\D/g, '').slice(-10);
      const phones = new Set(known.map((c) => tail(c.phone ?? '')).filter((x) => x.length >= 8));
      const emails = new Set(known.map((c) => c.email).filter(Boolean));
      const names = new Set(known.map((c) => plain(c.company ?? '')).filter(Boolean));
      const seen = new Set<string>();
      return list
        .filter((p) => {
          const k = p.phone || p.email || `${plain(p.name)}|${plain(p.address)}`;
          if (!p.name || seen.has(k)) return false;
          seen.add(k);
          return true;
        })
        .map((p) => ({ ...p, known: (!!p.phone && phones.has(tail(p.phone))) || (!!p.email && emails.has(p.email)) || names.has(plain(p.name)) }));
    };

    router.get('/api/folego/prospect/config', 'location', (ctx) => ({ google: !!keyOf(ctx.locationId), can_configure: isAdmin(ctx) }));

    router.put('/api/folego/prospect/config', 'location', (ctx) => {
      if (!isAdmin(ctx)) throw new HttpError(403, 'Só o administrador configura a chave do Google');
      const key = str(ctx.body?.google_key, 'google_key', { max: 200 }).trim();
      if (!key) db.run('DELETE FROM folego_prospect_config WHERE location_id = ?', ctx.locationId);
      else db.run('INSERT INTO folego_prospect_config (location_id, google_key, updated_at) VALUES (?, ?, ?) ON CONFLICT(location_id) DO UPDATE SET google_key = excluded.google_key, updated_at = excluded.updated_at', ctx.locationId, sealWith(app.config, key), now());
      return { google: !!key, can_configure: true };
    });

    router.post('/api/folego/prospect/search', 'location', async (ctx) => {
      const b = ctx.body ?? {};
      if (b.source === 'list') return { rows: mark(ctx.locationId, prospectsFromCsv(str(b.csv, 'csv', { max: 900_000, required: true }))) };
      const term = str(b.term, 'term', { max: 80 }).trim();
      const city = str(b.city, 'city', { max: 80 }).trim();
      if (!term || !city) throw bad('Informe o tipo de empresa e a cidade');
      if (b.source === 'osm') return { rows: mark(ctx.locationId, await fromOsm(term, city)) };
      if (b.source === 'google') {
        const key = keyOf(ctx.locationId);
        if (!key) throw bad('Falta a chave da API do Google Places');
        return { rows: mark(ctx.locationId, await fromGoogle(key, term, city)) };
      }
      throw bad('Fonte desconhecida');
    });

    router.post('/api/folego/prospect/import', 'location', (ctx) => {
      const b = ctx.body ?? {};
      const rows: any[] = Array.isArray(b.rows) ? b.rows : [];
      if (!rows.length || rows.length > MAX_ROWS) throw bad(`Escolha de 1 a ${MAX_ROWS} empresas`);
      const extra = str(b.tag, 'tag', { max: 60 }).trim();
      const pipelineId = str(b.pipeline_id, 'pipeline_id', { max: 64 });
      if (pipelineId && !db.get('SELECT 1 AS x FROM pipelines WHERE id = ? AND location_id = ?', pipelineId, ctx.locationId)) throw bad('Funil não encontrado');
      const clean: Prospect[] = rows.map((r) => {
        const text = (v: unknown) => String(v ?? '').trim().slice(0, 300);
        return { name: text(r?.name), phone: brPhone(r?.phone), email: normalizeEmail(text(r?.email)), website: text(r?.website), address: text(r?.address), city: text(r?.city), cnpj: text(r?.cnpj) };
      });
      let created = 0;
      let skipped = 0;
      for (const p of mark(ctx.locationId, clean)) {
        // Quem já é contato fica como está.
        if (p.known) {
          skipped++;
          continue;
        }
        // quiet: contato frio não dispara automações de "contato criado" (nada de mensagem automática).
        const { contact } = upsertContact(
          app,
          ctx.locationId,
          { first_name: p.name, company: p.name, phone: p.phone, email: p.email, website: p.website, address: p.address, city: p.city, country: 'BR' },
          { source: 'Prospecção', tags: [TAG, ...(extra ? [extra] : [])], quiet: true },
        );
        if (pipelineId) createOpportunity(app, ctx.locationId, { pipeline_id: pipelineId, stage_id: str(b.stage_id, 'stage_id', { max: 64 }), contact_id: contact.id, name: p.name, source: 'Prospecção' });
        created++;
      }
      return { created, skipped: skipped + (clean.length - created - skipped) };
    });
  },
};
