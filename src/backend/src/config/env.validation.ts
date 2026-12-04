import { plainToInstance, Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  Min,
  MinLength,
  ValidateIf,
  validateSync,
} from 'class-validator';

export enum NodeEnv {
  Development = 'development',
  Test = 'test',
  Production = 'production',
}

const toBool = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? ['true', '1', 'yes'].includes(value.toLowerCase()) : value;

/** Variables de entorno requeridas por la API. Se validan al arrancar (falla rápido). */
export class EnvironmentVariables {
  @IsEnum(NodeEnv) NODE_ENV: NodeEnv = NodeEnv.Development;
  @Transform(({ value }) => Number(value)) @IsInt() @Min(1) @Max(65535) API_PORT: number = 3000;
  @IsString() CORS_ORIGIN: string = 'http://localhost:5173';
  @IsString() APP_BASE_URL: string = 'http://localhost:5173';

  // PostgreSQL
  @IsString() @IsNotEmpty() DB_HOST: string = 'localhost';
  @Transform(({ value }) => Number(value)) @IsInt() @Min(1) @Max(65535) DB_PORT: number = 5432;
  @IsString() @IsNotEmpty() DB_USER: string;
  @IsString() DB_PASSWORD: string;
  @IsString() @IsNotEmpty() DB_NAME: string;
  @Transform(toBool) @IsBoolean() DB_SSL: boolean = false;
  // Conexiones abiertas por instancia. En Vercel cada función tiene su propio pool: mantenerlo chico (3).
  @Transform(({ value }) => Number(value)) @IsInt() @Min(1) @Max(50) DB_POOL_MAX: number = 10;

  // JWT (ADR-004): access 15 min, refresh 7 días
  @IsString() @MinLength(32) JWT_ACCESS_SECRET: string;
  @IsString() @MinLength(32) JWT_REFRESH_SECRET: string;
  @IsString() JWT_ACCESS_TTL: string = '15m';
  @IsString() JWT_REFRESH_TTL: string = '7d';

  // Almacenamiento de evidencias (ADR-003): 'local' guarda en una carpeta; 's3' usa MinIO u otro S3
  @IsIn(['local', 's3']) STORAGE_DRIVER: 'local' | 's3' = 'local';
  @IsString() @IsNotEmpty() STORAGE_DIR: string = './almacen';

  // Solo obligatorias con STORAGE_DRIVER=s3
  @ValidateIf((o: EnvironmentVariables) => o.STORAGE_DRIVER === 's3') @IsString() @IsNotEmpty() S3_ENDPOINT?: string;
  @IsString() S3_REGION: string = 'us-east-1';
  @ValidateIf((o: EnvironmentVariables) => o.STORAGE_DRIVER === 's3') @IsString() @IsNotEmpty() S3_ACCESS_KEY?: string;
  @ValidateIf((o: EnvironmentVariables) => o.STORAGE_DRIVER === 's3') @IsString() @IsNotEmpty() S3_SECRET_KEY?: string;
  @ValidateIf((o: EnvironmentVariables) => o.STORAGE_DRIVER === 's3') @IsString() @IsNotEmpty() S3_BUCKET?: string;
  @Transform(toBool) @IsBoolean() S3_FORCE_PATH_STYLE: boolean = true;
  // Tope por archivo en MB (RN-04: 25). En Vercel el cuerpo de una petición no pasa de 4,5 MB: usar 4.
  @IsOptional() @Transform(({ value }) => Number(value)) @IsInt() @Min(1) @Max(25) MAX_ARCHIVO_MB?: number;

  // Secreto de las tareas programadas (GET /api/tareas/programadas). Sin él, ese endpoint no responde.
  @IsOptional() @IsString() @MinLength(32) CRON_SECRET?: string;

  // Correo (RF-33, RF-35). smtp: Mailpit en desarrollo o Gmail; brevo: API HTTPS de Brevo, para servidores
  // que bloquean los puertos SMTP (Render, Railway y DigitalOcean lo hacen en sus planes gratuitos).
  @IsIn(['smtp', 'brevo']) MAIL_DRIVER: 'smtp' | 'brevo' = 'smtp';
  @ValidateIf((o: EnvironmentVariables) => o.MAIL_DRIVER === 'brevo') @IsString() @IsNotEmpty() BREVO_API_KEY?: string;
  @ValidateIf((o: EnvironmentVariables) => o.MAIL_DRIVER === 'smtp') @IsString() @IsNotEmpty() SMTP_HOST?: string;
  @Transform(({ value }) => Number(value)) @IsInt() SMTP_PORT: number = 1025;
  @Transform(toBool) @IsBoolean() SMTP_SECURE: boolean = false;
  @IsOptional() @IsString() SMTP_USER?: string;
  @IsOptional() @IsString() SMTP_PASS?: string;
  @IsString() @IsNotEmpty() MAIL_FROM: string = 'SGP Serfamilia <no-reply@serfamilia.local>';
}

export function validateEnv(config: Record<string, unknown>): EnvironmentVariables {
  const parsed = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: false,
    exposeDefaultValues: true,
  });
  const errors = validateSync(parsed, { skipMissingProperties: false });
  const problemas = errors.map((e) => `  - ${e.property}: ${Object.values(e.constraints ?? {}).join(', ')}`);
  // En Vercel el disco de cada función es temporal: los archivos subidos se perderían.
  if (config.VERCEL && parsed.STORAGE_DRIVER === 'local') {
    problemas.push('  - STORAGE_DRIVER: en Vercel el disco es temporal; usa STORAGE_DRIVER=s3 (p. ej. Supabase Storage)');
  }
  if (problemas.length > 0) {
    const detalle = problemas.join('\n');
    throw new Error(`Variables de entorno inválidas o faltantes:\n${detalle}\n(Revise el archivo .env; use .env.example como base.)`);
  }
  return parsed;
}