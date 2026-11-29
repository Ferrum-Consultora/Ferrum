import type { ContextoCorreo, EventoNotificacion } from './notificaciones.types';

export interface Correo {
  subject: string;
  html: string;
  text: string;
}

const escapar = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const formatoBs = (monto: string | number) =>
  `Bs ${Number(monto).toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const formatoFecha = (iso: string) =>
  new Intl.DateTimeFormat('es-BO', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));

interface Pieza {
  subject: string;
  titulo: string;
  parrafos: string[];
  /** Comentario del revisor u otra cita destacada. */
  cita?: string | null;
  boton: { texto: string; ruta: string };
}

/** Diseño común con los colores de la fundación (morado, crema y rojo), igual que el correo de recuperación. */
function armar(p: Pieza, c: ContextoCorreo): Correo {
  const enlace = `${c.urlBase}${p.boton.ruta}`;
  const text = [
    `Hola ${c.destinatario},`,
    '',
    ...p.parrafos.flatMap((x) => [x, '']),
    ...(p.cita ? [`Comentario: ${p.cita}`, ''] : []),
    `${p.boton.texto}: ${enlace}`,
    '',
    'Este es un aviso automático del sistema de gestión de proyectos de Ser Familia.',
  ].join('\n');

  const html = `<!doctype html>
<html lang="es"><body style="margin:0;background:#fbf6ec;font-family:Arial,Helvetica,sans-serif;color:#2b2140">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fbf6ec;padding:24px 12px">
    <tr><td align="center">
      <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;border-radius:10px;overflow:hidden">
        <tr><td style="background:#2a1458;color:#fbf6ec;padding:20px 28px;font-size:18px;font-weight:bold">
          Ser Familia <span style="font-weight:normal;color:#cdbdf5">Fundación</span>
        </td></tr>
        <tr><td style="padding:28px">
          <p style="margin:0 0 6px;font-size:12px;color:#6b6280;text-transform:uppercase;letter-spacing:.04em">${escapar(c.proyecto.codigo)} · ${escapar(c.proyecto.nombre)}</p>
          <h1 style="margin:0 0 14px;font-size:21px;color:#2a1458">${escapar(p.titulo)}</h1>
          <p style="margin:0 0 12px;line-height:1.5">Hola ${escapar(c.destinatario)},</p>
          ${p.parrafos.map((x) => `<p style="margin:0 0 12px;line-height:1.5">${escapar(x)}</p>`).join('\n          ')}
          ${p.cita ? `<blockquote style="margin:4px 0 16px;padding:10px 14px;background:#fbf6ec;border-left:4px solid #b3222b;line-height:1.5">${escapar(p.cita)}</blockquote>` : ''}
          <p style="margin:8px 0 22px"><a href="${escapar(enlace)}" style="display:inline-block;background:#5b2ba8;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:6px;font-weight:bold">${escapar(p.boton.texto)}</a></p>
          <p style="margin:0;font-size:12px;color:#6b6280;border-top:3px solid #b3222b;padding-top:14px">Aviso automático del sistema de gestión de proyectos. No respondas a este correo.</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;
  return { subject: p.subject, html, text };
}

const objeto = (c: ContextoCorreo) => `${c.objeto.codigo} · ${c.objeto.nombre}`;
const marco = (c: ContextoCorreo) => `/proyectos/${c.proyecto.id}/marco-logico`;

/** SGP-101: plantilla de correo de cada evento, en español. */
export function plantillaCorreo(evento: EventoNotificacion, c: ContextoCorreo): Correo {
  const detalleAvance = [
    c.valorReportado != null ? `Valor reportado: ${Number(c.valorReportado).toLocaleString('es-BO')}` : null,
    c.fechaCorte ? `fecha de corte: ${formatoFecha(c.fechaCorte)}` : null,
  ].filter(Boolean).join(', ');

  switch (evento) {
    case 'AVANCE_ENVIADO':
      return armar({
        subject: `Avance por revisar · ${c.objeto.codigo} · ${c.proyecto.codigo}`,
        titulo: 'Hay un avance esperando tu revisión',
        parrafos: [
          `${c.autor ?? 'Un técnico'} envió a revisión un avance de ${objeto(c)}.`,
          ...(detalleAvance ? [`${detalleAvance}.`] : []),
          'Revísalo con sus evidencias y apruébalo u obsérvalo.',
        ],
        boton: { texto: 'Ir a la bandeja de revisión', ruta: '/revision' },
      }, c);
    case 'AVANCE_APROBADO':
      return armar({
        subject: `Tu avance fue aprobado · ${c.objeto.codigo} · ${c.proyecto.codigo}`,
        titulo: 'Tu avance fue aprobado',
        parrafos: [
          `${c.revisor ?? 'El administrador'} aprobó tu avance de ${objeto(c)}${detalleAvance ? ` (${detalleAvance})` : ''}.`,
          'Desde ahora cuenta para el cumplimiento del proyecto.',
        ],
        boton: { texto: 'Ver el marco lógico', ruta: marco(c) },
      }, c);
    case 'AVANCE_OBSERVADO':
      return armar({
        subject: `Tu avance tiene observaciones · ${c.objeto.codigo} · ${c.proyecto.codigo}`,
        titulo: 'Tu avance fue observado',
        parrafos: [
          `${c.revisor ?? 'El administrador'} revisó tu avance de ${objeto(c)}${detalleAvance ? ` (${detalleAvance})` : ''} y dejó una observación.`,
          'Corrígelo y vuelve a enviarlo a revisión.',
        ],
        cita: c.observacion,
        boton: { texto: 'Corregir el avance', ruta: marco(c) },
      }, c);
    case 'TRAMO_HABILITADO':
      return armar({
        subject: `Tramo ${c.tramo?.numero} habilitado · ${c.proyecto.codigo}`,
        titulo: `El tramo ${c.tramo?.numero} ya está habilitado`,
        parrafos: [
          `El tramo ${c.tramo?.numero} (${formatoBs(c.tramo?.monto ?? 0)}) cumplió sus condiciones de avance.`,
          'Ya puedes solicitar ese desembolso al financiador y, cuando llegue, registrarlo con su comprobante.',
        ],
        boton: { texto: 'Ver tramos y desembolsos', ruta: '/desembolsos' },
      }, c);
    case 'ACTIVIDAD_RETRASADA':
      return armar({
        subject: `Actividad retrasada · ${c.objeto.codigo} · ${c.proyecto.codigo}`,
        titulo: 'Una actividad a tu cargo está retrasada',
        parrafos: [
          `La actividad ${objeto(c)} debía terminar el ${c.fechaFin ? formatoFecha(c.fechaFin) : '(sin fecha)'} y todavía no está completada.`,
          'Actualiza su avance o coordina una ampliación de plazo con el administrador.',
        ],
        boton: { texto: 'Ver la actividad', ruta: marco(c) },
      }, c);
  }
}