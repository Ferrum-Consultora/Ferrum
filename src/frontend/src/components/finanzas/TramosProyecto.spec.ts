import { flushPromises, mount } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Tramo, TramosProyecto as Datos } from '@/api/tramos';
import TramosProyecto from './TramosProyecto.vue';

const api = vi.hoisted(() => ({ listarTramos: vi.fn(), eliminarTramo: vi.fn(), obtenerMarcoLogico: vi.fn() }));
const { confirmRequire } = vi.hoisted(() => ({ confirmRequire: vi.fn() }));
vi.mock('@/api/tramos', () => ({ listarTramos: api.listarTramos, eliminarTramo: api.eliminarTramo }));
vi.mock('@/api/marcoLogico', () => ({ obtenerMarcoLogico: api.obtenerMarcoLogico }));
vi.mock('primevue/usetoast', () => ({ useToast: () => ({ add: vi.fn() }) }));
vi.mock('primevue/useconfirm', () => ({ useConfirm: () => ({ require: confirmRequire }) }));

const tramo = (numero: number, estado: Tramo['estado'], cambios: Partial<Tramo> = {}): Tramo => ({
  id: `t${numero}`, numero, descripcion: null, monto: '150000.00', porcentaje: 30, fechaPrevista: null, estado,
  habilitadoAt: estado === 'PENDIENTE' ? null : '2026-11-20T12:00:00Z', desembolsadoAt: null, condiciones: [], ...cambios,
});
const DATOS: Datos = {
  proyecto: { id: 'p', codigo: 'PRY', nombre: 'Proyecto', estado: 'EN_EJECUCION', cumplimientoPct: 45 },
  presupuesto: '500000.00', asignado: '450000.00', sinAsignar: '50000.00',
  tramos: [
    tramo(1, 'HABILITADO', { monto: '200000.00', porcentaje: 40, descripcion: 'Anticipo' }),
    tramo(2, 'PENDIENTE', { condiciones: [{ id: 'c', tipo: 'RESULTADO', iovId: null, resultadoId: 'r1', codigo: 'R.1', nombre: 'Familias con huerto', umbralPct: 50, actualPct: 45, cumplida: false }] }),
    tramo(3, 'PENDIENTE', { monto: '100000.00', porcentaje: 20, condiciones: [{ id: 'd', tipo: 'PROYECTO', iovId: null, resultadoId: null, codigo: 'PRY', nombre: 'Proyecto completo', umbralPct: 10, actualPct: 45, cumplida: true }] }),
  ],
};

async function montar(puedeEditar = true, desembolsos: unknown[] = []) {
  const w = mount(TramosProyecto, {
    props: { proyectoId: 'p', puedeEditar, desembolsos: desembolsos as never },
    global: { plugins: [PrimeVue], stubs: { TramoDialog: { props: ['tramo', 'visible'], template: '<div data-test="dialogo">{{ tramo?.numero ?? "nuevo" }} {{ visible }}</div>' } } },
  });
  await flushPromises();
  return w;
}

describe('TramosProyecto (SGP-84)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.listarTramos.mockResolvedValue(DATOS);
    api.obtenerMarcoLogico.mockResolvedValue({ proyecto: { fechaInicio: '2026-01-01', fechaFin: '2027-01-01' }, resultados: [] });
  });

  it('resume el presupuesto: asignado y sin asignar', async () => {
    const w = await montar();
    const r = w.get('[data-test="resumen-tramos"]').text();
    expect(r).toContain('500.000,00');
    expect(r).toContain('450.000,00');
    expect(r).toContain('90 %');
    expect(w.get('[data-test="sin-asignar"]').text()).toContain('50.000,00');
  });

  it('muestra cada tramo con su estado y sus condiciones frente al umbral', async () => {
    const w = await montar();
    expect(w.get('[data-test="tramo-1"] [data-test="estado-tramo"]').text()).toContain('Habilitado');
    expect(w.get('[data-test="tramo-2"] [data-test="estado-tramo"]').text()).toBe('Pendiente');
    expect(w.get('[data-test="tramo-2"] [data-test="avance-condicion"]').text()).toBe('45 % de 50 % requerido');
    expect(w.get('[data-test="tramo-2"] [data-test="condicion"]').text()).toContain('R.1');
  });

  it('el tramo 3, aunque cumpla, avisa que espera al 2', async () => {
    const w = await montar();
    expect(w.find('[data-test="tramo-2"] [data-test="espera"]').exists()).toBe(false);
    expect(w.get('[data-test="tramo-3"] [data-test="espera"]').text()).toContain('Espera a la cuota 2');
  });

  it('solo los pendientes se editan o eliminan', async () => {
    const w = await montar();
    expect(w.find('[data-test="tramo-1"] [data-test="editar-tramo"]').exists()).toBe(false);
    expect(w.find('[data-test="tramo-2"] [data-test="editar-tramo"]').exists()).toBe(true);
    await w.get('[data-test="tramo-2"] [data-test="editar-tramo"]').trigger('click');
    expect(w.get('[data-test="dialogo"]').text()).toBe('2 true');

    api.eliminarTramo.mockResolvedValue(undefined);
    await w.get('[data-test="tramo-3"] [data-test="eliminar-tramo"]').trigger('click');
    await confirmRequire.mock.calls[0][0].accept();
    await flushPromises();
    expect(api.eliminarTramo).toHaveBeenCalledWith('p', 't3');
  });

  it('el Supervisor solo consulta', async () => {
    const w = await montar(false);
    expect(w.find('[data-test="nuevo-tramo"]').exists()).toBe(false);
    expect(w.find('[data-test="editar-tramo"]').exists()).toBe(false);
  });

  it('sin presupuesto lo avisa y no deja crear tramos', async () => {
    api.listarTramos.mockResolvedValue({ ...DATOS, presupuesto: '0.00', asignado: '0.00', sinAsignar: '0.00', tramos: [] });
    const w = await montar();
    expect(w.get('[data-test="sin-presupuesto"]').text()).toContain('presupuesto');
    expect(w.find('[data-test="nuevo-tramo"]').exists()).toBe(false);
  });

  it('SGP-117: un tramo habilitado ofrece registrar su desembolso', async () => {
    const w = await montar();
    expect(w.find('[data-test="tramo-2"] [data-test="registrar-desembolso"]').exists()).toBe(false);
    await w.get('[data-test="tramo-1"] [data-test="registrar-desembolso"]').trigger('click');
    expect((w.emitted('desembolsar')![0][0] as Tramo).id).toBe('t1');
  });

  it('SGP-117: un tramo desembolsado muestra lo recibido y su comprobante', async () => {
    api.listarTramos.mockResolvedValue({ ...DATOS, tramos: [tramo(1, 'DESEMBOLSADO')] });
    const d = { id: 'd1', tramo: { id: 't1', numero: 1, monto: '150000.00' }, monto: '150000.00', fecha: '2026-11-20', registradoPor: { id: 'u', nombre: 'Ana Admin' }, createdAt: '', comprobante: { id: 'doc1' } };
    const w = await montar(true, [d]);
    expect(w.get('[data-test="desembolso-tramo"]').text()).toContain('150.000,00');
    expect(w.find('[data-test="registrar-desembolso"]').exists()).toBe(false);
    await w.get('[data-test="ver-comprobante-desembolso"]').trigger('click');
    expect(w.emitted('comprobante')![0]).toEqual(['doc1']);
  });
});