import { validateEnv } from './env.validation';

const base = {
  DB_USER: 'sgp',
  DB_PASSWORD: 'x',
  DB_NAME: 'sgp',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
  S3_ENDPOINT: 'http://localhost:9000',
  S3_ACCESS_KEY: 'k',
  S3_SECRET_KEY: 's',
  S3_BUCKET: 'evidencias',
  SMTP_HOST: 'localhost',
};

describe('validateEnv', () => {
  it('acepta una configuración completa y aplica valores por defecto', () => {
    const env = validateEnv({ ...base });
    expect(env.API_PORT).toBe(3000);
    expect(env.DB_PORT).toBe(5432);
    expect(env.S3_FORCE_PATH_STYLE).toBe(true);
  });

  it('convierte tipos numéricos y booleanos desde texto', () => {
    const env = validateEnv({ ...base, API_PORT: '4000', DB_SSL: 'true', SMTP_SECURE: 'false' });
    expect(env.API_PORT).toBe(4000);
    expect(env.DB_SSL).toBe(true);
    expect(env.SMTP_SECURE).toBe(false);
  });

  it('rechaza secretos JWT cortos', () => {
    expect(() => validateEnv({ ...base, JWT_ACCESS_SECRET: 'corto' })).toThrow(/JWT_ACCESS_SECRET/);
  });

  it('informa las variables faltantes', () => {
    expect(() => validateEnv({})).toThrow(/DB_USER/);
  });

  describe('despliegue en Vercel', () => {
    it('no arranca con almacenamiento local: el disco de Vercel es temporal', () => {
      expect(() => validateEnv({ ...base, VERCEL: '1' })).toThrow(/STORAGE_DRIVER: en Vercel el disco es temporal/);
      expect(validateEnv({ ...base, VERCEL: '1', STORAGE_DRIVER: 's3' }).STORAGE_DRIVER).toBe('s3');
    });

    it('acepta tope de archivo, pool y secreto de tareas válidos', () => {
      const env = validateEnv({ ...base, MAX_ARCHIVO_MB: '4', DB_POOL_MAX: '3', CRON_SECRET: 'c'.repeat(40) });
      expect(env.MAX_ARCHIVO_MB).toBe(4);
      expect(env.DB_POOL_MAX).toBe(3);
    });

    it('rechaza un tope mayor a 25 MB y un secreto de tareas corto', () => {
      expect(() => validateEnv({ ...base, MAX_ARCHIVO_MB: '50' })).toThrow(/MAX_ARCHIVO_MB/);
      expect(() => validateEnv({ ...base, CRON_SECRET: 'corto' })).toThrow(/CRON_SECRET/);
    });
  });
});