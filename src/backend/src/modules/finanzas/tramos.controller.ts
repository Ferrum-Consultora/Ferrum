import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Roles } from '../../common/decorators/roles.decorator';
import { AlcanceProyecto } from '../proyectos/guards/alcance-proyecto.guard';
import { RolUsuario } from '../proyectos/entities/usuario.entity';
import { CrearTramoDto, EditarTramoDto } from './dto/tramo.dto';
import { TramosService } from './tramos.service';

const uuid = new ParseUUIDPipe();

/** SGP-84: tramos de desembolso del proyecto y sus condiciones de liberación. */
@ApiTags('Finanzas')
@Controller('proyectos/:proyectoId/tramos')
export class TramosController {
  constructor(private readonly tramos: TramosService) {}

  /** Tramos con su estado, condiciones (cumplimiento actual vs umbral), lo asignado y lo que queda. */
  @Roles(RolUsuario.ADMINISTRADOR, RolUsuario.SUPERVISOR)
  @AlcanceProyecto('proyectoId')
  @Get()
  listar(@Param('proyectoId', uuid) proyectoId: string) {
    return this.tramos.listar(proyectoId);
  }

  /** CP-29: crea el tramo siguiente. La suma no puede pasar del presupuesto. */
  @Roles(RolUsuario.ADMINISTRADOR)
  @AlcanceProyecto('proyectoId')
  @Post()
  crear(@Param('proyectoId', uuid) proyectoId: string, @Body() dto: CrearTramoDto) {
    return this.tramos.crear(proyectoId, dto);
  }

  /** Solo un tramo pendiente. */
  @Roles(RolUsuario.ADMINISTRADOR)
  @AlcanceProyecto('proyectoId')
  @Patch(':tramoId')
  editar(@Param('proyectoId', uuid) proyectoId: string, @Param('tramoId', uuid) tramoId: string, @Body() dto: EditarTramoDto) {
    return this.tramos.editar(proyectoId, tramoId, dto);
  }

  /** Solo un tramo pendiente. */
  @Roles(RolUsuario.ADMINISTRADOR)
  @AlcanceProyecto('proyectoId')
  @Delete(':tramoId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async eliminar(@Param('proyectoId', uuid) proyectoId: string, @Param('tramoId', uuid) tramoId: string) {
    await this.tramos.eliminar(proyectoId, tramoId);
  }
}