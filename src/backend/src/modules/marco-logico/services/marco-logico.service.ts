import { BadRequestException, ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import { ObjetivoEspecifico } from '../../objetivos-especificos/entities/objetivo-especifico.entity';
import { ProyectoEquipo } from '../../proyectos/entities/proyecto-equipo.entity';
import { RolUsuario } from '../../proyectos/entities/usuario.entity';
import type { UsuarioAutenticado } from '../../auth/types/auth.types';
import { Proyecto } from '../../proyectos/entities/proyecto.entity';
import { CumplimientoService } from '../../seguimiento/cumplimiento.service';
import { CrearIndicadorDto, EditarIndicadorDto } from '../dto/indicador.dto';
import { CrearResultadoDto, EditarResultadoDto } from '../dto/resultado.dto';
import { Iov } from '../entities/iov.entity';
import { Resultado } from '../entities/resultado.entity';
import type { ArbolMarcoLogico, ResultadoVista } from '../types/marco-logico.types';
import { codigoPg, esViolacionFk } from '../utils/errores-pg';
import { compararCodigos, estadoEfectivo, hoyIso } from '../utils/estado-efectivo';
import { pesosAlAgregar, pesosAlFijar, pesosTrasEliminar } from '../utils/pesos';

const MSG_RESULTADO_DUPLICADO = 'Ya existe un resultado con ese código en el proyecto.';
const MSG_INDICADOR_DUPLICADO = 'Ya existe un indicador con ese código en el resultado.';

/**
 * RF-05, RF-06 y RF-07: resultados esperados e indicadores de un proyecto.
 * Un proyecto Cerrado queda en solo lectura (RN-09).
 */
@Injectable()
export class MarcoLogicoService {
  constructor(
    @InjectRepository(Proyecto) private readonly proyectos: Repository<Proyecto>,
    @InjectRepository(Resultado) private readonly resultados: Repository<Resultado>,
    @InjectRepository(Iov) private readonly indicadores: Repository<Iov>,
    @InjectRepository(ProyectoEquipo) private readonly equipo: Repository<ProyectoEquipo>,
    @InjectRepository(ObjetivoEspecifico) private readonly objetivos: Repository<ObjetivoEspecifico>,
    private readonly cumplimiento: CumplimientoService,
  ) {}

  /**
   * Marco lógico: resultados → indicadores y actividades (con sesiones y tareas).
   * El Técnico solo recibe sus actividades, y los resultados donde tiene actividades o indicadores a su cargo.
   */
  async arbol(proyectoId: string, usuario?: UsuarioAutenticado): Promise<ArbolMarcoLogico> {
    const soloMias = usuario?.rol === RolUsuario.TECNICO;
    const p = await this.proyecto(proyectoId);
    const resultados = await this.resultados.find({
      where: { proyectoId },
      relations: { indicadores: true, actividades: { sesiones: true, tareas: true } },
    });

    const vista: ResultadoVista[] = resultados
      .map((r) => (soloMias ? { ...r, actividades: r.actividades.filter((a) => a.responsableId === usuario.id) } : r))
      // El Técnico ve los resultados donde tiene actividades a su cargo o es responsable de algún indicador
      .filter((r) => !soloMias || r.actividades.length > 0 || r.indicadores.some((i) => i.responsableId === usuario.id))
      .sort((a, b) => compararCodigos(a.codigo, b.codigo))
      .map((r) => ({
        ...r,
        indicadores: [...r.indicadores].sort((a, b) => compararCodigos(a.codigo, b.codigo)),
        actividades: [...r.actividades]
          .sort((a, b) => compararCodigos(a.codigo, b.codigo))
          .map((a) => ({
            ...a,
            estadoEfectivo: estadoEfectivo(a.estado, a.fechaFin, hoyIso(), a.cumplimientoPct),
            sesiones: [...a.sesiones].sort((x, y) => x.fecha.localeCompare(y.fecha)),
            tareas: [...a.tareas].sort((x, y) => x.createdAt.getTime() - y.createdAt.getTime()),
          })),
      }));

    return {
      alcance: soloMias ? 'MIS_ACTIVIDADES' : 'COMPLETO',
      proyecto: { id: p.id, codigo: p.codigo, nombre: p.nombre, estado: p.estado, fechaInicio: p.fechaInicio, fechaFin: p.fechaFin, cumplimientoPct: Number(p.cumplimientoPct) },
      resultados: vista,
    };
  }

  async crearResultado(proyectoId: string, dto: CrearResultadoDto): Promise<Resultado> {
    await this.proyectoEditable(proyectoId);
    const objetivoEspecificoId = await this.exigirObjetivo(proyectoId, dto.objetivoEspecificoId);
    const hermanos = await this.resultados.find({ where: { objetivoEspecificoId }, select: { id: true, peso: true } });
    const reparto = pesosAlAgregar(hermanos.length, dto.peso);
    try {
      for (let i = 0; i < hermanos.length; i++) {
        await this.resultados.update(hermanos[i]!.id, { peso: reparto.existentes[i]! });
      }
      const r = await this.resultados.save(
        this.resultados.create({
          codigo: dto.codigo,
          descripcion: dto.descripcion,
          peso: reparto.nuevo,
          proyectoId,
          objetivoEspecificoId,
        }),
      );
      await this.cumplimiento.desdeProyecto(proyectoId);
      return r;
    } catch (e) {
      if (codigoPg(e) === '23505') throw new ConflictException(MSG_RESULTADO_DUPLICADO);
      throw e;
    }
  }

  async editarResultado(proyectoId: string, resultadoId: string, dto: EditarResultadoDto): Promise<Resultado> {
    await this.proyectoEditable(proyectoId);
    const r = await this.resultado(proyectoId, resultadoId);
    const oeAnterior = r.objetivoEspecificoId;
    if (dto.codigo !== undefined) r.codigo = dto.codigo;
    if (dto.descripcion !== undefined) r.descripcion = dto.descripcion;
    if (dto.objetivoEspecificoId !== undefined) {
      r.objetivoEspecificoId = await this.exigirObjetivo(proyectoId, dto.objetivoEspecificoId);
    }
    try {
      const guardado = await this.resultados.save(r);
      if (dto.objetivoEspecificoId !== undefined && dto.objetivoEspecificoId !== oeAnterior) {
        await this.igualarPesosResultados(oeAnterior);
        await this.igualarPesosResultados(guardado.objetivoEspecificoId);
      } else if (dto.peso !== undefined) {
        await this.fijarPesoResultado(guardado.objetivoEspecificoId, guardado.id, dto.peso);
      }
      await this.cumplimiento.desdeProyecto(proyectoId);
      return await this.resultados.findOneByOrFail({ id: guardado.id });
    } catch (e) {
      if (codigoPg(e) === '23505') throw new ConflictException(MSG_RESULTADO_DUPLICADO);
      throw e;
    }
  }

  /** El OE es obligatorio y debe pertenecer al proyecto. */
  private async exigirObjetivo(proyectoId: string, objetivoEspecificoId: string): Promise<string> {
    if (!objetivoEspecificoId) {
      throw new BadRequestException('El resultado debe vincularse a un objetivo específico.');
    }
    const oe = await this.objetivos.findOne({ where: { id: objetivoEspecificoId, proyectoId } });
    if (!oe) throw new UnprocessableEntityException('El objetivo específico no pertenece a este proyecto.');
    return oe.id;
  }

  private async igualarPesosResultados(objetivoEspecificoId: string): Promise<void> {
    const hermanos = await this.resultados.find({ where: { objetivoEspecificoId }, order: { codigo: 'ASC' } });
    const pesos = pesosTrasEliminar(hermanos.length);
    for (let i = 0; i < hermanos.length; i++) {
      await this.resultados.update(hermanos[i]!.id, { peso: pesos[i]! });
    }
  }

  /** Respeta el peso indicado y reparte el cupo restante entre hermanos del mismo OE. */
  private async fijarPesoResultado(objetivoEspecificoId: string, resultadoId: string, peso: number): Promise<void> {
    const hermanos = await this.resultados.find({ where: { objetivoEspecificoId }, order: { codigo: 'ASC' } });
    const idx = hermanos.findIndex((h) => h.id === resultadoId);
    const pesos = pesosAlFijar(hermanos.map((h) => Number(h.peso)), idx, peso);
    for (let i = 0; i < hermanos.length; i++) {
      await this.resultados.update(hermanos[i]!.id, { peso: pesos[i]! });
    }
  }

  async eliminarResultado(proyectoId: string, resultadoId: string): Promise<void> {
    await this.proyectoEditable(proyectoId);
    const r = await this.resultado(proyectoId, resultadoId);
    const oeId = r.objetivoEspecificoId;
    try {
      await this.resultados.delete(r.id);
      await this.igualarPesosResultados(oeId);
      await this.cumplimiento.desdeProyecto(proyectoId);
    } catch (e) {
      if (esViolacionFk(e)) {
        throw new ConflictException('No se puede eliminar el resultado: todavía tiene indicadores o actividades.');
      }
      throw e;
    }
  }

  async crearIndicador(proyectoId: string, resultadoId: string, dto: CrearIndicadorDto): Promise<Iov> {
    await this.proyectoEditable(proyectoId);
    await this.resultado(proyectoId, resultadoId);
    if (dto.responsableId) await this.validarResponsable(proyectoId, dto.responsableId);
    const lineaBase = dto.lineaBase ?? 0;
    this.validarMeta(lineaBase, dto.meta);
    const hermanos = await this.indicadores.find({ where: { resultadoId }, select: { id: true, peso: true } });
    const reparto = pesosAlAgregar(hermanos.length, dto.peso);
    try {
      for (let i = 0; i < hermanos.length; i++) {
        await this.indicadores.update(hermanos[i]!.id, { peso: reparto.existentes[i]! });
      }
      const { peso: _p, ...resto } = dto;
      const i = await this.indicadores.save(
        this.indicadores.create({ ...resto, lineaBase, resultadoId, peso: reparto.nuevo }),
      );
      await this.cumplimiento.desdeResultado(resultadoId);
      return i;
    } catch (e) {
      if (codigoPg(e) === '23505') throw new ConflictException(MSG_INDICADOR_DUPLICADO);
      throw e;
    }
  }

  async editarIndicador(proyectoId: string, resultadoId: string, indicadorId: string, dto: EditarIndicadorDto): Promise<Iov> {
    await this.proyectoEditable(proyectoId);
    await this.resultado(proyectoId, resultadoId);
    const i = await this.indicador(resultadoId, indicadorId);
    if (dto.responsableId) await this.validarResponsable(proyectoId, dto.responsableId);
    const antes = { lineaBase: i.lineaBase, meta: i.meta, peso: i.peso };
    Object.assign(i, dto);
    this.validarMeta(i.lineaBase, i.meta);
    try {
      await this.indicadores.save(i);
      if (dto.peso !== undefined) await this.fijarPesoIndicador(resultadoId, i.id, dto.peso);
      const actual = await this.indicadores.findOneByOrFail({ id: i.id });
      // SGP-95: con otra base, meta o peso, lo ya aprobado vale otro %
      if (antes.lineaBase !== actual.lineaBase || antes.meta !== actual.meta || antes.peso !== actual.peso) {
        await this.cumplimiento.desdeIndicador(actual.id);
        return await this.indicadores.findOneByOrFail({ id: actual.id });
      }
      return actual;
    } catch (e) {
      if (codigoPg(e) === '23505') throw new ConflictException(MSG_INDICADOR_DUPLICADO);
      throw e;
    }
  }

  async eliminarIndicador(proyectoId: string, resultadoId: string, indicadorId: string): Promise<void> {
    await this.proyectoEditable(proyectoId);
    await this.resultado(proyectoId, resultadoId);
    const i = await this.indicador(resultadoId, indicadorId);
    try {
      await this.indicadores.delete(i.id);
      await this.igualarPesosIndicadores(resultadoId);
      await this.cumplimiento.desdeResultado(resultadoId);
    } catch (e) {
      if (esViolacionFk(e)) {
        throw new ConflictException('No se puede eliminar el indicador: tiene actividades o avances asociados.');
      }
      throw e;
    }
  }

  /** CP-07: la línea base y la meta deben ser distintas para que el cumplimiento se pueda medir. */
  private validarMeta(lineaBase: number, meta: number): void {
    if (lineaBase === meta) {
      throw new BadRequestException('La meta debe ser distinta de la línea base para poder medir el cumplimiento.');
    }
  }

  private async igualarPesosIndicadores(resultadoId: string): Promise<void> {
    const hermanos = await this.indicadores.find({ where: { resultadoId }, order: { codigo: 'ASC' } });
    const pesos = pesosTrasEliminar(hermanos.length);
    for (let i = 0; i < hermanos.length; i++) {
      await this.indicadores.update(hermanos[i]!.id, { peso: pesos[i]! });
    }
  }

  private async fijarPesoIndicador(resultadoId: string, indicadorId: string, peso: number): Promise<void> {
    const hermanos = await this.indicadores.find({ where: { resultadoId }, order: { codigo: 'ASC' } });
    const idx = hermanos.findIndex((h) => h.id === indicadorId);
    const pesos = pesosAlFijar(hermanos.map((h) => Number(h.peso)), idx, peso);
    for (let i = 0; i < hermanos.length; i++) {
      await this.indicadores.update(hermanos[i]!.id, { peso: pesos[i]! });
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

  private async proyecto(proyectoId: string): Promise<Proyecto> {
    const p = await this.proyectos.findOne({ where: { id: proyectoId } });
    if (!p) throw new NotFoundException('El proyecto no existe.');
    return p;
  }

  private async proyectoEditable(proyectoId: string): Promise<Proyecto> {
    const p = await this.proyecto(proyectoId);
    if (p.estado === 'CERRADO') {
      throw new UnprocessableEntityException('Un proyecto cerrado no admite cambios en su marco lógico (RN-09).');
    }
    return p;
  }

  private async resultado(proyectoId: string, resultadoId: string): Promise<Resultado> {
    const r = await this.resultados.findOne({ where: { id: resultadoId, proyectoId } });
    if (!r) throw new NotFoundException('El resultado no existe en este proyecto.');
    return r;
  }

  private async indicador(resultadoId: string, indicadorId: string): Promise<Iov> {
    const i = await this.indicadores.findOne({ where: { id: indicadorId, resultadoId } });
    if (!i) throw new NotFoundException('El indicador no existe en este resultado.');
    return i;
  }
}