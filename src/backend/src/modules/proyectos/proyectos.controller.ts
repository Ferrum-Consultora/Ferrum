import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Roles } from '../../common/decorators/roles.decorator';
import { UsuarioActual } from '../../common/decorators/usuario-actual.decorator';
import type { UsuarioAutenticado } from '../auth/types/auth.types';
import { CreateProyectoDto } from './dto/create-proyecto.dto';
import { ListarProyectosDto } from './dto/listar-proyectos.dto';
import { RegistrarPresupuestoDto } from './dto/registrar-presupuesto.dto';
import { UpdateEstadoProyectoDto } from './dto/update-estado-proyecto.dto';
import { UpdateProyectoDto } from './dto/update-proyecto.dto';
import { Proyecto } from './entities/proyecto.entity';
import { RolUsuario } from './entities/usuario.entity';
import { AlcanceProyecto } from './guards/alcance-proyecto.guard';
import { ProyectosService } from './proyectos.service';

@ApiTags('Proyectos')
@Controller('proyectos')
export class ProyectosController {
  constructor(private readonly proyectosService: ProyectosService) {}

  @Roles(RolUsuario.ADMINISTRADOR)
  @Post()
  crear(@Body() dto: CreateProyectoDto, @UsuarioActual() usuario: UsuarioAutenticado) {
    return this.proyectosService.crear(dto, usuario.id);
  }

  /** Listado paginado. El Técnico solo ve los proyectos donde está asignado. */
  @Roles(RolUsuario.ADMINISTRADOR, RolUsuario.SUPERVISOR, RolUsuario.TECNICO)
  @Get()
  listar(@Query() filtros: ListarProyectosDto, @UsuarioActual() usuario: UsuarioAutenticado) {
    return this.proyectosService.listar(filtros, usuario);
  }

  /** Indicadores del panel. Va antes de `:id` para que "resumen" no se tome como un identificador. */
  @Roles(RolUsuario.ADMINISTRADOR, RolUsuario.SUPERVISOR, RolUsuario.TECNICO)
  @Get('resumen')
  resumen(@UsuarioActual() usuario: UsuarioAutenticado) {
    return this.proyectosService.resumen(usuario);
  }

  /** El Técnico solo ve los proyectos donde está asignado (SGP-50). */
  @Roles(RolUsuario.ADMINISTRADOR, RolUsuario.SUPERVISOR, RolUsuario.TECNICO)
  @AlcanceProyecto()
  @Get(':id')
  obtener(@Param('id', ParseUUIDPipe) id: string) {
    return this.proyectosService.obtenerPorId(id);
  }

  @Roles(RolUsuario.ADMINISTRADOR)
  @Patch(':id')
  actualizar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateProyectoDto,
  ) {
    return this.proyectosService.actualizar(id, dto);
  }

  @Roles(RolUsuario.ADMINISTRADOR)
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async eliminar(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.proyectosService.eliminar(id);
  }

  @Roles(RolUsuario.ADMINISTRADOR)
  @Patch(':id/estado')
  actualizarEstado(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateEstadoProyectoDto,
  ) {
    return this.proyectosService.actualizarEstado(id, dto);
  }

  /**
   * RF-02 / SGP-7: registra el presupuesto total aprobado del proyecto. Solo el Administrador.
   */
  @Roles(RolUsuario.ADMINISTRADOR)
  @Patch(':id/presupuesto')
  registrarPresupuesto(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: RegistrarPresupuestoDto,
  ): Promise<Proyecto> {
    return this.proyectosService.registrarPresupuesto(id, dto);
  }
}