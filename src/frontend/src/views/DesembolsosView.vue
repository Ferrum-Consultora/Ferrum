<script setup lang="ts">
import Message from 'primevue/message';
import Select from 'primevue/select';
import { onMounted, ref } from 'vue';
import { listarProyectos, type ProyectoResumen } from '@/api/proyectos';
import FinanzasProyecto from '@/components/finanzas/FinanzasProyecto.vue';
import { useAuthStore } from '@/stores/auth';
import { mensajeDeError } from '@/utils/errores';

/** Finanzas del proyecto: tramos (SGP-84), desembolsos recibidos y gastos por actividad (SGP-117). */
const auth = useAuthStore();
const proyectos = ref<ProyectoResumen[]>([]);
const proyectoId = ref<string | null>(null);
const cargando = ref(true);
const error = ref('');

onMounted(async () => {
  try {
    const items: ProyectoResumen[] = [];
    let page = 1;
    let total = 0;
    do {
      const r = await listarProyectos({ page, limit: 50 });
      items.push(...r.items);
      total = r.total;
      if (!r.items.length) break;
      page++;
    } while (items.length < total);
    proyectos.value = items;
    proyectoId.value = items[0]?.id ?? null;
  } catch (e) {
    error.value = mensajeDeError(e, 'No se pudieron cargar los proyectos.');
  } finally {
    cargando.value = false;
  }
});
</script>

<template>
  <div class="mx-auto max-w-5xl space-y-5">
    <section class="rounded-xl bg-white p-5 shadow-sm ring-1 ring-slate-900/5">
      <label
        for="finanzas-proyecto"
        class="mb-2 block text-sm font-medium text-slate-700"
      >Proyecto</label>
      <Select
        v-model="proyectoId"
        input-id="finanzas-proyecto"
        aria-label="Proyecto"
        :options="proyectos"
        :option-label="(p: ProyectoResumen) => `${p.codigo} · ${p.nombre}`"
        option-value="id"
        filter
        placeholder="Selecciona un proyecto"
        class="w-full"
        :disabled="cargando"
      />
      <p
        v-if="!cargando && !proyectos.length && !error"
        class="mt-3 text-sm text-slate-500"
      >
        No hay proyectos todavía.
      </p>
      <Message
        v-if="error"
        severity="error"
        class="mt-3"
      >
        {{ error }}
      </Message>
    </section>

    <FinanzasProyecto
      v-if="proyectoId"
      :key="proyectoId"
      :proyecto-id="proyectoId"
      :puede-editar="auth.role === 'administrador'"
    />
  </div>
</template>