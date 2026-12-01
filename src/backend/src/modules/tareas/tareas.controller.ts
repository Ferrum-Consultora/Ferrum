import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/public.decorator';
import { ProcesoRetrasosService } from '../marco-logico/services/proceso-retrasos.service';
import { ColaCorreoService } from '../notificaciones/cola-correo.service';
import { SecretoCronGuard } from './secreto-cron.guard';

/**
 * Tareas programadas para el despliegue sin servidor (Vercel), donde no hay temporizadores:
 * - revisión de actividades retrasadas (SGP-113), que es idempotente: correrla seguido no duplica nada;
 * - envío y reintento de los correos en cola (SGP-85, CP-35).
 * La llama el Cron de Vercel una vez al día y, si se configura, cron-job.org cada pocos minutos.
 * No usa sesión de usuario: la protege CRON_SECRET (SecretoCronGuard).
 */
@ApiExcludeController()
@Public()
@SkipThrottle()
@UseGuards(SecretoCronGuard)
@Controller('tareas')
export class TareasController {
  constructor(
    private readonly retrasos: ProcesoRetrasosService,
    private readonly cola: ColaCorreoService,
  ) {}

  @Get('programadas')
  async programadas() {
    // Primero los retrasos: si alguna actividad pasa a Retrasada, su correo sale en esta misma pasada
    const retrasos = await this.retrasos.ejecutar();
    const correos = await this.cola.procesar();
    return { retrasos, correos };
  }
}