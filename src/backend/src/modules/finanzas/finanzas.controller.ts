import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../common/decorators/roles.decorator';
import { UsuarioActual } from '../../common/decorators/usuario-actual.decorator';
import type { UsuarioAutenticado } from '../auth/types/auth.types';
import { AlcanceProyecto } from '../proyectos/guards/alcance-proyecto.guard';
import { RolUsuario } from '../proyectos/entities/usuario.entity';
import { SubidaEvidenciaInterceptor } from '../seguimiento/subida-evidencia.interceptor';
import type { ArchivoSubido } from '../seguimiento/utils/archivo';
import { RegistrarDesembolsoDto, RegistrarGastoDto } from './dto/finanzas.dto';
import { FinanzasService } from './finanzas.service';

const uuid = new ParseUUIDPipe();
const archivo = { archivo: { type: 'string', format: 'binary', description: 'Comprobante: PDF, JPG, PNG o WEBP, hasta 25 MB (o MAX_ARCHIVO_MB)' } };

/** SGP-117: desembolsos recibidos y gastos por actividad, con saldo y % de ejecución presupuestaria. */
@ApiTags('Finanzas')
@Controller('proyectos/:proyectoId')
export class FinanzasController {
  constructor(private readonly finanzas: FinanzasService) {}

  /** Presupuesto, desembolsado, gastado, saldo, % de ejecución, gastos por actividad y movimientos. */
  @Roles(RolUsuario.ADMINISTRADOR, RolUsuario.SUPERVISOR)
  @AlcanceProyecto('proyectoId')
  @Get('finanzas')
  resumen(@Param('proyectoId', uuid) proyectoId: string) {
    return this.finanzas.resumen(proyectoId);
  }

  /** CP-31: desembolso de un tramo habilitado; el tramo pasa a Desembolsado. */
  @Roles(RolUsuario.ADMINISTRADOR)
  @AlcanceProyecto('proyectoId')
  @Post('tramos/:tramoId/desembolso')
  @UseInterceptors(SubidaEvidenciaInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', required: ['archivo', 'fecha'], properties: { ...archivo, fecha: { type: 'string', example: '2026-11-20' }, monto: { type: 'string', example: '150000.00' } } } })
  registrarDesembolso(
    @Param('proyectoId', uuid) proyectoId: string,
    @Param('tramoId', uuid) tramoId: string,
    @Body() dto: RegistrarDesembolsoDto,
    @UploadedFile() comprobante: ArchivoSubido | undefined,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ) {
    return this.finanzas.registrarDesembolso(proyectoId, tramoId, dto, comprobante, usuario);
  }

  /** CP-16: gasto de una actividad; se rechaza si supera el saldo desembolsado (RN-07). */
  @Roles(RolUsuario.ADMINISTRADOR)
  @AlcanceProyecto('proyectoId')
  @Post('gastos')
  @UseInterceptors(SubidaEvidenciaInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['archivo', 'actividadId', 'monto', 'fecha', 'concepto'],
      properties: { ...archivo, actividadId: { type: 'string', format: 'uuid' }, monto: { type: 'string', example: '3500.00' }, fecha: { type: 'string', example: '2026-11-20' }, concepto: { type: 'string', example: 'Semillas de cacao' } },
    },
  })
  registrarGasto(
    @Param('proyectoId', uuid) proyectoId: string,
    @Body() dto: RegistrarGastoDto,
    @UploadedFile() comprobante: ArchivoSubido | undefined,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ) {
    return this.finanzas.registrarGasto(proyectoId, dto, comprobante, usuario);
  }

  /** Un gasto registrado por error; queda en la bitácora. */
  @Roles(RolUsuario.ADMINISTRADOR)
  @AlcanceProyecto('proyectoId')
  @Delete('gastos/:gastoId')
  eliminarGasto(@Param('proyectoId', uuid) proyectoId: string, @Param('gastoId', uuid) gastoId: string) {
    return this.finanzas.eliminarGasto(proyectoId, gastoId);
  }

  /** Enlace temporal (5 minutos) a un comprobante. */
  @Roles(RolUsuario.ADMINISTRADOR, RolUsuario.SUPERVISOR)
  @AlcanceProyecto('proyectoId')
  @Get('comprobantes/:documentoId/descarga')
  comprobante(@Param('proyectoId', uuid) proyectoId: string, @Param('documentoId', uuid) documentoId: string) {
    return this.finanzas.urlComprobante(proyectoId, documentoId);
  }
}