/**
 * Reparto de pesos (0–100) entre hermanos de la jerarquía del plan.
 * La suma de un grupo siempre debe ser 100 (o 0 si el grupo está vacío).
 */
import { UnprocessableEntityException } from '@nestjs/common';

export const redondearPeso = (n: number): number => Math.round(n * 100) / 100;

/** Parte 100 % en `n` cuotas iguales (ajusta la última por el redondeo). */
export function repartirIgual(n: number): number[] {
  if (n <= 0) return [];
  if (n === 1) return [100];
  const base = Math.floor(10000 / n) / 100;
  const pesos = Array.from({ length: n }, () => base);
  const sumaParcial = redondearPeso(base * (n - 1));
  pesos[n - 1] = redondearPeso(100 - sumaParcial);
  return pesos;
}

/**
 * Calcula pesos al agregar un hermano.
 * - Sin `pesoNuevo`: todos iguales.
 * - Con `pesoNuevo`: se respeta y el resto se reparte entre los existentes.
 * - Primer elemento del grupo: 100 (o el peso indicado si es el único).
 */
export function pesosAlAgregar(
  cantidadExistentes: number,
  pesoNuevo?: number | null,
): { existentes: number[]; nuevo: number } {
  if (pesoNuevo != null && (pesoNuevo < 0 || pesoNuevo > 100)) {
    throw new UnprocessableEntityException('El peso debe estar entre 0 y 100.');
  }
  if (cantidadExistentes <= 0) {
    return { existentes: [], nuevo: pesoNuevo == null || pesoNuevo === 0 ? 100 : redondearPeso(pesoNuevo) };
  }
  if (pesoNuevo == null) {
    const todos = repartirIgual(cantidadExistentes + 1);
    return { existentes: todos.slice(0, -1), nuevo: todos[todos.length - 1]! };
  }
  const nuevo = redondearPeso(pesoNuevo);
  const resto = redondearPeso(100 - nuevo);
  if (resto < 0) {
    throw new UnprocessableEntityException(`El peso ${nuevo} % no deja cupo para los demás elementos del grupo.`);
  }
  if (resto === 0) {
    return { existentes: Array(cantidadExistentes).fill(0), nuevo };
  }
  const partes = repartirIgual(cantidadExistentes).map((p) => redondearPeso((p * resto) / 100));
  const suma = redondearPeso(partes.reduce((s, p) => s + p, 0));
  if (partes.length) partes[partes.length - 1] = redondearPeso(partes[partes.length - 1]! + (resto - suma));
  return { existentes: partes, nuevo };
}

/** Tras borrar un hermano, reequilibra los que quedan a partes iguales. */
export function pesosTrasEliminar(cantidadRestante: number): number[] {
  return repartirIgual(cantidadRestante);
}

/**
 * Fija el peso de un hermano y reparte el resto (100 − fijo) entre los demás.
 * Si los demás tenían peso, se respeta la proporción; si no, partes iguales.
 */
export function pesosAlFijar(pesosActuales: number[], indiceFijo: number, pesoFijo: number): number[] {
  const n = pesosActuales.length;
  if (n <= 0 || indiceFijo < 0 || indiceFijo >= n) {
    throw new UnprocessableEntityException('No se pudo recalcular el peso del grupo.');
  }
  const fijo = redondearPeso(pesoFijo);
  if (fijo < 0 || fijo > 100) {
    throw new UnprocessableEntityException('El peso debe estar entre 0 y 100.');
  }
  if (n === 1) return [100];

  const resto = redondearPeso(100 - fijo);
  const otrosIdx = pesosActuales.map((_, i) => i).filter((i) => i !== indiceFijo);
  const sumaOtros = otrosIdx.reduce((s, i) => s + Number(pesosActuales[i] ?? 0), 0);
  const salida = [...pesosActuales];
  salida[indiceFijo] = fijo;

  if (resto === 0) {
    for (const i of otrosIdx) salida[i] = 0;
    return salida.map(redondearPeso);
  }

  if (sumaOtros <= 0) {
    const partes = repartirIgual(otrosIdx.length);
    otrosIdx.forEach((i, k) => {
      salida[i] = redondearPeso((partes[k]! * resto) / 100);
    });
  } else {
    for (const i of otrosIdx) {
      salida[i] = redondearPeso((Number(pesosActuales[i]) * resto) / sumaOtros);
    }
  }

  const sumaParcial = redondearPeso(salida.reduce((s, p, i) => (i === indiceFijo ? s : s + p), 0));
  const ultimo = otrosIdx[otrosIdx.length - 1]!;
  salida[ultimo] = redondearPeso(salida[ultimo]! + (resto - sumaParcial));
  return salida.map(redondearPeso);
}
