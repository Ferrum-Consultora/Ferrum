/** SGP-117: lo que la pestaña financiera del proyecto muestra. Montos en bolivianos como texto "1500.00". */
export interface ComprobanteVista {
  id: string;
  nombreOriginal: string;
  mime: string;
  tamanoBytes: number;
}

export interface DesembolsoVista {
  id: string;
  tramo: { id: string; numero: number; monto: string };
  monto: string;
  fecha: string;
  registradoPor: { id: string; nombre: string };
  createdAt: string;
  comprobante: ComprobanteVista | null;
}

export interface GastoVista {
  id: string;
  actividad: { id: string; codigo: string; nombre: string };
  monto: string;
  fecha: string;
  concepto: string;
  registradoPor: { id: string; nombre: string };
  createdAt: string;
  comprobante: ComprobanteVista | null;
}

export interface GastoPorActividad {
  actividad: { id: string; codigo: string; nombre: string };
  gastado: string;
  /** Parte del total gastado del proyecto. */
  porcentaje: number;
}

export interface FinanzasProyecto {
  proyecto: { id: string; codigo: string; nombre: string; estado: string; fechaInicio: string };
  presupuesto: string;
  desembolsado: string;
  gastado: string;
  /** Desembolsado − gastado: lo que se puede gastar todavía (RN-07). */
  saldo: string;
  /** % de ejecución presupuestaria: gastado sobre el presupuesto. */
  ejecucionPct: number;
  /** Desembolsado sobre el presupuesto. */
  desembolsadoPct: number;
  porActividad: GastoPorActividad[];
  desembolsos: DesembolsoVista[];
  gastos: GastoVista[];
}