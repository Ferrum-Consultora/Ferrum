<script setup lang="ts">
import Button from 'primevue/button';
import Dialog from 'primevue/dialog';
import InputNumber from 'primevue/inputnumber';
import InputText from 'primevue/inputtext';
import Message from 'primevue/message';
import Tag from 'primevue/tag';
import Textarea from 'primevue/textarea';
import { useConfirm } from 'primevue/useconfirm';
import { useToast } from 'primevue/usetoast';
import { computed, reactive, ref, watch } from 'vue';
import {
  MAX_ARCHIVO_MB,
  crearAvance,
  editarAvance,
  eliminarAvance,
  eliminarEvidencia,
  enviarAvance,
  evidenciasValidas,
  EXTENSIONES_ADMITIDAS,
  listarAvances,
  motivoArchivoInvalido,
  subirEvidencia,
  subirVersion,
  type Avance,
  type EstadoAvance,
  type Evidencia,
} from '@/api/avances';
import AccionesRevision from '@/components/revision/AccionesRevision.vue';
import ListaEvidencias from './ListaEvidencias.vue';
import { mensajeDeError } from '@/utils/errores';
import { formatoFecha, formatoNumero } from '@/utils/formato';

/**
 * SGP-82: avances de un indicador o de una actividad.
 * El técnico responsable registra el avance (queda en borrador), adjunta sus evidencias y lo envía a revisión.
 * El Administrador y el Supervisor ven los avances ya enviados, con sus evidencias.
 * SGP-96: el Administrador también los aprueba u observa desde aquí.
 */
export interface ObjetivoAvance {
  tipo: 'IOV' | 'ACTIVIDAD';
  id: string;
  codigo: string;
  nombre: string;
  /** Unidad del indicador (beneficiarios, %…). Las actividades no la necesitan. */
  unidad?: string | null;
}

const props = defineProps<{
  proyectoId: string;
  objetivo: ObjetivoAvance | null;
  /** Técnico responsable, con el proyecto abierto: puede registrar y enviar. */
  puedeRegistrar: boolean;
  /** Inicio del proyecto: la fecha de corte no puede ser anterior. */
  inicioProyecto: string;
  /** Administrador, con el proyecto abierto: aprueba u observa los avances enviados. */
  puedeRevisar?: boolean;
}>();
const visible = defineModel<boolean>('visible', { required: true });
const emit = defineEmits<{ revisado: [avance: Avance] }>();

const toast = useToast();
const confirm = useConfirm();

const avances = ref<Avance[]>([]);
const cargando = ref(false);
const errorCarga = ref<string | null>(null);
const trabajando = ref<string | null>(null);
const subiendo = ref<string | null>(null);
const versionando = ref<string | null>(null);

const hoy = (() => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
})();
const esIndicador = computed(() => props.objetivo?.tipo === 'IOV');
/** Actividad CONTINUA sin valor libre en UI antigua: ahora el valor es el % respaldado. */
const esActividad = computed(() => props.objetivo?.tipo === 'ACTIVIDAD');

const form = reactive({ valor: null as number | null, fechaCorte: hoy, descripcion: '' });
const enviado = ref(false);
const errorServidor = ref<string | null>(null);
const guardando = ref(false);
/** Si hay id, el formulario superior edita ese borrador/observado en lugar de crear. */
const editandoId = ref<string | null>(null);
/** Wizard guiado al registrar: 1 datos → 2 evidencia → 3 enviar. */
const pasoWizard = ref<1 | 2 | 3>(1);
const wizardAvanceId = ref<string | null>(null);

const PASOS_WIZARD = [
  { n: 1 as const, label: 'Datos' },
  { n: 2 as const, label: 'Evidencia' },
  { n: 3 as const, label: 'Enviar' },
];

const ESTADOS: Record<EstadoAvance, { label: string; clases: string; icono: string }> = {
  BORRADOR: { label: 'Borrador', icono: 'pi pi-pencil', clases: 'bg-slate-100 text-slate-600 ring-1 ring-inset ring-slate-500/20' },
  ENVIADO: { label: 'En revisión', icono: 'pi pi-send', clases: 'bg-sky-50 text-sky-700 ring-1 ring-inset ring-sky-600/20' },
  APROBADO: { label: 'Aprobado', icono: 'pi pi-check', clases: 'bg-green-50 text-green-700 ring-1 ring-inset ring-green-600/20' },
  OBSERVADO: { label: 'Observado', icono: 'pi pi-exclamation-circle', clases: 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/30' },
  ANULADO: { label: 'Anulado', icono: 'pi pi-ban', clases: 'bg-red-50 text-red-700 ring-1 ring-inset ring-red-600/20' },
};

const errores = computed(() => {
  const e: Partial<Record<'valor' | 'fecha', string>> = {};
  if (esIndicador.value && form.valor === null) e.valor = 'Indica cuánto se alcanzó en este periodo.';
  if (esActividad.value && form.valor === null) e.valor = 'Indica el % de avance de trabajo que respalda la evidencia.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(form.fechaCorte)) e.fecha = 'Indica hasta qué día se mide el avance.';
  else if (form.fechaCorte > hoy) e.fecha = 'La fecha de corte no puede ser posterior a hoy.';
  else if (form.fechaCorte < props.inicioProyecto) e.fecha = `No puede ser anterior al inicio del proyecto (${formatoFecha(props.inicioProyecto)}).`;
  return e;
});

const editable = (a: Avance) => props.puedeRegistrar && (a.estado === 'BORRADOR' || a.estado === 'OBSERVADO');

async function cargar() {
  if (!props.objetivo) return;
  cargando.value = true;
  errorCarga.value = null;
  try {
    const filtro = props.objetivo.tipo === 'IOV' ? { iovId: props.objetivo.id } : { actividadId: props.objetivo.id };
    avances.value = await listarAvances(props.proyectoId, filtro);
  } catch (e) {
    errorCarga.value = mensajeDeError(e, 'No se pudieron cargar los avances.');
  } finally {
    cargando.value = false;
  }
}

function reiniciarWizard() {
  pasoWizard.value = 1;
  wizardAvanceId.value = null;
}

watch(visible, (abierto) => {
  if (!abierto) return;
  Object.assign(form, { valor: null, fechaCorte: hoy, descripcion: '' });
  editandoId.value = null;
  reiniciarWizard();
  enviado.value = false;
  errorServidor.value = null;
  avances.value = [];
  cargar();
});

function comenzarEdicion(a: Avance) {
  editandoId.value = a.id;
  reiniciarWizard();
  form.valor = a.valorReportado;
  form.fechaCorte = a.fechaCorte.slice(0, 10);
  form.descripcion = a.descripcion ?? '';
  enviado.value = false;
  errorServidor.value = null;
}

function cancelarEdicion() {
  editandoId.value = null;
  Object.assign(form, { valor: null, fechaCorte: hoy, descripcion: '' });
  enviado.value = false;
  errorServidor.value = null;
}

async function registrar() {
  enviado.value = true;
  errorServidor.value = null;
  if (Object.keys(errores.value).length || !props.objetivo) return;
  guardando.value = true;
  try {
    if (editandoId.value) {
      const actualizado = await editarAvance(props.proyectoId, editandoId.value, {
        ...(esIndicador.value && form.valor !== null ? { valorReportado: form.valor } : {}),
        fechaCorte: form.fechaCorte,
        descripcion: form.descripcion.trim() || undefined,
      });
      actualizar(actualizado);
      cancelarEdicion();
      toast.add({ severity: 'success', summary: 'Avance actualizado', life: 4000 });
    } else {
      const nuevo = await crearAvance(props.proyectoId, {
        ...(esIndicador.value
          ? { iovId: props.objetivo.id, valorReportado: form.valor! }
          : { actividadId: props.objetivo.id, valorReportado: form.valor! }),
        fechaCorte: form.fechaCorte,
        ...(form.descripcion.trim() ? { descripcion: form.descripcion.trim() } : {}),
      });
      avances.value = [nuevo, ...avances.value];
      Object.assign(form, { valor: null, fechaCorte: hoy, descripcion: '' });
      enviado.value = false;
      wizardAvanceId.value = nuevo.id;
      pasoWizard.value = 2;
      toast.add({ severity: 'success', summary: 'Paso 1 listo', detail: 'Ahora adjunta al menos una evidencia.', life: 5000 });
    }
  } catch (e) {
    errorServidor.value = mensajeDeError(e, 'No se pudo guardar el avance.');
  } finally {
    guardando.value = false;
  }
}

/** Reemplaza un avance de la lista por su versión actualizada. */
function actualizar(a: Avance) {
  avances.value = avances.value.map((x) => (x.id === a.id ? a : x));
}

async function adjuntar(a: Avance, evento: Event) {
  const input = evento.target as HTMLInputElement;
  const archivos = Array.from(input.files ?? []);
  input.value = '';
  for (const archivo of archivos) {
    const motivo = motivoArchivoInvalido(archivo);
    if (motivo) {
      toast.add({ severity: 'warn', summary: 'Archivo no admitido', detail: motivo, life: 7000 });
      continue;
    }
    subiendo.value = a.id;
    try {
      const evidencia = await subirEvidencia(props.proyectoId, a.id, archivo);
      const actual = avances.value.find((x) => x.id === a.id)!;
      actualizar({ ...actual, evidencias: [...actual.evidencias, evidencia] });
      if (wizardAvanceId.value === a.id && pasoWizard.value === 2) pasoWizard.value = 3;
    } catch (e) {
      toast.add({ severity: 'error', summary: `No se pudo subir "${archivo.name}"`, detail: mensajeDeError(e), life: 7000 });
    } finally {
      subiendo.value = null;
    }
  }
}

/** SGP-136: sube la versión corregida; la anterior queda en el historial como reemplazada. */
async function nuevaVersion(a: Avance, evidenciaId: string, archivo: File) {
  const motivo = motivoArchivoInvalido(archivo);
  if (motivo) {
    toast.add({ severity: 'warn', summary: 'Archivo no admitido', detail: motivo, life: 7000 });
    return;
  }
  versionando.value = evidenciaId;
  try {
    const nueva = await subirVersion(props.proyectoId, a.id, evidenciaId, archivo);
    const actual = avances.value.find((x) => x.id === a.id)!;
    actualizar({
      ...actual,
      evidencias: [...actual.evidencias.map((e) => (e.id === evidenciaId ? { ...e, vigente: false } : e)), nueva],
    });
    toast.add({ severity: 'success', summary: `Versión ${nueva.version} subida`, detail: 'La anterior queda en el historial.', life: 4000 });
  } catch (e) {
    toast.add({ severity: 'error', summary: `No se pudo subir "${archivo.name}"`, detail: mensajeDeError(e), life: 7000 });
  } finally {
    versionando.value = null;
  }
}

/** SGP-135: la evidencia anulada se reemplaza en la lista por su versión con la anulación. */
function evidenciaAnulada(a: Avance, ev: Evidencia) {
  const actual = avances.value.find((x) => x.id === a.id)!;
  actualizar({ ...actual, evidencias: actual.evidencias.map((e) => (e.id === ev.id ? ev : e)) });
}

async function quitarEvidencia(a: Avance, evidenciaId: string) {
  trabajando.value = evidenciaId;
  try {
    await eliminarEvidencia(props.proyectoId, a.id, evidenciaId);
    actualizar({ ...a, evidencias: a.evidencias.filter((e) => e.id !== evidenciaId) });
  } catch (e) {
    toast.add({ severity: 'error', summary: 'No se pudo quitar la evidencia', detail: mensajeDeError(e), life: 6000 });
  } finally {
    trabajando.value = null;
  }
}

async function enviarARevision(a: Avance) {
  trabajando.value = a.id;
  try {
    actualizar(await enviarAvance(props.proyectoId, a.id));
    if (wizardAvanceId.value === a.id) reiniciarWizard();
    toast.add({
      severity: 'success',
      summary: 'Avance enviado a revisión',
      detail: 'Sigue visible aquí como «En revisión» y también en el Historial, hasta que lo aprueben u observen.',
      life: 7000,
    });
  } catch (e) {
    toast.add({ severity: 'error', summary: 'No se pudo enviar', detail: mensajeDeError(e), life: 7000 });
  } finally {
    trabajando.value = null;
  }
}

function pedirEliminar(a: Avance) {
  confirm.require({
    header: 'Eliminar borrador',
    message: '¿Eliminar este avance en borrador y sus evidencias? No se puede deshacer.',
    icon: 'pi pi-exclamation-triangle',
    rejectLabel: 'Cancelar',
    acceptLabel: 'Eliminar',
    acceptProps: { severity: 'danger' },
    accept: async () => {
      try {
        await eliminarAvance(props.proyectoId, a.id);
        avances.value = avances.value.filter((x) => x.id !== a.id);
      } catch (e) {
        toast.add({ severity: 'error', summary: 'No se pudo eliminar', detail: mensajeDeError(e), life: 6000 });
      }
    },
  });
}

/** SGP-96: el avance revisado se actualiza en la lista y el marco lógico recalcula sus %. */
function revisado(a: Avance) {
  actualizar(a);
  emit('revisado', a);
}

const revisionTexto = (a: Avance) =>
  a.revisadoPor && a.revisadoAt && (a.estado === 'APROBADO' || a.estado === 'OBSERVADO')
    ? `${a.estado === 'APROBADO' ? 'Aprobado' : 'Observado'} por ${a.revisadoPor.nombre} el ${formatoFecha(a.revisadoAt)}`
    : null;

const valorTexto = (a: Avance) =>
  a.valorReportado === null ? null : `${formatoNumero(a.valorReportado)} ${a.objetivo.unidad ?? ''}`.trim();
</script>

<template>
  <Dialog
    v-model:visible="visible"
    modal
    :header="objetivo ? `Avances de ${objetivo.codigo}` : 'Avances'"
    class="w-full max-w-2xl"
    :breakpoints="{ '640px': '100vw' }"
    :pt="{ content: { class: 'pb-5' } }"
  >
    <p
      v-if="objetivo"
      class="-mt-1 mb-2 line-clamp-2 text-sm text-slate-500"
    >
      {{ objetivo.nombre }}
    </p>
    <p
      v-if="objetivo?.tipo === 'ACTIVIDAD'"
      class="mb-4 rounded-md bg-slate-50 px-3 py-2 text-xs text-slate-600"
      data-test="nota-evidencia-actividad"
    >
      El % de trabajo de la actividad solo cambia con evidencia <strong>aprobada</strong> (o al completar tareas ponderadas).
      El cumplimiento formal de cuotas sigue saliendo solo de los indicadores.
    </p>

    <!-- Wizard: Datos → Evidencia → Enviar -->
    <ol
      v-if="puedeRegistrar && !editandoId"
      class="mb-4 flex gap-1"
      data-test="wizard-pasos"
      aria-label="Pasos para reportar con evidencia"
    >
      <li
        v-for="p in PASOS_WIZARD"
        :key="p.n"
        :class="[
          'flex flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium',
          pasoWizard === p.n ? 'bg-violet-600 text-white' : pasoWizard > p.n ? 'bg-violet-100 text-violet-800' : 'bg-slate-100 text-slate-500',
        ]"
        :aria-current="pasoWizard === p.n ? 'step' : undefined"
      >
        <span class="tabular-nums">{{ p.n }}</span>
        <span>{{ p.label }}</span>
      </li>
    </ol>
    <p
      v-if="puedeRegistrar && !editandoId && pasoWizard === 2"
      class="mb-3 rounded-md bg-sky-50 px-3 py-2 text-sm text-sky-800"
      data-test="wizard-ayuda"
    >
      Paso 2: adjunta al menos un archivo al borrador destacado abajo.
    </p>
    <p
      v-else-if="puedeRegistrar && !editandoId && pasoWizard === 3"
      class="mb-3 rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800"
      data-test="wizard-ayuda"
    >
      Paso 3: revisa y pulsa «Enviar a revisión».
    </p>

    <!-- Registrar un avance nuevo -->
    <form
      v-if="puedeRegistrar && (editandoId || pasoWizard === 1)"
      class="mb-5 rounded-lg border border-violet-200 bg-violet-50/40 p-4"
      novalidate
      data-test="form-avance"
      @submit.prevent="registrar"
    >
      <h3 class="mb-3 text-sm font-semibold text-slate-700">
        {{ editandoId ? 'Editar avance' : 'Paso 1 · Datos del avance' }}
      </h3>
      <Message
        v-if="errorServidor"
        severity="error"
        size="small"
        class="mb-3"
        data-test="error-servidor"
      >
        {{ errorServidor }}
      </Message>
      <div class="grid gap-3 sm:grid-cols-2">
        <div
          v-if="esIndicador || esActividad"
          class="flex flex-col gap-1.5"
        >
          <label
            for="av-valor"
            class="text-sm font-medium text-slate-700"
          >{{ esActividad ? '% de avance de trabajo' : 'Valor alcanzado' }}</label>
          <InputNumber
            v-model="form.valor"
            input-id="av-valor"
            :min="0"
            :max="esActividad ? 100 : undefined"
            :max-fraction-digits="2"
            :suffix="esActividad ? ' %' : (objetivo?.unidad ? ` ${objetivo.unidad}` : undefined)"
            :placeholder="esActividad ? 'Ej.: 40' : 'Ej.: 40'"
            :invalid="enviado && !!errores.valor"
            :disabled="guardando"
            fluid
            data-test="valor"
          />
          <small
            v-if="enviado && errores.valor"
            class="text-xs text-red-600"
          >{{ errores.valor }}</small>
        </div>
        <div class="flex flex-col gap-1.5">
          <label
            for="av-fecha"
            class="text-sm font-medium text-slate-700"
          >Fecha de corte</label>
          <InputText
            id="av-fecha"
            v-model="form.fechaCorte"
            type="date"
            :min="inicioProyecto"
            :max="hoy"
            :invalid="enviado && !!errores.fecha"
            :disabled="guardando"
            fluid
            data-test="fecha-corte"
          />
          <small
            v-if="enviado && errores.fecha"
            class="text-xs text-red-600"
          >{{ errores.fecha }}</small>
        </div>
        <div class="flex flex-col gap-1.5 sm:col-span-2">
          <label
            for="av-desc"
            class="text-sm font-medium text-slate-700"
          >Qué se hizo (opcional)</label>
          <Textarea
            id="av-desc"
            v-model="form.descripcion"
            rows="2"
            auto-resize
            maxlength="2000"
            placeholder="Huertos instalados en la zona alta…"
            :disabled="guardando"
            fluid
          />
        </div>
      </div>
      <div class="mt-3 flex flex-wrap items-center justify-between gap-2">
        <p class="text-xs text-slate-500">
          {{ editandoId ? 'Guarda los cambios del avance seleccionado.' : 'Se guarda como borrador. Después adjunta la evidencia y envíalo.' }}
        </p>
        <div class="flex gap-2">
          <Button
            v-if="editandoId"
            type="button"
            label="Cancelar"
            severity="secondary"
            text
            size="small"
            :disabled="guardando"
            @click="cancelarEdicion"
          />
          <Button
            type="submit"
            :label="editandoId ? 'Guardar cambios' : 'Guardar borrador'"
            icon="pi pi-save"
            size="small"
            :loading="guardando"
            data-test="guardar-borrador"
          />
        </div>
      </div>
    </form>

    <!-- Avances registrados -->
    <h3 class="mb-2 text-sm font-semibold text-slate-700">
      {{ puedeRegistrar ? 'Mis avances (incluye los en revisión)' : 'Avances enviados' }}
    </h3>
    <p
      v-if="puedeRegistrar && avances.some((a) => a.estado === 'ENVIADO')"
      class="mb-3 rounded-md bg-sky-50 px-3 py-2 text-xs text-sky-900 ring-1 ring-inset ring-sky-200"
      data-test="aviso-en-revision"
    >
      Tienes avances <strong>en revisión</strong>: esperan al supervisor o administrador. No desaparecen; también los ves en el Historial.
    </p>
    <p
      v-if="cargando"
      class="py-4 text-center text-sm text-slate-400"
      aria-busy="true"
    >
      Cargando…
    </p>
    <Message
      v-else-if="errorCarga"
      severity="error"
      size="small"
    >
      {{ errorCarga }}
    </Message>
    <p
      v-else-if="avances.length === 0"
      class="rounded-lg bg-slate-50 p-4 text-center text-sm text-slate-500"
      data-test="sin-avances"
    >
      {{ puedeRegistrar ? 'Todavía no registraste avances aquí.' : 'Todavía no hay avances enviados.' }}
    </p>

    <ul
      v-else
      class="space-y-3"
    >
      <li
        v-for="a in avances"
        :key="a.id"
        :class="[
          'rounded-lg border p-4',
          wizardAvanceId === a.id ? 'border-violet-400 ring-2 ring-violet-200' : 'border-slate-200',
        ]"
        data-test="avance"
      >
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p
              v-if="valorTexto(a)"
              class="text-lg font-semibold tabular-nums text-slate-800"
              data-test="avance-valor"
            >
              {{ valorTexto(a) }}
            </p>
            <p class="text-xs text-slate-500">
              Al {{ formatoFecha(a.fechaCorte) }}<template v-if="!puedeRegistrar">
                · {{ a.autor.nombre }}
              </template>
            </p>
          </div>
          <Tag
            :value="ESTADOS[a.estado].label"
            :icon="ESTADOS[a.estado].icono"
            :class="ESTADOS[a.estado].clases"
            rounded
            data-test="avance-estado"
          />
        </div>
        <p
          v-if="a.descripcion"
          class="mt-2 whitespace-pre-line text-sm text-slate-700"
        >
          {{ a.descripcion }}
        </p>
        <p
          v-if="a.estado === 'ENVIADO' && puedeRegistrar"
          class="mt-2 rounded-md bg-sky-50 px-3 py-2 text-sm text-sky-900"
          data-test="avance-espera"
        >
          <i class="pi pi-clock mr-1 text-xs" />En espera de revisión. No se puede editar hasta que lo observen o aprueben.
        </p>
        <p
          v-if="a.estado === 'OBSERVADO' && a.observacion"
          class="mt-2 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800"
        >
          <span class="font-medium">Observación:</span> {{ a.observacion }}
        </p>
        <p
          v-if="revisionTexto(a)"
          class="mt-1.5 text-xs text-slate-500"
          data-test="avance-revision"
        >
          {{ revisionTexto(a) }}
        </p>

        <!-- Evidencias -->
        <div class="mt-3">
          <div class="mb-1.5 flex flex-wrap items-center justify-between gap-2">
            <p class="text-xs font-medium text-slate-600">
              Evidencias ({{ a.evidencias.filter((e) => e.vigente).length }})
            </p>
            <!-- RN-08 (SGP-134): lo enviado no se toca -->
            <span
              v-if="a.estado !== 'BORRADOR' && a.evidencias.length"
              class="inline-flex items-center gap-1 text-xs text-slate-500"
              title="Las evidencias de un avance enviado no se pueden quitar ni modificar."
              data-test="evidencias-bloqueadas"
            >
              <i
                class="pi pi-lock text-[10px]"
                aria-hidden="true"
              />Enviadas: no se pueden quitar ni modificar
            </span>
          </div>
          <ListaEvidencias
            :proyecto-id="proyectoId"
            :avance-id="a.id"
            :evidencias="a.evidencias"
            :puede-quitar="puedeRegistrar && a.estado === 'BORRADOR'"
            :quitando-id="trabajando"
            :puede-anular="puedeRevisar && a.estado !== 'BORRADOR'"
            :puede-versionar="puedeRegistrar && a.estado === 'OBSERVADO'"
            :versionando-id="versionando"
            @quitar="(id) => quitarEvidencia(a, id)"
            @anulada="(ev) => evidenciaAnulada(a, ev)"
            @nueva-version="(id, archivo) => nuevaVersion(a, id, archivo)"
          />
          <p
            v-if="puedeRegistrar && a.estado === 'OBSERVADO' && a.evidencias.length"
            class="mt-1.5 text-xs text-slate-500"
            data-test="ayuda-version"
          >
            Para corregir una evidencia, sube una nueva versión: la anterior queda en el historial.
          </p>

          <label
            v-if="editable(a)"
            :class="[
              'mt-2 flex cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed px-3 py-3 text-sm transition-colors',
              subiendo === a.id ? 'border-violet-300 bg-violet-50 text-violet-700' : 'border-slate-300 text-slate-600 hover:border-violet-400 hover:bg-violet-50/50',
            ]"
            data-test="adjuntar"
          >
            <i :class="subiendo === a.id ? 'pi pi-spin pi-spinner' : 'pi pi-paperclip'" />
            {{
              subiendo === a.id
                ? 'Subiendo…'
                : a.estado === 'OBSERVADO'
                  ? `Adjuntar otra evidencia (PDF, JPG, PNG o WEBP, hasta ${MAX_ARCHIVO_MB} MB)`
                  : `Adjuntar evidencia (PDF, JPG, PNG o WEBP, hasta ${MAX_ARCHIVO_MB} MB)`
            }}
            <input
              type="file"
              class="sr-only"
              multiple
              :accept="EXTENSIONES_ADMITIDAS"
              :disabled="subiendo === a.id"
              data-test="input-archivo"
              @change="adjuntar(a, $event)"
            >
          </label>
        </div>

        <!-- Revisión del Administrador (SGP-96) -->
        <AccionesRevision
          v-if="puedeRevisar && a.estado === 'ENVIADO'"
          class="mt-3 border-t border-slate-100 pt-3"
          :proyecto-id="proyectoId"
          :avance-id="a.id"
          :puede-aprobar="evidenciasValidas(a).length > 0"
          @revisado="revisado"
        />

        <!-- Acciones -->
        <div
          v-if="editable(a)"
          class="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-3"
        >
          <span
            v-if="evidenciasValidas(a).length === 0"
            class="mr-auto text-xs text-amber-700"
            data-test="falta-evidencia"
          >
            {{ a.evidencias.length ? 'Sus evidencias están anuladas: adjunta una válida para reenviarlo.' : 'Adjunta al menos una evidencia para poder enviarlo.' }}
          </span>
          <Button
            v-if="a.estado === 'BORRADOR' || a.estado === 'OBSERVADO'"
            label="Editar datos"
            icon="pi pi-pencil"
            severity="secondary"
            text
            size="small"
            data-test="editar-avance"
            @click="comenzarEdicion(a)"
          />
          <Button
            v-if="a.estado === 'BORRADOR'"
            label="Eliminar"
            icon="pi pi-trash"
            severity="danger"
            text
            size="small"
            data-test="eliminar-avance"
            @click="pedirEliminar(a)"
          />
          <Button
            :label="a.estado === 'OBSERVADO' ? 'Reenviar a revisión' : 'Enviar a revisión'"
            icon="pi pi-send"
            size="small"
            :disabled="evidenciasValidas(a).length === 0"
            :loading="trabajando === a.id"
            data-test="enviar-avance"
            @click="enviarARevision(a)"
          />
        </div>
      </li>
    </ul>
  </Dialog>
</template>