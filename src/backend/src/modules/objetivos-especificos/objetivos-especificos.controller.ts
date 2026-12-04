import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolUsuario } from '../proyectos/entities/usuario.entity';
import { AlcanceProyecto } from '../proyectos/guards/alcance-proyecto.guard';
import { CreateObjetivoEspecificoDto } from './dto/create-objetivo-especifico.dto';
import { UpdateObjetivoEspecificoDto } from './dto/update-objetivo-especifico.dto';
import { ObjetivosEspecificosService } from './objetivos-especificos.service';

/** HU SGP-162: objetivos específicos de un proyecto. */
@ApiTags('Objetivos específicos')
@Controller('proyectos/:proyectoId/objetivos')
export class ObjetivosEspecificosController {
  constructor(private readonly objetivos: ObjetivosEspecificosService) {}

  /** Listar objetivos del proyecto (alcance del rol vía AlcanceProyecto). */
  @Roles(RolUsuario.ADMINISTRADOR, RolUsuario.SUPERVISOR, RolUsuario.TECNICO)
  @AlcanceProyecto('proyectoId')
  @Get()
  obtenerPorProyecto(@Param('proyectoId', ParseUUIDPipe) proyectoId: string) {
    return this.objetivos.obtenerPorProyecto(proyectoId);
  }

  /** Registrar un objetivo específico (Administrador). */
  @Roles(RolUsuario.ADMINISTRADOR)
  @Post()
  crearObjetivo(
    @Param('proyectoId', ParseUUIDPipe) proyectoId: string,
    @Body() dto: CreateObjetivoEspecificoDto,
  ) {
    return this.objetivos.crearObjetivo(proyectoId, dto);
  }

  @Roles(RolUsuario.ADMINISTRADOR)
  @Patch(':objetivoId')
  actualizar(
    @Param('proyectoId', ParseUUIDPipe) proyectoId: string,
    @Param('objetivoId', ParseUUIDPipe) objetivoId: string,
    @Body() dto: UpdateObjetivoEspecificoDto,
  ) {
    return this.objetivos.actualizar(proyectoId, objetivoId, dto);
  }

  @Roles(RolUsuario.ADMINISTRADOR)
  @Delete(':objetivoId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async eliminar(
    @Param('proyectoId', ParseUUIDPipe) proyectoId: string,
    @Param('objetivoId', ParseUUIDPipe) objetivoId: string,
  ): Promise<void> {
    await this.objetivos.eliminar(proyectoId, objetivoId);
  }
}
