import { ExecutionContext, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SecretoCronGuard } from './secreto-cron.guard';

const SECRETO = 's'.repeat(40);
const contexto = (authorization?: string) =>
  ({ switchToHttp: () => ({ getRequest: () => ({ headers: { authorization } }) }) }) as unknown as ExecutionContext;
const guard = (secreto?: string) => new SecretoCronGuard({ get: () => secreto } as unknown as ConfigService);

describe('SecretoCronGuard', () => {
  it('sin CRON_SECRET configurado, la ruta no existe', () => {
    expect(() => guard().canActivate(contexto(`Bearer ${SECRETO}`))).toThrow(NotFoundException);
  });

  it('rechaza si falta el encabezado o el secreto no coincide', () => {
    expect(() => guard(SECRETO).canActivate(contexto())).toThrow(UnauthorizedException);
    expect(() => guard(SECRETO).canActivate(contexto(`Bearer ${SECRETO}x`))).toThrow(UnauthorizedException);
    expect(() => guard(SECRETO).canActivate(contexto(SECRETO))).toThrow(UnauthorizedException);
  });

  it('deja pasar con "Bearer <CRON_SECRET>"', () => {
    expect(guard(SECRETO).canActivate(contexto(`Bearer ${SECRETO}`))).toBe(true);
  });
});