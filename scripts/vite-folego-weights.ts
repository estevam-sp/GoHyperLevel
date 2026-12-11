// Fork Fôlego: afina os pesos de fonte de todo o CSS na montagem (600–650 → 500, 700+ → 600), sem editar os arquivos originais.
const thinner = (w: number) => (w >= 700 ? 600 : w >= 550 ? 500 : w);

export const folegoWeights = {
  postcssPlugin: 'folego-weights',
  Declaration(decl: { prop: string; value: string; parent?: { type?: string; name?: string } }) {
    if (decl.parent?.type === 'atrule' && decl.parent.name === 'font-face') return;
    let next = decl.value;
    if (decl.prop === 'font-weight') next = next.replace(/^bold(er)?\b/, '600').replace(/^\d{3}\b/, (w) => String(thinner(Number(w))));
    else if (decl.prop === 'font') next = next.replace(/^((?:italic )?)(\d{3}|bold)(?= )/, (_, i: string, w: string) => `${i}${thinner(w === 'bold' ? 700 : Number(w))}`);
    if (next !== decl.value) decl.value = next;
  },
};
