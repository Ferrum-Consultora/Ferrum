import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import GastoDialog from './GastoDialog.vue';

const api = vi.hoisted(() => ({ registrarGasto: vi.fn() }));
vi.mock('@/api/finanzas', async (orig) => ({ ...(await orig<object>()), registrarGasto: api.registrarGasto }));
vi.mock('primevue/usetoast', () => ({ useToast: () => ({ add: vi.fn() }) }));

type Vm = { form: { actividadId: string | null; monto: number | null; fecha: string; concepto: string } };

async function montar(saldo = 5000) {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  window.matchMedia ??= ((q: string) => ({ matches: false, media: q, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
  const w = mount(GastoDialog, {
    props: { proyectoId: 'p', saldo, inicioProyecto: '2026-01-01', actividades: [{ id: 'a1', codigo: 'A.1.1', nombre: 'Talleres' }], visible: false },
    global: { plugins: [PrimeVue], stubs: { Dialog: { template: '<div><slot /></div>' } } },
  });
  await w.setProps({ visible: true });
  await flushPromises();
  return w;
}
async function adjuntar(w: VueWrapper) {
  const pdf = new File(['%PDF'], 'factura.pdf', { type: 'application/pdf' });
  const input = w.get('[data-test="input-comprobante"]');
  Object.defineProperty(input.element, 'files', { value: [pdf], configurable: true });
  await input.trigger('change');
  return pdf;
}

describe('GastoDialog (SGP-117)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('muestra el saldo disponible y pide todos los campos', async () => {
    const w = await montar();
    expect(w.text()).toContain('5.000,00');
    await w.get('[data-test="form-gasto"]').trigger('submit');
    for (const k of ['actividad', 'monto', 'concepto', 'archivo']) expect(w.find(`[data-test="error-${k}"]`).exists()).toBe(true);
    expect(api.registrarGasto).not.toHaveBeenCalled();
  });

  it('CP-16: no deja registrar un gasto mayor al saldo', async () => {
    const w = await montar(5000);
    Object.assign((w.vm as unknown as Vm).form, { actividadId: 'a1', monto: 5000.01, concepto: 'Semillas' });
    await adjuntar(w);
    await w.get('[data-test="form-gasto"]').trigger('submit');
    expect(w.get('[data-test="error-monto"]').text()).toContain('Supera el saldo');
    expect(api.registrarGasto).not.toHaveBeenCalled();
  });

  it('el saldo exacto sí se puede gastar; envía los datos con el comprobante', async () => {
    api.registrarGasto.mockResolvedValue({ saldo: '0.00' });
    const w = await montar(5000);
    Object.assign((w.vm as unknown as Vm).form, { actividadId: 'a1', monto: 5000, concepto: '  Semillas de cacao  ' });
    const pdf = await adjuntar(w);
    await w.get('[data-test="form-gasto"]').trigger('submit');
    await flushPromises();
    expect(api.registrarGasto).toHaveBeenCalledWith('p', { actividadId: 'a1', monto: '5000.00', fecha: expect.any(String), concepto: 'Semillas de cacao' }, pdf);
    expect(w.emitted('registrado')).toHaveLength(1);
  });

  it('la fecha no puede ser anterior al inicio del proyecto', async () => {
    const w = await montar();
    Object.assign((w.vm as unknown as Vm).form, { actividadId: 'a1', monto: 10, concepto: 'x', fecha: '2025-12-31' });
    await adjuntar(w);
    await w.get('[data-test="form-gasto"]').trigger('submit');
    expect(w.get('[data-test="error-fecha"]').text()).toContain('anterior al inicio');
  });
});