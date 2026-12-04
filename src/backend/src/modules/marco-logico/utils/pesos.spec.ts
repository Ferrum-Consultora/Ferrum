import { pesosAlAgregar, pesosTrasEliminar, repartirIgual } from './pesos';

describe('pesos (Σ=100)', () => {
  it('reparte en partes iguales ajustando la última', () => {
    expect(repartirIgual(1)).toEqual([100]);
    expect(repartirIgual(2)).toEqual([50, 50]);
    expect(repartirIgual(3)).toEqual([33.33, 33.33, 33.34]);
    expect(repartirIgual(0)).toEqual([]);
  });

  it('al agregar sin peso indicado iguala a todos', () => {
    const r = pesosAlAgregar(2, null);
    expect(r.existentes).toEqual([33.33, 33.33]);
    expect(r.nuevo).toBe(33.34);
    expect([...r.existentes, r.nuevo].reduce((s, n) => s + n, 0)).toBeCloseTo(100, 2);
  });

  it('al agregar con peso respeta el nuevo y reparte el resto', () => {
    const r = pesosAlAgregar(2, 40);
    expect(r.nuevo).toBe(40);
    expect(r.existentes.reduce((s, n) => s + n, 0) + r.nuevo).toBeCloseTo(100, 2);
  });

  it('el primer elemento del grupo recibe 100 si no hay peso', () => {
    expect(pesosAlAgregar(0, null)).toEqual({ existentes: [], nuevo: 100 });
  });

  it('tras eliminar reequilibra los que quedan', () => {
    expect(pesosTrasEliminar(2)).toEqual([50, 50]);
    expect(pesosTrasEliminar(0)).toEqual([]);
  });
});
