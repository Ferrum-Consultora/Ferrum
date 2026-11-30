import { Module } from '@nestjs/common';
import { MarcoLogicoModule } from '../marco-logico/marco-logico.module';
import { ProyectosModule } from '../proyectos/proyectos.module';
import { ReportesController } from './reportes.controller';
import { ReportesService } from './reportes.service';

/** SGP-86: generación de PDF (pdfmake) y Excel (exceljs). */
@Module({
  imports: [ProyectosModule, MarcoLogicoModule],
  controllers: [ReportesController],
  providers: [ReportesService],
})
export class ReportesModule {}
