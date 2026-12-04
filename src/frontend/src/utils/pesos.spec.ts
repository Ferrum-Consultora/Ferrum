import { describe, expect, it } from 'vitest';
import { pesosDesbalanceados, promedioPonderado, sumaPesos } from './pesos';

describe('pesos (FE)', () => {
  it('promedia ponderado por peso', () => {
    expect(promedioPonderado([
      { cumplimientoPct: 100, peso: 70 },
      { cumplimientoPct: 0, peso: 30 },
    ])).toBe(70);
  });

  it('detecta suma distinta de 100', () => {
    expect(sumaPesos([{ peso: 40 }, { peso: 50 }])).toBe(90);
    expect(pesosDesbalanceados([{ peso: 40 }, { peso: 50 }])).toBe(true);
    expect(pesosDesbalanceados([{ peso: 50 }, { peso: 50 }])).toBe(false);
  });
});
