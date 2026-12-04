<script setup lang="ts">
import Button from 'primevue/button';
import InputText from 'primevue/inputtext';
import Tag from 'primevue/tag';
import { useConfirm } from 'primevue/useconfirm';
import { useToast } from 'primevue/usetoast';
import { computed, ref } from 'vue';
import {
  agregarSesiones,
  cambiarEstadoActividad,
  cambiarEstadoTarea,
  eliminarTarea,
  marcarSesion,
  type Actividad,
  type EstadoActividad,
  type Tarea,
} from '@/api/marcoLogico';
import { formatoFecha, formatoFechaCorta, formatoNumero } from '@/utils/formato';
import { mensajeDeError } from '@/utils/errores';
import BarraAvance from './BarraAvance.vue';
import TareaDialog from './TareaDialog.vue';
import type { TecnicoProyecto } from '@/api/equipo';

/**
 * Una actividad con su cronograma. El técnico responsable solo anota lo cumplido:
 * - CONTINUA: avance por tareas ponderadas o evidencia aprobada (no % libre).
 * - DISCRETA: marca cada sesión como realizada; el avance se calcula solo.
 */
const props = defineProps<{
  actividad: Actividad;
  proyectoId: string;
  /** Administrador o técnico responsable de esta actividad, con el proyecto abierto. */
  puedeOperar: boolean;
  /** Administrador planificando: editar/eliminar la actividad. */
  puedePlanificar?: boolean;
  nombreResponsable?: string;
  equipo: TecnicoProyecto[];
  usuarioId?: string | null;
  puedeActualizarAsignadas?: boolean;
  /** SGP-82: es el técnico responsable de la actividad, con el proyecto abierto. */
  puedeRegistrarAvance?: boolean;
}>();
const emit = defineEmits<{ cambio: []; avances: []; historial: []; editar: []; eliminar: [] }>();

const toast = useToast();
const confirm = useConfirm();
const trabajando = ref(false);
const dialogoTarea = ref(false);
const tareaSeleccionada = ref<Tarea | null>(null);
const nuevasSesiones = ref('');
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const nombres = computed(() => new Map(props.equipo.map((t) => [t.id, t.nombre])));
/** Planificación (editar/eliminar/crear): solo admin. El técnico solo marca completada. */
const puedePlanificarTareas = computed(() => !!props.puedePlanificar);
const puedeMarcarTarea = (t: Tarea) =>
  props.puedeOperar ||
  (!!props.puedeActualizarAsignadas && !!props.usuarioId && t.responsableId === props.usuarioId);
const estadosTarea = { PENDIENTE: 'Pendiente', EN_CURSO: 'En curso', COMPLETADA: 'Completada' };
function abrirTarea(tarea: Tarea | null = null) {
  tareaSeleccionada.value = tarea;
  dialogoTarea.value = true;
}

function pedirEliminarTarea(t: Tarea) {
  confirm.require({
    header: 'Eliminar tarea',
    message: `¿Eliminar la tarea «${t.nombre}»?`,
    icon: 'pi pi-exclamation-triangle',
    rejectProps: { label: 'Cancelar', severity: 'secondary', outlined: true },
    acceptProps: { label: 'Eliminar', severity: 'danger' },
    accept: () => ejecutar(() => eliminarTarea(props.proyectoId, t.id), 'No se pudo eliminar la tarea'),
  });
}

const ESTADOS: Record<EstadoActividad, { label: string; icono: string; clases: string }> = {
  PENDIENTE: { label: 'Pendiente', icono: 'pi pi-clock', clases: 'bg-slate-100 text-slate-600 ring-1 ring-inset ring-slate-500/20' },
  EN_CURSO: { label: 'En curso', icono: 'pi pi-play', clases: 'bg-sky-50 text-sky-700 ring-1 ring-inset ring-sky-600/20' },
  COMPLETADA: { label: 'Completada', icono: 'pi pi-check', clases: 'bg-green-50 text-green-700 ring-1 ring-inset ring-green-600/20' },
  RETRASADA: { label: 'Retrasada', icono: 'pi pi-exclamation-triangle', clases: 'bg-red-50 text-red-700 ring-1 ring-inset ring-red-600/20' },
};

const estado = computed(() => ESTADOS[props.actividad.estadoEfectivo]);
const discreta = computed(() => props.actividad.tipoCronograma === 'DISCRETO');
const tono = computed<'normal' | 'completado' | 'retrasado'>(() => {
  if (props.actividad.estadoEfectivo === 'COMPLETADA') return 'completado';
  if (props.actividad.estadoEfectivo === 'RETRASADA') return 'retrasado';
  return 'normal';
});
const hoy = new Date().toISOString().slice(0, 10);
const realizadas = computed(() => props.actividad.sesiones.filter((s) => s.realizada).length);
const meta = computed(() => {
  const a = props.actividad;
  if (a.metaCuantitativa === null) return null;
  return `${formatoNumero(a.metaCuantitativa)} ${a.unidadMeta ?? ''}`.trim();
});

async function ejecutar(accion: () => Promise<unknown>, titulo: string) {
  trabajando.value = true;
  try {
    await accion();
    emit('cambio');
  } catch (e) {
    toast.add({ severity: 'error', summary: titulo, detail: mensajeDeError(e), life: 6000 });
  } finally {
    trabajando.value = false;
  }
}

const alternarSesion = (id: string, realizada: boolean) =>
  ejecutar(() => marcarSesion(props.proyectoId, props.actividad.id, id, !realizada), 'No se pudo marcar la sesión');

const cambiarEstado = (e: 'PENDIENTE' | 'EN_CURSO' | 'COMPLETADA') =>
  ejecutar(() => cambiarEstadoActividad(props.proyectoId, props.actividad.id, e), 'No se pudo actualizar la actividad');

const alternarTarea = (t: Tarea) =>
  ejecutar(
    () => cambiarEstadoTarea(props.proyectoId, t.id, t.estado === 'COMPLETADA' ? 'PENDIENTE' : 'COMPLETADA'),
    'No se pudo actualizar la tarea',
  );

const tareaVencida = (t: Tarea) => t.estado !== 'COMPLETADA' && !!t.fechaLimite && t.fechaLimite < hoy;

async function guardarSesiones() {
  const fechas = [...new Set(nuevasSesiones.value.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean))].sort();
  if (!fechas.length) {
    toast.add({ severity: 'warn', summary: 'Sesiones', detail: 'Indica al menos una fecha AAAA-MM-DD.', life: 4000 });
    return;
  }
  const mal = fechas.find((f) => !FECHA.test(f));
  if (mal) {
    toast.add({ severity: 'error', summary: 'Fecha inválida', detail: `"${mal}" no es AAAA-MM-DD.`, life: 5000 });
    return;
  }
  await ejecutar(async () => {
    await agregarSesiones(props.proyectoId, props.actividad.id, fechas);
    nuevasSesiones.value = '';
  }, 'No se pudieron agregar las sesiones');
}
</script>

<template>
  <article
    class="rounded-lg border border-slate-200 bg-white p-4"
    :data-test="`actividad-${actividad.codigo}`"
  >
    <header class="flex flex-wrap items-start justify-between gap-2">
      <div class="min-w-0">
        <p class="flex flex-wrap items-center gap-2">
          <span class="rounded bg-violet-50 px-1.5 py-0.5 text-xs font-semibold text-violet-800">{{ actividad.codigo }}</span>
          <span class="rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">
            <i :class="['mr-1 text-[10px]', discreta ? 'pi pi-calendar' : 'pi pi-arrows-h']" />{{ discreta ? 'Discreta · por sesiones' : 'Continua' }}
          </span>
        </p>
        <h4 class="mt-1 text-sm font-medium text-slate-800">
          {{ actividad.nombre }}
        </h4>
        <p
          v-if="!actividad.responsableId"
          class="mt-1 text-xs font-medium text-amber-700"
        >
          Sin responsable: nadie podrá reportar avances de esta actividad.
        </p>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <Button
          :label="puedeRegistrarAvance ? 'Adjuntar evidencia' : 'Ver evidencias'"
          :icon="puedeRegistrarAvance ? 'pi pi-paperclip' : 'pi pi-folder-open'"
          size="small"
          severity="secondary"
          outlined
          :title="puedeRegistrarAvance
            ? 'Reporta % con evidencia (si no hay tareas) o adjunta respaldo'
            : 'Ver evidencias de la actividad'"
          data-test="ver-avances"
          @click="emit('avances')"
        />
        <!-- SGP-116 -->
        <Button
          icon="pi pi-history"
          size="small"
          severity="secondary"
          text
          rounded
          aria-label="Historial de la actividad"
          title="Historial"
          data-test="ver-historial-actividad"
          @click="emit('historial')"
        />
        <template v-if="puedePlanificar">
          <Button
            icon="pi pi-pencil"
            size="small"
            severity="secondary"
            text
            rounded
            aria-label="Editar actividad"
            data-test="editar-actividad"
            @click="emit('editar')"
          />
          <Button
            icon="pi pi-trash"
            size="small"
            severity="danger"
            text
            rounded
            aria-label="Eliminar actividad"
            data-test="eliminar-actividad"
            @click="emit('eliminar')"
          />
        </template>
        <Tag
          :value="estado.label"
          :icon="estado.icono"
          :class="estado.clases"
          rounded
          data-test="estado-actividad"
        />
      </div>
    </header>

    <dl class="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-500">
      <div>
        <dt class="inline">
          Cronograma:
        </dt>
        <dd class="inline text-slate-700">
          {{ formatoFecha(actividad.fechaInicio) }} – {{ formatoFecha(actividad.fechaFin) }}
        </dd>
      </div>
      <div v-if="nombreResponsable">
        <dt class="inline">
          Responsable:
        </dt>
        <dd class="inline text-slate-700">
          {{ nombreResponsable }}
        </dd>
      </div>
      <div v-if="meta">
        <dt class="inline">
          Meta:
        </dt>
        <dd class="inline text-slate-700">
          {{ meta }}
        </dd>
      </div>
      <div
        v-if="actividad.fechaRealFin"
        data-test="fecha-cierre"
      >
        <dt class="inline">
          Completada el
        </dt>
        <dd class="inline font-medium text-green-700">
          {{ formatoFecha(actividad.fechaRealFin) }}
        </dd>
      </div>
      <div
        v-else-if="actividad.fechaRealInicio"
        data-test="fecha-inicio-real"
      >
        <dt class="inline">
          Empezó el
        </dt>
        <dd class="inline text-slate-700">
          {{ formatoFecha(actividad.fechaRealInicio) }}
        </dd>
      </div>
    </dl>

    <div class="mt-3 flex items-center gap-3">
      <BarraAvance
        :pct="actividad.cumplimientoPct"
        :tono="tono"
        :etiqueta="`Avance de ${actividad.codigo}`"
      />
      <span
        class="w-10 shrink-0 text-right text-xs font-medium tabular-nums text-slate-600"
        data-test="avance-actividad"
      >{{ Math.round(actividad.cumplimientoPct) }}%</span>
    </div>

    <!-- Actividad discreta: sesiones -->
    <div
      v-if="discreta"
      class="mt-3"
    >
      <p class="mb-1.5 text-xs font-medium text-slate-600">
        Sesiones ({{ realizadas }} de {{ actividad.sesiones.length }} realizadas)
      </p>
      <p
        v-if="actividad.sesiones.length === 0"
        class="rounded-md bg-amber-50 p-2 text-xs text-amber-800"
      >
        Todavía no hay fechas programadas; el avance quedará en 0 % hasta agregarlas.
      </p>
      <ul class="flex flex-wrap gap-1.5">
        <li
          v-for="s in actividad.sesiones"
          :key="s.id"
        >
          <button
            type="button"
            :disabled="!puedeOperar || trabajando"
            :class="[
              'inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs ring-1 ring-inset transition-colors',
              s.realizada
                ? 'bg-green-50 text-green-700 ring-green-600/20'
                : s.fecha < hoy
                  ? 'bg-amber-50 text-amber-700 ring-amber-600/30'
                  : 'bg-white text-slate-600 ring-slate-300',
              puedeOperar ? 'cursor-pointer hover:brightness-95' : 'cursor-default',
            ]"
            :aria-pressed="s.realizada"
            :title="puedeOperar ? (s.realizada ? 'Marcar como no realizada' : 'Marcar como realizada') : undefined"
            data-test="sesion"
            @click="alternarSesion(s.id, s.realizada)"
          >
            <i :class="s.realizada ? 'pi pi-check-circle' : 'pi pi-circle'" />
            {{ formatoFechaCorta(s.fecha) }}
          </button>
        </li>
      </ul>
      <div
        v-if="puedePlanificar"
        class="mt-2 flex flex-wrap items-end gap-2"
        data-test="agregar-sesiones"
      >
        <div class="min-w-[12rem] flex-1">
          <label
            class="mb-1 block text-xs text-slate-500"
            :for="`ses-nuevas-${actividad.id}`"
          >Agregar sesiones (AAAA-MM-DD)</label>
          <InputText
            :id="`ses-nuevas-${actividad.id}`"
            v-model="nuevasSesiones"
            placeholder="2026-10-15"
            class="w-full font-mono text-xs"
            :disabled="trabajando"
          />
        </div>
        <Button
          label="Agregar"
          icon="pi pi-calendar-plus"
          size="small"
          severity="secondary"
          outlined
          :disabled="trabajando || !nuevasSesiones.trim()"
          data-test="guardar-sesiones"
          @click="guardarSesiones"
        />
      </div>
    </div>

    <!-- Actividad continua: el técnico indica su avance -->
    <div
      v-else-if="puedeOperar && actividad.estado !== 'COMPLETADA'"
      class="mt-3 flex flex-wrap items-end gap-2"
    >
      <Button
        v-if="actividad.estado === 'PENDIENTE' || (actividad.estado === 'RETRASADA' && actividad.cumplimientoPct === 0)"
        label="Iniciar"
        icon="pi pi-play"
        size="small"
        severity="secondary"
        outlined
        :disabled="trabajando"
        data-test="iniciar"
        @click="cambiarEstado('EN_CURSO')"
      />
      <p
        class="mr-auto text-xs text-slate-500"
        data-test="ayuda-avance"
      >
        <template v-if="actividad.tareas.length">
          El % sale de completar tareas (peso {{ Math.round(actividad.peso) }} % del resultado).
        </template>
        <template v-else>
          Sin tareas: usa «Adjuntar evidencia» para reportar el % (revisión del supervisor/admin). Peso {{ Math.round(actividad.peso) }} % del resultado.
        </template>
      </p>
    </div>

    <!-- Tareas -->
    <div
      v-if="actividad.tareas.length || puedeOperar"
      class="mt-4 border-t border-slate-100 pt-3"
    >
      <p class="mb-1.5 text-xs font-medium text-slate-600">
        Tareas
      </p>
      <ul class="space-y-1">
        <li
          v-for="t in actividad.tareas"
          :key="t.id"
          class="flex flex-wrap items-center gap-2 text-sm"
        >
          <button
            type="button"
            :disabled="!puedeMarcarTarea(t) || trabajando"
            :class="['text-base', t.estado === 'COMPLETADA' ? 'text-green-600' : 'text-slate-400', puedeMarcarTarea(t) ? 'hover:text-violet-700' : '']"
            :aria-label="t.estado === 'COMPLETADA' ? `Reabrir ${t.nombre}` : `Completar ${t.nombre}`"
            :aria-pressed="t.estado === 'COMPLETADA'"
            data-test="tarea-toggle"
            @click="alternarTarea(t)"
          >
            <i :class="t.estado === 'COMPLETADA' ? 'pi pi-check-square' : 'pi pi-stop'" />
          </button>
          <span :class="t.estado === 'COMPLETADA' ? 'text-slate-400 line-through' : 'text-slate-700'">{{ t.nombre }}</span>
          <span class="text-xs tabular-nums text-slate-400">{{ Math.round(t.peso) }}%</span>
          <span
            class="text-xs text-slate-500"
            data-test="tarea-estado"
          >{{ estadosTarea[t.estado] }}</span>
          <span
            class="text-xs text-slate-500"
            data-test="tarea-responsable"
          >{{ t.responsableId ? nombres.get(t.responsableId) ?? 'Técnico fuera del equipo activo' : 'Sin asignar' }}</span>
          <span
            v-if="t.cerradoAt"
            class="text-xs text-green-700"
          >Cerrada el {{ formatoFecha(t.cerradoAt.slice(0, 10)) }}</span>
          <Button
            v-if="puedePlanificarTareas"
            label="Editar"
            size="small"
            severity="secondary"
            text
            :disabled="trabajando"
            data-test="editar-tarea"
            @click="abrirTarea(t)"
          />
          <Button
            v-if="puedePlanificarTareas"
            icon="pi pi-trash"
            size="small"
            severity="danger"
            text
            rounded
            :disabled="trabajando"
            :aria-label="`Eliminar ${t.nombre}`"
            data-test="eliminar-tarea"
            @click="pedirEliminarTarea(t)"
          />
          <span
            v-if="t.fechaLimite"
            :class="['ml-auto shrink-0 text-xs', tareaVencida(t) ? 'font-medium text-red-600' : 'text-slate-400']"
          >
            {{ tareaVencida(t) ? 'Venció el ' : 'Hasta el ' }}{{ formatoFecha(t.fechaLimite) }}
          </span>
        </li>
      </ul>
      <Button
        v-if="puedePlanificarTareas"
        label="Nueva tarea"
        icon="pi pi-plus"
        class="mt-2"
        size="small"
        severity="secondary"
        :disabled="trabajando"
        data-test="nueva-tarea"
        @click="abrirTarea()"
      />
      <TareaDialog
        v-model:visible="dialogoTarea"
        :proyecto-id="proyectoId"
        :actividad-id="actividad.id"
        :fecha-fin-actividad="actividad.fechaFin"
        :equipo="equipo"
        :tarea="tareaSeleccionada"
        @guardado="emit('cambio')"
      />
    </div>
  </article>
</template>