import { useEffect, useRef, useState } from 'react';
import { Icon, channelIcon } from '../icons';
import { api, ago, dt, msgStatus, name } from '../api';
import { act, Badge, confirmAsk, Empty, Input, pressable, Spinner, toast, useLoad } from '../ui';
import { useSession, can } from '../session';
import { fmtTime } from '../i18n';
import { MsgTicks, WaAvatar, dayLabel } from './WaChat';
import { useT } from '../i18n';
import { lazyPages } from '../lazy';
import { Composer } from './Contacts';
import { AiComposerAddon, isBotMessage } from './AiAssistant';
import { MessageMedia, useMetaComposer } from './MetaInbox';
import { CallInfo } from './Calls';
import { messageText } from './EmailBuilder';
import { MailEngagement } from './MailEngagement';
import { InboxFilters, inboxFilterQs, type InboxFilterValue } from './InboxFilters';
import { MailBadges, MailMessageExtras, MailThreadPanel, MailboxBar } from './Mailboxes';
import { publishSelection } from '../xr/selection';
import { DRAFT_CHANNELS, DraftBubbleActions, pendingDraft } from './MsgDrafts';
import { Slot } from '../slots';
import { StartConversation } from './ConvStart';
import { LeadModal } from './LeadModal';
import { AiStrip, AiSwitch, useWaAi } from './InboxAi';
import './inbox-clean.css';
import { BulkBar, CollisionBanner, type FeedItem, NoteComposer, ShortcutHelp, ThreadBar, TimelineEntry, ViewRail, ViewSelect, initialView, mergeFeed, rememberView, useInboxShortcuts, useTeamInbox } from './TeamInboxKit';
import { PropostasJanela, useProposta } from './FolegoProposta'; // Fork

const { TeamInboxModal } = lazyPages(() => import('./TeamInboxSettings'), 'TeamInboxModal');

/** Fecha o menu ⋯ depois de escolher um item. */
const closeMenu = (e: { currentTarget: HTMLElement }) => e.currentTarget.closest('details')?.removeAttribute('open');

/** Fork: logo do WhatsApp (o ícone do canal é um balão e parece SMS). */
const WaLogo = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38a9.9 9.9 0 0 0 4.74 1.21c5.46 0 9.91-4.45 9.91-9.91S17.5 2 12.04 2zm0 18.15a8.2 8.2 0 0 1-4.19-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.26 8.26 0 0 1-1.26-4.38c0-4.54 3.7-8.24 8.24-8.24s8.24 3.7 8.24 8.24-3.7 8.24-8.24 8.24zm4.52-6.16c-.25-.12-1.47-.72-1.69-.81-.23-.08-.39-.12-.56.12-.17.25-.64.81-.78.97-.14.17-.29.19-.54.06-.25-.12-1.05-.39-1.99-1.23-.74-.66-1.23-1.47-1.38-1.72-.14-.25-.02-.38.11-.51.11-.11.25-.29.37-.43s.17-.25.25-.41c.08-.17.04-.31-.02-.43s-.56-1.34-.76-1.84c-.2-.48-.41-.42-.56-.43h-.48c-.17 0-.43.06-.66.31s-.86.85-.86 2.07.89 2.4 1.01 2.56c.12.17 1.75 2.67 4.23 3.74.59.26 1.05.41 1.41.52.59.19 1.13.16 1.56.1.48-.07 1.47-.6 1.67-1.18.21-.58.21-1.07.14-1.18s-.22-.16-.47-.28z" />
  </svg>
);

export function Conversations({ initial }: { initial?: string }) {
  const t = useT('inbox');
  const session = useSession();
  const [view, setViewState] = useState(initialView);
  const setView = (v: string) => (setViewState(v), rememberView(v), setChecked(new Set()));
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [help, setHelp] = useState(false);
  const [lead, setLead] = useState(''); // Fork: ficha do lead em pop-up
  const [team, setTeam] = useState<'' | 'rules' | 'me'>('');
  const [noteKey, setNoteKey] = useState(0);
  const [snoozeKey, setSnoozeKey] = useState(0);
  const searchRef = useRef<HTMLDivElement>(null);
  const [filter, setFilter] = useState('all');
  const [channel, setChannel] = useState('');
  const [q, setQ] = useState('');
  const [waNumber, setWaNumber] = useState(''); // Fork: filtro por número conectado
  const numbers = useLoad(() => api.get<{ id: string; label: string; phone: string }[]>('/api/conversations/wa-numbers'), []);
  const [mbx, setMbx] = useState({ mailbox: '', folder: '' });
  const [xf, setXf] = useState<InboxFilterValue>({ tag: '', pipeline_id: '', stage_id: '', owner: '' });
  const [sel, setSel] = useState(initial ?? '');
  const list = useLoad(() => api.get<any[]>(`/api/conversations?filter=${filter}&channel=${channel}&q=${encodeURIComponent(q)}${view !== 'all' ? `&view=${view}` : ''}${mbx.mailbox ? `&mailbox=${encodeURIComponent(mbx.mailbox)}&folder=${mbx.folder}` : ''}${inboxFilterQs(xf)}${waNumber ? `&wa_number=${waNumber}` : ''}`), [waNumber, filter, channel, q, mbx.mailbox, mbx.folder, view, inboxFilterQs(xf)]);
  const thread = useLoad(() => (sel ? api.get(`/api/conversations/${sel}/messages`) : Promise.resolve(null)), [sel]);
  const ai = useWaAi(sel, thread.data?.messages.length);
  const [bar, setBar] = useState(false); // Fork: barra de atendimento fica no menu "⋯"
  const meta = useMetaComposer(thread.data?.contact, thread.data?.messages);
  const draft = pendingDraft(thread.data?.messages);
  // Arbeitsfläche: the contact panel follows the open conversation (no-op elsewhere).
  useEffect(() => void (thread.data?.contact?.id && publishSelection({ contactId: thread.data.contact.id })), [thread.data?.contact?.id]);
  const templates = useLoad(() => api.get<any[]>('/api/templates'), []);
  const inbox = useTeamInbox(sel, list.reload, thread.reload);
  const tx = inbox.enabled && inbox.meta ? inbox.meta : null;
  const rows = list.data ?? [];
  const proposta = useProposta(); // Fork
  const [propostasDe, setPropostasDe] = useState<{ id: string; name: string } | null>(null);
  const row = rows.find((c) => c.id === sel);
  const toggle = (id: string) => setChecked((c) => (c.has(id) ? new Set([...c].filter((x) => x !== id)) : new Set([...c, id])));
  const quick = async (fn: () => Promise<unknown>) => {
    if (await act(fn)) inbox.refresh();
  };
  useInboxShortcuts(!!tx, {
    move: (d) => {
      const i = rows.findIndex((c) => c.id === sel);
      const next = rows[Math.min(rows.length - 1, Math.max(0, i < 0 ? (d > 0 ? 0 : rows.length - 1) : i + d))];
      if (next) setSel(next.id);
    },
    close: () => sel && inbox.state && quick(() => api.post(`/api/inbox/conversations/${sel}/status`, { status: inbox.state!.status === 'closed' ? 'open' : 'closed' })),
    mine: () => sel && quick(() => api.post(`/api/inbox/conversations/${sel}/assign`, { user_id: 'me' })),
    snooze: () => sel && setSnoozeKey((k) => k + 1),
    note: () => sel && setNoteKey((k) => k + 1),
    reply: () => document.querySelector<HTMLTextAreaElement>('.inbox .thread .composer textarea, .inbox .thread textarea:not(.tx-note-input)')?.focus(),
    toggle: () => sel && toggle(sel),
    search: () => searchRef.current?.querySelector('input')?.focus(),
    help: () => setHelp(true),
  });
  const box = useRef<HTMLDivElement>(null);
  // Scroll only the message pane, not the whole page.
  useEffect(() => {
    if (!box.current) return;
    box.current.scrollTop = box.current.scrollHeight;
    // Narrow windows scroll the whole conversation (web/src/ios/ios.css): start at the newest message and the composer.
    const pane = box.current.parentElement;
    if (pane && getComputedStyle(box.current).overflowY === 'visible' && pane.scrollHeight > pane.clientHeight) pane.scrollTop = pane.scrollHeight;
  }, [thread.data]);
  // Poll for new inbound messages.
  useEffect(() => {
    const timer = setInterval(() => {
      void list.reload();
      if (sel) void thread.reload();
    }, 20000);
    return () => clearInterval(timer);
  }, [sel]);

  const feedOf = (messages: any[]): FeedItem[] => (tx && inbox.state ? mergeFeed(messages, inbox.state.timeline) : messages.map((m) => ({ kind: 'message' as const, at: m.created_at as string, m })));
  const renderMessage = (m: any) => (
    <div key={m.id} className={`bubble ${m.direction} ch-${m.channel}${m.status === 'draft' ? ' draft' : ''}${isBotMessage(m) ? ' bot' : ''}${m.channel === 'call' ? ` call ${m.status}` : ''}`}>
      {isBotMessage(m) && (
        <div className="bot-tag">
          <Icon name="bot" size={12} /> {m.status === 'draft' ? t('KI-Entwurf') : t('KI-Assistent')}
        </div>
      )}
      {m.subject && (
        <>
          <strong>{m.subject}</strong>
          <br />
        </>
      )}
      {messageText(m.body)}
      <MessageMedia m={m} />
      {m.comment && <Slot name="inbox.message" message={m} onChanged={() => (thread.reload(), list.reload())} />}
      <MailMessageExtras m={m} contact={thread.data.contact} onChanged={() => (thread.reload(), list.reload())} />
      {m.channel === 'call' && <CallInfo m={m} />}
      <div className="meta wa-meta" title={`${dt(m.created_at)} · ${msgStatus(m.status)}`}>
        {m.channel !== 'whatsapp' && <Icon name={channelIcon(m.channel)} size={12} />}
        {m.source && m.source !== 'manuell' && m.source !== 'manual' && <span className="wa-src">{m.source}</span>}
        <MailEngagement m={m} />
        {m.error ? <span className="wa-err">{m.error}</span> : null}
        <span>{fmtTime(m.created_at)}</span>
        {m.direction === 'out' && m.status !== 'draft' && <MsgTicks status={m.status} label={msgStatus(m.status)} />}
      </div>
      {m.status === 'draft' && !m.mail && DRAFT_CHANNELS.includes(m.channel) && <DraftBubbleActions m={m} onChanged={() => (thread.reload(), list.reload())} />}
      {m.status === 'draft' && !m.mail && !DRAFT_CHANNELS.includes(m.channel) && (
        <div className="actions" style={{ marginTop: 6 }}>
          <button
            className="btn small"
            onClick={async () => {
              if (!confirmAsk(t('Entwurf jetzt an {to} senden?', { to: thread.data.contact.email || name(thread.data.contact) }))) return;
              const r = await act(() => api.post('/api/messages', { contact_id: thread.data.contact.id, channel: 'email', subject: m.subject, body: m.body }));
              if (r && r.status !== 'failed') {
                await api.del(`/api/messages/${m.id}`);
                toast(r.status === 'logged' ? t('Gespeichert (kein Versand-Anbieter eingerichtet)') : t('Gesendet'));
              } else if (r) toast(t('Nicht gesendet: {error}', { error: r.error }));
              thread.reload();
              list.reload();
            }}
          >
            {t('Senden')}
          </button>
          <button className="btn small secondary" onClick={async () => confirmAsk(t('Entwurf verwerfen?')) && (await act(() => api.del(`/api/messages/${m.id}`))) && (thread.reload(), list.reload())}>
            {t('Verwerfen')}
          </button>
        </div>
      )}
    </div>
  );

  return (
    <>
      <div className={`inbox${tx ? ' tx' : ''}${sel ? ' has-sel' : ''}`} data-tour="inbox">
        {tx && <ViewRail value={view} onChange={setView} counts={inbox.counts} meta={tx} />}
        <div className="list" data-tour="inbox-list">
          <div className="ci-head" data-tour="inbox-filters" ref={searchRef}>
            <div className="ci-title">
              <h1>{t('Konversationen')}</h1>
              {rows.length > 0 && <span className="ci-count">{rows.length}</span>}
              <span className="ci-grow" />
              {tx && (
                <button type="button" className="ci-icon" data-tour="inbox-availability" onClick={() => setTeam('me')} aria-label="Minha disponibilidade" /* i18n-ignore */ title="Minha disponibilidade">
                  <Icon name="calendars" size={15} />
                </button>
              )}
              {tx && can(session, 'settings') && (
                <button type="button" className="ci-icon" data-tour="inbox-settings" onClick={() => setTeam('rules')} aria-label={t('Team & Regeln')} title={t('Team & Regeln')}>
                  <Icon name="settings" size={16} />
                </button>
              )}
              <StartConversation onOpen={(id) => (setSel(id), list.reload())} />
            </div>
            <Input value={q} onChange={setQ} placeholder={t('Suchen…')} aria-label={t('Konversationen durchsuchen')} />
            <div className="ci-filters">
              {tx && <ViewSelect value={view} onChange={setView} counts={inbox.counts} meta={tx} />}
              <span data-tour="tab-unread" style={{ display: 'contents' }}>
                <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Status">
                <option value="all">Status{/* i18n-ignore */}</option>
                <option value="unread">{t('Neu')}</option>
                <option value="starred">★</option>
                <option value="drafts">{t('Entwürfe')}</option>
                <option value="spam">{t('Spam')}</option>
              </select>
              </span>
              {/* i18n-ignore */}
              <select value={channel} onChange={(e) => setChannel(e.target.value)} aria-label="Canal">
                <option value="">Canais{/* i18n-ignore */}</option>
                <option value="whatsapp">WhatsApp</option>
                <option value="instagram">Instagram</option>
                <option value="messenger">Messenger</option>
                {/* i18n-ignore */}
                <option value="email">E-mail</option>
                <option value="sms">SMS</option>
                <option value="chat">Chat{/* i18n-ignore */}</option>
              </select>
              {(numbers.data?.length ?? 0) > 1 && (
                <select value={waNumber} onChange={(e) => setWaNumber(e.target.value)} aria-label="Número" /* i18n-ignore */>
                  <option value="">Todos os números{/* i18n-ignore */}</option>
                  {numbers.data!.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.label || n.phone}
                    </option>
                  ))}
                </select>
              )}
              <InboxFilters value={xf} onChange={setXf} q={q} onOpen={setSel} />
            </div>
            <MailboxBar mailbox={mbx.mailbox} folder={mbx.folder} onChange={(mailbox, folder) => setMbx({ mailbox, folder })} />
          </div>
          {list.loading && !list.data ? (
            <Spinner />
          ) : list.data?.length ? (
            list.data.map((c) => (
              <div key={c.id} className={`item${c.id === sel ? ' on' : ''}${tx ? ' tx-item' : ''}`} aria-current={c.id === sel || undefined} {...pressable(() => setSel(c.id))}>
                {tx && (
                  <label className="tx-check" onClick={(e) => e.stopPropagation()} title={t('Für Sammelaktionen markieren (X)')}>
                    <input type="checkbox" checked={checked.has(c.id)} onChange={() => toggle(c.id)} aria-label={t('{name} auswählen', { name: name(c) })} />
                  </label>
                )}
                <div className="ci-row">
                  <WaAvatar label={name(c)} contactId={c.contact_id} />
                  <div className="ci-main">
                    <div className="ci-line">
                      <strong className="conv-name">
                        {c.starred ? '★ ' : ''}
                        {name(c)}
                      </strong>
                      {c.unread > 0 && <span className="ci-unread">{c.unread}</span>}
                      <span className="ci-time">{ago(c.last_message_at)}</span>
                    </div>
                    <div className="prev">{c.last_message}</div>
                    <MailBadges row={c} />
                    {(c.stage || c.contact_tags?.length > 0 || c.wa_number_label) && (
                      <div className="ci-chips">
                        {c.stage && <span className="ci-chip stage">{c.stage}</span>}
                        {c.contact_tags?.slice(0, 2).map((x: string) => (
                          <span key={x} className="ci-chip">
                            {x}
                          </span>
                        ))}
                        {c.wa_number_label && (
                          <span className="ci-chip ci-wa" title={c.wa_number_label}>
                            <WaLogo /> {c.wa_number_label}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ))
          ) : (
            <Empty learn>{t('Noch keine Konversationen.')}</Empty>
          )}
          {tx && checked.size > 0 && <BulkBar ids={[...checked]} meta={tx} onClear={() => setChecked(new Set())} onDone={() => (setChecked(new Set()), inbox.refresh())} />}
        </div>
        <div className="thread" data-tour="inbox-thread">
          {!sel || !thread.data ? (
            <Empty>{t('Konversation wählen.')}</Empty>
          ) : (
            <>
              <div className="wa-head ci-top">
                {/* Narrow windows show the list or the conversation, one at a time (web/src/ios/ios.css). */}
                <button className="btn small secondary inbox-back" onClick={() => setSel('')} aria-label={t('Zurück zur Liste')}>
                  ‹ {t('Liste')}
                </button>
                <WaAvatar label={name(thread.data.contact)} size={42} contactId={thread.data.contact.id} />
                <div className="grow">
                  <button type="button" className="conv-lead" onClick={() => setLead(thread.data.contact.id)}>
                    <strong>{name(thread.data.contact)}</strong>
                  </button>
                  <div className="muted small">
                    {thread.data.contact.phone || thread.data.contact.email} {thread.data.contact.dnd ? <Badge tone="red">DND</Badge> : null}
                  </div>
                </div>
                {row?.stage && <span className="ci-chip stage">{row.stage}</span>}
                {thread.data.contact.phone && <AiSwitch ai={ai} />}
                <button type="button" className="conv-ficha" onClick={() => setLead(thread.data.contact.id)}>
                  <Icon name="contacts" size={14} /> Ficha do lead {/* i18n-ignore */}
                </button>
                <details className="ci-menu" key={sel}>
                  {/* i18n-ignore */}
                  <summary aria-label="Mais opções">⋯</summary>
                  <div>
                    {proposta.data && (
                      <button type="button" onClick={(e) => (closeMenu(e), setPropostasDe({ id: thread.data.contact.id, name: name(thread.data.contact) }))}>
                        Orçamentos {/* i18n-ignore */}
                      </button>
                    )}
                    {tx && (
                      <button type="button" onClick={(e) => (closeMenu(e), setNoteKey((k) => k + 1))}>
                        Escrever nota interna {/* i18n-ignore */}
                      </button>
                    )}
                    {tx && (
                      <button type="button" onClick={(e) => (closeMenu(e), setBar(!bar))}>
                        {bar ? 'Esconder atendimento' : 'Responsável e status'} {/* i18n-ignore */}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={async (e) => {
                        closeMenu(e);
                        await api.patch(`/api/conversations/${sel}`, { starred: !thread.data.conversation.starred });
                        thread.reload();
                        list.reload();
                      }}
                    >
                      {thread.data.conversation.starred ? `★ ${t('Markiert')}` : `☆ ${t('Markieren')}`}
                    </button>
                    <button type="button" onClick={async (e) => (closeMenu(e), await api.patch(`/api/conversations/${sel}`, { unread: true }), setSel(''), list.reload())}>
                      {t('Ungelesen')}
                    </button>
                  </div>
                </details>
              </div>
              {tx && bar && inbox.state && <ThreadBar convId={sel} st={inbox.state} meta={tx} onChanged={inbox.refresh} snoozeKey={snoozeKey} />}
              <div className="msgs" ref={box} tabIndex={0} role="log" aria-label={t('Nachrichtenverlauf')}>
                {(() => {
                  let lastDay = '';
                  return feedOf(thread.data.messages).flatMap((item) => {
                    const day = new Date(item.at).toDateString();
                    const sep = day !== lastDay ? [<div key={`day-${day}`} className="wa-day">{dayLabel(item.at)}</div>] : [];
                    lastDay = day;
                    return [
                      ...sep,
                      item.kind === 'team' ? (
                        <TimelineEntry key={item.t.id} t={item.t} me={tx?.me ?? null} admin={can(session, 'settings')} convId={sel} onChanged={inbox.refresh} />
                      ) : (
                        renderMessage(item.m)
                      ),
                    ];
                  });
                })()}
              </div>
              {tx && inbox.state && <NoteComposer convId={sel} people={tx.people} me={tx.me} focusKey={noteKey} onSaved={inbox.refresh} />}
              <MailThreadPanel conversationId={sel} contact={thread.data.contact} messages={thread.data.messages} onChanged={() => (thread.reload(), list.reload())} />
              {tx && <CollisionBanner viewers={inbox.viewers} />}
              <AiStrip ai={ai} />
              {meta.ready && (
                <div onInput={tx ? inbox.typing : undefined} className="tx-composer-wrap">
                <Composer
                  key={thread.data.contact.id}
                  contact={thread.data.contact}
                  chat={thread.data.messages.some((m: any) => m.channel === 'chat')}
                  templates={templates.data}
                  extra={meta.extra}
                  initial={meta.initial}
                  draft={draft}
                  onSent={() => (thread.reload(), list.reload())}
                  addon={(a) => <AiComposerAddon contactId={thread.data.contact.id} conversationId={sel} {...a} />}
                />
                </div>
              )}
              <Slot name="composer.extra" contact={thread.data.contact} onSent={() => (thread.reload(), list.reload())} />
            </>
          )}
        </div>
      </div>
      {lead && <LeadModal contactId={lead} onClose={() => (setLead(''), thread.reload())} />}
      {propostasDe && <PropostasJanela contactId={propostasDe.id} name={propostasDe.name} onClose={() => setPropostasDe(null)} />}
      {help && <ShortcutHelp onClose={() => setHelp(false)} />}
      {team && <TeamInboxModal tab={team === 'me' ? 'people' : 'assign'} onClose={() => (setTeam(''), inbox.refresh())} />}
    </>
  );
}
