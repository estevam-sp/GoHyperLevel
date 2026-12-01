/**
 * Hardware keyboard on iPad (Magic Keyboard, Smart Keyboard) and on every other device with one: the shortcuts the whole app knows,
 * and the pure matching of the ones this module adds (Cmd/Ctrl+N "Neu", Cmd/Ctrl+/ "Kürzel"). Cmd/Ctrl+K, +B, +Z and +Enter live
 * with their features (nav.tsx, theme/Sidebar.tsx, undo/Undo.tsx, the composers). Tests: tests/ios-logic.test.ts.
 */

export interface KeyLike {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  defaultPrevented?: boolean;
  isComposing?: boolean;
}

export type Shortcut = 'new' | 'help';

/** The shortcut this key press is, or null. Cmd on Apple devices, Ctrl elsewhere – both count. Never while a dead key / IME composes. */
export function matchShortcut(e: KeyLike): Shortcut | null {
  if (e.defaultPrevented || e.isComposing || e.altKey || !(e.metaKey || e.ctrlKey)) return null;
  const k = e.key.toLowerCase();
  if (k === 'n' && !e.shiftKey) return 'new';
  // Cmd+/ and (on layouts where "/" needs Shift) Cmd+?
  if (k === '/' || k === '?') return 'help';
  return null;
}

/** Cmd (Mac, iPad) or Ctrl (Windows, Linux) – for the labels. */
export const modKey = (platform: string, ua: string) => (/Mac|iPhone|iPad|iPod/.test(platform) || /iPad|iPhone|Macintosh/.test(ua) ? '⌘' : 'Ctrl');

export interface ShortcutRow {
  keys: string;
  text: string;
}

/** What the sheet lists. `mod` = ⌘ or Strg. */
export const shortcutRows = (mod: string): { group: string; rows: ShortcutRow[] }[] => [
  {
    group: 'Em todo lugar',
    rows: [
      { keys: `${mod} K`, text: 'Ir para e buscar: página, configuração, contato, negócio, projeto – ☆ fixa favoritos' },
      { keys: `${mod} J`, text: 'Abrir o assistente (chat) – apertar de novo vai para o campo de texto' },
      { keys: 'Alt J', text: 'Modo foco: falar com o assistente (segurar ou apertar rápido)' },
      { keys: `${mod} N`, text: 'Criar novo (a ação principal da página)' },
      { keys: `${mod} B`, text: 'Expandir ou recolher a barra lateral' },
      { keys: `${mod} Z`, text: 'Desfazer' },
      { keys: `${mod} /`, text: 'Esta visão geral' },
      { keys: 'Esc', text: 'Fechar janela, menu ou visão geral' },
      { keys: 'Tab · ⇧ Tab', text: 'Para o próximo · anterior elemento' },
    ],
  },
  {
    group: 'Em campos de texto',
    rows: [
      { keys: `${mod} ⏎`, text: 'Enviar ou salvar' },
      { keys: 'Apple Pencil', text: 'Escrever com a caneta em um campo (Scribble) – vira texto' },
    ],
  },
  { group: 'Na caixa de entrada', rows: [{ keys: '?', text: 'Mostra os atalhos da caixa de entrada (J/K, E, …)' }] },
];

/** Time holding Cmd/Ctrl alone before the hint appears (ms). */
export const HOLD_HINT_MS = 900;

/** The main action of the page: the first enabled, visible primary button in the page header (or anything marked data-new). */
export function primaryAction(root: ParentNode): HTMLElement | null {
  const found = root.querySelectorAll<HTMLElement>('[data-new], .page-head .actions .btn:not(.secondary):not(.ghost):not(.danger)');
  for (const el of found) {
    if ((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') continue;
    if (el.getClientRects().length === 0) continue;
    return el;
  }
  return null;
}
