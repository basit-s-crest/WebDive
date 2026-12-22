import { createRouter, createWebHistory } from "vue-router";
import Home from "./pages/Home.vue";

export default createRouter({
  history: createWebHistory(),
  routes: [
    { path: "/", component: Home },
    { path: "/doctors", component: () => import("./pages/Doctors.vue") },
    { path: "/doctors/:doctorId", component: () => import("./pages/Doctor.vue") },
    { path: "/appointments", component: () => import("./pages/Appointments.vue") },
    { path: "/:rest(.*)*", component: () => import("./pages/Home.vue") },
  ],
});
