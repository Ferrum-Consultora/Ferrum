import { http } from './http';

/** SGP-117: montos en bolivianos como texto con 2 decimales ("1500.00"). */
export interface Comprobante {
  id: string;
  nombreOriginal: string;
  mime: string;
  tamanoBytes: number;
}

export interface Desembolso {
  id: string;
  tramo: { id: string; numero: number; monto: string };
  monto: string;
  fecha: string;
  registradoPor: { id: string; nombre: string };
  createdAt: string;
  comprobante: Comprobante | null;
}

export interface Gasto {
  id: string;
  actividad: { id: string; codigo: string; nombre: string };
  monto: string;
  fecha: string;
  concepto: string;
  registradoPor: { id: string; nombre: string };
  createdAt: string;
  comprobante: Comprobante | null;
}

export interface FinanzasProyecto {
  proyecto: { id: string; codigo: string; nombre: string; estado: string; fechaInicio: string };
  presupuesto: string;
  desembolsado: string;
  gastado: string;
  /** Desembolsado − gastado: lo que todavía se puede gastar (RN-07). */
  saldo: string;
  /** Gastado sobre el presupuesto. */
  ejecucionPct: number;
  desembolsadoPct: number;
  porActividad: Array<{ actividad: { id: string; codigo: string; nombre: string }; gastado: string; porcentaje: number }>;
  desembolsos: Desembolso[];
  gastos: Gasto[];
}

export async function obtenerFinanzas(proyectoId: string): Promise<FinanzasProyecto> {
  const { data } = await http.get<FinanzasProyecto>(`/proyectos/${proyectoId}/finanzas`);
  return data;
}

/** CP-31: desembolso de un tramo habilitado con su comprobante; sin monto, el del tramo. */
export async function registrarDesembolso(
  proyectoId: string,
  tramoId: string,
  datos: { fecha: string; monto?: string },
  comprobante: File,
): Promise<FinanzasProyecto> {
  const f = new FormData();
  f.append('fecha', datos.fecha);
  if (datos.monto) f.append('monto', datos.monto);
  f.append('archivo', comprobante);
  const { data } = await http.post<FinanzasProyecto>(`/proyectos/${proyectoId}/tramos/${tramoId}/desembolso`, f, { timeout: 120_000 });
  return data;
}

/** CP-16: gasto de una actividad con su comprobante; se rechaza si supera el saldo. */
export async function registrarGasto(
  proyectoId: string,
  datos: { actividadId: string; monto: string; fecha: string; concepto: string },
  comprobante: File,
): Promise<FinanzasProyecto> {
  const f = new FormData();
  for (const [k, v] of Object.entries(datos)) f.append(k, v);
  f.append('archivo', comprobante);
  const { data } = await http.post<FinanzasProyecto>(`/proyectos/${proyectoId}/gastos`, f, { timeout: 120_000 });
  return data;
}

export async function eliminarGasto(proyectoId: string, gastoId: string): Promise<FinanzasProyecto> {
  const { data } = await http.delete<FinanzasProyecto>(`/proyectos/${proyectoId}/gastos/${gastoId}`);
  return data;
}

export async function urlComprobante(proyectoId: string, documentoId: string): Promise<string> {
  const { data } = await http.get<{ url: string }>(`/proyectos/${proyectoId}/comprobantes/${documentoId}/descarga`);
  return data.url;
}

/** Hoy en Bolivia, AAAA-MM-DD. */
export const hoyBolivia = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz' }).format(new Date());