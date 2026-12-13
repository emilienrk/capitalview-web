<script setup lang="ts">
/** The Patrimoine section's views: what is owned now, and every possession ever owned. */
import { History, Package } from 'lucide-vue-next'
import { useRoute } from 'vue-router'

const route = useRoute()

const tabs = [
  { name: 'wealth', label: 'Biens', icon: Package },
  { name: 'wealth-history', label: 'Historique', icon: History },
] as const
</script>

<template>
  <div class="mb-6 border-b border-surface-border dark:border-surface-dark-border">
    <nav class="relative -mb-px flex gap-1 overflow-x-auto overflow-y-hidden">
      <router-link
        v-for="tab in tabs"
        :key="tab.name"
        :to="{ name: tab.name }"
        :class="[
          'flex shrink-0 items-center gap-2 px-3 sm:px-4 py-2.5 text-sm font-medium border-b-2 whitespace-nowrap transition-colors duration-150',
          route.name === tab.name
            ? 'border-primary text-primary'
            : 'border-transparent text-text-muted dark:text-text-dark-muted hover:text-text-main dark:hover:text-text-dark-main',
        ]"
      >
        <component :is="tab.icon" class="w-4 h-4" :stroke-width="1.75" />
        {{ tab.label }}
      </router-link>
    </nav>
  </div>
</template>
