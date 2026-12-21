import { useEffect, useRef, useState } from 'react';
import { Icon } from '../icons';
import { api, currentLocation } from '../api';
import { confirmAsk, toast } from '../ui';
import { intlLocale } from '../i18n';
import { SendModal, type Status } from './EvolutionComposer';

/**
 * Peças do visual "WhatsApp Web" da tela de Konversationen: avatar, separador de dias, ✓✓ e a barra de envio dos números
 * conectados por QR code (modules/evolution-wa.ts). Estilos em theme/chat.css. Texto fixo em português (fork da agência).
 */

const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

export function WaAvatar({ label, size = 44, contactId }: { label: string; size?: number; contactId?: string }) {
  const [noPhoto, setNoPhoto] = useState('');
  const [shown, setShown] = useState('');
  const clean = (label || '?').replace(/[^\p{L}\p{N} ]/gu, '').trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  const initials = ((parts[0]?.[0] ?? '?') + (parts.length > 1 ? (parts[parts.length - 1][0] ?? '') : '')).toUpperCase();
  return (
    <span className="wa-avatar" aria-hidden="true" style={{ width: size, height: size, fontSize: Math.round(size * 0.38), background: `hsl(${hash(label || '?') % 360} 42% 40%)`, position: 'relative', overflow: 'hidden' }}>
      {initials}
      {/* Fork: foto de perfil do WhatsApp por cima das iniciais; sem foto, ficam as iniciais. */}
      {contactId && noPhoto !== contactId && (
        <img src={`/api/messages/evo-avatar/${encodeURIComponent(contactId)}?locationId=${encodeURIComponent(currentLocation())}`} alt="" loading="lazy" onLoad={() => setShown(contactId)} onError={() => setNoPhoto(contactId)} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', opacity: shown === contactId ? 1 : 0 }} />
      )}
    </span>
  );
}

/** "Hoje", "Ontem" (no idioma da interface) ou a data por extenso. */
export function dayLabel(iso: string): string {
  const d = new Date(iso);
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(d) - start(new Date())) / 86_400_000);
  const loc = intlLocale();
  if (diff === 0 || diff === -1) return new Intl.RelativeTimeFormat(loc, { numeric: 'auto' }).format(diff, 'day');
  if (diff > -7 && diff < 0) return d.toLocaleDateString(loc, { weekday: 'long' });
  return d.toLocaleDateString(loc, { day: '2-digit', month: 'long', year: 'numeric' });
}

/** ✓ enviada · ✓✓ entregue · ✓✓ azul lida · ! falhou. */
export function MsgTicks({ status, label }: { status: string; label: string }) {
  if (status === 'read') return <span className="wa-tick read" role="img" aria-label={label}>✓✓</span>;
  if (status === 'delivered') return <span className="wa-tick" role="img" aria-label={label}>✓✓</span>;
  if (status === 'failed') return <span className="wa-tick failed" role="img" aria-label={label}>!</span>;
  if (status === 'queued') return <span className="wa-tick" role="img" aria-label={label}>🕓</span>;
  return <span className="wa-tick" role="img" aria-label={label}>✓</span>;
}

const EMOJIS = ['😀', '😊', '😂', '😉', '😍', '🙏', '👍', '👏', '🔥', '🎉', '✅', '❤️', '😅', '🤝', '💪', '🚀', '📞', '📅', '📎', '💡', '⭐', '👋', '😎', '🤔'];

/** Barra de envio do WhatsApp para contatos atendidos por número conectado (sem janela de 24 h, sem modelos). */
export function EvolutionChatComposer({ contact, st, onSent }: { contact: any; st: any; onSent: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [emoji, setEmoji] = useState(false);
  const [modal, setModal] = useState<null | 'now' | 'later'>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    api.get<Status>(`/api/messages/evolution/status?contact_id=${encodeURIComponent(contact.id)}`).then(setStatus, () => setStatus(null));
  }, [contact.id]);
  // a caixa cresce com o texto, até 6 linhas
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 150)}px`;
  }, [text]);

  if (!st.reachable) return <p className="muted small meta-hint">{st.reason || 'Este contato não tem um número de telefone válido.'}</p>;

  const send = async () => {
    const body = text.trim();
    if (!body || busy) return;
    let ignoreDnd = false;
    if (contact.dnd) {
      if (!confirmAsk('Este contato está com “Não perturbe”. Enviar mesmo assim?')) return;
      ignoreDnd = true;
    }
    setBusy(true);
    try {
      const r: any = await api.post('/api/messages/evolution/send', { contact_id: contact.id, body, ...(ignoreDnd ? { ignoreDnd } : {}) });
      if (r?.status === 'failed') toast(`Não foi enviado: ${r.error}`);
      else {
        setText('');
        onSent();
      }
    } catch (e) {
      toast(`Não foi enviado: ${(e as Error).message}`);
    } finally {
      setBusy(false);
      area.current?.focus();
    }
  };

  return (
    <>
      <div className="wa-composer" data-tour="wa-composer">
        <button type="button" className="wa-btn" aria-label="Emojis" aria-expanded={emoji} onClick={() => setEmoji((v) => !v)}>
          <span aria-hidden="true" style={{ fontSize: 20 }}>🙂</span>
        </button>
        {emoji && (
          <div className="wa-emoji" role="group" aria-label="Emojis">
            {EMOJIS.map((e) => (
              <button
                key={e}
                type="button"
                onClick={() => {
                  setText((v) => v + e);
                  area.current?.focus();
                }}
              >
                {e}
              </button>
            ))}
          </div>
        )}
        <button type="button" className="wa-btn" aria-label="Enviar foto, vídeo ou arquivo" title="Enviar foto, vídeo ou arquivo" onClick={() => status && setModal('now')} disabled={!status}>
          <Icon name="file" size={20} />
        </button>
        <button type="button" className="wa-btn" aria-label="Agendar mensagem" title="Agendar mensagem" onClick={() => status && setModal('later')} disabled={!status}>
          <Icon name="schedule" size={20} />
        </button>
        <textarea
          ref={area}
          rows={1}
          value={text}
          maxLength={st.limit || 4000}
          placeholder={`Digite uma mensagem para ${contact.first_name || 'o contato'}`}
          aria-label="Mensagem de WhatsApp"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <button type="button" className="wa-btn wa-send" aria-label="Enviar" title="Enviar (Enter)" disabled={busy || !text.trim()} onClick={send}>
          <Icon name="send" size={19} />
        </button>
      </div>
      <div className="wa-hint">
        <span>Enter envia · Shift+Enter quebra a linha</span>
        {st.via && <span title="Número de envio">via {st.via}</span>}
      </div>
      {modal && status && (
        <SendModal
          contact={contact}
          status={status}
          initialWhen={modal}
          initialBody={text}
          onClose={() => setModal(null)}
          onDone={() => {
            setText('');
            window.dispatchEvent(new Event('evo-sched'));
            onSent();
          }}
        />
      )}
    </>
  );
}
