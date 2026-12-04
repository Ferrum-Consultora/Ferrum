import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { ColaCorreoService } from './cola-correo.service';
import { DespachoCorreoInterceptor } from './despacho-correo.interceptor';
import { NotificacionesController } from './notificaciones.controller';
import { NotificacionesService } from './notificaciones.service';

/**
 * SGP-85 (RF-35): avisos por correo. Los triggers de la BD encolan cada evento (avance enviado, observado o
 * aprobado, tramo habilitado, actividad retrasada) en la misma transacción; ColaCorreoService los envía por SMTP
 * con reintentos (en Vercel, DespachoCorreoInterceptor tras cada cambio). MailService es global (MailModule).
 */
@Module({
  controllers: [NotificacionesController],
  providers: [ColaCorreoService, NotificacionesService, { provide: APP_INTERCEPTOR, useClass: DespachoCorreoInterceptor }],
  exports: [ColaCorreoService],
})
export class NotificacionesModule {}