import { aCentavos, bolivianos, deCentavos, motivoMontoInvalido, porcentaje } from './monto';

describe('Montos en bolivianos (SGP-84)', () => {
  it('pasa a centavos y vuelve sin perder nada', () => {
    expect(aCentavos('150000')).toBe(15000000n);
    expect(aCentavos('150000.5')).toBe(15000050n);
    expect(aCentavos('0.07')).toBe(7n);
    expect(deCentavos(15000050n)).toBe('150000.50');
    expect(deCentavos(7n)).toBe('0.07');
  });

  it('formatea para los mensajes', () => {
    expect(bolivianos(15000050n)).toBe('Bs 150.000,50');
    expect(bolivianos(50000000n)).toBe('Bs 500.000,00');
  });

  it('CP-29: 150.000 de 500.000 es el 30 %', () => {
    expect(porcentaje(aCentavos('150000'), aCentavos('500000'))).toBe(30);
    expect(porcentaje(1n, 0n)).toBe(0);
  });

  it('rechaza montos inválidos con un motivo claro', () => {
    expect(motivoMontoInvalido(undefined)).toContain('obligatorio');
    expect(motivoMontoInvalido(150000)).toContain('número');
    expect(motivoMontoInvalido('-5')).toContain('negativo');
    expect(motivoMontoInvalido('1,5')).toContain('punto decimal');
    expect(motivoMontoInvalido('1.234')).toContain('2 decimales');
    expect(motivoMontoInvalido('0.00')).toContain('mayor que cero');
    expect(motivoMontoInvalido('150000.50')).toBeNull();
  });
});