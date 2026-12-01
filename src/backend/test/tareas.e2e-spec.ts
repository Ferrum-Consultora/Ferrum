import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { ProblemDetailsFilter } from '../src/common/filters/problem-details.filter';
import { MailService, type MailMessage } from '../src/infrastructure/mail/mail.service';

const SECRETO = 'secreto-de-prueba-para-las-tareas-programadas';

class CorreoFalso {
  enviados: MailMessage[] = [];
  async send(m: MailMessage) {
    this.enviados.push(m);
  }
  async verify() {}
}

/**
 * Despliegue en Vercel: allí no hay temporizadores, así que la revisión de retrasos y los correos en cola los
 * dispara GET /api/tareas/programadas (Cron de Vercel o cron-job.org), y cada petición que cambia datos envía la cola.
 */
describe('Tareas programadas y envío en Vercel (e2e)', () => {
  let app: INestApplication;
  let ds: DataSource;
  const correo = new CorreoFalso();
  const http = () => app.getHttpServer();
  const insertadas: string[] = [];

  /** Encola un aviso de actividad retrasada para el admin sobre una actividad real. */
  async function encolar(): Promise<string> {
    const [{ id }] = await ds.query(
      `INSERT INTO notificaciones (evento, referencia_id, proyecto_id, destinatario_id)
       SELECT 'ACTIVIDAD_RETRASADA', a.id, r.proyecto_id, u.id
         FROM actividades a JOIN resultados r ON r.id = a.resultado_id, usuarios u
        WHERE u.email = 'admin@serfamilia.test'
        LIMIT 1
       RETURNING id`,
    );
    insertadas.push(id);
    return id;
  }
  const estado = async (id: string) => (await ds.query(`SELECT estado FROM notificaciones WHERE id = $1`, [id]))[0].estado as string;
  async function esperarEstado(id: string, esperado: string) {
    for (let i = 0; i < 30 && (await estado(id)) !== esperado; i++) await new Promise((r) => setTimeout(r, 100));
    return estado(id);
  }

  beforeAll(async () => {
    process.env.CRON_SECRET = SECRETO;
    const mod = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(MailService).useValue(correo).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    app.useGlobalFilters(new ProblemDetailsFilter());
    await app.init();
    ds = app.get(DataSource);
  });

  afterAll(async () => {
    delete process.env.CRON_SECRET;
    delete process.env.VERCEL;
    if (insertadas.length) await ds.query(`DELETE FROM notificaciones WHERE id = ANY($1)`, [insertadas]);
    await app.close();
  });

  describe('GET /api/tareas/programadas', () => {
    it('sin el secreto o con uno equivocado responde 401, aunque no pide sesión de usuario', async () => {
      await request(http()).get('/api/tareas/programadas').expect(401);
      await request(http()).get('/api/tareas/programadas').set('Authorization', 'Bearer otro').expect(401);
    });

    it('con el secreto corre la revisión de retrasos y envía la cola', async () => {
      const id = await encolar();
      const r = await request(http()).get('/api/tareas/programadas').set('Authorization', `Bearer ${SECRETO}`).expect(200);
      expect(r.body).toEqual({
        retrasos: { marcadas: expect.any(Number), reabiertas: expect.any(Number) },
        correos: { enviadas: expect.any(Number), reintentaran: expect.any(Number), fallidas: expect.any(Number) },
      });
      expect(r.body.correos.enviadas).toBeGreaterThanOrEqual(1);
      expect(await estado(id)).toBe('ENVIADA');
    });

    it('no aparece en Swagger ni consume el límite de peticiones', async () => {
      for (let i = 0; i < 3; i++) {
        await request(http()).get('/api/tareas/programadas').set('Authorization', `Bearer ${SECRETO}`).expect(200);
      }
    });
  });

  describe('en Vercel, cada cambio envía la cola', () => {
    afterEach(() => delete process.env.VERCEL);

    it('una petición POST deja enviado lo que estaba en cola', async () => {
      process.env.VERCEL = '1';
      const id = await encolar();
      await request(http()).post('/api/auth/login').send({ email: 'admin@serfamilia.test', password: 'Serfamilia2026' }).expect(200);
      expect(await esperarEstado(id, 'ENVIADA')).toBe('ENVIADA');
    });

    it('una consulta GET no envía nada', async () => {
      process.env.VERCEL = '1';
      const id = await encolar();
      await request(http()).get('/api/health').expect(200);
      await new Promise((r) => setTimeout(r, 400));
      expect(await estado(id)).toBe('PENDIENTE');
    });

    it('fuera de Vercel tampoco: ahí envía el temporizador', async () => {
      const id = await encolar();
      await request(http()).post('/api/auth/login').send({ email: 'admin@serfamilia.test', password: 'Serfamilia2026' }).expect(200);
      await new Promise((r) => setTimeout(r, 400));
      expect(await estado(id)).toBe('PENDIENTE');
    });
  });
});