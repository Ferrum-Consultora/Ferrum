/**
 * true cuando la API corre como función de Vercel (Vercel define VERCEL=1). Allí no hay un proceso vivo entre
 * peticiones: los temporizadores (cola de correos, revisión diaria) se reemplazan por tareas programadas.
 */
export const enVercel = (): boolean => Boolean(process.env.VERCEL);