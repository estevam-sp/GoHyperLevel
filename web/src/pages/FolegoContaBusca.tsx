import { useState } from 'react';

const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Lista de contas com busca (nome ou número), para agências com dezenas de contas de anúncio. */
export function ContaBusca({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  const [q, setQ] = useState('');
  const term = plain(q.trim());
  const found = options.filter(([id, name]) => !term || plain(`${name} ${id}`).includes(term));
  const chosen = options.find(([id]) => id === value)?.[1];
  return (
    <div className="field">
      <span>{label}</span>
      <input type="search" aria-label="Buscar conta" placeholder="Buscar pelo nome ou número…" value={q} onChange={(e) => setQ(e.target.value)} />
      <div role="listbox" aria-label={label} style={{ maxHeight: 220, overflowY: 'auto', border: '1px solid var(--line, #ddd)', borderRadius: 10, padding: 4, marginTop: 4 }}>
        {found.map(([id, name]) => (
          <button key={id} type="button" role="option" aria-selected={id === value} className={id === value ? 'btn small' : 'btn ghost small'} style={{ display: 'block', width: '100%', textAlign: 'left' }} onClick={() => onChange(id)}>
            {name}
          </button>
        ))}
        {!found.length && <div className="muted small">Nenhuma conta com “{q}”.</div>}
      </div>
      <small className="muted">{chosen ? `Selecionada: ${chosen}` : `${options.length} contas`}</small>
    </div>
  );
}
