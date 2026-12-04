import type { DataSource } from 'typeorm';

/**
 * Borra los proyectos que crean las pruebas e2e (sus códigos empiezan con un prefijo propio, como "ML-")
 * y todo lo que cuelga de ellos, para que no se acumulen en la base de desarrollo ni aparezcan en el listado.
 * La bitácora no se toca: es de solo inserción.
 */
export async function borrarProyectosDePrueba(ds: DataSource, prefijo: string): Promise<void> {
  const filas: { id: string }[] = await ds.query(`SELECT id FROM proyectos WHERE codigo LIKE $1`, [`${prefijo}%`]);
  const ids = filas.map((f) => f.id);
  if (ids.length === 0) return;

  const deResultados = `SELECT id FROM resultados WHERE proyecto_id = ANY($1)`;
  if (!(await borrarAvances(ds, ids, deResultados))) return;
  if (!(await borrarTramos(ds, ids))) return;
  await ds.query(`DELETE FROM tareas WHERE actividad_id IN (SELECT id FROM actividades WHERE resultado_id IN (${deResultados}))`, [ids]);
  await ds.query(`DELETE FROM actividades WHERE resultado_id IN (${deResultados})`, [ids]); // las sesiones se van en cascada
  await ds.query(`DELETE FROM iov WHERE resultado_id IN (${deResultados})`, [ids]);
  await ds.query(`DELETE FROM resultados WHERE proyecto_id = ANY($1)`, [ids]);
  await ds.query(`DELETE FROM objetivos_especificos WHERE proyecto_id = ANY($1)`, [ids]);
  await ds.query(`DELETE FROM proyecto_equipo WHERE proyecto_id = ANY($1)`, [ids]);
  await ds.query(`DELETE FROM proyecto_supervisores WHERE proyecto_id = ANY($1)`, [ids]);
  await ds.query(`DELETE FROM proyectos WHERE id = ANY($1)`, [ids]);
}

/**
 * Las evidencias y los avances enviados no se pueden borrar (triggers trg_evidencia_guard y trg_avance_borrado),
 * así que para limpiar se desactivan esos triggers solo dentro de la transacción. Si el usuario de la base no es dueño de la tabla y no
 * puede hacerlo, se dejan los proyectos de prueba como están (no afecta a las pruebas) y se avisa.
 */
async function borrarAvances(ds: DataSource, ids: string[], deResultados: string): Promise<boolean> {
  const deAvances = `SELECT a.id FROM avances a
      LEFT JOIN iov i ON i.id = a.iov_id LEFT JOIN actividades c ON c.id = a.actividad_id
     WHERE COALESCE(i.resultado_id, c.resultado_id) IN (${deResultados})`;
  try {
    await ds.transaction(async (m) => {
      await m.query(`ALTER TABLE evidencias DISABLE TRIGGER trg_evidencia_guard`);
      await m.query(`DELETE FROM evidencias WHERE avance_id IN (${deAvances})`, [ids]);
      await m.query(`ALTER TABLE evidencias ENABLE TRIGGER trg_evidencia_guard`);
      await m.query(`ALTER TABLE avances DISABLE TRIGGER trg_avance_borrado`);
      await m.query(`DELETE FROM avances WHERE id IN (${deAvances})`, [ids]);
      await m.query(`ALTER TABLE avances ENABLE TRIGGER trg_avance_borrado`);
    });
    return true;
  } catch (e) {
    console.warn(`No se pudieron borrar los avances de prueba (${e instanceof Error ? e.message : String(e)}); los proyectos de prueba quedan en la base.`);
    return false;
  }
}

/**
 * SGP-84 y SGP-117: un tramo habilitado, sus condiciones, sus desembolsos y los comprobantes no se pueden
 * borrar (triggers); para limpiar se desactivan solo dentro de la transacción.
 */
async function borrarTramos(ds: DataSource, ids: string[]): Promise<boolean> {
  try {
    await ds.transaction(async (m) => {
      // SGP-117: comprobantes, gastos y desembolsos del proyecto, antes que sus tramos
      const deActividades = `SELECT a.id FROM actividades a JOIN resultados r ON r.id = a.resultado_id WHERE r.proyecto_id = ANY($1)`;
      const deDesembolsos = `SELECT d.id FROM desembolsos d JOIN tramos t ON t.id = d.tramo_id WHERE t.proyecto_id = ANY($1)`;
      await m.query(`ALTER TABLE documentos_soporte DISABLE TRIGGER trg_soporte_guard`);
      await m.query(`ALTER TABLE desembolsos DISABLE TRIGGER trg_desembolso_guard`);
      await m.query(`DELETE FROM documentos_soporte WHERE gasto_id IN (SELECT id FROM gastos WHERE actividad_id IN (${deActividades})) OR desembolso_id IN (${deDesembolsos})`, [ids]);
      await m.query(`DELETE FROM gastos WHERE actividad_id IN (${deActividades})`, [ids]);
      await m.query(`DELETE FROM desembolsos WHERE id IN (${deDesembolsos})`, [ids]);
      await m.query(`ALTER TABLE desembolsos ENABLE TRIGGER trg_desembolso_guard`);
      await m.query(`ALTER TABLE documentos_soporte ENABLE TRIGGER trg_soporte_guard`);
      await m.query(`ALTER TABLE tramo_condiciones DISABLE TRIGGER trg_condicion_editable`);
      await m.query(`ALTER TABLE tramos DISABLE TRIGGER trg_tramo_editable`);
      await m.query(`DELETE FROM tramo_condiciones WHERE tramo_id IN (SELECT id FROM tramos WHERE proyecto_id = ANY($1))`, [ids]);
      await m.query(`DELETE FROM tramos WHERE proyecto_id = ANY($1)`, [ids]);
      await m.query(`ALTER TABLE tramos ENABLE TRIGGER trg_tramo_editable`);
      await m.query(`ALTER TABLE tramo_condiciones ENABLE TRIGGER trg_condicion_editable`);
    });
    return true;
  } catch (e) {
    console.warn(`No se pudieron limpiar los tramos de prueba: ${(e as Error).message}`);
    return false;
  }
}