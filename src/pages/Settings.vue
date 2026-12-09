<script setup lang="ts">
import type { Component } from 'vue'
import { computed, nextTick, onMounted, ref, watch, toRef } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Landmark, LayoutGrid, Lock, Microscope, User, Users, Sparkles } from 'lucide-vue-next'
import { useSettingsStore } from '@/stores/settings'
import PageHeader from '@/components/PageHeader.vue'
import SettingsGeneral from './settings/SettingsGeneral.vue'
import SettingsModules from './settings/SettingsModules.vue'
import SettingsCommunity from './settings/SettingsCommunity.vue'
import SettingsSecurity from './settings/SettingsSecurity.vue'
import SettingsAI from './settings/SettingsAI.vue'
import SettingsBanking from './settings/SettingsBanking.vue'
import SettingsAnalytics from './settings/SettingsAnalytics.vue'
import { toastWhileSet } from '@/composables/useToast'

const route = useRoute()
const router = useRouter()
const settingsStore = useSettingsStore()
toastWhileSet(toRef(settingsStore, 'error'))
const appVersion = __APP_VERSION__

interface Tab {
  id: string
  label: string
  icon: Component
}

const tabs: Tab[] = [
  { id: 'general', label: 'Général', icon: User },
  { id: 'modules', label: 'Modules', icon: LayoutGrid },
  { id: 'ia', label: 'IA', icon: Sparkles },
  { id: 'analyse', label: 'Analyse', icon: Microscope },
  { id: 'banque', label: 'Synchronisation', icon: Landmark },
  { id: 'communaute', label: 'Communauté', icon: Users },
  { id: 'securite', label: 'Sécurité', icon: Lock },
]

const DEFAULT_TAB = 'general'

// The analysis tab configures a page the user has not switched on: it only
// shows once the module is enabled.
const analysisEnabled = computed(() => settingsStore.settings?.analysis_module_enabled === true)
const visibleTabs = computed(() => tabs.filter(t => t.id !== 'analyse' || analysisEnabled.value))

watch(
  () => [settingsStore.settings, analysisEnabled.value] as const,
  ([settings, enabled]) => {
    if (settings && !enabled && activeTab.value === 'analyse') activeTab.value = 'modules'
  },
)

function resolveTab(value: unknown): string {
  return typeof value === 'string' && tabs.some(t => t.id === value) ? value : DEFAULT_TAB
}

// An unknown ?tab= must fall back, otherwise no branch below renders and the page is blank.
const activeTab = ref<string>(resolveTab(route.query.tab))

const mobileNav = ref<HTMLElement | null>(null)

// The selected pill can sit off-screen in the scroller — on load with a ?tab=,
// or after picking one at the far end of the row.
function revealActivePill(behavior: ScrollBehavior = 'smooth'): void {
  // A JS scroll ignores the reduced-motion preference unless asked.
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) behavior = 'auto'
  nextTick(() => {
    mobileNav.value
      ?.querySelector(`[data-tab="${activeTab.value}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'center', behavior })
  })
}

watch(activeTab, (tab) => {
  router.replace({ query: { ...route.query, tab } })
  revealActivePill()
})

watch(() => route.query.tab, (tab) => {
  if (tab && typeof tab === 'string' && tabs.some(t => t.id === tab)) {
    activeTab.value = tab
  }
})

function setTab(tabId: string): void {
  activeTab.value = tabId
}

onMounted(async () => {
  revealActivePill('auto')
  await settingsStore.fetchSettings()
})
</script>

<template>
  <div>
    <PageHeader title="Paramètres" />


    <div class="flex flex-col lg:flex-row gap-6 lg:items-start">

      <!-- Sidebar navigation (desktop) / Icon grid (mobile) -->
      <aside class="w-full lg:w-52 lg:shrink-0 lg:sticky lg:top-4">

        <!-- Desktop: pill nav, no card wrapper -->
        <nav class="hidden lg:flex flex-col gap-0.5 px-1">
          <button
            v-for="tab in visibleTabs"
            :key="tab.id"
            :aria-current="activeTab === tab.id ? 'true' : undefined"
            @click="setTab(tab.id)"
            :class="[
              'w-full flex items-center gap-3 px-3 py-2.5 rounded-button text-sm font-medium text-left transition duration-150 ease-out active:scale-[0.98]',
              activeTab === tab.id
                ? 'bg-primary-light text-primary dark:bg-primary/20 dark:text-primary font-semibold'
                : 'text-text-muted dark:text-text-dark-muted hover:bg-background-subtle dark:hover:bg-background-dark-subtle hover:text-text-main dark:hover:text-text-dark-main',
            ]"
          >
            <span :class="['flex items-center justify-center w-7 h-7 rounded-secondary shrink-0 transition-colors', activeTab === tab.id ? 'bg-primary text-primary-content' : 'bg-background-subtle dark:bg-surface-dark text-text-muted dark:text-text-dark-muted']">
              <component :is="tab.icon" class="w-4 h-4" :stroke-width="1.75" />
            </span>
            {{ tab.label }}
          </button>
        </nav>

        <!-- Mobile: one scrolling pill row — a stacked icon grid ate a third
             of the viewport before any setting showed. -->
        <nav
          ref="mobileNav"
          class="lg:hidden -mx-4 px-4 flex gap-1.5 overflow-x-auto hide-scrollbar"
        >
          <button
            v-for="tab in visibleTabs"
            :key="tab.id"
            :data-tab="tab.id"
            :aria-current="activeTab === tab.id ? 'true' : undefined"
            @click="setTab(tab.id)"
            :class="[
              'shrink-0 flex items-center gap-2 pl-2 pr-3.5 py-1.5 rounded-full text-sm font-medium whitespace-nowrap transition duration-150 ease-out active:scale-[0.97]',
              activeTab === tab.id
                ? 'bg-primary text-primary-content'
                : 'bg-surface dark:bg-surface-dark border border-surface-border dark:border-surface-dark-border text-text-muted dark:text-text-dark-muted',
            ]"
          >
            <component :is="tab.icon" class="w-4 h-4 shrink-0" :stroke-width="1.75" />
            {{ tab.label }}
          </button>
        </nav>
      </aside>

      <!-- Tab content -->
      <main class="flex-1 min-w-0">
        <KeepAlive>
          <SettingsGeneral v-if="activeTab === 'general'" />
          <SettingsModules v-else-if="activeTab === 'modules'" />
          <SettingsAI v-else-if="activeTab === 'ia'" />
          <SettingsAnalytics v-else-if="activeTab === 'analyse'" />
          <SettingsBanking v-else-if="activeTab === 'banque'" />
          <SettingsCommunity v-else-if="activeTab === 'communaute'" />
          <SettingsSecurity v-else-if="activeTab === 'securite'" />
        </KeepAlive>

        <div class="text-center py-4 mt-6">
          <p class="text-xs text-text-muted dark:text-text-dark-muted">
            CapitalView v{{ appVersion }} — &copy; 2026
          </p>
          <p class="mt-1 flex justify-center gap-x-4 text-xs text-text-muted dark:text-text-dark-muted">
            <router-link to="/mentions-legales" class="inline-flex min-h-11 items-center underline-offset-4 hover:underline hover:text-text-main dark:hover:text-text-dark-main">Mentions légales</router-link>
            <router-link to="/confidentialite" class="inline-flex min-h-11 items-center underline-offset-4 hover:underline hover:text-text-main dark:hover:text-text-dark-main">Confidentialité</router-link>
          </p>
        </div>
      </main>

    </div>
  </div>
</template>
