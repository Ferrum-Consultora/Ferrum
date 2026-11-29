import { flushPromises, mount } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import TramoDialog from './TramoDialog.vue';

const api = vi.hoisted(() => ({ crearTramo: vi.fn(), editarTramo: vi.fn() }));
vi.mock('@/api/tramos', () => api);
vi.mock('primevue/usetoast', () => ({ useToast: () => ({ add: vi.fn() }) }));

const RESULTADOS = [{ id: 'r1', codigo: 'R.1', descripcion: 'Familias con huerto', indicadores: [{ id: 'i1', codigo: 'I.O.V. 1.1', descripcion: 'Huertos' }] }];

async function montar() {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  window.matchMedia ??= ((q: string) => ({ matches: false, media: q, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
  const w = mount(TramoDialog, {
    props: { proyectoId: 'p', presupuesto: 500000, disponible: 300000, periodo: { inicio: '2026-01-01', fin: '2027-06-30' }, resultados: RESULTADOS as never, tramo: null, visible: false },
    global: { plugins: [PrimeVue], stubs: { Dialog: { template: '<div><slot /></div>' } } },
  });
  await w.setProps({ visible: true });
  await flushPromises();
  return w;
}

describe('TramoDialog (SGP-84)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('CP-29: el 30 % del presupuesto son Bs 150.000', async () => {
    const w = await montar();
    (w.vm as unknown as { porcentaje: number }).porcentaje = 30;
    await flushPromises();
    expect((w.vm as unknown as { form: { monto: number } }).form.monto).toBe(150000);
  });

  it('no deja pasar de lo disponible ni enviar sin monto', async () => {
    const w = await montar();
    await w.get('[data-test="form-tramo"]').trigger('submit');
    expect(w.get('[data-test="error-monto"]').text()).toContain('monto');
    (w.vm as unknown as { form: { monto: number } }).form.monto = 300000.01;
    await w.get('[data-test="form-tramo"]').trigger('submit');
    expect(w.get('[data-test="error-monto"]').text()).toContain('Supera');
    expect(api.crearTramo).not.toHaveBeenCalled();
  });

  it('envía el monto como texto y las condiciones según su tipo', async () => {
    api.crearTramo.mockResolvedValue({ numero: 2, estado: 'PENDIENTE' });
    const w = await montar();
    const vm = w.vm as unknown as { form: { monto: number; condiciones: Array<{ tipo: string; objetivoId: string | null; umbralPct: number }> } };
    vm.form.monto = 150000;
    vm.form.condiciones.push({ tipo: 'RESULTADO', objetivoId: 'r1', umbralPct: 50 }, { tipo: 'PROYECTO', objetivoId: null, umbralPct: 80 });
    await w.get('[data-test="form-tramo"]').trigger('submit');
    await flushPromises();
    expect(api.crearTramo).toHaveBeenCalledWith('p', {
      monto: '150000.00',
      condiciones: [{ tipo: 'RESULTADO', resultadoId: 'r1', umbralPct: 50 }, { tipo: 'PROYECTO', umbralPct: 80 }],
    });
    expect(w.emitted('guardado')).toBeTruthy();
  });

  it('una condición sin elegir a qué se refiere no se envía', async () => {
    const w = await montar();
    const vm = w.vm as unknown as { form: { monto: number } };
    vm.form.monto = 1000;
    await w.get('[data-test="agregar-condicion"]').trigger('click');
    await w.get('[data-test="form-tramo"]').trigger('submit');
    expect(w.text()).toContain('Elige a qué se refiere');
    expect(api.crearTramo).not.toHaveBeenCalled();
  });
});