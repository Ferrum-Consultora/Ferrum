import { Type } from 'class-transformer';
import { IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

export class CrearResultadoDto {
  /** Código del resultado dentro del proyecto, por ejemplo "R.1". */
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  codigo!: string;

  /** Qué se espera lograr, por ejemplo "Las personas de la zona se llevan bien". */
  @IsString()
  @IsNotEmpty()
  descripcion!: string;

  /** Peso del resultado bajo el OE (0 a 100). Si se omite, el sistema reparte Σ=100. */
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  peso?: number;

  /** Objetivo específico al que contribuye este resultado (obligatorio). */
  @IsUUID()
  objetivoEspecificoId!: string;
}

/** Campos opcionales al editar; incluye cambio de OE (reequilibra pesos). */
export class EditarResultadoDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  codigo?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  descripcion?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  peso?: number;

  @IsOptional()
  @IsUUID()
  objetivoEspecificoId?: string;
}
