import { flushPromises, mount } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ColaNotificaciones, Notificacion } from '@/api/notificaciones';
import NotificacionesView from './NotificacionesView.vue';

const api = vi.hoisted(() => ({ listarNotificaciones: vi.fn(), procesarNotificaciones: vi.fn(), reintentarNotificacion: vi.fn() }));
const toast = vi.hoisted(() => ({ add: vi.fn() }));
vi.mock('@/api/notificaciones', async (orig) => ({ ...(await orig<object>()), ...api }));
vi.mock('primevue/usetoast', () => ({ useToast: () => toast }));

const n = (id: string, cambios: Partial<Notificacion>): Notificacion => ({
  id, evento: 'AVANCE_ENVIADO', estado: 'ENVIADA', intentos: 1, proximoIntento: '2026-11-29T05:00:00Z', ultimoError: null,
  enviadaAt: '2026-11-29T05:00:00Z', createdAt: '2026-11-29T04:59:00Z',
  destinatario: { nombre: 'Andrea Quispe', email: 'admin@serfamilia.test' }, proyecto: { id: 'p', codigo: 'PRY-AGRO-2026' }, ...cambios,
});
const COLA: ColaNotificaciones = {
  resumen: { PENDIENTE: 1, ENVIADA: 1, FALLIDA: 1 },
  items: [
    n('a', {}),
    n('b', { evento: 'AVANCE_OBSERVADO', estado: 'PENDIENTE', intentos: 2, enviadaAt: null, ultimoError: 'connect ECONNREFUSED' }),
    n('c', { evento: 'ACTIVIDAD_RETRASADA', estado: 'FALLIDA', intentos: 5, enviadaAt: null, ultimoError: 'connect ECONNREFUSED' }),
  ],
};

async function montar() {
  const w = mount(NotificacionesView, { global: { plugins: [PrimeVue] } });
  await flushPromises();
  return w;
}

describe('NotificacionesView (SGP-85)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.listarNotificaciones.mockResolvedValue(COLA);
  });

  it('resume la cola y muestra cada correo con su estado', async () => {
    const w = await montar();
    expect(w.get('[data-test="total-FALLIDA"]').text()).toBe('1');
    const correos = w.findAll('[data-test="correo"]');
    expect(correos).toHaveLength(3);
    expect(correos[0].text()).toContain('Avance enviado a revisión');
    expect(correos[0].get('[data-test="estado"]').text()).toContain('Enviado');
  });

  it('CP-35: un pendiente que falló dice cuándo se reintenta y por qué', async () => {
    const w = await montar();
    const b = w.findAll('[data-test="correo"]')[1];
    expect(b.get('[data-test="reintento"]').text()).toContain('Falló 2 veces');
    expect(b.get('[data-test="error"]').text()).toContain('ECONNREFUSED');
    expect(b.find('[data-test="reintentar"]').exists()).toBe(false);
  });

  it('un fallido se reintenta y la lista se recarga', async () => {
    api.reintentarNotificacion.mockResolvedValue(undefined);
    const w = await montar();
    await w.get('[data-test="reintentar"]').trigger('click');
    await flushPromises();
    expect(api.reintentarNotificacion).toHaveBeenCalledWith('c');
    expect(api.listarNotificaciones).toHaveBeenCalledTimes(2);
  });

  it('enviar ahora procesa la cola y avisa si hubo fallos', async () => {
    api.procesarNotificaciones.mockResolvedValue({ enviadas: 2, reintentaran: 1, fallidas: 0 });
    const w = await montar();
    await w.get('[data-test="procesar"]').trigger('click');
    await flushPromises();
    expect(toast.add).toHaveBeenCalledWith(expect.objectContaining({ severity: 'warn', summary: '2 enviados' }));
  });

  it('filtra por estado', async () => {
    const w = await montar();
    (w.vm as unknown as { filtro: string | null }).filtro = 'FALLIDA';
    await flushPromises();
    expect(api.listarNotificaciones).toHaveBeenLastCalledWith('FALLIDA');
  });
});