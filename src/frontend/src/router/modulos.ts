import type { RouteComponent } from 'vue-router';
import type { Rol } from '@/stores/auth';

export interface Modulo {
  name: string;
  path: string;
  titulo: string;
  descripcion: string;
  icono: string;
  /** Roles con acceso; si se omite, el módulo es visible para todos. */
  roles?: readonly Rol[];
  component: () => Promise<RouteComponent>;
}

export const MODULOS: readonly Modulo[] = [
  {
    name: 'dashboard',
    path: 'dashboard',
    titulo: 'Inicio',
    descripcion: 'Tu resumen: cada perfil ve lo que le corresponde.',
    icono: 'pi pi-home',
    component: () => import('@/views/DashboardView.vue'),
  },
  {
    name: 'proyectos',
    path: 'proyectos',
    titulo: 'Proyectos',
    descripcion: 'Los proyectos que te corresponden, con su equipo y su plan.',
    icono: 'pi pi-briefcase',
    component: () => import('@/views/Proyectos/ProyectosListView.vue'),
  },
  {
    name: 'revision',
    path: 'revision',
    titulo: 'Revisión de avances',
    descripcion: 'Avances enviados por los técnicos, con su evidencia, para aprobarlos u observarlos.',
    icono: 'pi pi-inbox',
    roles: ['administrador', 'supervisor'],
    component: () => import('@/views/Revision/BandejaRevisionView.vue'),
  },
  {
    name: 'cronograma',
    path: 'cronograma',
    titulo: 'Cronograma',
    descripcion: 'Atajo al trabajo programado. También disponible dentro de cada proyecto.',
    icono: 'pi pi-calendar',
    roles: ['tecnico', 'supervisor', 'administrador'],
    component: () => import('@/views/CronogramaView.vue'),
  },
  {
    name: 'desembolsos',
    path: 'desembolsos',
    titulo: 'Finanzas',
    descripcion: 'Presupuesto, cuotas de desembolso y gastos. También dentro de cada proyecto.',
    icono: 'pi pi-dollar',
    roles: ['administrador', 'supervisor'],
    component: () => import('@/views/DesembolsosView.vue'),
  },
  {
    name: 'reportes',
    path: 'reportes',
    titulo: 'Informes',
    descripcion: 'PDF de seguimiento y Excel de indicadores. También dentro de cada proyecto.',
    icono: 'pi pi-file-pdf',
    roles: ['supervisor', 'administrador'],
    component: () => import('@/views/ReportesView.vue'),
  },
  {
    name: 'usuarios',
    path: 'usuarios',
    titulo: 'Usuarios',
    descripcion: 'Crea, edita, desactiva y elimina las cuentas del personal.',
    icono: 'pi pi-users',
    roles: ['administrador'],
    component: () => import('@/views/usuarios/UsuariosView.vue'),
  },
  {
    name: 'bitacora',
    path: 'bitacora',
    titulo: 'Bitácora',
    descripcion: 'Registro inalterable de quién modificó qué y cuándo.',
    icono: 'pi pi-history',
    roles: ['administrador'],
    component: () => import('@/views/Bitacora/BitacoraView.vue'),
  },
  {
    name: 'notificaciones',
    path: 'notificaciones',
    titulo: 'Cola de correos',
    descripcion: 'Avisos automáticos por correo: enviados, en espera de reintento y fallidos.',
    icono: 'pi pi-envelope',
    roles: ['administrador'],
    component: () => import('@/views/Notificaciones/NotificacionesView.vue'),
  },
];
