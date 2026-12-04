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

/** Almacenamiento en memoria: deja ver qué archivos se guardaron y cuáles se borraron. */
class AlmacenamientoEnMemoria extends StorageAdapter {
  readonly objetos = new Map<string, Buffer>();
  async upload(key: string, body: Buffer) {
    this.objetos.set(key, body);
  }
  async presignedDownloadUrl(key: string) {
    return `http://almacen.test/${key}`;
  }
  async remove(key: string) {
    this.objetos.delete(key);
  }
  async ping() {}
}

const PDF = Buffer.from('%PDF-1.7\ncomprobante\n');
const EXE = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03]);

interface Finanzas {
  presupuesto: string;
  desembolsado: string;
  gastado: string;
  saldo: string;
  ejecucionPct: number;
  desembolsadoPct: number;
  porActividad: Array<{ actividad: { codigo: string }; gastado: string; porcentaje: number }>;
  desembolsos: Array<{ id: string; tramo: { numero: number }; monto: string; fecha: string; comprobante: { id: string; nombreOriginal: string } | null }>;
  gastos: Array<{ id: string; actividad: { codigo: string }; monto: string; concepto: string; comprobante: { id: string } | null }>;
}

/** SGP-117: presupuesto Bs 500.000; tramo 1 (Bs 200.000, sin condiciones) habilitado; tramo 2 (Bs 150.000) pendiente. */
describe('Desembolsos y gastos (e2e, SGP-117)', () => {
  let app: INestApplication;
  let ds: DataSource;
  const almacen = new AlmacenamientoEnMemoria();
  const tokens = { admin: '', supervisor: '', ajeno: '', lucia: '' };
  const ids = { proyecto: '', r1: '', a11: '', a12: '', tramo1: '', tramo2: '', lucia: '', supervisor: '' };
  const codigo = `FI-${Date.now()}`.slice(0, 26);
  const hoy = hoyIso();
  const http = () => app.getHttpServer();
  const bearer = (r: keyof typeof tokens) => ({ Authorization: `Bearer ${tokens[r]}` });
  const base = () => `/api/proyectos/${ids.proyecto}`;
  const login = async (email: string) =>
    (await request(http()).post('/api/auth/login').send({ email, password: 'Serfamilia2026' }).expect(200)).body.accessToken as string;
  const finanzas = async () => (await request(http()).get(`${base()}/finanzas`).set(bearer('admin')).expect(200)).body as Finanzas;
  const desembolsar = (tramoId: string, campos: Record<string, string>, archivo: Buffer | null = PDF, quien: keyof typeof tokens = 'admin') => {
    let r = request(http()).post(`${base()}/tramos/${tramoId}/desembolso`).set(bearer(quien));
    for (const [k, v] of Object.entries(campos)) r = r.field(k, v);
    return archivo ? r.attach('archivo', archivo, 'deposito.pdf') : r;
  };
  const gastar = (campos: Record<string, string>, archivo: Buffer | null = PDF, quien: keyof typeof tokens = 'admin') => {
    let r = request(http()).post(`${base()}/gastos`).set(bearer(quien));
    for (const [k, v] of Object.entries(campos)) r = r.field(k, v);
    return archivo ? r.attach('archivo', archivo, 'factura.pdf') : r;
  };

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(StorageAdapter).useValue(almacen).compile();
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
    ids.proyecto = (await admin('post', '/proyectos', { codigo, nombre: 'Proyecto con finanzas', fechaInicio: '2026-01-05', fechaFin: '2027-06-30' }).expect(201)).body.id;
    await admin('patch', `/proyectos/${ids.proyecto}/estado`, { estado: 'EN_EJECUCION' }).expect(200);
    await admin('post', `/proyectos/${ids.proyecto}/equipo`, { usuarioId: ids.lucia }).expect(201);
    await admin('post', `/proyectos/${ids.proyecto}/supervisores`, { usuarioId: ids.supervisor }).expect(201);
    await admin('patch', `/proyectos/${ids.proyecto}/presupuesto`, { monto: '500000', moneda: 'BOB' }).expect(200);
    ids.r1 = (await admin('post', `/proyectos/${ids.proyecto}/resultados`, { codigo: 'R.1', descripcion: 'Familias con huerto', objetivoEspecificoId: await objetivoDe(ds, ids.proyecto) }).expect(201)).body.id;
    const actividad = async (cod: string) =>
      (await admin('post', `/proyectos/${ids.proyecto}/resultados/${ids.r1}/actividades`, {
        codigo: cod, nombre: `Actividad ${cod}`, tipoCronograma: 'CONTINUO', fechaInicio: '2026-02-01', fechaFin: '2027-05-31', responsableId: ids.lucia,
      }).expect(201)).body.id as string;
    ids.a11 = await actividad('A.1.1');
    ids.a12 = await actividad('A.1.2');
    ids.tramo1 = (await admin('post', `/proyectos/${ids.proyecto}/tramos`, { monto: '200000', descripcion: 'Anticipo' }).expect(201)).body.id;
    ids.tramo2 = (await admin('post', `/proyectos/${ids.proyecto}/tramos`, { monto: '150000', condiciones: [{ tipo: 'PROYECTO', umbralPct: 90 }] }).expect(201)).body.id;
  });

  afterAll(async () => {
    await borrarProyectosDePrueba(ds, 'FI-');
    await app.close();
  });

  it('al inicio: nada desembolsado, nada gastado, saldo 0', async () => {
    expect(await finanzas()).toEqual(expect.objectContaining({ presupuesto: '500000.00', desembolsado: '0.00', gastado: '0.00', saldo: '0.00', ejecucionPct: 0 }));
  });

  it('CP-16: sin desembolsos no se puede gastar', async () => {
    const r = await gastar({ actividadId: ids.a11, monto: '100', fecha: hoy, concepto: 'Semillas' }).expect(422);
    expect(r.body.detail).toContain('supera el saldo desembolsado disponible (Bs 0,00)');
  });

  describe('Desembolsos (CP-31)', () => {
    it('sobre un tramo Pendiente se rechaza y el archivo no queda guardado', async () => {
      const antes = almacen.objetos.size;
      const r = await desembolsar(ids.tramo2, { fecha: hoy }).expect(422);
      expect(r.body.detail).toContain('pendiente');
      expect(almacen.objetos.size).toBe(antes);
    });

    it('sin comprobante, con un archivo no admitido o por más que el tramo, se rechaza', async () => {
      await desembolsar(ids.tramo1, { fecha: hoy }, null).expect(422);
      await desembolsar(ids.tramo1, { fecha: hoy }, EXE).expect(422);
      const r = await desembolsar(ids.tramo1, { fecha: hoy, monto: '200000.01' }).expect(422);
      expect(r.body.detail).toContain('no puede superar el monto del tramo');
      await desembolsar(ids.tramo1, { fecha: '2030-01-01' }).expect(422);
      await desembolsar(ids.tramo1, { fecha: '2025-12-31' }).expect(422);
    });

    it('sobre un tramo Habilitado se registra con fecha, monto y comprobante; el tramo pasa a Desembolsado y sube el saldo', async () => {
      const f = (await desembolsar(ids.tramo1, { fecha: hoy }).expect(201)).body as Finanzas;
      expect(f).toEqual(expect.objectContaining({ desembolsado: '200000.00', saldo: '200000.00', desembolsadoPct: 40 }));
      expect(f.desembolsos[0]).toEqual(expect.objectContaining({ monto: '200000.00', fecha: hoy, tramo: expect.objectContaining({ numero: 1 }) }));
      expect(f.desembolsos[0].comprobante?.nombreOriginal).toBe('deposito.pdf');

      const tramos = (await request(http()).get(`${base()}/tramos`).set(bearer('admin')).expect(200)).body;
      expect(tramos.tramos[0].estado).toBe('DESEMBOLSADO');
      expect(tramos.tramos[0].desembolsadoAt).toBeTruthy();

      const enlace = (await request(http()).get(`${base()}/comprobantes/${f.desembolsos[0].comprobante!.id}/descarga`).set(bearer('supervisor')).expect(200)).body;
      expect(enlace.url).toContain('almacen.test/finanzas/');
    });

    it('un tramo ya desembolsado no se desembolsa dos veces', async () => {
      const r = await desembolsar(ids.tramo1, { fecha: hoy }).expect(422);
      expect(r.body.detail).toContain('ya tiene registrado su desembolso');
    });
  });

  describe('Gastos', () => {
    it('un gasto con monto, fecha, concepto y comprobante actualiza el % de ejecución presupuestaria', async () => {
      const f = (await gastar({ actividadId: ids.a11, monto: '3500', fecha: hoy, concepto: 'Semillas de cacao' }).expect(201)).body as Finanzas;
      expect(f).toEqual(expect.objectContaining({ gastado: '3500.00', saldo: '196500.00', ejecucionPct: 0.7 }));
      expect(f.gastos[0]).toEqual(expect.objectContaining({ monto: '3500.00', concepto: 'Semillas de cacao', actividad: expect.objectContaining({ codigo: 'A.1.1' }) }));
      expect(f.gastos[0].comprobante).toBeTruthy();

      const g = (await gastar({ actividadId: ids.a12, monto: '1500.50', fecha: hoy, concepto: 'Herramientas' }).expect(201)).body as Finanzas;
      expect(g.porActividad.map((a) => [a.actividad.codigo, a.gastado])).toEqual([['A.1.1', '3500.00'], ['A.1.2', '1500.50']]);
      expect(g.saldo).toBe('194999.50');
    });

    it('CP-16: un gasto que supera el saldo desembolsado se rechaza', async () => {
      const r = await gastar({ actividadId: ids.a11, monto: '194999.51', fecha: hoy, concepto: 'Compra grande' }).expect(422);
      expect(r.body.detail).toContain('supera el saldo desembolsado disponible (Bs 194.999,50)');
      // exactamente el saldo sí entra
      const f = (await gastar({ actividadId: ids.a11, monto: '194999.50', fecha: hoy, concepto: 'Todo el saldo' }).expect(201)).body as Finanzas;
      expect(f.saldo).toBe('0.00');
    });

    it('un gasto registrado por error se elimina con su comprobante y el saldo vuelve', async () => {
      const f = await finanzas();
      const ultimo = f.gastos.find((g) => g.concepto === 'Todo el saldo')!;
      const [{ storage_key }] = await ds.query(`SELECT storage_key FROM documentos_soporte WHERE gasto_id = $1`, [ultimo.id]);
      const r = (await request(http()).delete(`${base()}/gastos/${ultimo.id}`).set(bearer('admin')).expect(200)).body as Finanzas;
      expect(r.saldo).toBe('194999.50');
      expect(almacen.objetos.has(storage_key)).toBe(false);
      const bitacora = await ds.query(`SELECT accion FROM audit_log WHERE entidad = 'gastos' AND entidad_id = $1`, [ultimo.id]);
      expect(bitacora.map((b: { accion: string }) => b.accion)).toEqual(expect.arrayContaining(['CREAR', 'ELIMINAR']));
    });

    it('validaciones: actividad de este proyecto, fecha, concepto, monto y comprobante', async () => {
      const [{ id: ajena }] = await ds.query(`SELECT a.id FROM actividades a JOIN resultados r ON r.id = a.resultado_id WHERE r.proyecto_id <> $1 LIMIT 1`, [ids.proyecto]);
      await gastar({ actividadId: ajena, monto: '10', fecha: hoy, concepto: 'x' }).expect(404);
      await gastar({ actividadId: ids.a11, monto: '10', fecha: '2030-01-01', concepto: 'x' }).expect(422);
      await gastar({ actividadId: ids.a11, monto: '10', fecha: hoy, concepto: '   ' }).expect(400);
      await gastar({ actividadId: ids.a11, monto: '-10', fecha: hoy, concepto: 'x' }).expect(400);
      await gastar({ actividadId: ids.a11, monto: '10', fecha: hoy, concepto: 'x' }, null).expect(422);
    });
  });

  describe('Permisos', () => {
    it('el Supervisor del proyecto consulta y abre comprobantes, pero no registra', async () => {
      await request(http()).get(`${base()}/finanzas`).set(bearer('supervisor')).expect(200);
      await gastar({ actividadId: ids.a11, monto: '10', fecha: hoy, concepto: 'x' }, PDF, 'supervisor').expect(403);
      await desembolsar(ids.tramo2, { fecha: hoy }, PDF, 'supervisor').expect(403);
    });

    it('la técnica y un supervisor ajeno reciben 403', async () => {
      await request(http()).get(`${base()}/finanzas`).set(bearer('lucia')).expect(403);
      await gastar({ actividadId: ids.a11, monto: '10', fecha: hoy, concepto: 'x' }, PDF, 'lucia').expect(403);
      await request(http()).get(`${base()}/finanzas`).set(bearer('ajeno')).expect(403);
    });
  });

  it('la base de datos lo impide aunque alguien se salte la API', async () => {
    const f = await finanzas();
    const [{ id: adminId }] = await ds.query(`SELECT id FROM usuarios WHERE email = 'admin@serfamilia.test'`);
    await expect(
      ds.query(`INSERT INTO gastos (actividad_id, monto, fecha, descripcion, registrado_por) VALUES ($1, 999999, current_date, 'x', $2)`, [ids.a11, adminId]),
    ).rejects.toThrow('supera el saldo desembolsado');
    await expect(ds.query(`INSERT INTO desembolsos (tramo_id, monto, fecha, registrado_por) VALUES ($1, 10, current_date, $2)`, [ids.tramo2, adminId])).rejects.toThrow('tramo habilitado');
    await expect(ds.query(`UPDATE desembolsos SET monto = 1 WHERE id = $1`, [f.desembolsos[0].id])).rejects.toThrow('no se modifica');
    await expect(ds.query(`DELETE FROM desembolsos WHERE id = $1`, [f.desembolsos[0].id])).rejects.toThrow('no se modifica');
    await expect(ds.query(`DELETE FROM documentos_soporte WHERE id = $1`, [f.desembolsos[0].comprobante!.id])).rejects.toThrow('no se elimina');
  });

  it('el desembolso del tramo queda en la bitácora', async () => {
    const filas = await ds.query(`SELECT valor_nuevo FROM audit_log WHERE entidad = 'tramos' AND entidad_id = $1 AND accion = 'ACTUALIZAR'`, [ids.tramo1]);
    expect(filas.some((f: { valor_nuevo: { estado?: string } }) => f.valor_nuevo?.estado === 'DESEMBOLSADO')).toBe(true);
  });
});