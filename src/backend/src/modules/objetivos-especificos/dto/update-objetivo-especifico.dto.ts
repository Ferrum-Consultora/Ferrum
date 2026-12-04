import { PartialType } from '@nestjs/swagger';
import { CreateObjetivoEspecificoDto } from './create-objetivo-especifico.dto';

/** Actualización parcial de un objetivo específico. */
export class UpdateObjetivoEspecificoDto extends PartialType(CreateObjetivoEspecificoDto) {}
