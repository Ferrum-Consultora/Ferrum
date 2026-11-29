<script setup lang="ts">
import Button from 'primevue/button';
import Message from 'primevue/message';
import SelectButton from 'primevue/selectbutton';
import Skeleton from 'primevue/skeleton';
import { useToast } from 'primevue/usetoast';
import { onMounted, ref, watch } from 'vue';
import {
  EVENTOS,
  listarNotificaciones,
  procesarNotificaciones,
  reintentarNotificacion,
  type ColaNotificaciones,
  type EstadoNotificacion,
} from '@/api/notificaciones';
import { mensajeDeError } from '@/utils/errores';

/**
 * SGP-85: correos automáticos. El Administrador ve qué se envió, qué espera reintento porque el servidor de
 * correo falló (CP-35) y qué quedó fallido, y puede reintentarlo.
 */
const toast = useToast();
const datos = ref<ColaNotificaciones | null>(null);
const filtro = ref<EstadoNotificacion | 'TODOS'>('TODOS');
const cargando = ref(true);
const error = ref<string | null>(null);
const enviando = ref(false);
const reintentando = ref<string | null>(null);

const FILTROS = [
  { label: 'Todos', value: 'TODOS' },
  { label: 'Pendientes', value: 'PENDIENTE' },
  { label: 'Enviados', value: 'ENVIADA' },
  { label: 'Fallidos', value: 'FALLIDA' },
];
const ESTADOS: Record<EstadoNotificacion, { label: string; clases: string }> = {
  PENDIENTE: { label: 'Pendiente', clases: 'bg-amber-50 text-amber-700' },
  ENVIADA: { label: 'Enviado', clases: 'bg-green-50 text-green-700' },
  FALLIDA: { label: 'Fallido', clases: 'bg-red-50 text-red-700' },
};

const fechaHora = (iso: string) =>
  new Intl.DateTimeFormat('es-BO', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'America/La_Paz' }).format(new Date(iso));

async function cargar() {
  cargando.value = true;
  error.value = null;
  try {
    datos.value = await listarNotificaciones(filtro.value === 'TODOS' ? null : filtro.value);
  } catch (e) {
    error.value = mensajeDeError(e, 'No se pudo cargar la cola de correos.');
  } finally {
    cargando.value = false;
  }
}
onMounted(cargar);
watch(filtro, cargar);

async function enviarAhora() {
  enviando.value = true;
  try {
    const r = await procesarNotificaciones();
    const total = r.enviadas + r.reintentaran + r.fallidas;
    toast.add(
      total
        ? { severity: r.reintentaran || r.fallidas ? 'warn' : 'success', summary: `${r.enviadas} enviados`, detail: r.reintentaran || r.fallidas ? `${r.reintentaran} se reintentarán y ${r.fallidas} fallaron. Revisa el servidor de correo.` : undefined, life: 6000 }
        : { severity: 'info', summary: 'No había correos por enviar', life: 4000 },
    );
    await cargar();
  } catch (e) {
    toast.add({ severity: 'error', summary: 'No se pudo procesar la cola', detail: mensajeDeError(e), life: 7000 });
  } finally {
    enviando.value = false;
  }
}

async function reintentar(id: string) {
  reintentando.value = id;
  try {
    await reintentarNotificacion(id);
    toast.add({ severity: 'success', summary: 'Correo puesto en cola de nuevo', life: 4000 });
    await cargar();
  } catch (e) {
    toast.add({ severity: 'error', summary: 'No se pudo reintentar', detail: mensajeDeError(e), life: 7000 });
  } finally {
    reintentando.value = null;
  }
}
</script>

<template>
  <div class="mx-auto max-w-5xl space-y-5">
    <section class="rounded-xl bg-white p-5 shadow-sm ring-1 ring-slate-900/5">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 class="font-semibold text-slate-800">
            Correos automáticos
          </h2>
          <p class="mt-0.5 max-w-xl text-sm text-slate-500">
            Se envían solos cuando un avance se envía, se observa o se aprueba, cuando se habilita un tramo y cuando una
            actividad se retrasa. Si el servidor de correo falla, se reintentan a los 1, 5, 15 y 60 minutos.
          </p>
        </div>
        <Button
          label="Enviar pendientes ahora"
          icon="pi pi-send"
          size="small"
          :loading="enviando"
          data-test="procesar"
          @click="enviarAhora"
        />
      </div>
      <dl
        v-if="datos"
        class="mt-4 grid gap-3 sm:grid-cols-3"
        data-test="resumen-correos"
      >
        <div
          v-for="(e, k) in ESTADOS"
          :key="k"
          class="rounded-lg bg-slate-50 p-3"
        >
          <dt class="text-xs text-slate-500">
            {{ e.label }}s
          </dt>
          <dd
            class="text-lg font-semibold tabular-nums text-slate-800"
            :data-test="`total-${k}`"
          >
            {{ datos.resumen[k] }}
          </dd>
        </div>
      </dl>
    </section>

    <SelectButton
      v-model="filtro"
      :options="FILTROS"
      option-label="label"
      option-value="value"
      :allow-empty="false"
      aria-label="Filtrar por estado"
      data-test="filtro"
    />

    <div
      v-if="cargando && !datos"
      aria-busy="true"
    >
      <Skeleton height="12rem" />
    </div>
    <Message
      v-else-if="error"
      severity="error"
    >
      {{ error }}
    </Message>
    <p
      v-else-if="datos && !datos.items.length"
      class="rounded-xl bg-white p-8 text-center text-sm text-slate-500 shadow-sm ring-1 ring-slate-900/5"
      data-test="sin-correos"
    >
      No hay correos {{ filtro !== 'TODOS' ? 'con ese estado' : 'todavía' }}.
    </p>
    <ul
      v-else-if="datos"
      class="divide-y divide-slate-100 rounded-xl bg-white shadow-sm ring-1 ring-slate-900/5"
    >
      <li
        v-for="n in datos.items"
        :key="n.id"
        class="flex flex-wrap items-start justify-between gap-3 px-5 py-3"
        data-test="correo"
      >
        <div class="min-w-0">
          <p class="text-sm font-medium text-slate-800">
            {{ EVENTOS[n.evento] }}
            <span class="font-normal text-slate-500">· {{ n.proyecto.codigo }}</span>
          </p>
          <p class="text-xs text-slate-500">
            Para {{ n.destinatario.nombre }} &lt;{{ n.destinatario.email }}&gt; · {{ fechaHora(n.createdAt) }}
          </p>
          <p
            v-if="n.estado === 'PENDIENTE' && n.intentos > 0"
            class="mt-1 text-xs text-amber-700"
            data-test="reintento"
          >
            Falló {{ n.intentos }} {{ n.intentos === 1 ? 'vez' : 'veces' }}; se reintenta a las {{ fechaHora(n.proximoIntento) }}.
          </p>
          <p
            v-if="n.ultimoError && n.estado !== 'ENVIADA'"
            class="mt-1 break-all text-xs text-red-600"
            data-test="error"
          >
            {{ n.ultimoError }}
          </p>
        </div>
        <div class="flex items-center gap-2">
          <span
            :class="['rounded-full px-2.5 py-0.5 text-xs font-medium', ESTADOS[n.estado].clases]"
            data-test="estado"
          >{{ ESTADOS[n.estado].label }}<template v-if="n.enviadaAt"> · {{ fechaHora(n.enviadaAt) }}</template></span>
          <Button
            v-if="n.estado === 'FALLIDA'"
            label="Reintentar"
            icon="pi pi-refresh"
            size="small"
            severity="secondary"
            outlined
            :loading="reintentando === n.id"
            data-test="reintentar"
            @click="reintentar(n.id)"
          />
        </div>
      </li>
    </ul>
  </div>
</template>