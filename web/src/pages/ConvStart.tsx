import { useState } from 'react';
import { api } from '../api';
import { Icon } from '../icons';
import { Field, Input, Modal, act } from '../ui';

// Fork Fôlego: textos em português direto (fora dos catálogos do i18n).
// i18n-ignore
const TXT = { btn: 'Nova conversa', title: 'Iniciar conversa', phone: 'Número do WhatsApp (com DDD)', name: 'Nome (opcional)', go: 'Abrir conversa', hint: 'Digite o número do lead. Se ele ainda não existir, o contato é criado e a conversa abre pronta para você enviar a primeira mensagem.' };

/** "Nova conversa": abre (ou cria) o contato pelo número e cai direto na conversa. */
export function StartConversation({ onOpen }: { onOpen: (conversationId: string) => void }) {
  const [open, setOpen] = useState(false);
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    const r = await act(() => api.post<{ id: string }>('/api/conversations/start', { phone, name }));
    setBusy(false);
    if (r?.id) (setOpen(false), setPhone(''), setName(''), onOpen(r.id));
  };
  return (
    <>
      <button className="btn" onClick={() => setOpen(true)} data-tour="inbox-start">
        <Icon name="plus" size={16} /> {TXT.btn}
      </button>
      {open && (
        <Modal
          title={TXT.title}
          onClose={() => setOpen(false)}
          footer={
            <button className="btn" disabled={busy || phone.replace(/\D/g, '').length < 8} onClick={go}>
              {TXT.go}
            </button>
          }
        >
          <p className="muted small">{TXT.hint}</p>
          <Field label={TXT.phone}>
            <Input value={phone} onChange={setPhone} placeholder="11 98929-4147" inputMode="tel" autoFocus onKeyDown={(e) => e.key === 'Enter' && phone.replace(/\D/g, '').length >= 8 && go()} />
          </Field>
          <Field label={TXT.name}>
            <Input value={name} onChange={setName} />
          </Field>
        </Modal>
      )}
    </>
  );
}

/** Botão do cartão da oportunidade: vai direto para a conversa com o lead. */
export async function openConversationOf(contactId: string, go: (to: string) => void) {
  const r = await act(() => api.post<{ id: string }>('/api/conversations/start', { contact_id: contactId }));
  if (r?.id) go(`conversations/${r.id}`);
}
