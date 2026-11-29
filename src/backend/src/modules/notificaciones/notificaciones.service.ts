import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { ColaNotificaciones, EstadoNotificacion, NotificacionVista } from './notificaciones.types';

/** SGP-85: consulta de la cola de correos para el Administrador y reintento manual de los fallidos. */
@Injectable()
export class NotificacionesService {
  constructor(private readonly ds: DataSource) {}

  async listar(estado?: EstadoNotificacion): Promise<ColaNotificaciones> {
    const conteo: Array<{ estado: EstadoNotificacion; n: number }> = await this.ds.query(
      `SELECT estado, COUNT(*)::int AS n FROM notificaciones GROUP BY estado`,
    );
    const resumen = { PENDIENTE: 0, ENVIADA: 0, FALLIDA: 0 };
    for (const c of conteo) resumen[c.estado] = c.n;

    const filas = await this.ds.query(
      `SELECT n.id, n.evento, n.estado, n.intentos, n.proximo_intento, n.ultimo_error, n.enviada_at, n.created_at,
              u.nombre, u.email, p.id AS proyecto_id, p.codigo AS proyecto_codigo
         FROM notificaciones n
         JOIN usuarios u  ON u.id = n.destinatario_id
         JOIN proyectos p ON p.id = n.proyecto_id
        WHERE $1::estado_notificacion IS NULL OR n.estado = $1::estado_notificacion
        ORDER BY n.created_at DESC
        LIMIT 100`,
      [estado ?? null],
    );
    const items: NotificacionVista[] = filas.map((f: Record<string, unknown>) => ({
      id: f.id as string,
      evento: f.evento as NotificacionVista['evento'],
      estado: f.estado as EstadoNotificacion,
      intentos: Number(f.intentos),
      proximoIntento: (f.proximo_intento as Date).toISOString(),
      ultimoError: (f.ultimo_error as string | null) ?? null,
      enviadaAt: f.enviada_at ? (f.enviada_at as Date).toISOString() : null,
      createdAt: (f.created_at as Date).toISOString(),
      destinatario: { nombre: f.nombre as string, email: f.email as string },
      proyecto: { id: f.proyecto_id as string, codigo: f.proyecto_codigo as string },
    }));
    return { resumen, items };
  }

  /** Vuelve a poner en cola una notificación que no se pudo enviar; se intenta en la próxima pasada. */
  async reintentar(id: string): Promise<void> {
    const [n] = await this.ds.query(`SELECT estado FROM notificaciones WHERE id = $1`, [id]);
    if (!n) throw new NotFoundException('La notificación no existe.');
    if (n.estado === 'ENVIADA') throw new UnprocessableEntityException('Ese correo ya fue enviado.');
    await this.ds.query(
      `UPDATE notificaciones SET estado = 'PENDIENTE', intentos = 0, proximo_intento = now(), ultimo_error = NULL WHERE id = $1`,
      [id],
    );
  }
}