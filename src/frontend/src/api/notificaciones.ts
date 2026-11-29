import { http } from './http';

export type EventoNotificacion = 'AVANCE_ENVIADO' | 'AVANCE_OBSERVADO' | 'AVANCE_APROBADO' | 'TRAMO_HABILITADO' | 'ACTIVIDAD_RETRASADA';
export type EstadoNotificacion = 'PENDIENTE' | 'ENVIADA' | 'FALLIDA';

export interface Notificacion {
  id: string;
  evento: EventoNotificacion;
  estado: EstadoNotificacion;
  intentos: number;
  proximoIntento: string;
  ultimoError: string | null;
  enviadaAt: string | null;
  createdAt: string;
  destinatario: { nombre: string; email: string };
  proyecto: { id: string; codigo: string };
}

export interface ColaNotificaciones {
  resumen: Record<EstadoNotificacion, number>;
  items: Notificacion[];
}

/** SGP-85: últimos 100 correos de la cola, opcionalmente filtrados por estado. */
export async function listarNotificaciones(estado?: EstadoNotificacion | null): Promise<ColaNotificaciones> {
  const { data } = await http.get<ColaNotificaciones>('/notificaciones', { params: estado ? { estado } : {} });
  return data;
}

/** Envía ya lo pendiente (el backend también lo hace solo cada 30 s). */
export async function procesarNotificaciones(): Promise<{ enviadas: number; reintentaran: number; fallidas: number }> {
  const { data } = await http.post('/notificaciones/procesar');
  return data;
}

/** CP-35: vuelve a poner en cola un correo que falló. */
export async function reintentarNotificacion(id: string): Promise<void> {
  await http.post(`/notificaciones/${id}/reintentar`);
}

export const EVENTOS: Record<EventoNotificacion, string> = {
  AVANCE_ENVIADO: 'Avance enviado a revisión',
  AVANCE_OBSERVADO: 'Avance observado',
  AVANCE_APROBADO: 'Avance aprobado',
  TRAMO_HABILITADO: 'Tramo habilitado',
  ACTIVIDAD_RETRASADA: 'Actividad retrasada',
};