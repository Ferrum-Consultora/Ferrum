import { flushPromises, mount } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FinanzasProyecto as Datos } from '@/api/finanzas';
import FinanzasProyecto from './FinanzasProyecto.vue';

const api = vi.hoisted(() => ({ obtenerFinanzas: vi.fn(), eliminarGasto: vi.fn(), urlComprobante: vi.fn(), obtenerMarcoLogico: vi.fn() }));
const { confirmRequire } = vi.hoisted(() => ({ confirmRequire: vi.fn() }));
vi.mock('@/api/finanzas', () => ({ obtenerFinanzas: api.obtenerFinanzas, eliminarGasto: api.eliminarGasto, urlComprobante: api.urlComprobante }));
vi.mock('@/api/marcoLogico', () => ({ obtenerMarcoLogico: api.obtenerMarcoLogico }));
vi.mock('primevue/usetoast', () => ({ useToast: () => ({ add: vi.fn() }) }));
vi.mock('primevue/useconfirm', () => ({ useConfirm: () => ({ require: confirmRequire }) }));

const COMP = { id: 'doc1', nombreOriginal: 'f.pdf', mime: 'application/pdf', tamanoBytes: 10 };
const usuario = { id: 'u', nombre: 'Ana Admin' };
const DATOS: Datos = {
  proyecto: { id: 'p', codigo: 'PRY', nombre: 'Proyecto', estado: 'EN_EJECUCION', fechaInicio: '2026-01-01' },
  presupuesto: '500000.00', desembolsado: '200000.00', gastado: '3500.00', saldo: '196500.00', ejecucionPct: 0.7, desembolsadoPct: 40,
  porActividad: [{ actividad: { id: 'a1', codigo: 'A.1.1', nombre: 'Talleres' }, gastado: '3500.00', porcentaje: 100 }],
  desembolsos: [{ id: 'd1', tramo: { id: 't1', numero: 1, monto: '200000.00' }, monto: '200000.00', fecha: '2026-11-20', registradoPor: usuario, createdAt: '', comprobante: COMP }],
  gastos: [{ id: 'g1', actividad: { id: 'a1', codigo: 'A.1.1', nombre: 'Talleres' }, monto: '3500.00', fecha: '2026-11-21', concepto: 'Semillas', registradoPor: usuario, createdAt: '', comprobante: COMP }],
};

async function montar(datos: Datos = DATOS, puedeEditar = true) {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  api.obtenerFinanzas.mockResolvedValue(datos);
  const w = mount(FinanzasProyecto, {
    props: { proyectoId: 'p', puedeEditar },
    global: {
      plugins: [PrimeVue],
      stubs: {
        TramosProyecto: { props: ['desembolsos'], emits: ['desembolsar', 'comprobante'], template: '<div data-test="tramos">{{ desembolsos.length }}</div>', methods: { cargar() {} } },
        DesembolsoDialog: { props: ['tramo', 'visible'], template: '<div data-test="dlg-desembolso">{{ tramo?.numero }} {{ visible }}</div>' },
        GastoDialog: { props: ['visible', 'saldo'], template: '<div data-test="dlg-gasto">{{ saldo }} {{ visible }}</div>' },
      },
    },
  });
  await flushPromises();
  return w;
}

describe('FinanzasProyecto (SGP-117)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.obtenerMarcoLogico.mockResolvedValue({ resultados: [{ actividades: [{ id: 'a1', codigo: 'A.1.1', nombre: 'Talleres' }] }] });
  });

  it('resume presupuesto, desembolsado, gastado, saldo y % de ejecución', async () => {
    const w = await montar();
    expect(w.get('[data-test="resumen-financiero"]').text()).toContain('500.000,00');
    expect(w.get('[data-test="desembolsado"]').text()).toContain('200.000,00');
    expect(w.get('[data-test="gastado"]').text()).toContain('3.500,00');
    expect(w.get('[data-test="saldo"]').text()).toContain('196.500,00');
    expect(w.get('[data-test="ejecucion"]').text()).toBe('0,7 %');
    expect(w.get('[data-test="tramos"]').text()).toBe('1');
  });

  it('lista los gastos por actividad y abre el diálogo de gasto', async () => {
    const w = await montar();
    await w.get('[data-test="tab-gastos"]').trigger('click');
    await flushPromises();
    expect(w.get('[data-test="por-actividad"]').text()).toContain('A.1.1');
    expect(w.findAll('[data-test="fila-gasto"]')).toHaveLength(1);
    await w.get('[data-test="registrar-gasto"]').trigger('click');
    expect(w.get('[data-test="dlg-gasto"]').text()).toBe('196500 true');
  });

  it('CP-16: sin saldo el botón de gasto queda deshabilitado', async () => {
    const w = await montar({ ...DATOS, desembolsado: '0.00', gastado: '0.00', saldo: '0.00', gastos: [], porActividad: [], desembolsos: [] });
    await w.get('[data-test="tab-gastos"]').trigger('click');
    await flushPromises();
    expect(w.get('[data-test="registrar-gasto"]').attributes('disabled')).toBeDefined();
    expect(w.find('[data-test="sin-saldo"]').exists()).toBe(true);
    expect(w.find('[data-test="sin-gastos"]').exists()).toBe(true);
  });

  it('eliminar un gasto pide confirmación y refresca el resumen', async () => {
    const w = await montar();
    await w.get('[data-test="tab-gastos"]').trigger('click');
    await flushPromises();
    api.eliminarGasto.mockResolvedValue({ ...DATOS, gastado: '0.00', saldo: '200000.00', gastos: [], porActividad: [] });
    await w.get('[data-test="eliminar-gasto"]').trigger('click');
    await confirmRequire.mock.calls[0][0].accept();
    await flushPromises();
    expect(api.eliminarGasto).toHaveBeenCalledWith('p', 'g1');
    expect(w.get('[data-test="saldo"]').text()).toContain('200.000,00');
  });

  it('el comprobante se abre con un enlace firmado', async () => {
    const pestana = { location: { href: '' }, close: vi.fn() };
    vi.spyOn(window, 'open').mockReturnValue(pestana as unknown as Window);
    api.urlComprobante.mockResolvedValue('http://x/firmado');
    const w = await montar();
    await w.get('[data-test="tab-gastos"]').trigger('click');
    await flushPromises();
    await w.get('[data-test="ver-comprobante-gasto"]').trigger('click');
    await flushPromises();
    expect(api.urlComprobante).toHaveBeenCalledWith('p', 'doc1');
    expect(pestana.location.href).toBe('http://x/firmado');
  });

  it('el supervisor solo mira: sin botones de registro ni eliminación', async () => {
    const w = await montar(DATOS, false);
    await w.get('[data-test="tab-gastos"]').trigger('click');
    await flushPromises();
    expect(w.find('[data-test="registrar-gasto"]').exists()).toBe(false);
    expect(w.find('[data-test="eliminar-gasto"]').exists()).toBe(false);
    expect(w.find('[data-test="ver-comprobante-gasto"]').exists()).toBe(true);
  });
});