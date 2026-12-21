/* i18n-ignore */
// Fork Fôlego: escolher a Página do Facebook (e o Instagram dela) numa lista, sem digitar IDs.
import { useState } from 'react';
import { api } from '../api';
import { Field, Select, Spinner, act, useLoad } from '../ui';
import { useFolego } from './FolegoAgenda';

export function FolegoMetaPicker({ onSaved }: { onSaved: () => void }) {
  const s = useLoad(() => api.get('/api/settings/meta/folego-pages'), []);
  const [page, setPage] = useState('');
  const [busy, setBusy] = useState(false);
  const folego = useFolego();
  if (!s.data) return s.error ? <p className="muted small">{s.error}</p> : <Spinner />;
  const d = s.data;
  const authorize = async () => {
    const r = await act(() => api.post('/api/ads/connect/meta/start', { lead_ads: true, messaging: true }));
    if (r?.url) window.location.href = r.url;
  };
  if (!d.messaging)
    return (
      <div style={{ marginBottom: 12 }}>
        <p className="muted small">Autorize a Meta a ler e responder mensagens. Depois do login, volte aqui e escolha a página.</p>
        <button className="btn" onClick={authorize}>Conectar com a Meta</button>
      </div>
    );
  const chosen = page || (d.pages.length === 1 ? d.pages[0].id : '');
  const use = async () => {
    setBusy(true);
    if (await act(() => api.post('/api/settings/meta/folego-pages', { page_id: chosen }), 'Página conectada')) {
      await act(() => api.post('/api/settings/meta/subscribe'), '');
      // Comentários → DM: liga também os avisos de comentário (e mensagem) da Página e do Instagram.
      if (folego) await act(() => api.post('/api/ig-comments/subscribe'), 'Avisos de comentários ligados');
      onSaved();
    }
    setBusy(false);
  };
  return (
    <div style={{ marginBottom: 12 }}>
      <Field label="Escolha a página" hint={d.pages.length ? 'O Instagram ligado à página vem junto.' : 'Este login não administra nenhuma página.'}>
        <Select value={chosen} onChange={setPage} options={[['', 'Selecione…'], ...d.pages.map((p: any) => [p.id, p.ig_username ? `${p.name} · @${p.ig_username}` : p.name] as [string, string])]} />
      </Field>
      <div className="actions">
        <button className="btn" disabled={!chosen || busy} onClick={use}>{busy ? 'Conectando…' : 'Usar esta página'}</button>
        <button className="btn secondary" onClick={authorize}>Autorizar de novo</button>
      </div>
    </div>
  );
}
