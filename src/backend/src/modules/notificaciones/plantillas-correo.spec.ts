import type { ContextoCorreo } from './notificaciones.types';
import { formatoBs, formatoFecha, plantillaCorreo } from './plantillas-correo';

const base: ContextoCorreo = {
  destinatario: 'Lucía Mamani',
  proyecto: { id: 'p1', codigo: 'PRY-AGRO-2026', nombre: 'Producción agroecológica' },
  objeto: { codigo: 'I.O.V. 1.1', nombre: 'Huertos instalados' },
  autor: 'Lucía Mamani',
  revisor: 'Andrea Quispe',
  valorReportado: '40.00',
  fechaCorte: '2026-11-26',
  urlBase: 'http://localhost:5173',
};

describe('plantillas de correo (SGP-101)', () => {
  it('formatea montos en bolivianos y fechas en español', () => {
    expect(formatoBs('150000')).toBe('Bs 150.000,00');
    expect(formatoFecha('2026-11-26')).toBe('26 de noviembre de 2026');
  });

  it('avance enviado: al administrador, con enlace a la bandeja de revisión', () => {
    const c = plantillaCorreo('AVANCE_ENVIADO', base);
    expect(c.subject).toBe('Avance por revisar · I.O.V. 1.1 · PRY-AGRO-2026');
    expect(c.text).toContain('Lucía Mamani envió a revisión un avance de I.O.V. 1.1 · Huertos instalados');
    expect(c.text).toContain('http://localhost:5173/revision');
    expect(c.html).toContain('href="http://localhost:5173/revision"');
  });

  it('avance observado: incluye el comentario del revisor', () => {
    const c = plantillaCorreo('AVANCE_OBSERVADO', { ...base, observacion: 'Falta la firma del acta' });
    expect(c.subject).toContain('tiene observaciones');
    expect(c.text).toContain('Comentario: Falta la firma del acta');
    expect(c.html).toContain('Falta la firma del acta');
    expect(c.text).toContain('/proyectos/p1/marco-logico');
  });

  it('avance aprobado: dice quién lo aprobó', () => {
    const c = plantillaCorreo('AVANCE_APROBADO', base);
    expect(c.text).toContain('Andrea Quispe aprobó tu avance');
    expect(c.text).not.toContain('Comentario:');
  });

  it('tramo habilitado: número y monto del tramo', () => {
    const c = plantillaCorreo('TRAMO_HABILITADO', { ...base, tramo: { numero: 2, monto: '370000.00' } });
    expect(c.subject).toBe('Tramo 2 habilitado · PRY-AGRO-2026');
    expect(c.text).toContain('Bs 370.000,00');
    expect(c.text).toContain('/desembolsos');
  });

  it('actividad retrasada: fecha de fin vencida', () => {
    const c = plantillaCorreo('ACTIVIDAD_RETRASADA', { ...base, objeto: { codigo: 'A.1.1', nombre: 'Talleres' }, fechaFin: '2026-03-01' });
    expect(c.subject).toBe('Actividad retrasada · A.1.1 · PRY-AGRO-2026');
    expect(c.text).toContain('debía terminar el 1 de marzo de 2026');
  });

  it('escapa el HTML de lo que escriben los usuarios', () => {
    const c = plantillaCorreo('AVANCE_OBSERVADO', { ...base, observacion: '<script>alert(1)</script>' });
    expect(c.html).not.toContain('<script>');
    expect(c.html).toContain('&lt;script&gt;');
  });
});