import { Module } from '@nestjs/common';
import { ColaCorreoService } from './cola-correo.service';
import { NotificacionesController } from './notificaciones.controller';
import { NotificacionesService } from './notificaciones.service';

/**
 * SGP-85 (RF-35): avisos por correo. Los triggers de la BD encolan cada evento (avance enviado, observado o
 * aprobado, tramo habilitado, actividad retrasada) en la misma transacción; ColaCorreoService los envía por SMTP
 * con reintentos. MailService es global (MailModule).
 */
@Module({
  controllers: [NotificacionesController],
  providers: [ColaCorreoService, NotificacionesService],
  exports: [ColaCorreoService],
})
export class NotificacionesModule {}