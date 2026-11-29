import type { EstadoTramo } from './entities/tramo.entity';
import type { TipoCondicion } from './entities/tramo-condicion.entity';

export interface CondicionVista {
  id: string;
  tipo: TipoCondicion;
  iovId: string | null;
  resultadoId: string | null;
  /** «I.O.V. 1.2», «R.1» o el código del proyecto. */
  codigo: string;
  nombre: string;
  umbralPct: number;
  /** Cumplimiento actual del indicador, resultado o proyecto. */
  actualPct: number;
  cumplida: boolean;
}

export interface TramoVista {
  id: string;
  numero: number;
  descripcion: string | null;
  /** Bolivianos, "150000.00". */
  monto: string;
  /** Parte del presupuesto del proyecto. */
  porcentaje: number;
  fechaPrevista: string | null;
  estado: EstadoTramo;
  habilitadoAt: string | null;
  desembolsadoAt: string | null;
  condiciones: CondicionVista[];
}

/** SGP-84: los tramos de un proyecto con lo asignado y lo que queda del presupuesto. */
export interface TramosProyecto {
  proyecto: { id: string; codigo: string; nombre: string; estado: string; cumplimientoPct: number };
  presupuesto: string;
  asignado: string;
  sinAsignar: string;
  tramos: TramoVista[];
}