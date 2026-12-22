<template>
  <h1>Doctors</h1>
  <ul>
    <li v-for="(name, index) in ['Dr. Rao', 'Dr. Silva']" :key="name"><RouterLink :to="`/doctors/${index + 1}`">{{ name }}</RouterLink></li>
  </ul>
</template>
