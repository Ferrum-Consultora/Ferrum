<script setup lang="ts">
import Button from 'primevue/button';
import Dialog from 'primevue/dialog';
import InputNumber from 'primevue/inputnumber';
import InputText from 'primevue/inputtext';
import Message from 'primevue/message';
import Select from 'primevue/select';
import { useToast } from 'primevue/usetoast';
import { reactive, ref, watch } from 'vue';
import { EXTENSIONES_ADMITIDAS, MAX_ARCHIVO_MB, motivoArchivoInvalido } from '@/api/avances';
import { hoyBolivia, registrarGasto, type FinanzasProyecto } from '@/api/finanzas';
import { mensajeDeError } from '@/utils/errores';
import { formatoMonto } from '@/utils/formato';

/** SGP-117 (CP-16): registra un gasto de una actividad con su comprobante; no puede superar el saldo. */
const props = defineProps<{
  proyectoId: string;
  saldo: number;
  inicioProyecto: string;
  actividades: Array<{ id: string; codigo: string; nombre: string }>;
}>();
const visible = defineModel<boolean>('visible', { required: true });
const emit = defineEmits<{ registrado: [finanzas: FinanzasProyecto] }>();
const toast = useToast();

const form = reactive({ actividadId: null as string | null, monto: null as number | null, fecha: '', concepto: '', archivo: null as File | null });
const errores = ref<Record<string, string>>({});
const guardando = ref(false);

watch(visible, (abierto) => {
  if (!abierto) return;
  Object.assign(form, { actividadId: null, monto: null, fecha: hoyBolivia(), concepto: '', archivo: null });
  errores.value = {};
});

const etiqueta = (a: { codigo: string; nombre: string }) => `${a.codigo} · ${a.nombre}`;

function elegir(e: Event) {
  form.archivo = (e.target as HTMLInputElement).files?.[0] ?? null;
}

async function guardar() {
  const e: Record<string, string> = {};
  if (!form.actividadId) e.actividad = 'Elige la actividad a la que corresponde el gasto.';
  if (form.monto === null || form.monto <= 0) e.monto = 'Indica el monto del gasto.';
  else if (form.monto > props.saldo + 0.001) e.monto = `Supera el saldo desembolsado disponible (${formatoMonto(props.saldo)}).`;
  if (!form.fecha) e.fecha = 'Indica la fecha del gasto.';
  else if (form.fecha > hoyBolivia()) e.fecha = 'La fecha no puede ser futura.';
  else if (form.fecha < props.inicioProyecto) e.fecha = 'La fecha no puede ser anterior al inicio del proyecto.';
  if (!form.concepto.trim()) e.concepto = 'Escribe el concepto: qué se compró o pagó.';
  if (!form.archivo) e.archivo = 'Adjunta el comprobante (factura o recibo).';
  else {
    const motivo = motivoArchivoInvalido(form.archivo);
    if (motivo) e.archivo = motivo;
  }
  errores.value = e;
  if (Object.keys(e).length) return;

  guardando.value = true;
  try {
    const f = await registrarGasto(
      props.proyectoId,
      { actividadId: form.actividadId!, monto: form.monto!.toFixed(2), fecha: form.fecha, concepto: form.concepto.trim() },
      form.archivo!,
    );
    emit('registrado', f);
    toast.add({ severity: 'success', summary: 'Gasto registrado', detail: 'El saldo y la ejecución presupuestaria se actualizaron.', life: 5000 });
    visible.value = false;
  } catch (err) {
    toast.add({ severity: 'error', summary: 'No se pudo registrar el gasto', detail: mensajeDeError(err), life: 7000 });
  } finally {
    guardando.value = false;
  }
}
</script>

<template>
  <Dialog
    v-model:visible="visible"
    modal
    header="Registrar gasto"
    class="w-full max-w-lg"
    :breakpoints="{ '640px': '100vw' }"
  >
    <form
      class="space-y-4"
      novalidate
      data-test="form-gasto"
      @submit.prevent="guardar"
    >
      <p class="rounded-md bg-slate-50 px-3 py-2 text-sm text-slate-600">
        Saldo disponible: <strong class="tabular-nums text-slate-800">{{ formatoMonto(saldo) }}</strong>
      </p>
      <div>
        <label
          for="gasto-actividad"
          class="mb-1 block text-sm font-medium text-slate-700"
        >Actividad <span class="text-primary">*</span></label>
        <Select
          v-model="form.actividadId"
          input-id="gasto-actividad"
          :options="actividades"
          :option-label="etiqueta"
          option-value="id"
          placeholder="Elige la actividad"
          filter
          :invalid="!!errores.actividad"
          fluid
        />
      </div>
      <div class="grid gap-3 sm:grid-cols-2">
        <div>
          <label
            for="gasto-monto"
            class="mb-1 block text-sm font-medium text-slate-700"
          >Monto (Bs) <span class="text-primary">*</span></label>
          <InputNumber
            v-model="form.monto"
            input-id="gasto-monto"
            mode="decimal"
            locale="es-BO"
            :min-fraction-digits="2"
            :max-fraction-digits="2"
            :min="0"
            placeholder="0,00"
            :invalid="!!errores.monto"
            fluid
          />
        </div>
        <div>
          <label
            for="gasto-fecha"
            class="mb-1 block text-sm font-medium text-slate-700"
          >Fecha <span class="text-primary">*</span></label>
          <InputText
            id="gasto-fecha"
            v-model="form.fecha"
            type="date"
            :min="inicioProyecto"
            :max="hoyBolivia()"
            :invalid="!!errores.fecha"
            fluid
          />
        </div>
      </div>
      <div>
        <label
          for="gasto-concepto"
          class="mb-1 block text-sm font-medium text-slate-700"
        >Concepto <span class="text-primary">*</span></label>
        <InputText
          id="gasto-concepto"
          v-model="form.concepto"
          maxlength="500"
          placeholder="Semillas de cacao para 20 familias"
          :invalid="!!errores.concepto"
          fluid
        />
      </div>
      <div>
        <label
          for="gasto-archivo"
          class="mb-1 block text-sm font-medium text-slate-700"
        >Comprobante <span class="text-primary">*</span></label>
        <input
          id="gasto-archivo"
          type="file"
          :accept="EXTENSIONES_ADMITIDAS"
          class="block w-full text-sm text-slate-600 file:mr-3 file:rounded-md file:border-0 file:bg-violet-50 file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-violet-700 hover:file:bg-violet-100"
          data-test="input-comprobante"
          @change="elegir"
        >
        <small class="text-xs text-slate-500">Factura o recibo: PDF, JPG, PNG o WEBP, hasta {{ MAX_ARCHIVO_MB }} MB.</small>
      </div>
      <Message
        v-for="(m, k) in errores"
        :key="k"
        severity="error"
        size="small"
        :data-test="`error-${k}`"
      >
        {{ m }}
      </Message>
      <div class="flex justify-end gap-2">
        <Button
          label="Cancelar"
          severity="secondary"
          text
          :disabled="guardando"
          @click="visible = false"
        />
        <Button
          type="submit"
          label="Registrar gasto"
          icon="pi pi-check"
          :loading="guardando"
          data-test="guardar-gasto"
        />
      </div>
    </form>
  </Dialog>
</template>