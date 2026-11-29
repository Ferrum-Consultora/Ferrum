import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiQuery, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolUsuario } from '../proyectos/entities/usuario.entity';
import { ColaCorreoService } from './cola-correo.service';
import { ESTADOS_NOTIFICACION, type EstadoNotificacion } from './notificaciones.types';
import { NotificacionesService } from './notificaciones.service';

export class FiltroNotificacionesDto {
  @IsOptional()
  @IsIn(ESTADOS_NOTIFICACION, { message: 'El estado debe ser PENDIENTE, ENVIADA o FALLIDA.' })
  estado?: EstadoNotificacion;
}

/** SGP-85: el Administrador ve la cola de correos, reintenta los fallidos y puede forzar el envío. */
@ApiTags('Notificaciones')
@Roles(RolUsuario.ADMINISTRADOR)
@Controller('notificaciones')
export class NotificacionesController {
  constructor(
    private readonly notificaciones: NotificacionesService,
    private readonly cola: ColaCorreoService,
  ) {}

  @Get()
  @ApiQuery({ name: 'estado', required: false, enum: ESTADOS_NOTIFICACION })
  listar(@Query() filtro: FiltroNotificacionesDto) {
    return this.notificaciones.listar(filtro.estado);
  }

  /** Envía ya lo pendiente (el proceso automático corre cada 30 s). */
  @Post('procesar')
  @HttpCode(200)
  procesar() {
    return this.cola.procesar();
  }

  /** CP-35: vuelve a encolar un correo fallido. */
  @Post(':id/reintentar')
  @HttpCode(204)
  reintentar(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.notificaciones.reintentar(id);
  }
}