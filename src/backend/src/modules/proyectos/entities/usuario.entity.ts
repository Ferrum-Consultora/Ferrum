import { ApiHideProperty } from '@nestjs/swagger';
import { Column, Entity, OneToMany, PrimaryGeneratedColumn } from 'typeorm';
import { Proyecto } from './proyecto.entity';
import { ProyectoEquipo } from './proyecto-equipo.entity';

/**
 * Roles del sistema:
 * - ADMINISTRADOR: gestiona usuarios, proyectos y marco lógico; ve los paneles (MIS/DSS).
 * - SUPERVISOR: consulta proyectos asignados, finanzas (lectura) y reportes; no registra desembolsos/gastos.
 * - TECNICO: técnico de campo; registra avances, evidencias y estado de actividades a su cargo.
 */
export enum RolUsuario {
  ADMINISTRADOR = 'ADMINISTRADOR',
  SUPERVISOR = 'SUPERVISOR',
  TECNICO = 'TECNICO',
}

@Entity({ name: 'usuarios' })
export class Usuario {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'citext' })
  email!: string;

  @ApiHideProperty()
  @Column({ name: 'password_hash', type: 'varchar', length: 100 })
  passwordHash!: string;

  @Column({ type: 'varchar', length: 150 })
  nombre!: string;

  @Column({ type: 'enum', enum: RolUsuario, enumName: 'rol_usuario' })
  rol!: RolUsuario;

  @Column({ type: 'boolean', default: true })
  activo!: boolean;

  @ApiHideProperty()
  @Column({ name: 'intentos_fallidos', type: 'smallint', default: 0 })
  intentosFallidos!: number;

  @ApiHideProperty()
  @Column({ name: 'bloqueado_hasta', type: 'timestamptz', nullable: true })
  bloqueadoHasta!: Date | null;

  @Column({ name: 'debe_cambiar_password', type: 'boolean', default: false })
  debeCambiarPassword!: boolean;

  @Column({ name: 'ultimo_login_at', type: 'timestamptz', nullable: true })
  ultimoLoginAt!: Date | null;

  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' })
  createdAt!: Date;

  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'now()' })
  updatedAt!: Date;

  @Column({ name: 'deleted_at', type: 'timestamptz', nullable: true })
  deletedAt!: Date | null;

  @OneToMany(() => Proyecto, (p) => p.creadoPor)
  proyectosCreados!: Proyecto[];

  @OneToMany(() => ProyectoEquipo, (e) => e.usuario)
  asignaciones!: ProyectoEquipo[];
}