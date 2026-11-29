import { Transform } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength, ValidateBy } from 'class-validator';
import { FechaIso } from '../../marco-logico/dto/fecha';
import { motivoMontoInvalido } from '../utils/monto';

/** Llegan como multipart/form-data: todo es texto. */
const recortar = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || undefined : value);

function EsMonto(campo: string): PropertyDecorator {
  return ValidateBy({
    name: 'esMonto',
    validator: {
      validate: (v: unknown) => motivoMontoInvalido(v, campo) === null,
      defaultMessage: (a) => motivoMontoInvalido(a?.value, campo) ?? 'Monto inválido.',
    },
  });
}

/** CP-31: desembolso de un tramo habilitado, con su comprobante (campo `archivo`). */
export class RegistrarDesembolsoDto {
  /** Lo que llegó de verdad, hasta el monto del tramo. Si no se indica, el monto del tramo. */
  @IsOptional()
  @Transform(recortar)
  @EsMonto('El monto del desembolso')
  monto?: string;

  @FechaIso('fecha')
  fecha!: string;
}

/** CP-16: gasto de una actividad con su comprobante (campo `archivo`). */
export class RegistrarGastoDto {
  @IsUUID('all', { message: 'actividadId debe ser un UUID' })
  actividadId!: string;

  @Transform(recortar)
  @EsMonto('El monto del gasto')
  monto!: string;

  @FechaIso('fecha')
  fecha!: string;

  /** El concepto: qué se compró o pagó. */
  @Transform(recortar)
  @IsNotEmpty({ message: 'Escribe el concepto del gasto.' })
  @IsString()
  @MaxLength(500, { message: 'El concepto admite como máximo 500 caracteres' })
  concepto!: string;
}