<script setup lang="ts">
import Button from 'primevue/button';
import Dialog from 'primevue/dialog';
import InputNumber from 'primevue/inputnumber';
import InputText from 'primevue/inputtext';
import Message from 'primevue/message';
import { useToast } from 'primevue/usetoast';
import { reactive, ref, watch } from 'vue';
import { EXTENSIONES_ADMITIDAS, MAX_ARCHIVO_MB, motivoArchivoInvalido } from '@/api/avances';
import { hoyBolivia, registrarDesembolso, type FinanzasProyecto } from '@/api/finanzas';
import type { Tramo } from '@/api/tramos';
import { mensajeDeError } from '@/utils/errores';
import { formatoMonto } from '@/utils/formato';

/**
 * SGP-117 (CP-31): registra lo que el financiador transfirió para un tramo habilitado, con el comprobante
 * del depósito. El tramo pasa a Desembolsado y el saldo disponible sube.
 */
const props = defineProps<{ proyectoId: string; tramo: Tramo | null; inicioProyecto: string }>();
const visible = defineModel<boolean>('visible', { required: true });
const emit = defineEmits<{ registrado: [finanzas: FinanzasProyecto] }>();
const toast = useToast();

const form = reactive({ monto: null as number | null, fecha: '', archivo: null as File | null });
const errores = ref<Record<string, string>>({});
const guardando = ref(false);

watch(visible, (abierto) => {
  if (!abierto || !props.tramo) return;
  form.monto = Number(props.tramo.monto);
  form.fecha = hoyBolivia();
  form.archivo = null;
  errores.value = {};
});

function elegir(e: Event) {
  const input = e.target as HTMLInputElement;
  form.archivo = input.files?.[0] ?? null;
  errores.value = { ...errores.value, archivo: '' };
}

async function guardar() {
  const t = props.tramo!;
  const e: Record<string, string> = {};
  if (form.monto === null || form.monto <= 0) e.monto = 'Indica el monto recibido.';
  else if (form.monto > Number(t.monto)) e.monto = `No puede superar el monto de la cuota (${formatoMonto(t.monto)}).`;
  if (!form.fecha) e.fecha = 'Indica la fecha en que llegó el dinero.';
  else if (form.fecha > hoyBolivia()) e.fecha = 'La fecha no puede ser futura.';
  else if (form.fecha < props.inicioProyecto) e.fecha = 'La fecha no puede ser anterior al inicio del proyecto.';
  if (!form.archivo) e.archivo = 'Adjunta el comprobante del depósito.';
  else {
    const motivo = motivoArchivoInvalido(form.archivo);
    if (motivo) e.archivo = motivo;
  }
  errores.value = e;
  if (Object.values(e).some(Boolean)) return;

  guardando.value = true;
  try {
    const f = await registrarDesembolso(props.proyectoId, t.id, { fecha: form.fecha, monto: form.monto!.toFixed(2) }, form.archivo!);
    emit('registrado', f);
    toast.add({ severity: 'success', summary: `Desembolso de la cuota ${t.numero} registrado`, detail: 'El saldo disponible se actualizó.', life: 5000 });
    visible.value = false;
  } catch (err) {
    toast.add({ severity: 'error', summary: 'No se pudo registrar el desembolso', detail: mensajeDeError(err), life: 7000 });
  } finally {
    guardando.value = false;
  }
}
</script>

<template>
  <Dialog
    v-model:visible="visible"
    modal
    :header="tramo ? `Registrar desembolso · cuota ${tramo.numero}` : 'Registrar desembolso'"
    class="w-full max-w-lg"
    :breakpoints="{ '640px': '100vw' }"
  >
    <form
      v-if="tramo"
      class="space-y-4"
      novalidate
      data-test="form-desembolso"
      @submit.prevent="guardar"
    >
      <p class="text-sm text-slate-600">
        Anota lo que el financiador ya transfirió. El sistema no mueve dinero: solo lo registra con su comprobante.
      </p>
      <div class="grid gap-3 sm:grid-cols-2">
        <div>
          <label
            for="desembolso-monto"
            class="mb-1 block text-sm font-medium text-slate-700"
          >Monto recibido (Bs) <span class="text-primary">*</span></label>
          <InputNumber
            v-model="form.monto"
            input-id="desembolso-monto"
            mode="decimal"
            locale="es-BO"
            :min-fraction-digits="2"
            :max-fraction-digits="2"
            :min="0"
            :invalid="!!errores.monto"
            fluid
          />
          <small class="text-xs text-slate-500">Monto de la cuota: {{ formatoMonto(tramo.monto) }}</small>
        </div>
        <div>
          <label
            for="desembolso-fecha"
            class="mb-1 block text-sm font-medium text-slate-700"
          >Fecha de recepción <span class="text-primary">*</span></label>
          <InputText
            id="desembolso-fecha"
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
          for="desembolso-archivo"
          class="mb-1 block text-sm font-medium text-slate-700"
        >Comprobante <span class="text-primary">*</span></label>
        <input
          id="desembolso-archivo"
          type="file"
          :accept="EXTENSIONES_ADMITIDAS"
          class="block w-full text-sm text-slate-600 file:mr-3 file:rounded-md file:border-0 file:bg-violet-50 file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-violet-700 hover:file:bg-violet-100"
          data-test="input-comprobante"
          @change="elegir"
        >
        <small class="text-xs text-slate-500">PDF, JPG, PNG o WEBP, hasta {{ MAX_ARCHIVO_MB }} MB.</small>
      </div>
      <Message
        v-for="(m, k) in errores"
        v-show="m"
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
          label="Registrar desembolso"
          icon="pi pi-check"
          :loading="guardando"
          data-test="guardar-desembolso"
        />
      </div>
    </form>
  </Dialog>
</template>