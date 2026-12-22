import { useState } from 'react';
import { api } from '../api';
import { Badge, Field, Input, Select, Spinner, Textarea, act, useLoad } from '../ui';

/** Fork Fôlego: modelos de mensagem do WhatsApp oficial – lista com a situação na Meta e criação (só texto). */

type Modelo = { name: string; language: string; category: string; status: string; body: string; rejected_reason: string };

const SITUACAO: Record<string, [string, 'green' | 'yellow' | 'red' | 'gray']> = {
  APPROVED: ['Aprovado', 'green'],
  PENDING: ['Em análise', 'yellow'],
  REJECTED: ['Recusado', 'red'],
  PAUSED: ['Pausado', 'gray'],
  DISABLED: ['Desativado', 'gray'],
};
const CATEGORIA: Record<string, string> = { UTILITY: 'Serviço', MARKETING: 'Marketing', AUTHENTICATION: 'Autenticação' };
const VAZIO = { name: '', category: 'UTILITY', language: 'pt_BR', body: '' };

/** "Confirmação da reunião" → "confirmacao_da_reuniao" (formato que a Meta aceita). */
const nomeMeta = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9_]+/g, '_').slice(0, 512);

export function FolegoWaModelos() {
  const list = useLoad(() => api.get<{ enabled: boolean; templates: Modelo[] }>('/api/settings/meta/templates'), []);
  const [novo, setNovo] = useState(false);
  const [f, setF] = useState(VAZIO);
  const [ex, setEx] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  if (list.data && !list.data.enabled) return null;
  const campos = Math.max(0, ...[...f.body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1])));
  const pronto = !!f.name && !!f.body.trim() && Array.from({ length: campos }, (_, i) => ex[i]?.trim()).every(Boolean);

  const enviar = async () => {
    setBusy(true);
    const r = await act(() => api.post('/api/settings/meta/templates', { ...f, examples: ex.slice(0, campos) }), 'Modelo enviado para análise da Meta');
    setBusy(false);
    if (!r) return;
    setF(VAZIO);
    setEx([]);
    setNovo(false);
    list.reload();
  };

  return (
    <div style={{ borderTop: '1px solid var(--border)', marginTop: 16, paddingTop: 12 }}>
      <div className="row" style={{ alignItems: 'center', justifyContent: 'space-between' }}>
        <h3 style={{ margin: 0 }}>Modelos de mensagem</h3>
        <div className="row">
          <button type="button" className="btn small secondary" onClick={list.reload}>
            Atualizar
          </button>
          <button type="button" className="btn small" onClick={() => setNovo((v) => !v)}>
            {novo ? 'Cancelar' : 'Novo modelo'}
          </button>
        </div>
      </div>

      {novo && (
        <div style={{ marginTop: 10 }}>
          <Field label="Nome do modelo" hint="Só letras minúsculas, números e _">
            <Input value={f.name} onChange={(v) => setF({ ...f, name: nomeMeta(v) })} placeholder="confirmacao_reuniao" />
          </Field>
          <div className="grid2">
            <Field label="Categoria" hint="Serviço: aviso ou confirmação. Marketing: oferta ou novidade.">
              <Select value={f.category} onChange={(v) => setF({ ...f, category: v })} options={[['UTILITY', 'Serviço'], ['MARKETING', 'Marketing']]} />
            </Field>
            <Field label="Idioma">
              <Select value={f.language} onChange={(v) => setF({ ...f, language: v })} options={[['pt_BR', 'Português (Brasil)'], ['en_US', 'Inglês'], ['es', 'Espanhol']]} />
            </Field>
          </div>
          <Field label="Texto da mensagem" hint="Use {{1}}, {{2}}… onde o conteúdo muda a cada envio.">
            <Textarea value={f.body} onChange={(v) => setF({ ...f, body: v })} rows={4} maxLength={1024} placeholder="Olá {{1}}, sua reunião está marcada para {{2}}. Até lá!" />
          </Field>
          <button type="button" className="btn small secondary" onClick={() => setF({ ...f, body: `${f.body}{{${campos + 1}}}` })}>
            Inserir campo
          </button>
          {Array.from({ length: campos }, (_, i) => (
            <Field key={i} label={`Exemplo do campo {{${i + 1}}}`}>
              <Input value={ex[i] ?? ''} onChange={(v) => setEx((cur) => Object.assign([...cur], { [i]: v }))} placeholder={i === 0 ? 'Maria' : ''} />
            </Field>
          ))}
          <div className="actions" style={{ marginTop: 12 }}>
            <button type="button" className="btn" disabled={!pronto || busy} onClick={enviar}>
              {busy ? 'Enviando…' : 'Enviar para aprovação'}
            </button>
          </div>
        </div>
      )}

      {list.error ? (
        <p className="muted small">{list.error}</p>
      ) : !list.data ? (
        <Spinner />
      ) : !list.data.templates.length ? (
        <p className="muted small">Nenhum modelo ainda.</p>
      ) : (
        list.data.templates.map((t) => {
          const [rotulo, tom] = SITUACAO[t.status] ?? [t.status, 'gray'];
          return (
            <div key={`${t.name}|${t.language}`} style={{ padding: '8px 0', borderBottom: '1px solid var(--border)' }}>
              <div className="row" style={{ alignItems: 'center', justifyContent: 'space-between' }}>
                <b>{t.name}</b>
                <Badge tone={tom}>{rotulo}</Badge>
              </div>
              <div className="muted small">
                {CATEGORIA[t.category] ?? t.category} · {t.language}
                {t.rejected_reason ? ` · motivo: ${t.rejected_reason}` : ''}
              </div>
              <div className="small">{t.body}</div>
            </div>
          );
        })
      )}
    </div>
  );
}
