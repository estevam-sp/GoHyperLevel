/* i18n-ignore */
// Fork Fôlego: tela do SDR do funil (aba do Assistente de IA, só com a flag "folego_funil"). Texto fixo em português.
import { useEffect, useState, type ReactNode } from 'react';
import { api } from '../api';
import { Check, Empty, Field, Input, Spinner, Textarea, act, toast, useLoad } from '../ui';
import './FolegoSdr.css';

interface Config {
  about: string;
  instructions: string;
  banned: string[];
  questions: string[];
  objections: { q: string; a: string; proof: string }[];
  proofs: { item: string; when: string }[];
  price_on: boolean;
  prices: { niche: string; text: string }[];
  handoff: string[];
}
interface Info {
  sdr_on: boolean;
  atendente: string;
  calendar_id: string;
  notify_phone: string;
  config: Config;
  defaults: Config;
  library: { id: string; label: string; name: string }[];
  calendars: { id: string; name: string }[];
}
type Turn = { from: 'lead' | 'me'; text: string };

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="card fsdr-sec">
      <h3>{title}</h3>
      {hint && <p className="muted small">{hint}</p>}
      {children}
    </section>
  );
}

/** Lista editável e ordenável; `render` desenha os campos de uma linha. */
function Rows<T>({ rows, onChange, render, empty, add }: { rows: T[]; onChange: (r: T[]) => void; render: (row: T, set: (v: T) => void) => ReactNode; empty: T; add: string }) {
  const move = (i: number, to: number) => {
    const next = [...rows];
    next.splice(to, 0, ...next.splice(i, 1));
    onChange(next);
  };
  return (
    <>
      {rows.map((row, i) => (
        <div className="fsdr-row" key={i}>
          <div className="fsdr-fields">{render(row, (v) => onChange(rows.map((r, n) => (n === i ? v : r))))}</div>
          <div className="fsdr-tools">
            <button type="button" className="btn secondary small" disabled={i === 0} onClick={() => move(i, i - 1)} aria-label="Subir">↑</button>
            <button type="button" className="btn secondary small" disabled={i === rows.length - 1} onClick={() => move(i, i + 1)} aria-label="Descer">↓</button>
            <button type="button" className="btn secondary small" onClick={() => onChange(rows.filter((_, n) => n !== i))} aria-label="Remover">✕</button>
          </div>
        </div>
      ))}
      <button type="button" className="btn secondary small" onClick={() => onChange([...rows, empty])}>+ {add}</button>
    </>
  );
}

export function FolegoSdr() {
  const info = useLoad(() => api.get<Info>('/api/folego-funil/sdr'), []);
  const [s, setS] = useState<Info>();
  const [chat, setChat] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => setS(info.data), [info.data]);
  if (!s) return info.error ? <Empty>{info.error}</Empty> : <Spinner />;
  const c = s.config;
  const set = (p: Partial<Info>) => setS({ ...s, ...p });
  const cfg = (p: Partial<Config>) => set({ config: { ...c, ...p } });
  const nameOf = (id: string) => {
    const m = s.library.find((x) => x.id === id);
    return m ? m.label || m.name : '';
  };
  const payload = () => ({ sdr_on: s.sdr_on, atendente: s.atendente, calendar_id: s.calendar_id, notify_phone: s.notify_phone, config: s.config });
  const save = async () => {
    const r = await act(() => api.put<Info>('/api/folego-funil/sdr', payload()), 'Salvo');
    if (r) setS(r);
  };
  const send = async () => {
    const text = draft.trim();
    if (!text || busy) return;
    const next: Turn[] = [...chat, { from: 'lead', text }];
    setChat(next);
    setDraft('');
    setBusy(true);
    try {
      const r = await api.post<{ reply: string; handoff: boolean; reason: string; proof: string }>('/api/folego-funil/sdr/test', { ...payload(), messages: next });
      const out: Turn[] = r.reply.split(/\n\s*\n/).filter(Boolean).map((t) => ({ from: 'me', text: t }));
      if (r.proof) out.splice(1, 0, { from: 'me', text: `📎 ${r.proof}` });
      if (r.handoff) out.push({ from: 'me', text: `🙋 Passaria para você: ${r.reason || 'sem motivo informado'}` });
      setChat([...next, ...out]);
    } catch (e) {
      toast((e as Error).message);
      setChat(chat);
      setDraft(text);
    } finally {
      setBusy(false);
    }
  };
  const lines = (value: string[], on: (v: string[]) => void, add: string) => (
    <Rows rows={value} onChange={on} empty="" add={add} render={(row, setRow) => <Input value={row} onChange={(v) => setRow(String(v))} />} />
  );

  return (
    <div className="fsdr">
      <div className="fsdr-main">
        <Section title="SDR do funil" hint="Responde os contatos em que o assistente está ligado (botão IA na conversa, ou o passo “Assistente de IA: ligar” nas automações). Não depende da cadência por código.">
          <Check checked={s.sdr_on} onChange={(v) => set({ sdr_on: v })} label="Usar o SDR com as regras desta tela" />
          <div className="fsdr-grid">
            <Field label="Quem assina">
              <Input value={s.atendente} onChange={(v) => set({ atendente: String(v) })} />
            </Field>
            <Field label="Calendário das reuniões" hint="Ele só oferece horários livres">
              <select value={s.calendar_id} onChange={(e) => set({ calendar_id: e.target.value })}>
                <option value="">{s.calendars.length === 1 ? s.calendars[0].name : 'Escolha um'}</option>
                {s.calendars.map((x) => (
                  <option key={x.id} value={x.id}>{x.name}</option>
                ))}
              </select>
            </Field>
            <Field label="Seu WhatsApp (avisos)" hint="Recebe quando ele passar a conversa">
              <Input value={s.notify_phone} onChange={(v) => set({ notify_phone: String(v) })} />
            </Field>
          </div>
        </Section>
        <Section title="Jeito de falar">
          <Field label="Instruções">
            <Textarea value={c.instructions} onChange={(v) => cfg({ instructions: v })} rows={5} />
          </Field>
          <Field label="Sobre a empresa" hint="O que faz, como trabalha e os números que pode citar">
            <Textarea value={c.about} onChange={(v) => cfg({ about: v })} rows={6} />
          </Field>
          <Field label="Palavras proibidas" hint="Separadas por vírgula">
            <Input value={c.banned.join(', ')} onChange={(v) => cfg({ banned: String(v).split(',').map((x) => x.trimStart()) })} />
          </Field>
        </Section>
        <Section title="O que ele precisa descobrir" hint="Uma pergunta por vez, nesta ordem.">
          {lines(c.questions, (questions) => cfg({ questions }), 'Pergunta')}
        </Section>
        <Section title="Provas" hint="Itens da biblioteca de mídia do WhatsApp. Cada contato recebe cada prova uma única vez.">
          <Rows
            rows={c.proofs}
            onChange={(proofs) => cfg({ proofs })}
            empty={{ item: '', when: '' }}
            add="Prova"
            render={(row, setRow) => (
              <>
                <select value={row.item} onChange={(e) => setRow({ ...row, item: e.target.value })}>
                  <option value="">Escolha o arquivo</option>
                  {s.library.map((m) => (
                    <option key={m.id} value={m.id}>{m.label || m.name}</option>
                  ))}
                </select>
                <Input value={row.when} placeholder="Quando usar" onChange={(v) => setRow({ ...row, when: String(v) })} />
              </>
            )}
          />
        </Section>
        <Section title="Objeções">
          <Rows
            rows={c.objections}
            onChange={(objections) => cfg({ objections })}
            empty={{ q: '', a: '', proof: '' }}
            add="Objeção"
            render={(row, setRow) => (
              <>
                <Input value={row.q} placeholder="O que o lead diz" onChange={(v) => setRow({ ...row, q: String(v) })} />
                <Textarea value={row.a} rows={2} placeholder="Como responder" onChange={(v) => setRow({ ...row, a: v })} />
                <select value={row.proof} onChange={(e) => setRow({ ...row, proof: e.target.value })}>
                  <option value="">Sem prova</option>
                  {c.proofs.map((p) => nameOf(p.item)).filter(Boolean).map((label) => (
                    <option key={label} value={label}>Enviar: {label}</option>
                  ))}
                </select>
              </>
            )}
          />
        </Section>
        <Section title="Preço">
          <Check checked={c.price_on} onChange={(v) => cfg({ price_on: v })} label="Pode falar de preço (só se perguntarem)" />
          {c.price_on ? (
            <Rows
              rows={c.prices}
              onChange={(prices) => cfg({ prices })}
              empty={{ niche: '', text: '' }}
              add="Nicho"
              render={(row, setRow) => (
                <>
                  <Input value={row.niche} placeholder="Nicho" onChange={(v) => setRow({ ...row, niche: String(v) })} />
                  <Textarea value={row.text} rows={2} placeholder="O que dizer" onChange={(v) => setRow({ ...row, text: v })} />
                </>
              )}
            />
          ) : (
            <p className="muted small">Se perguntarem, ele passa a conversa para você.</p>
          )}
        </Section>
        <Section title="Quando me chamar" hint="Pergunta “é robô?” é tratada à parte: ele não responde e chama você na hora.">
          {lines(c.handoff, (handoff) => cfg({ handoff }), 'Gatilho')}
        </Section>
        <div className="fsdr-save">
          <button type="button" className="btn" onClick={save}>Salvar</button>
          <button type="button" className="btn secondary" onClick={() => cfg(s.defaults)}>Restaurar texto padrão</button>
        </div>
      </div>
      <aside className="card fsdr-test">
        <h3>Testar</h3>
        <p className="muted small">Escreva como se fosse o lead. Nada é enviado no WhatsApp e vale o que está na tela, mesmo sem salvar.</p>
        <div className="fsdr-chat" aria-live="polite">
          {!chat.length && <p className="muted small">Ex.: “quanto custa?”</p>}
          {chat.map((m, i) => (
            <div key={i} className={`fsdr-msg ${m.from}`}>{m.text}</div>
          ))}
          {busy && <div className="fsdr-msg me muted">digitando…</div>}
        </div>
        <form
          className="fsdr-send"
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Mensagem do lead" aria-label="Mensagem do lead" />
          <button className="btn" disabled={busy || !draft.trim()}>Enviar</button>
        </form>
        {!!chat.length && (
          <button type="button" className="btn secondary small" onClick={() => setChat([])}>Recomeçar</button>
        )}
      </aside>
    </div>
  );
}
