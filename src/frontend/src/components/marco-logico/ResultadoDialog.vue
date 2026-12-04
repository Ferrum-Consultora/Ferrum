<script setup lang="ts">
import Button from 'primevue/button';
import Dialog from 'primevue/dialog';
import InputNumber from 'primevue/inputnumber';
import InputText from 'primevue/inputtext';
import Message from 'primevue/message';
import Select from 'primevue/select';
import Textarea from 'primevue/textarea';
import { computed, reactive, ref, watch } from 'vue';
import { crearResultado, editarResultado, type Resultado } from '@/api/marcoLogico';
import type { ObjetivoEspecifico } from '@/api/objetivos';
import { mensajeDeError } from '@/utils/errores';

const props = defineProps<{
  proyectoId: string;
  sugerencia: string;
  objetivos?: ObjetivoEspecifico[];
  /** Si viene, el diálogo edita ese resultado en lugar de crear uno nuevo. */
  inicial?: Resultado | null;
}>();
const visible = defineModel<boolean>('visible', { required: true });
const emit = defineEmits<{ guardado: [] }>();

const form = reactive({
  codigo: '',
  descripcion: '',
  objetivoEspecificoId: null as string | null,
  peso: null as number | null,
});
const requiereOe = computed(() => (props.objetivos?.length ?? 0) > 0);
const enviado = ref(false);
const guardando = ref(false);
const errorServidor = ref<string | null>(null);
const editando = computed(() => !!props.inicial);

watch(visible, (abierto) => {
  if (!abierto) return;
  form.codigo = props.inicial?.codigo ?? props.sugerencia;
  form.descripcion = props.inicial?.descripcion ?? '';
  form.objetivoEspecificoId = props.inicial?.objetivoEspecificoId ?? null;
  form.peso = props.inicial?.peso ?? null;
  enviado.value = false;
  errorServidor.value = null;
});

const errores = computed(() => ({
  codigo: form.codigo.trim() ? undefined : 'Ingresa el código, por ejemplo R.1.',
  descripcion: form.descripcion.trim() ? undefined : 'Describe qué se espera lograr.',
  objetivo:
    !requiereOe.value || form.objetivoEspecificoId
      ? undefined
      : 'Vincula el resultado a un objetivo específico.',
}));

async function guardar() {
  enviado.value = true;
  errorServidor.value = null;
  if (errores.value.codigo || errores.value.descripcion || errores.value.objetivo) return;
  if (!form.objetivoEspecificoId) {
    errorServidor.value = 'Primero crea un objetivo específico y luego el resultado.';
    return;
  }
  guardando.value = true;
  try {
    const dto = {
      codigo: form.codigo.trim(),
      descripcion: form.descripcion.trim(),
      objetivoEspecificoId: form.objetivoEspecificoId,
      ...(form.peso === null ? {} : { peso: form.peso }),
    };
    if (props.inicial) await editarResultado(props.proyectoId, props.inicial.id, dto);
    else await crearResultado(props.proyectoId, dto);
    emit('guardado');
    visible.value = false;
  } catch (e) {
    errorServidor.value = mensajeDeError(e, 'No se pudo guardar el resultado.');
  } finally {
    guardando.value = false;
  }
}
</script>

<template>
  <Dialog
    v-model:visible="visible"
    modal
    :header="editando ? 'Editar resultado' : 'Nuevo resultado'"
    class="w-full max-w-lg"
    :closable="!guardando"
  >
    <form
      class="flex flex-col gap-4"
      novalidate
      data-test="form-resultado"
      @submit.prevent="guardar"
    >
      <Message
        v-if="errorServidor"
        severity="error"
        size="small"
        data-test="error-servidor"
      >
        {{ errorServidor }}
      </Message>
      <div class="flex flex-col gap-1.5">
        <label
          for="res-codigo"
          class="text-sm font-medium text-slate-700"
        >Código</label>
        <InputText
          id="res-codigo"
          v-model="form.codigo"
          maxlength="20"
          placeholder="R.1"
          :invalid="enviado && !!errores.codigo"
          :disabled="guardando"
        />
        <Message
          v-if="enviado && errores.codigo"
          severity="error"
          size="small"
          variant="simple"
        >
          {{ errores.codigo }}
        </Message>
      </div>
      <div
        v-if="objetivos?.length"
        class="flex flex-col gap-1.5"
      >
        <label
          for="res-oe"
          class="text-sm font-medium text-slate-700"
        >Objetivo específico *</label>
        <Select
          v-model="form.objetivoEspecificoId"
          input-id="res-oe"
          :options="objetivos"
          :option-label="(o: ObjetivoEspecifico) => `${o.codigo} · ${o.descripcion}`"
          option-value="id"
          placeholder="Elige el OE"
          :disabled="guardando"
          :invalid="enviado && !!errores.objetivo"
          data-test="res-objetivo"
        />
        <Message
          v-if="enviado && errores.objetivo"
          severity="error"
          size="small"
          variant="simple"
        >
          {{ errores.objetivo }}
        </Message>
        <p class="text-xs text-slate-500">
          Obligatorio: el plan es OE → Resultado → Indicadores / Actividades.
        </p>
      </div>
      <Message
        v-else
        severity="warn"
        size="small"
      >
        Crea al menos un objetivo específico antes de añadir resultados.
      </Message>
      <div class="flex flex-col gap-1.5">
        <label
          for="res-peso"
          class="text-sm font-medium text-slate-700"
        >Peso bajo el OE (opcional)</label>
        <InputNumber
          v-model="form.peso"
          input-id="res-peso"
          :min="0"
          :max="100"
          :max-fraction-digits="2"
          suffix=" %"
          placeholder="Vacío = partes iguales"
          :disabled="guardando"
          fluid
          data-test="res-peso"
        />
        <p class="text-xs text-slate-500">
          Los resultados del mismo OE suman 100 %. Si lo dejas vacío, el sistema reparte en partes iguales (y reequilibra al añadir más).
        </p>
      </div>
      <div class="flex flex-col gap-1.5">
        <label
          for="res-descripcion"
          class="text-sm font-medium text-slate-700"
        >Qué se espera lograr</label>
        <Textarea
          id="res-descripcion"
          v-model="form.descripcion"
          rows="4"
          auto-resize
          placeholder="Las personas de la zona se llevan bien…"
          :invalid="enviado && !!errores.descripcion"
          :disabled="guardando"
        />
        <Message
          v-if="enviado && errores.descripcion"
          severity="error"
          size="small"
          variant="simple"
        >
          {{ errores.descripcion }}
        </Message>
      </div>
      <div class="flex justify-end gap-2">
        <Button
          type="button"
          label="Cancelar"
          severity="secondary"
          text
          :disabled="guardando"
          @click="visible = false"
        />
        <Button
          type="submit"
          :label="editando ? 'Guardar cambios' : 'Crear resultado'"
          :loading="guardando"
          data-test="guardar-resultado"
        />
      </div>
    </form>
  </Dialog>
</template>
