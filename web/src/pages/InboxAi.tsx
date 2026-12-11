import { api } from '../api';
import { act, useLoad } from '../ui';

// Fork Fôlego: botão "IA" por conversa (modules/wa-ai.ts). Textos em português direto (fora do i18n).
type State = { active: boolean; reason: string; ready: boolean };

export function useWaAi(conversationId: string, refreshKey: unknown) {
  const state = useLoad(() => (conversationId ? api.get<State>(`/api/wa-ai/${conversationId}`) : Promise.resolve(null)), [conversationId, refreshKey]);
  const set = async (active: boolean) => {
    const r = await act(() => api.put<State>(`/api/wa-ai/${conversationId}`, { active }));
    if (r) state.setData(r);
  };
  return { state: state.data, set };
}

type WaAi = ReturnType<typeof useWaAi>;

export function AiSwitch({ ai }: { ai: WaAi }) {
  const on = !!ai.state?.active;
  return (
    <button type="button" role="switch" aria-checked={on} className={`cv-ai${on ? ' on' : ''}`} onClick={() => ai.set(!on)} title="A IA responde as mensagens de WhatsApp desta conversa">
      <span className="cv-ai-dot" /> {on ? 'IA ativa' : 'IA desligada'} <span className="cv-ai-knob" />
    </button>
  );
}

export function AiStrip({ ai }: { ai: WaAi }) {
  if (ai.state?.active)
    return (
      <div className="cv-strip on">
        <span className="cv-ai-dot" /> IA respondendo
        <button type="button" onClick={() => ai.set(false)}>
          Assumir
        </button>
      </div>
    );
  return ai.state?.reason ? <div className="cv-strip">IA desligada: {ai.state.reason}</div> : null;
}
