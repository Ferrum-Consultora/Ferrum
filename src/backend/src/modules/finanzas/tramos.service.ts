import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { Proyecto } from '../proyectos/entities/proyecto.entity';
import { CondicionDto, CrearTramoDto, EditarTramoDto } from './dto/tramo.dto';
import { Tramo } from './entities/tramo.entity';
import { TramoCondicion } from './entities/tramo-condicion.entity';
import { habilitarTramos } from './habilitacion-tramos';
import type { CondicionVista, TramosProyecto, TramoVista } from './tramos.types';
import { aCentavos, bolivianos, deCentavos, porcentaje } from './utils/monto';

/**
 * SGP-84: tramos de desembolso. El Administrador define cuánto entrega el financiador en cada tramo y
 * con qué condición; el sistema los habilita solos, en orden, cuando el cumplimiento llega al umbral.
 */
@Injectable()
export class TramosService {
  constructor(
    private readonly ds: DataSource,
    @InjectRepository(Proyecto) private readonly proyectos: Repository<Proyecto>,
  ) {}

  async listar(proyectoId: string): Promise<TramosProyecto> {
    const p = await this.proyecto(proyectoId);
    const tramos = await this.ds.getRepository(Tramo).find({ where: { proyectoId }, order: { numero: 'ASC' } });
    const condiciones = await this.condicionesVista(tramos.map((t) => t.id), proyectoId);
    const presupuesto = aCentavos(p.presupuestoTotal);
    const asignado = tramos.reduce((s, t) => s + aCentavos(t.monto), 0n);
    return {
      proyecto: { id: p.id, codigo: p.codigo, nombre: p.nombre, estado: p.estado, cumplimientoPct: Number(p.cumplimientoPct) },
      presupuesto: deCentavos(presupuesto),
      asignado: deCentavos(asignado),
      sinAsignar: deCentavos(presupuesto - asignado),
      tramos: tramos.map((t) => this.vista(t, presupuesto, condiciones.get(t.id) ?? [])),
    };
  }

  /** CP-29: el tramo nace Pendiente; si no tiene condiciones o ya se cumplen, se habilita en el acto. */
  async crear(proyectoId: string, dto: CrearTramoDto): Promise<TramoVista> {
    const id = await this.ds.transaction(async (m) => {
      const p = await this.proyectoParaEditar(m, proyectoId);
      await this.validarMonto(m, p, aCentavos(dto.monto), null);
      this.validarFecha(p, dto.fechaPrevista);
      const condiciones = await this.validarCondiciones(m, proyectoId, dto.condiciones ?? []);

      const [{ siguiente }] = await m.query(`SELECT COALESCE(MAX(numero), 0) + 1 AS siguiente FROM tramos WHERE proyecto_id = $1`, [proyectoId]);
      const tramo = await m.save(
        Tramo,
        m.create(Tramo, {
          proyectoId,
          numero: siguiente,
          monto: deCentavos(aCentavos(dto.monto)),
          descripcion: dto.descripcion ?? null,
          fechaPrevista: dto.fechaPrevista ?? null,
        }),
      );
      await this.guardarCondiciones(m, tramo.id, condiciones);
      await habilitarTramos(m, proyectoId);
      return tramo.id;
    });
    return this.uno(proyectoId, id);
  }

  async editar(proyectoId: string, tramoId: string, dto: EditarTramoDto): Promise<TramoVista> {
    await this.ds.transaction(async (m) => {
      const p = await this.proyectoParaEditar(m, proyectoId);
      const tramo = await this.tramoPendiente(m, proyectoId, tramoId);
      if (dto.monto !== undefined) {
        await this.validarMonto(m, p, aCentavos(dto.monto), tramo.id);
        tramo.monto = deCentavos(aCentavos(dto.monto));
      }
      if (dto.fechaPrevista !== undefined) {
        this.validarFecha(p, dto.fechaPrevista);
        tramo.fechaPrevista = dto.fechaPrevista;
      }
      if (dto.descripcion !== undefined) tramo.descripcion = dto.descripcion;
      await m.save(Tramo, tramo);
      if (dto.condiciones !== undefined) {
        const condiciones = await this.validarCondiciones(m, proyectoId, dto.condiciones);
        await m.delete(TramoCondicion, { tramoId: tramo.id });
        await this.guardarCondiciones(m, tramo.id, condiciones);
      }
      await habilitarTramos(m, proyectoId);
    });
    return this.uno(proyectoId, tramoId);
  }

  /** Solo un tramo pendiente. Si era el que bloqueaba a los siguientes, estos pueden habilitarse. */
  async eliminar(proyectoId: string, tramoId: string): Promise<void> {
    await this.ds.transaction(async (m) => {
      await this.proyectoParaEditar(m, proyectoId);
      const tramo = await this.tramoPendiente(m, proyectoId, tramoId);
      await m.remove(Tramo, tramo);
      await habilitarTramos(m, proyectoId);
    });
  }

  // ---------------------------------------------------------------- reglas

  private async proyecto(id: string): Promise<Proyecto> {
    const p = await this.proyectos.findOne({ where: { id } });
    if (!p) throw new NotFoundException('El proyecto no existe.');
    return p;
  }

  /** Bloquea el proyecto: dos cambios de tramos a la vez se atienden uno tras otro. */
  private async proyectoParaEditar(m: EntityManager, id: string): Promise<Proyecto> {
    const p = await m.findOne(Proyecto, { where: { id }, lock: { mode: 'pessimistic_write' } });
    if (!p) throw new NotFoundException('El proyecto no existe.');
    if (p.estado === 'CERRADO') throw new UnprocessableEntityException('El proyecto está cerrado: sus tramos ya no se modifican (RN-09).');
    if (aCentavos(p.presupuestoTotal) === 0n) {
      throw new UnprocessableEntityException('Registra primero el presupuesto del proyecto: los tramos se reparten sobre él.');
    }
    return p;
  }

  private async tramoPendiente(m: EntityManager, proyectoId: string, tramoId: string): Promise<Tramo> {
    const tramo = await m.findOne(Tramo, { where: { id: tramoId, proyectoId } });
    if (!tramo) throw new NotFoundException('El tramo no existe.');
    if (tramo.estado !== 'PENDIENTE') {
      throw new UnprocessableEntityException(`El tramo ${tramo.numero} ya está ${tramo.estado.toLowerCase()}: no se modifica ni se elimina.`);
    }
    return tramo;
  }

  /** RN-06: la suma de los tramos no puede pasar del presupuesto. */
  private async validarMonto(m: EntityManager, p: Proyecto, monto: bigint, excluir: string | null): Promise<void> {
    const [{ suma }] = await m.query(
      `SELECT COALESCE(SUM(monto), 0)::text AS suma FROM tramos WHERE proyecto_id = $1 AND id IS DISTINCT FROM $2`,
      [p.id, excluir],
    );
    const presupuesto = aCentavos(p.presupuestoTotal);
    const disponible = presupuesto - aCentavos(suma);
    if (monto > disponible) {
      throw new UnprocessableEntityException(
        `La suma de los tramos supera el presupuesto (${bolivianos(presupuesto)}): quedan ${bolivianos(disponible)} sin asignar.`,
      );
    }
  }

  private validarFecha(p: Proyecto, fecha: string | undefined): void {
    if (fecha && (fecha < p.fechaInicio || fecha > p.fechaFin)) {
      throw new UnprocessableEntityException(`La fecha prevista debe caer dentro del proyecto (${p.fechaInicio} a ${p.fechaFin}).`);
    }
  }

  /** Cada condición apunta a algo de ESTE proyecto, según su tipo, y no se repite. */
  private async validarCondiciones(m: EntityManager, proyectoId: string, condiciones: CondicionDto[]): Promise<CondicionDto[]> {
    const vistas = new Set<string>();
    for (const c of condiciones) {
      if (c.tipo === 'IOV' && (!c.iovId || c.resultadoId)) throw new UnprocessableEntityException('Una condición de indicador lleva iovId (y no resultadoId).');
      if (c.tipo === 'RESULTADO' && (!c.resultadoId || c.iovId)) throw new UnprocessableEntityException('Una condición de resultado lleva resultadoId (y no iovId).');
      if (c.tipo === 'PROYECTO' && (c.iovId || c.resultadoId)) throw new UnprocessableEntityException('Una condición de proyecto no lleva iovId ni resultadoId.');
      const clave = `${c.tipo}:${c.iovId ?? c.resultadoId ?? ''}`;
      if (vistas.has(clave)) throw new UnprocessableEntityException('Hay dos condiciones sobre lo mismo: deja una sola.');
      vistas.add(clave);
      if (c.tipo === 'IOV') {
        const [i] = await m.query(`SELECT 1 FROM iov i JOIN resultados r ON r.id = i.resultado_id WHERE i.id = $1 AND r.proyecto_id = $2`, [c.iovId, proyectoId]);
        if (!i) throw new NotFoundException('El indicador de la condición no existe en este proyecto.');
      }
      if (c.tipo === 'RESULTADO') {
        const [r] = await m.query(`SELECT 1 FROM resultados WHERE id = $1 AND proyecto_id = $2`, [c.resultadoId, proyectoId]);
        if (!r) throw new NotFoundException('El resultado de la condición no existe en este proyecto.');
      }
    }
    return condiciones;
  }

  private async guardarCondiciones(m: EntityManager, tramoId: string, condiciones: CondicionDto[]): Promise<void> {
    if (!condiciones.length) return;
    await m.save(
      TramoCondicion,
      condiciones.map((c) => m.create(TramoCondicion, { tramoId, tipo: c.tipo, iovId: c.iovId ?? null, resultadoId: c.resultadoId ?? null, umbralPct: c.umbralPct })),
    );
  }

  // ---------------------------------------------------------------- vistas

  private async uno(proyectoId: string, tramoId: string): Promise<TramoVista> {
    const lista = await this.listar(proyectoId);
    const t = lista.tramos.find((x) => x.id === tramoId);
    if (!t) throw new NotFoundException('El tramo no existe.');
    return t;
  }

  private async condicionesVista(tramoIds: string[], proyectoId: string): Promise<Map<string, CondicionVista[]>> {
    const mapa = new Map<string, CondicionVista[]>();
    if (!tramoIds.length) return mapa;
    const filas: Array<Record<string, unknown>> = await this.ds.query(
      `SELECT c.id, c.tramo_id, c.tipo, c.iov_id, c.resultado_id, c.umbral_pct,
              CASE c.tipo WHEN 'IOV' THEN i.codigo WHEN 'RESULTADO' THEN r.codigo ELSE p.codigo END AS codigo,
              CASE c.tipo WHEN 'IOV' THEN i.descripcion WHEN 'RESULTADO' THEN r.descripcion ELSE 'Proyecto completo' END AS nombre,
              CASE c.tipo WHEN 'IOV' THEN i.cumplimiento_pct WHEN 'RESULTADO' THEN r.cumplimiento_pct ELSE p.cumplimiento_pct END AS actual
         FROM tramo_condiciones c
         LEFT JOIN iov i        ON i.id = c.iov_id
         LEFT JOIN resultados r ON r.id = c.resultado_id
         JOIN proyectos p       ON p.id = $2
        WHERE c.tramo_id = ANY($1)
        ORDER BY c.created_at, c.id`,
      [tramoIds, proyectoId],
    );
    for (const f of filas) {
      const actual = Number(f.actual);
      const umbral = Number(f.umbral_pct);
      const lista = mapa.get(String(f.tramo_id)) ?? [];
      lista.push({
        id: String(f.id),
        tipo: f.tipo as CondicionVista['tipo'],
        iovId: f.iov_id ? String(f.iov_id) : null,
        resultadoId: f.resultado_id ? String(f.resultado_id) : null,
        codigo: String(f.codigo),
        nombre: String(f.nombre),
        umbralPct: umbral,
        actualPct: actual,
        cumplida: actual >= umbral,
      });
      mapa.set(String(f.tramo_id), lista);
    }
    return mapa;
  }

  private vista(t: Tramo, presupuesto: bigint, condiciones: CondicionVista[]): TramoVista {
    return {
      id: t.id,
      numero: t.numero,
      descripcion: t.descripcion,
      monto: deCentavos(aCentavos(t.monto)),
      porcentaje: porcentaje(aCentavos(t.monto), presupuesto),
      fechaPrevista: t.fechaPrevista,
      estado: t.estado,
      habilitadoAt: t.habilitadoAt ? t.habilitadoAt.toISOString() : null,
      desembolsadoAt: t.desembolsadoAt ? t.desembolsadoAt.toISOString() : null,
      condiciones,
    };
  }
}