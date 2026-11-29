import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport, Transporter } from 'nodemailer';

export interface MailMessage {
  to: string | string[];
  subject: string;
  html: string;
  text?: string;
}

const BREVO_API = 'https://api.brevo.com/v3';

/** "SGP Serfamilia <avisos@gmail.com>" → { name, email }. */
export function separarRemitente(from: string): { name?: string; email: string } {
  const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(from);
  return m ? { name: m[1].trim() || undefined, email: m[2].trim() } : { email: from.trim() };
}

/**
 * MailAdapter (C3). Dos formas de enviar, según MAIL_DRIVER:
 * - smtp (por defecto): Nodemailer. En desarrollo apunta a Mailpit (http://localhost:8025), que captura los
 *   correos sin enviarlos; en producción puede ser Gmail con contraseña de aplicación.
 * - brevo: API HTTPS de Brevo (plan gratuito, 300 correos al día). Sirve donde el hosting bloquea los puertos
 *   SMTP, porque solo usa HTTPS (puerto 443).
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly driver: 'smtp' | 'brevo';
  private readonly from: string;
  private readonly apiKey?: string;
  private readonly transporter?: Transporter;

  constructor(config: ConfigService) {
    this.from = config.getOrThrow<string>('MAIL_FROM');
    this.driver = config.get<'smtp' | 'brevo'>('MAIL_DRIVER', 'smtp');
    if (this.driver === 'brevo') {
      this.apiKey = config.getOrThrow<string>('BREVO_API_KEY');
      return;
    }
    const user = config.get<string>('SMTP_USER');
    this.transporter = createTransport({
      host: config.getOrThrow<string>('SMTP_HOST'),
      port: config.get<number>('SMTP_PORT', 1025),
      secure: config.get<boolean>('SMTP_SECURE', false),
      auth: user ? { user, pass: config.get<string>('SMTP_PASS') } : undefined,
    });
  }

  async send(message: MailMessage): Promise<void> {
    const destinatarios = [message.to].flat();
    if (this.driver === 'brevo') {
      const res = await fetch(`${BREVO_API}/smtp/email`, {
        method: 'POST',
        headers: { 'api-key': this.apiKey!, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          sender: separarRemitente(this.from),
          to: destinatarios.map((email) => ({ email })),
          subject: message.subject,
          htmlContent: message.html,
          textContent: message.text,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      // Un error aquí deja la notificación pendiente y la cola la reintenta (CP-35)
      if (!res.ok) throw new Error(`Brevo respondió ${res.status}: ${(await res.text()).slice(0, 300)}`);
      const { messageId } = (await res.json()) as { messageId?: string };
      this.logger.log(`Correo enviado a ${destinatarios.join(', ')} por Brevo (id ${messageId ?? '?'})`);
      return;
    }
    const info = await this.transporter!.sendMail({ from: this.from, ...message });
    this.logger.log(`Correo enviado a ${destinatarios.join(', ')} (id ${info.messageId})`);
  }

  /** Comprueba la conexión con el servidor de correo (lo usa /health). */
  async verify(): Promise<void> {
    if (this.driver === 'brevo') {
      const res = await fetch(`${BREVO_API}/account`, { headers: { 'api-key': this.apiKey!, accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw new Error(`Brevo respondió ${res.status}`);
      return;
    }
    await this.transporter!.verify();
  }
}