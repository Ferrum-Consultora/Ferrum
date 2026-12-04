<script setup lang="ts">
import Button from 'primevue/button';
import DatePicker from 'primevue/datepicker';
import Dialog from 'primevue/dialog';
import InputText from 'primevue/inputtext';
import Message from 'primevue/message';
import Textarea from 'primevue/textarea';
import { computed, reactive, ref, watch } from 'vue';
import { actualizarProyecto, type Proyecto } from '@/api/proyectos';
import { mensajeDeError } from '@/utils/errores';

const props = defineProps<{ proyecto: Proyecto }>();
const visible = defineModel<boolean>('visible', { required: true });
const emit = defineEmits<{ guardado: [Proyecto] }>();

const NOMBRE_MAX = 250;

function deIso(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function aIso(d: Date): string {
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

const form = reactive({
  nombre: '',
  descripcion: '',
  objetivoGeneral: '',
  fechaInicio: null as Date | null,
  fechaFin: null as Date | null,
});
const enviado = ref(false);
const guardando = ref(false);
const errorServidor = ref<string | null>(null);

watch(visible, (abierto) => {
  if (!abierto) return;
  form.nombre = props.proyecto.nombre;
  form.descripcion = props.proyecto.descripcion ?? '';
  form.objetivoGeneral = props.proyecto.objetivoGeneral ?? '';
  form.fechaInicio = deIso(props.proyecto.fechaInicio);
  form.fechaFin = deIso(props.proyecto.fechaFin);
  enviado.value = false;
  errorServidor.value = null;
});

const errores = computed(() => {
  const e: Partial<Record<'nombre' | 'fechaInicio' | 'fechaFin', string>> = {};
  const nombre = form.nombre.trim();
  if (!nombre) e.nombre = 'El nombre es obligatorio.';
  else if (nombre.length > NOMBRE_MAX) e.nombre = `Máximo ${NOMBRE_MAX} caracteres.`;
  if (!form.fechaInicio) e.fechaInicio = 'La fecha de inicio es obligatoria.';
  if (!form.fechaFin) e.fechaFin = 'La fecha de fin es obligatoria.';
  else if (form.fechaInicio && form.fechaFin < form.fechaInicio) {
    e.fechaFin = 'La fecha de fin no puede ser anterior a la de inicio.';
  }
  return e;
});

async function guardar() {
  enviado.value = true;
  errorServidor.value = null;
  if (Object.keys(errores.value).length > 0 || !form.fechaInicio || !form.fechaFin) return;
  guardando.value = true;
  try {
    const actualizado = await actualizarProyecto(props.proyecto.id, {
      nombre: form.nombre.trim(),
      fechaInicio: aIso(form.fechaInicio),
      fechaFin: aIso(form.fechaFin),
      descripcion: form.descripcion.trim() || null,
      objetivoGeneral: form.objetivoGeneral.trim() || null,
    });
    emit('guardado', actualizado);
    visible.value = false;
  } catch (e) {
    errorServidor.value = mensajeDeError(e, 'No se pudo guardar el proyecto.');
  } finally {
    guardando.value = false;
  }
}
</script>

<template>
  <Dialog
    v-model:visible="visible"
    modal
    header="Editar proyecto"
    class="w-full max-w-xl"
    :closable="!guardando"
  >
    <form
      class="flex flex-col gap-4"
      novalidate
      data-test="form-editar-proyecto"
      @submit.prevent="guardar"
    >
      <Message
        v-if="errorServidor"
        severity="error"
        size="small"
      >
        {{ errorServidor }}
      </Message>

      <div class="flex flex-col gap-1.5">
        <label class="text-sm font-medium text-slate-700">Código</label>
        <InputText
          :model-value="proyecto.codigo"
          disabled
        />
        <p class="text-xs text-slate-500">
          El código no se puede cambiar después de crear el proyecto.
        </p>
      </div>

      <div class="flex flex-col gap-1.5">
        <label
          for="edit-nombre"
          class="text-sm font-medium text-slate-700"
        >Nombre</label>
        <InputText
          id="edit-nombre"
          v-model="form.nombre"
          :maxlength="NOMBRE_MAX"
          :invalid="enviado && !!errores.nombre"
          :disabled="guardando"
          data-test="edit-nombre"
        />
        <Message
          v-if="enviado && errores.nombre"
          severity="error"
          size="small"
          variant="simple"
        >
          {{ errores.nombre }}
        </Message>
      </div>

      <div class="grid gap-4 sm:grid-cols-2">
        <div class="flex flex-col gap-1.5">
          <label
            for="edit-inicio"
            class="text-sm font-medium text-slate-700"
          >Fecha de inicio</label>
          <DatePicker
            v-model="form.fechaInicio"
            input-id="edit-inicio"
            date-format="dd/mm/yy"
            show-icon
            fluid
            :invalid="enviado && !!errores.fechaInicio"
            :disabled="guardando"
          />
          <Message
            v-if="enviado && errores.fechaInicio"
            severity="error"
            size="small"
            variant="simple"
          >
            {{ errores.fechaInicio }}
          </Message>
        </div>
        <div class="flex flex-col gap-1.5">
          <label
            for="edit-fin"
            class="text-sm font-medium text-slate-700"
          >Fecha de fin</label>
          <DatePicker
            v-model="form.fechaFin"
            input-id="edit-fin"
            date-format="dd/mm/yy"
            show-icon
            fluid
            :invalid="enviado && !!errores.fechaFin"
            :disabled="guardando"
          />
          <Message
            v-if="enviado && errores.fechaFin"
            severity="error"
            size="small"
            variant="simple"
          >
            {{ errores.fechaFin }}
          </Message>
        </div>
      </div>

      <div class="flex flex-col gap-1.5">
        <label
          for="edit-descripcion"
          class="text-sm font-medium text-slate-700"
        >Descripción</label>
        <Textarea
          id="edit-descripcion"
          v-model="form.descripcion"
          rows="3"
          auto-resize
          :disabled="guardando"
        />
      </div>

      <div class="flex flex-col gap-1.5">
        <label
          for="edit-objetivo"
          class="text-sm font-medium text-slate-700"
        >Objetivo general</label>
        <Textarea
          id="edit-objetivo"
          v-model="form.objetivoGeneral"
          rows="3"
          auto-resize
          :disabled="guardando"
        />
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
          label="Guardar cambios"
          :loading="guardando"
          data-test="guardar-proyecto"
        />
      </div>
    </form>
  </Dialog>
</template>
