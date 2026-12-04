import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { ProblemDetailsFilter } from '../src/common/filters/problem-details.filter';
import { StorageAdapter } from '../src/infrastructure/storage/storage.adapter';
import { hoyIso } from '../src/modules/marco-logico/utils/estado-efectivo';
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

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);

interface Tramo { id: string; numero: number; monto: string; porcentaje: number; estado: string; habilitadoAt: string | null; condiciones: Array<{ codigo: string; actualPct: number; cumplida: boolean }> }

/**
 * SGP-84: tramos de desembolso. Proyecto con presupuesto de Bs 500.000 y un resultado R.1 con un
 * indicador A (meta 100): el cumplimiento de A es el de R.1.
 */
describe('Tramos de desembolso (e2e, SGP-84)', () => {
  let app: INestApplication;
  let ds: DataSource;
  const tokens = { admin: '', supervisor: '', ajeno: '', lucia: '' };
  const ids = { proyecto: '', r1: '', a: '', lucia: '', supervisor: '' };
  const codigo = `TR-${Date.now()}`.slice(0, 26);
  const hoy = hoyIso();
  const http = () => app.getHttpServer();
  const bearer = (r: keyof typeof tokens) => ({ Authorization: `Bearer ${tokens[r]}` });
  const base = () => `/api/proyectos/${ids.proyecto}`;
  const login = async (email: string) =>
    (await request(http()).post('/api/auth/login').send({ email, password: 'Serfamilia2026' }).expect(200)).body.accessToken as string;
  const tramos = async () => (await request(http()).get(`${base()}/tramos`).set(bearer('admin')).expect(200)).body as { presupuesto: string; asignado: string; sinAsignar: string; tramos: Tramo[] };
  const crear = (cuerpo: object, quien: keyof typeof tokens = 'admin') => request(http()).post(`${base()}/tramos`).set(bearer(quien)).send(cuerpo);
  /** La técnica reporta `valor` en el indicador A y el Administrador lo aprueba. */
  const aprobarAvance = async (valor: number) => {
    const id = (await request(http()).post(`${base()}/avances`).set(bearer('lucia')).send({ iovId: ids.a, valorReportado: valor, fechaCorte: hoy }).expect(201)).body.id as string;
    await request(http()).post(`${base()}/avances/${id}/evidencias`).set(bearer('lucia')).attach('archivo', PNG, 'acta.png').expect(201);
    await request(http()).post(`${base()}/avances/${id}/enviar`).set(bearer('lucia')).expect(200);
    await request(http()).patch(`${base()}/avances/${id}/aprobar`).set(bearer('admin')).expect(200);
  };

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(StorageAdapter).useValue(new AlmacenamientoNulo()).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    app.useGlobalFilters(new ProblemDetailsFilter());
    await app.init();
    ds = app.get(DataSource);

    tokens.admin = await login('admin@serfamilia.test');
    tokens.supervisor = await login('supervisor@serfamilia.test');
    tokens.ajeno = await login('gabriela.choque@serfamilia.test');
    tokens.lucia = await login('tecnico@serfamilia.test');
    ids.lucia = (await ds.query(`SELECT id FROM usuarios WHERE email = 'tecnico@serfamilia.test'`))[0].id;
    ids.supervisor = (await ds.query(`SELECT id FROM usuarios WHERE email = 'supervisor@serfamilia.test'`))[0].id;

    const admin = (metodo: 'post' | 'patch', ruta: string, cuerpo: object) => request(http())[metodo](`/api${ruta}`).set(bearer('admin')).send(cuerpo);
    ids.proyecto = (await admin('post', '/proyectos', { codigo, nombre: 'Proyecto con tramos', fechaInicio: '2026-01-05', fechaFin: '2027-06-30' }).expect(201)).body.id;
    await admin('patch', `/proyectos/${ids.proyecto}/estado`, { estado: 'EN_EJECUCION' }).expect(200);
    await admin('post', `/proyectos/${ids.proyecto}/equipo`, { usuarioId: ids.lucia }).expect(201);
    await admin('post', `/proyectos/${ids.proyecto}/supervisores`, { usuarioId: ids.supervisor }).expect(201);
    ids.r1 = (await admin('post', `/proyectos/${ids.proyecto}/resultados`, { codigo: 'R.1', descripcion: 'Familias con huerto', objetivoEspecificoId: await objetivoDe(ds, ids.proyecto) }).expect(201)).body.id;
    ids.a = (await admin('post', `/proyectos/${ids.proyecto}/resultados/${ids.r1}/indicadores`, {
      codigo: 'I.O.V. 1.1', descripcion: 'Huertos instalados', unidad: 'huertos', meta: 100, fuenteVerificacion: 'Acta', responsableId: ids.lucia,
    }).expect(201)).body.id;
  });

  afterAll(async () => {
    await borrarProyectosDePrueba(ds, 'TR-');
    await app.close();
  });

  it('sin presupuesto no se definen tramos', async () => {
    const r = await crear({ monto: '1000' }).expect(422);
    expect(r.body.detail).toContain('presupuesto');
    await request(http()).patch(`${base()}/presupuesto`).set(bearer('admin')).send({ monto: '500000', moneda: 'BOB' }).expect(200);
  });

  it('un tramo sin condiciones (el anticipo) se habilita en el acto', async () => {
    const t = (await crear({ monto: '200000', descripcion: 'Anticipo', fechaPrevista: '2026-02-01' }).expect(201)).body as Tramo;
    expect(t).toEqual(expect.objectContaining({ numero: 1, monto: '200000.00', porcentaje: 40, estado: 'HABILITADO' }));
    expect(t.habilitadoAt).toBeTruthy();
  });

  it('CP-29: el tramo 2 (30 % del presupuesto) condicionado a R.1 ≥ 50 % se crea Pendiente', async () => {
    const t = (await crear({ monto: 150000, condiciones: [{ tipo: 'RESULTADO', resultadoId: ids.r1, umbralPct: 50 }] }).expect(201)).body as Tramo;
    expect(t).toEqual(expect.objectContaining({ numero: 2, monto: '150000.00', porcentaje: 30, estado: 'PENDIENTE', habilitadoAt: null }));
    expect(t.condiciones[0]).toEqual(expect.objectContaining({ codigo: 'R.1', actualPct: 0, cumplida: false }));
  });

  it('los tramos no pueden pasar del presupuesto', async () => {
    const r = await crear({ monto: '150000.01' }).expect(422);
    expect(r.body.detail).toContain('quedan Bs 150.000,00 sin asignar');
    const l = await tramos();
    expect(l).toEqual(expect.objectContaining({ presupuesto: '500000.00', asignado: '350000.00', sinAsignar: '150000.00' }));
  });

  it('en orden: el tramo 3, aunque ya cumpla su condición, espera al 2', async () => {
    const t = (await crear({ monto: '100000', condiciones: [{ tipo: 'PROYECTO', umbralPct: 1 }, { tipo: 'IOV', iovId: ids.a, umbralPct: 10 }] }).expect(201)).body as Tramo;
    expect(t.numero).toBe(3);
    expect(t.estado).toBe('PENDIENTE');
  });

  it('CP-30: un avance aprobado que lleva R.1 de 45 % a 55 % habilita el tramo 2, y detrás el 3', async () => {
    await aprobarAvance(45);
    let l = await tramos();
    expect(l.tramos.map((t) => t.estado)).toEqual(['HABILITADO', 'PENDIENTE', 'PENDIENTE']);
    expect(l.tramos[1].condiciones[0]).toEqual(expect.objectContaining({ actualPct: 45, cumplida: false }));

    await aprobarAvance(10);
    l = await tramos();
    expect(l.tramos.map((t) => t.estado)).toEqual(['HABILITADO', 'HABILITADO', 'HABILITADO']);
    expect(l.tramos[1].condiciones[0]).toEqual(expect.objectContaining({ actualPct: 55, cumplida: true }));
    expect(l.tramos[1].habilitadoAt).toBeTruthy();
  });

  it('un tramo habilitado ya no se modifica ni se elimina', async () => {
    const [primero] = (await tramos()).tramos;
    await request(http()).patch(`${base()}/tramos/${primero.id}`).set(bearer('admin')).send({ monto: '1000' }).expect(422);
    await request(http()).delete(`${base()}/tramos/${primero.id}`).set(bearer('admin')).expect(422);
  });

  it('un tramo pendiente se edita y se elimina; al quitar el que bloquea, el siguiente se habilita', async () => {
    const t4 = (await crear({ monto: '20000', condiciones: [{ tipo: 'IOV', iovId: ids.a, umbralPct: 90 }] }).expect(201)).body as Tramo;
    const t5 = (await crear({ monto: '10000', condiciones: [{ tipo: 'IOV', iovId: ids.a, umbralPct: 20 }] }).expect(201)).body as Tramo;
    expect([t4.estado, t5.estado]).toEqual(['PENDIENTE', 'PENDIENTE']);

    const editado = (await request(http()).patch(`${base()}/tramos/${t4.id}`).set(bearer('admin')).send({ monto: '25000', descripcion: 'Cierre' }).expect(200)).body as Tramo;
    expect(editado).toEqual(expect.objectContaining({ monto: '25000.00', estado: 'PENDIENTE' }));

    await request(http()).delete(`${base()}/tramos/${t4.id}`).set(bearer('admin')).expect(204);
    const l = await tramos();
    expect(l.tramos.find((t) => t.id === t5.id)?.estado).toBe('HABILITADO');
  });

  it('cambiar las condiciones de un pendiente puede habilitarlo', async () => {
    const t = (await crear({ monto: '5000', condiciones: [{ tipo: 'IOV', iovId: ids.a, umbralPct: 99 }] }).expect(201)).body as Tramo;
    const r = (await request(http()).patch(`${base()}/tramos/${t.id}`).set(bearer('admin')).send({ condiciones: [{ tipo: 'IOV', iovId: ids.a, umbralPct: 50 }] }).expect(200)).body as Tramo;
    expect(r.estado).toBe('HABILITADO');
  });

  describe('Validaciones', () => {
    it('cada condición, coherente con su tipo y de este proyecto', async () => {
      await crear({ monto: '100', condiciones: [{ tipo: 'IOV', umbralPct: 50 }] }).expect(422);
      await crear({ monto: '100', condiciones: [{ tipo: 'PROYECTO', resultadoId: ids.r1, umbralPct: 50 }] }).expect(422);
      await crear({ monto: '100', condiciones: [{ tipo: 'RESULTADO', resultadoId: ids.r1, umbralPct: 50 }, { tipo: 'RESULTADO', resultadoId: ids.r1, umbralPct: 60 }] }).expect(422);
      await crear({ monto: '100', condiciones: [{ tipo: 'RESULTADO', resultadoId: ids.r1, umbralPct: 0 }] }).expect(400);
      await crear({ monto: '100', condiciones: [{ tipo: 'RESULTADO', resultadoId: ids.r1, umbralPct: 120 }] }).expect(400);
      const [{ id: ajeno }] = await ds.query(`SELECT i.id FROM iov i JOIN resultados r ON r.id = i.resultado_id WHERE r.proyecto_id <> $1 LIMIT 1`, [ids.proyecto]);
      await crear({ monto: '100', condiciones: [{ tipo: 'IOV', iovId: ajeno, umbralPct: 50 }] }).expect(404);
    });

    it('monto válido y fecha dentro del proyecto', async () => {
      await crear({ monto: '-5' }).expect(400);
      await crear({ monto: '0' }).expect(400);
      await crear({ monto: '10.555' }).expect(400);
      await crear({ monto: '100', fechaPrevista: '2030-01-01' }).expect(422);
    });

    it('el presupuesto no puede bajar de lo asignado en tramos', async () => {
      const l = await tramos();
      const r = await request(http()).patch(`${base()}/presupuesto`).set(bearer('admin')).send({ monto: '100000', moneda: 'BOB' }).expect(422);
      expect(r.body.detail).toContain('asignado en tramos');
      await request(http()).patch(`${base()}/presupuesto`).set(bearer('admin')).send({ monto: l.asignado, moneda: 'BOB' }).expect(200);
      await request(http()).patch(`${base()}/presupuesto`).set(bearer('admin')).send({ monto: '500000', moneda: 'BOB' }).expect(200);
    });
  });

  describe('Permisos', () => {
    it('el Supervisor del proyecto consulta, pero no define tramos', async () => {
      await request(http()).get(`${base()}/tramos`).set(bearer('supervisor')).expect(200);
      await crear({ monto: '100' }, 'supervisor').expect(403);
    });

    it('la técnica y un supervisor ajeno reciben 403', async () => {
      await request(http()).get(`${base()}/tramos`).set(bearer('lucia')).expect(403);
      await crear({ monto: '100' }, 'lucia').expect(403);
      await request(http()).get(`${base()}/tramos`).set(bearer('ajeno')).expect(403);
    });
  });

  it('la base impide saltarse el orden y tocar un tramo habilitado aunque se escriba directo', async () => {
    const t = (await crear({ monto: '1000', condiciones: [{ tipo: 'IOV', iovId: ids.a, umbralPct: 100 }] }).expect(201)).body as Tramo;
    const u = (await crear({ monto: '1000', condiciones: [{ tipo: 'IOV', iovId: ids.a, umbralPct: 100 }] }).expect(201)).body as Tramo;
    await expect(ds.query(`UPDATE tramos SET estado = 'HABILITADO' WHERE id = $1`, [u.id])).rejects.toThrow(`el tramo ${t.numero} sigue pendiente`);
    const [primero] = (await tramos()).tramos;
    await expect(ds.query(`UPDATE tramos SET monto = 1 WHERE id = $1`, [primero.id])).rejects.toThrow('ya no se modifica');
    await expect(ds.query(`DELETE FROM tramo_condiciones WHERE tramo_id = (SELECT id FROM tramos WHERE proyecto_id = $1 AND numero = 2)`, [ids.proyecto])).rejects.toThrow('ya no se modifican');
  });

  it('la habilitación queda en la bitácora', async () => {
    const [, segundo] = (await tramos()).tramos;
    const filas = await ds.query(`SELECT accion, valor_nuevo FROM audit_log WHERE entidad = 'tramos' AND entidad_id = $1 ORDER BY id`, [segundo.id]);
    expect(filas.some((f: { accion: string; valor_nuevo: { estado?: string } }) => f.accion === 'ACTUALIZAR' && f.valor_nuevo?.estado === 'HABILITADO')).toBe(true);
  });
});