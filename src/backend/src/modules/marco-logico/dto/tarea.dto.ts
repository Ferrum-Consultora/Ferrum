import { Transform, Type } from 'class-transformer';
import { PartialType } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { ESTADOS_TAREA, type EstadoTarea } from '../entities/tarea.entity';
import { FechaIso } from './fecha';

export class CrearTareaDto {
  /** Qué hay que hacer, por ejemplo "Reunirse con los jefes de manzana". */
  @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @IsNotEmpty()
  @MaxLength(250)
  nombre!: string;

  @IsOptional()
  @IsUUID()
  responsableId?: string;

  @IsOptional()
  @FechaIso('fechaLimite')
  fechaLimite?: string;

  /** Peso en el avance de la actividad. Si se omite, el sistema reparte en partes iguales (Σ=100). */
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  peso?: number;
}

export class EditarTareaDto extends PartialType(CrearTareaDto) {
  @IsOptional()
  @IsIn(ESTADOS_TAREA as readonly string[], { message: 'estado debe ser PENDIENTE, EN_CURSO o COMPLETADA' })
  estado?: EstadoTarea;
}