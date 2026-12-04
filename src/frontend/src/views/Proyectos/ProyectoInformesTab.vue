<script setup lang="ts">
import Button from 'primevue/button';
import { useToast } from 'primevue/usetoast';
import { computed, ref } from 'vue';
import { obtenerProyecto, type Proyecto } from '@/api/proyectos';
import { descargarReportePdf, exportarIndicadoresExcel } from '@/api/reportes';
import { mensajeDeError } from '@/utils/errores';
import { onMounted } from 'vue';

const props = defineProps<{ id: string }>();
const toast = useToast();
const proyecto = ref<Proyecto | null>(null);
const descargandoPdf = ref(false);
const exportandoExcel = ref(false);
const ocupado = computed(() => descargandoPdf.value || exportandoExcel.value);

onMounted(async () => {
  try {
    proyecto.value = await obtenerProyecto(props.id);
  } catch {
    proyecto.value = null;
  }
});

async function descargarPdf() {
  descargandoPdf.value = true;
  try {
    await descargarReportePdf(props.id);
    toast.add({ severity: 'success', summary: 'PDF listo', detail: 'Se descargó Reporte_Proyecto.pdf', life: 4000 });
  } catch (e) {
    toast.add({ severity: 'error', summary: 'No se pudo generar el PDF', detail: mensajeDeError(e), life: 6000 });
  } finally {
    descargandoPdf.value = false;
  }
}

async function exportarExcel() {
  exportandoExcel.value = true;
  try {
    await exportarIndicadoresExcel(props.id);
    toast.add({ severity: 'success', summary: 'Excel listo', detail: 'Se descargó Indicadores_Proyecto.xlsx', life: 4000 });
  } catch (e) {
    toast.add({ severity: 'error', summary: 'No se pudo exportar el Excel', detail: mensajeDeError(e), life: 6000 });
  } finally {
    exportandoExcel.value = false;
  }
}
</script>

<template>
  <section class="rounded-xl bg-white p-6 shadow-sm ring-1 ring-slate-900/5">
    <h2 class="text-base font-semibold text-slate-800">
      Informes del proyecto
    </h2>
    <p class="mt-1 text-sm text-slate-500">
      Genera el informe de seguimiento en PDF o exporta los indicadores a Excel para el financiador.
      <span v-if="proyecto"> ({{ proyecto.codigo }})</span>
    </p>
    <div class="mt-5 grid gap-3 sm:grid-cols-2">
      <Button
        label="Descargar informe PDF"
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
        label="Exportar indicadores a Excel"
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
</template>
