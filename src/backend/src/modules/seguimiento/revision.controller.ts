import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Roles } from '../../common/decorators/roles.decorator';
import { UsuarioActual } from '../../common/decorators/usuario-actual.decorator';
import type { UsuarioAutenticado } from '../auth/types/auth.types';
import { RolUsuario } from '../proyectos/entities/usuario.entity';
import { AvancesService } from './avances.service';

/** Bandeja de revisión: Administrador (toda la cartera) y Supervisor (sus proyectos). */
@ApiTags('Avances y evidencias')
@Controller('avances')
export class RevisionController {
  constructor(private readonly avances: AvancesService) {}

  /** Avances enviados de proyectos abiertos, del más antiguo al más reciente. */
  @Roles(RolUsuario.ADMINISTRADOR, RolUsuario.SUPERVISOR)
  @Get('revision')
  bandeja(@UsuarioActual() usuario: UsuarioAutenticado) {
    return this.avances.bandeja(usuario);
  }
}