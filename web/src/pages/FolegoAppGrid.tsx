/* i18n-ignore */
// Fork Fôlego: apps como grade de logos; o clique abre a página do app, com volta para todos.
import { useState, type ReactNode } from 'react';
import { ICONS, Icon, type IconName } from '../icons';
import './FolegoAppGrid.css';

export interface AppTile {
  key: string;
  name: string;
  icon: string;
  on?: boolean;
  desc?: string;
  group?: string;
}

/** Logo oficial em web/public/logos/<key>.svg; sem o arquivo, o ícone do app. */
export function AppLogo({ app, size = 34 }: { app: AppTile; size?: number }) {
  const [missing, setMissing] = useState(false);
  if (missing) return <Icon name={(app.icon in ICONS ? app.icon : 'channels') as IconName} size={size - 6} />;
  return <img src={`/logos/${app.key}.svg`} alt="" width={size} height={size} onError={() => setMissing(true)} />;
}

/** Lista em duas colunas (como uma loja de plugins): logo, nome, frase curta e o botão. */
export function AppGrid({ apps, onOpen }: { apps: AppTile[]; onOpen: (key: string) => void }) {
  const groups = [...new Set(apps.map((a) => a.group ?? ''))];
  return (
    <>
      {groups.map((g) => (
        <section key={g} className="fapps-group">
          {g && <h3>{g}</h3>}
          <div className="fapps">
            {apps
              .filter((a) => (a.group ?? '') === g)
              .map((a) => (
                <button key={a.key} type="button" className="fapp" onClick={() => onOpen(a.key)}>
                  <span className="fapp-logo">
                    <AppLogo app={a} size={24} />
                  </span>
                  <span className="fapp-text">
                    <span className="fapp-name">{a.name}</span>
                    {a.desc && <span className="fapp-desc">{a.desc}</span>}
                  </span>
                  <span className={`fapp-add${a.on ? ' on' : ''}`} aria-label={a.on ? 'Conectado' : 'Abrir'}>
                    {a.on ? '✓' : '+'}
                  </span>
                </button>
              ))}
          </div>
        </section>
      ))}
    </>
  );
}

export function AppDetail({ app, back, sub, action, children }: { app: AppTile; back: () => void; sub?: ReactNode; action?: ReactNode; children?: ReactNode }) {
  return (
    <div className="fapp-page">
      <button type="button" className="fapp-back" onClick={back}>
        ← Todos os apps
      </button>
      <div className="fapp-head">
        <span className="fapp-logo">
          <AppLogo app={app} />
        </span>
        <div className="fapp-title">
          <h2>{app.name}</h2>
          {sub && <div className="muted small">{sub}</div>}
        </div>
        {action}
      </div>
      {children}
    </div>
  );
}
