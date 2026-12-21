import { useEffect, useState } from 'react';
import { api } from '../api';
import { Field, Input, act, useLoad } from '../ui';

/**
 * Configurações → Canais: limite diário e horário das mensagens automáticas da Fôlego (server/modules/folego-funil.ts).
 * Só aparece em subcontas com a flag "folego_funil" ligada; nas demais não renderiza nada. Slot "channels.meta".
 * Texto fixo em português (fork da agência).
 */

type S = { cadence_on: boolean; notify_phone: string; pixel_id: string; email_on: boolean; sdr_on: boolean; meeting_on: boolean; group_on: boolean; calendar_id: string; atendente: string; instructions: string; texts: Record<string, string>; media: Record<string, string>; limit_on: boolean; daily_limit: number; start_hour: number; end_hour: number; weekdays: string[]; auto_number_id: string };
type Info = { available: boolean; settings: S; numbers: { id: string; label: string; phone: string; status: string }[]; library: { id: string; label: string; name: string }[]; quiz_url: string; calendars: { id: string; name: string }[]; is_folego: boolean; email_ready: boolean; meet_ready: boolean; defaults: { atendente: string; instructions: string; texts: Record<string, string> }; steps: { key: string; day: number; at: string; after: number; media: string }[] };
const MEDIA: [string, string][] = [['mariana', 'Vídeo 1 (depoimento)'], ['suprindo', 'Vídeo 2 (cliente)'], ['print', 'Imagem de resultado'], ['audio1', 'Áudio 1'], ['audio2', 'Áudio 2'], ['noshow', 'Áudio para quem faltou']];
const MAIN: [string, string][] = [['confirmation', 'Assim que o lead entra'], ['opening', 'Primeira pergunta da IA (classe C)'], ['booked', 'Quando marca a reunião'], ['robot', 'Quando perguntam se é robô']];
const EMAILS: [string, string][] = [['email_d4', 'Dia 4 (antes da mensagem “mandei no seu e-mail”)'], ['email_invite', 'Convite da reunião'], ['email_moved', 'Reunião remarcada'], ['email_nutri1', 'Nutrição 1 (7 dias depois de “Sem resposta”)'], ['email_nutri2', 'Nutrição 2 (30 dias depois)'], ['email_nutri3', 'Nutrição 3 (30 dias depois)']];
const MEETING: [string, string][] = [['invite', 'Convite (logo depois de marcar)'], ['groupmsg', 'Aviso do grupo de WhatsApp'], ['moved', 'Quando você remarca'], ['eve', 'Véspera, 17h (pede confirmação)'], ['morning', 'Manhã da reunião, 8h'], ['h1', '1 hora antes'], ['g10', '10 min antes, dentro do grupo'], ['group_name', 'Nome do grupo'], ['group_welcome', 'Primeira mensagem do grupo'], ['noshow1', 'Faltou: 10 min depois'], ['noshow2', 'Faltou: 3 horas depois (com 2 horários)'], ['noshow3', 'Faltou: dia seguinte (legenda do áudio)']];
const whenLabel = (s: Info['steps'][number]) => `Dia ${s.day} · ${s.at || (s.after ? `${s.after} min depois` : 'na entrada')}${s.media ? ` · legenda de ${MEDIA.find(([k]) => k === s.media)?.[1]}` : ''}`;
const DAYS: [string, string][] = [['mon', 'Seg'], ['tue', 'Ter'], ['wed', 'Qua'], ['thu', 'Qui'], ['fri', 'Sex'], ['sat', 'Sáb'], ['sun', 'Dom']];

export function FolegoFunilCard() {
  const info = useLoad(() => api.get<Info>('/api/folego-funil').catch(() => null), []);
  const [s, setS] = useState<S | null>(null);
  useEffect(() => {
    if (info.data) setS(info.data.settings);
  }, [info.data]);
  if (!info.data?.available || !s) return null;
  const set = (p: Partial<S>) => setS({ ...s, ...p });
  const d = info.data.defaults;
  const textBox = (key: string, label: string) => (
    <Field key={key} label={label}>
      <textarea rows={2} style={{ width: '100%' }} value={s.texts[key] ?? d.texts[key] ?? ''} onChange={(e) => set({ texts: { ...s.texts, [key]: e.target.value } })} />
    </Field>
  );
  const mailBox = (key: string, label: string) => (
    <div key={key} style={{ margin: '8px 0' }}>
      <Field label={`${label}: assunto`}>
        <input style={{ width: '100%' }} value={s.texts[`${key}_subject`] ?? d.texts[`${key}_subject`] ?? ''} onChange={(e) => set({ texts: { ...s.texts, [`${key}_subject`]: e.target.value } })} />
      </Field>
      {textBox(key, `${label}: texto`)}
    </div>
  );
  const save = async () => {
    const r = await act(() => api.put<{ settings: S }>('/api/folego-funil/settings', s), 'Salvo');
    if (r) setS(r.settings);
  };

  return (
    <div className="card">
      <h2 style={{ margin: 0 }}>Funil comercial: limite, horário e cadência</h2>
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
            {info.data.is_folego && (<>Link do quiz: <a href={info.data.quiz_url} target="_blank" rel="noreferrer">{location.origin + info.data.quiz_url}</a>. </>)}
            Para colocar um contato na cadência, coloque a tag <code>cadencia-folego</code> nele.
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
            <input type="checkbox" checked={s.sdr_on} onChange={(e) => set({ sdr_on: e.target.checked })} />
            <strong>{s.sdr_on ? 'SDR de IA ligado' : 'SDR de IA desligado'}</strong> (responde os leads do funil e marca a reunião)
          </label>
          {s.sdr_on && (
            <Field label="Calendário das reuniões" hint={info.data.calendars.length ? 'A IA só oferece horários livres dele' : 'Crie um calendário na Agenda; sem ele a IA passa a conversa para você'}>
              <select value={s.calendar_id} onChange={(e) => set({ calendar_id: e.target.value })}>
                <option value="">{info.data.calendars.length === 1 ? info.data.calendars[0].name : 'Escolha um'}</option>
                {info.data.calendars.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </Field>
          )}
          <details style={{ margin: '8px 0' }}>
            <summary style={{ cursor: 'pointer' }}><strong>Textos das mensagens</strong></summary>
            <p className="muted small">
              Preenchidos sozinhos: <code>{'{nome}'}</code> e <code>{'{empresa}'}</code> (do lead), <code>{'{atendente}'}</code>, <code>{'{minha_empresa}'}</code> e <code>{'{quando}'}</code> (data marcada). Apagou o texto, a mensagem não sai.
            </p>
            <Field label="Quem assina as mensagens">
              <Input value={s.atendente} placeholder={d.atendente || 'Nome de quem atende'} onChange={(v) => set({ atendente: String(v) })} />
            </Field>
            <Field label="Instruções do SDR de IA" hint="Como falar, o que perguntar, o que nunca dizer. Ele nunca se passa por humano.">
              <textarea rows={6} style={{ width: '100%' }} value={s.instructions} placeholder={d.instructions} onChange={(e) => set({ instructions: e.target.value })} />
            </Field>
            {MAIN.map(([k, label]) => textBox(k, label))}
            <h4 style={{ margin: '12px 0 4px' }}>Depois de marcar a reunião</h4>
            <p className="muted small">Também: <code>{'{hora}'}</code>, <code>{'{link}'}</code>, <code>{'{grupo}'}</code> e <code>{'{opcoes}'}</code>. Linha com link, grupo ou opções que não existem some sozinha.</p>
            {MEETING.map(([k, label]) => textBox(k, label))}
            <h4 style={{ margin: '12px 0 4px' }}>E-mails</h4>
            <p className="muted small">Em branco, o e-mail não sai. Linha com <code>{'{link}'}</code> sem link some sozinha. O rodapé com o descadastro é automático.</p>
            {EMAILS.map(([k, label]) => mailBox(k, label))}
            <h4 style={{ margin: '12px 0 4px' }}>Cadência</h4>
            {info.data.steps.map((st) => textBox(st.key, whenLabel(st)))}
            <button type="button" className="btn" onClick={() => set({ texts: {}, atendente: '', instructions: '' })}>Restaurar textos padrão</button>
          </details>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '8px 0' }}>
            <input type="checkbox" checked={s.meeting_on} onChange={(e) => set({ meeting_on: e.target.checked })} />
            <strong>{s.meeting_on ? 'Pós-agendamento ligado' : 'Pós-agendamento desligado'}</strong> (sala do Meet, convite, lembretes e recuperação de quem falta)
          </label>
          {s.meeting_on && (
            <>
              {!info.data.meet_ready && <p className="muted small">⚠️ Para criar a sala do Meet, conecte o Google Calendar em Minha conta. Sem isso o convite sai sem link e você recebe um aviso.</p>}
              <label style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '8px 0' }}>
                <input type="checkbox" checked={s.group_on} onChange={(e) => set({ group_on: e.target.checked })} />
                Criar um grupo de WhatsApp com o lead e mandar o link de entrada
              </label>
            </>
          )}
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '8px 0' }}>
            <input type="checkbox" checked={s.email_on} onChange={(e) => set({ email_on: e.target.checked })} />
            E-mail ligado (convite da reunião, e-mail do dia 4 e nutrição de quem não respondeu)
          </label>
          {s.email_on && !info.data.email_ready && <p className="muted small">⚠️ Nenhum provedor de e-mail ativo nesta subconta (Configurações → E-mail & SMS). Enquanto isso, nada é enviado.</p>}
        </>
      )}
      <button className="btn primary" onClick={save}>Salvar</button>
    </div>
  );
}
