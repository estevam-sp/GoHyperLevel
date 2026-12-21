/* i18n-ignore */
/**
 * Fork Fôlego: agendar reunião de dentro do lead (ficha, negócio, cartão do funil e conversa) e busca de contato
 * na agenda. Tudo aparece só em subcontas com a flag "folego_funil"; nas demais nada muda.
 */
import { useEffect, useState, type SyntheticEvent } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api';
import { Badge, Field, Input, Modal, Select, Textarea, act, toastError, useLoad } from '../ui';
import './FolegoAgenda.css';

const loc = () => localStorage.getItem('pghl.location') ?? '';

// --- a subconta é da Fôlego? -------------------------------------------------------------------------------------------
const flags = new Map<string, boolean>();
const asking = new Map<string, Promise<boolean>>();
export function useFolego(): boolean {
  const key = loc();
  const [on, setOn] = useState(flags.get(key) ?? false);
  useEffect(() => {
    let alive = true;
    if (!asking.has(key))
      asking.set(
        key,
        api.get<{ available?: boolean }>('/api/folego-funil').then(
          (r) => !!r?.available,
          () => (asking.delete(key), false),
        ),
      );
    void asking.get(key)!.then((v) => (flags.set(key, v), alive && setOn(v)));
    return () => void (alive = false);
  }, [key]);
  return on;
}

// --- reuniões (uma busca só, dividida entre os cartões) ----------------------------------------------------------------
type Appt = { title?: string; meeting_url?: string; id: string; contact_id: string | null; start_at: string; end_at: string; status: string; calendar_name?: string; calendar_id: string };
let cache: { key: string; rows: Promise<Appt[]> } | null = null;
const listeners = new Set<() => void>();
const changed = () => ((cache = null), listeners.forEach((f) => f()));
const all = () => {
  if (cache?.key !== loc()) {
    const day = 864e5;
    const range = `from=${new Date(Date.now() - 365 * day).toISOString()}&to=${new Date(Date.now() + 365 * day).toISOString()}`;
    cache = { key: loc(), rows: api.get<Appt[]>(`/api/appointments?${range}`).catch(() => ((cache = null), [] as Appt[])) };
  }
  return cache.rows;
};
function useMeetings(contactId: string | undefined) {
  const [rows, setRows] = useState<Appt[]>([]);
  useEffect(() => {
    let alive = true;
    const read = () => void all().then((r) => alive && setRows(r.filter((a) => a.contact_id === contactId)));
    listeners.add(read);
    read();
    return () => ((alive = false), void listeners.delete(read));
  }, [contactId]);
  return rows;
}

const when = (iso: string) => new Intl.DateTimeFormat('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
const STATUS: Record<string, [string, 'blue' | 'green' | 'red']> = { confirmed: ['Marcada', 'blue'], showed: ['Realizada', 'green'], noshow: ['Não compareceu', 'red'], cancelled: ['Cancelada', 'red'] };
const two = (n: number) => String(n).padStart(2, '0');
const nextMeeting = (rows: Appt[]) => rows.find((a) => a.status === 'confirmed' && Date.parse(a.end_at) > Date.now());

/** Opção "reunião online": pede o link do Google Meet depois de marcar. */
export function FolegoMeetOption({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  const google = useLoad(() => api.get<{ connected: boolean }>('/api/folego-funil/google'), []);
  return (
    <div className="fa-meet">
      <label>
        <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /> Reunião online (criar link do Google Meet)
      </label>
      {google.data && !google.data.connected && (
        <p className="muted small">
          Google Agenda não conectada: a reunião fica só no CRM. Conecte em <a href="/app/settings">Configurações → Minha conta</a>.
        </p>
      )}
    </div>
  );
}
export async function addMeet(appointmentId: string) {
  await act(() => api.post(`/api/folego-funil/meet/${appointmentId}`, {}), 'Link do Meet criado');
  changed();
}

/** Janela de agendar ou remarcar. Fica fora do cartão/gaveta e não repassa cliques para quem está por baixo. */
function MeetingModal({ contactId, name, appt, onClose }: { contactId: string; name?: string; appt?: Appt; onClose: () => void }) {
  const calendars = useLoad(() => api.get<{ id: string; name: string; duration?: number }[]>('/api/calendars'), []);
  const start = appt ? new Date(appt.start_at) : new Date(Date.now() + 864e5);
  const [f, setF] = useState({ calendar_id: appt?.calendar_id ?? '', day: `${start.getFullYear()}-${two(start.getMonth() + 1)}-${two(start.getDate())}`, time: appt ? `${two(start.getHours())}:${two(start.getMinutes())}` : '10:00', notes: '', title: appt?.title ?? '' });
  const [busy, setBusy] = useState(false);
  const [meet, setMeet] = useState(false);
  const calendarId = f.calendar_id || calendars.data?.[0]?.id || '';
  const save = async () => {
    const at = new Date(`${f.day}T${f.time}`);
    if (!calendarId) return toastError(new Error('Crie uma agenda antes de marcar.'));
    if (Number.isNaN(at.getTime())) return toastError(new Error('Informe o dia e a hora.'));
    setBusy(true);
    const r = await act(
      () => (appt ? api.patch(`/api/appointments/${appt.id}`, { start: at.toISOString(), ...(f.title.trim() ? { title: f.title.trim() } : {}) }) : api.post('/api/appointments', { calendar_id: calendarId, contact_id: contactId, title: f.title, start: at.toISOString(), notes: f.notes, force: true })),
      appt ? 'Reunião remarcada' : 'Reunião marcada',
    );
    if (r && meet && !appt) await addMeet((r as { id: string }).id);
    setBusy(false);
    if (r) (changed(), onClose());
  };
  const stop = (e: SyntheticEvent) => e.stopPropagation();
  return createPortal(
    <div onClick={stop} onKeyDown={stop} onPointerDown={stop} onDragStart={stop}>
      <Modal title={`${appt ? 'Remarcar' : 'Agendar'} reunião${name ? ` · ${name}` : ''}`} onClose={onClose} footer={<button className="btn" disabled={busy} onClick={save}>Salvar</button>}>
        {!appt && (calendars.data?.length ?? 0) > 1 && (
          <Field label="Agenda">
            <Select value={calendarId} onChange={(v) => setF({ ...f, calendar_id: v })} options={calendars.data!.map((c) => [c.id, c.name])} />
          </Field>
        )}
        <Field label="Título">
          <Input value={f.title} onChange={(v) => setF({ ...f, title: v })} placeholder="Ex.: Diagnóstico Fôlego" />
        </Field>
        <div className="grid2">
          <Field label="Dia">
            <Input type="date" value={f.day} onChange={(v) => setF({ ...f, day: v })} />
          </Field>
          <Field label="Hora">
            <Input type="time" value={f.time} onChange={(v) => setF({ ...f, time: v })} />
          </Field>
        </div>
        {!appt && <FolegoMeetOption checked={meet} onChange={setMeet} />}
        {!appt && (
          <Field label="Observação (opcional)">
            <Textarea value={f.notes} onChange={(v) => setF({ ...f, notes: v })} rows={2} />
          </Field>
        )}
      </Modal>
    </div>,
    document.body,
  );
}

function Meetings({ contactId, name }: { contactId: string; name?: string }) {
  const rows = useMeetings(contactId);
  const [modal, setModal] = useState<{ appt?: Appt } | null>(null);
  const set = async (a: Appt, status: string, ask: string) => {
    if (window.confirm(ask) && (await act(() => api.patch(`/api/appointments/${a.id}`, { status }), 'Atualizado'))) changed();
  };
  return (
    <div className="fa-meetings">
      <div className="fa-head">
        <strong>Reuniões</strong>
        <button type="button" className="btn small" onClick={() => setModal({})}>
          Agendar reunião
        </button>
      </div>
      {[...rows].reverse().map((a) => (
        <div key={a.id} className="fa-row">
          <div>
            {when(a.start_at)} <Badge tone={STATUS[a.status]?.[1] ?? 'blue'}>{STATUS[a.status]?.[0] ?? a.status}</Badge>
          </div>
          {a.meeting_url && a.status === 'confirmed' && (
            <a href={a.meeting_url} target="_blank" rel="noreferrer">
              Entrar no Meet
            </a>
          )}
          {a.status === 'confirmed' && (
            <div className="fa-actions">
              <button type="button" className="btn small ghost" onClick={() => setModal({ appt: a })}>
                Remarcar
              </button>
              <button type="button" className="btn small ghost" onClick={() => set(a, 'noshow', 'Marcar como “não compareceu”?')}>
                Não compareceu
              </button>
              <button type="button" className="btn small ghost" onClick={() => set(a, 'cancelled', 'Cancelar esta reunião?')}>
                Cancelar
              </button>
            </div>
          )}
        </div>
      ))}
      {!rows.length && <p className="muted small">Nenhuma reunião marcada.</p>}
      {modal && <MeetingModal contactId={contactId} name={name} appt={modal.appt} onClose={() => setModal(null)} />}
    </div>
  );
}

/** Bloco com as reuniões do lead (ficha do contato e janela do negócio). */
export function FolegoMeetings({ contactId, name, className }: { contactId: string; name?: string; className?: string }) {
  if (!useFolego()) return null;
  return (
    <div className={className}>
      <Meetings contactId={contactId} name={name} />
    </div>
  );
}

/** Slot "composer.extra": o mesmo bloco, recolhido, embaixo da conversa. */
export function FolegoChatMeetings({ contact }: { contact: any }) {
  const on = useFolego();
  const rows = useMeetings(on ? contact?.id : undefined);
  if (!on || !contact?.id) return null;
  const next = nextMeeting(rows);
  return (
    <details className="fa-chat">
      <summary>{next ? `Reunião: ${when(next.start_at)}` : 'Agendar reunião'}</summary>
      <Meetings contactId={contact.id} name={contact.name} />
    </details>
  );
}

function CardMeeting({ contactId, name }: { contactId: string; name?: string }) {
  const next = nextMeeting(useMeetings(contactId));
  const [open, setOpen] = useState(false);
  const stop = (e: SyntheticEvent) => e.stopPropagation();
  return (
    <div className="fa-card" onClick={stop} onKeyDown={stop} onPointerDown={stop}>
      <button type="button" className="btn small secondary" onClick={() => setOpen(true)}>
        {next ? `📅 ${when(next.start_at)}` : 'Agendar reunião'}
      </button>
      {open && <MeetingModal contactId={contactId} name={name} appt={next} onClose={() => setOpen(false)} />}
    </div>
  );
}
/** Botão no cartão do funil; com reunião marcada, mostra o horário e remarca. */
export function FolegoCardMeeting(props: { contactId: string; name?: string }) {
  return useFolego() ? <CardMeeting {...props} /> : null;
}

// --- busca de contato na janela de compromisso da agenda ---------------------------------------------------------------
const fullName = (c: any) => [c.first_name, c.last_name].filter(Boolean).join(' ') || c.email || c.phone;
export function FolegoContactSearch({ onPick }: { onPick: (c: any) => void }) {
  const [q, setQ] = useState('');
  const [found, setFound] = useState<any[] | null>(null);
  useEffect(() => {
    if (q.trim().length < 2) return setFound(null);
    let alive = true;
    const timer = window.setTimeout(async () => {
      try {
        const [r, pipelines] = await Promise.all([api.get<any>(`/api/contacts?q=${encodeURIComponent(q.trim())}&limit=6`), api.get<any[]>('/api/pipelines')]);
        const list = await Promise.all(
          (r.contacts ?? []).map(async (c: any) => {
            const [o] = await api.get<any[]>(`/api/opportunities?contact_id=${c.id}&status=all`).catch(() => []);
            const stage = pipelines.find((p) => p.id === o?.pipeline_id)?.stages.find((s: any) => s.id === o?.stage_id)?.name;
            return { ...c, stage };
          }),
        );
        if (alive) setFound(list);
      } catch (e) {
        if (alive) toastError(e);
      }
    }, 250);
    return () => ((alive = false), window.clearTimeout(timer));
  }, [q]);
  return (
    <>
      <Field label="Buscar lead">
        <Input value={q} onChange={setQ} placeholder="Nome, empresa ou telefone" />
      </Field>
      {found && (
        <div className="fa-found" role="listbox" aria-label="Resultados">
          {found.map((c) => (
            <button key={c.id} type="button" role="option" aria-selected={false} onClick={() => onPick(c)}>
              <strong>{fullName(c)}</strong>
              <span className="muted small">{[c.company, c.phone, c.stage ?? 'sem negócio'].filter(Boolean).join(' · ')}</span>
            </button>
          ))}
          {!found.length && <p className="muted small">Nenhum contato encontrado.</p>}
        </div>
      )}
    </>
  );
}
