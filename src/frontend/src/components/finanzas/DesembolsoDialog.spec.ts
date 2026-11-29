import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Tramo } from '@/api/tramos';
import DesembolsoDialog from './DesembolsoDialog.vue';

const api = vi.hoisted(() => ({ registrarDesembolso: vi.fn() }));
vi.mock('@/api/finanzas', async (orig) => ({ ...(await orig<object>()), registrarDesembolso: api.registrarDesembolso }));
vi.mock('primevue/usetoast', () => ({ useToast: () => ({ add: vi.fn() }) }));

const TRAMO = { id: 't1', numero: 1, monto: '200000.00', estado: 'HABILITADO' } as Tramo;
type Vm = { form: { monto: number | null; fecha: string } };

async function montar() {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  window.matchMedia ??= ((q: string) => ({ matches: false, media: q, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
  const w = mount(DesembolsoDialog, {
    props: { proyectoId: 'p', tramo: TRAMO, inicioProyecto: '2026-01-01', visible: false },
    global: { plugins: [PrimeVue], stubs: { Dialog: { template: '<div><slot /></div>' } } },
  });
  await w.setProps({ visible: true });
  await flushPromises();
  return w;
}

async function adjuntar(w: VueWrapper, archivo: File) {
  const input = w.get('[data-test="input-comprobante"]');
  Object.defineProperty(input.element, 'files', { value: [archivo], configurable: true });
  await input.trigger('change');
}

describe('DesembolsoDialog (SGP-117)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('propone el monto del tramo y la fecha de hoy', async () => {
    const w = await montar();
    const vm = w.vm as unknown as Vm;
    expect(vm.form.monto).toBe(200000);
    expect(vm.form.fecha).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('CP-31: sin comprobante no se registra; tampoco más del monto del tramo', async () => {
    const w = await montar();
    await w.get('[data-test="form-desembolso"]').trigger('submit');
    expect(w.get('[data-test="error-archivo"]').text()).toContain('comprobante');
    (w.vm as unknown as Vm).form.monto = 200000.5;
    await w.get('[data-test="form-desembolso"]').trigger('submit');
    expect(w.get('[data-test="error-monto"]').text()).toContain('No puede superar');
    expect(api.registrarDesembolso).not.toHaveBeenCalled();
  });

  it('rechaza un archivo que no es PDF ni imagen', async () => {
    const w = await montar();
    await adjuntar(w, new File(['x'], 'nota.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }));
    await w.get('[data-test="form-desembolso"]').trigger('submit');
    expect(w.find('[data-test="error-archivo"]').exists()).toBe(true);
    expect(api.registrarDesembolso).not.toHaveBeenCalled();
  });

  it('envía monto, fecha y comprobante y avisa al padre', async () => {
    const resumen = { saldo: '200000.00' };
    api.registrarDesembolso.mockResolvedValue(resumen);
    const w = await montar();
    const pdf = new File(['%PDF'], 'deposito.pdf', { type: 'application/pdf' });
    await adjuntar(w, pdf);
    await w.get('[data-test="form-desembolso"]').trigger('submit');
    await flushPromises();
    expect(api.registrarDesembolso).toHaveBeenCalledWith('p', 't1', { fecha: expect.any(String), monto: '200000.00' }, pdf);
    expect(w.emitted('registrado')![0]).toEqual([resumen]);
    expect(w.emitted('update:visible')!.at(-1)).toEqual([false]);
  });
});