import { CanActivate, ExecutionContext, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';

const huella = (s: string) => createHash('sha256').update(s).digest();

/**
 * Solo deja pasar a quien envía "Authorization: Bearer <CRON_SECRET>": el Cron de Vercel lo agrega solo y en
 * cron-job.org se configura como encabezado. Sin CRON_SECRET configurado, la ruta no existe (404).
 * La comparación es en tiempo constante para no filtrar el secreto por tiempos de respuesta.
 */
@Injectable()
export class SecretoCronGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const secreto = this.config.get<string>('CRON_SECRET');
    if (!secreto) throw new NotFoundException();
    const recibido = context.switchToHttp().getRequest<Request>().headers.authorization ?? '';
    if (!timingSafeEqual(huella(recibido), huella(`Bearer ${secreto}`))) {
      throw new UnauthorizedException('Secreto de tarea programada inválido.');
    }
    return true;
  }
}