<script setup lang="ts">
/** The Patrimoine section's shell: one header and the tabs, the tab content under them. */
import { Eye, EyeOff } from 'lucide-vue-next'

import PageHeader from '@/components/PageHeader.vue'
import AssetTabs from '@/components/asset/AssetTabs.vue'
import { usePrivacyMode } from '@/composables/usePrivacyMode'

const { privacyMode, togglePrivacyMode } = usePrivacyMode()
</script>

<template>
  <div>
    <PageHeader title="Patrimoine" description="Vue d'ensemble de votre patrimoine total" inline-actions>
      <template #actions>
        <button
          @click="togglePrivacyMode"
          :title="privacyMode ? 'Afficher les valeurs' : 'Masquer les valeurs'"
          class="w-9 h-9 flex items-center justify-center rounded-button border border-surface-border dark:border-surface-dark-border bg-surface dark:bg-surface-dark text-text-muted dark:text-text-dark-muted hover:text-primary dark:hover:text-primary transition-colors"
        >
          <Eye v-if="!privacyMode" class="w-5 h-5" />
          <EyeOff v-else class="w-5 h-5" />
        </button>
      </template>
    </PageHeader>

    <AssetTabs />

    <router-view />
  </div>
</template>
