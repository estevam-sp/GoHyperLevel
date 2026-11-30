import { useEffect, useRef, useState } from 'react';
import { Icon } from '../icons';
import { api, d } from '../api';
import { Badge, Field, Input, Modal, Select, Textarea, act, confirmAsk } from '../ui';

/**
 * Konversationen: "Enviar mídia / Agendar" para contatos atendidos por número conectado via QR code (modules/evolution-wa.ts).
 * Foto, vídeo, áudio ou documento (da biblioteca ou do computador), texto, envio agora ou agendado com
 * "cancelar se o contato responder". Slot "composer.extra". Texto fixo em português (fork da agência).
 */

type Lib = { id: string; label: string; name: string; mime: string; kind: string; size: number };
type Status = { available: boolean; numbers: { id: string; label: string }[]; scheduled: { id: string; body: string; name: string | null; mime: string | null; send_at: string; cancel_on_reply: number }[] };

export const readAsDataUrl = (f: File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('Não consegui ler o arquivo'));
    r.readAsDataURL(f);
  });

const KIND_ICON: Record<string, string> = { image: '📷', video: '🎬', audio: '🎤', document: '📎' };
const MAX_MB = 16;

/** Valor de <input type="datetime-local"> daqui a `minutes` minutos, no horário do navegador. */
const localInput = (minutes: number) => {
  const dt = new Date(Date.now() + minutes * 60_000);
  dt.setSeconds(0, 0);
  return new Date(dt.getTime() - dt.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

function SendModal({ contact, status, onClose, onDone }: { contact: any; status: Status; onClose: () => void; onDone: () => void }) {
  const [lib, setLib] = useState<Lib[]>([]);
  const [libraryId, setLibraryId] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [saveLabel, setSaveLabel] = useState('');
  const [body, setBody] = useState('');
  const [when, setWhen] = useState<'now' | 'later'>('now');
  const [at, setAt] = useState(localInput(60));
  const [cancelOnReply, setCancelOnReply] = useState(true);
  const [numberId, setNumberId] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api.get<Lib[]>('/api/settings/evolution/library').then(setLib, () => setLib([]));
  }, []);

  const hasMedia = !!libraryId || !!file;
  const send = async () => {
    if (!hasMedia && !body.trim()) return;
    if (file && file.size > MAX_MB * 1024 * 1024) return void alert(`O arquivo passa de ${MAX_MB} MB (limite do WhatsApp).`);
    setBusy(true);
    try {
      const payload: Record<string, unknown> = { contact_id: contact.id, body };
      if (libraryId) payload.library_id = libraryId;
      else if (file) Object.assign(payload, { name: file.name, data: await readAsDataUrl(file), ...(saveLabel.trim() ? { save_label: saveLabel.trim() } : {}) });
      if (numberId) payload.number_id = numberId;
      if (when === 'later') Object.assign(payload, { send_at: new Date(at).toISOString(), cancel_on_reply: cancelOnReply });
      const r: any = await act(() => api.post('/api/messages/evolution/send', payload), when === 'later' ? 'Mensagem agendada' : 'Enviado');
      if (r?.status === 'failed') alert(`Não foi enviado: ${r.error}`);
      if (r) (onDone(), onClose());
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`WhatsApp para ${[contact.first_name, contact.last_name].filter(Boolean).join(' ') || contact.phone || 'contato'}`}
      onClose={onClose}
      footer={
        <button className="btn" disabled={busy || (!hasMedia && !body.trim()) || (when === 'later' && !at)} onClick={send}>
          {busy ? 'Enviando…' : when === 'later' ? 'Agendar' : 'Enviar agora'}
        </button>
      }
    >
      <Field label="Mídia (opcional)" hint={`Foto, vídeo, áudio, PDF ou documento, até ${MAX_MB} MB.`}>
        <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {lib.length > 0 && (
            <Select
              value={libraryId}
              onChange={(v) => (setLibraryId(v), v && setFile(null))}
              placeholder="Da biblioteca…"
              aria="Mídia da biblioteca"
              options={[['', '— nenhuma —'], ...lib.map((l): [string, string] => [l.id, `${KIND_ICON[l.kind] ?? '📎'} ${l.label}`])]}
            />
          )}
          <button type="button" className="btn small secondary" onClick={() => input.current?.click()}>
            <Icon name="file" size={14} /> {file ? 'Trocar arquivo' : 'Do computador…'}
          </button>
          <input
            ref={input}
            type="file"
            hidden
            accept="image/*,video/*,audio/*,application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv"
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              setFile(f);
              if (f) setLibraryId('');
              e.target.value = '';
            }}
          />
          {file && <Badge tone="blue">{`${file.name} · ${(file.size / 1024 / 1024).toFixed(1)} MB`}</Badge>}
        </div>
      </Field>
      {file && (
        <Field label="Salvar na biblioteca como (opcional)" hint="Fica disponível para outros envios e para a ação “WhatsApp: enviar foto/vídeo” nas automações.">
          <Input value={saveLabel} onChange={setSaveLabel} placeholder="Ex.: Vídeo de apresentação" />
        </Field>
      )}
      <Field label={hasMedia ? 'Legenda (opcional)' : 'Mensagem'}>
        <Textarea value={body} onChange={setBody} rows={4} placeholder={hasMedia ? 'Texto que acompanha a mídia' : 'Escreva a mensagem…'} />
      </Field>
      {status.numbers.length > 1 && (
        <Field label="Enviar pelo número" hint="Vazio = o número com o qual o contato falou por último.">
          <Select value={numberId} onChange={setNumberId} options={[['', 'Automático'], ...status.numbers.map((n): [string, string] => [n.id, n.label])]} aria="Número de envio" />
        </Field>
      )}
      <Field label="Quando">
        <div className="row" style={{ gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <label>
            <input type="radio" checked={when === 'now'} onChange={() => setWhen('now')} /> Agora
          </label>
          <label>
            <input type="radio" checked={when === 'later'} onChange={() => setWhen('later')} /> Agendar
          </label>
          {when === 'later' && <input type="datetime-local" value={at} min={localInput(1)} onChange={(e) => setAt(e.target.value)} aria-label="Data e hora do envio" />}
        </div>
      </Field>
      {when === 'later' && (
        <label className="row" style={{ gap: 8, alignItems: 'center' }}>
          <input type="checkbox" checked={cancelOnReply} onChange={(e) => setCancelOnReply(e.target.checked)} />
          <span>Não enviar se o contato responder antes</span>
        </label>
      )}
    </Modal>
  );
}

export function EvolutionComposerExtra({ contact, onSent }: { contact: any; onSent: () => void }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [open, setOpen] = useState(false);
  const cid: string | undefined = contact?.id;
  const load = () => {
    if (!cid) return;
    api.get<Status>(`/api/messages/evolution/status?contact_id=${encodeURIComponent(cid)}`).then(setStatus, () => setStatus(null));
  };
  useEffect(load, [cid]);
  if (!status?.available || !contact?.phone) return null;

  return (
    <div className="card" style={{ marginTop: 8, padding: '8px 12px' }} data-tour="evolution-composer">
      <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <button className="btn small secondary" onClick={() => setOpen(true)}>
          📎 Mídia / 🕒 Agendar WhatsApp
        </button>
        {status.scheduled.length > 0 && <span className="muted small">{status.scheduled.length} agendada(s)</span>}
      </div>
      {status.scheduled.map((s) => (
        <div key={s.id} className="row" style={{ gap: 8, alignItems: 'center', marginTop: 6, justifyContent: 'space-between' }}>
          <span className="small">
            🕒 {d(s.send_at)} {new Date(s.send_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} – {s.name ? `📎 ${s.name}` : ''} {s.body.slice(0, 60)}
            {s.cancel_on_reply ? <span className="muted"> · cancela se responder</span> : null}
          </span>
          <button
            className="btn small secondary"
            aria-label="Cancelar agendamento"
            onClick={async () => confirmAsk('Cancelar esta mensagem agendada?') && (await act(() => api.del(`/api/messages/evolution/scheduled/${s.id}`), 'Agendamento cancelado')) && load()}
          >
            <Icon name="trash" size={14} />
          </button>
        </div>
      ))}
      {open && <SendModal contact={contact} status={status} onClose={() => setOpen(false)} onDone={() => (load(), onSent())} />}
    </div>
  );
}
