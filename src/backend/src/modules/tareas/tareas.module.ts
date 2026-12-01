import { Module } from '@nestjs/common';
import { MarcoLogicoModule } from '../marco-logico/marco-logico.module';
import { NotificacionesModule } from '../notificaciones/notificaciones.module';
import { SecretoCronGuard } from './secreto-cron.guard';
import { TareasController } from './tareas.controller';

/** Endpoint de tareas programadas (GET /api/tareas/programadas) para el despliegue en Vercel. */
@Module({
  imports: [MarcoLogicoModule, NotificacionesModule],
  controllers: [TareasController],
  providers: [SecretoCronGuard],
})
export class TareasModule {}