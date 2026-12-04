<script setup lang="ts">
import { isAxiosError } from 'axios';
import Button from 'primevue/button';
import Skeleton from 'primevue/skeleton';
import { useConfirm } from 'primevue/useconfirm';
import { useToast } from 'primevue/usetoast';
import { computed, ref, watch } from 'vue';
import { obtenerEquipo, type TecnicoProyecto } from '@/api/equipo';
import {
  eliminarActividad,
  eliminarIndicador,
  eliminarResultado,
  obtenerMarcoLogico,
  type Actividad,
  type ArbolMarcoLogico,
  type Indicador,
  type Resultado,
} from '@/api/marcoLogico';
import { eliminarObjetivo, obtenerObjetivos, type ObjetivoEspecifico } from '@/api/objetivos';
import type { EstadoProyecto } from '@/api/proyectos';
import ActividadDialog from '@/components/marco-logico/ActividadDialog.vue';
import BarraAvance from '@/components/marco-logico/BarraAvance.vue';
import IndicadorDialog from '@/components/marco-logico/IndicadorDialog.vue';
import ObjetivoEspecificoDialog from '@/components/marco-logico/ObjetivoEspecificoDialog.vue';
import ResultadoCard from '@/components/marco-logico/ResultadoCard.vue';
import ResultadoDialog from '@/components/marco-logico/ResultadoDialog.vue';
import { useAuthStore } from '@/stores/auth';
import { mensajeDeError } from '@/utils/errores';
import { formatoFecha } from '@/utils/formato';
import { pesosDesbalanceados, promedioPonderado, sumaPesos } from '@/utils/pesos';
import { ESTADOS_PROYECTO } from './estadoProyecto';

/**
 * Marco lógico de un proyecto: objetivos específicos → resultados → indicadores y actividades.
 * El Administrador planifica; el técnico responsable anota lo cumplido; el Supervisor consulta.
 */
const props = defineProps<{ id: string }>();
const auth = useAuthStore();
const confirm = useConfirm();
const toast = useToast();

const arbol = ref<ArbolMarcoLogico | null>(null);
const objetivos = ref<ObjetivoEspecifico[]>([]);
const equipo = ref<TecnicoProyecto[]>([]);
const cargando = ref(true);
const error = ref<{ estado: number | null; mensaje: string } | null>(null);

const dialogoObjetivo = ref(false);
const dialogoResultado = ref(false);
const dialogoIndicador = ref(false);
const dialogoActividad = ref(false);
const seleccionado = ref<Resultado | null>(null);
const objetivoEditando = ref<ObjetivoEspecifico | null>(null);
const resultadoEditando = ref<Resultado | null>(null);
const indicadorEditando = ref<Indicador | null>(null);
const actividadEditando = ref<Actividad | null>(null);

const esAdministrador = computed(() => auth.role === 'administrador');
/** El Técnico solo recibe las actividades que tiene a su cargo. */
const soloMias = computed(() => arbol.value?.alcance === 'MIS_ACTIVIDADES');
const cerrado = computed(() => arbol.value?.proyecto.estado === 'CERRADO');
const puedeEditar = computed(() => esAdministrador.value && !cerrado.value);
const estado = computed(() => (arbol.value ? ESTADOS_PROYECTO[arbol.value.proyecto.estado as EstadoProyecto] : null));

const totales = computed(() => {
  const rs = arbol.value?.resultados ?? [];
  const actividades = rs.flatMap((r) => r.actividades);
  return {
    objetivos: objetivos.value.length,
    resultados: rs.length,
    indicadores: rs.reduce((s, r) => s + r.indicadores.length, 0),
    actividades: actividades.length,
    retrasadas: actividades.filter((a) => a.estadoEfectivo === 'RETRASADA').length,
    completadas: actividades.filter((a) => a.estadoEfectivo === 'COMPLETADA').length,
    avance: promedioPonderado(actividades),
  };
});

/** Checklist de coherencia del plan (solo Admin / vista completa). */
const checklistPlan = computed(() => {
  const rs = arbol.value?.resultados ?? [];
  const actos = rs.flatMap((r) => r.actividades);
  const iovs = rs.flatMap((r) => r.indicadores);
  const items = [
    { ok: objetivos.value.length > 0, texto: 'Al menos un objetivo específico' },
    { ok: rs.length > 0, texto: 'Al menos un resultado vinculado a un OE' },
    { ok: iovs.length > 0, texto: 'Al menos un indicador (I.O.V.)' },
    { ok: actos.length > 0, texto: 'Al menos una actividad' },
    { ok: iovs.every((i) => !!i.responsableId), texto: 'Todos los indicadores con responsable' },
    { ok: actos.every((a) => !!a.responsableId), texto: 'Todas las actividades con responsable' },
    {
      ok: actos.filter((a) => a.tipoCronograma === 'DISCRETO').every((a) => a.sesiones.length > 0),
      texto: 'Actividades discretas con sesiones programadas',
    },
  ];
  return {
    items,
    listos: items.filter((i) => i.ok).length,
    total: items.length,
    completo: items.every((i) => i.ok),
  };
});

async function cargarObjetivos() {
  objetivos.value = await obtenerObjetivos(props.id);
}

async function cargar(conEsqueleto = true) {
  if (conEsqueleto) cargando.value = true;
  error.value = null;
  try {
    const [a, e, o] = await Promise.all([
      obtenerMarcoLogico(props.id),
      obtenerEquipo(props.id).catch(() => []),
      obtenerObjetivos(props.id).catch(() => [] as ObjetivoEspecifico[]),
    ]);
    arbol.value = a;
    equipo.value = e;
    objetivos.value = o;
  } catch (e) {
    const estado = isAxiosError(e) ? (e.response?.status ?? null) : null;
    error.value = {
      estado,
      mensaje:
        estado === 403
          ? 'No estás asignado a este proyecto.'
          : estado === 404
            ? 'El proyecto no existe.'
            : mensajeDeError(e, 'No se pudo cargar el marco lógico.'),
    };
  } finally {
    cargando.value = false;
  }
}

const recargar = () => cargar(false);

const numeroDe = (codigo: string) => codigo.replace(/^R\./i, '');
const siguienteObjetivo = computed(() => `OE.${objetivos.value.length + 1}`);
const siguienteResultado = computed(() => `R.${(arbol.value?.resultados.length ?? 0) + 1}`);

/** Jerarquía OE → Resultados (indicadores + actividades cuelgan del resultado). */
const gruposPlan = computed(() => {
  const rs = arbol.value?.resultados ?? [];
  const enriquecer = (oe: ObjetivoEspecifico | null, resultados: typeof rs) => {
    const actos = resultados.flatMap((r) => r.actividades);
    return {
      oe,
      resultados,
      cumplimiento: promedioPonderado(resultados.map((r) => ({ cumplimientoPct: Number(r.cumplimientoPct) || 0, peso: r.peso }))),
      avanceTrabajo: promedioPonderado(actos),
      pesosOk: !pesosDesbalanceados(resultados),
      sumaPesos: sumaPesos(resultados),
    };
  };
  if (!objetivos.value.length) return [enriquecer(null, rs)];
  const idsOe = new Set(objetivos.value.map((o) => o.id));
  const grupos = objetivos.value.map((oe) =>
    enriquecer(oe, rs.filter((r) => r.objetivoEspecificoId === oe.id)),
  );
  const sueltos = rs.filter((r) => !r.objetivoEspecificoId || !idsOe.has(r.objetivoEspecificoId));
  if (sueltos.length) grupos.push(enriquecer(null, sueltos));
  return grupos;
});
const siguienteIndicador = computed(() => {
  const r = seleccionado.value;
  return r ? `I.O.V. ${numeroDe(r.codigo)}.${r.indicadores.length + 1}` : '';
});
const siguienteActividad = computed(() => {
  const r = seleccionado.value;
  return r ? `A.${numeroDe(r.codigo)}.${r.actividades.length + 1}` : '';
});

function abrirIndicador(r: Resultado, i: Indicador | null = null) {
  seleccionado.value = r;
  indicadorEditando.value = i;
  dialogoIndicador.value = true;
}
function abrirActividad(r: Resultado, a: Actividad | null = null) {
  seleccionado.value = r;
  actividadEditando.value = a;
  dialogoActividad.value = true;
}
function abrirObjetivo(o: ObjetivoEspecifico | null = null) {
  objetivoEditando.value = o;
  dialogoObjetivo.value = true;
}
function abrirResultado(r: Resultado | null = null) {
  resultadoEditando.value = r;
  dialogoResultado.value = true;
}

/** Al cerrar un diálogo de creación/edición, limpia el registro en edición. */
watch(dialogoObjetivo, (v) => { if (!v) objetivoEditando.value = null; });
watch(dialogoResultado, (v) => { if (!v) resultadoEditando.value = null; });
watch(dialogoIndicador, (v) => { if (!v) indicadorEditando.value = null; });
watch(dialogoActividad, (v) => { if (!v) actividadEditando.value = null; });

function pedirEliminar(titulo: string, mensaje: string, accion: () => Promise<void>) {
  confirm.require({
    header: titulo,
    message: mensaje,
    icon: 'pi pi-exclamation-triangle',
    rejectProps: { label: 'Cancelar', severity: 'secondary', outlined: true },
    acceptProps: { label: 'Eliminar', severity: 'danger' },
    accept: async () => {
      try {
        await accion();
        toast.add({ severity: 'success', summary: 'Eliminado', life: 3000 });
        await recargar();
        await cargarObjetivos();
      } catch (e) {
        toast.add({
          severity: 'error',
          summary: 'No se pudo eliminar',
          detail: mensajeDeError(e),
          life: 6000,
        });
      }
    },
  });
}

function eliminarOe(o: ObjetivoEspecifico) {
  pedirEliminar(
    'Eliminar objetivo',
    `¿Eliminar el objetivo ${o.codigo}?`,
    () => eliminarObjetivo(props.id, o.id),
  );
}
function eliminarRes(r: Resultado) {
  pedirEliminar(
    'Eliminar resultado',
    `¿Eliminar ${r.codigo}? Debe estar vacío (sin indicadores ni actividades).`,
    () => eliminarResultado(props.id, r.id),
  );
}
function eliminarIov(r: Resultado, i: Indicador) {
  pedirEliminar(
    'Eliminar indicador',
    `¿Eliminar ${i.codigo}? No debe tener actividades ni avances asociados.`,
    () => eliminarIndicador(props.id, r.id, i.id),
  );
}
function eliminarAct(a: Actividad) {
  pedirEliminar(
    'Eliminar actividad',
    `¿Eliminar ${a.codigo}? No debe tener tareas ni avances asociados.`,
    () => eliminarActividad(props.id, a.id),
  );
}

watch(() => props.id, () => cargar(), { immediate: true });
</script>

<template>
  <div class="mx-auto max-w-5xl space-y-6">
    <RouterLink
      :to="{ name: 'detalle-proyecto', params: { id } }"
      class="inline-flex items-center gap-2 text-sm text-slate-500 transition-colors hover:text-slate-800"
    >
      <i class="pi pi-arrow-left text-xs" />
      Volver al proyecto
    </RouterLink>

    <section
      v-if="cargando"
      class="space-y-4 rounded-xl bg-white p-6 shadow-sm ring-1 ring-slate-900/5"
      aria-busy="true"
    >
      <Skeleton
        width="10rem"
        height="0.875rem"
      />
      <Skeleton
        width="60%"
        height="2rem"
      />
      <Skeleton
        width="100%"
        height="6rem"
      />
    </section>

    <section
      v-else-if="error"
      class="rounded-xl bg-white p-10 text-center shadow-sm ring-1 ring-slate-900/5"
      data-test="error"
    >
      <i :class="['text-3xl text-slate-300', error.estado === 403 ? 'pi pi-lock' : 'pi pi-exclamation-circle']" />
      <h1 class="mt-3 text-lg font-semibold text-slate-800">
        {{ error.mensaje }}
      </h1>
      <Button
        v-if="error.estado !== 403 && error.estado !== 404"
        label="Reintentar"
        icon="pi pi-refresh"
        size="small"
        class="mt-4"
        @click="cargar()"
      />
    </section>

    <template v-else-if="arbol && estado">
      <section :class="['rounded-xl p-6 shadow-sm ring-1 ring-slate-900/5', cerrado ? 'bg-slate-50' : 'bg-white']">
        <h2
          class="text-base font-semibold text-slate-800"
          data-test="titulo"
        >
          Plan del proyecto
        </h2>
        <p class="mt-1 text-sm text-slate-500">
          Objetivos → resultados → indicadores y actividades · {{ formatoFecha(arbol.proyecto.fechaInicio) }} – {{ formatoFecha(arbol.proyecto.fechaFin) }}
        </p>

        <dl class="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
          <div class="rounded-lg bg-slate-50 p-3">
            <dt class="text-xs text-slate-500">
              Objetivos
            </dt>
            <dd
              class="text-xl font-semibold text-slate-800"
              data-test="total-objetivos"
            >
              {{ totales.objetivos }}
            </dd>
          </div>
          <div class="rounded-lg bg-slate-50 p-3">
            <dt class="text-xs text-slate-500">
              Resultados
            </dt>
            <dd
              class="text-xl font-semibold text-slate-800"
              data-test="total-resultados"
            >
              {{ totales.resultados }}
            </dd>
          </div>
          <div class="rounded-lg bg-slate-50 p-3">
            <dt class="text-xs text-slate-500">
              Indicadores
            </dt>
            <dd class="text-xl font-semibold text-slate-800">
              {{ totales.indicadores }}
            </dd>
          </div>
          <div class="rounded-lg bg-slate-50 p-3">
            <dt class="text-xs text-slate-500">
              Actividades
            </dt>
            <dd class="text-xl font-semibold text-slate-800">
              {{ totales.actividades }}
            </dd>
          </div>
          <div :class="['rounded-lg p-3', totales.retrasadas ? 'bg-red-50' : 'bg-slate-50']">
            <dt :class="['text-xs', totales.retrasadas ? 'text-red-600' : 'text-slate-500']">
              Retrasadas
            </dt>
            <dd
              :class="['text-xl font-semibold', totales.retrasadas ? 'text-red-700' : 'text-slate-800']"
              data-test="total-retrasadas"
            >
              {{ totales.retrasadas }}
            </dd>
          </div>
          <div
            class="col-span-2 rounded-lg bg-violet-50 p-3 ring-1 ring-inset ring-violet-200 sm:col-span-1"
            data-test="cumplimiento-proyecto"
          >
            <dt
              class="text-xs text-violet-800"
              title="Avances de indicadores aprobados con evidencia. Usado por cuotas de desembolso."
            >
              Cumplimiento con evidencia
            </dt>
            <dd class="mt-1">
              <span class="text-xl font-semibold text-slate-800">{{ Math.round(arbol.proyecto.cumplimientoPct ?? 0) }}%</span>
              <BarraAvance
                class="mt-1"
                :pct="arbol.proyecto.cumplimientoPct ?? 0"
                :tono="(arbol.proyecto.cumplimientoPct ?? 0) >= 100 ? 'completado' : 'normal'"
                etiqueta="Cumplimiento con evidencia del proyecto"
              />
            </dd>
          </div>
          <div class="col-span-2 rounded-lg bg-slate-50 p-3 sm:col-span-1 lg:col-span-1">
            <dt
              class="text-xs text-slate-500"
              title="Promedio del % operativo de las actividades. No habilita cuotas."
            >
              {{ soloMias ? 'Mi avance de trabajo' : 'Avance de trabajo' }}
            </dt>
            <dd class="mt-1">
              <span class="text-xl font-semibold text-slate-800">{{ Math.round(totales.avance) }}%</span>
              <BarraAvance
                class="mt-1"
                :pct="totales.avance"
                etiqueta="Avance de trabajo del proyecto"
              />
            </dd>
          </div>
        </dl>

        <p
          class="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900 ring-1 ring-inset ring-amber-200"
          data-test="leyenda-pct"
        >
          <strong>Dos porcentajes distintos:</strong>
          el <em>cumplimiento con evidencia</em> mueve indicadores y cuotas;
          el <em>avance de trabajo</em> (ponderado por peso de actividades) refleja el día a día y no habilita desembolsos.
        </p>

        <div
          v-if="puedeEditar"
          class="mt-4 rounded-lg border border-slate-200 bg-slate-50/80 p-3"
          data-test="checklist-plan"
        >
          <p class="text-sm font-medium text-slate-800">
            Checklist del plan
            <span class="ml-1 font-normal tabular-nums text-slate-500">({{ checklistPlan.listos }}/{{ checklistPlan.total }})</span>
          </p>
          <ul class="mt-2 space-y-1 text-xs text-slate-600">
            <li
              v-for="(item, i) in checklistPlan.items"
              :key="i"
              class="flex items-start gap-2"
            >
              <i
                :class="item.ok ? 'pi pi-check-circle text-green-600' : 'pi pi-circle text-slate-300'"
                class="mt-0.5"
              />
              <span :class="item.ok ? 'text-slate-700' : 'text-slate-500'">{{ item.texto }}</span>
            </li>
          </ul>
          <p
            v-if="checklistPlan.completo"
            class="mt-2 text-xs font-medium text-green-700"
          >
            El plan cumple los requisitos mínimos de coherencia.
          </p>
        </div>

        <p
          v-if="soloMias"
          class="mt-4 flex items-center gap-2 rounded-lg bg-violet-50 px-3 py-2 text-sm text-violet-800"
          data-test="solo-mias"
        >
          <i class="pi pi-user text-xs" /> Ves solo las actividades que tienes a tu cargo en este proyecto.
        </p>
        <p
          v-if="cerrado"
          class="mt-4 flex items-center gap-2 rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-600"
        >
          <i class="pi pi-lock text-xs" /> El proyecto está cerrado: el marco lógico queda en solo lectura.
        </p>
      </section>

      <section
        class="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-900/5"
        data-test="seccion-objetivos"
      >
        <div>
          <h2 class="text-base font-semibold text-slate-800">
            Plan jerárquico
          </h2>
          <p class="text-sm text-slate-500">
            Objetivo específico → Resultado → Indicadores → Actividades
          </p>
        </div>
        <div
          v-if="puedeEditar"
          class="flex flex-wrap gap-2"
        >
          <Button
            label="Nuevo objetivo"
            icon="pi pi-plus"
            size="small"
            severity="secondary"
            outlined
            data-test="nuevo-objetivo"
            @click="abrirObjetivo()"
          />
          <Button
            label="Nuevo resultado"
            icon="pi pi-plus"
            size="small"
            :disabled="objetivos.length === 0"
            :title="objetivos.length === 0 ? 'Primero crea un objetivo específico' : undefined"
            data-test="nuevo-resultado"
            @click="abrirResultado()"
          />
        </div>
      </section>

      <section
        v-if="arbol.resultados.length === 0 && objetivos.length === 0"
        class="rounded-xl bg-white p-10 text-center shadow-sm ring-1 ring-slate-900/5"
        data-test="vacio"
      >
        <i class="pi pi-sitemap text-3xl text-slate-300" />
        <h2 class="mt-3 text-base font-semibold text-slate-800">
          Este proyecto todavía no tiene marco lógico
        </h2>
        <p class="mt-1 text-sm text-slate-500">
          {{ puedeEditar ? 'Crea un objetivo específico y luego sus resultados.' : 'El Administrador aún no cargó el plan.' }}
        </p>
      </section>

      <template
        v-for="grupo in gruposPlan"
        :key="grupo.oe?.id ?? 'sin-oe'"
      >
        <section
          class="space-y-3"
          data-test="grupo-oe"
        >
          <header
            class="flex flex-wrap items-start justify-between gap-3 rounded-xl bg-violet-50 px-4 py-3 ring-1 ring-inset ring-violet-200"
          >
            <div class="min-w-0 flex-1">
              <p
                v-if="grupo.oe"
                class="text-sm font-semibold text-slate-800"
              >
                <span class="mr-2 rounded bg-violet-700 px-1.5 py-0.5 text-xs text-white">{{ grupo.oe.codigo }}</span>
                {{ grupo.oe.descripcion }}
              </p>
              <p
                v-else
                class="text-sm font-medium text-amber-900"
              >
                Resultados sin objetivo vinculado
                <span class="mt-0.5 block text-xs font-normal text-amber-800">Vincula cada resultado a un OE para completar la jerarquía.</span>
              </p>
              <div
                v-if="grupo.oe || grupo.resultados.length"
                class="mt-2 flex flex-wrap gap-4 text-xs text-slate-600"
              >
                <span title="Cumplimiento con evidencia ponderado por peso de resultados">
                  Cumplimiento OE: <strong class="tabular-nums text-slate-800">{{ Math.round(grupo.cumplimiento) }}%</strong>
                </span>
                <span title="Avance de trabajo ponderado por peso de actividades">
                  Trabajo OE: <strong class="tabular-nums text-slate-800">{{ Math.round(grupo.avanceTrabajo) }}%</strong>
                </span>
                <span>{{ grupo.resultados.length }} resultado{{ grupo.resultados.length === 1 ? '' : 's' }}</span>
                <span
                  v-if="grupo.resultados.length && !grupo.pesosOk"
                  class="font-medium text-amber-700"
                >Pesos Σ={{ grupo.sumaPesos }}% (deben ser 100)</span>
              </div>
            </div>
            <div
              v-if="puedeEditar && grupo.oe"
              class="flex gap-1"
            >
              <Button
                icon="pi pi-pencil"
                severity="secondary"
                text
                rounded
                size="small"
                :aria-label="`Editar ${grupo.oe.codigo}`"
                data-test="editar-objetivo"
                @click="abrirObjetivo(grupo.oe)"
              />
              <Button
                icon="pi pi-trash"
                severity="danger"
                text
                rounded
                size="small"
                :aria-label="`Eliminar ${grupo.oe.codigo}`"
                data-test="eliminar-objetivo"
                @click="eliminarOe(grupo.oe)"
              />
            </div>
          </header>

          <p
            v-if="grupo.oe && !grupo.resultados.length"
            class="rounded-lg border border-dashed border-slate-300 bg-white px-4 py-3 text-sm text-slate-500"
            data-test="oe-sin-resultados"
          >
            Este objetivo aún no tiene resultados. {{ puedeEditar ? 'Crea un resultado y vincúlalo a este OE.' : '' }}
          </p>

          <div class="space-y-3 border-l-2 border-violet-200 pl-3 sm:pl-4">
            <ResultadoCard
              v-for="r in grupo.resultados"
              :key="r.id"
              :resultado="r"
              :proyecto-id="id"
              :equipo="equipo"
              :puede-editar="puedeEditar"
              :usuario-id="auth.usuario?.id ?? null"
              :es-administrador="esAdministrador"
              :es-tecnico="auth.role === 'tecnico'"
              :proyecto-cerrado="cerrado"
              :inicio-proyecto="arbol.proyecto.fechaInicio"
              @cambio="recargar"
              @agregar-indicador="abrirIndicador(r)"
              @agregar-actividad="abrirActividad(r)"
              @editar-resultado="abrirResultado(r)"
              @eliminar-resultado="eliminarRes(r)"
              @editar-indicador="(i) => abrirIndicador(r, i)"
              @eliminar-indicador="(i) => eliminarIov(r, i)"
              @editar-actividad="(a) => abrirActividad(r, a)"
              @eliminar-actividad="eliminarAct"
            />
          </div>
        </section>
      </template>

      <ObjetivoEspecificoDialog
        v-model:visible="dialogoObjetivo"
        :proyecto-id="id"
        :sugerencia="siguienteObjetivo"
        :inicial="objetivoEditando"
        @guardado="cargarObjetivos"
      />
      <ResultadoDialog
        v-model:visible="dialogoResultado"
        :proyecto-id="id"
        :sugerencia="siguienteResultado"
        :objetivos="objetivos"
        :inicial="resultadoEditando"
        @guardado="recargar"
      />
      <IndicadorDialog
        v-model:visible="dialogoIndicador"
        :proyecto-id="id"
        :resultado-id="seleccionado?.id ?? null"
        :resultado-codigo="seleccionado?.codigo ?? ''"
        :sugerencia="siguienteIndicador"
        :equipo="equipo"
        :inicial="indicadorEditando"
        @guardado="recargar"
      />
      <ActividadDialog
        v-model:visible="dialogoActividad"
        :proyecto-id="id"
        :resultado-id="seleccionado?.id ?? null"
        :resultado-codigo="seleccionado?.codigo ?? ''"
        :sugerencia="siguienteActividad"
        :equipo="equipo"
        :indicadores="seleccionado?.indicadores ?? []"
        :periodo="{ inicio: arbol.proyecto.fechaInicio, fin: arbol.proyecto.fechaFin }"
        :inicial="actividadEditando"
        @guardado="recargar"
      />
    </template>
  </div>
</template>