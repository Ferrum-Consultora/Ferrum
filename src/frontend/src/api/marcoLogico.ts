import { http } from './http';

export type EstadoActividad = 'PENDIENTE' | 'EN_CURSO' | 'COMPLETADA' | 'RETRASADA';
/** CONTINUO: corre de principio a fin. DISCRETO: ocurre en sesiones puntuales (talleres, reuniones…). */
export type TipoCronograma = 'CONTINUO' | 'DISCRETO';
export type EstadoTarea = 'PENDIENTE' | 'EN_CURSO' | 'COMPLETADA';

export interface Tarea {
  id: string;
  actividadId: string;
  nombre: string;
  /** Peso en el avance de la actividad (hermanos Σ=100). */
  peso: number;
  responsableId: string | null;
  estado: EstadoTarea;
  fechaLimite: string | null;
  cerradoAt: string | null;
}

export interface Sesion {
  id: string;
  actividadId: string;
  fecha: string;
  realizada: boolean;
  realizadaAt: string | null;
}

export interface Actividad {
  id: string;
  resultadoId: string;
  iovId: string | null;
  codigo: string;
  nombre: string;
  descripcion: string | null;
  responsableId: string | null;
  fechaInicio: string;
  fechaFin: string;
  /** Estado guardado. */
  estado: EstadoActividad;
  /** Estado real: una actividad vencida y sin completar se ve RETRASADA. */
  estadoEfectivo: EstadoActividad;
  tipoCronograma: TipoCronograma;
  metaCuantitativa: number | null;
  unidadMeta: string | null;
  fuentesVerificacion: string | null;
  /** Peso en el avance de trabajo del resultado (hermanos Σ=100). */
  peso: number;
  cumplimientoPct: number;
  /** Cuándo empezó de verdad (al ponerla en curso o con la primera sesión realizada). */
  fechaRealInicio?: string | null;
  /** Fecha de cierre (CP-13): cuándo se completó. Se borra si se reabre. */
  fechaRealFin?: string | null;
  sesiones: Sesion[];
  tareas: Tarea[];
}

export interface Indicador {
  responsableId?: string | null;
  id: string;
  resultadoId: string;
  codigo: string;
  descripcion: string;
  unidad: string;
  lineaBase: number;
  meta: number;
  peso: number;
  fuenteVerificacion: string;
  valorActual: number;
  cumplimientoPct: number;
}

export interface Resultado {
  id: string;
  proyectoId: string;
  objetivoEspecificoId: string;
  codigo: string;
  descripcion: string;
  peso: number;
  cumplimientoPct: number;
  indicadores: Indicador[];
  actividades: Actividad[];
}

export interface ArbolMarcoLogico {
  /** COMPLETO: todo el marco lógico. MIS_ACTIVIDADES: el Técnico solo recibe las actividades que tiene a su cargo. */
  alcance: 'COMPLETO' | 'MIS_ACTIVIDADES';
  proyecto: {
    id: string;
    codigo: string;
    nombre: string;
    estado: string;
    fechaInicio: string;
    fechaFin: string;
    /** Cumplimiento formal (indicadores con evidencias aprobadas). No es el avance de trabajo. */
    cumplimientoPct: number;
  };
  resultados: Resultado[];
}

export interface NuevoResultado {
  codigo: string;
  descripcion: string;
  peso?: number;
  objetivoEspecificoId: string;
}

export interface NuevoIndicador {
  responsableId?: string;
  codigo: string;
  descripcion: string;
  unidad: string;
  lineaBase?: number;
  meta: number;
  peso?: number;
  fuenteVerificacion: string;
}

export interface NuevaActividad {
  codigo: string;
  nombre: string;
  descripcion?: string;
  tipoCronograma: TipoCronograma;
  fechaInicio: string;
  fechaFin: string;
  responsableId?: string;
  metaCuantitativa?: number;
  unidadMeta?: string;
  fuentesVerificacion?: string;
  /** Peso en el avance del resultado. Si se omite, el sistema reparte Σ=100. */
  peso?: number;
  /** Indicador del mismo resultado al que contribuye (opcional). */
  iovId?: string;
  /** Solo actividades DISCRETAS: fechas YYYY-MM-DD. */
  sesiones?: string[];
}

const base = (proyectoId: string) => `/proyectos/${proyectoId}`;

export async function obtenerMarcoLogico(proyectoId: string): Promise<ArbolMarcoLogico> {
  const { data } = await http.get<ArbolMarcoLogico>(`${base(proyectoId)}/marco-logico`);
  return data;
}

export async function crearResultado(proyectoId: string, dto: NuevoResultado): Promise<Resultado> {
  const { data } = await http.post<Resultado>(`${base(proyectoId)}/resultados`, dto);
  return data;
}

export async function editarResultado(
  proyectoId: string,
  resultadoId: string,
  dto: Partial<NuevoResultado> & { peso?: number },
): Promise<Resultado> {
  const { data } = await http.patch<Resultado>(`${base(proyectoId)}/resultados/${resultadoId}`, dto);
  return data;
}

export async function eliminarResultado(proyectoId: string, resultadoId: string): Promise<void> {
  await http.delete(`${base(proyectoId)}/resultados/${resultadoId}`);
}

export async function crearIndicador(proyectoId: string, resultadoId: string, dto: NuevoIndicador): Promise<Indicador> {
  const { data } = await http.post<Indicador>(`${base(proyectoId)}/resultados/${resultadoId}/indicadores`, dto);
  return data;
}

export async function editarIndicador(
  proyectoId: string,
  resultadoId: string,
  indicadorId: string,
  dto: Partial<NuevoIndicador>,
): Promise<Indicador> {
  const { data } = await http.patch<Indicador>(
    `${base(proyectoId)}/resultados/${resultadoId}/indicadores/${indicadorId}`,
    dto,
  );
  return data;
}

export async function eliminarIndicador(
  proyectoId: string,
  resultadoId: string,
  indicadorId: string,
): Promise<void> {
  await http.delete(`${base(proyectoId)}/resultados/${resultadoId}/indicadores/${indicadorId}`);
}

export async function crearActividad(proyectoId: string, resultadoId: string, dto: NuevaActividad): Promise<Actividad> {
  const { data } = await http.post<Actividad>(`${base(proyectoId)}/resultados/${resultadoId}/actividades`, dto);
  return data;
}

export async function editarActividad(
  proyectoId: string,
  actividadId: string,
  dto: Partial<Omit<NuevaActividad, 'sesiones' | 'tipoCronograma'>>,
): Promise<Actividad> {
  const { data } = await http.patch<Actividad>(`${base(proyectoId)}/actividades/${actividadId}`, dto);
  return data;
}

export async function eliminarActividad(proyectoId: string, actividadId: string): Promise<void> {
  await http.delete(`${base(proyectoId)}/actividades/${actividadId}`);
}

/** Actividad continua: cambia estado. El % no se envía a mano (sale de tareas o evidencia). */
export async function cambiarEstadoActividad(
  proyectoId: string,
  actividadId: string,
  estado: 'PENDIENTE' | 'EN_CURSO' | 'COMPLETADA',
): Promise<Actividad> {
  const { data } = await http.patch<Actividad>(`${base(proyectoId)}/actividades/${actividadId}/estado`, {
    estado,
  });
  return data;
}

/** Actividad discreta: el técnico responsable marca si la sesión ya se realizó. */
export async function marcarSesion(
  proyectoId: string,
  actividadId: string,
  sesionId: string,
  realizada: boolean,
): Promise<Actividad> {
  const { data } = await http.patch<Actividad>(`${base(proyectoId)}/actividades/${actividadId}/sesiones/${sesionId}`, {
    realizada,
  });
  return data;
}

/** Administrador: agrega fechas de sesión a una actividad discreta. */
export async function agregarSesiones(
  proyectoId: string,
  actividadId: string,
  fechas: string[],
): Promise<Sesion[]> {
  const { data } = await http.post<Sesion[]>(`${base(proyectoId)}/actividades/${actividadId}/sesiones`, { fechas });
  return data;
}

export async function crearTarea(
  proyectoId: string,
  actividadId: string,
  dto: { nombre: string; fechaLimite?: string; responsableId?: string; peso?: number },
): Promise<Tarea> {
  const { data } = await http.post<Tarea>(`${base(proyectoId)}/actividades/${actividadId}/tareas`, dto);
  return data;
}

export async function cambiarEstadoTarea(proyectoId: string, tareaId: string, estado: EstadoTarea): Promise<Tarea> {
  const { data } = await http.patch<Tarea>(`${base(proyectoId)}/tareas/${tareaId}`, { estado });
  return data;
}
export interface DatosTarea {
  /** Descripción breve de lo que hay que hacer. */
  nombre: string;
  responsableId?: string | null;
  fechaLimite?: string | null;
  /** Peso en el avance de la actividad. Si se omite al crear, partes iguales Σ=100. */
  peso?: number | null;
}

export async function editarTarea(proyectoId: string, tareaId: string, dto: Partial<DatosTarea> & { estado?: EstadoTarea }): Promise<Tarea> {
  const { data } = await http.patch<Tarea>(`${base(proyectoId)}/tareas/${tareaId}`, dto);
  return data;
}

export async function eliminarTarea(proyectoId: string, tareaId: string): Promise<void> {
  await http.delete(`${base(proyectoId)}/tareas/${tareaId}`);
}