import { Fragment, useState } from 'react';
import { api, ago, dt, money, name } from '../api';
import { Icon } from '../icons';
import { Link, Modal, Spinner, act, useLoad } from '../ui';
import './LeadModal.css';

// Fork Fôlego: ficha rápida do lead em pop-up, sem sair de Conversas. Textos em português direto (fora do i18n).
// i18n-ignore
const TXT = {
  title: 'Ficha do lead', full: 'Abrir ficha completa', back: 'Voltar', note: 'Anote algo sobre este lead…', save: 'Salvar nota',
  next: 'Próxima ação', noTask: 'Nada agendado', taskPh: 'Ex.: ligar para o lead', add: 'Agendar', done: 'Concluir',
  info: 'Dados', phone: 'Telefone', email: 'E-mail', source: 'Origem', campaign: 'Campanha', adset: 'Conjunto', ad: 'Anúncio', value: 'Valor do negócio', tags: 'Tags', stage: 'Etapa do funil',
  noDeal: 'Este lead ainda não está no funil.', addDeal: 'Colocar no funil', history: 'Histórico', all: 'Tudo', notes: 'Notas', msgs: 'Mensagens', changes: 'Mudanças',
  empty: 'Nada por aqui ainda.', noteTag: 'Nota', last: 'Última:',
};

/** Campanha, conjunto e anúncio de um clique. Registros antigos só têm a frase do histórico. */
function adOf(activity: any): { campaign?: string; adset?: string; ad?: string } {
  if (activity.data?.ad) return activity.data;
  const part = (re: RegExp) => String(activity.summary).match(re)?.[1];
  return { campaign: part(/campanha “(.*)”$/), ad: part(/anúncio “(.*?)”(?: · |$)/) };
}

type Kind = 'note' | 'msg' | 'change';
type Item = { id: string; kind: Kind; at: string; title: string; text?: string };

/** Notas, mudanças e mensagens numa linha só; as mensagens do mesmo dia viram um único bloco. */
function timeline(contact: any, messages: any[]): Item[] {
  const items: Item[] = contact.notes.map((n: any) => ({ id: n.id, kind: 'note' as const, at: n.created_at, title: n.user_name ? `${TXT.noteTag} · ${n.user_name}` : TXT.noteTag, text: n.body }));
  for (const a of contact.activities as any[]) {
    if (a.type === 'note.added' || /\.(sent|received)$/.test(a.type)) continue;
    items.push({ id: a.id, kind: 'change', at: a.created_at, title: a.summary });
  }
  const days = new Map<string, any[]>();
  for (const m of messages) {
    const day = new Date(m.created_at).toDateString();
    days.set(day, [...(days.get(day) ?? []), m]);
  }
  for (const [day, list] of days) {
    const last = list[list.length - 1];
    const body = String(last.body ?? '').trim();
    items.push({ id: `m-${day}`, kind: 'msg', at: last.created_at, title: `${list.length} ${list.length === 1 ? 'mensagem' : 'mensagens'}`, text: body ? `${TXT.last} “${body.slice(0, 140)}${body.length > 140 ? '…' : ''}”` : undefined });
  }
  items.push({ id: 'created', kind: 'change', at: contact.created_at, title: 'Lead criado' });
  return items.sort((a, b) => b.at.localeCompare(a.at));
}

const ICON: Record<Kind, string> = { note: 'edit', msg: 'conversations', change: 'check' };

export function LeadModal({ contactId, onClose }: { contactId: string; onClose: () => void }) {
  const contact = useLoad(() => api.get<any>(`/api/contacts/${contactId}`), [contactId]);
  const messages = useLoad(() => api.get<any[]>(`/api/contacts/${contactId}/messages`), [contactId]);
  const deals = useLoad(() => api.get<any[]>(`/api/opportunities?contact_id=${contactId}&status=all`), [contactId]);
  const pipelines = useLoad(() => api.get<any[]>('/api/pipelines'), []);
  const [note, setNote] = useState('');
  const [task, setTask] = useState({ title: '', due_at: '' });
  const [show, setShow] = useState<'all' | Kind>('all');
  const c = contact.data;

  // activities vêm da mais nova para a mais antiga: o último anúncio clicado.
  const clicked = (c?.activities ?? []).find((a: any) => a.type === 'ads.message');
  const ad = clicked ? adOf(clicked) : null;
  const deal = deals.data?.find((o) => o.status === 'open') ?? deals.data?.[0];
  const pipe = pipelines.data?.find((p) => p.id === deal?.pipeline_id) ?? pipelines.data?.[0];
  const open = (c?.tasks ?? []).filter((x: any) => !x.done);
  const items = c ? timeline(c, messages.data ?? []).filter((i) => show === 'all' || i.kind === show) : [];

  const saveNote = async () => {
    if (!note.trim()) return;
    if (await act(() => api.post(`/api/contacts/${contactId}/notes`, { body: note.trim() }))) (setNote(''), contact.reload());
  };
  const addTask = async () => {
    const due_at = task.due_at ? new Date(task.due_at).toISOString() : null;
    if (await act(() => api.post('/api/tasks', { title: task.title.trim(), due_at, contact_id: contactId }))) (setTask({ title: '', due_at: '' }), contact.reload());
  };

  return (
    <Modal title={TXT.title} onClose={onClose} className="lead-modal">
      {!c ? (
        <Spinner />
      ) : (
        <>
          <header className="lead-head">
            <div>
              <h2>{name(c)}</h2>
              <p>{[c.phone, c.source && `veio de ${c.source}`, `criado ${ago(c.created_at)}`].filter(Boolean).join(' · ')}</p>
            </div>
            <div className="lead-actions">
              <button className="btn" onClick={onClose}>
                <Icon name="conversations" size={16} /> {TXT.back}
              </button>
              {c.phone && (
                <a className="btn secondary" href={`tel:${c.phone}`}>
                  <Icon name="phone" size={16} /> Ligar
                </a>
              )}
            </div>
          </header>

          <section className="lead-stages" aria-label={TXT.stage}>
            {deal ? (
              pipe?.stages.map((s: any) => (
                <button key={s.id} className={s.id === deal.stage_id ? 'on' : ''} aria-pressed={s.id === deal.stage_id} onClick={() => act(() => api.patch(`/api/opportunities/${deal.id}`, { stage_id: s.id })).then(() => (deals.reload(), contact.reload()))}>
                  {s.name}
                </button>
              ))
            ) : (
              <>
                <span>{TXT.noDeal}</span>
                {pipe && (
                  <button className="lead-add" onClick={() => act(() => api.post('/api/opportunities', { pipeline_id: pipe.id, contact_id: contactId })).then(() => deals.reload())}>
                    + {TXT.addDeal}
                  </button>
                )}
              </>
            )}
          </section>

          <div className="lead-grid">
            <aside>
              <div className="lead-card">
                <h4>{TXT.next}</h4>
                {open.length === 0 && <p className="lead-muted">{TXT.noTask}</p>}
                {open.map((x: any) => (
                  <label key={x.id} className="lead-task">
                    <input type="checkbox" aria-label={TXT.done} onChange={() => act(() => api.patch(`/api/tasks/${x.id}`, { done: true })).then(() => contact.reload())} />
                    <span>
                      {x.title}
                      {x.due_at && <small>{dt(x.due_at)}</small>}
                    </span>
                  </label>
                ))}
                <input value={task.title} onChange={(e) => setTask({ ...task, title: e.target.value })} placeholder={TXT.taskPh} aria-label={TXT.next} />
                <input type="datetime-local" value={task.due_at} onChange={(e) => setTask({ ...task, due_at: e.target.value })} aria-label="Quando" />
                <button className="btn secondary" disabled={!task.title.trim()} onClick={addTask}>
                  {TXT.add}
                </button>
              </div>
              <div className="lead-card">
                <h4>{TXT.info}</h4>
                <dl>
                  <dt>{TXT.phone}</dt>
                  <dd>{c.phone || '–'}</dd>
                  {c.email && (
                    <>
                      <dt>{TXT.email}</dt>
                      <dd>{c.email}</dd>
                    </>
                  )}
                  <dt>{TXT.source}</dt>
                  <dd>{c.source || '–'}</dd>
                  {ad &&
                    (['campaign', 'adset', 'ad'] as const).map(
                      (k) =>
                        ad[k] && (
                          <Fragment key={k}>
                            <dt>{TXT[k]}</dt>
                            <dd>{ad[k]}</dd>
                          </Fragment>
                        ),
                    )}
                  {deal && deal.value > 0 && (
                    <>
                      <dt>{TXT.value}</dt>
                      <dd>{money(deal.value, deal.currency)}</dd>
                    </>
                  )}
                  <dt>{TXT.tags}</dt>
                  <dd className="lead-tags">{c.tags?.length ? c.tags.map((x: string) => <span key={x}>{x}</span>) : '–'}</dd>
                </dl>
                <Link to={`contacts/${c.id}`}>{TXT.full}</Link>
              </div>
            </aside>

            <main className="lead-card">
              <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder={TXT.note} aria-label={TXT.note} />
              <div className="lead-bar">
                <nav aria-label={TXT.history}>
                  {(
                    [
                      ['all', TXT.all],
                      ['note', TXT.notes],
                      ['msg', TXT.msgs],
                      ['change', TXT.changes],
                    ] as const
                  ).map(([k, label]) => (
                    <button key={k} className={show === k ? 'on' : ''} aria-pressed={show === k} onClick={() => setShow(k)}>
                      {label}
                    </button>
                  ))}
                </nav>
                <button className="btn small" disabled={!note.trim()} onClick={saveNote}>
                  {TXT.save}
                </button>
              </div>
              <ol className="lead-time">
                {items.map((i) => (
                  <li key={i.id} className={`k-${i.kind}`}>
                    <span className="dot">
                      <Icon name={ICON[i.kind] as any} size={14} />
                    </span>
                    <div>
                      <strong>{i.title}</strong>
                      <time>{dt(i.at)}</time>
                      {i.text && <p>{i.text}</p>}
                    </div>
                  </li>
                ))}
              </ol>
              {!items.length && <p className="lead-muted">{TXT.empty}</p>}
            </main>
          </div>
        </>
      )}
    </Modal>
  );
}
