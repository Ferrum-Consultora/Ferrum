import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import type { UsuarioAutenticado } from '../../auth/types/auth.types';
import { Proyecto } from '../../proyectos/entities/proyecto.entity';
import { ProyectoEquipo } from '../../proyectos/entities/proyecto-equipo.entity';
import { RolUsuario } from '../../proyectos/entities/usuario.entity';
import { CambiarEstadoActividadDto, CrearActividadDto, EditarActividadDto } from '../dto/actividad.dto';
import { Actividad } from '../entities/actividad.entity';
import { ActividadSesion } from '../entities/actividad-sesion.entity';
import { Iov } from '../entities/iov.entity';
import { Resultado } from '../entities/resultado.entity';
import { Tarea } from '../entities/tarea.entity';
import { codigoPg, esViolacionFk } from '../utils/errores-pg';
import { esFechaValida, estadoSinRetraso, hoyIso } from '../utils/estado-efectivo';
import { pesosAlAgregar, pesosAlFijar, pesosTrasEliminar, redondearPeso } from '../utils/pesos';

const MSG_DUPLICADA = 'Ya existe una actividad con ese código en el resultado.';

/**
 * RF-08, RF-09, RF-13 y RF-25: actividades de un resultado, con su cronograma y su técnico responsable.
 * - CONTINUA: corre de la fecha de inicio a la de fin; el técnico indica su avance o la completa.
 * - DISCRETA: ocurre en sesiones puntuales; el técnico solo marca cada sesión como realizada.
 */
@Injectable()
export class ActividadesService {
  constructor(
    @InjectRepository(Proyecto) private readonly proyectos: Repository<Proyecto>,
    @InjectRepository(Resultado) private readonly resultados: Repository<Resultado>,
    @InjectRepository(Iov) private readonly indicadores: Repository<Iov>,
    @InjectRepository(Actividad) private readonly actividades: Repository<Actividad>,
    @InjectRepository(ActividadSesion) private readonly sesiones: Repository<ActividadSesion>,
    @InjectRepository(Tarea) private readonly tareas: Repository<Tarea>,
    @InjectRepository(ProyectoEquipo) private readonly equipo: Repository<ProyectoEquipo>,
  ) {}

  async crear(proyectoId: string, resultadoId: string, dto: CrearActividadDto): Promise<Actividad> {
    const proyecto = await this.proyectoEditable(proyectoId);
    const resultado = await this.resultados.findOne({ where: { id: resultadoId, proyectoId } });
    if (!resultado) throw new NotFoundException('El resultado no existe en este proyecto.');

    this.validarFechas(dto.fechaInicio, dto.fechaFin, proyecto);
    if (dto.responsableId) await this.validarResponsable(proyectoId, dto.responsableId);
    if (dto.iovId) await this.validarIndicador(resultadoId, dto.iovId);

    const sesiones = [...new Set(dto.sesiones ?? [])].sort();
    if (dto.tipoCronograma === 'CONTINUO' && sesiones.length > 0) {
      throw new BadRequestException('Una actividad continua no lleva sesiones; solo las actividades discretas.');
    }
    if (dto.tipoCronograma === 'DISCRETO' && sesiones.length === 0) {
      throw new BadRequestException('Una actividad discreta necesita al menos una sesión programada.');
    }
    this.validarSesiones(sesiones, dto.fechaInicio, dto.fechaFin);

    const hermanos = await this.actividades.find({ where: { resultadoId }, select: { id: true, peso: true } });
    const reparto = pesosAlAgregar(hermanos.length, dto.peso);
    const { sesiones: _s, peso: _p, ...resto } = dto;
    try {
      for (let i = 0; i < hermanos.length; i++) {
        await this.actividades.update(hermanos[i]!.id, { peso: reparto.existentes[i]! });
      }
      const actividad = await this.actividades.save(
        Object.assign(new Actividad(), resto, { resultadoId, peso: reparto.nuevo }),
      );
      if (sesiones.length) {
        await this.sesiones.insert(sesiones.map((fecha) => ({ actividadId: actividad.id, fecha })));
      }
      return actividad;
    } catch (e) {
      if (codigoPg(e) === '23505') throw new ConflictException(MSG_DUPLICADA);
      throw e;
    }
  }

  async editar(proyectoId: string, actividadId: string, dto: EditarActividadDto): Promise<Actividad> {
    const proyecto = await this.proyectoEditable(proyectoId);
    const a = await this.actividad(proyectoId, actividadId);

    const pesoNuevo = dto.peso;
    Object.assign(a, dto);
    this.validarFechas(a.fechaInicio, a.fechaFin, proyecto);
    if (dto.responsableId) await this.validarResponsable(proyectoId, dto.responsableId);
    if (dto.iovId) await this.validarIndicador(a.resultadoId, dto.iovId);
    if (a.tipoCronograma === 'DISCRETO') {
      const existentes = await this.sesiones.find({ where: { actividadId } });
      this.validarSesiones(existentes.map((s) => s.fecha), a.fechaInicio, a.fechaFin);
    }
    // Si se amplió el plazo de una actividad que estaba retrasada, deja de estarlo
    if (a.estado === 'RETRASADA' && a.fechaFin >= hoyIso()) a.estado = estadoSinRetraso(a.cumplimientoPct);
    try {
      const guardada = await this.actividades.save(a);
      if (pesoNuevo !== undefined) {
        await this.fijarPeso(guardada.resultadoId, guardada.id, pesoNuevo);
        return await this.actividades.findOneByOrFail({ id: guardada.id });
      }
      return guardada;
    } catch (e) {
      if (codigoPg(e) === '23505') throw new ConflictException(MSG_DUPLICADA);
      throw e;
    }
  }

  async eliminar(proyectoId: string, actividadId: string): Promise<void> {
    await this.proyectoEditable(proyectoId);
    const a = await this.actividad(proyectoId, actividadId);
    const resultadoId = a.resultadoId;
    try {
      await this.actividades.delete(a.id);
      await this.igualarPesos(resultadoId);
    } catch (e) {
      if (esViolacionFk(e)) {
        throw new ConflictException('No se puede eliminar la actividad: tiene tareas o avances asociados.');
      }
      throw e;
    }
  }

  /** Administrador: agrega fechas a una actividad discreta. */
  async agregarSesiones(proyectoId: string, actividadId: string, fechas: string[]): Promise<ActividadSesion[]> {
    await this.proyectoEditable(proyectoId);
    const a = await this.actividad(proyectoId, actividadId);
    if (a.tipoCronograma !== 'DISCRETO') {
      throw new UnprocessableEntityException('Solo las actividades discretas tienen sesiones.');
    }
    const nuevas = [...new Set(fechas)].sort();
    this.validarSesiones(nuevas, a.fechaInicio, a.fechaFin);
    const ya = new Set((await this.sesiones.find({ where: { actividadId } })).map((s) => s.fecha));
    const repetidas = nuevas.filter((f) => ya.has(f));
    if (repetidas.length) throw new ConflictException(`Ya hay una sesión el ${repetidas.join(', ')}.`);

    await this.sesiones.insert(nuevas.map((fecha) => ({ actividadId, fecha })));
    await this.recalcular(a);
    return this.sesiones.find({ where: { actividadId }, order: { fecha: 'ASC' } });
  }

  /** El técnico responsable (o el Administrador) marca si la sesión ya se realizó. */
  async marcarSesion(
    proyectoId: string,
    actividadId: string,
    sesionId: string,
    realizada: boolean,
    usuario: UsuarioAutenticado,
  ): Promise<Actividad> {
    await this.proyectoEditable(proyectoId);
    const a = await this.actividad(proyectoId, actividadId);
    this.verificarPermiso(usuario, a);
    const s = await this.sesiones.findOne({ where: { id: sesionId, actividadId } });
    if (!s) throw new NotFoundException('La sesión no existe en esta actividad.');

    await this.sesiones.update(s.id, {
      realizada,
      realizadaAt: realizada ? new Date() : null,
      realizadaPor: realizada ? usuario.id : null,
    });
    return this.recalcular(a);
  }

  /**
   * Actualiza estado de una actividad CONTINUA.
   * El % manual sin respaldo está prohibido: se calcula por tareas ponderadas,
   * o vía avance con evidencia aprobada (ver AvancesService).
   */
  async cambiarEstado(
    proyectoId: string,
    actividadId: string,
    dto: CambiarEstadoActividadDto,
    usuario: UsuarioAutenticado,
  ): Promise<Actividad> {
    await this.proyectoEditable(proyectoId);
    const a = await this.actividad(proyectoId, actividadId);
    this.verificarPermiso(usuario, a);
    if (a.tipoCronograma === 'DISCRETO') {
      throw new UnprocessableEntityException('El avance de una actividad discreta se marca sesión por sesión.');
    }
    if (dto.cumplimientoPct !== undefined) {
      throw new UnprocessableEntityException(
        'No se puede indicar el % a mano. Completa tareas ponderadas o envía un avance con evidencia para revisión.',
      );
    }

    const nTareas = await this.tareas.count({ where: { actividadId: a.id } });
    const estado = dto.estado;
    if (nTareas > 0 && estado === 'COMPLETADA') {
      throw new UnprocessableEntityException('Con tareas, completa cada una para llegar al 100 % de la actividad.');
    }
    if (nTareas === 0 && estado === 'COMPLETADA') {
      throw new UnprocessableEntityException(
        'Sin tareas, el 100 % se alcanza enviando un avance con evidencia para revisión del supervisor o administrador.',
      );
    }

    a.estado = estado;
    if (estado === 'PENDIENTE') a.cumplimientoPct = 0;
    const hoy = hoyIso();
    if (estado === 'PENDIENTE') {
      a.fechaRealInicio = null;
      a.fechaRealFin = null;
    } else {
      a.fechaRealInicio = a.fechaRealInicio ?? hoy;
      a.fechaRealFin = estado === 'COMPLETADA' ? (a.fechaRealFin ?? hoy) : null;
    }
    return this.actividades.save(a);
  }

  /** Recalcula el % de la actividad desde tareas ponderadas (CONTINUO) o sesiones (DISCRETO). */
  async recalcularAvance(actividadId: string): Promise<Actividad> {
    const a = await this.actividades.findOne({ where: { id: actividadId } });
    if (!a) throw new NotFoundException('La actividad no existe.');
    if (a.tipoCronograma === 'DISCRETO') return this.recalcular(a);
    return this.recalcularDesdeTareas(a);
  }

  /** Aplica un % aprobado por evidencia (solo CONTINUO sin tareas, o como tope documentado). */
  async aplicarAvanceAprobado(actividadId: string, pct: number): Promise<Actividad> {
    const a = await this.actividades.findOne({ where: { id: actividadId } });
    if (!a) throw new NotFoundException('La actividad no existe.');
    if (a.tipoCronograma === 'DISCRETO') {
      throw new UnprocessableEntityException('Una actividad discreta no recibe % por evidencia; marca sesiones.');
    }
    const nTareas = await this.tareas.count({ where: { actividadId } });
    if (nTareas > 0) {
      throw new UnprocessableEntityException('Esta actividad tiene tareas: el % sale de completarlas.');
    }
    const valor = redondearPeso(Math.min(100, Math.max(0, pct)));
    a.cumplimientoPct = valor;
    a.estado = valor >= 100 ? 'COMPLETADA' : valor > 0 ? 'EN_CURSO' : 'PENDIENTE';
    const hoy = hoyIso();
    a.fechaRealInicio = a.fechaRealInicio ?? (valor > 0 ? hoy : null);
    a.fechaRealFin = valor >= 100 ? hoy : null;
    return this.actividades.save(a);
  }

  async igualarPesos(resultadoId: string): Promise<void> {
    const hermanos = await this.actividades.find({ where: { resultadoId }, order: { codigo: 'ASC' } });
    const pesos = pesosTrasEliminar(hermanos.length);
    for (let i = 0; i < hermanos.length; i++) {
      await this.actividades.update(hermanos[i]!.id, { peso: pesos[i]! });
    }
  }

  private async fijarPeso(resultadoId: string, actividadId: string, peso: number): Promise<void> {
    const hermanos = await this.actividades.find({ where: { resultadoId }, order: { codigo: 'ASC' } });
    const idx = hermanos.findIndex((h) => h.id === actividadId);
    const pesos = pesosAlFijar(hermanos.map((h) => Number(h.peso)), idx, peso);
    for (let i = 0; i < hermanos.length; i++) {
      await this.actividades.update(hermanos[i]!.id, { peso: pesos[i]! });
    }
  }

  private async recalcularDesdeTareas(a: Actividad): Promise<Actividad> {
    const todas = await this.tareas.find({ where: { actividadId: a.id } });
    if (!todas.length) return a;
    const pesoTotal = todas.reduce((s, t) => s + Number(t.peso), 0);
    const hecho = todas.filter((t) => t.estado === 'COMPLETADA').reduce((s, t) => s + Number(t.peso), 0);
    const pct = pesoTotal > 0 ? redondearPeso((hecho / pesoTotal) * 100) : 0;
    a.cumplimientoPct = pct;
    a.estado = pct >= 100 ? 'COMPLETADA' : pct > 0 ? 'EN_CURSO' : 'PENDIENTE';
    const hoy = hoyIso();
    if (pct <= 0) {
      a.fechaRealInicio = null;
      a.fechaRealFin = null;
    } else {
      a.fechaRealInicio = a.fechaRealInicio ?? hoy;
      a.fechaRealFin = pct >= 100 ? (a.fechaRealFin ?? hoy) : null;
    }
    return this.actividades.save(a);
  }

  /** Estado y % de una actividad discreta a partir de sus sesiones realizadas. */
  private async recalcular(a: Actividad): Promise<Actividad> {
    const todas = await this.sesiones.find({ where: { actividadId: a.id } });
    const realizadas = todas.filter((s) => s.realizada).map((s) => s.fecha).sort();
    const hechas = realizadas.length;
    const completa = todas.length > 0 && hechas === todas.length;
    a.cumplimientoPct = todas.length ? Math.round((hechas / todas.length) * 10000) / 100 : 0;
    a.estado = completa ? 'COMPLETADA' : hechas > 0 ? 'EN_CURSO' : 'PENDIENTE';
    a.fechaRealInicio = realizadas[0] ?? null;
    a.fechaRealFin = completa ? realizadas[hechas - 1] : null;
    return this.actividades.save(a);
  }

  private verificarPermiso(usuario: UsuarioAutenticado, a: Actividad): void {
    const esAdmin = usuario.rol === RolUsuario.ADMINISTRADOR;
    const esResponsable = usuario.rol === RolUsuario.TECNICO && a.responsableId === usuario.id;
    if (!esAdmin && !esResponsable) {
      throw new ForbiddenException('Solo el Administrador o el técnico responsable de la actividad puede actualizarla.');
    }
  }

  private validarFechas(inicio: string, fin: string, proyecto: Proyecto): void {
    if (!esFechaValida(inicio) || !esFechaValida(fin)) throw new BadRequestException('Las fechas no son válidas.');
    if (fin < inicio) throw new BadRequestException('La fecha de fin no puede ser anterior a la de inicio.');
    if (inicio < proyecto.fechaInicio || fin > proyecto.fechaFin) {
      throw new UnprocessableEntityException(
        `Las fechas deben estar dentro del periodo del proyecto (${proyecto.fechaInicio} a ${proyecto.fechaFin}).`,
      );
    }
  }

  private validarSesiones(fechas: string[], inicio: string, fin: string): void {
    for (const f of fechas) {
      if (!esFechaValida(f)) throw new BadRequestException(`La sesión "${f}" no es una fecha válida.`);
      if (f < inicio || f > fin) {
        throw new UnprocessableEntityException(`La sesión del ${f} está fuera del cronograma de la actividad (${inicio} a ${fin}).`);
      }
    }
  }

  /** CP-25: solo un técnico vigente del equipo puede ser responsable. */
  private async validarResponsable(proyectoId: string, usuarioId: string): Promise<void> {
    const miembro = await this.equipo.findOne({
      where: { proyectoId, usuarioId, retiradoAt: IsNull() },
      relations: { usuario: true },
    });
    if (!miembro?.usuario || miembro.usuario.rol !== RolUsuario.TECNICO || !miembro.usuario.activo || miembro.usuario.deletedAt) {
      throw new UnprocessableEntityException('El responsable debe ser un técnico activo del equipo del proyecto.');
    }
  }

  private async validarIndicador(resultadoId: string, iovId: string): Promise<void> {
    const ok = await this.indicadores.exists({ where: { id: iovId, resultadoId } });
    if (!ok) throw new UnprocessableEntityException('El indicador debe pertenecer al mismo resultado que la actividad.');
  }

  private async proyectoEditable(proyectoId: string): Promise<Proyecto> {
    const p = await this.proyectos.findOne({ where: { id: proyectoId } });
    if (!p) throw new NotFoundException('El proyecto no existe.');
    if (p.estado === 'CERRADO') throw new UnprocessableEntityException('Un proyecto cerrado no admite cambios en su marco lógico (RN-09).');
    return p;
  }

  /** Actividad que pertenece al proyecto (a través de su resultado). */
  async actividad(proyectoId: string, actividadId: string): Promise<Actividad> {
    const resultados = await this.resultados.find({ where: { proyectoId }, select: { id: true } });
    const a = await this.actividades.findOne({
      where: { id: actividadId, resultadoId: In(resultados.map((r) => r.id)) },
    });
    if (!a) throw new NotFoundException('La actividad no existe en este proyecto.');
    return a;
  }
}