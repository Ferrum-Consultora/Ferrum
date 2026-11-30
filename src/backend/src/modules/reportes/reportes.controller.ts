import { Controller, Get, Header, Param, ParseUUIDPipe, StreamableFile } from '@nestjs/common';
import { ApiProduces, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../common/decorators/roles.decorator';
import { UsuarioActual } from '../../common/decorators/usuario-actual.decorator';
import type { UsuarioAutenticado } from '../auth/types/auth.types';
import { AlcanceProyecto } from '../proyectos/guards/alcance-proyecto.guard';
import { RolUsuario } from '../proyectos/entities/usuario.entity';
import { ReportesService } from './reportes.service';

/** SGP-86: PDF de seguimiento y Excel de indicadores. */
@ApiTags('Reportes')
@Controller('proyectos/:proyectoId/reportes')
export class ReportesController {
  constructor(private readonly reportes: ReportesService) {}

  @Roles(RolUsuario.ADMINISTRADOR, RolUsuario.SUPERVISOR, RolUsuario.TECNICO)
  @AlcanceProyecto('proyectoId')
  @Get('pdf')
  @ApiProduces('application/pdf')
  @Header('Content-Type', 'application/pdf')
  async pdf(
    @Param('proyectoId', ParseUUIDPipe) proyectoId: string,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<StreamableFile> {
    const buffer = await this.reportes.generarPdf(proyectoId, usuario);
    return new StreamableFile(buffer, {
      type: 'application/pdf',
      disposition: 'attachment; filename="Reporte_Proyecto.pdf"',
    });
  }

  @Roles(RolUsuario.ADMINISTRADOR, RolUsuario.SUPERVISOR, RolUsuario.TECNICO)
  @AlcanceProyecto('proyectoId')
  @Get('excel')
  @ApiProduces('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  @Header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  async excel(
    @Param('proyectoId', ParseUUIDPipe) proyectoId: string,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<StreamableFile> {
    const buffer = await this.reportes.generarExcel(proyectoId, usuario);
    return new StreamableFile(buffer, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: 'attachment; filename="Indicadores_Proyecto.xlsx"',
    });
  }
}
