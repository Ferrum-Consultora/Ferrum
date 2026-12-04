import type { DataSource } from 'typeorm';

/**
 * Desde df2b2a1 todo resultado cuelga de un objetivo específico (OE obligatorio).
 * Devuelve el id del OE de prueba del proyecto (código "OE.1"), y lo crea si todavía no existe.
 */
export async function objetivoDe(ds: DataSource, proyectoId: string, codigo = 'OE.1'): Promise<string> {
  const [fila]: { id: string }[] = await ds.query(
    `INSERT INTO objetivos_especificos (proyecto_id, codigo, descripcion) VALUES ($1, $2, 'Objetivo de prueba')
     ON CONFLICT (proyecto_id, codigo) DO UPDATE SET codigo = EXCLUDED.codigo
     RETURNING id`,
    [proyectoId, codigo],
  );
  return fila!.id;
}