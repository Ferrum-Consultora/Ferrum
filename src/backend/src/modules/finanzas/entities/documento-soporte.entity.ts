import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

const bigintComoNumero = { to: (v: number) => v, from: (v: string | null) => (v === null ? null : Number(v)) };

/** SGP-117: comprobante de un gasto o de un desembolso (uno u otro). El archivo vive en el almacenamiento. */
@Entity('documentos_soporte')
export class DocumentoSoporte {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'gasto_id', type: 'uuid', nullable: true })
  gastoId!: string | null;

  @Column({ name: 'desembolso_id', type: 'uuid', nullable: true })
  desembolsoId!: string | null;

  @Column({ name: 'storage_key', type: 'varchar', length: 300 })
  storageKey!: string;

  @Column({ name: 'nombre_original', type: 'varchar', length: 255 })
  nombreOriginal!: string;

  @Column({ type: 'varchar', length: 100 })
  mime!: string;

  @Column({ name: 'tamano_bytes', type: 'bigint', transformer: bigintComoNumero })
  tamanoBytes!: number;

  @Column({ type: 'char', length: 64 })
  sha256!: string;

  @Column({ name: 'subido_por', type: 'uuid' })
  subidoPorId!: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}