import { ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import type { UsuarioAutenticado } from '../../auth/types/auth.types';
import { Proyecto } from '../../proyectos/entities/proyecto.entity';
import { ProyectoEquipo } from '../../proyectos/entities/proyecto-equipo.entity';
import { RolUsuario } from '../../proyectos/entities/usuario.entity';
import { CrearTareaDto, EditarTareaDto } from '../dto/tarea.dto';
import { Actividad } from '../entities/actividad.entity';
import { Tarea } from '../entities/tarea.entity';
import { esFechaValida } from '../utils/estado-efectivo';
import { pesosAlAgregar, pesosTrasEliminar } from '../utils/pesos';
import { ActividadesService } from './actividades.service';

/**
 * RF-24: tareas en que se subdivide una actividad ("hablar con los jefes de manzana", "hacer encuestas"…).
 * Las crea el Administrador o el técnico responsable de la actividad. El responsable de la tarea también puede actualizarla.
 */
@Injectable()
export class TareasService {
  constructor(
    @InjectRepository(Proyecto) private readonly proyectos: Repository<Proyecto>,
    @InjectRepository(Tarea) private readonly tareas: Repository<Tarea>,
    @InjectRepository(Actividad) private readonly actividades: Repository<Actividad>,
    @InjectRepository(ProyectoEquipo) private readonly equipo: Repository<ProyectoEquipo>,
    private readonly actividadesService: ActividadesService,
  ) {}

  async crear(proyectoId: string, actividadId: string, dto: CrearTareaDto, usuario: UsuarioAutenticado): Promise<Tarea> {
    await this.proyectoEditable(proyectoId);
    const a = await this.actividadesService.actividad(proyectoId, actividadId);
    this.verificarPermiso(usuario, a);
    this.validarFechaLimite(dto.fechaLimite, a);
    if (dto.responsableId) await this.validarResponsable(proyectoId, dto.responsableId);
    const hermanos = await this.tareas.find({ where: { actividadId }, select: { id: true, peso: true } });
    const reparto = pesosAlAgregar(hermanos.length, dto.peso);
    for (let i = 0; i < hermanos.length; i++) {
      await this.tareas.update(hermanos[i]!.id, { peso: reparto.existentes[i]! });
    }
    const { peso: _p, ...resto } = dto;
    const creada = await this.tareas.save(this.tareas.create({ ...resto, actividadId, peso: reparto.nuevo }));
    await this.actividadesService.recalcularAvance(actividadId);
    return creada;
  }

  async editar(proyectoId: string, tareaId: string, dto: EditarTareaDto, usuario: UsuarioAutenticado): Promise<Tarea> {
    await this.proyectoEditable(proyectoId);
    const { tarea, actividad } = await this.tarea(proyectoId, tareaId);
    this.verificarPermiso(usuario, actividad, tarea);
    this.validarFechaLimite(dto.fechaLimite === undefined ? tarea.fechaLimite : dto.fechaLimite, actividad);
    if (dto.responsableId) await this.validarResponsable(proyectoId, dto.responsableId);

    Object.assign(tarea, dto);
    if (dto.estado) tarea.cerradoAt = dto.estado === 'COMPLETADA' ? (tarea.cerradoAt ?? new Date()) : null;
    const guardada = await this.tareas.save(tarea);
    if (dto.peso !== undefined) {
      const hermanos = await this.tareas.find({ where: { actividadId: actividad.id }, order: { createdAt: 'ASC' } });
      const pesos = pesosTrasEliminar(hermanos.length);
      for (let i = 0; i < hermanos.length; i++) await this.tareas.update(hermanos[i]!.id, { peso: pesos[i]! });
    }
    await this.actividadesService.recalcularAvance(actividad.id);
    return guardada;
  }

  async eliminar(proyectoId: string, tareaId: string, usuario: UsuarioAutenticado): Promise<void> {
    await this.proyectoEditable(proyectoId);
    const { tarea, actividad } = await this.tarea(proyectoId, tareaId);
    this.verificarPermiso(usuario, actividad);
    await this.tareas.delete(tarea.id);
    const hermanos = await this.tareas.find({ where: { actividadId: actividad.id }, order: { createdAt: 'ASC' } });
    const pesos = pesosTrasEliminar(hermanos.length);
    for (let i = 0; i < hermanos.length; i++) await this.tareas.update(hermanos[i]!.id, { peso: pesos[i]! });
    await this.actividadesService.recalcularAvance(actividad.id);
  }

  private validarFechaLimite(fecha: string | null | undefined, actividad: Actividad): void {
    if (fecha === undefined || fecha === null) return;
    if (!esFechaValida(fecha)) throw new UnprocessableEntityException('La fecha límite no es válida.');
    if (fecha > actividad.fechaFin) {
      throw new UnprocessableEntityException(`La fecha límite de la tarea no puede superar la fecha de fin de la actividad (${actividad.fechaFin}).`);
    }
  }

  private verificarPermiso(usuario: UsuarioAutenticado, a: Actividad, tarea?: Tarea): void {
    const esAdmin = usuario.rol === RolUsuario.ADMINISTRADOR;
    const esResponsable = usuario.rol === RolUsuario.TECNICO && (a.responsableId === usuario.id || tarea?.responsableId === usuario.id);
    if (!esAdmin && !esResponsable) {
      throw new ForbiddenException('Solo el Administrador o el técnico responsable de la actividad o tarea puede actualizarla.');
    }
  }

  private async validarResponsable(proyectoId: string, usuarioId: string): Promise<void> {
    const miembro = await this.equipo.findOne({
      where: { proyectoId, usuarioId, retiradoAt: IsNull() },
      relations: { usuario: true },
    });
    if (!miembro?.usuario || miembro.usuario.rol !== RolUsuario.TECNICO || !miembro.usuario.activo || miembro.usuario.deletedAt) {
      throw new UnprocessableEntityException('El responsable debe ser un técnico activo del equipo del proyecto.');
    }
  }

  private async proyectoEditable(proyectoId: string): Promise<void> {
    const p = await this.proyectos.findOne({ where: { id: proyectoId } });
    if (!p) throw new NotFoundException('El proyecto no existe.');
    if (p.estado === 'CERRADO') throw new UnprocessableEntityException('Un proyecto cerrado no admite cambios en su marco lógico (RN-09).');
  }

  private async tarea(proyectoId: string, tareaId: string): Promise<{ tarea: Tarea; actividad: Actividad }> {
    const tarea = await this.tareas.findOne({ where: { id: tareaId } });
    if (!tarea) throw new NotFoundException('La tarea no existe.');
    const actividad = await this.actividadesService.actividad(proyectoId, tarea.actividadId);
    return { tarea, actividad };
  }
}