/* i18n-ignore */
// Fork Fôlego: relatório das campanhas por WhatsApp, agendado. Textos em português direto.
import { useRef, useState } from 'react';
import { api, dt } from '../api';
import { Check, Empty, Field, Input, Modal, Select, Spinner, act, confirmAsk, useLoad } from '../ui';

const WEEKDAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const PERIODS: [string, string][] = [['yesterday', 'Ontem'], ['7d', 'Últimos 7 dias'], ['14d', 'Últimos 14 dias'], ['30d', 'Últimos 30 dias'], ['month', 'Este mês'], ['last_month', 'Mês passado']];
const BLANK = { name: 'Relatório de campanhas', number_id: '', recipients: '', metrics: ['spend', 'conversations', 'cost_conversation', 'leads', 'cpl'], frequency: 'weekly', weekday: 1, day: 1, time: '09:00', period: '7d', by_campaign: true, intro: '', template: '', account_id: '', account_name: '', dashboard_id: '' };
const VARIABLES = ['titulo', 'conta', 'periodo', 'investimento', 'impressoes', 'cliques', 'ctr', 'conversas', 'custo_conversa', 'leads', 'cpl', 'vendas', 'receita', 'roas', 'campanhas', 'link'];
const EXAMPLE = '📊 *Resumo {{periodo}}*\n\nInvestimento: {{investimento}}\nConversas: {{conversas}}\nCusto por conversa: {{custo_conversa}}\nLeads: {{leads}}\nCPL: {{cpl}}\n\n{{campanhas}}';

const when = (r: any) =>
  r.frequency === 'daily' ? `Todo dia às ${r.time}` : r.frequency === 'monthly' ? `Todo dia ${r.day} do mês às ${r.time}` : `${r.weekday === 0 || r.weekday === 6 ? 'Todo' : 'Toda'} ${WEEKDAYS[r.weekday].toLowerCase()} às ${r.time}`;

export function FolegoWaReports() {
  const data = useLoad(() => api.get<any>('/api/settings/wa-reports'), []);
  const [form, setForm] = useState<any>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [groups, setGroups] = useState<{ id: string; name: string }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const accounts = useLoad(() => api.get<any>('/api/settings/wa-reports/accounts'), []);
  const message = useRef<HTMLTextAreaElement>(null);
  const dashboards = useLoad(() => api.get<any>('/api/settings/dashboards'), []);
  if (data.error) return <p className="rpt-error">{data.error}</p>;
  if (!data.data) return <Spinner />;
  const { reports, numbers, metrics, timezone } = data.data;
  const set = (k: string, v: unknown) => (setForm((f: any) => ({ ...f, [k]: v })), setPreview(null));
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    await act(fn);
    setBusy(false);
  };
  const open = (r?: any) => {
    setGroups(null);
    setPreview(null);
    setForm(r ? { ...r, recipients: r.recipients.join('\n') } : { ...BLANK, number_id: numbers[0]?.id ?? '' });
  };
  const save = () =>
    run(async () => {
      await (form.id ? api.put(`/api/settings/wa-reports/${form.id}`, form) : api.post('/api/settings/wa-reports', form));
      setForm(null);
      data.reload();
    });

  return (
    <div className="card">
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ flex: 1 }}>
          <h3 style={{ margin: 0 }}>Relatórios no WhatsApp</h3>
          <p className="muted small">Os números das campanhas desta subconta, enviados no horário marcado (fuso {timezone}).</p>
        </div>
        <button className="btn" disabled={!numbers.length} onClick={() => open()}>
          + Agendar relatório
        </button>
      </div>
      {!numbers.length && <p className="muted">Conecte um número de WhatsApp por QR code em Configurações → Canais para enviar.</p>}
      {!reports.length && numbers.length > 0 && <Empty>Nenhum relatório agendado.</Empty>}
      {reports.map((r: any) => (
        <div key={r.id} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', borderTop: '1px solid var(--line)', padding: '12px 0' }}>
          <div style={{ flex: 1, minWidth: 220 }}>
            <strong>{r.name}</strong>
            <div className="muted small">
              {when(r)} · {r.account_name ? `${r.account_name} · ` : ''}{r.recipients.length} destino(s) · {r.active ? `próximo: ${dt(r.next_at)}` : 'pausado'}
            </div>
            {r.last_status && <div className="muted small">Último envio: {r.last_status}{r.last_sent_at ? ` (${dt(r.last_sent_at)})` : ''}</div>}
          </div>
          <button className="btn small secondary" disabled={busy} onClick={async () => (await confirmAsk(`Enviar “${r.name}” agora para ${r.recipients.length} destino(s)?`)) && run(async () => (await api.post(`/api/settings/wa-reports/${r.id}/send`, {}), data.reload()))}>
            Enviar agora
          </button>
          <button className="btn small secondary" onClick={() => run(async () => (await api.put(`/api/settings/wa-reports/${r.id}`, { active: !r.active }), data.reload()))}>
            {r.active ? 'Pausar' : 'Ativar'}
          </button>
          <button className="btn small secondary" onClick={() => open(r)}>
            Editar
          </button>
          <button className="btn small secondary" onClick={async () => (await confirmAsk(`Excluir “${r.name}”?`)) && run(async () => (await api.del(`/api/settings/wa-reports/${r.id}`), data.reload()))}>
            Excluir
          </button>
        </div>
      ))}

      {form && (
        <Modal
          title={form.id ? 'Editar relatório' : 'Novo relatório'}
          onClose={() => setForm(null)}
          footer={
            <>
              <button className="btn secondary" disabled={busy} onClick={() => run(async () => setPreview((await api.post<any>('/api/settings/wa-reports/preview', form).then((r) => r.text ?? r.note))))}>
                Ver prévia
              </button>
              <button className="btn" disabled={busy} onClick={save}>
                Salvar
              </button>
            </>
          }
        >
          <Field label="Título da mensagem">
            <Input value={form.name} onChange={(v) => set('name', v)} />
          </Field>
          <Field label="Conta de anúncios" hint={accounts.error || (accounts.data && !accounts.data.accounts.length ? 'Conecte a Meta em Anúncios → Conexões desta subconta.' : 'Vendas e receita do CRM só aparecem para a conta ligada a esta subconta.')}>
            <Select
              value={form.account_id}
              onChange={(v) => (set('account_id', v), set('account_name', accounts.data?.accounts.find((a: any) => a.id === v)?.name ?? ''))}
              options={[['', 'A conta ligada a esta subconta'], ...(accounts.data?.accounts ?? []).map((a: any) => [a.id, a.name] as [string, string])]}
            />
          </Field>
          <Field label="Link do dashboard do cliente (opcional)" hint="Vai no fim da mensagem, ou onde você escrever {{link}}. Crie na aba Dashboard do cliente.">
            <Select value={form.dashboard_id ?? ''} onChange={(v) => set('dashboard_id', v)} options={[['', 'Sem link'], ...(dashboards.data?.dashboards ?? []).map((d: any) => [d.id, d.name] as [string, string])]} />
          </Field>
          <Field label="Enviar pelo número">
            <Select value={form.number_id} onChange={(v) => (set('number_id', v), setGroups(null))} options={numbers.map((n: any) => [n.id, `${n.label || n.phone} (${n.location})`])} />
          </Field>
          <Field label="Para quem" hint="Um número com DDD por linha (ex.: 11 98929-4147) ou um grupo.">
            <textarea rows={3} value={form.recipients} onChange={(e) => set('recipients', e.target.value)} />
          </Field>
          {groups === null ? (
            <button type="button" className="btn small secondary" disabled={busy || !form.number_id} onClick={() => run(async () => setGroups(await api.get<any>(`/api/settings/wa-reports/groups?number_id=${form.number_id}`)))}>
              Escolher um grupo
            </button>
          ) : groups.length ? (
            <Field label="Adicionar grupo">
              <Select value="" onChange={(v) => v && set('recipients', [form.recipients.trim(), v].filter(Boolean).join('\n'))} options={[['', 'Escolha…'], ...groups.map((g) => [g.id, g.name] as [string, string])]} />
            </Field>
          ) : (
            <p className="muted small">Nenhum grupo encontrado neste número.</p>
          )}
          <Field label="Frequência">
            <Select value={form.frequency} onChange={(v) => set('frequency', v)} options={[['daily', 'Todo dia'], ['weekly', 'Toda semana'], ['monthly', 'Todo mês']]} />
          </Field>
          {form.frequency === 'weekly' && (
            <Field label="Dia da semana">
              <Select value={String(form.weekday)} onChange={(v) => set('weekday', Number(v))} options={WEEKDAYS.map((d, i) => [String(i), d])} />
            </Field>
          )}
          {form.frequency === 'monthly' && (
            <Field label="Dia do mês (1 a 28)">
              <Input type="number" value={String(form.day)} onChange={(v) => set('day', Number(v))} />
            </Field>
          )}
          <Field label="Horário">
            <Input type="time" value={form.time} onChange={(v) => set('time', v)} />
          </Field>
          <Field label="Período dos dados" hint="Sempre dias completos, até ontem.">
            <Select value={form.period} onChange={(v) => set('period', v)} options={PERIODS} />
          </Field>
          <Field label={form.template ? 'Dados do bloco {{campanhas}}' : 'O que enviar'}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 16px' }}>
              {metrics.map((m: any) => (
                <Check key={m.key} label={m.label} checked={form.metrics.includes(m.key)} onChange={(on) => set('metrics', on ? [...form.metrics, m.key] : form.metrics.filter((x: string) => x !== m.key))} />
              ))}
            </div>
          </Field>
          {!form.template && <Check label="Detalhar por campanha (até 8)" checked={form.by_campaign} onChange={(v) => set('by_campaign', v)} />}
          <Field label="Texto da mensagem (opcional)" hint="Em branco, o sistema monta sozinho. Escrevendo aqui, só vai o que estiver na caixa.">
            <textarea ref={message} rows={9} value={form.template} onChange={(e) => set('template', e.target.value)} placeholder={EXAMPLE} />
          </Field>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
            {!form.template && (
              <button type="button" className="btn small" onClick={() => set('template', EXAMPLE)}>
                Usar este exemplo
              </button>
            )}
            {VARIABLES.map((v) => (
              <button
                key={v}
                type="button"
                className="btn small secondary"
                onClick={() => {
                  const el = message.current;
                  const at = el?.selectionStart ?? form.template.length;
                  set('template', `${form.template.slice(0, at)}{{${v}}}${form.template.slice(el?.selectionEnd ?? at)}`);
                  el?.focus();
                }}
              >
                {`{{${v}}}`}
              </button>
            ))}
          </div>
          {!form.template && (
            <Field label="Mensagem sua (opcional)">
              <textarea rows={2} value={form.intro} onChange={(e) => set('intro', e.target.value)} placeholder="Oi! Segue o resumo da semana." />
            </Field>
          )}
          {preview !== null && <div style={{ whiteSpace: 'pre-wrap', padding: 12, border: '1px solid var(--line)', borderRadius: 12 }}>{preview}</div>}
        </Modal>
      )}
    </div>
  );
}
