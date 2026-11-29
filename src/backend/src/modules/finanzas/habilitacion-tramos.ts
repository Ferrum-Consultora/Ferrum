import type { EntityManager } from 'typeorm';
import { Tramo } from './entities/tramo.entity';

/**
 * SGP-84 (RN-06, CP-30): revisa los tramos pendientes de un proyecto, del menor al mayor, y habilita
 * cada uno cuyas condiciones se cumplan. Se detiene en el primero que no cumple: el tramo 3 nunca se
 * habilita antes que el 2. Un tramo sin condiciones se habilita apenas lo permiten los anteriores.
 * Un tramo habilitado no vuelve atrás aunque el cumplimiento baje después.
 *
 * Se llama al terminar de recalcular el cumplimiento (al aprobar un avance o al cambiar metas y pesos)
 * y al crear, editar o borrar tramos, dentro de la misma transacción.
 * Devuelve los tramos que pasaron a Habilitado (para avisar por correo, SGP-85).
 */
export async function habilitarTramos(m: EntityManager, proyectoId: string): Promise<Tramo[]> {
  const pendientes = await m.find(Tramo, {
    where: { proyectoId, estado: 'PENDIENTE' },
    order: { numero: 'ASC' },
    lock: { mode: 'pessimistic_write' },
  });
  const habilitados: Tramo[] = [];
  for (const tramo of pendientes) {
    const [{ incumplidas }] = await m.query(
      `SELECT COUNT(*)::int AS incumplidas
         FROM tramo_condiciones c
         LEFT JOIN iov i        ON i.id = c.iov_id
         LEFT JOIN resultados r ON r.id = c.resultado_id
         JOIN proyectos p       ON p.id = $2
        WHERE c.tramo_id = $1
          AND CASE c.tipo
                WHEN 'IOV'       THEN i.cumplimiento_pct
                WHEN 'RESULTADO' THEN r.cumplimiento_pct
                ELSE p.cumplimiento_pct
              END < c.umbral_pct`,
      [tramo.id, proyectoId],
    );
    if (incumplidas > 0) break;
    tramo.estado = 'HABILITADO';
    tramo.habilitadoAt = new Date();
    // save() (y no una consulta directa) para que la bitácora anote la habilitación
    habilitados.push(await m.save(Tramo, tramo));
  }
  return habilitados;
}