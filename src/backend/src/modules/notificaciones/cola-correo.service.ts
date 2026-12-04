import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { enVercel } from '../../common/entorno';
import { MailService } from '../../infrastructure/mail/mail.service';
import {
  ESPERAS_REINTENTO_MIN,
  MAX_INTENTOS,
  MINUTOS_RESERVA,
  type ContextoCorreo,
  type EventoNotificacion,
  type ResultadoProceso,
} from './notificaciones.types';
import { plantillaCorreo } from './plantillas-correo';

interface Fila {
  id: string;
  evento: EventoNotificacion;
  referencia_id: string;
  datos: { observacion?: string | null; fechaFin?: string };
  intentos: number;
  email: string;
  nombre: string;
  vigente: boolean;
  proyecto_id: string;
  proyecto_codigo: string;
  proyecto_nombre: string;
}

/** Cada cuánto se revisa la cola. */
const INTERVALO_MS = 30_000;
const LOTE = 20;

/**
 * SGP-100 / SGP-102 (CP-35): procesa la cola `notificaciones`. Los triggers de la BD la llenan en la misma
 * transacción que el cambio de estado; aquí se arma cada correo y se envía por SMTP. Si el servidor de correo
 * falla, la notificación sigue PENDIENTE y se reintenta a los 1, 5, 15 y 60 minutos; al quinto fallo queda
 * FALLIDA y el Administrador puede reintentarla a mano. Nunca se borra: así no se pierde ningún aviso.
 *
 * Cada notificación se "reserva" unos minutos antes de enviarla (FOR UPDATE SKIP LOCKED): dos instancias del
 * backend no mandan el mismo correo y, si el proceso cae a mitad, se retoma cuando vence la reserva.
 */
@Injectable()
export class ColaCorreoService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(ColaCorreoService.name);
  private readonly urlBase: string;
  private temporizador?: NodeJS.Timeout;
  private procesando: Promise<ResultadoProceso> | null = null;

  constructor(
    private readonly ds: DataSource,
    private readonly mail: MailService,
    private readonly config: ConfigService,
  ) {
    this.urlBase = config.get<string>('APP_BASE_URL', 'http://localhost:5173').replace(/\/+$/, '');
  }

  onApplicationBootstrap(): void {
    // En las pruebas la cola se procesa a mano, para que el resultado no dependa del reloj.
    if (this.config.get<string>('NODE_ENV') === 'test' || process.env.NODE_ENV === 'test') return;
    // En Vercel no hay proceso vivo: envía DespachoCorreoInterceptor tras cada cambio y reintenta la tarea programada
    if (enVercel()) return;
    this.temporizador = setInterval(() => void this.procesar().catch((e: unknown) => this.logger.error(mensaje(e))), INTERVALO_MS);
    this.temporizador.unref();
  }

  onApplicationShutdown(): void {
    if (this.temporizador) clearInterval(this.temporizador);
  }

  /** Envía lo que esté pendiente y vencido. Si ya hay una pasada en curso, espera a que termine. */
  procesar(): Promise<ResultadoProceso> {
    this.procesando ??= this.pasada().finally(() => (this.procesando = null));
    return this.procesando;
  }

  private async pasada(): Promise<ResultadoProceso> {
    const resultado: ResultadoProceso = { enviadas: 0, reintentaran: 0, fallidas: 0 };
    const filas: Fila[] = await this.ds.query(
      `WITH reservadas AS (
         UPDATE notificaciones SET proximo_intento = now() + make_interval(mins => $2)
          WHERE id IN (SELECT id FROM notificaciones
                        WHERE estado = 'PENDIENTE' AND proximo_intento <= now()
                        ORDER BY created_at LIMIT $1
                        FOR UPDATE SKIP LOCKED)
         RETURNING *)
       SELECT n.id, n.evento, n.referencia_id, n.datos, n.intentos,
              u.email, u.nombre, (u.activo AND u.deleted_at IS NULL) AS vigente,
              p.id AS proyecto_id, p.codigo AS proyecto_codigo, p.nombre AS proyecto_nombre
         FROM reservadas n
         JOIN usuarios u  ON u.id = n.destinatario_id
         JOIN proyectos p ON p.id = n.proyecto_id
        ORDER BY n.created_at`,
      [LOTE, MINUTOS_RESERVA],
    );

    for (const f of filas) {
      if (!f.vigente) {
        await this.marcarFallida(f.id, 'El destinatario ya no está activo.');
        resultado.fallidas++;
        continue;
      }
      try {
        const contexto = await this.contexto(f);
        if (!contexto) {
          await this.marcarFallida(f.id, 'El registro que originó el aviso ya no existe.');
          resultado.fallidas++;
          continue;
        }
        const correo = plantillaCorreo(f.evento, contexto);
        await this.mail.send({ to: f.email, subject: correo.subject, html: correo.html, text: correo.text });
        await this.ds.query(`UPDATE notificaciones SET estado = 'ENVIADA', enviada_at = now(), intentos = intentos + 1, ultimo_error = NULL WHERE id = $1`, [f.id]);
        resultado.enviadas++;
      } catch (e) {
        const intentos = f.intentos + 1;
        const error = mensaje(e).slice(0, 500);
        if (intentos >= MAX_INTENTOS) {
          await this.ds.query(`UPDATE notificaciones SET estado = 'FALLIDA', intentos = $2, ultimo_error = $3 WHERE id = $1`, [f.id, intentos, error]);
          resultado.fallidas++;
          this.logger.error(`Correo ${f.evento} a ${f.email} descartado tras ${intentos} intentos: ${error}`);
        } else {
          const espera = ESPERAS_REINTENTO_MIN[intentos - 1];
          await this.ds.query(
            `UPDATE notificaciones SET intentos = $2, ultimo_error = $3, proximo_intento = now() + make_interval(mins => $4) WHERE id = $1`,
            [f.id, intentos, error, espera],
          );
          resultado.reintentaran++;
          this.logger.warn(`No se pudo enviar ${f.evento} a ${f.email} (intento ${intentos}); se reintenta en ${espera} min: ${error}`);
        }
      }
    }
    return resultado;
  }

  private marcarFallida(id: string, motivo: string) {
    return this.ds.query(`UPDATE notificaciones SET estado = 'FALLIDA', ultimo_error = $2 WHERE id = $1`, [id, motivo]);
  }

  /** Datos actuales del avance, tramo o actividad para armar el correo. */
  private async contexto(f: Fila): Promise<ContextoCorreo | null> {
    const base = {
      destinatario: f.nombre,
      proyecto: { id: f.proyecto_id, codigo: f.proyecto_codigo, nombre: f.proyecto_nombre },
      urlBase: this.urlBase,
    };
    if (f.evento.startsWith('AVANCE_')) {
      const [a] = await this.ds.query(
        `SELECT au.nombre AS autor, rv.nombre AS revisor, a.valor_reportado, a.fecha_corte::text AS fecha_corte,
                COALESCE(i.codigo, c.codigo) AS codigo, COALESCE(i.descripcion, c.nombre) AS nombre
           FROM avances a
           JOIN usuarios au        ON au.id = a.autor_id
           LEFT JOIN usuarios rv   ON rv.id = a.revisado_por
           LEFT JOIN iov i         ON i.id = a.iov_id
           LEFT JOIN actividades c ON c.id = a.actividad_id
          WHERE a.id = $1`,
        [f.referencia_id],
      );
      if (!a) return null;
      return {
        ...base,
        objeto: { codigo: a.codigo, nombre: a.nombre },
        autor: a.autor,
        revisor: a.revisor,
        valorReportado: a.valor_reportado,
        fechaCorte: a.fecha_corte,
        observacion: f.datos.observacion ?? null,
      };
    }
    if (f.evento === 'TRAMO_HABILITADO') {
      const [t] = await this.ds.query(`SELECT numero, monto::text AS monto, descripcion FROM tramos WHERE id = $1`, [f.referencia_id]);
      if (!t) return null;
      return { ...base, objeto: { codigo: `Tramo ${t.numero}`, nombre: t.descripcion ?? '' }, tramo: { numero: t.numero, monto: t.monto } };
    }
    const [act] = await this.ds.query(`SELECT codigo, nombre, fecha_fin::text AS fecha_fin FROM actividades WHERE id = $1`, [f.referencia_id]);
    if (!act) return null;
    return { ...base, objeto: { codigo: act.codigo, nombre: act.nombre }, fechaFin: f.datos.fechaFin ?? act.fecha_fin };
  }
}

function mensaje(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}