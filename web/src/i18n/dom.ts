/**
 * Fork da agência: tradução em tempo de execução dos textos fixos em alemão que ainda não passam por t().
 * O dicionário (ui-pt.ts) é carregado depois da primeira tela; textos exatamente iguais a uma chave são trocados no DOM
 * (nós de texto e os atributos placeholder, title, aria-label e alt). Nada de dados do usuário é enviado a lugar nenhum.
 */
import { setTourPt } from './tour-pt';

const ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];
const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'CODE', 'PRE']);
const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
// Fork: o nome do produto original nunca aparece na tela (o \b preserva "GoHyperLevel", o link do código-fonte).
const rename = (s: string) => {
  const own = document.documentElement.dataset.brand;
  // Marca que já contém o nome (ex.: "HyperLevel Demo") não é trocada: a troca se repetiria sem fim.
  if (own && own !== 'HyperLevel' && /\bHyperLevel\b/.test(own)) return s;
  return s.replace(/\bHyperLevel\b/g, own && own !== 'HyperLevel' ? own : 'Fôlego CRM');
};
// Fork: frases que o servidor grava com data no meio, por isso não cabem no dicionário.
const RULES: [RegExp, (m: RegExpExecArray) => string][] = [
  [/^Richtwert ≈ (.+) je 1 Mio\. Tokens ·$/, (m) => `Referência ≈ ${m[1]} por 1 milhão de tokens ·`],
  [/^(.+)-API-Schlüssel(?: \(.*\))?$/, (m) => `Chave de API ${m[1]}`],
  [/^(.+)-Schlüssel(?: \(.*\))?$/, (m) => `Chave ${m[1]}`],
  [/^(\d+) Kontakte geprüft · (\d+) mögliche Dubletten$/, (m) => `${m[1]} contatos verificados · ${m[2]} possíveis duplicados`],
  [/^davon (\d+) mit Voicemail$/, (m) => `sendo ${m[1]} com correio de voz`],
  [/^von (\d+) Anfragen$/, (m) => `de ${m[1]} pedidos`],
  [/^(\d+) von (\d+) Anmeldungen gehören schon zu einem Kontakt\.$/, (m) => `${m[1]} de ${m[2]} inscrições já pertencem a um contato.`],
  [/^(\d+)\. (?:\d+\. )?(?:Zahlungserinnerung|Mahnung) – (\d+) Tage nach Fälligkeit(?:, (.+) Gebühr)?$/, (m) => `${m[1]}º aviso de cobrança – ${m[2]} dias após o vencimento${m[3] ? `, taxa de ${m[3]}` : ''}`],
  [/^(Recolher|Largura da) etapa Neuer Lead$/, (m) => `${m[1]} etapa Novo lead`],
  [/^(\d) von 5: (\d+)$/, (m) => `${m[1]} de 5: ${m[2]}`],
  [/^Angebot: (.+)$/, (m) => `Proposta: ${m[1]}`],
  [/^Angebot (.*?) ?senden$/, (m) => `Enviar proposta ${m[1]}`.trim()],
  [/^Wie die Agentur \((.+)\)$/, (m) => `Como a agência (${m[1]})`],
  [/^„Wie die Agentur“ folgt dem Standard der Agentur \(gerade: (.+?)\)\. Vorschläge/, (m) => `“Como a agência” segue o padrão da agência (hoje: ${m[1]}). Sugestões, chat-bot, automações, agente de voz, reaproveitamento de vídeo e ditado usam esse provedor.`],
  [/^Vorschläge, Zusammenfassungen und Chat-Bot mit (.+?) – mit deinem eigenen .+-Schlüssel\.$/, (m) => `Sugestões, resumos e chat-bot com ${m[1]} – com a sua própria chave.`],
  [/^Kapitel (\d+) ·$/, (m) => `Capítulo ${m[1]} ·`],
  [/^(\d+) Kanäle$/, (m) => `${m[1]} canais`],
  [/^(\d+) offene Tickets ohne Zuständige$/, (m) => `${m[1]} chamados abertos sem responsável`],
  [/^(\d+) überfällige Aufgaben? in allen Projekten$/, (m) => `${m[1]} tarefa(s) atrasada(s) em todos os projetos`],
  [/^(\d+) von (\d+) nicht aktiv: (.+)$/, (m) => `${m[1]} de ${m[2]} inativos: ${m[3]}`],
  [/^(\d+) Schlüssel \((.*)\)$/, (m) => `${m[1]} chaves (${m[2]})`],
  [/^Website von „(.+)“ ist nicht erreichbar$/, (m) => `O site de “${m[1]}” está fora do ar`],
  [/^Letztes Backup (.+)$/, (m) => `Último backup ${m[1]}`],
  [/^Vorgabe: (.+)$/, (m) => `Padrão: ${m[1] === 'maximal (xhigh)' ? 'máximo (xhigh)' : m[1]}`],
  [/^(maximal \(xhigh\)|niedrig|mittel|hoch) · Vorgabe$/, (m) => `${{ niedrig: 'baixo', mittel: 'médio', hoch: 'alto' }[m[1]] ?? 'máximo (xhigh)'} · padrão`],
  [/^(Erste|Weitere) Antwort überfällig \(fällig (.+)\)$/, (m) => `${m[1] === 'Erste' ? 'Primeira resposta' : 'Resposta'} atrasada (prazo ${m[2].replace(/(\d{2})\.(\d{2})\.(\d{4})/, '$1/$2/$3')})`],
];

export async function startDomTranslate(): Promise<void> {
  if (typeof document === 'undefined') return;
  const { UI_PT } = await import('./ui-pt');
  const { GERMAN_WORDS } = await import('./german-words');
  const dict = new Map<string, string>();
  const { UI_PT_EXTRA } = await import('./ui-pt-extra');
  const { UI_PT_SCREENS } = await import('./ui-pt-screens');
  const { UI_PT_FULL } = await import('./ui-pt-full');
  const { UI_PT_REST } = await import('./ui-pt-rest');
  // Dicionário compartilhado do servidor (traduzido por um administrador) e cache deste navegador.
  const CACHE = 'folego.ui.pt.v1';
  try {
    for (const [k, v] of Object.entries(JSON.parse(localStorage.getItem(CACHE) ?? '{}') as Record<string, string>)) dict.set(norm(k), v);
  } catch {
    /* cache ilegível: ignora */
  }
  try {
    const r = await fetch('/api/ui-translations', { headers: { 'x-pghl': '1' }, credentials: 'same-origin' });
    if (r.ok) for (const [k, v] of Object.entries(((await r.json()) as { entries?: Record<string, string> }).entries ?? {})) dict.set(norm(k), v);
  } catch {
    /* sem rede ou sem login: segue com o que há */
  }
  // Os textos revisados do fork vêm por último: valem mais que a tradução automática guardada no cache ou no servidor.
  for (const [k, v] of Object.entries({ ...UI_PT_REST, ...UI_PT_FULL, ...UI_PT_SCREENS, ...UI_PT, ...UI_PT_EXTRA })) dict.set(norm(k), v);
  const outs = new Set<string>();
  for (const v of dict.values()) outs.add(v);
  const german = new Set(GERMAN_WORDS);
  const looksGerman = (s: string) => /[äöüßÄÖÜ]/.test(s) || (s.toLowerCase().match(/[a-zäöüß]{4,}/g) ?? []).some((w) => german.has(w));
  // Fallback: tradução no próprio aparelho (API Translator do Chrome 138+); o resultado vai para o cache e, se for administrador, para o servidor.
  const pending = new Set<string>();
  const fresh: Record<string, string> = {};
  let busy = false;
  let canUpload = true;
  const flush = async () => {
    if (!Object.keys(fresh).length) return;
    const entries = { ...fresh };
    for (const k of Object.keys(fresh)) delete fresh[k];
    try {
      const old = JSON.parse(localStorage.getItem(CACHE) ?? '{}');
      localStorage.setItem(CACHE, JSON.stringify({ ...old, ...entries }));
    } catch {
      /* armazenamento cheio */
    }
    if (!canUpload) return;
    try {
      const r = await fetch('/api/ui-translations', { method: 'PUT', headers: { 'content-type': 'application/json', 'x-pghl': '1' }, credentials: 'same-origin', body: JSON.stringify({ entries }) });
      if (r.status === 403 || r.status === 401) canUpload = false;
    } catch {
      /* tenta de novo na próxima rodada */
    }
  };
  let translator: any | null | undefined;
  const getTranslator = async () => {
    if (translator !== undefined) return translator;
    const T = (globalThis as any).Translator;
    if (!T) return (translator = null);
    try {
      const opts = { sourceLanguage: 'de', targetLanguage: 'pt' };
      const av = await T.availability(opts);
      if (av === 'unavailable') return (translator = null);
      if (av !== 'available') await new Promise((res) => window.addEventListener('pointerdown', res, { once: true }));
      translator = await T.create(opts);
    } catch {
      translator = null;
    }
    return translator;
  };
  const drain = async () => {
    if (busy || !pending.size) return;
    busy = true;
    const tr = await getTranslator();
    if (tr) {
      let did = false;
      for (const k of [...pending].slice(0, 400)) {
        pending.delete(k);
        try {
          const out = norm(await tr.translate(k));
          if (out && out !== k) {
            dict.set(k, out);
            outs.add(out);
            fresh[k] = out;
            did = true;
          }
        } catch {
          /* ignora este texto */
        }
      }
      if (did) {
        walk(document.body);
        void flush();
      }
    } else pending.clear();
    busy = false;
    if (pending.size) setTimeout(() => void drain(), 300);
  };
  let drainTimer = 0;
  const want = (k: string) => {
    if (k.length < 4 || k.length > 400 || outs.has(k) || !looksGerman(k)) return;
    pending.add(k);
    clearTimeout(drainTimer);
    drainTimer = window.setTimeout(() => void drain(), 1200);
  };
  const hit = (raw: string) => {
    const k = norm(raw);
    if (k.length < 3) return undefined;
    let v = dict.get(k);
    if (v === undefined) {
      const rule = RULES.find(([re]) => re.test(k));
      if (rule) v = rule[1](rule[0].exec(k)!);
      else want(k);
    }
    const out = rename(v ?? k);
    return out !== k ? out : undefined;
  };
  const text = (n: Text) => {
    const p = n.parentElement;
    if (!p || SKIP.has(p.tagName) || p.isContentEditable) return;
    const raw = n.nodeValue ?? '';
    const v = hit(raw);
    if (v === undefined) return;
    const lead = /^\s*/.exec(raw)![0];
    const trail = /\s*$/.exec(raw)![0];
    n.nodeValue = lead + v + trail;
  };
  const attrs = (el: Element) => {
    for (const a of ATTRS) {
      const raw = el.getAttribute(a);
      if (!raw) continue;
      const v = hit(raw);
      if (v !== undefined) el.setAttribute(a, v);
    }
  };
  const walk = (root: Node) => {
    if (root.nodeType === 3) return text(root as Text);
    if (root.nodeType !== 1) return;
    const el = root as Element;
    if (SKIP.has(el.tagName)) return;
    attrs(el);
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      if (n.nodeType === 3) text(n as Text);
      else if (!SKIP.has((n as Element).tagName)) attrs(n as Element);
    }
  };
  walk(document.body);
  // Fork: tours guiados (arquivo grande, carregado à parte). Não sobrepõe os textos de tela já revisados.
  const reviewed = new Set(Object.keys({ ...UI_PT_REST, ...UI_PT_FULL, ...UI_PT_SCREENS, ...UI_PT, ...UI_PT_EXTRA }).map(norm));
  void import('./ui-pt-tour').then(({ UI_PT_TOUR }) => {
    setTourPt(UI_PT_TOUR);
    for (const [k, v] of Object.entries(UI_PT_TOUR)) {
      outs.add(v);
      if (!reviewed.has(norm(k))) dict.set(norm(k), v);
    }
    walk(document.body);
  });
  new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'childList') m.addedNodes.forEach(walk);
      else if (m.type === 'characterData') text(m.target as Text);
      else if (m.type === 'attributes') attrs(m.target as Element);
    }
  }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });

  // Modo administrador: abrir /app/dashboard?traduzir=1 percorre todas as telas e traduz o que faltar (um clique inicia o modelo no navegador).
  if (/[?&]traduzir=1/.test(location.search)) {
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:99999;background:#0b1b3a;color:#fff;padding:14px 16px;border-radius:14px;font:13px/1.4 system-ui;max-width:320px;box-shadow:0 8px 30px rgba(0,0,0,.3)';
    box.innerHTML = '<b>Tradução automática</b><div id="trd-msg" style="margin:6px 0">Clique em “Começar” para o Chrome baixar o tradutor (uma vez só).</div><button id="trd-go" style="background:#0058cf;color:#fff;border:0;border-radius:8px;padding:6px 12px;cursor:pointer">Começar</button>';
    document.body.appendChild(box);
    const msg = box.querySelector('#trd-msg') as HTMLElement;
    const go = box.querySelector('#trd-go') as HTMLButtonElement;
    go.onclick = async () => {
      go.disabled = true;
      msg.textContent = 'Preparando o tradutor …';
      const tr = await getTranslator();
      if (!tr) {
        msg.textContent = 'Este navegador não tem tradutor embutido (use o Chrome atualizado no computador).';
        return;
      }
      const seen = new Set<string>();
      const queue: string[] = [];
      const grab = () => {
        for (const a of document.querySelectorAll<HTMLAnchorElement>('a[href^="/app/"]')) {
          const h = (a.getAttribute('href') ?? '').split('#')[0].split('?')[0];
          if (h && !seen.has(h) && !queue.includes(h)) queue.push(h);
        }
      };
      grab();
      const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
      let n = 0;
      while (queue.length && n < 400) {
        const h = queue.shift()!;
        seen.add(h);
        history.pushState({}, '', h);
        window.dispatchEvent(new PopStateEvent('popstate'));
        await wait(2200);
        grab();
        for (let i = 0; i < 30 && (pending.size || busy); i++) await wait(400);
        n++;
        msg.textContent = `Traduzindo telas … ${n} de ${n + queue.length}`;
      }
      await flush();
      msg.textContent = 'Pronto! As traduções ficaram salvas para todos os usuários.';
    };
  }
}
