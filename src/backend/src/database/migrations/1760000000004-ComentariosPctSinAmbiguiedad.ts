import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Documenta en BD qué mide cada porcentaje para evitar la ambigüedad
 * cumplimiento formal (indicadores) vs avance de trabajo (actividades).
 * No altera datos ni tipos: solo COMMENT ON COLUMN.
 */
export class ComentariosPctSinAmbiguiedad1760000000004 implements MigrationInterface {
  name = 'ComentariosPctSinAmbiguiedad1760000000004';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      COMMENT ON COLUMN proyectos.cumplimiento_pct IS
        'Cumplimiento formal (0-100): rollup ponderado de indicadores con avances APROBADOS. Usado por cuotas de desembolso. No es el promedio de actividades.';
    `);
    await queryRunner.query(`
      COMMENT ON COLUMN resultados.cumplimiento_pct IS
        'Cumplimiento del resultado (0-100): promedio ponderado de sus indicadores (avances aprobados).';
    `);
    // En BD la tabla de indicadores se llama `iov` (I.O.V.).
    await queryRunner.query(`
      COMMENT ON COLUMN iov.cumplimiento_pct IS
        'Cumplimiento del indicador (0-100): suma de avances APROBADOS respecto a |meta - linea_base|.';
    `);
    await queryRunner.query(`
      COMMENT ON COLUMN actividades.cumplimiento_pct IS
        'Avance de trabajo operativo (0-100): manual en CONTINUO o sesiones hechas/total en DISCRETO. No alimenta proyectos.cumplimiento_pct ni cuotas.';
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`COMMENT ON COLUMN proyectos.cumplimiento_pct IS NULL`);
    await queryRunner.query(`COMMENT ON COLUMN resultados.cumplimiento_pct IS NULL`);
    await queryRunner.query(`COMMENT ON COLUMN iov.cumplimiento_pct IS NULL`);
    await queryRunner.query(`COMMENT ON COLUMN actividades.cumplimiento_pct IS NULL`);
  }
}
