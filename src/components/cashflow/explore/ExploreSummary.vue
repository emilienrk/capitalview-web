<script setup lang="ts">
/** What the selection adds up to: what came in, what went out, what is left. */
import { computed } from 'vue'
import { HelpCircle } from 'lucide-vue-next'

import { useFormatters } from '@/composables/useFormatters'
import { usePrivacyMode } from '@/composables/usePrivacyMode'
import { CASHFLOW_TYPES, CASHFLOW_TYPE_LABELS } from '@/utils/cashflowTypes'
import type { Direction, Summary } from '@/utils/ledger'

const props = defineProps<{
  summary: Summary
  direction: Direction
  currency: string
}>()

const { formatCurrency } = useFormatters()
const { maskValue } = usePrivacyMode()

function amount(value: number): string {
  return maskValue(formatCurrency(value, props.currency))
}

const types = computed(() => CASHFLOW_TYPES.filter((type) => type !== 'NEUTRAL' && props.summary.byType[type] !== 0))

/**
 * A net reads as money lost while part of it only moved to a savings or an
 * investment account, whose other leg the selection leaves out.
 */
const setAside = computed(() => props.summary.byType.SAVING + props.summary.byType.INVESTMENT)
</script>

<template>
  <div class="rounded-card bg-surface dark:bg-surface-dark border border-surface-border dark:border-surface-dark-border p-4 sm:p-5 shadow-soft">
    <div class="grid grid-cols-2 sm:grid-cols-4 gap-4">
      <div v-if="direction !== 'out'">
        <p class="text-sm text-text-muted dark:text-text-dark-muted">Entrées</p>
        <p class="text-xl font-bold tabular-nums text-success truncate">{{ amount(summary.inflow) }}</p>
      </div>
      <div v-if="direction !== 'in'">
        <p class="text-sm text-text-muted dark:text-text-dark-muted">Sorties</p>
        <p class="text-xl font-bold tabular-nums text-danger truncate">{{ amount(summary.outflow) }}</p>
      </div>
      <div v-if="direction === 'all'">
        <p class="text-sm text-text-muted dark:text-text-dark-muted">Net</p>
        <p class="text-xl font-bold tabular-nums truncate" :class="summary.total >= 0 ? 'text-success' : 'text-text-main dark:text-text-dark-main'">
          {{ amount(summary.total) }}
        </p>
        <p v-if="setAside > 0" class="mt-0.5 text-xs text-text-muted dark:text-text-dark-muted truncate">
          dont {{ amount(setAside) }} mis de côté
        </p>
      </div>
      <div>
        <p class="text-sm text-text-muted dark:text-text-dark-muted">Opérations</p>
        <p class="text-xl font-bold tabular-nums text-text-main dark:text-text-dark-main">{{ summary.count.toLocaleString('fr-FR') }}</p>
        <p class="mt-0.5 text-xs text-text-muted dark:text-text-dark-muted truncate">médiane {{ amount(summary.medianTicket) }}</p>
      </div>
    </div>

    <div
      v-if="types.length || summary.openAmount > 0"
      class="mt-4 pt-3 border-t border-surface-border dark:border-surface-dark-border flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text-muted dark:text-text-dark-muted"
    >
      <span v-for="type in types" :key="type">
        {{ CASHFLOW_TYPE_LABELS[type] }} <strong class="tabular-nums text-text-main dark:text-text-dark-main">{{ amount(summary.byType[type]) }}</strong>
      </span>
      <router-link v-if="summary.openAmount > 0" :to="{ name: 'bank-review' }" class="inline-flex items-center gap-1 font-medium text-warning hover:underline">
        <HelpCircle class="w-3.5 h-3.5" /> dont {{ amount(summary.openAmount) }} encore à confirmer
      </router-link>
    </div>
  </div>
</template>
