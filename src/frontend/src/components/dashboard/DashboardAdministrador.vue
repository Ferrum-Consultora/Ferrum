<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import {
  listarProyectos,
  obtenerResumen,
  type ProyectoResumen,
  type ResumenCartera,
} from '@/api/proyectos';
import { obtenerRetrasadas, type ActividadRetrasada } from '@/api/seguimiento';
import BarraAvance from '@/components/marco-logico/BarraAvance.vue';
import { formatoMonto } from '@/utils/formato';
import { ESTADOS_PROYECTO } from '@/views/Proyectos/estadoProyecto';
import BarrasPorEstado from './BarrasPorEstado.vue';
import TablaRetrasadas from './TablaRetrasadas.vue';
import TarjetaIndicador from './TarjetaIndicador.vue';

/**
 * SGP-71: panel del Administrador — métricas de la cartera, proyectos activos
 * con cumplimiento (evidencia), avance de trabajo y ejecución financiera.
 */
const resumen = ref<ResumenCartera | null>(null);
const retrasadas = ref<ActividadRetrasada[]>([]);
const proyectos = ref<ProyectoResumen[]>([]);
const fallo = ref(false);

onMounted(async () => {
  try {
    const [r, rt, lista] = await Promise.all([
      obtenerResumen(),
      obtenerRetrasadas(),
      listarProyectos({ estado: 'EN_EJECUCION', limit: 8 }),
    ]);
    resumen.value = r;
    retrasadas.value = rt;
    proyectos.value = lista.items;
  } catch {
    fallo.value = true;
  }
});

const cumplimiento = (p: ProyectoResumen) => Number(p.cumplimientoIndicadoresPct) || 0;
const avanceTrabajo = (p: ProyectoResumen) => Number(p.avanceTrabajoPct) || 0;
const avanceFinanciero = (p: ProyectoResumen) => Number(p.ejecucionPct) || 0;
const act = computed(() => resumen.value?.actividades);
</script>

<template>
  <p
    v-if="fallo"
    class="rounded-xl bg-white p-6 text-sm text-slate-500 shadow-sm ring-1 ring-slate-900/5"
    data-test="fallo-indicadores"
  >
    No se pudieron cargar los indicadores. Recarga la página para intentarlo de nuevo.
  </p>

  <template v-else-if="resumen && act">
    <section
      class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
      aria-label="Cartera de proyectos"
    >
      <TarjetaIndicador
        titulo="Proyectos"
        :valor="resumen.totalProyectos"
        data-test="kpi-total"
      />
      <TarjetaIndicador
        titulo="En ejecución"
        :valor="resumen.porEstado.EN_EJECUCION"
        tono="bueno"
        data-test="kpi-ejecucion"
      />
      <TarjetaIndicador
        titulo="Presupuesto total"
        :valor="formatoMonto(resumen.presupuestoBob, 'BOB')"
        data-test="kpi-presupuesto"
      />
      <TarjetaIndicador
        titulo="Técnicos activos"
        :valor="resumen.tecnicosActivos"
        data-test="kpi-tecnicos"
      />
    </section>

    <section
      class="grid gap-4 sm:grid-cols-2 lg:grid-cols-5"
      aria-label="Actividades de la cartera"
    >
      <TarjetaIndicador
        titulo="Actividades totales"
        :valor="act.total"
        data-test="kpi-act-total"
      />
      <TarjetaIndicador
        titulo="Completadas"
        :valor="act.completadas"
        :tono="act.completadas > 0 ? 'bueno' : 'normal'"
        data-test="kpi-act-completadas"
      />
      <TarjetaIndicador
        titulo="En curso"
        :valor="act.enCurso"
        data-test="kpi-act-en-curso"
      />
      <TarjetaIndicador
        titulo="Pendientes"
        :valor="act.pendientes"
        data-test="kpi-act-pendientes"
      />
      <TarjetaIndicador
        titulo="Retrasadas"
        :valor="act.retrasadas"
        :tono="act.retrasadas ? 'alerta' : 'normal'"
        data-test="kpi-retrasadas"
      />
    </section>

    <section
      class="rounded-xl bg-white p-6 shadow-sm ring-1 ring-slate-900/5"
      data-test="proyectos-activos"
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 class="text-sm font-semibold text-slate-700">
            Proyectos en ejecución
          </h3>
          <p class="text-xs text-slate-500">
            Avance físico y financiero para priorizar la atención
          </p>
        </div>
        <RouterLink
          :to="{ name: 'proyectos' }"
          class="text-xs font-medium text-violet-700 hover:underline"
        >
          Ver todos
        </RouterLink>
      </div>

      <p
        v-if="proyectos.length === 0"
        class="mt-4 text-sm text-slate-500"
        data-test="sin-activos"
      >
        No hay proyectos en ejecución.
      </p>

      <ul
        v-else
        class="mt-4 divide-y divide-slate-100"
      >
        <li
          v-for="p in proyectos"
          :key="p.id"
          class="flex flex-wrap items-center gap-4 py-3"
          data-test="proyecto-activo"
        >
          <RouterLink
            :to="{ name: 'detalle-proyecto', params: { id: p.id } }"
            class="min-w-[12rem] flex-1"
          >
            <p class="text-xs font-medium uppercase tracking-wide text-slate-400">
              {{ p.codigo }}
            </p>
            <p class="text-sm font-medium text-slate-800 hover:underline">
              {{ p.nombre }}
            </p>
            <p class="mt-0.5 text-xs text-slate-500">
              {{ ESTADOS_PROYECTO[p.estado].label }} · {{ formatoMonto(p.presupuestoTotal, p.moneda) }}
            </p>
          </RouterLink>
          <div class="w-36 shrink-0">
            <p
              class="mb-1 flex justify-between text-xs text-slate-500"
              title="Indicadores con evidencias aprobadas"
            >
              <span>Cumplimiento</span>
              <span class="tabular-nums text-slate-700">{{ Math.round(cumplimiento(p)) }}%</span>
            </p>
            <BarraAvance
              :pct="cumplimiento(p)"
              :etiqueta="`Cumplimiento con evidencia de ${p.codigo}`"
            />
          </div>
          <div class="w-36 shrink-0">
            <p
              class="mb-1 flex justify-between text-xs text-slate-500"
              title="Promedio del avance operativo de actividades"
            >
              <span>Trabajo</span>
              <span class="tabular-nums text-slate-700">{{ Math.round(avanceTrabajo(p)) }}%</span>
            </p>
            <BarraAvance
              :pct="avanceTrabajo(p)"
              :etiqueta="`Avance de trabajo de ${p.codigo}`"
            />
          </div>
          <div class="w-36 shrink-0">
            <p class="mb-1 flex justify-between text-xs text-slate-500">
              <span>Financiero</span>
              <span class="tabular-nums text-slate-700">{{ Math.round(avanceFinanciero(p)) }}%</span>
            </p>
            <BarraAvance
              :pct="avanceFinanciero(p)"
              :etiqueta="`Ejecución financiera de ${p.codigo}`"
            />
          </div>
        </li>
      </ul>
    </section>

    <section class="rounded-xl bg-white p-6 shadow-sm ring-1 ring-slate-900/5">
      <h3 class="text-sm font-semibold text-slate-700">
        Actividades retrasadas
      </h3>
      <p
        v-if="retrasadas.length === 0"
        class="mt-3 text-sm text-slate-500"
        data-test="sin-retrasadas"
      >
        No hay actividades retrasadas.
      </p>
      <TablaRetrasadas
        v-else
        class="mt-3"
        :filas="retrasadas.slice(0, 8)"
        mostrar-responsable
      />
    </section>

    <section class="rounded-xl bg-white p-6 shadow-sm ring-1 ring-slate-900/5">
      <h3 class="text-sm font-semibold text-slate-700">
        Proyectos por estado
      </h3>
      <p
        v-if="resumen.totalProyectos === 0"
        class="mt-3 text-sm text-slate-500"
        data-test="sin-proyectos"
      >
        Todavía no hay proyectos registrados.
      </p>
      <BarrasPorEstado
        v-else
        class="mt-4"
        :por-estado="resumen.porEstado"
      />
    </section>
  </template>
</template>
