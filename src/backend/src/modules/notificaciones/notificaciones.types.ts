/** SGP-85: eventos que generan un correo (enum `evento_notificacion`). */
export const EVENTOS_NOTIFICACION = ['AVANCE_ENVIADO', 'AVANCE_OBSERVADO', 'AVANCE_APROBADO', 'TRAMO_HABILITADO', 'ACTIVIDAD_RETRASADA'] as const;
export type EventoNotificacion = (typeof EVENTOS_NOTIFICACION)[number];

export const ESTADOS_NOTIFICACION = ['PENDIENTE', 'ENVIADA', 'FALLIDA'] as const;
export type EstadoNotificacion = (typeof ESTADOS_NOTIFICACION)[number];

/** CP-35: tras cada fallo se espera más antes de reintentar (minutos). Al agotarlos queda FALLIDA. */
export const ESPERAS_REINTENTO_MIN = [1, 5, 15, 60] as const;
export const MAX_INTENTOS = ESPERAS_REINTENTO_MIN.length + 1;

/** Minutos que una notificación queda reservada mientras se envía (si el proceso cae, se retoma después). */
export const MINUTOS_RESERVA = 10;

/** Datos con los que se arma el correo de cada evento. */
export interface ContextoCorreo {
  destinatario: string;
  proyecto: { id: string; codigo: string; nombre: string };
  /** Indicador o actividad del avance, tramo o actividad retrasada. */
  objeto: { codigo: string; nombre: string };
  autor?: string;
  revisor?: string | null;
  valorReportado?: string | null;
  fechaCorte?: string;
  observacion?: string | null;
  tramo?: { numero: number; monto: string };
  fechaFin?: string;
  /** URL base del frontend, sin barra final. */
  urlBase: string;
}

export interface NotificacionVista {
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
  items: NotificacionVista[];
}

export interface ResultadoProceso {
  enviadas: number;
  reintentaran: number;
  fallidas: number;
}