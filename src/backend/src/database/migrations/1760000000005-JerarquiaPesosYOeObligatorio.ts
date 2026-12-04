import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * - Resultado debe colgar de un OE (jerarquía obligatoria).
 * - Actividades y tareas tienen peso (Σ hermanos = 100).
 * - Backfill: OE «Por clasificar» por proyecto si hace falta; pesos iguales.
 */
export class JerarquiaPesosYOeObligatorio1760000000005 implements MigrationInterface {
  name = 'JerarquiaPesosYOeObligatorio1760000000005';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE actividades
        ADD COLUMN IF NOT EXISTS peso numeric(5,2) NOT NULL DEFAULT 0
        CHECK (peso >= 0 AND peso <= 100)
    `);
    await queryRunner.query(`
      ALTER TABLE tareas
        ADD COLUMN IF NOT EXISTS peso numeric(5,2) NOT NULL DEFAULT 0
        CHECK (peso >= 0 AND peso <= 100)
    `);

    // OE de respaldo para resultados huérfanos (uno por proyecto).
    await queryRunner.query(`
      INSERT INTO objetivos_especificos (proyecto_id, codigo, descripcion)
      SELECT DISTINCT r.proyecto_id, 'OE.CLASIFICAR',
             'Objetivo temporal: clasificar resultados existentes en la jerarquía del plan'
      FROM resultados r
      WHERE r.objetivo_especifico_id IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM objetivos_especificos o
          WHERE o.proyecto_id = r.proyecto_id AND o.codigo = 'OE.CLASIFICAR'
        )
    `);
    await queryRunner.query(`
      UPDATE resultados r
         SET objetivo_especifico_id = o.id
        FROM objetivos_especificos o
       WHERE r.objetivo_especifico_id IS NULL
         AND o.proyecto_id = r.proyecto_id
         AND o.codigo = 'OE.CLASIFICAR'
    `);

    await queryRunner.query(`
      ALTER TABLE resultados
        ALTER COLUMN objetivo_especifico_id SET NOT NULL
    `);

    // Pesos iguales por grupo de resultados (mismo OE).
    await queryRunner.query(`
      WITH g AS (
        SELECT id, objetivo_especifico_id,
               COUNT(*) OVER (PARTITION BY objetivo_especifico_id) AS n,
               ROW_NUMBER() OVER (PARTITION BY objetivo_especifico_id ORDER BY codigo, id) AS rn
          FROM resultados
      ),
      p AS (
        SELECT id,
               CASE WHEN n = 1 THEN 100
                    WHEN rn < n THEN FLOOR(10000::numeric / n) / 100
                    ELSE ROUND(100 - (n - 1) * (FLOOR(10000::numeric / n) / 100), 2)
               END AS peso
          FROM g
      )
      UPDATE resultados r SET peso = p.peso FROM p WHERE r.id = p.id
    `);

    // Pesos iguales por indicadores del resultado.
    await queryRunner.query(`
      WITH g AS (
        SELECT id, resultado_id,
               COUNT(*) OVER (PARTITION BY resultado_id) AS n,
               ROW_NUMBER() OVER (PARTITION BY resultado_id ORDER BY codigo, id) AS rn
          FROM iov
      ),
      p AS (
        SELECT id,
               CASE WHEN n = 1 THEN 100
                    WHEN rn < n THEN FLOOR(10000::numeric / n) / 100
                    ELSE ROUND(100 - (n - 1) * (FLOOR(10000::numeric / n) / 100), 2)
               END AS peso
          FROM g
      )
      UPDATE iov i SET peso = p.peso FROM p WHERE i.id = p.id
    `);

    // Pesos iguales por actividades del resultado.
    await queryRunner.query(`
      WITH g AS (
        SELECT id, resultado_id,
               COUNT(*) OVER (PARTITION BY resultado_id) AS n,
               ROW_NUMBER() OVER (PARTITION BY resultado_id ORDER BY codigo, id) AS rn
          FROM actividades
      ),
      p AS (
        SELECT id,
               CASE WHEN n = 1 THEN 100
                    WHEN rn < n THEN FLOOR(10000::numeric / n) / 100
                    ELSE ROUND(100 - (n - 1) * (FLOOR(10000::numeric / n) / 100), 2)
               END AS peso
          FROM g
      )
      UPDATE actividades a SET peso = p.peso FROM p WHERE a.id = p.id
    `);

    // Pesos iguales por tareas de la actividad.
    await queryRunner.query(`
      WITH g AS (
        SELECT id, actividad_id,
               COUNT(*) OVER (PARTITION BY actividad_id) AS n,
               ROW_NUMBER() OVER (PARTITION BY actividad_id ORDER BY created_at, id) AS rn
          FROM tareas
      ),
      p AS (
        SELECT id,
               CASE WHEN n = 1 THEN 100
                    WHEN rn < n THEN FLOOR(10000::numeric / n) / 100
                    ELSE ROUND(100 - (n - 1) * (FLOOR(10000::numeric / n) / 100), 2)
               END AS peso
          FROM g
      )
      UPDATE tareas t SET peso = p.peso FROM p WHERE t.id = p.id
    `);

    await queryRunner.query(`
      COMMENT ON COLUMN resultados.objetivo_especifico_id IS
        'OE obligatorio: todo resultado cuelga de un objetivo específico (jerarquía del plan).';
    `);
    await queryRunner.query(`
      COMMENT ON COLUMN actividades.peso IS
        'Peso de la actividad en el avance de trabajo del resultado (hermanos Σ=100).';
    `);
    await queryRunner.query(`
      COMMENT ON COLUMN tareas.peso IS
        'Peso de la tarea en el avance de la actividad (hermanos Σ=100). Completar tareas determina el %.';
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE resultados ALTER COLUMN objetivo_especifico_id DROP NOT NULL`);
    await queryRunner.query(`ALTER TABLE actividades DROP COLUMN IF EXISTS peso`);
    await queryRunner.query(`ALTER TABLE tareas DROP COLUMN IF EXISTS peso`);
  }
}
