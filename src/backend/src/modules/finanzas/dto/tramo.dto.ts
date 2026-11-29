import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateBy,
  ValidateNested,
} from 'class-validator';
import { FechaIso } from '../../marco-logico/dto/fecha';
import { TIPOS_CONDICION, type TipoCondicion } from '../entities/tramo-condicion.entity';
import { motivoMontoInvalido } from '../utils/monto';

const recortar = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || undefined : value);
const comoTexto = ({ value }: { value: unknown }) => (typeof value === 'number' && Number.isFinite(value) ? String(value) : value);

function EsMonto(): PropertyDecorator {
  return ValidateBy({
    name: 'esMonto',
    validator: {
      validate: (v: unknown) => motivoMontoInvalido(v, 'El monto del tramo') === null,
      defaultMessage: (a) => motivoMontoInvalido(a?.value, 'El monto del tramo') ?? 'Monto inválido.',
    },
  });
}

/** «El indicador / resultado / proyecto llega al X % de cumplimiento». */
export class CondicionDto {
  @IsIn(TIPOS_CONDICION, { message: `El tipo de condición debe ser uno de: ${TIPOS_CONDICION.join(', ')}.` })
  tipo!: TipoCondicion;

  /** Para tipo IOV. */
  @IsOptional()
  @IsUUID('all', { message: 'iovId debe ser un UUID' })
  iovId?: string;

  /** Para tipo RESULTADO. */
  @IsOptional()
  @IsUUID('all', { message: 'resultadoId debe ser un UUID' })
  resultadoId?: string;

  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'El umbral debe ser un número con hasta 2 decimales' })
  @Min(0.01, { message: 'El umbral debe ser mayor que 0 %' })
  @Max(100, { message: 'El umbral no puede pasar de 100 %' })
  umbralPct!: number;
}

export class CrearTramoDto {
  /** En bolivianos, con hasta 2 decimales ("150000.00"); también se acepta un número. */
  @Transform(comoTexto)
  @EsMonto()
  monto!: string;

  @IsOptional()
  @Transform(recortar)
  @IsString()
  @MaxLength(300, { message: 'La descripción admite como máximo 300 caracteres' })
  descripcion?: string;

  @IsOptional()
  @FechaIso('fechaPrevista')
  fechaPrevista?: string;

  /** Todas deben cumplirse. Sin condiciones, el tramo se habilita apenas lo permitan los anteriores. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10, { message: 'Un tramo admite como máximo 10 condiciones' })
  @ValidateNested({ each: true })
  @Type(() => CondicionDto)
  condiciones?: CondicionDto[];
}

/** Solo para tramos pendientes. Si llegan `condiciones`, reemplazan a las anteriores. */
export class EditarTramoDto {
  @IsOptional()
  @Transform(comoTexto)
  @EsMonto()
  monto?: string;

  @IsOptional()
  @Transform(recortar)
  @IsString()
  @MaxLength(300, { message: 'La descripción admite como máximo 300 caracteres' })
  descripcion?: string;

  @IsOptional()
  @FechaIso('fechaPrevista')
  fechaPrevista?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10, { message: 'Un tramo admite como máximo 10 condiciones' })
  @ValidateNested({ each: true })
  @Type(() => CondicionDto)
  condiciones?: CondicionDto[];
}