import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

/** SGP-117: gasto imputado a una actividad. No puede superar el saldo desembolsado (RN-07, CP-16). */
@Entity('gastos')
export class Gasto {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'actividad_id', type: 'uuid' })
  actividadId!: string;

  /** Partida presupuestaria: opcional, para una clasificación futura. */
  @Column({ name: 'partida_id', type: 'uuid', nullable: true })
  partidaId!: string | null;

  @Column({ type: 'numeric', precision: 14, scale: 2 })
  monto!: string;

  @Column({ type: 'date' })
  fecha!: string;

  /** El concepto del gasto. */
  @Column({ type: 'varchar', length: 500 })
  descripcion!: string;

  @Column({ name: 'registrado_por', type: 'uuid' })
  registradoPorId!: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}