// Fork Fôlego: Groq direto na lista "Provedor de IA" do Assistente. Usa as conexões e a atribuição de "Provedores de IA (BYOK)".
/* i18n-ignore */
import { useState } from 'react';
import { api } from '../api';
import { Field, Input, Select, act, useLoad } from '../ui';

const USES = ['text', 'summary', 'agent'] as const;
const MODELS = ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile', 'qwen/qwen3-32b'];

export function useGroq(version: number, onChange: () => void) {
  const data = useLoad(() => api.get<any>('/api/ai-connections'), [version]);
  const [wanted, setWanted] = useState(false);
  const all: any[] = data.data?.connections ?? [];
  const groq = all.filter((c) => c.provider === 'groq' && c.enabled !== false && c.capabilities.includes('text')).sort((a, b) => (a.scope === 'location' ? -1 : 1) - (b.scope === 'location' ? -1 : 1))[0];
  const routing = data.data?.routing;
  const route = routing?.location?.text ?? routing?.agency?.text;
  const inUse = !!route && all.find((c) => c.id === route.connection_id)?.provider === 'groq';

  const done = async () => {
    setWanted(false);
    await data.reload();
    onChange();
  };
  const assign = async (id: string, model?: string) => {
    const entry = { connection_id: id, ...(model ? { model } : {}) };
    const r = await act(() => api.put('/api/ai-connections/routing', { routing: Object.fromEntries(USES.map((u) => [u, entry])) }), 'Groq ativado');
    if (r) await done();
  };
  return {
    selected: wanted || inUse,
    pick: () => (groq ? void assign(groq.id) : setWanted(true)),
    /** Voltar para Anthropic/OpenAI: tira só as atribuições desta subconta que apontam para o Groq. */
    leave: async () => {
      setWanted(false);
      let changed = false;
      for (const usage of USES) {
        const id = routing?.location?.[usage]?.connection_id;
        if (id && all.find((c) => c.id === id)?.provider === 'groq') changed = !!(await act(() => api.put('/api/ai-connections/routing', { usage, connection_id: '' }))) || changed;
      }
      if (changed) await done();
    },
    groq,
    model: route?.model || groq?.models?.text || MODELS[0],
    setModel: (m: string) => groq && void assign(groq.id, m),
    create: async (key: string) => {
      const c = await act(() => api.post<any>('/api/ai-connections', { provider: 'groq', label: 'Groq', api_key: key.trim(), model: MODELS[0] }));
      if (c) await assign(c.id);
    },
  };
}

export function GroqFields({ groq }: { groq: ReturnType<typeof useGroq> }) {
  const [key, setKey] = useState('');
  if (!groq.groq)
    return (
      <>
        <Field label="Chave do Groq" hint={<>Crie em <a href="https://console.groq.com/keys" target="_blank" rel="noreferrer">console.groq.com/keys</a>. Ela é guardada criptografada e não aparece de novo.</>}>
          <Input type="password" autoComplete="off" value={key} onChange={setKey} placeholder="gsk_…" />
        </Field>
        <p>
          <button className="btn secondary" disabled={!key.trim()} onClick={() => void groq.create(key)}>
            Salvar chave e usar o Groq
          </button>
        </p>
      </>
    );
  const models = MODELS.includes(groq.model) ? MODELS : [groq.model, ...MODELS];
  return (
    <>
      <p className="muted small">Groq conectado. O texto das conversas é enviado ao Groq; o plano grátis tem limite por minuto e por dia.</p>
      <Field label="Modelo do Groq">
        <Select value={groq.model} onChange={groq.setModel} options={models.map((m) => [m, m] as [string, string])} />
      </Field>
    </>
  );
}
