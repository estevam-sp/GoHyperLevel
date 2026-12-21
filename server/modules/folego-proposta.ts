// Fork Fôlego: proposta em PDF, em português, com layout em blocos, papel timbrado e marca d'água.
// Só onde a função `folego_funil` está ligada. Rotas sob /api/quotes para herdar a permissão de Opportunities.
import type { Module } from '../core/app.js';
import { HttpError, bad, notFound, str, type Ctx } from '../core/http.js';
import { parseJson } from '../core/db.js';
import { id, now } from '../core/util.js';
import { ymdInTz } from '../core/time.js';
import type { PdfImage } from '../services/canvas-pdf.js';
import { A4, Page, latin, pdfImageOf, pdfOf } from '../services/creator-pdf.js';
import { contactName, getContact, logActivity } from '../services/contacts.js';
import { getQuote, type QuoteRow } from '../services/quote-engine.js';
import { quoteTotals, resolveSelection, type QuoteItem } from '../services/quote-model.js';
import { lineAmounts } from '../services/sales-lines.js';
import { denyUnless, permits, resolve } from '../services/record-access.js';

export const BLOCK_TYPES = ['cabecalho', 'titulo', 'texto', 'servicos', 'total', 'condicoes', 'assinatura', 'quebra'] as const;
export interface Block {
  type: (typeof BLOCK_TYPES)[number];
  text: string;
}
export interface Layout {
  color: string;
  margin_top: number;
  margin_bottom: number;
  mark_opacity: number;
  blocks: Block[];
}

export const DEFAULT_LAYOUT: Layout = {
  color: '#0445AF',
  margin_top: 30,
  margin_bottom: 25,
  mark_opacity: 0.08,
  blocks: [
    { type: 'cabecalho', text: '{{empresa}}' },
    { type: 'titulo', text: 'Proposta comercial' },
    { type: 'texto', text: 'Para {{cliente}}\n{{data}}' },
    { type: 'texto', text: 'Apresentamos abaixo a proposta “{{titulo}}”.' },
    { type: 'servicos', text: 'Serviços' },
    { type: 'total', text: 'Total' },
    { type: 'condicoes', text: 'Condições' },
    { type: 'texto', text: 'Proposta válida até {{validade}}.' },
    { type: 'assinatura', text: 'De acordo' },
  ],
};

const IMAGE_MAX = 3 * 1024 * 1024;
const between = (v: unknown, min: number, max: number, fallback: number) => (Number.isFinite(Number(v)) ? Math.min(max, Math.max(min, Number(v))) : fallback);

export function cleanLayout(input: any): Layout {
  const blocks = (Array.isArray(input?.blocks) ? input.blocks : [])
    .filter((b: any) => BLOCK_TYPES.includes(b?.type))
    .slice(0, 40)
    .map((b: any) => ({ type: b.type, text: String(b.text ?? '').slice(0, 4000) }));
  return {
    color: /^#[0-9a-fA-F]{6}$/.test(String(input?.color)) ? String(input.color) : DEFAULT_LAYOUT.color,
    margin_top: between(input?.margin_top, 10, 90, DEFAULT_LAYOUT.margin_top),
    margin_bottom: between(input?.margin_bottom, 10, 70, DEFAULT_LAYOUT.margin_bottom),
    mark_opacity: between(input?.mark_opacity, 0.02, 0.5, DEFAULT_LAYOUT.mark_opacity),
    blocks: blocks.length ? blocks : DEFAULT_LAYOUT.blocks,
  };
}

const txt = (v: unknown) => latin(String(v ?? '')).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[  ]/g, ' ');
const brDate = (ymd: string | null | undefined) => (ymd ? ymd.slice(0, 10).split('-').reverse().join('/') : '');
const money = (cents: number, currency: string) => txt(new Intl.NumberFormat('pt-BR', { style: 'currency', currency: currency || 'BRL' }).format(cents / 100));

export interface ProposalData {
  company: string;
  client: string;
  date: string;
  quote: Pick<QuoteRow, 'number' | 'title' | 'currency' | 'intro' | 'terms' | 'valid_until' | 'doc' | 'tax_mode' | 'selection'>;
}

export function proposalPdf(layout: Layout, data: ProposalData, images: { paper?: Buffer | null; mark?: Buffer | null; logo?: Buffer | null } = {}): Buffer {
  const mm = (v: number) => v * 3.7795;
  const L = mm(20);
  const CW = A4.w - L * 2;
  const top = mm(layout.margin_top);
  const bottom = A4.h - mm(layout.margin_bottom);
  const INK = '#111827';
  const MUTED = '#6b7280';
  const map = new Map<string, PdfImage>();
  const paper = images.paper ? pdfImageOf(images.paper) : null;
  const mark = images.mark ? pdfImageOf(images.mark) : null;
  if (paper) map.set('paper', paper);
  if (mark) map.set('mark', mark);
  const logo = images.logo ? pdfImageOf(images.logo) : null;
  if (logo) map.set('logo', logo);

  const pages: Page[] = [];
  let p!: Page;
  let y = 0;
  const newPage = () => {
    p = new Page();
    pages.push(p);
    if (paper) p.image(0, 0, A4.w, A4.h, 'paper', 'cover');
    if (mark) {
      p.image((A4.w - mm(120)) / 2, (A4.h - mm(120)) / 2, mm(120), mm(120), 'mark', 'contain');
      (p.prims[p.prims.length - 1] as { opacity?: number }).opacity = layout.mark_opacity;
    }
    y = top;
  };
  newPage();
  const room = (h: number) => {
    if (y + h > bottom && y > top) newPage();
  };

  const q = data.quote;
  const vars: Record<string, string> = {
    cliente: data.client,
    empresa: data.company,
    titulo: q.title,
    numero: q.number,
    data: brDate(data.date),
    validade: brDate(q.valid_until),
    introducao: q.intro,
  };
  const fill = (s: string) => txt(s.replace(/\{\{\s*(\w+)\s*\}\}/g, (_m, k) => vars[k] ?? ''));
  /** Texto corrido, linha a linha, para quebrar de página no meio. */
  const paragraph = (s: string, size: number, o: { bold?: boolean; color?: string } = {}) => {
    for (const part of s.split('\n')) {
      if (!part.trim()) {
        y += size * 0.8;
        continue;
      }
      const probe = new Page();
      probe.para(L, 0, part, CW, size, o);
      for (const prim of probe.prims) {
        room(size * 1.5);
        p.prims.push({ ...(prim as any), y });
        y += size * 1.4;
      }
    }
  };
  const heading = (s: string) => {
    if (!s.trim()) return;
    room(40);
    p.text(L, y, fill(s), 15, { bold: true, color: layout.color });
    y += 24;
  };

  const selection = q.selection ?? resolveSelection(q.doc);
  const totals = quoteTotals(q.doc, selection, q.tax_mode);
  const chosen = q.doc.options.find((o) => o.id === selection.option_id);
  const ticked = new Set(selection.optional_ids);
  const items: QuoteItem[] = [...q.doc.items, ...(chosen?.items ?? [])].filter((it) => !it.optional || ticked.has(it.id));

  for (const b of layout.blocks) {
    if (b.type === 'cabecalho') {
      // Logo à esquerda, dados da empresa à direita.
      const lines = fill(b.text).split('\n').filter((x) => x.trim()).slice(0, 8);
      const h = Math.max(logo ? 64 : 0, lines.length * 16);
      room(h + 24);
      if (logo) {
        const scale = Math.min(200 / logo.w, 64 / logo.h);
        p.image(L, y, logo.w * scale, logo.h * scale, 'logo', 'contain');
      }
      lines.forEach((line, i) => p.text(L + CW, y + i * 16, line, i === 0 ? 12.5 : 11, { anchor: 'end', bold: i === 0, color: i === 0 ? INK : MUTED }));
      y += h + 14;
      p.line(L, y, L + CW, y, { stroke: '#e5e7eb', sw: 0.8 });
      y += 20;
    } else if (b.type === 'titulo') {
      paragraph(fill(b.text), 26, { bold: true, color: layout.color });
      p.line(L, y + 2, L + 90, y + 2, { stroke: layout.color, sw: 3 });
      y += 20;
    } else if (b.type === 'texto') {
      paragraph(fill(b.text), 13, { color: INK });
      y += 12;
    } else if (b.type === 'servicos') {
      heading(b.text);
      const right = L + CW;
      const head = () => {
        p.text(L, y, 'Item', 10.5, { bold: true, color: MUTED });
        p.text(right - 190, y, 'Qtd.', 10.5, { bold: true, color: MUTED, anchor: 'end' });
        p.text(right - 100, y, 'Unitário', 10.5, { bold: true, color: MUTED, anchor: 'end' });
        p.text(right, y, 'Valor', 10.5, { bold: true, color: MUTED, anchor: 'end' });
        y += 16;
        p.line(L, y, right, y, { stroke: layout.color, sw: 1.2 });
        y += 8;
      };
      room(60);
      head();
      for (const it of items) {
        const before = pages.length;
        room(44);
        if (pages.length !== before) head();
        const rowTop = y;
        p.text(right - 190, rowTop, txt(String(it.qty).replace('.', ',')), 12, { anchor: 'end' });
        p.text(right - 100, rowTop, money(it.price_cents, q.currency), 12, { anchor: 'end' });
        p.text(right, rowTop, money(lineAmounts(it).net_cents, q.currency), 12, { anchor: 'end', bold: true });
        y += p.para(L, y, txt(it.name), CW - 240, 12.5, { bold: true });
        for (const line of txt(it.description).split('\n').filter((x) => x.trim())) {
          room(30);
          y += p.para(L, y, line, CW - 240, 11, { color: MUTED });
        }
        y += 6;
        p.line(L, y, right, y, { stroke: '#e5e7eb', sw: 0.8 });
        y += 8;
      }
      if (!items.length) paragraph('Nenhum item adicionado.', 12, { color: MUTED });
      y += 8;
    } else if (b.type === 'total') {
      room(80);
      const right = L + CW;
      const row = (label: string, value: string, big = false) => {
        p.text(right - 150, y, label, big ? 15 : 12, { anchor: 'end', bold: big, color: big ? layout.color : MUTED });
        p.text(right, y, value, big ? 17 : 12, { anchor: 'end', bold: big, color: big ? layout.color : INK });
        y += big ? 28 : 18;
      };
      const discount = totals.discount_cents;
      const tax = totals.total_cents - totals.subtotal_cents;
      if (discount > 0) row('Desconto', `- ${money(discount, q.currency)}`);
      if (tax > 0) {
        row('Subtotal', money(totals.subtotal_cents, q.currency));
        row('Impostos', money(tax, q.currency));
      }
      row(fill(b.text) || 'Total', money(totals.total_cents, q.currency), true);
      y += 6;
    } else if (b.type === 'condicoes') {
      if (!q.terms.trim()) continue;
      heading(b.text);
      paragraph(txt(q.terms.replace(/<[^>]+>/g, '')), 11.5, { color: INK });
      y += 12;
    } else if (b.type === 'assinatura') {
      room(110);
      y += 56;
      p.line(L, y, L + 260, y, { stroke: INK, sw: 0.8 });
      p.line(L + CW - 260, y, L + CW, y, { stroke: INK, sw: 0.8 });
      y += 8;
      p.text(L, y, fill(data.company), 11, { color: MUTED });
      p.text(L + CW - 260, y, txt(`${b.text || 'De acordo'} – ${data.client}`), 11, { color: MUTED });
      y += 26;
    } else if (b.type === 'quebra') newPage();
  }
  return pdfOf(pages, { images: map, title: `Proposta ${q.number || q.title}` });
}

export const folegoPropostaModule: Module = {
  name: 'folego-proposta',
  migrations: [
    ['001-init', `CREATE TABLE folego_proposta (location_id TEXT PRIMARY KEY REFERENCES locations(id) ON DELETE CASCADE, config TEXT NOT NULL DEFAULT '{}', paper BLOB, mark BLOB, logo BLOB, updated_at TEXT NOT NULL);`],
  ],
  register(app) {
    const { db, router } = app;
    app.services.bodyLimits = [
      ...(app.services.bodyLimits ?? []),
      { match: (m: string, p: string) => m === 'PUT' && p === '/api/quotes/folego/layout', bytes: Math.ceil(IMAGE_MAX * 3 * 1.4) + 256 * 1024 },
    ];
    const only = (loc: string) => {
      if (!app.services.folegoOn?.(loc)) throw new HttpError(404, 'Indisponível nesta subconta');
    };
    const rowOf = (loc: string) => db.get<{ config: string; paper: Uint8Array | null; mark: Uint8Array | null; logo: Uint8Array | null }>('SELECT config, paper, mark, logo FROM folego_proposta WHERE location_id = ?', loc);
    const layoutOf = (loc: string) => cleanLayout(parseJson({ config: rowOf(loc)?.config ?? '{}' }, ['config'])?.config);
    const imagesOf = (loc: string) => {
      const r = rowOf(loc);
      return { paper: r?.paper ? Buffer.from(r.paper) : null, mark: r?.mark ? Buffer.from(r.mark) : null, logo: r?.logo ? Buffer.from(r.logo) : null };
    };
    const out = (loc: string) => {
      const r = rowOf(loc);
      return { layout: layoutOf(loc), has_paper: !!r?.paper, has_mark: !!r?.mark, has_logo: !!r?.logo };
    };
    const image = (dataUrl: unknown): Buffer => {
      const m = /^data:image\/(png|jpeg);base64,(.+)$/s.exec(String(dataUrl ?? ''));
      if (!m) throw bad('Envie a imagem em PNG ou JPG');
      const buf = Buffer.from(m[2], 'base64');
      if (!buf.length || buf.length > IMAGE_MAX) throw bad('A imagem deve ter no máximo 3 MB');
      if (!pdfImageOf(buf)) throw bad('Não consegui ler essa imagem. Salve de novo como PNG ou JPG.');
      return buf;
    };
    const pdfResponse = (buf: Buffer, name: string) => ({
      __raw: true as const,
      status: 200,
      headers: { 'content-type': 'application/pdf', 'content-disposition': `attachment; filename="${name}"`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
      body: buf,
    });
    const fileName = (q: { number: string; title: string }) => `proposta-${(q.number || q.title || 'rascunho').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w-]+/g, '-').slice(0, 60)}.pdf`;
    const today = (loc: string) => ymdInTz(new Date(), app.location(loc)?.timezone || 'America/Sao_Paulo');

    router.get('/api/quotes/folego/layout', 'location', (ctx) => {
      only(ctx.locationId);
      return out(ctx.locationId);
    });
    router.put('/api/quotes/folego/layout', 'location', (ctx) => {
      const loc = ctx.locationId;
      only(loc);
      const b = ctx.body ?? {};
      const paper = b.paper === null ? null : b.paper ? image(b.paper) : (rowOf(loc)?.paper ?? null);
      const mark = b.mark === null ? null : b.mark ? image(b.mark) : (rowOf(loc)?.mark ?? null);
      const logo = b.logo === null ? null : b.logo ? image(b.logo) : (rowOf(loc)?.logo ?? null);
      db.run(
        'INSERT INTO folego_proposta (location_id, config, paper, mark, logo, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(location_id) DO UPDATE SET config = excluded.config, paper = excluded.paper, mark = excluded.mark, logo = excluded.logo, updated_at = excluded.updated_at',
        loc, JSON.stringify(cleanLayout(b.layout ?? layoutOf(loc))), paper, mark, logo, now(),
      );
      return out(loc);
    });
    /** Modelo com dados de exemplo, para ver o layout sem precisar de um negócio. */
    router.get('/api/quotes/folego/preview', 'location', (ctx) => {
      const loc = ctx.locationId;
      only(loc);
      const item = (name: string, description: string, price: number): QuoteItem => ({ id: id(), product_id: null, name, description, qty: 1, unit: '', price_cents: price, discount_type: '' as QuoteItem['discount_type'], discount_value: 0, tax_rate: 0, optional: false, selected: true });
      const buf = proposalPdf(layoutOf(loc), {
        company: app.location(loc)?.name ?? '',
        client: 'Cliente de Exemplo',
        date: today(loc),
        quote: { number: 'EXEMPLO', title: 'Gestão de marketing', currency: 'BRL', intro: '', terms: 'Pagamento mensal, todo dia 5.', valid_until: today(loc), tax_mode: 'standard', selection: null, doc: { options: [], items: [item('Gestão de tráfego pago', 'Meta Ads e Google Ads, com relatório mensal.', 150000), item('Conteúdo para redes sociais', '12 publicações por mês.', 120000)] } },
      }, imagesOf(loc));
      return pdfResponse(buf, 'exemplo-proposta.pdf');
    });

    const must = (ctx: Ctx): QuoteRow => {
      only(ctx.locationId);
      const q = getQuote(app, ctx.locationId, ctx.params.id);
      if (!q) throw notFound('Proposta não encontrada');
      denyUnless(permits(app, resolve(app, ctx), 'deals', q.deal_id));
      return q;
    };
    const build = (loc: string, q: QuoteRow) =>
      proposalPdf(layoutOf(loc), { company: app.location(loc)?.name ?? '', client: contactName(getContact(app, loc, q.contact_id)), date: today(loc), quote: q }, imagesOf(loc));

    router.get('/api/quotes/:id/folego-pdf', 'location', (ctx) => {
      const q = must(ctx);
      return pdfResponse(build(ctx.locationId, q), fileName(q));
    });
    router.post('/api/quotes/:id/folego-send', 'location', async (ctx) => {
      const q = must(ctx);
      const loc = ctx.locationId;
      const caption = str(ctx.body.message, 'Mensagem', { max: 1000 }) || 'Segue a nossa proposta em PDF.';
      const r: any = await app.services.waSendMedia?.(loc, { contactId: q.contact_id, buf: build(loc, q), mime: 'application/pdf', name: fileName(q), caption, source: 'proposta' });
      if (!r) throw bad('Nenhum número de WhatsApp conectado nesta subconta');
      if (r.status === 'failed') throw bad(r.error || 'O WhatsApp não enviou o arquivo');
      db.run(`UPDATE deal_quotes SET status = CASE WHEN status = 'draft' THEN 'sent' ELSE status END, sent_at = COALESCE(sent_at, ?), updated_at = ? WHERE id = ? AND location_id = ?`, now(), now(), q.id, loc);
      logActivity(app, loc, q.contact_id, 'quote.sent', `Proposta ${q.number || q.title} enviada em PDF pelo WhatsApp`, { quote_id: q.id });
      return { ok: true };
    });
  },
};
