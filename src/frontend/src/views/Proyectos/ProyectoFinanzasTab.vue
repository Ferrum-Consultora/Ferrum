<script setup lang="ts">
import FinanzasProyecto from '@/components/finanzas/FinanzasProyecto.vue';
import { useAuthStore } from '@/stores/auth';

defineProps<{ id: string }>();
const auth = useAuthStore();
</script>

<template>
  <FinanzasProyecto
    :proyecto-id="id"
    :puede-editar="auth.role === 'administrador'"
  />
</template>
