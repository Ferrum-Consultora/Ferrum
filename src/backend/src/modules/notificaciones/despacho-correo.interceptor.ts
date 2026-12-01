import { CallHandler, ExecutionContext, Injectable, Logger, NestInterceptor } from '@nestjs/common';
import { waitUntil } from '@vercel/functions';
import type { Request } from 'express';
import { finalize, type Observable } from 'rxjs';
import { enVercel } from '../../common/entorno';
import { ColaCorreoService } from './cola-correo.service';

const METODOS_QUE_CAMBIAN = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * SGP-85 en Vercel: como allí no corre el proceso de cada 30 s, después de cada petición que cambia datos se
 * envían los correos que hayan quedado en cola. Se hace con waitUntil, cuando la respuesta ya salió, así que el
 * usuario no espera al servidor de correo. Los reintentos (CP-35) los recoge la tarea programada.
 * Fuera de Vercel no hace nada: ahí manda el temporizador de ColaCorreoService.
 */
@Injectable()
export class DespachoCorreoInterceptor implements NestInterceptor {
  private readonly logger = new Logger(DespachoCorreoInterceptor.name);

  constructor(private readonly cola: ColaCorreoService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const metodo = context.switchToHttp().getRequest<Request>()?.method;
    if (!enVercel() || !metodo || !METODOS_QUE_CAMBIAN.has(metodo)) return next.handle();
    return next.handle().pipe(
      finalize(() =>
        waitUntil(
          this.cola.procesar().catch((e: unknown) => this.logger.error(`No se pudo procesar la cola: ${e instanceof Error ? e.message : String(e)}`)),
        ),
      ),
    );
  }
}