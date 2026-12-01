import { useRef, useState } from 'react';
import { useSession } from '../session';

/** Fork da agência: faixa de boas-vindas do dashboard (imagem de capa própria, vidro e filtros de período). Textos em português direto. */
const PERIODS: [string, string][] = [['7', '7 dias'], ['30', '30 dias'], ['90', '90 dias'], ['365', '12 meses']];
const KEY = 'folego.dash.cover';

export function PeriodPills({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="dx-pills" role="tablist" aria-label="Período">
      {PERIODS.map(([v, l]) => (
        <button key={v} type="button" role="tab" aria-selected={value === v} className={value === v ? 'on' : ''} onClick={() => onChange(v)}>
          {l}
        </button>
      ))}
    </div>
  );
}

/** Reduz a imagem escolhida para caber no armazenamento do navegador (largura 1600, JPEG). */
function shrink(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const w = Math.min(1600, img.width);
      const c = document.createElement('canvas');
      c.width = w;
      c.height = Math.round((img.height * w) / img.width);
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = () => reject(new Error('imagem inválida'));
    img.src = url;
  });
}

export function DashHero({ days, onDays }: { days: string; onDays: (v: string) => void }) {
  const session = useSession();
  const [cover, setCover] = useState(() => { try { return localStorage.getItem(KEY) ?? ''; } catch { return ''; } });
  const file = useRef<HTMLInputElement>(null);
  const now = new Date();
  const h = now.getHours();
  const hi = h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
  const first = String(session.user?.name ?? '').trim().split(/\s+/)[0] || '';
  const date = now.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
  const pick = async (f?: File) => {
    if (!f) return;
    try {
      const v = await shrink(f);
      localStorage.setItem(KEY, v);
      setCover(v);
    } catch { /* arquivo ruim ou sem espaço: mantém a capa atual */ }
  };
  const clear = () => { try { localStorage.removeItem(KEY); } catch { /* ignore */ } setCover(''); };
  return (
    <section className={`dx-hero${cover ? ' has-cover' : ''}`} style={cover ? { backgroundImage: `linear-gradient(105deg, rgba(4,40,110,.78), rgba(4,69,175,.35)), url(${cover})` } : undefined}>
      <span className="dx-orb dx-orb-a" aria-hidden="true" />
      <span className="dx-orb dx-orb-b" aria-hidden="true" />
      <div className="dx-hero-top">
        <div>
          <h1>{hi}{first ? `, ${first}` : ''}!</h1>
          <p>Resumo do seu negócio · <span className="dx-date">{date}</span></p>
        </div>
        <div className="dx-hero-tools">
          <PeriodPills value={days} onChange={onDays} />
          <button type="button" className="dx-ghost" onClick={() => file.current?.click()} title="Trocar a imagem de capa">Trocar capa</button>
          {cover && <button type="button" className="dx-ghost" onClick={clear} title="Voltar à capa padrão">Remover</button>}
          <input ref={file} type="file" accept="image/*" hidden onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
        </div>
      </div>
    </section>
  );
}
