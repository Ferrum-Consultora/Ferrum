import {
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Validate,
  ValidationArguments,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';

const FECHA_ISO = /^\d{4}-\d{2}-\d{2}$/;

@ValidatorConstraint({ name: 'fechaFinNoAnteriorUpdate', async: false })
class FechaFinNoAnteriorUpdateConstraint implements ValidatorConstraintInterface {
  validate(fechaFin: string | undefined, args: ValidationArguments) {
    const dto = args.object as UpdateProyectoDto;
    if (!fechaFin || !dto.fechaInicio) return true;
    return fechaFin >= dto.fechaInicio;
  }

  defaultMessage() {
    return 'fechaFin no puede ser anterior a fechaInicio';
  }
}

/** Campos editables del proyecto (metadata). Código no se cambia. */
export class UpdateProyectoDto {
  @IsOptional()
  @IsString()
  @MaxLength(250)
  nombre?: string;

  @IsOptional()
  @IsString()
  descripcion?: string | null;

  @IsOptional()
  @IsString()
  objetivoGeneral?: string | null;

  @IsOptional()
  @Matches(FECHA_ISO, { message: 'fechaInicio debe tener el formato YYYY-MM-DD' })
  fechaInicio?: string;

  @IsOptional()
  @Matches(FECHA_ISO, { message: 'fechaFin debe tener el formato YYYY-MM-DD' })
  @Validate(FechaFinNoAnteriorUpdateConstraint)
  fechaFin?: string;
}
