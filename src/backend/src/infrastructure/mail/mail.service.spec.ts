import { ConfigService } from '@nestjs/config';
import { MailService, separarRemitente } from './mail.service';

const config = (vars: Record<string, unknown>) =>
  ({
    get: (k: string, d?: unknown) => (k in vars ? vars[k] : d),
    getOrThrow: (k: string) => {
      if (!(k in vars)) throw new Error(`Falta ${k}`);
      return vars[k];
    },
  }) as unknown as ConfigService;

describe('MailService', () => {
  afterEach(() => jest.restoreAllMocks());

  it('separa nombre y correo del remitente', () => {
    expect(separarRemitente('SGP Serfamilia <avisos@gmail.com>')).toEqual({ name: 'SGP Serfamilia', email: 'avisos@gmail.com' });
    expect(separarRemitente('"Ser Familia" <a@b.org>')).toEqual({ name: 'Ser Familia', email: 'a@b.org' });
    expect(separarRemitente('a@b.org')).toEqual({ email: 'a@b.org' });
  });

  describe('con MAIL_DRIVER=brevo', () => {
    const servicio = () => new MailService(config({ MAIL_DRIVER: 'brevo', BREVO_API_KEY: 'xkeysib-123', MAIL_FROM: 'SGP <avisos@gmail.com>' }));

    it('envía por la API HTTPS con la clave y el remitente verificado', async () => {
      const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify({ messageId: '<x@brevo>' }), { status: 201 }));
      await servicio().send({ to: 'lucia@gmail.com', subject: 'Hola', html: '<p>Hola</p>', text: 'Hola' });
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe('https://api.brevo.com/v3/smtp/email');
      expect((init.headers as Record<string, string>)['api-key']).toBe('xkeysib-123');
      expect(JSON.parse(init.body as string)).toEqual({
        sender: { name: 'SGP', email: 'avisos@gmail.com' },
        to: [{ email: 'lucia@gmail.com' }],
        subject: 'Hola',
        htmlContent: '<p>Hola</p>',
        textContent: 'Hola',
      });
    });

    it('si Brevo responde con error, lanza para que la cola reintente', async () => {
      jest.spyOn(global, 'fetch').mockResolvedValue(new Response('{"message":"sender not valid"}', { status: 400 }));
      await expect(servicio().send({ to: 'x@y.z', subject: 's', html: 'h' })).rejects.toThrow('Brevo respondió 400');
    });

    it('sin BREVO_API_KEY no arranca', () => {
      expect(() => new MailService(config({ MAIL_DRIVER: 'brevo', MAIL_FROM: 'a@b.c' }))).toThrow('BREVO_API_KEY');
    });
  });
});