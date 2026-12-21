// Fork Fôlego: a planilha modelo e o .vcf do celular viram um CSV que a importação entende.
import { describe, expect, it } from 'vitest';
import { guessContactField, parseCsv } from '../server/core/csv.js';
import { MODELO, lerVcf, paraCsv, planilhaPt, telefoneBr } from '../web/src/folego-import.js';

describe('importação em português', () => {
  it('reconhece todas as colunas do modelo e completa o país no telefone', () => {
    const linhas = parseCsv(planilhaPt(MODELO));
    expect(linhas[0].map(guessContactField)).toEqual(['first_name', 'last_name', 'phone', 'email', 'company', 'address', 'city', 'tags']);
    expect(linhas[1][2]).toBe('+5511999991234');
    expect(linhas[1][5]).toBe('Rua das Flores, 10');
    expect(linhas[2][7]).toBe('cliente, indicação');
  });
  it('não mexe em planilha de outro formato nem em número de fora', () => {
    expect(planilhaPt('Vorname,Telefon\nAna,123')).toBe('Vorname,Telefon\nAna,123');
    expect(telefoneBr('+1 202 555 0100')).toBe('+1 202 555 0100');
  });
  it('lê o .vcf do iPhone e do Android', () => {
    const iphone = 'BEGIN:VCARD\r\nVERSION:3.0\r\nN:Silva;Maria;;;\r\nFN:Maria Silva\r\nitem1.TEL;type=CELL:(11) 99999-1234\r\nORG:Padaria\\, Central;\r\nEND:VCARD\r\n';
    const android = 'BEGIN:VCARD\nVERSION:2.1\nFN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:Jo=C3=A3o\nTEL;CELL:21988885678\nEND:VCARD\nBEGIN:VCARD\nFN:Sem Contato\nEND:VCARD\n';
    const lista = [...lerVcf(iphone), ...lerVcf(android)];
    expect(lista[0]).toMatchObject({ nome: 'Maria', sobrenome: 'Silva', empresa: 'Padaria, Central' });
    expect(lista[1].nome).toBe('João');
    const csv = parseCsv(paraCsv(lista));
    expect(csv).toHaveLength(3);
    expect(csv[2][2]).toBe('+5521988885678');
  });
});
