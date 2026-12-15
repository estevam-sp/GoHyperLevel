/** Fork da agência: consulta dos textos de tour em pt-BR. O dicionário chega depois, carregado por dom.ts. */
const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
let map = new Map<string, string>();
export const setTourPt = (entries: Record<string, string>): void => {
  map = new Map(Object.entries(entries).map(([k, v]) => [norm(k), v]));
};
export const tourPt = (s: string): string => map.get(norm(s)) ?? s;
