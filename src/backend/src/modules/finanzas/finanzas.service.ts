import { randomUUID } from 'node:crypto';
import { Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { DataSource, EntityManager, In } from 'typeorm';
import { StorageAdapter } from '../../infrastructure/storage/storage.adapter';
import type { UsuarioAutenticado } from '../auth/types/auth.types';
import { esFechaValida, hoyIso } from '../marco-logico/utils/estado-efectivo';
import { Proyecto } from '../proyectos/entities/proyecto.entity';
import { detectarTipo, motivoRechazo, nombreLimpio, sha256, TIPOS_ADMITIDOS, type ArchivoSubido } from '../seguimiento/utils/archivo';
import { RegistrarDesembolsoDto, RegistrarGastoDto } from './dto/finanzas.dto';
import { Desembolso } from './entities/desembolso.entity';
import { DocumentoSoporte } from './entities/documento-soporte.entity';
import { Gasto } from './entities/gasto.entity';
import { Tramo } from './entities/tramo.entity';
import type { ComprobanteVista, DesembolsoVista, FinanzasProyecto, GastoVista } from './finanzas.types';
import { aCentavos, bolivianos, deCentavos, porcentaje } from './utils/monto';

/**
 * SGP-117: desembolsos recibidos (sobre tramos habilitados) y gastos por actividad, con el saldo
 * disponible y el % de ejecución presupuestaria. Cada registro lleva su comprobante.
 */
@Injectable()
export class FinanzasService {
  private readonly logger = new Logger(FinanzasService.name);

  constructor(
    private readonly ds: DataSource,
    private readonly storage: StorageAdapter,
  ) {}

  async resumen(proyectoId: string): Promise<FinanzasProyecto> {
    const p = await this.ds.getRepository(Proyecto).findOne({ where: { id: proyectoId } });
    if (!p) throw new NotFoundException('El proyecto no existe.');

    const desembolsos: Array<Record<string, unknown>> = await this.ds.query(
      `SELECT d.id, d.monto::text, to_char(d.fecha, 'YYYY-MM-DD') AS fecha, d.created_at,
              t.id AS tramo_id, t.numero, t.monto::text AS tramo_monto, u.id AS usuario_id, u.nombre AS usuario
         FROM desembolsos d JOIN tramos t ON t.id = d.tramo_id JOIN usuarios u ON u.id = d.registrado_por
        WHERE t.proyecto_id = $1 ORDER BY d.fecha DESC, d.created_at DESC`,
      [proyectoId],
    );
    const gastos: Array<Record<string, unknown>> = await this.ds.query(
      `SELECT g.id, g.monto::text, to_char(g.fecha, 'YYYY-MM-DD') AS fecha, g.descripcion, g.created_at,
              a.id AS actividad_id, a.codigo, a.nombre, u.id AS usuario_id, u.nombre AS usuario
         FROM gastos g
         JOIN actividades a ON a.id = g.actividad_id
         JOIN resultados r  ON r.id = a.resultado_id
         JOIN usuarios u    ON u.id = g.registrado_por
        WHERE r.proyecto_id = $1 ORDER BY g.fecha DESC, g.created_at DESC`,
      [proyectoId],
    );
    const repo = this.ds.getRepository(DocumentoSoporte);
    const docs = [
      ...(desembolsos.length ? await repo.find({ where: { desembolsoId: In(desembolsos.map((d) => String(d.id))) } }) : []),
      ...(gastos.length ? await repo.find({ where: { gastoId: In(gastos.map((g) => String(g.id))) } }) : []),
    ];
    const comprobanteDe = (campo: 'gastoId' | 'desembolsoId', id: unknown): ComprobanteVista | null => {
      const d = docs.find((x) => x[campo] === id);
      return d ? { id: d.id, nombreOriginal: d.nombreOriginal, mime: d.mime, tamanoBytes: d.tamanoBytes } : null;
    };

    const presupuesto = aCentavos(p.presupuestoTotal);
    const desembolsado = desembolsos.reduce((s, d) => s + aCentavos(String(d.monto)), 0n);
    const gastado = gastos.reduce((s, g) => s + aCentavos(String(g.monto)), 0n);

    const porActividad = new Map<string, { actividad: { id: string; codigo: string; nombre: string }; c: bigint }>();
    for (const g of gastos) {
      const id = String(g.actividad_id);
      const fila = porActividad.get(id) ?? { actividad: { id, codigo: String(g.codigo), nombre: String(g.nombre) }, c: 0n };
      fila.c += aCentavos(String(g.monto));
      porActividad.set(id, fila);
    }

    return {
      proyecto: { id: p.id, codigo: p.codigo, nombre: p.nombre, estado: p.estado, fechaInicio: p.fechaInicio },
      presupuesto: deCentavos(presupuesto),
      desembolsado: deCentavos(desembolsado),
      gastado: deCentavos(gastado),
      saldo: deCentavos(desembolsado - gastado),
      ejecucionPct: porcentaje(gastado, presupuesto),
      desembolsadoPct: porcentaje(desembolsado, presupuesto),
      porActividad: [...porActividad.values()]
        .sort((a, b) => (b.c > a.c ? 1 : b.c < a.c ? -1 : a.actividad.codigo.localeCompare(b.actividad.codigo)))
        .map((f) => ({ actividad: f.actividad, gastado: deCentavos(f.c), porcentaje: porcentaje(f.c, gastado) })),
      desembolsos: desembolsos.map(
        (d): DesembolsoVista => ({
          id: String(d.id),
          tramo: { id: String(d.tramo_id), numero: Number(d.numero), monto: deCentavos(aCentavos(String(d.tramo_monto))) },
          monto: deCentavos(aCentavos(String(d.monto))),
          fecha: String(d.fecha),
          registradoPor: { id: String(d.usuario_id), nombre: String(d.usuario) },
          createdAt: new Date(d.created_at as string).toISOString(),
          comprobante: comprobanteDe('desembolsoId', d.id),
        }),
      ),
      gastos: gastos.map(
        (g): GastoVista => ({
          id: String(g.id),
          actividad: { id: String(g.actividad_id), codigo: String(g.codigo), nombre: String(g.nombre) },
          monto: deCentavos(aCentavos(String(g.monto))),
          fecha: String(g.fecha),
          concepto: String(g.descripcion),
          registradoPor: { id: String(g.usuario_id), nombre: String(g.usuario) },
          createdAt: new Date(g.created_at as string).toISOString(),
          comprobante: comprobanteDe('gastoId', g.id),
        }),
      ),
    };
  }

  /**
   * CP-31: registra lo que el financiador transfirió para un tramo habilitado, con su comprobante.
   * El tramo pasa a Desembolsado y el saldo disponible sube.
   */
  async registrarDesembolso(
    proyectoId: string,
    tramoId: string,
    dto: RegistrarDesembolsoDto,
    archivo: ArchivoSubido | undefined,
    usuario: UsuarioAutenticado,
  ): Promise<FinanzasProyecto> {
    this.validarComprobante(archivo);
    const claves: string[] = [];
    try {
      await this.ds.transaction(async (m) => {
        const p = await this.proyectoAbierto(m, proyectoId);
        this.validarFecha(p, dto.fecha);
        const tramo = await m.findOne(Tramo, { where: { id: tramoId, proyectoId }, lock: { mode: 'pessimistic_write' } });
        if (!tramo) throw new NotFoundException('El tramo no existe.');
        if (tramo.estado !== 'HABILITADO') {
          throw new UnprocessableEntityException(
            tramo.estado === 'PENDIENTE'
              ? `El tramo ${tramo.numero} todavía está pendiente: solo se registra el desembolso de un tramo habilitado.`
              : `El tramo ${tramo.numero} ya tiene registrado su desembolso.`,
          );
        }
        const monto = dto.monto ? aCentavos(dto.monto) : aCentavos(tramo.monto);
        if (monto > aCentavos(tramo.monto)) {
          throw new UnprocessableEntityException(`El desembolso no puede superar el monto del tramo (${bolivianos(aCentavos(tramo.monto))}).`);
        }
        const desembolso = await m.save(
          Desembolso,
          m.create(Desembolso, { tramoId: tramo.id, monto: deCentavos(monto), fecha: dto.fecha, registradoPorId: usuario.id }),
        );
        claves.push(await this.guardarComprobante(m, proyectoId, archivo!, usuario, { desembolsoId: desembolso.id }));
        tramo.estado = 'DESEMBOLSADO';
        tramo.desembolsadoAt = new Date();
        await m.save(Tramo, tramo);
      });
    } catch (e) {
      await Promise.all(claves.map((k) => this.quitarArchivo(k)));
      throw e;
    }
    return this.resumen(proyectoId);
  }

  /** CP-16 (RN-07): un gasto de una actividad, con su comprobante; no puede superar el saldo. */
  async registrarGasto(
    proyectoId: string,
    dto: RegistrarGastoDto,
    archivo: ArchivoSubido | undefined,
    usuario: UsuarioAutenticado,
  ): Promise<FinanzasProyecto> {
    this.validarComprobante(archivo);
    const claves: string[] = [];
    try {
      await this.ds.transaction(async (m) => {
        const p = await this.proyectoAbierto(m, proyectoId);
        this.validarFecha(p, dto.fecha);
        const [actividad] = await m.query(
          `SELECT a.id FROM actividades a JOIN resultados r ON r.id = a.resultado_id WHERE a.id = $1 AND r.proyecto_id = $2`,
          [dto.actividadId, proyectoId],
        );
        if (!actividad) throw new NotFoundException('La actividad no existe en este proyecto.');

        const saldo = await this.saldo(m, proyectoId);
        const monto = aCentavos(dto.monto);
        if (monto > saldo) {
          throw new UnprocessableEntityException(
            `El gasto (${bolivianos(monto)}) supera el saldo desembolsado disponible (${bolivianos(saldo)}).`,
          );
        }
        const gasto = await m.save(
          Gasto,
          m.create(Gasto, {
            actividadId: dto.actividadId,
            monto: deCentavos(monto),
            fecha: dto.fecha,
            descripcion: dto.concepto,
            registradoPorId: usuario.id,
          }),
        );
        claves.push(await this.guardarComprobante(m, proyectoId, archivo!, usuario, { gastoId: gasto.id }));
      });
    } catch (e) {
      await Promise.all(claves.map((k) => this.quitarArchivo(k)));
      throw e;
    }
    return this.resumen(proyectoId);
  }

  /** Un gasto registrado por error se elimina con su comprobante; la bitácora conserva lo que era. */
  async eliminarGasto(proyectoId: string, gastoId: string): Promise<FinanzasProyecto> {
    const claves = await this.ds.transaction(async (m) => {
      await this.proyectoAbierto(m, proyectoId);
      const [g] = await m.query(
        `SELECT g.id FROM gastos g JOIN actividades a ON a.id = g.actividad_id JOIN resultados r ON r.id = a.resultado_id
          WHERE g.id = $1 AND r.proyecto_id = $2`,
        [gastoId, proyectoId],
      );
      if (!g) throw new NotFoundException('El gasto no existe.');
      const docs = await m.find(DocumentoSoporte, { where: { gastoId } });
      if (docs.length) await m.remove(DocumentoSoporte, docs);
      await m.remove(Gasto, await m.findOneByOrFail(Gasto, { id: gastoId }));
      return docs.map((d) => d.storageKey);
    });
    await Promise.all(claves.map((k) => this.quitarArchivo(k)));
    return this.resumen(proyectoId);
  }

  /** Enlace temporal (5 minutos) al comprobante de un gasto o desembolso del proyecto. */
  async urlComprobante(proyectoId: string, documentoId: string) {
    const [d] = await this.ds.query(
      `SELECT s.storage_key, s.nombre_original
         FROM documentos_soporte s
         LEFT JOIN gastos g       ON g.id = s.gasto_id
         LEFT JOIN actividades a  ON a.id = g.actividad_id
         LEFT JOIN resultados r   ON r.id = a.resultado_id
         LEFT JOIN desembolsos de ON de.id = s.desembolso_id
         LEFT JOIN tramos t       ON t.id = de.tramo_id
        WHERE s.id = $1 AND COALESCE(r.proyecto_id, t.proyecto_id) = $2`,
      [documentoId, proyectoId],
    );
    if (!d) throw new NotFoundException('El comprobante no existe.');
    return { url: await this.storage.presignedDownloadUrl(d.storage_key), nombre: d.nombre_original, venceEnSegundos: 300 };
  }

  // ---------------------------------------------------------------- reglas

  /** Bloquea el proyecto: dos gastos o desembolsos a la vez se atienden uno tras otro. */
  private async proyectoAbierto(m: EntityManager, id: string): Promise<Proyecto> {
    const p = await m.findOne(Proyecto, { where: { id }, lock: { mode: 'pessimistic_write' } });
    if (!p) throw new NotFoundException('El proyecto no existe.');
    if (p.estado === 'CERRADO') throw new UnprocessableEntityException('El proyecto está cerrado: ya no admite desembolsos ni gastos (RN-09).');
    return p;
  }

  private validarFecha(p: Proyecto, fecha: string): void {
    if (!esFechaValida(fecha)) throw new UnprocessableEntityException('La fecha no es válida.');
    if (fecha > hoyIso()) throw new UnprocessableEntityException('La fecha no puede ser futura.');
    if (fecha < p.fechaInicio) throw new UnprocessableEntityException(`La fecha no puede ser anterior al inicio del proyecto (${p.fechaInicio}).`);
  }

  private validarComprobante(archivo: ArchivoSubido | undefined): void {
    if (!archivo) throw new UnprocessableEntityException('Adjunta el comprobante (PDF, JPG, PNG o WEBP).');
    const motivo = motivoRechazo(archivo);
    if (motivo) throw new UnprocessableEntityException(motivo);
  }

  private async saldo(m: EntityManager, proyectoId: string): Promise<bigint> {
    const [{ desembolsado, gastado }] = await m.query(
      `SELECT
         (SELECT COALESCE(SUM(d.monto), 0) FROM desembolsos d JOIN tramos t ON t.id = d.tramo_id WHERE t.proyecto_id = $1)::text AS desembolsado,
         (SELECT COALESCE(SUM(g.monto), 0) FROM gastos g JOIN actividades a ON a.id = g.actividad_id
            JOIN resultados r ON r.id = a.resultado_id WHERE r.proyecto_id = $1)::text AS gastado`,
      [proyectoId],
    );
    return aCentavos(desembolsado) - aCentavos(gastado);
  }

  /** Sube el archivo y registra el comprobante; devuelve la clave para borrarlo si la transacción falla. */
  private async guardarComprobante(
    m: EntityManager,
    proyectoId: string,
    archivo: ArchivoSubido,
    usuario: UsuarioAutenticado,
    dueno: { gastoId: string } | { desembolsoId: string },
  ): Promise<string> {
    const mime = detectarTipo(archivo.buffer)!;
    const storageKey = `finanzas/${proyectoId}/${randomUUID()}.${TIPOS_ADMITIDOS[mime].extension}`;
    await this.storage.upload(storageKey, archivo.buffer, mime);
    await m.save(
      DocumentoSoporte,
      m.create(DocumentoSoporte, {
        ...dueno,
        storageKey,
        nombreOriginal: nombreLimpio(archivo.originalname),
        mime,
        tamanoBytes: archivo.size,
        sha256: sha256(archivo.buffer),
        subidoPorId: usuario.id,
      }),
    );
    return storageKey;
  }

  private async quitarArchivo(storageKey: string): Promise<void> {
    try {
      await this.storage.remove(storageKey);
    } catch (e) {
      this.logger.warn(`No se pudo borrar ${storageKey} del almacenamiento: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}