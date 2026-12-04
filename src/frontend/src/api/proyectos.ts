import { http } from './http';

/** Enum `estado_proyecto` de PostgreSQL. */
export type EstadoProyecto = 'PLANIFICACION' | 'EN_EJECUCION' | 'PAUSADO' | 'CERRADO';

/** Enum `moneda_tipo` de PostgreSQL (RF-02 / SGP-7). */
export const MONEDAS = ['BOB', 'USD', 'EUR'] as const;
export type Moneda = (typeof MONEDAS)[number];

export interface CreateProyectoDto {
  codigo: string;
  nombre: string;
  /** Formato ISO `YYYY-MM-DD` (columna `date` en PostgreSQL). */
  fechaInicio: string;
  fechaFin: string;
  descripcion?: string;
  objetivoGeneral?: string;
}

export interface UpdateProyectoDto {
  nombre?: string;
  fechaInicio?: string;
  fechaFin?: string;
  descripcion?: string | null;
  objetivoGeneral?: string | null;
}

export interface Proyecto {
  id: string;
  codigo: string;
  nombre: string;
  fechaInicio: string;
  fechaFin: string;
  descripcion: string | null;
  objetivoGeneral: string | null;
  /** NUMERIC(14,2) como texto ("850000.50") para no perder precisión. */
  presupuestoTotal: string;
  moneda: Moneda;
  estado: EstadoProyecto;
}

/** Cuerpo de PATCH /proyectos/:id/presupuesto (RF-02). */
export interface RegistrarPresupuestoDto {
  /** Monto con hasta dos decimales, como texto: "850000.50". */
  monto: string;
  moneda: Moneda;
}

/** Cuerpo de error que devuelve la API (RFC 7807, ver ProblemDetailsFilter). */
export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail: string | string[];
  instance: string;
}

/**
 * Validación de monto en el cliente (misma regla que el backend).
 * NUMERIC(14,2) → 12 enteros y 2 decimales.
 */
export function motivoMontoInvalido(monto: string | null | undefined): string | null {
  if (monto === null || monto === undefined || monto.trim() === '') {
    return 'El monto del presupuesto es obligatorio.';
  }
  if (monto.trim().startsWith('-')) return 'El monto del presupuesto no puede ser negativo.';
  if (!/^\d+(\.\d+)?$/.test(monto)) {
    return 'El monto del presupuesto debe ser un número con punto decimal (p. ej. 850000.50).';
  }
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(monto)) {
    return 'El monto del presupuesto admite como máximo 12 dígitos enteros y 2 decimales.';
  }
  return null;
}

export async function crearProyecto(dto: CreateProyectoDto): Promise<Proyecto> {
  const { data } = await http.post<Proyecto>('/proyectos', dto);
  return data;
}

export async function obtenerProyecto(id: string): Promise<Proyecto> {
  const { data } = await http.get<Proyecto>(`/proyectos/${id}`);
  return data;
}

export async function actualizarProyecto(id: string, dto: UpdateProyectoDto): Promise<Proyecto> {
  const { data } = await http.patch<Proyecto>(`/proyectos/${id}`, dto);
  return data;
}

export async function eliminarProyecto(id: string): Promise<void> {
  await http.delete(`/proyectos/${id}`);
}

export async function actualizarEstado(id: string, nuevoEstado: EstadoProyecto): Promise<Proyecto> {
  const { data } = await http.patch<Proyecto>(`/proyectos/${id}/estado`, { estado: nuevoEstado });
  return data;
}

/** RF-02 / CP-02 / SGP-7: registra el presupuesto total aprobado con su moneda. */
export async function registrarPresupuesto(id: string, dto: RegistrarPresupuestoDto): Promise<Proyecto> {
  const { data } = await http.patch<Proyecto>(`/proyectos/${id}/presupuesto`, dto);
  return data;
}

/** Una fila del listado de proyectos (GET /proyectos). */
export interface ProyectoResumen {
  id: string;
  codigo: string;
  nombre: string;
  estado: EstadoProyecto;
  presupuestoTotal: string;
  moneda: Moneda;
  fechaInicio: string;
  fechaFin: string;
  /**
   * Cumplimiento formal (0–100): indicadores con avances aprobados.
   * Es el que usan las cuotas de desembolso.
   */
  cumplimientoIndicadoresPct: string | number;
  /** Avance de trabajo operativo (0–100): promedio de actividades. No habilita cuotas. */
  avanceTrabajoPct: string | number;
  /** % de avance financiero (gastado / presupuesto × 100). */
  ejecucionPct: number;
  /** Técnicos con asignación vigente. */
  equipoActivo: number;
  /** Quienes supervisan el proyecto, separados por coma; null si todavía no tiene. */
  supervisores: string | null;
}

export interface ListaProyectos {
  items: ProyectoResumen[];
  total: number;
  page: number;
  limit: number;
}

export interface FiltrosProyectos {
  q?: string;
  estado?: EstadoProyecto;
  page?: number;
  limit?: number;
}

/** Indicadores de la cartera visible para el usuario (GET /proyectos/resumen). */
export interface ResumenCartera {
  totalProyectos: number;
  porEstado: Record<EstadoProyecto, number>;
  presupuestoBob: string;
  tecnicosActivos: number;
  /** Actividades de esos proyectos (el Técnico solo cuenta las suyas). */
  actividades: { total: number; completadas: number; enCurso: number; pendientes: number; retrasadas: number };
  /** Promedio del avance de esas actividades, 0 a 100 (llega como texto). */
  avancePromedio: string;
}

/** RF-04: el Técnico solo recibe los proyectos donde está asignado. */
export async function listarProyectos(filtros: FiltrosProyectos = {}): Promise<ListaProyectos> {
  const { data } = await http.get<ListaProyectos>('/proyectos', { params: filtros });
  return data;
}

export async function obtenerResumen(): Promise<ResumenCartera> {
  const { data } = await http.get<ResumenCartera>('/proyectos/resumen');
  return data;
}