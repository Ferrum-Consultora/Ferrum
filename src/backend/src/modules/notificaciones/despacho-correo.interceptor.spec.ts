import { CallHandler, ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of } from 'rxjs';
import type { ColaCorreoService } from './cola-correo.service';
import { DespachoCorreoInterceptor } from './despacho-correo.interceptor';

const contexto = (method: string) => ({ switchToHttp: () => ({ getRequest: () => ({ method }) }) }) as unknown as ExecutionContext;
const siguiente: CallHandler = { handle: () => of({ ok: true }) };

describe('DespachoCorreoInterceptor (SGP-85 en Vercel)', () => {
  const procesar = jest.fn().mockResolvedValue({ enviadas: 1, reintentaran: 0, fallidas: 0 });
  const interceptor = new DespachoCorreoInterceptor({ procesar } as unknown as ColaCorreoService);

  beforeEach(() => procesar.mockClear());
  afterEach(() => delete process.env.VERCEL);

  it('en Vercel, tras una petición que cambia datos, envía la cola sin alterar la respuesta', async () => {
    process.env.VERCEL = '1';
    for (const metodo of ['POST', 'PATCH', 'PUT', 'DELETE']) {
      await expect(lastValueFrom(interceptor.intercept(contexto(metodo), siguiente))).resolves.toEqual({ ok: true });
    }
    expect(procesar).toHaveBeenCalledTimes(4);
  });

  it('una consulta (GET) no dispara envíos', async () => {
    process.env.VERCEL = '1';
    await lastValueFrom(interceptor.intercept(contexto('GET'), siguiente));
    expect(procesar).not.toHaveBeenCalled();
  });

  it('fuera de Vercel no hace nada: ahí envía el temporizador', async () => {
    await lastValueFrom(interceptor.intercept(contexto('POST'), siguiente));
    expect(procesar).not.toHaveBeenCalled();
  });

  it('si el envío falla, la respuesta igual sale bien', async () => {
    process.env.VERCEL = '1';
    procesar.mockRejectedValueOnce(new Error('SMTP caído'));
    await expect(lastValueFrom(interceptor.intercept(contexto('POST'), siguiente))).resolves.toEqual({ ok: true });
  });
});