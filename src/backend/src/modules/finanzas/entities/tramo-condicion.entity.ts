import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { Tramo } from './tramo.entity';

export const TIPOS_CONDICION = ['IOV', 'RESULTADO', 'PROYECTO'] as const;
export type TipoCondicion = (typeof TIPOS_CONDICION)[number];

/** SGP-84: «el indicador / resultado / proyecto llega al X % de cumplimiento». Todas deben cumplirse. */
@Entity('tramo_condiciones')
export class TramoCondicion {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'tramo_id', type: 'uuid' })
  tramoId!: string;

  @ManyToOne(() => Tramo, (t) => t.condiciones, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'tramo_id' })
  tramo?: Tramo;

  @Column({ type: 'enum', enum: TIPOS_CONDICION, enumName: 'tipo_condicion' })
  tipo!: TipoCondicion;

  @Column({ name: 'iov_id', type: 'uuid', nullable: true })
  iovId!: string | null;

  @Column({ name: 'resultado_id', type: 'uuid', nullable: true })
  resultadoId!: string | null;

  @Column({ name: 'umbral_pct', type: 'numeric', precision: 5, scale: 2, transformer: { to: (v: number) => v, from: (v: string) => Number(v) } })
  umbralPct!: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}