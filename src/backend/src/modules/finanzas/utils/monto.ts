/**
 * Montos en bolivianos como texto "150000.00" (NUMERIC(14,2)). Para sumar y comparar sin errores de
 * coma flotante se pasan a centavos enteros.
 */
const FORMATO = /^\d{1,12}(\.\d{1,2})?$/;

export function motivoMontoInvalido(valor: unknown, campo = 'El monto'): string | null {
  if (valor === undefined || valor === null || valor === '') return `${campo} es obligatorio.`;
  if (typeof valor !== 'string') return `${campo} debe ser un número.`;
  if (valor.trim().startsWith('-')) return `${campo} no puede ser negativo.`;
  if (!/^\d+(\.\d+)?$/.test(valor)) return `${campo} debe ser un número con punto decimal (p. ej. 150000.50).`;
  if (!FORMATO.test(valor)) return `${campo} admite como máximo 12 dígitos enteros y 2 decimales.`;
  if (aCentavos(valor) === 0n) return `${campo} debe ser mayor que cero.`;
  return null;
}

export function aCentavos(valor: string): bigint {
  const [enteros, decimales = ''] = valor.split('.');
  return BigInt(enteros) * 100n + BigInt((decimales + '00').slice(0, 2));
}

export function deCentavos(c: bigint): string {
  const signo = c < 0n ? '-' : '';
  const abs = c < 0n ? -c : c;
  return `${signo}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}

/** "Bs 150.000,00" para los mensajes de error. */
export function bolivianos(c: bigint): string {
  const [e, d] = deCentavos(c).split('.');
  return `Bs ${e.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${d}`;
}

/** Porcentaje de una parte sobre un total, con 2 decimales. */
export function porcentaje(parte: bigint, total: bigint): number {
  if (total <= 0n) return 0;
  return Number((parte * 10000n) / total) / 100;
}