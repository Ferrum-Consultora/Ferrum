<script setup lang="ts">
import Button from 'primevue/button';
import Message from 'primevue/message';
import Select from 'primevue/select';
import { useToast } from 'primevue/usetoast';
import { computed, onMounted, ref } from 'vue';
import { listarProyectos, type ProyectoResumen } from '@/api/proyectos';
import { descargarReportePdf, exportarIndicadoresExcel } from '@/api/reportes';
import { mensajeDeError } from '@/utils/errores';

/** SGP-86: generar PDF de seguimiento y exportar indicadores a Excel. */
const toast = useToast();
const proyectos = ref<ProyectoResumen[]>([]);
const proyectoId = ref<string | null>(null);
const cargando = ref(true);
const error = ref('');
const descargandoPdf = ref(false);
const exportandoExcel = ref(false);

const seleccionado = computed(() => proyectos.value.find((p) => p.id === proyectoId.value) ?? null);
const ocupado = computed(() => descargandoPdf.value || exportandoExcel.value);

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

async function descargarPdf() {
  if (!proyectoId.value) return;
  descargandoPdf.value = true;
  try {
    await descargarReportePdf(proyectoId.value);
    toast.add({ severity: 'success', summary: 'PDF listo', detail: 'Se descargó Reporte_Proyecto.pdf', life: 4000 });
  } catch (e) {
    toast.add({
      severity: 'error',
      summary: 'No se pudo generar el PDF',
      detail: mensajeDeError(e),
      life: 6000,
    });
  } finally {
    descargandoPdf.value = false;
  }
}

async function exportarExcel() {
  if (!proyectoId.value) return;
  exportandoExcel.value = true;
  try {
    await exportarIndicadoresExcel(proyectoId.value);
    toast.add({
      severity: 'success',
      summary: 'Excel listo',
      detail: 'Se descargó Indicadores_Proyecto.xlsx',
      life: 4000,
    });
  } catch (e) {
    toast.add({
      severity: 'error',
      summary: 'No se pudo exportar el Excel',
      detail: mensajeDeError(e),
      life: 6000,
    });
  } finally {
    exportandoExcel.value = false;
  }
}
</script>

<template>
  <div class="mx-auto max-w-5xl space-y-5">
    <section class="rounded-xl bg-white p-5 shadow-sm ring-1 ring-slate-900/5">
      <label
        for="reportes-proyecto"
        class="mb-2 block text-sm font-medium text-slate-700"
      >Proyecto</label>
      <Select
        v-model="proyectoId"
        input-id="reportes-proyecto"
        aria-label="Proyecto"
        :options="proyectos"
        :option-label="(p: ProyectoResumen) => `${p.codigo} · ${p.nombre}`"
        option-value="id"
        filter
        placeholder="Selecciona un proyecto"
        class="w-full"
        :disabled="cargando"
        data-test="select-proyecto"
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

    <section
      v-if="seleccionado"
      class="rounded-xl bg-white p-6 shadow-sm ring-1 ring-slate-900/5"
      data-test="panel-reportes"
    >
      <div class="mb-5">
        <p class="text-xs font-medium uppercase tracking-wide text-slate-400">
          {{ seleccionado.codigo }}
        </p>
        <h2 class="mt-1 text-lg font-semibold text-slate-800">
          {{ seleccionado.nombre }}
        </h2>
        <p class="mt-1 text-sm text-slate-500">
          Genera el reporte de seguimiento en PDF o exporta los indicadores (I.O.V.) a Excel para el financiador.
        </p>
      </div>

      <div class="grid gap-3 sm:grid-cols-2">
        <Button
          label="Descargar Reporte PDF"
          icon="pi pi-file-pdf"
          severity="danger"
          size="large"
          class="justify-center"
          :loading="descargandoPdf"
          :disabled="ocupado"
          data-test="descargar-pdf"
          @click="descargarPdf"
        />
        <Button
          label="Exportar Indicadores a Excel"
          icon="pi pi-file-excel"
          severity="success"
          size="large"
          class="justify-center"
          :loading="exportandoExcel"
          :disabled="ocupado"
          data-test="exportar-excel"
          @click="exportarExcel"
        />
      </div>
    </section>
  </div>
</template>
