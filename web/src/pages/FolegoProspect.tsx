/* i18n-ignore */
// Fork Fôlego: prospecção. Busca empresas (CSV, Google Maps, OpenStreetMap), guarda em listas e acompanha a abordagem
// (WhatsApp, Instagram, e-mail) com a mensagem escrita pela IA. Nada é enviado sozinho; Instagram é sempre manual.
import { useState } from 'react';
import { api } from '../api';
import { readCsvFile } from '../csv-file';
import { Badge, Check, Empty, Field, Input, Select, Spinner, act, navigate, toast, useLoad, useRoute } from '../ui';
import { FolegoBlast } from './FolegoBlast';
import './FolegoProspect.css';

const SOURCES: [string, string][] = [['google', 'Google Maps'], ['osm', 'OpenStreetMap (grátis)'], ['list', 'Minha lista (CSV)']];
const STATUS: [string, string, string][] = [
  ['novo', 'Novo', '#8a93a6'],
  ['abordado', 'Abordado', '#2b7bff'],
  ['respondeu', 'Respondeu', '#e0a800'],
  ['reuniao', 'Reunião', '#178a4c'],
  ['descartado', 'Descartado', '#c0392b'],
];
const isMobile = (p: string) => /^\+55\d{2}9\d{8}$/.test(p || '');
const copy = (text: string) => navigator.clipboard?.writeText(text).then(() => toast('Mensagem copiada'), () => {});

export function FolegoProspect() {
  const sub = useRoute()[1];
  const tab = sub === 'disparos' ? 'disparos' : sub === 'listas' ? 'listas' : sub === 'buscar' ? 'buscar' : 'agente';
  const [open, setOpen] = useState('');
  const go = (t: string) => (setOpen(''), navigate(t === 'agente' ? 'prospecting' : `prospecting/${t}`));
  return (
    <div className="fp">
      <div className="fp-head">
        <h2>Prospecção</h2>
        <p>O agente acha empresas, pesquisa cada uma e deixa a mensagem pronta. Nada é enviado sozinho.</p>
      </div>
      <div className="fp-seg" role="tablist">
        {([['agente', 'Agente'], ['listas', 'Listas'], ['buscar', 'Busca manual'], ['disparos', 'Disparos']] as const).map(([k, label]) => (
          <button key={k} role="tab" className={tab === k ? 'on' : ''} onClick={() => go(k)}>{label}</button>
        ))}
      </div>
      {tab === 'disparos' ? <FolegoBlast /> : tab === 'listas' ? <Lists open={open} setOpen={setOpen} /> : tab === 'agente' ? <Agent onDone={(id) => (setOpen(id), navigate('prospecting/listas'))} /> : <Search onSaved={(id) => (setOpen(id), navigate('prospecting/listas'))} />}
    </div>
  );
}

/** Um botão só: o agente busca, salva a lista, lê o site de cada empresa, anota no contato e escreve a mensagem. */
function Agent({ onDone }: { onDone: (listId: string) => void }) {
  const config = useLoad(() => api.get<any>('/api/folego/prospect/config'), []);
  const [term, setTerm] = useState(() => localStorage.getItem('fp.term') ?? '');
  const [city, setCity] = useState(() => localStorage.getItem('fp.city') ?? '');
  const [pitch, setPitch] = useState(() => localStorage.getItem('fp.pitch') ?? '');
  const [limit, setLimit] = useState('15');
  const [step, setStep] = useState('');
  const busy = !!step;
  const source = config.data?.google ? 'google' : 'osm';
  const run = async () => {
    localStorage.setItem('fp.term', term);
    localStorage.setItem('fp.city', city);
    localStorage.setItem('fp.pitch', pitch);
    setStep('Buscando empresas…');
    try {
      const r = await api.post<any>('/api/folego/prospect/agent', { source, term, city, limit: Number(limit) });
      if (!r.saved) {
        toast(r.found ? 'Todas as empresas achadas já estão no CRM. Tente outra cidade ou outro tipo de empresa.' : 'Não achei empresas. Tente outro termo ou cidade.');
        return;
      }
      let left = r.saved;
      let done = 0;
      while (left > 0) {
        setStep(`Pesquisando as empresas… ${done} de ${r.saved}`);
        const b = await api.post<any>(`/api/folego/prospect/lists/${r.list_id}/research`, { pitch });
        done += b.done + b.failed;
        if (b.left === left || (!b.done && !b.failed)) break;
        left = b.left;
      }
      toast(`Pronto: ${r.saved} empresa(s) pesquisadas, com nota no contato e mensagem escrita`);
      onDone(r.list_id);
    } catch (e) {
      toast((e as Error).message || 'O agente parou. Veja a lista: o que já foi pesquisado ficou salvo.');
    } finally {
      setStep('');
    }
  };
  return (
    <div className="fp-card fp-agent">
      <h3>Rodar o agente</h3>
      <p className="muted small">Ele busca no {source === 'google' ? 'Google Maps' : 'OpenStreetMap'}, ignora quem já é contato, lê o site de cada empresa, grava uma nota na ficha e escreve a primeira mensagem. As melhores (maior fit) aparecem primeiro.</p>
      <div className="fp-agent-grid">
        <Field label="Tipo de empresa"><Input value={term} onChange={setTerm} placeholder="metalúrgica" /></Field>
        <Field label="Cidade"><Input value={city} onChange={setCity} placeholder="Joinville, SC" /></Field>
      </div>
      <Field label="O que você oferece" hint="Uma frase. O agente usa isso para decidir o fit e escrever a mensagem.">
        <Input value={pitch} onChange={setPitch} placeholder="Gerar pedidos de orçamento para a sua empresa com anúncios" />
      </Field>
      <Field label="Quantas empresas">
        <Select value={limit} onChange={setLimit} options={[['10', '10 empresas'], ['15', '15 empresas'], ['20', '20 empresas'], ['30', '30 empresas (leva uns 3 min)']]} />
      </Field>
      <button className="btn fp-go" disabled={busy || !term.trim() || !city.trim()} onClick={() => void run()}>{busy ? step : 'Rodar agente'}</button>
      {busy && <p className="muted small">Pode deixar a tela aberta. Se fechar, o que já foi pesquisado fica salvo na lista.</p>}
    </div>
  );
}

function Search({ onSaved }: { onSaved: (listId: string) => void }) {
  const config = useLoad(() => api.get<any>('/api/folego/prospect/config'), []);
  const pipelines = useLoad(() => api.get<any[]>('/api/pipelines'), []);
  const [picked_source, setSource] = useState('');
  const [term, setTerm] = useState('');
  const [city, setCity] = useState('');
  const [key, setKey] = useState('');
  const [rows, setRows] = useState<any[] | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [listName, setListName] = useState('');
  const [pipeline, setPipeline] = useState('');
  const [stage, setStage] = useState('');
  const [tag, setTag] = useState('');
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    await act(fn);
    setBusy(false);
  };
  const show = (list: any[], name: string) => {
    setRows(list);
    setListName(name);
    setPicked(new Set(list.flatMap((r, i) => (r.known || (!r.phone && !r.email && !r.instagram) ? [] : [i]))));
  };
  const search = (body: object, name: string) =>
    run(async () => {
      setRows(null);
      show((await api.post<any>('/api/folego/prospect/search', body)).rows, name);
    });
  const upload = async (file?: File) => {
    if (file) await search({ source: 'list', csv: await readCsvFile(file) }, `Lista ${file.name.replace(/\.csv$/i, '')}`);
  };
  const saveKey = (clear = false) =>
    run(async () => {
      await api.put('/api/folego/prospect/config', { google_key: clear ? '' : key });
      setKey('');
      config.reload();
    });
  const save = () =>
    run(async () => {
      const chosen = rows!.filter((_, i) => picked.has(i));
      const r = await api.post<any>('/api/folego/prospect/import', { rows: chosen, list_name: listName.trim() || 'Minha lista', pipeline_id: pipeline, stage_id: stage || stages[0]?.id || '', tag });
      toast(`Lista salva: ${chosen.length} empresa(s)${r.created ? `, ${r.created} nova(s) no CRM` : ''}`);
      onSaved(r.list_id);
    });
  const toggle = (i: number, on: boolean) => {
    const next = new Set(picked);
    if (on) next.add(i);
    else next.delete(i);
    setPicked(next);
  };
  const source = picked_source || (config.data?.google ? 'google' : 'osm');
  const stages: any[] = (pipelines.data ?? []).find((p) => p.id === pipeline)?.stages ?? [];
  const needsKey = source === 'google' && !config.data?.google;
  const count = (f: (r: any) => boolean) => (rows ?? []).filter(f).length;

  return (
    <>
      <div className="fp-card">
        <div className="fp-seg">
          {SOURCES.map(([k, label]) => (
            <button key={k} className={source === k ? 'on' : ''} onClick={() => (setSource(k), setRows(null))}>{label}</button>
          ))}
        </div>
        {source === 'list' ? (
          <Field label="Arquivo CSV (no Excel: Salvar como → CSV)" hint="Colunas: nome (ou empresa), telefone, email, site, instagram, endereco, cidade. Só o nome é obrigatório; até 500 linhas.">
            <input type="file" accept=".csv,text/csv" onChange={(e) => (void upload(e.target.files?.[0]), (e.target.value = ''))} />
          </Field>
        ) : needsKey ? (
          config.data?.can_configure ? (
            <Field label="Chave da API do Google Places" hint="Crie no Google Cloud Console e ative a “Places API (New)”. O Google exige cartão e cobra o que passar da cota grátis. Ou use o OpenStreetMap, que é grátis.">
              <div className="fp-row" style={{ marginTop: 0 }}>
                <Input type="password" value={key} onChange={setKey} />
                <button className="btn fp-go" disabled={busy || !key.trim()} onClick={() => saveKey()}>Salvar chave</button>
              </div>
            </Field>
          ) : (
            <p className="muted">Peça ao administrador para cadastrar a chave do Google, ou use o OpenStreetMap.</p>
          )
        ) : (
          <form className="fp-row" onSubmit={(e) => (e.preventDefault(), void search({ source, term, city }, `${term.trim()} · ${city.trim()}`))}>
            <Field label="Tipo de empresa">
              <Input value={term} onChange={setTerm} placeholder="metalúrgica" />
            </Field>
            <Field label="Cidade">
              <Input value={city} onChange={setCity} placeholder="Joinville, SC" />
            </Field>
            <button className="btn fp-go" style={{ marginBottom: 12 }} disabled={busy || !term.trim() || !city.trim()}>Buscar</button>
          </form>
        )}
        {!needsKey && source !== 'list' && (
          <p className="muted small" style={{ margin: '4px 0 0' }}>
            {source === 'google' ? 'Até 60 resultados por busca. Os termos do Google limitam guardar esses dados no seu sistema.' : 'Dados © colaboradores do OpenStreetMap. Muitas empresas brasileiras não têm telefone lá.'}
            {source === 'google' && config.data?.can_configure && <> · <a href="#" onClick={(e) => (e.preventDefault(), void saveKey(true))}>remover chave</a></>}
          </p>
        )}
        {busy && <Spinner />}
      </div>

      {rows && (
        <div className="fp-card">
          {!rows.length ? (
            <Empty>Nenhuma empresa encontrada. Tente outro termo ou outra cidade.</Empty>
          ) : (
            <>
              <div className="fp-chips">
                <span className="fp-chip"><b>{rows.length}</b> empresas</span>
                <span className="fp-chip g"><b>{count((r) => isMobile(r.phone))}</b> com WhatsApp provável</span>
                <span className="fp-chip"><b>{count((r) => r.phone && !isMobile(r.phone))}</b> só telefone fixo</span>
                <span className="fp-chip"><b>{count((r) => r.email)}</b> com e-mail</span>
                <span className="fp-chip"><b>{count((r) => /^https?:/.test(r.website))}</b> com site</span>
                <span className="fp-chip"><b>{count((r) => r.known)}</b> já são contato</span>
              </div>
              <div className="fp-scroll">
                <table className="t">
                  <thead>
                    <tr>
                      <th><Check checked={picked.size === rows.length} onChange={(v) => setPicked(new Set(v ? rows.map((_, i) => i) : []))} label="" aria="Marcar todas" /></th>
                      <th>Empresa</th><th>Contato</th><th>Site</th><th>Instagram</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r, i) => (
                      <tr key={i}>
                        <td><Check checked={picked.has(i)} onChange={(v) => toggle(i, v)} label="" /></td>
                        <td>
                          <strong>{r.name}</strong>
                          <div className="muted small">{[r.known ? 'já é contato' : '', r.city || r.address].filter(Boolean).join(' · ')}</div>
                        </td>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          {r.phone ? <><a href={`https://wa.me/${r.phone.replace(/\D/g, '')}`} target="_blank" rel="noopener noreferrer">{r.phone}</a><span className={`fp-tag ${isMobile(r.phone) ? 'wa' : ''}`}>{isMobile(r.phone) ? 'WhatsApp' : 'fixo'}</span></> : '–'}
                          {r.email && <div className="muted small">{r.email}</div>}
                        </td>
                        <td>{/^https?:\/\//.test(r.website) ? <a href={r.website} target="_blank" rel="noopener noreferrer">abrir ↗</a> : r.website || '–'}</td>
                        <td>{r.instagram ? <a href={`https://instagram.com/${r.instagram}`} target="_blank" rel="noopener noreferrer">@{r.instagram}</a> : '–'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="fp-save">
                <div className="fp-name"><Input value={listName} onChange={setListName} placeholder="Nome da lista" aria-label="Nome da lista" /></div>
                <button className="btn" disabled={busy || !picked.size} onClick={save}>Salvar lista com {picked.size} empresa(s)</button>
              </div>
              <details className="fp-more">
                <summary>Opções: colocar no funil e etiqueta extra</summary>
                <Field label="Funil (opcional)">
                  <Select value={pipeline} onChange={(v) => (setPipeline(v), setStage(''))} options={[['', 'Só salvar como contato'], ...(pipelines.data ?? []).map((p) => [p.id, p.name] as [string, string])]} />
                </Field>
                {pipeline && (
                  <Field label="Etapa" hint="Automações ligadas a “oportunidade criada” vão rodar para essas empresas.">
                    <Select value={stage || stages[0]?.id || ''} onChange={setStage} options={stages.map((s) => [s.id, s.name] as [string, string])} />
                  </Field>
                )}
                <Field label="Etiqueta extra (opcional)">
                  <Input value={tag} onChange={setTag} placeholder="metalurgia-joinville" />
                </Field>
              </details>
            </>
          )}
        </div>
      )}
    </>
  );
}

function Lists({ open, setOpen }: { open: string; setOpen: (id: string) => void }) {
  const data = useLoad(() => api.get<any>('/api/folego/prospect/lists'), [open]);
  const lists: any[] = data.data?.lists ?? [];
  if (open) return <ListView id={open} name={lists.find((l) => l.id === open)?.name ?? 'Lista'} used={data.data?.approached_24h ?? 0} back={() => (setOpen(''), data.reload())} />;
  if (data.loading && !data.data) return <Spinner />;
  if (!lists.length) return <div className="fp-card"><Empty action={<button className="btn" onClick={() => navigate('prospecting')}>Buscar empresas</button>}>Nenhuma lista ainda. Busque empresas e salve a primeira.</Empty></div>;
  return (
    <div className="fp-lists">
      {lists.map((l) => (
        <button key={l.id} className="fp-card fp-list" onClick={() => setOpen(l.id)}>
          <h3>{l.name}</h3>
          <small>{l.total} empresa(s)</small>
          <div className="fp-bar">{STATUS.map(([k, , color]) => (l.counts[k] ? <i key={k} style={{ width: `${(l.counts[k] / l.total) * 100}%`, background: color }} /> : null))}</div>
          <div className="fp-legend">{STATUS.filter(([k]) => l.counts[k]).map(([k, label, color]) => <span key={k}><span className="fp-dot" style={{ background: color }} />{l.counts[k]} {label.toLowerCase()}</span>)}</div>
        </button>
      ))}
    </div>
  );
}

function ListView({ id, name, used, back }: { id: string; name: string; used: number; back: () => void }) {
  const leads = useLoad(() => api.get<any[]>(`/api/folego/prospect/lists/${id}/leads`), [id]);
  const [filter, setFilter] = useState('todos');
  const [pitch, setPitchRaw] = useState(() => localStorage.getItem('fp.pitch') ?? '');
  const setPitch = (v: string) => (localStorage.setItem('fp.pitch', v), setPitchRaw(v));
  const all: any[] = leads.data ?? [];
  const shown = all.filter((l) => filter === 'todos' || l.status === filter);
  const [researching, setResearching] = useState(false);
  const pending = all.filter((l) => !l.researched_at && l.status === 'novo').length;
  const researchBatch = async () => {
    setResearching(true);
    const r = await act(() => api.post<any>(`/api/folego/prospect/lists/${id}/research`, { pitch }));
    setResearching(false);
    if (r) toast(`${r.done} pesquisada(s)${r.failed ? `, ${r.failed} com erro` : ''}${r.left ? ` · faltam ${r.left}` : ''}`);
    leads.reload();
  };
  const remove = () => {
    if (confirm(`Apagar a lista “${name}”? Os contatos no CRM continuam.`)) void act(async () => (await api.del(`/api/folego/prospect/lists/${id}`), back()));
  };
  return (
    <>
      <div className="fp-card">
        <div className="fp-lead-top">
          <div><h4 style={{ margin: 0, fontSize: 17 }}>{name}</h4><small className="muted">{all.length} empresa(s) · {used} abordada(s) nas últimas 24 h</small></div>
          <div className="fp-actions"><button className="btn secondary" onClick={back}>← Listas</button><button className="btn secondary" onClick={remove}>Apagar lista</button></div>
        </div>
        <Field label="O que você oferece (a IA usa isso para escrever a mensagem)" hint="Ex.: tráfego pago para metalúrgicas gerarem pedidos de orçamento. Uma frase basta.">
          <Input value={pitch} onChange={setPitch} placeholder="Gerar pedidos de orçamento para a sua empresa com anúncios" />
        </Field>
        <div className="fp-actions" style={{ marginBottom: 12 }}>
          <button className="btn" disabled={researching || !pending} onClick={researchBatch}>{researching ? 'Pesquisando… (pode levar 1 minuto)' : pending ? `Pesquisar as próximas ${Math.min(10, pending)} empresas` : 'Todas as novas já foram pesquisadas'}</button>
          <span className="muted small">O agente lê o site de cada empresa e diz quem ela é, o que falta e o melhor gancho. As melhores aparecem primeiro.</span>
        </div>
        <div className="fp-note">Instagram: envie à mão, poucas por dia e com mensagens diferentes. A API oficial do Instagram não permite mandar mensagem para quem nunca falou com você, e enviar em massa por fora dela pode bloquear a conta.</div>
      </div>
      <div className="fp-filters">
        {[['todos', 'Todas'], ...STATUS.map(([k, label]) => [k, label])].map(([k, label]) => (
          <button key={k} className={filter === k ? 'on' : ''} onClick={() => setFilter(k)}>{label}{k !== 'todos' ? ` (${all.filter((l) => l.status === k).length})` : ` (${all.length})`}</button>
        ))}
      </div>
      {leads.loading && !leads.data ? <Spinner /> : !shown.length ? <div className="fp-card"><Empty>Nenhuma empresa nesse filtro.</Empty></div> : shown.map((l) => <Lead key={l.id} lead={l} pitch={pitch} onChange={leads.reload} />)}
    </>
  );
}

function Lead({ lead, pitch, onChange }: { lead: any; pitch: string; onChange: () => void }) {
  const [typed, setText] = useState<string | null>(null);
  const [channel, setChannel] = useState(lead.instagram ? 'instagram' : lead.phone ? 'whatsapp' : 'instagram');
  const [busy, setBusy] = useState(false);
  const [ig, setIg] = useState('');
  const patch = (body: object, ok?: string) => act(async () => (await api.patch(`/api/folego/prospect/leads/${lead.id}`, body), onChange()), ok);
  const write = async () => {
    setBusy(true);
    const r = await act(() => api.post<any>(`/api/folego/prospect/leads/${lead.id}/message`, { channel, pitch }));
    setBusy(false);
    if (r) setText(r.text);
  };
  const findIg = async () => {
    setBusy(true);
    await act(async () => (await api.post(`/api/folego/prospect/leads/${lead.id}/find-instagram`), onChange()));
    setBusy(false);
  };
  let r: any = null;
  try {
    r = lead.research ? JSON.parse(lead.research) : null;
  } catch {
    r = null;
  }
  // A mensagem que o agente já escreveu aparece pronta; se você editar ou pedir outra, vale a sua.
  const text = typed ?? r?.mensagem ?? '';
  const research = async () => {
    setBusy(true);
    const out = await act(() => api.post<any>(`/api/folego/prospect/leads/${lead.id}/research`, { pitch }));
    setBusy(false);
    if (out) (setChannel(out.research.melhor_canal === 'email' ? 'email' : out.research.melhor_canal === 'instagram' && out.instagram ? 'instagram' : 'whatsapp'), onChange());
  };
  const target = channel === 'whatsapp' && lead.phone ? `https://wa.me/${lead.phone.replace(/\D/g, '')}?text=${encodeURIComponent(text)}` : channel === 'instagram' && lead.instagram ? `https://ig.me/m/${lead.instagram}` : '';
  const st = STATUS.find(([k]) => k === lead.status);
  return (
    <div className="fp-card fp-lead">
      <div className="fp-lead-top">
        <div><h4>{lead.name}</h4><small>{[lead.city, lead.note].filter(Boolean).join(' · ')}</small></div>
        <div className="fp-actions"><Badge tone={lead.status === 'reuniao' ? 'green' : lead.status === 'descartado' ? 'red' : lead.status === 'novo' ? 'gray' : 'blue'}>{st?.[1]}</Badge>
          <Select value={lead.status} onChange={(v) => void patch({ status: v })} options={STATUS.map(([k, label]) => [k, label] as [string, string])} /></div>
      </div>
      <div className="fp-links">
        {lead.phone && <a href={`https://wa.me/${lead.phone.replace(/\D/g, '')}`} target="_blank" rel="noopener noreferrer">{lead.phone}{isMobile(lead.phone) ? ' (WhatsApp)' : ' (fixo)'}</a>}
        {lead.email && <span>{lead.email}</span>}
        {/^https?:\/\//.test(lead.website) && <a href={lead.website} target="_blank" rel="noopener noreferrer">site ↗</a>}
        {lead.instagram ? <a href={`https://instagram.com/${lead.instagram}`} target="_blank" rel="noopener noreferrer">@{lead.instagram}</a> : (
          <span className="fp-actions">
            {/^https?:\/\//.test(lead.website) && <button className="btn secondary" disabled={busy} onClick={findIg}>Achar Instagram no site</button>}
            <Input value={ig} onChange={setIg} placeholder="@ do Instagram" style={{ width: 150 }} onKeyDown={(e) => e.key === 'Enter' && ig.trim() && void patch({ instagram: ig })} />
          </span>
        )}
      </div>
      {r ? (
        <div className="fp-research">
          <div className="fp-lead-top">
            <strong>Pesquisa</strong>
            <span><Badge tone={lead.fit >= 70 ? 'green' : lead.fit >= 40 ? 'yellow' : 'gray'}>fit {lead.fit}</Badge> <small className="muted">confiança {r.confianca} · fonte: {r.fonte}</small></span>
          </div>
          <p>{r.resumo}</p>
          {!!r.sinais?.length && <ul>{r.sinais.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul>}
          {r.dor_provavel && <p><b>Dor provável:</b> {r.dor_provavel}</p>}
          {r.gancho && <p><b>Gancho:</b> {r.gancho}</p>}
          <small className="muted">{r.motivo_fit} · melhor canal: {r.melhor_canal}</small>
        </div>
      ) : null}
      <div className="fp-actions">
        <button className="btn secondary" disabled={busy} onClick={research}>{r ? 'Pesquisar de novo' : 'Pesquisar empresa'}</button>
        <Select value={channel} onChange={setChannel} options={[['whatsapp', 'WhatsApp'], ['instagram', 'Instagram (direct)'], ['email', 'E-mail']]} />
        <button className="btn" disabled={busy} onClick={write}>{text ? 'Escrever outra' : 'Escrever mensagem com IA'}</button>
      </div>
      {text && (
        <div className="fp-msg">
          <textarea value={text} onChange={(e) => setText(e.target.value)} aria-label="Mensagem" />
          <div className="fp-actions">
            <button className="btn secondary" onClick={() => void copy(text)}>Copiar</button>
            {target ? <a className="btn" href={target} target="_blank" rel="noopener noreferrer" onClick={() => void copy(text)}>{channel === 'whatsapp' ? 'Abrir no WhatsApp' : 'Abrir direct (mensagem copiada)'}</a> : channel !== 'email' && <span className="muted small">Falta {channel === 'whatsapp' ? 'o telefone' : 'o @ do Instagram'}.</span>}
            {lead.status === 'novo' && <button className="btn secondary" onClick={() => void patch({ status: 'abordado' }, 'Marcada como abordada')}>Marcar como abordada</button>}
          </div>
        </div>
      )}
    </div>
  );
}
