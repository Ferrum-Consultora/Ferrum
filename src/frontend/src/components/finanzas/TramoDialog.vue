<script setup lang="ts">
import Button from 'primevue/button';
import Dialog from 'primevue/dialog';
import InputNumber from 'primevue/inputnumber';
import InputText from 'primevue/inputtext';
import Message from 'primevue/message';
import Select from 'primevue/select';
import { useToast } from 'primevue/usetoast';
import { computed, reactive, ref, watch } from 'vue';
import type { Resultado } from '@/api/marcoLogico';
import { crearTramo, editarTramo, type CondicionNueva, type TipoCondicion, type Tramo } from '@/api/tramos';
import { mensajeDeError } from '@/utils/errores';
import { formatoMonto } from '@/utils/formato';

/**
 * SGP-84 (CP-29): define un tramo de desembolso. El monto se puede escribir en bolivianos o como % del
 * presupuesto. Cada condición dice qué indicador, resultado o el proyecto debe llegar a qué % de
 * cumplimiento; todas deben cumplirse. Sin condiciones, se habilita apenas lo permitan los anteriores.
 */
const props = defineProps<{
  proyectoId: string;
  /** Presupuesto total y lo que queda sin asignar (sin contar este tramo si se edita). */
  presupuesto: number;
  disponible: number;
  periodo: { inicio: string; fin: string };
  resultados: Resultado[];
  /** El tramo a editar; null para uno nuevo. */
  tramo: Tramo | null;
}>();
const visible = defineModel<boolean>('visible', { required: true });
const emit = defineEmits<{ guardado: [tramo: Tramo] }>();
const toast = useToast();

interface FilaCondicion { tipo: TipoCondicion; objetivoId: string | null; umbralPct: number | null }

const form = reactive({ monto: null as number | null, descripcion: '', fechaPrevista: '', condiciones: [] as FilaCondicion[] });
const errores = ref<Record<string, string>>({});
const guardando = ref(false);

const maximo = computed(() => props.disponible + (props.tramo ? Number(props.tramo.monto) : 0));
const porcentaje = computed({
  get: () => (form.monto === null || props.presupuesto <= 0 ? null : Math.round((form.monto / props.presupuesto) * 10000) / 100),
  set: (p: number | null) => {
    form.monto = p === null ? null : Math.round(props.presupuesto * p) / 100;
  },
});

const TIPOS = [
  { value: 'RESULTADO', label: 'Un resultado' },
  { value: 'IOV', label: 'Un indicador' },
  { value: 'PROYECTO', label: 'El proyecto completo' },
];
const opciones = (tipo: TipoCondicion) =>
  tipo === 'RESULTADO'
    ? props.resultados.map((r) => ({ value: r.id, label: `${r.codigo} · ${r.descripcion}` }))
    : props.resultados.flatMap((r) => r.indicadores.map((i) => ({ value: i.id, label: `${i.codigo} · ${i.descripcion}` })));

watch(visible, (abierto) => {
  if (!abierto) return;
  errores.value = {};
  const t = props.tramo;
  form.monto = t ? Number(t.monto) : null;
  form.descripcion = t?.descripcion ?? '';
  form.fechaPrevista = t?.fechaPrevista ?? '';
  form.condiciones = (t?.condiciones ?? []).map((c) => ({ tipo: c.tipo, objetivoId: c.iovId ?? c.resultadoId, umbralPct: c.umbralPct }));
});

function agregarCondicion() {
  form.condiciones.push({ tipo: 'RESULTADO', objetivoId: null, umbralPct: 50 });
}

function validar(): CondicionNueva[] | null {
  const e: Record<string, string> = {};
  if (form.monto === null || form.monto <= 0) e.monto = 'Indica el monto de la cuota.';
  else if (form.monto > maximo.value + 0.001) e.monto = `Supera lo que queda del presupuesto: ${formatoMonto(maximo.value)}.`;
  if (form.fechaPrevista && (form.fechaPrevista < props.periodo.inicio || form.fechaPrevista > props.periodo.fin)) {
    e.fecha = 'La fecha prevista debe caer dentro del proyecto.';
  }
  const condiciones: CondicionNueva[] = [];
  const vistas = new Set<string>();
  form.condiciones.forEach((c, i) => {
    if (c.tipo !== 'PROYECTO' && !c.objetivoId) e[`c${i}`] = 'Elige a qué se refiere la condición.';
    else if (c.umbralPct === null || c.umbralPct <= 0 || c.umbralPct > 100) e[`c${i}`] = 'El umbral va de 0,01 % a 100 %.';
    const clave = `${c.tipo}:${c.objetivoId ?? ''}`;
    if (vistas.has(clave)) e[`c${i}`] = 'Esta condición está repetida.';
    vistas.add(clave);
    condiciones.push({
      tipo: c.tipo,
      ...(c.tipo === 'IOV' ? { iovId: c.objetivoId! } : {}),
      ...(c.tipo === 'RESULTADO' ? { resultadoId: c.objetivoId! } : {}),
      umbralPct: c.umbralPct ?? 0,
    });
  });
  errores.value = e;
  return Object.keys(e).length ? null : condiciones;
}

async function guardar() {
  const condiciones = validar();
  if (!condiciones) return;
  guardando.value = true;
  const datos = {
    monto: form.monto!.toFixed(2),
    ...(form.descripcion.trim() ? { descripcion: form.descripcion.trim() } : {}),
    ...(form.fechaPrevista ? { fechaPrevista: form.fechaPrevista } : {}),
    condiciones,
  };
  try {
    const t = props.tramo ? await editarTramo(props.proyectoId, props.tramo.id, datos) : await crearTramo(props.proyectoId, datos);
    emit('guardado', t);
    toast.add({
      severity: 'success',
      summary: props.tramo ? `Cuota ${t.numero} actualizada` : `Cuota ${t.numero} creada`,
      detail: t.estado === 'HABILITADO' ? 'Ya cumple sus condiciones: quedó habilitado.' : 'Queda pendiente hasta que se cumplan sus condiciones.',
      life: 5000,
    });
    visible.value = false;
  } catch (e) {
    toast.add({ severity: 'error', summary: 'No se pudo guardar la cuota', detail: mensajeDeError(e), life: 7000 });
  } finally {
    guardando.value = false;
  }
}
</script>

<template>
  <Dialog
    v-model:visible="visible"
    modal
    :header="tramo ? `Editar cuota ${tramo.numero}` : 'Nueva cuota de desembolso'"
    class="w-full max-w-2xl"
    :breakpoints="{ '640px': '100vw' }"
  >
    <form
      class="space-y-4"
      novalidate
      data-test="form-tramo"
      @submit.prevent="guardar"
    >
      <div class="grid gap-3 sm:grid-cols-2">
        <div>
          <label
            for="tramo-monto"
            class="mb-1 block text-sm font-medium text-slate-700"
          >Monto (Bs) <span class="text-primary">*</span></label>
          <InputNumber
            v-model="form.monto"
            input-id="tramo-monto"
            mode="decimal"
            locale="es-BO"
            :min-fraction-digits="2"
            :max-fraction-digits="2"
            :min="0"
            placeholder="0,00"
            :invalid="!!errores.monto"
            fluid
            data-test="input-monto"
          />
        </div>
        <div>
          <label
            for="tramo-porcentaje"
            class="mb-1 block text-sm font-medium text-slate-700"
          >o % del presupuesto</label>
          <InputNumber
            v-model="porcentaje"
            input-id="tramo-porcentaje"
            mode="decimal"
            locale="es-BO"
            suffix=" %"
            :max-fraction-digits="2"
            :min="0"
            :max="100"
            placeholder="30 %"
            fluid
            data-test="input-porcentaje"
          />
        </div>
      </div>
      <p class="-mt-2 text-xs text-slate-500">
        Presupuesto {{ formatoMonto(presupuesto) }} · disponible para esta cuota {{ formatoMonto(maximo) }}
      </p>
      <Message
        v-if="errores.monto"
        severity="error"
        size="small"
        data-test="error-monto"
      >
        {{ errores.monto }}
      </Message>

      <div class="grid gap-3 sm:grid-cols-[1fr_12rem]">
        <div>
          <label
            for="tramo-descripcion"
            class="mb-1 block text-sm font-medium text-slate-700"
          >Descripción</label>
          <InputText
            id="tramo-descripcion"
            v-model="form.descripcion"
            maxlength="300"
            placeholder="Segundo desembolso, contra informe semestral"
            fluid
          />
        </div>
        <div>
          <label
            for="tramo-fecha"
            class="mb-1 block text-sm font-medium text-slate-700"
          >Fecha prevista</label>
          <InputText
            id="tramo-fecha"
            v-model="form.fechaPrevista"
            type="date"
            :min="periodo.inicio"
            :max="periodo.fin"
            :invalid="!!errores.fecha"
            fluid
          />
        </div>
      </div>
      <Message
        v-if="errores.fecha"
        severity="error"
        size="small"
      >
        {{ errores.fecha }}
      </Message>

      <fieldset class="space-y-2 rounded-lg border border-slate-200 p-3">
        <legend class="px-1 text-sm font-medium text-slate-700">
          Condiciones de liberación
        </legend>
        <p class="text-xs text-slate-500">
          La cuota se habilita solo cuando se cumplen <strong>todas</strong> y las cuotas anteriores ya están habilitadas.
          Cuenta el cumplimiento de los avances aprobados.
        </p>
        <p
          v-if="!form.condiciones.length"
          class="rounded bg-slate-50 px-3 py-2 text-xs text-slate-600"
          data-test="sin-condiciones"
        >
          Sin condiciones: se habilita apenas lo permitan las cuotas anteriores (por ejemplo, el anticipo).
        </p>
        <div
          v-for="(c, i) in form.condiciones"
          :key="i"
          class="space-y-1"
          data-test="fila-condicion"
        >
          <div class="grid items-center gap-2 sm:grid-cols-[11rem_1fr_7rem_auto]">
            <Select
              v-model="c.tipo"
              :options="TIPOS"
              option-label="label"
              option-value="value"
              aria-label="Tipo de condición"
              fluid
              @change="c.objetivoId = null"
            />
            <Select
              v-if="c.tipo !== 'PROYECTO'"
              v-model="c.objetivoId"
              :options="opciones(c.tipo)"
              option-label="label"
              option-value="value"
              :placeholder="c.tipo === 'IOV' ? 'Elige el indicador' : 'Elige el resultado'"
              aria-label="A qué se refiere"
              filter
              fluid
            />
            <span
              v-else
              class="text-sm text-slate-600"
            >Cumplimiento con evidencia del proyecto</span>
            <InputNumber
              v-model="c.umbralPct"
              mode="decimal"
              locale="es-BO"
              prefix="≥ "
              suffix=" %"
              :max-fraction-digits="2"
              :min="0"
              :max="100"
              aria-label="Umbral de cumplimiento"
              fluid
            />
            <Button
              icon="pi pi-times"
              severity="secondary"
              text
              rounded
              aria-label="Quitar condición"
              @click="form.condiciones.splice(i, 1)"
            />
          </div>
          <small
            v-if="errores[`c${i}`]"
            class="text-xs text-red-600"
          >{{ errores[`c${i}`] }}</small>
        </div>
        <Button
          label="Agregar condición"
          icon="pi pi-plus"
          severity="secondary"
          text
          size="small"
          data-test="agregar-condicion"
          @click="agregarCondicion"
        />
      </fieldset>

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
          :label="tramo ? 'Guardar cambios' : 'Crear cuota'"
          icon="pi pi-check"
          :loading="guardando"
          data-test="guardar-tramo"
        />
      </div>
    </form>
  </Dialog>
</template>