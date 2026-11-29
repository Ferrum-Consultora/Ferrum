import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProyectoEquipo } from '../proyectos/entities/proyecto-equipo.entity';
import { ProyectoSupervisor } from '../proyectos/entities/proyecto-supervisor.entity';
import { Proyecto } from '../proyectos/entities/proyecto.entity';
import { Desembolso } from './entities/desembolso.entity';
import { DocumentoSoporte } from './entities/documento-soporte.entity';
import { Gasto } from './entities/gasto.entity';
import { Tramo } from './entities/tramo.entity';
import { TramoCondicion } from './entities/tramo-condicion.entity';
import { FinanzasController } from './finanzas.controller';
import { FinanzasService } from './finanzas.service';
import { TramosController } from './tramos.controller';
import { TramosService } from './tramos.service';

/** Finanzas: tramos de desembolso (SGP-84), desembolsos recibidos y gastos por actividad (SGP-117). */
@Module({
  // ProyectoEquipo y ProyectoSupervisor: los requiere @AlcanceProyecto
  imports: [TypeOrmModule.forFeature([Tramo, TramoCondicion, Desembolso, Gasto, DocumentoSoporte, Proyecto, ProyectoEquipo, ProyectoSupervisor])],
  controllers: [TramosController, FinanzasController],
  providers: [TramosService, FinanzasService],
})
export class FinanzasModule {}