<script setup lang="ts">
import Button from 'primevue/button';
import Message from 'primevue/message';
import Skeleton from 'primevue/skeleton';
import Tab from 'primevue/tab';
import TabList from 'primevue/tablist';
import TabPanel from 'primevue/tabpanel';
import TabPanels from 'primevue/tabpanels';
import Tabs from 'primevue/tabs';
import { useConfirm } from 'primevue/useconfirm';
import { useToast } from 'primevue/usetoast';
import { computed, ref, watch } from 'vue';
import { eliminarGasto, obtenerFinanzas, urlComprobante, type FinanzasProyecto, type Gasto } from '@/api/finanzas';
import { obtenerMarcoLogico } from '@/api/marcoLogico';
import type { Tramo } from '@/api/tramos';
import { mensajeDeError } from '@/utils/errores';
import { formatoFecha, formatoMonto, formatoNumero } from '@/utils/formato';
import DesembolsoDialog from './DesembolsoDialog.vue';
import GastoDialog from './GastoDialog.vue';
import TramosProyecto from './TramosProyecto.vue';

/**
 * SGP-117: finanzas de un proyecto. Arriba el resumen (presupuesto, desembolsado, gastado, saldo y % de ejecución);
 * debajo los tramos con sus desembolsos y los gastos por actividad. Solo se registra lo que ya pasó: no mueve dinero.
 */
const props = defineProps<{ proyectoId: string; puedeEditar: boolean }>();
const toast = useToast();
const confirm = useConfirm();

const fin = ref<FinanzasProyecto | null>(null);
const actividades = ref<Array<{ id: string; codigo: string; nombre: string }>>([]);
const cargando = ref(true);
const error = ref<string | null>(null);
const tab = ref('tramos');
const tramos = ref<InstanceType<typeof TramosProyecto> | null>(null);

const dlgDesembolso = ref(false);
const tramoElegido = ref<Tramo | null>(null);
const dlgGasto = ref(false);
const borrando = ref<string | null>(null);

async function cargar() {
  cargando.value = true;
  error.value = null;
  try {
    const [f, arbol] = await Promise.all([obtenerFinanzas(props.proyectoId), obtenerMarcoLogico(props.proyectoId)]);
    fin.value = f;
    actividades.value = arbol.resultados.flatMap((r) => r.actividades.map((a) => ({ id: a.id, codigo: a.codigo, nombre: a.nombre })));
  } catch (e) {
    error.value = mensajeDeError(e, 'No se pudo cargar la información financiera.');
  } finally {
    cargando.value = false;
  }
}
watch(() => props.proyectoId, cargar, { immediate: true });

const saldo = computed(() => Number(fin.value?.saldo ?? 0));
const cerrado = computed(() => fin.value?.proyecto.estado === 'CERRADO');
const editable = computed(() => props.puedeEditar && !cerrado.value);

function desembolsar(t: Tramo) {
  tramoElegido.value = t;
  dlgDesembolso.value = true;
}
async function trasDesembolso(f: FinanzasProyecto) {
  fin.value = f;
  await tramos.value?.cargar();
}

async function abrirComprobante(documentoId: string) {
  // La pestaña se abre antes del await para que el navegador no la bloquee.
  const w = window.open('', '_blank');
  try {
    const url = await urlComprobante(props.proyectoId, documentoId);
    if (w) w.location.href = url;
    else window.location.href = url;
  } catch (e) {
    w?.close();
    toast.add({ severity: 'error', summary: 'No se pudo abrir el comprobante', detail: mensajeDeError(e), life: 6000 });
  }
}

function pedirEliminar(g: Gasto) {
  confirm.require({
    header: 'Eliminar gasto',
    message: `Se elimina el gasto de ${formatoMonto(g.monto)} (${g.concepto}) y su comprobante. Queda registrado en la bitácora. ¿Continuar?`,
    icon: 'pi pi-trash',
    rejectLabel: 'Cancelar',
    acceptLabel: 'Eliminar',
    acceptClass: 'p-button-danger',
    accept: async () => {
      borrando.value = g.id;
      try {
        fin.value = await eliminarGasto(props.proyectoId, g.id);
        toast.add({ severity: 'success', summary: 'Gasto eliminado', detail: 'El saldo se actualizó.', life: 4000 });
      } catch (e) {
        toast.add({ severity: 'error', summary: 'No se pudo eliminar', detail: mensajeDeError(e), life: 7000 });
      } finally {
        borrando.value = null;
      }
    },
  });
}
</script>

<template>
  <div class="space-y-5">
    <div
      v-if="cargando && !fin"
      class="grid gap-3 sm:grid-cols-4"
      aria-busy="true"
    >
      <Skeleton
        v-for="i in 4"
        :key="i"
        height="5.5rem"
      />
    </div>
    <Message
      v-else-if="error"
      severity="error"
    >
      {{ error }}
    </Message>

    <template v-else-if="fin">
      <section
        class="rounded-xl bg-white p-5 shadow-sm ring-1 ring-slate-900/5"
        data-test="resumen-financiero"
      >
        <dl class="grid gap-3 sm:grid-cols-4">
          <div class="rounded-lg bg-slate-50 p-3">
            <dt class="text-xs text-slate-500">
              Presupuesto
            </dt>
            <dd class="text-lg font-semibold tabular-nums text-slate-800">
              {{ formatoMonto(fin.presupuesto) }}
            </dd>
          </div>
          <div class="rounded-lg bg-slate-50 p-3">
            <dt class="text-xs text-slate-500">
              Desembolsado
            </dt>
            <dd
              class="text-lg font-semibold tabular-nums text-slate-800"
              data-test="desembolsado"
            >
              {{ formatoMonto(fin.desembolsado) }}
            </dd>
            <p class="text-xs text-slate-500">
              {{ formatoNumero(fin.desembolsadoPct) }} % del presupuesto
            </p>
          </div>
          <div class="rounded-lg bg-slate-50 p-3">
            <dt class="text-xs text-slate-500">
              Gastado
            </dt>
            <dd
              class="text-lg font-semibold tabular-nums text-slate-800"
              data-test="gastado"
            >
              {{ formatoMonto(fin.gastado) }}
            </dd>
          </div>
          <div class="rounded-lg bg-violet-50 p-3">
            <dt class="text-xs text-violet-700">
              Saldo disponible
            </dt>
            <dd
              class="text-lg font-semibold tabular-nums text-violet-900"
              data-test="saldo"
            >
              {{ formatoMonto(fin.saldo) }}
            </dd>
            <p class="text-xs text-violet-700">
              desembolsado − gastado
            </p>
          </div>
        </dl>
        <div class="mt-4">
          <div class="flex items-baseline justify-between text-sm">
            <span class="font-medium text-slate-700">Ejecución presupuestaria</span>
            <span
              class="tabular-nums font-semibold text-slate-800"
              data-test="ejecucion"
            >{{ formatoNumero(fin.ejecucionPct) }} %</span>
          </div>
          <!-- Gastado (oscuro) dentro de lo desembolsado (claro), sobre el presupuesto total -->
          <div
            class="relative mt-1.5 h-2.5 overflow-hidden rounded bg-slate-100"
            aria-hidden="true"
          >
            <div
              class="absolute inset-y-0 left-0 bg-violet-200"
              :style="{ width: `${Math.min(100, fin.desembolsadoPct)}%` }"
            />
            <div
              class="absolute inset-y-0 left-0 bg-violet-600"
              :style="{ width: `${Math.min(100, fin.ejecucionPct)}%` }"
            />
          </div>
          <p class="mt-1 flex gap-4 text-xs text-slate-500">
            <span><i class="mr-1 inline-block h-2 w-2 rounded-sm bg-violet-600" />Gastado</span>
            <span><i class="mr-1 inline-block h-2 w-2 rounded-sm bg-violet-200" />Desembolsado</span>
          </p>
        </div>
        <Message
          v-if="cerrado"
          severity="info"
          class="mt-4"
        >
          El proyecto está cerrado: ya no se registran desembolsos ni gastos.
        </Message>
      </section>

      <Tabs v-model:value="tab">
        <TabList>
          <Tab value="tramos">
            Tramos y desembolsos
          </Tab>
          <Tab
            value="gastos"
            data-test="tab-gastos"
          >
            Gastos ({{ fin.gastos.length }})
          </Tab>
        </TabList>
        <TabPanels class="!bg-transparent !px-0">
          <TabPanel value="tramos">
            <TramosProyecto
              ref="tramos"
              :proyecto-id="proyectoId"
              :puede-editar="puedeEditar"
              :desembolsos="fin.desembolsos"
              @desembolsar="desembolsar"
              @comprobante="abrirComprobante"
            />
          </TabPanel>
          <TabPanel value="gastos">
            <div class="space-y-4">
              <section class="rounded-xl bg-white p-5 shadow-sm ring-1 ring-slate-900/5">
                <div class="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 class="font-semibold text-slate-800">
                      Gastos por actividad
                    </h2>
                    <p class="mt-0.5 max-w-xl text-sm text-slate-500">
                      Cada gasto se carga a una actividad del marco lógico con su factura o recibo. No puede superar el saldo desembolsado.
                    </p>
                  </div>
                  <Button
                    v-if="editable"
                    label="Registrar gasto"
                    icon="pi pi-plus"
                    size="small"
                    :disabled="saldo <= 0 || !actividades.length"
                    :title="saldo <= 0 ? 'No hay saldo desembolsado: registra primero un desembolso' : !actividades.length ? 'El proyecto aún no tiene actividades' : undefined"
                    data-test="registrar-gasto"
                    @click="dlgGasto = true"
                  />
                </div>
                <Message
                  v-if="editable && saldo <= 0"
                  severity="warn"
                  size="small"
                  class="mt-3"
                  data-test="sin-saldo"
                >
                  No hay saldo disponible. Los gastos se registran contra lo ya desembolsado.
                </Message>

                <ul
                  v-if="fin.porActividad.length"
                  class="mt-4 space-y-2.5"
                  data-test="por-actividad"
                >
                  <li
                    v-for="p in fin.porActividad"
                    :key="p.actividad.id"
                  >
                    <div class="flex items-center justify-between gap-3 text-sm">
                      <span class="min-w-0 truncate text-slate-700"><span class="font-medium">{{ p.actividad.codigo }}</span> · {{ p.actividad.nombre }}</span>
                      <span class="shrink-0 tabular-nums text-slate-800">{{ formatoMonto(p.gastado) }}
                        <span class="text-xs text-slate-500">({{ formatoNumero(p.porcentaje) }} %)</span></span>
                    </div>
                    <div
                      class="mt-1 h-1.5 overflow-hidden rounded bg-slate-100"
                      aria-hidden="true"
                    >
                      <div
                        class="h-full rounded bg-violet-500"
                        :style="{ width: `${Math.min(100, p.porcentaje)}%` }"
                      />
                    </div>
                  </li>
                </ul>
              </section>

              <p
                v-if="!fin.gastos.length"
                class="rounded-xl bg-white p-8 text-center text-sm text-slate-500 shadow-sm ring-1 ring-slate-900/5"
                data-test="sin-gastos"
              >
                Todavía no hay gastos registrados.
              </p>
              <div
                v-else
                class="overflow-x-auto rounded-xl bg-white shadow-sm ring-1 ring-slate-900/5"
              >
                <table class="w-full text-sm">
                  <thead class="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-500">
                    <tr>
                      <th class="px-4 py-2.5 font-medium">
                        Fecha
                      </th>
                      <th class="px-4 py-2.5 font-medium">
                        Actividad
                      </th>
                      <th class="px-4 py-2.5 font-medium">
                        Concepto
                      </th>
                      <th class="px-4 py-2.5 text-right font-medium">
                        Monto
                      </th>
                      <th class="px-4 py-2.5" />
                    </tr>
                  </thead>
                  <tbody>
                    <tr
                      v-for="g in fin.gastos"
                      :key="g.id"
                      class="border-b border-slate-50 last:border-0"
                      data-test="fila-gasto"
                    >
                      <td class="whitespace-nowrap px-4 py-2.5 text-slate-600">
                        {{ formatoFecha(g.fecha) }}
                      </td>
                      <td class="px-4 py-2.5 text-slate-700">
                        <span class="font-medium">{{ g.actividad.codigo }}</span>
                      </td>
                      <td class="px-4 py-2.5 text-slate-700">
                        {{ g.concepto }}
                        <p class="text-xs text-slate-400">
                          {{ g.registradoPor.nombre }}
                        </p>
                      </td>
                      <td class="whitespace-nowrap px-4 py-2.5 text-right tabular-nums font-medium text-slate-800">
                        {{ formatoMonto(g.monto) }}
                      </td>
                      <td class="whitespace-nowrap px-2 py-2.5 text-right">
                        <Button
                          v-if="g.comprobante"
                          icon="pi pi-file"
                          severity="secondary"
                          text
                          rounded
                          size="small"
                          :aria-label="`Ver comprobante de ${g.concepto}`"
                          data-test="ver-comprobante-gasto"
                          @click="abrirComprobante(g.comprobante.id)"
                        />
                        <Button
                          v-if="editable"
                          icon="pi pi-trash"
                          severity="danger"
                          text
                          rounded
                          size="small"
                          :loading="borrando === g.id"
                          :aria-label="`Eliminar gasto ${g.concepto}`"
                          data-test="eliminar-gasto"
                          @click="pedirEliminar(g)"
                        />
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </TabPanel>
        </TabPanels>
      </Tabs>

      <DesembolsoDialog
        v-model:visible="dlgDesembolso"
        :proyecto-id="proyectoId"
        :tramo="tramoElegido"
        :inicio-proyecto="fin.proyecto.fechaInicio"
        @registrado="trasDesembolso"
      />
      <GastoDialog
        v-model:visible="dlgGasto"
        :proyecto-id="proyectoId"
        :saldo="saldo"
        :inicio-proyecto="fin.proyecto.fechaInicio"
        :actividades="actividades"
        @registrado="fin = $event"
      />
    </template>
  </div>
</template>