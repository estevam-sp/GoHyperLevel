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
}

/** Logo oficial em web/public/logos/<key>.svg; sem o arquivo, o ícone do app. */
export function AppLogo({ app, size = 34 }: { app: AppTile; size?: number }) {
  const [missing, setMissing] = useState(false);
  if (missing) return <Icon name={(app.icon in ICONS ? app.icon : 'channels') as IconName} size={size - 6} />;
  return <img src={`/logos/${app.key}.svg`} alt="" width={size} height={size} onError={() => setMissing(true)} />;
}

export function AppGrid({ apps, onOpen }: { apps: AppTile[]; onOpen: (key: string) => void }) {
  return (
    <div className="fapps">
      {apps.map((a) => (
        <button key={a.key} type="button" className="fapp" onClick={() => onOpen(a.key)} title={a.name}>
          <span className="fapp-logo">
            <AppLogo app={a} />
            {a.on && <span className="fapp-on" aria-label="Conectado" />}
          </span>
          <span className="fapp-name">{a.name}</span>
        </button>
      ))}
    </div>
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
