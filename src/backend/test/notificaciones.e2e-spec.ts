import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { ProblemDetailsFilter } from '../src/common/filters/problem-details.filter';
import { MailService, type MailMessage } from '../src/infrastructure/mail/mail.service';
import { StorageAdapter } from '../src/infrastructure/storage/storage.adapter';
import { ProcesoRetrasosService } from '../src/modules/marco-logico/services/proceso-retrasos.service';
import { hoyIso } from '../src/modules/marco-logico/utils/estado-efectivo';
import { ColaCorreoService } from '../src/modules/notificaciones/cola-correo.service';
import { borrarProyectosDePrueba } from './helpers/limpieza';
import { objetivoDe } from './helpers/objetivo';

class AlmacenamientoNulo extends StorageAdapter {
  async upload() {}
  async presignedDownloadUrl(key: string) {
    return `http://almacen.test/${key}`;
  }
  async remove() {}
  async ping() {}
}

/** Servidor de correo de mentira: guarda lo enviado o falla mientras `caido` esté activo. */
class CorreoFalso {
  enviados: MailMessage[] = [];
  caido = false;
  async send(m: MailMessage) {
    if (this.caido) throw new Error('connect ECONNREFUSED 127.0.0.1:1025');
    this.enviados.push(m);
  }
  async verify() {}
}

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);

interface Fila { id: string; evento: string; estado: string; intentos: number; destinatario_id: string; datos: Record<string, unknown>; ultimo_error: string | null; espera_seg: number }

/**
 * SGP-85: avisos por correo. Cada cambio de estado relevante deja su notificación en la cola (trigger, misma
 * transacción) y la cola la envía por SMTP; si el servidor de correo falla se reintenta sin perderla (CP-35).
 */
describe('Notificaciones por correo (e2e, SGP-85)', () => {
  let app: INestApplication;
  let ds: DataSource;
  let cola: ColaCorreoService;
  const correo = new CorreoFalso();
  const tokens = { admin: '', lucia: '', supervisor: '' };
  const ids = { proyecto: '', r1: '', iov: '', actividad: '', lucia: '', avance: '' };
  const emails = { lucia: 'tecnico@serfamilia.test' };
  const codigo = `NO-${Date.now()}`.slice(0, 26);
  const http = () => app.getHttpServer();
  const bearer = (r: keyof typeof tokens) => ({ Authorization: `Bearer ${tokens[r]}` });
  const base = () => `/api/proyectos/${ids.proyecto}`;
  const login = async (email: string) =>
    (await request(http()).post('/api/auth/login').send({ email, password: 'Serfamilia2026' }).expect(200)).body.accessToken as string;
  const filas = (): Promise<Fila[]> =>
    ds.query(
      `SELECT id, evento, estado, intentos, destinatario_id, datos, ultimo_error,
              EXTRACT(EPOCH FROM proximo_intento - now())::int AS espera_seg
         FROM notificaciones WHERE proyecto_id = $1 ORDER BY created_at, evento`,
      [ids.proyecto],
    );
  const deEvento = async (evento: string) => (await filas()).filter((f) => f.evento === evento);
  /** Procesa la cola hasta que no quede nada vencido. */
  const vaciarCola = async () => {
    for (let i = 0; i < 50; i++) {
      const r = await cola.procesar();
      if (r.enviadas + r.reintentaran + r.fallidas === 0) return;
    }
  };
  const nuestros = () => correo.enviados.filter((m) => m.subject.includes(codigo));
  let admins: string[] = [];

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(StorageAdapter).useValue(new AlmacenamientoNulo())
      .overrideProvider(MailService).useValue(correo)
      .compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    app.useGlobalFilters(new ProblemDetailsFilter());
    await app.init();
    ds = app.get(DataSource);
    cola = app.get(ColaCorreoService);

    tokens.admin = await login('admin@serfamilia.test');
    tokens.lucia = await login(emails.lucia);
    tokens.supervisor = await login('supervisor@serfamilia.test');
    ids.lucia = (await ds.query(`SELECT id FROM usuarios WHERE email = $1`, [emails.lucia]))[0].id;
    admins = (await ds.query(`SELECT id FROM usuarios WHERE rol = 'ADMINISTRADOR' AND activo AND deleted_at IS NULL`)).map((u: { id: string }) => u.id);

    const admin = (metodo: 'post' | 'patch', ruta: string, cuerpo: object) => request(http())[metodo](`/api${ruta}`).set(bearer('admin')).send(cuerpo);
    ids.proyecto = (await admin('post', '/proyectos', { codigo, nombre: 'Proyecto con avisos', fechaInicio: '2026-01-05', fechaFin: '2027-06-30' }).expect(201)).body.id;
    await admin('patch', `/proyectos/${ids.proyecto}/estado`, { estado: 'EN_EJECUCION' }).expect(200);
    await admin('post', `/proyectos/${ids.proyecto}/equipo`, { usuarioId: ids.lucia }).expect(201);
    ids.r1 = (await admin('post', `/proyectos/${ids.proyecto}/resultados`, { codigo: 'R.1', descripcion: 'Familias con huerto', objetivoEspecificoId: await objetivoDe(ds, ids.proyecto) }).expect(201)).body.id;
    ids.iov = (await admin('post', `/proyectos/${ids.proyecto}/resultados/${ids.r1}/indicadores`, {
      codigo: 'I.O.V. 1.1', descripcion: 'Huertos instalados', unidad: 'huertos', meta: 100, fuenteVerificacion: 'Acta', responsableId: ids.lucia,
    }).expect(201)).body.id;
    // Vence en marzo: el proceso diario la marcará como retrasada
    ids.actividad = (await admin('post', `/proyectos/${ids.proyecto}/resultados/${ids.r1}/actividades`, {
      codigo: 'A.1.1', nombre: 'Talleres de huertos', tipoCronograma: 'CONTINUO', fechaInicio: '2026-02-01', fechaFin: '2026-03-01', responsableId: ids.lucia,
    }).expect(201)).body.id;
  });

  afterAll(async () => {
    await borrarProyectosDePrueba(ds, 'NO-');
    await app.close();
  });

  describe('eventos que encolan un correo', () => {
    it('un borrador no avisa a nadie', async () => {
      ids.avance = (await request(http()).post(`${base()}/avances`).set(bearer('lucia')).send({ iovId: ids.iov, valorReportado: 40, fechaCorte: hoyIso() }).expect(201)).body.id;
      await request(http()).post(`${base()}/avances/${ids.avance}/evidencias`).set(bearer('lucia')).attach('archivo', PNG, 'acta.png').expect(201);
      expect(await filas()).toHaveLength(0);
    });

    it('avance enviado → un correo para cada administrador activo', async () => {
      await request(http()).post(`${base()}/avances/${ids.avance}/enviar`).set(bearer('lucia')).expect(200);
      const f = await deEvento('AVANCE_ENVIADO');
      expect(f.map((x) => x.destinatario_id).sort()).toEqual([...admins].sort());
      expect(f.every((x) => x.estado === 'PENDIENTE' && x.intentos === 0)).toBe(true);
    });

    it('avance observado → a la técnica que lo registró, con la observación', async () => {
      await request(http()).patch(`${base()}/avances/${ids.avance}/observar`).set(bearer('admin')).send({ observacion: 'Falta la firma del acta' }).expect(200);
      const [f] = await deEvento('AVANCE_OBSERVADO');
      expect(f.destinatario_id).toBe(ids.lucia);
      expect(f.datos).toEqual({ observacion: 'Falta la firma del acta' });
    });

    it('avance reenviado y aprobado → otro aviso al administrador y el resultado a la técnica', async () => {
      await request(http()).post(`${base()}/avances/${ids.avance}/enviar`).set(bearer('lucia')).expect(200);
      await request(http()).patch(`${base()}/avances/${ids.avance}/aprobar`).set(bearer('admin')).expect(200);
      expect(await deEvento('AVANCE_ENVIADO')).toHaveLength(admins.length * 2);
      const [f] = await deEvento('AVANCE_APROBADO');
      expect(f.destinatario_id).toBe(ids.lucia);
    });

    it('tramo que pasa a Habilitado → a los administradores', async () => {
      await request(http()).patch(`${base()}/presupuesto`).set(bearer('admin')).send({ monto: '500000', moneda: 'BOB' }).expect(200);
      // Un tramo sin condiciones se habilita en el acto
      await request(http()).post(`${base()}/tramos`).set(bearer('admin')).send({ monto: '200000', descripcion: 'Anticipo' }).expect(201);
      // Uno con una condición aún no cumplida queda pendiente: no avisa
      await request(http()).post(`${base()}/tramos`).set(bearer('admin'))
        .send({ monto: '100000', condiciones: [{ tipo: 'PROYECTO', umbralPct: 90 }] }).expect(201);
      expect(await deEvento('TRAMO_HABILITADO')).toHaveLength(admins.length);
    });
  });

  describe('envío y reintentos', () => {
    it('CP-35: con el servidor de correo caído no se pierde nada: queda pendiente y se reintenta en 1 minuto', async () => {
      correo.caido = true;
      await vaciarCola();
      const f = await filas();
      expect(f.length).toBeGreaterThan(0);
      for (const x of f) {
        expect(x).toEqual(expect.objectContaining({ estado: 'PENDIENTE', intentos: 1, ultimo_error: expect.stringContaining('ECONNREFUSED') }));
        expect(x.espera_seg).toBeGreaterThan(50);
        expect(x.espera_seg).toBeLessThanOrEqual(60);
      }
      expect(nuestros()).toHaveLength(0);
    });

    it('cuando vuelve el servidor, el reintento los envía todos', async () => {
      correo.caido = false;
      await ds.query(`UPDATE notificaciones SET proximo_intento = now() WHERE proyecto_id = $1`, [ids.proyecto]);
      await vaciarCola();
      const f = await filas();
      expect(f.every((x) => x.estado === 'ENVIADA' && x.intentos === 2 && x.ultimo_error === null)).toBe(true);
      expect(nuestros()).toHaveLength(f.length);

      const observado = nuestros().find((m) => m.subject.startsWith('Tu avance tiene observaciones'))!;
      expect(observado.to).toBe(emails.lucia);
      expect(observado.text).toContain('Falta la firma del acta');
      expect(nuestros().find((m) => m.subject.startsWith('Tramo 1 habilitado'))!.text).toContain('Bs 200.000,00');
    });

    it('un correo ya enviado no se vuelve a mandar', async () => {
      const antes = nuestros().length;
      await vaciarCola();
      expect(nuestros()).toHaveLength(antes);
    });

    it('actividad que pasa a Retrasada (proceso diario) → a su responsable', async () => {
      await app.get(ProcesoRetrasosService).ejecutar();
      const [f] = await deEvento('ACTIVIDAD_RETRASADA');
      expect(f.destinatario_id).toBe(ids.lucia);
      // Volver a correr el proceso no duplica el aviso: ya estaba retrasada
      await app.get(ProcesoRetrasosService).ejecutar();
      expect(await deEvento('ACTIVIDAD_RETRASADA')).toHaveLength(1);
    });

    it('tras el quinto fallo queda FALLIDA; el administrador la ve y la reintenta', async () => {
      const [f] = await deEvento('ACTIVIDAD_RETRASADA');
      correo.caido = true;
      for (let i = 1; i <= 5; i++) {
        await ds.query(`UPDATE notificaciones SET proximo_intento = now() WHERE id = $1`, [f.id]);
        await vaciarCola();
      }
      const [fallida] = await deEvento('ACTIVIDAD_RETRASADA');
      expect(fallida).toEqual(expect.objectContaining({ estado: 'FALLIDA', intentos: 5 }));

      const lista = (await request(http()).get('/api/notificaciones?estado=FALLIDA').set(bearer('admin')).expect(200)).body;
      expect(lista.resumen.FALLIDA).toBeGreaterThanOrEqual(1);
      expect(lista.items.map((x: { id: string }) => x.id)).toContain(f.id);
      expect(lista.items.find((x: { id: string }) => x.id === f.id)).toEqual(expect.objectContaining({
        evento: 'ACTIVIDAD_RETRASADA', destinatario: expect.objectContaining({ email: emails.lucia }), proyecto: expect.objectContaining({ codigo }),
      }));

      correo.caido = false;
      await request(http()).post(`/api/notificaciones/${f.id}/reintentar`).set(bearer('admin')).expect(204);
      await request(http()).post('/api/notificaciones/procesar').set(bearer('admin')).expect(200);
      await vaciarCola();
      const [enviada] = await deEvento('ACTIVIDAD_RETRASADA');
      expect(enviada.estado).toBe('ENVIADA');
      expect(nuestros().find((m) => m.subject.startsWith('Actividad retrasada · A.1.1'))!.to).toBe(emails.lucia);

      const r = await request(http()).post(`/api/notificaciones/${f.id}/reintentar`).set(bearer('admin')).expect(422);
      expect(r.body.detail).toContain('ya fue enviado');
    });
  });

  it('solo el Administrador ve y maneja la cola', async () => {
    await request(http()).get('/api/notificaciones').set(bearer('lucia')).expect(403);
    await request(http()).get('/api/notificaciones').set(bearer('supervisor')).expect(403);
    await request(http()).post('/api/notificaciones/procesar').set(bearer('lucia')).expect(403);
    await request(http()).get('/api/notificaciones?estado=OTRO').set(bearer('admin')).expect(400);
    await request(http()).post('/api/notificaciones/00000000-0000-4000-8000-000000000000/reintentar').set(bearer('admin')).expect(404);
  });
});