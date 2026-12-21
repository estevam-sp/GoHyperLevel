import { describe, expect, it } from 'vitest';
import { mergeSettings } from '../server/modules/core.js';

/** Fork: o campo de senha mostra uma máscara; ela nunca pode ser gravada como parte da senha. */
describe('senha salva das configurações', () => {
  const cur = { email: { host: 'smtp.exemplo.com', pass: 'antiga' } };
  const save = (pass: string) => mergeSettings(cur, { email: { pass } }).email.pass;
  it('só a máscara mantém a senha; máscara + texto grava só o texto', () => {
    expect(save('••••••')).toBe('antiga');
    expect(save('••••••Nova@123')).toBe('Nova@123');
    expect(save('Nova••••••')).toBe('Nova');
    expect(save('Nova@123')).toBe('Nova@123');
  });
});
