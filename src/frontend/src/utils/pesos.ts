/** Promedio ponderado por `peso` (hermanos Σ≈100). Si no hay pesos, promedio simple. */
export function promedioPonderado(
  items: ReadonlyArray<{ cumplimientoPct?: number; peso?: number }>,
): number {
  if (!items.length) return 0;
  let pesoTotal = 0;
  let acumulado = 0;
  for (const it of items) {
    const peso = Number(it.peso) || 0;
    const pct = Number(it.cumplimientoPct) || 0;
    if (peso > 0) {
      pesoTotal += peso;
      acumulado += pct * peso;
    }
  }
  if (pesoTotal > 0) return Math.round((acumulado / pesoTotal) * 100) / 100;
  return Math.round((items.reduce((s, it) => s + (Number(it.cumplimientoPct) || 0), 0) / items.length) * 100) / 100;
}

/** Suma de pesos redondeada a 2 decimales. */
export function sumaPesos(items: ReadonlyArray<{ peso?: number }>): number {
  return Math.round(items.reduce((s, it) => s + (Number(it.peso) || 0), 0) * 100) / 100;
}

/** True si el grupo tiene elementos y la suma no es ~100. */
export function pesosDesbalanceados(items: ReadonlyArray<{ peso?: number }>): boolean {
  if (items.length === 0) return false;
  return Math.abs(sumaPesos(items) - 100) > 0.05;
}
