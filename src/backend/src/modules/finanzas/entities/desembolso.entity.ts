import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

/** SGP-117 (CP-31): lo que el financiador transfirió para un tramo habilitado. Uno por tramo; no se modifica. */
@Entity('desembolsos')
export class Desembolso {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'tramo_id', type: 'uuid' })
  tramoId!: string;

  /** Bolivianos, NUMERIC(14,2) como texto. */
  @Column({ type: 'numeric', precision: 14, scale: 2 })
  monto!: string;

  @Column({ type: 'date' })
  fecha!: string;

  @Column({ name: 'registrado_por', type: 'uuid' })
  registradoPorId!: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}