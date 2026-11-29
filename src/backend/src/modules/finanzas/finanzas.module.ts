import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProyectoEquipo } from '../proyectos/entities/proyecto-equipo.entity';
import { ProyectoSupervisor } from '../proyectos/entities/proyecto-supervisor.entity';
import { Proyecto } from '../proyectos/entities/proyecto.entity';
import { Tramo } from './entities/tramo.entity';
import { TramoCondicion } from './entities/tramo-condicion.entity';
import { TramosController } from './tramos.controller';
import { TramosService } from './tramos.service';

/** Finanzas: tramos de desembolso (SGP-84). Los desembolsos y gastos (SGP-117) se suman aquí. */
@Module({
  // ProyectoEquipo y ProyectoSupervisor: los requiere @AlcanceProyecto
  imports: [TypeOrmModule.forFeature([Tramo, TramoCondicion, Proyecto, ProyectoEquipo, ProyectoSupervisor])],
  controllers: [TramosController],
  providers: [TramosService],
})
export class FinanzasModule {}