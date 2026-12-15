/* i18n-ignore */
// Fork Fôlego: disparos no WhatsApp com regras para poupar o chip.
import { useEffect, useState } from 'react';
import { api } from '../api';
import { Check, Empty, Field, Input, Spinner, Textarea, act, confirmAsk, toast, useLoad } from '../ui';

const DAYS: [string, string][] = [['mon', 'Seg'], ['tue', 'Ter'], ['wed', 'Qua'], ['thu', 'Qui'], ['fri', 'Sex'], ['sat', 'Sáb'], ['sun', 'Dom']];
const STATUS: Record<string, string> = { running: 'Enviando', paused: 'Pausado', done: 'Concluído' };

export function FolegoBlast() {
  const data = useLoad(() => api.get<any>('/api/folego/blasts'), []);
  const [form, setForm] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    await act(fn);
    setBusy(false);
  };
  const running = data.data?.blasts.some((b: any) => b.status === 'running');
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => data.reload(), 30_000);
    return () => clearInterval(timer);
  }, [running]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!data.data) return data.error ? <p className="rpt-error">{data.error}</p> : <Spinner />;
  const { blasts, numbers, defaults } = data.data;
  const set = (patch: object) => setForm({ ...form, ...patch });
  const flip = (list: string[], v: string, on: boolean) => (on ? [...list, v] : list.filter((x) => x !== v));
  const open = () => setForm({ ...defaults, name: '', number_ids: numbers.filter((n: any) => n.status === 'open').map((n: any) => n.id), messages: [defaults.messages[0], '', ''] });
  const create = () =>
    run(async () => {
      const b = await api.post<any>('/api/folego/blasts', form);
      toast(`Disparo criado com ${b.pending} contato(s). Confira e clique em Iniciar.`);
      setForm(null);
      data.reload();
    });
  const number = (key: string, label: string) => (
    <Field label={label}>
      <Input type="number" value={String(form[key])} onChange={(v) => set({ [key]: v })} />
    </Field>
  );

  return (
    <>
      <div className="card">
        <h3 style={{ marginTop: 0 }}>Disparos no WhatsApp</h3>
        <p className="muted small">
          Envia uma mensagem por vez para os contatos de uma etiqueta, respeitando limite diário, intervalo e horário. Quem responder “SAIR” é bloqueado.
          Nenhuma regra garante que o número não seja bloqueado: use um chip só para prospecção.
        </p>
        <h4>Seus números</h4>
        {!numbers.length ? (
          <Empty>Nenhum número. Conecte em Configurações → Canais.</Empty>
        ) : (
          numbers.map((n: any) => (
            <p key={n.id} className="small" style={{ margin: '4px 0' }}>
              <strong>{n.label}</strong> · {n.status === 'open' ? 'conectado' : 'desconectado'} · {n.sent_today} enviada(s) hoje
              {n.blocked && <span style={{ color: 'var(--danger, #c0392b)' }}> · retirado da fila ({n.blocked})</span>}
            </p>
          ))
        )}
        {!form && (
          <button className="btn" style={{ marginTop: 8 }} disabled={!numbers.length} onClick={open}>
            Novo disparo
          </button>
        )}
      </div>

      {form && (
        <div className="card" style={{ marginTop: 14 }}>
          <Field label="Nome do disparo">
            <Input value={form.name} onChange={(v) => set({ name: v })} placeholder="Metalúrgicas de Joinville" />
          </Field>
          <Field label="Enviar para os contatos com a etiqueta">
            <Input value={form.tag} onChange={(v) => set({ tag: v })} />
          </Field>
          <Field label="Números que vão enviar (se um cair, os outros continuam)">
            <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
              {numbers.map((n: any) => (
                <Check key={n.id} checked={form.number_ids.includes(n.id)} onChange={(v) => set({ number_ids: flip(form.number_ids, n.id, v) })} label={n.label} />
              ))}
            </div>
          </Field>
          {[0, 1, 2].map((i) => (
            <Field key={i} label={i ? `Versão ${i + 1} da mensagem (opcional)` : 'Mensagem'}>
              <Textarea rows={4} value={form.messages[i]} onChange={(v) => set({ messages: form.messages.map((m: string, k: number) => (k === i ? v : m)) })} />
            </Field>
          ))}
          <p className="muted small">Variáveis: {'{{empresa}} {{nome}} {{cidade}}'}. As versões se alternam.</p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 }}>
            {number('daily_limit', 'Máximo por número/dia')}
            {number('min_gap', 'Intervalo mínimo (min)')}
            {number('max_gap', 'Intervalo máximo (min)')}
            {number('start_hour', 'Começa às (hora)')}
            {number('end_hour', 'Termina às (hora)')}
            {number('max_failures', 'Falhas seguidas p/ pausar número')}
          </div>
          <Check checked={form.warmup} onChange={(v) => set({ warmup: v })} label="Aquecer o chip: até 10 por dia na 1ª semana e 20 na 2ª" />
          <Field label="Dias">
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              {DAYS.map(([k, label]) => (
                <Check key={k} checked={form.weekdays.includes(k)} onChange={(v) => set({ weekdays: flip(form.weekdays, k, v) })} label={label} />
              ))}
            </div>
          </Field>
          <button className="btn" disabled={busy} onClick={create}>Criar disparo</button>
          <button className="btn secondary" style={{ marginLeft: 8 }} onClick={() => setForm(null)}>Cancelar</button>
        </div>
      )}

      {blasts.map((b: any) => (
        <div key={b.id} className="card" style={{ marginTop: 14 }}>
          <h4 style={{ margin: 0 }}>{b.name} · {STATUS[b.status] ?? b.status}</h4>
          <p className="small" style={{ margin: '6px 0' }}>
            {b.sent} enviada(s) · {b.replied} resposta(s) · {b.pending} na fila · {b.failed} falha(s) · {b.skipped} pulada(s)
          </p>
          {b.note && <p className="muted small">{b.note}</p>}
          {b.status !== 'done' && (
            <button
              className="btn small"
              disabled={busy}
              onClick={async () => {
                const next = b.status === 'running' ? 'paused' : 'running';
                if (next === 'running' && !(await confirmAsk(`Iniciar o envio automático para ${b.pending} contato(s)?`))) return;
                await run(async () => (await api.put(`/api/folego/blasts/${b.id}`, { status: next }), data.reload()));
              }}
            >
              {b.status === 'running' ? 'Pausar' : 'Iniciar'}
            </button>
          )}
          <button className="btn small secondary" style={{ marginLeft: 8 }} onClick={async () => (await confirmAsk(`Excluir o disparo “${b.name}”?`)) && run(async () => (await api.del(`/api/folego/blasts/${b.id}`), data.reload()))}>
            Excluir
          </button>
        </div>
      ))}
    </>
  );
}
