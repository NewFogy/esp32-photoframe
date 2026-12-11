import { createRouter, createWebHistory } from "vue-router";
import MainApp from "../views/MainApp.vue";
import SettingsPage from "../views/SettingsPage.vue";
import ProvisionPage from "../views/ProvisionPage.vue";
import LandingPage from "../views/LandingPage.vue";

const routes = [
  {
    path: "/",
    name: "main",
    component: MainApp,
  },
  {
    path: "/settings",
    name: "settings",
    component: SettingsPage,
  },
  {
    path: "/provision",
    name: "provision",
    component: ProvisionPage,
  },
  {
    path: "/demo",
    name: "demo",
    component: LandingPage,
  },
];

const router = createRouter({
  history: createWebHistory(),
  routes,
});

export default router;
