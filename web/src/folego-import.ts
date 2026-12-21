// Fork Fôlego: planilha modelo em português e contatos do celular (.vcf ou agenda do Android), tudo no navegador.
// O resultado é o mesmo CSV que a importação já entende; o servidor não muda.

export interface Pessoa {
  nome: string;
  sobrenome: string;
  telefone: string;
  email: string;
  empresa: string;
}

export const MODELO =
  '\uFEFFNome;Sobrenome;Telefone;E-mail;Empresa;Endereço;Cidade;Etiquetas\r\n' +
  'Maria;Silva;(11) 99999-1234;maria@exemplo.com;Padaria Central;Rua das Flores, 10;São Paulo;cliente\r\n' +
  'João;Souza;(21) 98888-5678;joao@exemplo.com;Oficina Souza;Av. Brasil, 200;Rio de Janeiro;"cliente, indicação"\r\n';

const COLUNAS: Record<string, string> = {
  nome: 'First Name', primeironome: 'First Name', sobrenome: 'Last Name', nomecompleto: 'Name',
  telefone: 'Phone', celular: 'Phone', whatsapp: 'Phone', 'e-mail': 'Email', email: 'Email',
  empresa: 'Company', endereço: 'Address', endereco: 'Address', cidade: 'City', etiquetas: 'Tags', etiqueta: 'Tags',
};

/** (11) 99999-1234 → +5511999991234; número que já tem país ou é curto demais fica como está. */
export function telefoneBr(v: string): string {
  const t = v.trim();
  if (!t || t.startsWith('+')) return t;
  const n = t.replace(/\D/g, '').replace(/^0+/, '');
  if (n.length === 10 || n.length === 11) return `+55${n}`;
  if ((n.length === 12 || n.length === 13) && n.startsWith('55')) return `+${n}`;
  return t;
}

const celula = (v: string) => (/[",;\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** Cabeçalhos e telefones de uma planilha em português no formato que a importação reconhece. */
export function planilhaPt(texto: string): string {
  const t = texto.replace(/^\uFEFF/, '');
  const fim = t.search(/\r?\n/);
  const topo = fim < 0 ? t : t.slice(0, fim);
  const sep = (topo.match(/;/g)?.length ?? 0) > (topo.match(/,/g)?.length ?? 0) ? ';' : ',';
  const nomes = topo.split(sep).map((h) => h.trim().replace(/^"|"$/g, ''));
  if (!nomes.some((h) => COLUNAS[h.toLowerCase().replace(/[\s_]+/g, '')])) return texto;
  const novos = nomes.map((h) => celula(COLUNAS[h.toLowerCase().replace(/[\s_]+/g, '')] ?? h));
  const colFone = novos.indexOf('Phone');
  let resto = fim < 0 ? '' : t.slice(fim);
  if (colFone >= 0) {
    // Só a coluna do telefone muda; aspas e quebras de linha dentro de uma célula são respeitadas.
    let saida = '';
    let campo = '';
    let col = 0;
    let aspas = false;
    const fecha = () => {
      saida += col === colFone && campo && !campo.startsWith('"') ? telefoneBr(campo) : campo;
      campo = '';
    };
    for (const ch of resto) {
      if (ch === '"') aspas = !aspas;
      if (!aspas && (ch === sep || ch === '\n' || ch === '\r')) {
        fecha();
        saida += ch;
        col = ch === sep ? col + 1 : 0;
      } else campo += ch;
    }
    fecha();
    resto = saida;
  }
  return novos.join(sep) + resto;
}

export function paraCsv(pessoas: Pessoa[]): string {
  const linhas = pessoas
    .filter((p) => p.telefone || p.email)
    .map((p) => [p.nome, p.sobrenome, telefoneBr(p.telefone), p.email, p.empresa].map(celula).join(','));
  return linhas.length ? ['First Name,Last Name,Phone,Email,Company', ...linhas].join('\n') : '';
}

const semEscape = (v: string) => v.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim();

/** Arquivo .vcf exportado pelo iPhone (3.0) ou Android (2.1, com acentos em quoted-printable). */
export function lerVcf(texto: string): Pessoa[] {
  const linhas = texto
    .replace(/\r\n?/g, '\n')
    .replace(/\n[ \t]/g, '')
    .replace(/(ENCODING=QUOTED-PRINTABLE[^\n]*?)((?:=\n[^\n]*)+)/gi, (_, a: string, b: string) => a + b.replace(/=\n/g, ''))
    .split('\n');
  const pessoas: Pessoa[] = [];
  let p: Pessoa | null = null;
  let completo = '';
  for (const linha of linhas) {
    if (/^BEGIN:VCARD/i.test(linha)) {
      p = { nome: '', sobrenome: '', telefone: '', email: '', empresa: '' };
      completo = '';
      continue;
    }
    if (!p) continue;
    if (/^END:VCARD/i.test(linha)) {
      if (!p.nome && !p.sobrenome) p.nome = completo;
      pessoas.push(p);
      p = null;
      continue;
    }
    const i = linha.indexOf(':');
    if (i < 0) continue;
    const chave = linha.slice(0, i).toUpperCase();
    let valor = linha.slice(i + 1);
    if (chave.includes('QUOTED-PRINTABLE')) {
      const bytes: number[] = [];
      for (let k = 0; k < valor.length; k++) {
        if (valor[k] === '=' && /^[0-9A-F]{2}$/i.test(valor.slice(k + 1, k + 3))) {
          bytes.push(parseInt(valor.slice(k + 1, k + 3), 16));
          k += 2;
        } else bytes.push(valor.charCodeAt(k));
      }
      valor = new TextDecoder().decode(new Uint8Array(bytes));
    }
    const campo = chave.split(';')[0].replace(/^ITEM\d+\./, '');
    if (campo === 'N') {
      const [sobre = '', nome = ''] = valor.split(/(?<!\\);/).map(semEscape);
      p.nome = nome;
      p.sobrenome = sobre;
    } else if (campo === 'FN') completo = semEscape(valor);
    else if (campo === 'TEL' && !p.telefone) p.telefone = valor.replace(/^tel:/i, '').trim();
    else if (campo === 'EMAIL' && !p.email) p.email = valor.trim();
    else if (campo === 'ORG' && !p.empresa) p.empresa = semEscape(valor.split(/(?<!\\);/)[0]);
  }
  return pessoas;
}
