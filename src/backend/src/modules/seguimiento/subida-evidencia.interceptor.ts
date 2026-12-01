import { CallHandler, ExecutionContext, Injectable, NestInterceptor, PayloadTooLargeException, Type } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Observable } from 'rxjs';
import { mbMaximo, tamanoMaximo } from './utils/archivo';

/**
 * Interceptor de multer: un solo archivo en el campo "archivo", en memoria y con el tope vigente (25 MB, o
 * MAX_ARCHIVO_MB si se configuró uno menor). El archivo demasiado grande responde 413 con un mensaje en español.
 */
@Injectable()
export class SubidaEvidenciaInterceptor implements NestInterceptor {
  private readonly multer: NestInterceptor;

  constructor() {
    const Multer: Type<NestInterceptor> = FileInterceptor('archivo', { limits: { fileSize: tamanoMaximo(), files: 1 } });
    this.multer = new Multer();
  }

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    try {
      return await this.multer.intercept(context, next);
    } catch (e) {
      if (e instanceof PayloadTooLargeException) {
        throw new PayloadTooLargeException(`El archivo supera el máximo de ${mbMaximo()} MB.`);
      }
      throw e;
    }
  }
}