// Fork Fôlego: troca os textos fixos em alemão por português NA MONTAGEM (dicionário web/src/i18n/ui-pt.ts),
// para a tela já nascer traduzida. O código-fonte não muda; o que não estiver no dicionário continua com o dom.ts.
import ts from 'typescript';
import type { Plugin } from 'vite';
import { UI_PT } from '../web/src/i18n/ui-pt.js';
import { UI_PT_EXTRA } from '../web/src/i18n/ui-pt-extra.js';
import { UI_PT_SCREENS } from '../web/src/i18n/ui-pt-screens.js';
import { UI_PT_FULL } from '../web/src/i18n/ui-pt-full.js';

const ATTRS = new Set(['placeholder', 'title', 'aria-label', 'alt', 'label', 'sub', 'hint', 'addLabel']);
const PROPS = new Set(['label', 'title', 'sub', 'hint', 'help', 'placeholder', 'desc', 'description', 'summary', 'addLabel']);
const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

export type UiText = { text: string; start: number; end: number; kind: 'jsx' | 'attr' | 'string' };

/** Textos que aparecem na tela: texto de JSX, atributos visíveis, literais dentro de {…} e propriedades label/title/… – nunca o argumento de t(). */
export function uiTexts(code: string, file: string): UiText[] {
  const sf = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: UiText[] = [];
  const add = (n: ts.Node, text: string, kind: UiText['kind']) => norm(text) && out.push({ text, start: n.getStart(sf), end: n.getEnd(), kind });
  const visible = (n: ts.StringLiteral): boolean => {
    let child: ts.Node = n;
    for (let p = n.parent; p; child = p, p = p.parent) {
      if (ts.isPropertyAssignment(p)) return child === p.initializer && PROPS.has(p.name.getText(sf).replace(/['"]/g, ''));
      if (ts.isConditionalExpression(p) && child !== p.condition) continue;
      if (ts.isBinaryExpression(p) && child === p.right && [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.AmpersandAmpersandToken].includes(p.operatorToken.kind)) continue;
      if (ts.isParenthesizedExpression(p)) continue;
      if (ts.isJsxAttribute(p)) return ATTRS.has(p.name.getText(sf));
      if (ts.isJsxExpression(p)) {
        if (ts.isJsxAttribute(p.parent)) return ATTRS.has(p.parent.name.getText(sf));
        return true;
      }
      return false;
    }
    return false;
  };
  const walk = (n: ts.Node) => {
    if (ts.isJsxText(n)) {
      if (norm(n.text)) out.push({ text: n.text, start: n.pos, end: n.end, kind: 'jsx' });
    } else if (ts.isStringLiteral(n) && visible(n)) add(n, n.text, ts.isJsxAttribute(n.parent) ? 'attr' : 'string');
    ts.forEachChild(n, walk);
  };
  walk(sf);
  return out;
}

export function ptUiPlugin(): Plugin {
  const dict = new Map(Object.entries({ ...UI_PT_FULL, ...UI_PT_SCREENS, ...UI_PT, ...UI_PT_EXTRA }).map(([k, v]) => [norm(k), v]));
  return {
    name: 'folego-pt-ui',
    enforce: 'pre',
    transform(code, id) {
      const file = id.replace(/\\/g, '/').split('?')[0];
      if (!file.includes('/web/src/') || file.includes('/web/src/i18n/') || !/\.tsx?$/.test(file)) return null;
      let next = code;
      for (const x of uiTexts(code, file).reverse()) {
        const pt = dict.get(norm(x.text));
        if (pt === undefined) continue;
        let out: string;
        if (x.kind === 'jsx') {
          const [, before, after] = /^(\s*)[\s\S]*?(\s*)$/.exec(x.text)!;
          out = `${before}{${JSON.stringify(pt)}}${after}`;
        } else if (x.kind === 'attr') out = `{${JSON.stringify(pt)}}`;
        else out = JSON.stringify(pt);
        next = next.slice(0, x.start) + out + next.slice(x.end);
      }
      return next === code ? null : { code: next, map: null };
    },
  };
}
