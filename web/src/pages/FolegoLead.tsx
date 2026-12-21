/* i18n-ignore */
/** Fork Fôlego: tags em caixa de seleção e atividade resumida. Só usado em subcontas com a flag "folego_funil". */
import { useState } from 'react';
import { api } from '../api';
import { Modal, act, useLoad } from '../ui';
import { useTags } from '../tags';
import { FolegoMeetings, useFolego } from './FolegoAgenda';
import './FolegoAgenda.css';

export function FolegoTagPicker({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const all = useTags();
  const [text, setText] = useState('');
  const options = [...new Set([...all, ...value])].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const toggle = (tag: string) => onChange(value.includes(tag) ? value.filter((x) => x !== tag) : [...value, tag]);
  const add = () => {
    const tag = text.trim();
    if (tag && !value.includes(tag)) onChange([...value, tag]);
    setText('');
  };
  return (
    <div className="fa-tags">
      <strong>Tags</strong>
      <div className="fa-chips">
        {value.map((tag) => (
          <button key={tag} type="button" className="tag" onClick={() => toggle(tag)} aria-label={`Remover ${tag}`}>
            {tag} ×
          </button>
        ))}
        {!value.length && <span className="muted small">Nenhuma tag.</span>}
      </div>
      <details className="fa-pick">
        <summary>Escolher tags</summary>
        <div className="fa-options">
          {options.map((tag) => (
            <label key={tag}>
              <input type="checkbox" checked={value.includes(tag)} onChange={() => toggle(tag)} /> {tag}
            </label>
          ))}
          {!options.length && <span className="muted small">Ainda não há tags criadas.</span>}
        </div>
        <div className="fa-new">
          <input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), add())} placeholder="Nova tag" aria-label="Nova tag" />
          <button type="button" className="btn small secondary" onClick={add}>
            Criar
          </button>
        </div>
      </details>
    </div>
  );
}

function DealLead({ contactId, name }: { contactId: string; name?: string }) {
  const { data, setData } = useLoad(() => api.get<{ tags?: string[] }>(`/api/contacts/${contactId}`), [contactId]);
  const save = async (tags: string[]) => {
    const r = await act(() => api.patch(`/api/contacts/${contactId}`, { tags }), 'Tags salvas');
    if (r) setData({ ...data, ...(r as object) });
  };
  return (
    <div className="fa-deal">
      <FolegoMeetings contactId={contactId} name={name} />
      {data && <FolegoTagPicker value={data.tags ?? []} onChange={save} />}
    </div>
  );
}
/** Topo da janela do negócio: reuniões e tags do lead. */
export function FolegoDealLead(props: { contactId: string; name?: string }) {
  return useFolego() ? <DealLead {...props} /> : null;
}

export function FolegoActivity({ items, format }: { items: { id: string; created_at: string; summary: string }[]; format: (iso: string) => string }) {
  const [open, setOpen] = useState(false);
  const list = (rows: typeof items) => (
    <ul className="timeline">
      {rows.map((a) => (
        <li key={a.id}>
          <span className="muted small" style={{ minWidth: 110 }}>
            {format(a.created_at)}
          </span>
          <span>{a.summary}</span>
        </li>
      ))}
    </ul>
  );
  return (
    <>
      {list(items.slice(0, 5))}
      {items.length > 5 && (
        <button type="button" className="btn small secondary" onClick={() => setOpen(true)}>
          Ver todas as atividades ({items.length})
        </button>
      )}
      {open && (
        <Modal title="Todas as atividades" onClose={() => setOpen(false)}>
          {list(items)}
        </Modal>
      )}
    </>
  );
}
