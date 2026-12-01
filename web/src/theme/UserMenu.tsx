import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { leftDemo } from '../demo';
import { Icon } from '../icons';
import { AboutLink } from '../pages/About';
import type { Session } from '../session';
import { BASE, act, navigate } from '../ui';
import { update, usePrefs } from './store';

// Fork Fôlego: textos em português direto (fora dos catálogos do i18n).
// i18n-ignore
const TXT = { theme: 'Tema', light: 'Claro', dark: 'Escuro', auto: 'Auto', look: 'Aparência e cores', out: 'Sair', open: 'Menu da conta' };

/** O "E" do canto direito do cabeçalho: abre a caixa da conta (tema claro/escuro, aparência, sobre, sair). */
export function UserMenu({ session }: { session: Session }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const prefs = usePrefs();
  const name = session.user.name || session.user.email || '?';
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', off);
    document.addEventListener('keydown', esc);
    return () => (document.removeEventListener('mousedown', off), document.removeEventListener('keydown', esc));
  }, [open]);
  const logout = async () => {
    await act(() => api.post('/api/auth/logout'));
    leftDemo();
    location.href = BASE;
  };
  const modes: [string, string][] = [['light', TXT.light], ['dark', TXT.dark], ['system', TXT.auto]];
  return (
    <div className="user-menu" ref={ref}>
      <button className="top-avatar" onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open} aria-label={TXT.open} title={name} data-tour="account">
        {name.trim().charAt(0).toUpperCase()}
      </button>
      {open && (
        <div className="user-pop" role="menu">
          <div className="user-pop-who">
            <strong>{session.user.name || session.user.email}</strong>
            {session.user.name && session.user.email && <span className="muted small">{session.user.email}</span>}
          </div>
          <div className="user-pop-theme" role="group" aria-label={TXT.theme}>
            {modes.map(([k, label]) => (
              <button key={k} type="button" className={prefs.mode === k ? 'on' : ''} aria-pressed={prefs.mode === k} onClick={() => void update({ mode: k as any })}>
                {label}
              </button>
            ))}
          </div>
          <button type="button" className="user-pop-item" role="menuitem" onClick={() => (setOpen(false), navigate('settings/appearance'))}>
            <Icon name="palette" size={16} /> {TXT.look}
          </button>
          <div className="user-pop-about">
            <AboutLink />
          </div>
          <button type="button" className="user-pop-item out" role="menuitem" onClick={() => void logout()}>
            <Icon name="logout" size={16} /> {TXT.out}
          </button>
        </div>
      )}
    </div>
  );
}
