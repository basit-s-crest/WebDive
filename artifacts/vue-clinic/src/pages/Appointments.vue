<script setup>
import { ref } from "vue";
const slot = ref("none");
</script>

<template>
  <h1>Appointments</h1>
  <button @click="slot = 'morning'">Morning</button>
  <button @click="slot = 'afternoon'">Afternoon</button>
  <button @click="slot = 'cancelled'">Cancel visit</button>
  <p>Chosen time: {{ slot }}</p>
</template>
