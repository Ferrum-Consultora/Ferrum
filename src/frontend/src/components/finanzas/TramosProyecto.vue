<script setup lang="ts">
import Button from 'primevue/button';
import Message from 'primevue/message';
import Skeleton from 'primevue/skeleton';
import { useConfirm } from 'primevue/useconfirm';
import { useToast } from 'primevue/usetoast';
import { computed, ref, watch } from 'vue';
import { obtenerMarcoLogico, type ArbolMarcoLogico } from '@/api/marcoLogico';
import type { Desembolso } from '@/api/finanzas';
import { eliminarTramo, listarTramos, type EstadoTramo, type Tramo, type TramosProyecto } from '@/api/tramos';
import { mensajeDeError } from '@/utils/errores';
import { formatoFecha, formatoMonto, formatoNumero } from '@/utils/formato';
import TramoDialog from './TramoDialog.vue';

/**
 * SGP-84: tramos de desembolso de un proyecto. Cada tramo muestra su monto, su fecha prevista y sus
 * condiciones con el cumplimiento actual frente al umbral; el sistema los habilita solo, en orden.
 */
const props = withDefaults(defineProps<{ proyectoId: string; puedeEditar: boolean; desembolsos?: Desembolso[] }>(), { desembolsos: () => [] });
/** SGP-117: el administrador registra el desembolso de un tramo habilitado; cualquiera abre su comprobante. */
const emit = defineEmits<{ desembolsar: [tramo: Tramo]; comprobante: [documentoId: string] }>();
const toast = useToast();
const confirm = useConfirm();

const datos = ref<TramosProyecto | null>(null);
const arbol = ref<ArbolMarcoLogico | null>(null);
const cargando = ref(true);
const error = ref<string | null>(null);
const dialogo = ref(false);
const editando = ref<Tramo | null>(null);
const borrando = ref<string | null>(null);

async function cargar() {
  cargando.value = true;
  error.value = null;
  try {
    const [t, a] = await Promise.all([listarTramos(props.proyectoId), obtenerMarcoLogico(props.proyectoId)]);
    datos.value = t;
    arbol.value = a;
  } catch (e) {
    error.value = mensajeDeError(e, 'No se pudieron cargar las cuotas de desembolso.');
  } finally {
    cargando.value = false;
  }
}
watch(() => props.proyectoId, cargar, { immediate: true });

const presupuesto = computed(() => Number(datos.value?.presupuesto ?? 0));
const asignadoPct = computed(() => (presupuesto.value > 0 ? (Number(datos.value!.asignado) / presupuesto.value) * 100 : 0));
const cerrado = computed(() => datos.value?.proyecto.estado === 'CERRADO');
const editable = computed(() => props.puedeEditar && !cerrado.value);

/** El primer tramo pendiente es el que se evalúa; los de detrás esperan a que pase. */
const desembolsoDe = (tramoId: string) => props.desembolsos.find((d) => d.tramo.id === tramoId) ?? null;

const primerPendiente = computed(() => datos.value?.tramos.find((t) => t.estado === 'PENDIENTE')?.numero ?? null);

const ESTADOS: Record<EstadoTramo, { label: string; clases: string; icono: string }> = {
  PENDIENTE: { label: 'Pendiente', clases: 'bg-slate-100 text-slate-600', icono: 'pi pi-clock' },
  HABILITADO: { label: 'Habilitado · se puede solicitar', clases: 'bg-green-50 text-green-700', icono: 'pi pi-check-circle' },
  DESEMBOLSADO: { label: 'Desembolsado', clases: 'bg-sky-50 text-sky-700', icono: 'pi pi-wallet' },
};

function nuevo() {
  editando.value = null;
  dialogo.value = true;
}
function editar(t: Tramo) {
  editando.value = t;
  dialogo.value = true;
}
function pedirEliminar(t: Tramo) {
  confirm.require({
    header: `Eliminar cuota ${t.numero}`,
    message: `Se elimina la cuota de ${formatoMonto(t.monto)} con sus condiciones. ¿Continuar?`,
    icon: 'pi pi-trash',
    rejectLabel: 'Cancelar',
    acceptLabel: 'Eliminar',
    acceptClass: 'p-button-danger',
    accept: async () => {
      borrando.value = t.id;
      try {
        await eliminarTramo(props.proyectoId, t.id);
        toast.add({ severity: 'success', summary: `Cuota ${t.numero} eliminada`, life: 4000 });
        await cargar();
      } catch (e) {
        toast.add({ severity: 'error', summary: 'No se pudo eliminar', detail: mensajeDeError(e), life: 7000 });
      } finally {
        borrando.value = null;
      }
    },
  });
}
defineExpose({ cargar });
</script>

<template>
  <div class="space-y-4">
    <div
      v-if="cargando && !datos"
      class="space-y-3"
      aria-busy="true"
    >
      <Skeleton height="6rem" />
      <Skeleton height="10rem" />
    </div>
    <Message
      v-else-if="error"
      severity="error"
    >
      {{ error }}
    </Message>

    <template v-else-if="datos">
      <section class="rounded-xl bg-white p-5 shadow-sm ring-1 ring-slate-900/5">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 class="font-semibold text-slate-800">
              Cuotas de desembolso
            </h2>
            <p class="mt-0.5 max-w-xl text-sm text-slate-500">
              El financiador entrega el presupuesto por cuotas. Cada cuota se habilita solo, en orden, cuando el
              <strong>cumplimiento con evidencia</strong> (indicadores aprobados) llega a sus condiciones — no el avance de trabajo.
            </p>
          </div>
          <Button
            v-if="editable && presupuesto > 0"
            label="Nueva cuota"
            icon="pi pi-plus"
            size="small"
            :disabled="Number(datos.sinAsignar) <= 0"
            :title="Number(datos.sinAsignar) <= 0 ? 'Todo el presupuesto ya está repartido en cuotas' : undefined"
            data-test="nuevo-tramo"
            @click="nuevo"
          />
        </div>

        <Message
          v-if="presupuesto <= 0"
          severity="warn"
          class="mt-4"
          data-test="sin-presupuesto"
        >
          El proyecto aún no tiene presupuesto. Regístralo en el detalle del proyecto para repartirlo en cuotas.
        </Message>
        <dl
          v-else
          class="mt-4 grid gap-3 sm:grid-cols-3"
          data-test="resumen-tramos"
        >
          <div class="rounded-lg bg-slate-50 p-3">
            <dt class="text-xs text-slate-500">
              Presupuesto
            </dt>
            <dd class="text-lg font-semibold tabular-nums text-slate-800">
              {{ formatoMonto(datos.presupuesto) }}
            </dd>
          </div>
          <div class="rounded-lg bg-slate-50 p-3">
            <dt class="text-xs text-slate-500">
              Asignado en cuotas
            </dt>
            <dd class="text-lg font-semibold tabular-nums text-slate-800">
              {{ formatoMonto(datos.asignado) }}
              <span class="text-xs font-normal text-slate-500">({{ formatoNumero(asignadoPct) }} %)</span>
            </dd>
            <div
              class="mt-1.5 h-1.5 overflow-hidden rounded bg-slate-200"
              aria-hidden="true"
            >
              <div
                class="h-full rounded bg-violet-500"
                :style="{ width: `${Math.min(100, asignadoPct)}%` }"
              />
            </div>
          </div>
          <div class="rounded-lg bg-slate-50 p-3">
            <dt class="text-xs text-slate-500">
              Sin asignar
            </dt>
            <dd
              class="text-lg font-semibold tabular-nums text-slate-800"
              data-test="sin-asignar"
            >
              {{ formatoMonto(datos.sinAsignar) }}
            </dd>
          </div>
        </dl>
      </section>

      <p
        v-if="!datos.tramos.length && presupuesto > 0"
        class="rounded-xl bg-white p-8 text-center text-sm text-slate-500 shadow-sm ring-1 ring-slate-900/5"
        data-test="sin-tramos"
      >
        Todavía no hay cuotas. {{ editable ? 'Define la primera, por ejemplo el anticipo sin condiciones.' : '' }}
      </p>

      <ol class="space-y-3">
        <li
          v-for="t in datos.tramos"
          :key="t.id"
          class="rounded-xl bg-white p-5 shadow-sm ring-1 ring-slate-900/5"
          :data-test="`tramo-${t.numero}`"
        >
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p class="text-xs font-medium uppercase tracking-wide text-slate-400">
                Cuota {{ t.numero }}
              </p>
              <p class="text-xl font-semibold tabular-nums text-slate-800">
                {{ formatoMonto(t.monto) }}
                <span class="text-sm font-normal text-slate-500">· {{ formatoNumero(t.porcentaje) }} % del presupuesto</span>
              </p>
              <p class="text-xs text-slate-500">
                <template v-if="t.descripcion">
                  {{ t.descripcion }} ·
                </template>
                {{ t.fechaPrevista ? `previsto para el ${formatoFecha(t.fechaPrevista)}` : 'sin fecha prevista' }}
                <template v-if="t.habilitadoAt">
                  · habilitado el {{ formatoFecha(t.habilitadoAt) }}
                </template>
              </p>
            </div>
            <div class="flex items-center gap-1">
              <span
                :class="['inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium', ESTADOS[t.estado].clases]"
                data-test="estado-tramo"
              ><i
                :class="[ESTADOS[t.estado].icono, 'text-[11px]']"
                aria-hidden="true"
              />{{ ESTADOS[t.estado].label }}</span>
              <Button
                v-if="editable && t.estado === 'HABILITADO'"
                label="Registrar desembolso"
                icon="pi pi-wallet"
                size="small"
                class="ml-2"
                data-test="registrar-desembolso"
                @click="emit('desembolsar', t)"
              />
              <template v-if="editable && t.estado === 'PENDIENTE'">
                <Button
                  icon="pi pi-pencil"
                  severity="secondary"
                  text
                  rounded
                  size="small"
                  :aria-label="`Editar cuota ${t.numero}`"
                  data-test="editar-tramo"
                  @click="editar(t)"
                />
                <Button
                  icon="pi pi-trash"
                  severity="danger"
                  text
                  rounded
                  size="small"
                  :loading="borrando === t.id"
                  :aria-label="`Eliminar cuota ${t.numero}`"
                  data-test="eliminar-tramo"
                  @click="pedirEliminar(t)"
                />
              </template>
            </div>
          </div>

          <div
            v-if="desembolsoDe(t.id)"
            class="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-800"
            data-test="desembolso-tramo"
          >
            <span>
              Recibido <strong class="tabular-nums">{{ formatoMonto(desembolsoDe(t.id)!.monto) }}</strong>
              el {{ formatoFecha(desembolsoDe(t.id)!.fecha) }} · registró {{ desembolsoDe(t.id)!.registradoPor.nombre }}
            </span>
            <Button
              v-if="desembolsoDe(t.id)!.comprobante"
              label="Comprobante"
              icon="pi pi-file"
              size="small"
              text
              data-test="ver-comprobante-desembolso"
              @click="emit('comprobante', desembolsoDe(t.id)!.comprobante!.id)"
            />
          </div>
          <div class="mt-3 border-t border-slate-100 pt-3">
            <p
              v-if="!t.condiciones.length"
              class="text-sm text-slate-500"
            >
              Sin condiciones: se habilita apenas lo permiten las cuotas anteriores.
            </p>
            <ul
              v-else
              class="space-y-2.5"
            >
              <li
                v-for="c in t.condiciones"
                :key="c.id"
                data-test="condicion"
              >
                <div class="flex items-center justify-between gap-3 text-sm">
                  <span class="min-w-0 truncate text-slate-700">
                    <i
                      :class="['mr-1.5', c.cumplida ? 'pi pi-check-circle text-green-600' : 'pi pi-circle text-slate-300']"
                      aria-hidden="true"
                    /><span class="font-medium">{{ c.codigo }}</span> · {{ c.nombre }}
                  </span>
                  <span
                    class="shrink-0 tabular-nums text-xs"
                    :class="c.cumplida ? 'font-medium text-green-700' : 'text-slate-500'"
                    data-test="avance-condicion"
                  >{{ formatoNumero(c.actualPct) }} % de {{ formatoNumero(c.umbralPct) }} % requerido</span>
                </div>
                <!-- Cumplimiento actual con una marca en el umbral -->
                <div
                  class="relative mt-1 h-1.5 rounded bg-slate-100"
                  aria-hidden="true"
                >
                  <div
                    :class="['h-full rounded', c.cumplida ? 'bg-green-500' : 'bg-violet-500']"
                    :style="{ width: `${Math.min(100, c.actualPct)}%` }"
                  />
                  <span
                    class="absolute -inset-y-1 w-0.5 rounded bg-slate-700"
                    :style="{ left: `${Math.min(100, c.umbralPct)}%` }"
                  />
                </div>
              </li>
            </ul>
            <p
              v-if="t.estado === 'PENDIENTE' && primerPendiente !== null && t.numero > primerPendiente"
              class="mt-2 text-xs text-amber-700"
              data-test="espera"
            >
              Espera a la cuota {{ primerPendiente }}: las cuotas se habilitan en orden.
            </p>
          </div>
        </li>
      </ol>

      <TramoDialog
        v-if="arbol"
        v-model:visible="dialogo"
        :proyecto-id="proyectoId"
        :presupuesto="presupuesto"
        :disponible="Number(datos.sinAsignar)"
        :periodo="{ inicio: arbol.proyecto.fechaInicio, fin: arbol.proyecto.fechaFin }"
        :resultados="arbol.resultados"
        :tramo="editando"
        @guardado="cargar"
      />
    </template>
  </div>
</template>