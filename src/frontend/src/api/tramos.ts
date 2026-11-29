import { http } from './http';

export type EstadoTramo = 'PENDIENTE' | 'HABILITADO' | 'DESEMBOLSADO';
export type TipoCondicion = 'IOV' | 'RESULTADO' | 'PROYECTO';

export interface CondicionTramo {
  id: string;
  tipo: TipoCondicion;
  iovId: string | null;
  resultadoId: string | null;
  codigo: string;
  nombre: string;
  umbralPct: number;
  /** Cumplimiento actual (avances aprobados) del indicador, resultado o proyecto. */
  actualPct: number;
  cumplida: boolean;
}

export interface Tramo {
  id: string;
  numero: number;
  descripcion: string | null;
  /** Bolivianos con 2 decimales, como texto: "150000.00". */
  monto: string;
  porcentaje: number;
  fechaPrevista: string | null;
  estado: EstadoTramo;
  habilitadoAt: string | null;
  desembolsadoAt: string | null;
  condiciones: CondicionTramo[];
}

export interface TramosProyecto {
  proyecto: { id: string; codigo: string; nombre: string; estado: string; cumplimientoPct: number };
  presupuesto: string;
  asignado: string;
  sinAsignar: string;
  tramos: Tramo[];
}

export interface CondicionNueva {
  tipo: TipoCondicion;
  iovId?: string;
  resultadoId?: string;
  umbralPct: number;
}

export interface DatosTramo {
  monto: string;
  descripcion?: string;
  fechaPrevista?: string;
  condiciones: CondicionNueva[];
}

const base = (proyectoId: string) => `/proyectos/${proyectoId}/tramos`;

export async function listarTramos(proyectoId: string): Promise<TramosProyecto> {
  const { data } = await http.get<TramosProyecto>(base(proyectoId));
  return data;
}

/** CP-29: nace Pendiente; si no tiene condiciones o ya se cumplen, el sistema lo habilita en el acto. */
export async function crearTramo(proyectoId: string, datos: DatosTramo): Promise<Tramo> {
  const { data } = await http.post<Tramo>(base(proyectoId), datos);
  return data;
}

/** Solo tramos pendientes. Las condiciones enviadas reemplazan a las anteriores. */
export async function editarTramo(proyectoId: string, tramoId: string, datos: Partial<DatosTramo>): Promise<Tramo> {
  const { data } = await http.patch<Tramo>(`${base(proyectoId)}/${tramoId}`, datos);
  return data;
}

export async function eliminarTramo(proyectoId: string, tramoId: string): Promise<void> {
  await http.delete(`${base(proyectoId)}/${tramoId}`);
}