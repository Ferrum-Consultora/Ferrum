import type { EstadoProyecto } from '../entities/proyecto.entity';
import type { Moneda } from '../presupuesto';

/** Una fila del listado de proyectos. */
export interface ProyectoResumen {
  id: string;
  codigo: string;
  nombre: string;
  estado: EstadoProyecto;
  /** NUMERIC(14,2) como texto, para no perder precisión. */
  presupuestoTotal: string;
  moneda: Moneda;
  fechaInicio: string;
  fechaFin: string;
  /**
   * Cumplimiento formal del proyecto (0–100): rollup de indicadores con avances aprobados
   * (`proyectos.cumplimiento_pct`). Es el que usan las cuotas de desembolso.
   */
  cumplimientoIndicadoresPct: string;
  /**
   * Avance operativo de trabajo (0–100): promedio de `actividades.cumplimiento_pct`.
   * No habilita cuotas ni sustituye el cumplimiento formal.
   */
  avanceTrabajoPct: string;
  /** % de ejecución financiera (gastado / presupuesto). */
  ejecucionPct: number;
  /** Técnicos con asignación vigente. */
  equipoActivo: number;
  /** Nombres de quienes supervisan el proyecto, separados por coma (vacío si todavía no tiene). */
  supervisores: string | null;
}

export interface ListaProyectos {
  items: ProyectoResumen[];
  total: number;
  page: number;
  limit: number;
}

/** Indicadores de la cartera visible para el usuario (el Técnico solo cuenta sus proyectos). */
export interface ResumenCartera {
  totalProyectos: number;
  porEstado: Record<EstadoProyecto, number>;
  /** Suma de presupuestos en bolivianos, como texto. */
  presupuestoBob: string;
  /** Técnicos distintos con asignación vigente en esos proyectos. */
  tecnicosActivos: number;
  /** Actividades de esos proyectos (el Técnico solo cuenta las suyas). */
  actividades: ResumenActividades;
  /** Promedio del avance de esas actividades (0 a 100), como texto. */
  avancePromedio: string;
}

export interface ResumenActividades {
  total: number;
  completadas: number;
  enCurso: number;
  pendientes: number;
  /** No completadas y con la fecha de fin ya vencida. */
  retrasadas: number;
}