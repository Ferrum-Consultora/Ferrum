<script setup lang="ts">
import { isAxiosError } from 'axios';
import Skeleton from 'primevue/skeleton';
import Tag from 'primevue/tag';
import { computed, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { obtenerProyecto, type Proyecto } from '@/api/proyectos';
import { useAuthStore } from '@/stores/auth';
import { ESTADOS_PROYECTO } from './estadoProyecto';

/**
 * Hub del proyecto: Resumen | Plan | Trabajo | Finanzas | Informes.
 * Unifica la navegación que antes estaba repartida en módulos sueltos.
 */
const props = defineProps<{ id: string }>();
const route = useRoute();
const auth = useAuthStore();

const proyecto = ref<Proyecto | null>(null);
const cargando = ref(true);
const noEncontrado = ref(false);

const estado = computed(() => (proyecto.value ? ESTADOS_PROYECTO[proyecto.value.estado] : null));

const pestañas = computed(() => {
  const base = [
    { name: 'proyecto-resumen', label: 'Resumen', icono: 'pi pi-info-circle' },
    { name: 'proyecto-plan', label: 'Plan', icono: 'pi pi-sitemap' },
    { name: 'proyecto-trabajo', label: 'Trabajo', icono: 'pi pi-calendar' },
  ];
  if (auth.tieneAcceso(['administrador', 'supervisor'])) {
    base.push({ name: 'proyecto-finanzas', label: 'Finanzas', icono: 'pi pi-dollar' });
    base.push({ name: 'proyecto-informes', label: 'Informes', icono: 'pi pi-file-pdf' });
  }
  return base;
});

async function cargar() {
  cargando.value = true;
  noEncontrado.value = false;
  try {
    proyecto.value = await obtenerProyecto(props.id);
  } catch (e) {
    proyecto.value = null;
    noEncontrado.value = isAxiosError(e) && e.response?.status === 404;
  } finally {
    cargando.value = false;
  }
}

watch(() => props.id, cargar, { immediate: true });

/** El resumen puede actualizar el proyecto (estado, presupuesto, datos). */
function sincronizar(p: Proyecto) {
  proyecto.value = p;
}
</script>

<template>
  <div class="mx-auto max-w-5xl space-y-5">
    <RouterLink
      :to="{ name: 'proyectos' }"
      class="inline-flex items-center gap-2 text-sm text-slate-500 transition-colors hover:text-slate-800"
    >
      <i class="pi pi-arrow-left text-xs" />
      Volver a proyectos
    </RouterLink>

    <section
      v-if="cargando"
      class="space-y-3 rounded-xl bg-white p-6 shadow-sm ring-1 ring-slate-900/5"
      aria-busy="true"
    >
      <Skeleton width="8rem" height="0.875rem" />
      <Skeleton width="60%" height="1.75rem" />
      <Skeleton width="100%" height="2.5rem" />
    </section>

    <section
      v-else-if="noEncontrado"
      class="rounded-xl bg-white p-10 text-center shadow-sm ring-1 ring-slate-900/5"
      data-test="hub-no-encontrado"
    >
      <i class="pi pi-search text-3xl text-slate-300" />
      <h1 class="mt-3 text-lg font-semibold text-slate-800">Proyecto no encontrado</h1>
      <p class="mt-1 text-sm text-slate-500">El proyecto solicitado no existe o fue eliminado.</p>
    </section>

    <template v-else-if="proyecto && estado">
      <header class="rounded-xl bg-white p-5 shadow-sm ring-1 ring-slate-900/5">
        <p class="text-xs font-medium uppercase tracking-wider text-slate-500">
          {{ proyecto.codigo }}
        </p>
        <div class="mt-1 flex flex-wrap items-center gap-3">
          <h1 class="text-xl font-semibold text-slate-800" data-test="hub-titulo">
            {{ proyecto.nombre }}
          </h1>
          <Tag
            :value="estado.label"
            :icon="estado.icono"
            :class="estado.clases"
            rounded
          />
        </div>

        <nav
          class="mt-5 flex flex-wrap gap-1 border-t border-slate-100 pt-4"
          aria-label="Secciones del proyecto"
          data-test="hub-tabs"
        >
          <RouterLink
            v-for="t in pestañas"
            :key="t.name"
            :to="{ name: t.name, params: { id } }"
            :class="[
              'inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
              route.name === t.name
                ? 'bg-violet-700 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
            ]"
            :data-test="`tab-${t.name}`"
          >
            <i :class="[t.icono, 'text-xs']" />
            {{ t.label }}
          </RouterLink>
        </nav>
      </header>

      <RouterView @proyecto-actualizado="sincronizar" />
    </template>
  </div>
</template>
