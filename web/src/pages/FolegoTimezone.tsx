/* i18n-ignore */
// Fork Fôlego: fuso horário numa lista, com os do Brasil primeiro.
import { Select } from '../ui';

const BRAZIL: [string, string][] = [
  ['America/Sao_Paulo', 'Brasília / São Paulo (GMT-3)'],
  ['America/Bahia', 'Salvador (GMT-3)'],
  ['America/Fortaleza', 'Fortaleza (GMT-3)'],
  ['America/Recife', 'Recife (GMT-3)'],
  ['America/Belem', 'Belém (GMT-3)'],
  ['America/Cuiaba', 'Cuiabá (GMT-4)'],
  ['America/Campo_Grande', 'Campo Grande (GMT-4)'],
  ['America/Manaus', 'Manaus (GMT-4)'],
  ['America/Porto_Velho', 'Porto Velho (GMT-4)'],
  ['America/Boa_Vista', 'Boa Vista (GMT-4)'],
  ['America/Rio_Branco', 'Rio Branco (GMT-5)'],
  ['America/Noronha', 'Fernando de Noronha (GMT-2)'],
];

export function FolegoTimezone({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const known = new Set(BRAZIL.map(([z]) => z));
  const all: string[] = (Intl as any).supportedValuesOf?.('timeZone') ?? [];
  const options: [string, string][] = [...BRAZIL, ...all.filter((z) => !known.has(z)).map((z) => [z, z.replace(/_/g, ' ')] as [string, string])];
  // O valor salvo sempre aparece, mesmo que o navegador não o liste.
  if (value && !options.some(([z]) => z === value)) options.unshift([value, value]);
  return <Select value={value} onChange={onChange} options={options} />;
}
