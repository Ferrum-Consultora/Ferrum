import { createRouter, createWebHistory } from 'vue-router';
import MainLayout from '@/layouts/MainLayout.vue';
import { useAuthStore, type Rol } from '@/stores/auth';
import { MODULOS } from './modulos';

declare module 'vue-router' {
  interface RouteMeta {
    titulo?: string;
    descripcion?: string;
    roles?: readonly Rol[];
    /** `false` cuando la vista dibuja su propio título dentro del contenido. */
    encabezado?: boolean;
    /** Accesible sin sesión (login y recuperación de contraseña). */
    publica?: boolean;
  }
}

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/login',
      name: 'login',
      component: () => import('@/views/auth/LoginView.vue'),
      meta: { titulo: 'Iniciar sesión', publica: true },
    },
    {
      path: '/olvide-mi-contrasena',
      name: 'olvide-contrasena',
      component: () => import('@/views/auth/OlvideContrasenaView.vue'),
      meta: { titulo: 'Recuperar contraseña', publica: true },
    },
    {
      path: '/restablecer',
      name: 'restablecer-password',
      component: () => import('@/views/auth/RestablecerPasswordView.vue'),
      meta: { titulo: 'Nueva contraseña', publica: true },
    },
    {
      path: '/',
      component: MainLayout,
      redirect: { name: 'dashboard' },
      children: [
        ...MODULOS.map((m) => ({
          path: m.path,
          name: m.name,
          component: m.component,
          meta: { titulo: m.titulo, descripcion: m.descripcion, roles: m.roles },
        })),
        {
          path: 'proyectos/nuevo',
          name: 'crear-proyecto',
          component: () => import('@/views/Proyectos/CrearProyectoView.vue'),
          meta: { titulo: 'Nuevo proyecto', roles: ['administrador'] as const, encabezado: false },
        },
        {
          path: 'proyectos/:id',
          component: () => import('@/views/Proyectos/ProyectoHubLayout.vue'),
          props: true,
          meta: { encabezado: false },
          children: [
            {
              path: '',
              name: 'detalle-proyecto',
              redirect: (to) => ({ name: 'proyecto-resumen', params: to.params }),
            },
            {
              path: 'resumen',
              name: 'proyecto-resumen',
              component: () => import('@/views/Proyectos/DetalleProyectoView.vue'),
              props: true,
              meta: { titulo: 'Resumen del proyecto', encabezado: false },
            },
            {
              path: 'plan',
              name: 'proyecto-plan',
              component: () => import('@/views/Proyectos/MarcoLogicoProyectoView.vue'),
              props: true,
              meta: { titulo: 'Plan del proyecto', encabezado: false },
            },
            {
              path: 'trabajo',
              name: 'proyecto-trabajo',
              component: () => import('@/views/Proyectos/ProyectoTrabajoTab.vue'),
              props: true,
              meta: { titulo: 'Trabajo del proyecto', encabezado: false },
            },
            {
              path: 'finanzas',
              name: 'proyecto-finanzas',
              component: () => import('@/views/Proyectos/ProyectoFinanzasTab.vue'),
              props: true,
              meta: {
                titulo: 'Finanzas del proyecto',
                encabezado: false,
                roles: ['administrador', 'supervisor'] as const,
              },
            },
            {
              path: 'informes',
              name: 'proyecto-informes',
              component: () => import('@/views/Proyectos/ProyectoInformesTab.vue'),
              props: true,
              meta: {
                titulo: 'Informes del proyecto',
                encabezado: false,
                roles: ['administrador', 'supervisor'] as const,
              },
            },
          ],
        },
        // Compatibilidad con enlaces antiguos
        {
          path: 'proyectos/:id/marco-logico',
          name: 'marco-logico-proyecto',
          redirect: (to) => ({ name: 'proyecto-plan', params: to.params, hash: to.hash }),
        },
      ],
    },
    { path: '/:pathMatch(.*)*', redirect: { name: 'dashboard' } },
  ],
});

const INICIO = ['/', '/dashboard'];

router.beforeEach(async (to) => {
  const auth = useAuthStore();
  await auth.restaurarSesion();

  if (to.meta.publica) {
    if (auth.autenticado && to.name === 'login') return { name: 'dashboard' };
    return;
  }
  if (!auth.autenticado) {
    return { name: 'login', query: INICIO.includes(to.path) ? {} : { redirect: to.fullPath } };
  }
  if (!auth.tieneAcceso(to.meta.roles)) return { name: 'dashboard' };
});
