<script setup lang="ts">
import Message from 'primevue/message';
import { computed, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { obtenerEquipo, type TecnicoProyecto } from '@/api/equipo';
import { obtenerMarcoLogico, type ArbolMarcoLogico } from '@/api/marcoLogico';
import ActividadItem from '@/components/marco-logico/ActividadItem.vue';
import AvancesDialog, { type ObjetivoAvance } from '@/components/marco-logico/AvancesDialog.vue';
import HistorialDialog from '@/components/marco-logico/HistorialDialog.vue';
import { useAuthStore } from '@/stores/auth';
import { mensajeDeError } from '@/utils/errores';
import { formatoFecha } from '@/utils/formato';

/** Pestaña Trabajo del hub: cronograma y actividades del proyecto (sin reelegir proyecto). */
const props = defineProps<{ id: string }>();
const auth = useAuthStore();
const route = useRoute();

const arbol = ref<ArbolMarcoLogico | null>(null);
const equipo = ref<TecnicoProyecto[]>([]);
const cargando = ref(false);
const error = ref('');

const actividades = computed(() =>
  (arbol.value?.resultados ?? [])
    .flatMap((r) => r.actividades.map((a) => ({ ...a, resultadoCodigo: r.codigo })))
    .sort((a, b) => a.fechaInicio.localeCompare(b.fechaInicio) || a.codigo.localeCompare(b.codigo, 'es', { numeric: true })),
);
const nombres = computed(() => new Map(equipo.value.map((t) => [t.id, t.nombre])));
const abierto = computed(() => arbol.value?.proyecto.estado !== 'CERRADO');
const puedeOperar = (responsableId: string | null) =>
  abierto.value &&
  (auth.role === 'administrador' || (auth.role === 'tecnico' && responsableId === auth.usuario?.id));
const puedeRegistrar = (responsableId: string | null | undefined) =>
  abierto.value && auth.role === 'tecnico' && !!responsableId && responsableId === auth.usuario?.id;

const dia = (f: string) => Date.parse(`${f.slice(0, 10)}T00:00:00Z`) / 86400000;
const total = () => {
  const p = arbol.value!.proyecto;
  return Math.max(1, dia(p.fechaFin) - dia(p.fechaInicio) + 1);
};
const posicion = (f: string) =>
  Math.min(100, Math.max(0, ((dia(f) - dia(arbol.value!.proyecto.fechaInicio)) / total()) * 100));
function barra(inicio: string, fin: string) {
  return {
    left: `${posicion(inicio)}%`,
    width: `${Math.max(0.8, ((dia(fin) - dia(inicio) + 1) / total()) * 100)}%`,
  };
}
const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz' }).format(new Date());
const hoyEnProyecto = computed(() => {
  const p = arbol.value?.proyecto;
  return p && hoy >= p.fechaInicio && hoy <= p.fechaFin ? posicion(hoy) : null;
});
const tono = (a: { estadoEfectivo: string; estado: string }) =>
  a.estadoEfectivo === 'RETRASADA'
    ? { franja: 'bg-red-100 ring-red-300', relleno: 'bg-red-500', texto: 'text-red-700' }
    : a.estado === 'COMPLETADA'
      ? { franja: 'bg-green-100 ring-green-300', relleno: 'bg-green-500', texto: 'text-green-700' }
      : { franja: 'bg-violet-100 ring-violet-300', relleno: 'bg-violet-500', texto: 'text-slate-700' };

const dialogoAvances = ref(false);
const objetivoAvances = ref<ObjetivoAvance | null>(null);
const puedeRegistrarAvances = ref(false);
const dialogoHistorial = ref(false);
const objetivoHistorial = ref<{ tipo: 'IOV' | 'ACTIVIDAD'; id: string; codigo: string } | null>(null);

function abrirAvances(a: (typeof actividades.value)[number]) {
  objetivoAvances.value = { tipo: 'ACTIVIDAD', id: a.id, codigo: a.codigo, nombre: a.nombre };
  puedeRegistrarAvances.value = puedeRegistrar(a.responsableId);
  dialogoAvances.value = true;
}
function abrirHistorial(a: (typeof actividades.value)[number]) {
  objetivoHistorial.value = { tipo: 'ACTIVIDAD', id: a.id, codigo: a.codigo };
  dialogoHistorial.value = true;
}

async function cargar() {
  cargando.value = true;
  error.value = '';
  try {
    const [a, e] = await Promise.all([obtenerMarcoLogico(props.id), obtenerEquipo(props.id).catch(() => [])]);
    arbol.value = a;
    equipo.value = e;
  } catch (e) {
    error.value = mensajeDeError(e, 'No se pudo cargar el trabajo del proyecto.');
    arbol.value = null;
  } finally {
    cargando.value = false;
  }
}

watch(() => props.id, cargar, { immediate: true });

watch(
  () => [actividades.value, route.hash] as const,
  ([lista, hash]) => {
    if (!hash?.startsWith('#actividad-')) return;
    const id = hash.slice('#actividad-'.length);
    if (!lista.some((a) => a.id === id)) return;
    requestAnimationFrame(() => {
      document.getElementById(`actividad-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  },
  { flush: 'post' },
);
</script>

<template>
  <div class="space-y-5">
    <Message
      v-if="error"
      severity="error"
    >
      {{ error }}
    </Message>
    <p
      v-else-if="cargando"
      class="rounded-xl bg-white p-6 text-sm text-slate-500 shadow-sm ring-1 ring-slate-900/5"
    >
      Cargando actividades…
    </p>
    <template v-else-if="arbol">
      <section class="rounded-xl bg-white p-5 shadow-sm ring-1 ring-slate-900/5">
        <h2 class="text-sm font-semibold text-slate-800">
          Línea de tiempo
        </h2>
        <p class="mt-1 text-xs text-slate-500">
          {{ formatoFecha(arbol.proyecto.fechaInicio) }} – {{ formatoFecha(arbol.proyecto.fechaFin) }}.
          El relleno muestra el avance de trabajo de cada actividad.
        </p>
        <ol
          v-if="actividades.length"
          class="mt-4 space-y-2"
        >
          <li
            v-for="a in actividades"
            :key="a.id"
            class="grid grid-cols-[7rem_1fr] items-center gap-3 text-xs"
          >
            <span class="truncate font-medium text-violet-800">{{ a.codigo }}</span>
            <div class="relative h-5 overflow-hidden rounded bg-slate-100">
              <div
                :class="['absolute inset-y-0 rounded ring-1 ring-inset', tono(a).franja]"
                :style="barra(a.fechaInicio, a.fechaFin)"
              >
                <div
                  :class="['h-full', tono(a).relleno]"
                  :style="{ width: `${Math.min(100, Math.max(0, a.cumplimientoPct))}%` }"
                />
              </div>
              <span
                v-if="hoyEnProyecto !== null"
                class="absolute -inset-y-1 w-px bg-slate-700"
                :style="{ left: `${hoyEnProyecto}%` }"
              />
            </div>
          </li>
        </ol>
        <p
          v-else
          class="mt-4 text-sm text-slate-500"
        >
          Todavía no hay actividades en este proyecto.
        </p>
      </section>

      <ActividadItem
        v-for="a in actividades"
        :id="`actividad-${a.id}`"
        :key="a.id"
        :actividad="a"
        :proyecto-id="id"
        :equipo="equipo"
        :nombre-responsable="a.responsableId ? nombres.get(a.responsableId) : undefined"
        :puede-operar="puedeOperar(a.responsableId)"
        :usuario-id="auth.usuario?.id"
        :puede-actualizar-asignadas="abierto && auth.role === 'tecnico'"
        :puede-registrar-avance="puedeRegistrar(a.responsableId)"
        @cambio="cargar"
        @avances="abrirAvances(a)"
        @historial="abrirHistorial(a)"
      />

      <AvancesDialog
        v-if="objetivoAvances"
        v-model:visible="dialogoAvances"
        :proyecto-id="id"
        :objetivo="objetivoAvances"
        :puede-registrar="puedeRegistrarAvances"
        :puede-revisar="(auth.role === 'administrador' || auth.role === 'supervisor') && abierto"
        :inicio-proyecto="arbol.proyecto.fechaInicio"
        @revisado="cargar"
      />
      <HistorialDialog
        v-if="objetivoHistorial"
        v-model:visible="dialogoHistorial"
        :proyecto-id="id"
        :objetivo="objetivoHistorial"
      />
    </template>
  </div>
</template>
