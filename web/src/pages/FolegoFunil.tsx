import { useEffect, useState } from 'react';
import { api } from '../api';
import { Field, Input, act, useLoad } from '../ui';

/**
 * Configurações → Canais: limite diário e horário das mensagens automáticas da Fôlego (server/modules/folego-funil.ts).
 * Só aparece em subcontas com a flag "folego_funil" ligada; nas demais não renderiza nada. Slot "channels.meta".
 * Texto fixo em português (fork da agência).
 */

type S = { cadence_on: boolean; notify_phone: string; pixel_id: string; email_on: boolean; media: Record<string, string>; limit_on: boolean; daily_limit: number; start_hour: number; end_hour: number; weekdays: string[]; auto_number_id: string };
type Info = { available: boolean; settings: S; numbers: { id: string; label: string; phone: string; status: string }[]; library: { id: string; label: string; name: string }[]; quiz_url: string };
const MEDIA: [string, string][] = [['mariana', 'Vídeo Mariana'], ['suprindo', 'Vídeo Suprindo Soldas'], ['print', 'Print R$189 mil'], ['audio1', 'Áudio 1'], ['audio2', 'Áudio 2']];
const DAYS: [string, string][] = [['mon', 'Seg'], ['tue', 'Ter'], ['wed', 'Qua'], ['thu', 'Qui'], ['fri', 'Sex'], ['sat', 'Sáb'], ['sun', 'Dom']];

export function FolegoFunilCard() {
  const info = useLoad(() => api.get<Info>('/api/folego-funil').catch(() => null), []);
  const [s, setS] = useState<S | null>(null);
  useEffect(() => {
    if (info.data) setS(info.data.settings);
  }, [info.data]);
  if (!info.data?.available || !s) return null;
  const set = (p: Partial<S>) => setS({ ...s, ...p });
  const save = async () => {
    const r = await act(() => api.put<{ settings: S }>('/api/folego-funil/settings', s), 'Salvo');
    if (r) setS(r.settings);
  };

  return (
    <div className="card">
      <h2 style={{ margin: 0 }}>Funil Fôlego: limite, horário e cadência</h2>
      <p className="muted small">Vale para as mensagens que o sistema envia sozinho (cadência, SDR de IA, lembretes). Quando passa do horário ou do limite, a mensagem espera e sai quando liberar. Respostas a quem escreve primeiro não são seguradas.</p>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '8px 0' }}>
        <input type="checkbox" checked={s.limit_on} onChange={(e) => set({ limit_on: e.target.checked })} />
        <strong>{s.limit_on ? 'Ligado' : 'Desligado'}</strong> (desligado = envia a qualquer hora, sem limite)
      </label>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }}>
        <Field label="Máximo por dia, por número">
          <Input type="number" min={1} max={500} value={s.daily_limit} onChange={(v) => set({ daily_limit: Number(v) })} />
        </Field>
        <Field label="Começa às (hora)">
          <Input type="number" min={0} max={23} value={s.start_hour} onChange={(v) => set({ start_hour: Number(v) })} />
        </Field>
        <Field label="Termina às (hora)">
          <Input type="number" min={1} max={24} value={s.end_hour} onChange={(v) => set({ end_hour: Number(v) })} />
        </Field>
        <Field label="Número das automações" hint="Vazio = o número que já falou com o contato">
          <select value={s.auto_number_id} onChange={(e) => set({ auto_number_id: e.target.value })}>
            <option value="">Padrão</option>
            {info.data.numbers.map((n) => (
              <option key={n.id} value={n.id}>
                {n.label}
                {n.phone ? ` (+${n.phone})` : ''}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', margin: '10px 0' }}>
        {DAYS.map(([k, label]) => (
          <label key={k} style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
            <input type="checkbox" checked={s.weekdays.includes(k)} onChange={(e) => set({ weekdays: e.target.checked ? [...s.weekdays, k] : s.weekdays.filter((d) => d !== k) })} />
            {label}
          </label>
        ))}
      </div>
      <h3 style={{ margin: '4px 0' }}>Cadência do funil</h3>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '8px 0' }}>
        <input type="checkbox" checked={s.cadence_on} onChange={(e) => set({ cadence_on: e.target.checked })} />
        <strong>{s.cadence_on ? 'Ligada' : 'Desligada'}</strong> (quiz, mensagens, avisos e funil)
      </label>
      {s.cadence_on && (
        <>
          <p className="muted small">
            Link do quiz: <a href={info.data.quiz_url} target="_blank" rel="noreferrer">{location.origin + info.data.quiz_url}</a>. Para testar com um contato, coloque a tag <code>cadencia-folego</code> nele.
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
            <Field label="Seu WhatsApp (avisos)" hint="Com DDD. Use um número diferente do das automações">
              <Input value={s.notify_phone} onChange={(v) => set({ notify_phone: String(v) })} />
            </Field>
            <Field label="ID do pixel da Meta" hint="Opcional. Não dispara Lead para classe D">
              <Input value={s.pixel_id} onChange={(v) => set({ pixel_id: String(v) })} />
            </Field>
            {MEDIA.map(([k, label]) => (
              <Field key={k} label={label} hint="Da biblioteca de mídia do WhatsApp">
                <select value={s.media[k] ?? ''} onChange={(e) => set({ media: { ...s.media, [k]: e.target.value } })}>
                  <option value="">Me avisar para enviar na mão</option>
                  {info.data!.library.map((m) => (
                    <option key={m.id} value={m.id}>{m.label || m.name}</option>
                  ))}
                </select>
              </Field>
            ))}
          </div>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '8px 0' }}>
            <input type="checkbox" checked={s.email_on} onChange={(e) => set({ email_on: e.target.checked })} />
            O e-mail já sai de verdade (libera a mensagem “mandei no seu e-mail”)
          </label>
        </>
      )}
      <button className="btn primary" onClick={save}>Salvar</button>
    </div>
  );
}
