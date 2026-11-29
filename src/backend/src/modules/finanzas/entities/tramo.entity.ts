import { Column, CreateDateColumn, Entity, OneToMany, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { TramoCondicion } from './tramo-condicion.entity';

export const ESTADOS_TRAMO = ['PENDIENTE', 'HABILITADO', 'DESEMBOLSADO'] as const;
export type EstadoTramo = (typeof ESTADOS_TRAMO)[number];

/**
 * SGP-84: tramo de desembolso del financiador. Se habilita solo cuando se cumplen sus condiciones
 * y los tramos anteriores ya lo están (RN-06). La base impide pasarse del presupuesto y saltarse el orden.
 */
@Entity('tramos')
export class Tramo {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'proyecto_id', type: 'uuid' })
  proyectoId!: string;

  @Column({ type: 'integer' })
  numero!: number;

  @Column({ type: 'varchar', length: 300, nullable: true })
  descripcion!: string | null;

  /** NUMERIC(14,2) como texto para no perder centavos. */
  @Column({ type: 'numeric', precision: 14, scale: 2 })
  monto!: string;

  @Column({ name: 'fecha_prevista', type: 'date', nullable: true })
  fechaPrevista!: string | null;

  @Column({ type: 'enum', enum: ESTADOS_TRAMO, enumName: 'estado_tramo', default: 'PENDIENTE' })
  estado!: EstadoTramo;

  @Column({ name: 'habilitado_at', type: 'timestamptz', nullable: true })
  habilitadoAt!: Date | null;

  @Column({ name: 'desembolsado_at', type: 'timestamptz', nullable: true })
  desembolsadoAt!: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;

  @OneToMany(() => TramoCondicion, (c) => c.tramo)
  condiciones?: TramoCondicion[];
}