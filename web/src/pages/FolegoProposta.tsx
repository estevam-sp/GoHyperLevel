// Fork Fôlego: proposta em PDF (baixar, enviar no WhatsApp), layout em blocos, papel timbrado, marca d'água e serviços salvos.
// Textos em português direto. Só aparece onde a função folego_funil está ligada (o servidor responde 404 nas outras subcontas).
import { Suspense, lazy, useState } from 'react';
import { api, currentLocation } from '../api';
import { Field, Input, Modal, Spinner, Textarea, act, confirmAsk, toastError, useLoad } from '../ui';
import { readAsDataUrl } from './EvolutionComposer';

type Block = { type: string; text: string };
type Config = { layout: { color: string; margin_top: number; margin_bottom: number; mark_opacity: number; blocks: Block[] }; has_paper: boolean; has_mark: boolean; has_logo: boolean };

const NAMES: Record<string, string> = { cabecalho: 'Logo e dados da empresa', titulo: 'Título', texto: 'Texto', servicos: 'Tabela de serviços', total: 'Total', condicoes: 'Condições', assinatura: 'Assinatura', quebra: 'Nova página' };

/** O layout da subconta, ou null quando o recurso não existe nela. */
export const useProposta = () => useLoad<Config | null>(() => api.get<Config>('/api/quotes/folego/layout').catch(() => null), []);

async function baixar(path: string, fallback: string) {
  const r = await fetch(path, { headers: { 'x-pghl': '1', 'x-location-id': currentLocation() }, credentials: 'same-origin' });
  if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? 'Não consegui gerar o PDF');
  const url = URL.createObjectURL(await r.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = /filename="([^"]+)"/.exec(r.headers.get('content-disposition') ?? '')?.[1] ?? fallback;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const download = (path: string, name: string) => baixar(path, name).catch((e) => toastError(e));

/** Dentro do editor da proposta: PDF no computador ou no WhatsApp do cliente. `salvar` grava o rascunho antes. */
export function PropostaPdf({ quoteId, salvar, onSent }: { quoteId: string; salvar: () => Promise<unknown>; onSent: () => void }) {
  const config = useProposta();
  const [busy, setBusy] = useState(false);
  if (!config.data) return null;
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      if (await salvar()) await fn();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="sales-bar">
      <b>Orçamento em PDF</b>
      <span className="grow" />
      <button className="btn secondary" disabled={busy} onClick={() => run(() => download(`/api/quotes/${quoteId}/folego-pdf`, 'orcamento.pdf'))}>
        Baixar PDF
      </button>
      <button
        className="btn"
        disabled={busy}
        onClick={() => confirmAsk('Enviar o PDF deste orçamento para o WhatsApp do cliente?') && run(async () => (await act(() => api.post(`/api/quotes/${quoteId}/folego-send`, {}), 'PDF enviado no WhatsApp')) && onSent())}
      >
        Enviar no WhatsApp
      </button>
    </div>
  );
}

/** Botão da lista de propostas: abre o criador de layout e os serviços salvos. */
export function PropostaButton() {
  const config = useProposta();
  const [open, setOpen] = useState(false);
  if (!config.data) return null;
  return (
    <>
      <button className="btn secondary" onClick={() => setOpen(true)}>
        Layout e serviços
      </button>
      {open && <Studio start={config.data} onClose={() => (setOpen(false), config.reload())} />}
    </>
  );
}

function Studio({ start, onClose }: { start: Config; onClose: () => void }) {
  const [tab, setTab] = useState<'layout' | 'servicos'>('layout');
  return (
    <Modal title="Orçamentos" wide className="sales-modal" onClose={onClose}>
      <div className="sales-bar">
        <button className={`btn ${tab === 'layout' ? '' : 'secondary'}`} onClick={() => setTab('layout')}>
          Layout do PDF
        </button>
        <button className={`btn ${tab === 'servicos' ? '' : 'secondary'}`} onClick={() => setTab('servicos')}>
          Serviços salvos
        </button>
      </div>
      {tab === 'layout' ? <LayoutEditor start={start} /> : <Services />}
    </Modal>
  );
}

function LayoutEditor({ start }: { start: Config }) {
  const [config, setConfig] = useState(start);
  const [layout, setLayout] = useState(start.layout);
  const [files, setFiles] = useState<{ paper?: string | null; mark?: string | null; logo?: string | null }>({});
  const set = (patch: Partial<Config['layout']>) => setLayout({ ...layout, ...patch });
  const blocks = layout.blocks;
  const move = (i: number, to: number) => {
    const next = [...blocks];
    next.splice(to, 0, ...next.splice(i, 1));
    set({ blocks: next });
  };
  const save = async () => {
    const r = await act(() => api.put<Config>('/api/quotes/folego/layout', { layout, ...files }), 'Layout salvo');
    if (r) (setConfig(r), setLayout(r.layout), setFiles({}));
    return r;
  };
  const picker = (key: 'paper' | 'mark' | 'logo', label: string, hint: string, has: boolean) => (
    <Field label={label} hint={hint}>
      <input
        type="file"
        accept="image/png,image/jpeg"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          if (file.size > 3 * 1024 * 1024) return toastError(new Error('A imagem deve ter no máximo 3 MB'));
          setFiles({ ...files, [key]: await readAsDataUrl(file) });
        }}
      />
      <span className="muted small">
        {files[key] ? 'Nova imagem escolhida (salve para valer)' : files[key] === null ? 'Será removida ao salvar' : has ? 'Imagem salva' : 'Nenhuma imagem'}
        {(files[key] || (has && files[key] !== null)) && (
          <button type="button" className="btn small secondary" style={{ marginLeft: 8 }} onClick={() => setFiles({ ...files, [key]: null })}>
            Remover
          </button>
        )}
      </span>
    </Field>
  );
  return (
    <>
      <div className="grid2">
        {picker('logo', 'Logo da empresa', 'Aparece no topo, no bloco "Logo e dados da empresa".', config.has_logo)}
        {picker('paper', 'Papel timbrado', 'Imagem da página A4 inteira (PNG ou JPG).', config.has_paper)}
        {picker('mark', "Marca d'água", 'Logo que aparece clarinho no meio de cada página.', config.has_mark)}
        <Field label="Cor dos títulos">
          <input type="color" value={layout.color} onChange={(e) => set({ color: e.target.value })} />
        </Field>
        <Field label="Intensidade da marca d'água">
          <input type="range" min={0.02} max={0.5} step={0.02} value={layout.mark_opacity} onChange={(e) => set({ mark_opacity: Number(e.target.value) })} />
        </Field>
        <Field label="Espaço no topo (mm)" hint="Aumente para não escrever em cima do cabeçalho do timbrado.">
          <Input type="number" value={String(layout.margin_top)} onChange={(v) => set({ margin_top: Number(v) })} />
        </Field>
        <Field label="Espaço no rodapé (mm)">
          <Input type="number" value={String(layout.margin_bottom)} onChange={(v) => set({ margin_bottom: Number(v) })} />
        </Field>
      </div>

      <h4>Blocos do orçamento</h4>
      <p className="muted small">No bloco "Logo e dados da empresa", escreva uma informação por linha: nome, CNPJ, telefone, e-mail, endereço.</p>
      <p className="muted small">
        Você pode usar nos textos: {'{{cliente}} {{empresa}} {{titulo}} {{numero}} {{data}} {{validade}} {{introducao}}'}
      </p>
      {blocks.map((b, i) => (
        <div className="card" key={i} style={{ marginBottom: 8, padding: 12 }}>
          <div className="sales-bar">
            <b>{NAMES[b.type]}</b>
            <span className="grow" />
            <button className="btn small secondary" disabled={i === 0} onClick={() => move(i, i - 1)} aria-label="Subir">
              ↑
            </button>
            <button className="btn small secondary" disabled={i === blocks.length - 1} onClick={() => move(i, i + 1)} aria-label="Descer">
              ↓
            </button>
            <button className="btn small danger" onClick={() => set({ blocks: blocks.filter((_, j) => j !== i) })} aria-label="Remover bloco">
              ✕
            </button>
          </div>
          {b.type !== 'quebra' && <Textarea rows={b.type === 'texto' ? 3 : b.type === 'cabecalho' ? 5 : 1} value={b.text} onChange={(text) => set({ blocks: blocks.map((x, j) => (j === i ? { ...x, text } : x)) })} />}
        </div>
      ))}
      <div className="sales-bar" style={{ flexWrap: 'wrap' }}>
        {Object.entries(NAMES).map(([type, name]) => (
          <button key={type} className="btn small secondary" onClick={() => set({ blocks: [...blocks, { type, text: '' }] })}>
            + {name}
          </button>
        ))}
      </div>
      <div className="sales-bar">
        <span className="grow" />
        <button className="btn secondary" onClick={async () => (await save()) && download('/api/quotes/folego/preview', 'exemplo-orcamento.pdf')}>
          Salvar e baixar exemplo
        </button>
        <button className="btn" onClick={save}>
          Salvar layout
        </button>
      </div>
    </>
  );
}

function Services() {
  const list = useLoad(() => api.get<any[]>('/api/products'), []);
  const [f, setF] = useState({ name: '', description: '', price: '' });
  const add = async () => {
    const price = Number(f.price.replace(/\./g, '').replace(',', '.'));
    if (!f.name.trim()) return toastError(new Error('Dê um nome ao serviço'));
    if (!Number.isFinite(price)) return toastError(new Error('Valor inválido'));
    const r = await act(() => api.post('/api/products', { name: f.name.trim(), description: f.description, price_cents: Math.round(price * 100), currency: 'BRL' }), 'Serviço salvo');
    if (r) (setF({ name: '', description: '', price: '' }), list.reload());
  };
  return (
    <>
      <p className="muted small">Os serviços salvos aqui aparecem para escolher dentro de cada orçamento.</p>
      <div className="grid2">
        <Field label="Serviço">
          <Input value={f.name} onChange={(name) => setF({ ...f, name })} maxLength={200} />
        </Field>
        <Field label="Valor (R$)">
          <Input value={f.price} onChange={(price) => setF({ ...f, price })} placeholder="1.500,00" />
        </Field>
      </div>
      <Field label="Descrição">
        <Textarea rows={2} value={f.description} onChange={(description) => setF({ ...f, description })} />
      </Field>
      <button className="btn" onClick={add}>
        Salvar serviço
      </button>
      {!list.data ? (
        <Spinner />
      ) : (
        list.data.map((p) => (
          <div className="deal-row" key={p.id}>
            <div className="grow">
              <b>{p.name}</b>
              <div className="muted small">{p.description}</div>
            </div>
            <span>{new Intl.NumberFormat('pt-BR', { style: 'currency', currency: p.currency || 'BRL' }).format(p.price_cents / 100)}</span>
            <button className="btn small danger" onClick={async () => confirmAsk(`Apagar o serviço "${p.name}"?`) && (await act(() => api.del(`/api/products/${p.id}`), 'Serviço apagado')) && list.reload()}>
              Apagar
            </button>
          </div>
        ))
      )}
    </>
  );
}

const QuoteEditor = lazy(() => import('./SalesQuotes').then((m) => ({ default: m.QuoteEditor })));

/** Lista de propostas de um lead (conversa) ou de um negócio (funil), com criar, abrir e baixar o PDF. */
function Lista({ contactId, dealId, name }: { contactId: string; dealId?: string; name: string }) {
  const list = useLoad(() => api.get<any[]>(`/api/quotes?${dealId ? `deal_id=${dealId}` : `contact_id=${contactId}`}`), [contactId, dealId]);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const make = async () => {
    setBusy(true);
    try {
      let deal = dealId;
      if (!deal) {
        const found = await api.get<any>(`/api/opportunities?contact_id=${contactId}&status=open`);
        deal = (Array.isArray(found) ? found : found?.items)?.[0]?.id;
      }
      if (!deal) {
        // Toda proposta pertence a um negócio: sem um aberto, cria no primeiro funil.
        if (!confirmAsk(`${name} ainda não tem negócio aberto. Criar um no funil para fazer o orçamento?`)) return;
        const pipe = (await api.get<any[]>('/api/pipelines'))[0];
        if (!pipe) return toastError(new Error('Crie um funil em Oportunidades primeiro'));
        const made = await act(() => api.post('/api/opportunities', { name, contact_id: contactId, pipeline_id: pipe.id, stage_id: pipe.stages[0]?.id, currency: 'BRL' }));
        if (!made) return;
        deal = made.id;
      }
      const quote = await act(() => api.post('/api/quotes', { deal_id: deal }), 'Orçamento criado');
      if (quote) (list.reload(), setOpen(quote.id));
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div>
      {!list.data ? (
        <Spinner />
      ) : list.data.length === 0 ? (
        <p className="muted small">Nenhum orçamento ainda.</p>
      ) : (
        list.data.map((q) => (
          <div className="deal-row" key={q.id}>
            <div className="grow">
              <b>{q.number || 'Rascunho'}</b> {q.title}
            </div>
            <span>{new Intl.NumberFormat('pt-BR', { style: 'currency', currency: q.currency || 'BRL' }).format(q.total_cents / 100)}</span>
            <button type="button" className="btn small secondary" onClick={() => download(`/api/quotes/${q.id}/folego-pdf`, 'orcamento.pdf')}>
              PDF
            </button>
            <button type="button" className="btn small" onClick={() => setOpen(q.id)}>
              Abrir
            </button>
          </div>
        ))
      )}
      <button type="button" className="btn secondary" style={{ marginTop: 8 }} disabled={busy} onClick={make}>
        + Novo orçamento
      </button>
      {open && (
        <Suspense fallback={null}>
          <QuoteEditor id={open} onClose={() => setOpen(null)} onChanged={list.reload} />
        </Suspense>
      )}
    </div>
  );
}

/** Bloco "Propostas" dentro do card do funil. */
export function PropostasDoNegocio({ contactId, dealId, name }: { contactId: string; dealId: string; name: string }) {
  const config = useProposta();
  if (!config.data) return null;
  return (
    <div className="card" style={{ padding: 12, marginBottom: 12 }}>
      <h4 style={{ margin: '0 0 8px' }}>Orçamentos</h4>
      <Lista contactId={contactId} dealId={dealId} name={name} />
    </div>
  );
}

/** Janela de propostas aberta pelo menu ⋯ da conversa. */
export function PropostasJanela({ contactId, name, onClose }: { contactId: string; name: string; onClose: () => void }) {
  return (
    <Modal title={`Orçamentos – ${name}`} wide className="sales-modal" onClose={onClose}>
      <Lista contactId={contactId} name={name} />
    </Modal>
  );
}

/** Menu "Orçamentos": todos os orçamentos da subconta, com layout/serviços e novo orçamento para um contato. */
export function Orcamentos() {
  const config = useProposta();
  const list = useLoad(() => api.get<any[]>('/api/quotes?limit=500'), []);
  const [q, setQ] = useState('');
  const found = useLoad<any>(() => (q.trim().length < 2 ? Promise.resolve(null) : api.get(`/api/contacts?limit=8&q=${encodeURIComponent(q.trim())}`)), [q]);
  const [para, setPara] = useState<{ id: string; name: string } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  if (!config.data) return config.loading ? <Spinner /> : null;
  const contatos: any[] = q.trim().length < 2 ? [] : Array.isArray(found.data) ? found.data : (found.data?.contacts ?? found.data?.items ?? []);
  const nome = (c: any) => c.name || [c.first_name, c.last_name].filter(Boolean).join(' ') || c.phone || c.email || 'Contato';
  return (
    <>
      <div className="page-head">
        <h1>Orçamentos</h1>
        <PropostaButton />
      </div>
      <div className="card" style={{ padding: 16, marginBottom: 16 }}>
        <Field label="Novo orçamento para quem?">
          <Input value={q} onChange={setQ} placeholder="Digite o nome ou telefone do contato" />
        </Field>
        {contatos.map((c) => (
          <button type="button" key={c.id} className="btn small secondary" style={{ marginRight: 8, marginTop: 8 }} onClick={() => (setPara({ id: c.id, name: nome(c) }), setQ(''))}>
            {nome(c)}
          </button>
        ))}
      </div>
      <div className="card" style={{ padding: 16 }}>
        {!list.data ? (
          <Spinner />
        ) : list.data.length === 0 ? (
          <p className="muted">Nenhum orçamento ainda.</p>
        ) : (
          list.data.map((x) => (
            <div className="deal-row" key={x.id}>
              <div className="grow">
                <b>{x.number || 'Rascunho'}</b> {x.title}
                <div className="muted small">{[x.contact?.name, x.status_label].filter(Boolean).join(' · ')}</div>
              </div>
              <span>{new Intl.NumberFormat('pt-BR', { style: 'currency', currency: x.currency || 'BRL' }).format(x.total_cents / 100)}</span>
              <button type="button" className="btn small secondary" onClick={() => download(`/api/quotes/${x.id}/folego-pdf`, 'orcamento.pdf')}>
                PDF
              </button>
              <button type="button" className="btn small" onClick={() => setOpen(x.id)}>
                Abrir
              </button>
            </div>
          ))
        )}
      </div>
      {para && <PropostasJanela contactId={para.id} name={para.name} onClose={() => (setPara(null), list.reload())} />}
      {open && (
        <Suspense fallback={null}>
          <QuoteEditor id={open} onClose={() => setOpen(null)} onChanged={list.reload} />
        </Suspense>
      )}
    </>
  );
}
