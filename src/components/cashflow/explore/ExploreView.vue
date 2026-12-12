<script setup lang="ts">
/**
 * The Opérations tab's search: every operation of the history, filtered,
 * split and compared in the browser. Figures move as filters change, without
 * a request; the operations and their types come from the ledger, the same
 * reading the Réel view totals, which draws them over time.
 */
import { computed, onMounted, ref, watch } from 'vue'
import { ChevronDown, Landmark } from 'lucide-vue-next'

import { BaseAlert, BaseButton, BaseCard, BaseEmptyState, BaseSkeleton } from '@/components'
import BankTypePicker from '@/components/bank/BankTypePicker.vue'
import ExploreBreakdown from '@/components/cashflow/explore/ExploreBreakdown.vue'
import ExploreFilters from '@/components/cashflow/explore/ExploreFilters.vue'
import ExploreOperations from '@/components/cashflow/explore/ExploreOperations.vue'
import ExploreSummary from '@/components/cashflow/explore/ExploreSummary.vue'
import { useExploreFilters } from '@/composables/useExploreFilters'
import { useBankStore } from '@/stores/bank'
import { useLedgerStore } from '@/stores/ledger'
import { CASHFLOW_TYPE_LABELS } from '@/utils/cashflowTypes'
import {
  amountBandFilter, applyFilters, groupBy, periodRange, shiftPeriod, shiftRange, summarize, toCsv, toPeriod,
  type Bucket, type LedgerEntry, type LedgerFilters,
} from '@/utils/ledger'
import type { ExploreState } from '@/utils/ledger'
import type { BankTransactionItem, BankTransactionTypeResult, CashflowType } from '@/types'
import { useToast } from '@/composables/useToast'

const ledger = useLedgerStore()
const bank = useBankStore()
const toast = useToast()
const { state } = useExploreFilters()

onMounted(() => void ledger.fetchLedger())
// A sync, an import or an answer rewrote how operations count.
watch(() => bank.dataRevision, () => void ledger.fetchLedger())

const today = new Date()
const currency = computed(() => ledger.ledger?.currency ?? 'EUR')
const entries = computed(() => ledger.entries)

const filters = computed({
  get: () => state.value.filters,
  set: (value: LedgerFilters) => { state.value = { ...state.value, filters: value } },
})

const range = computed(() => periodRange(state.value.filters, today))
const selected = computed(() => applyFilters(entries.value, state.value.filters, range.value, currency.value))
const summary = computed(() => summarize(selected.value, state.value.filters.direction))

/** The span the selection covers: the period, or the history it reaches. */
const span = computed(() => {
  if (range.value) return range.value
  const periods = selected.value.map((entry) => entry.period).filter(Boolean).sort()
  return periods.length ? { from: periods[0]!, to: periods[periods.length - 1]! } : null
})

const sparkPeriods = computed(() => {
  const end = span.value?.to ?? toPeriod(today)
  return Array.from({ length: 12 }, (_, i) => shiftPeriod(end, i - 11))
})
const buckets = computed(() => groupBy(selected.value, state.value.by, state.value.filters.direction, sparkPeriods.value))

/** The same split over the period before, when comparing its lines means something. */
const previousTotals = computed(() => {
  if (!range.value || state.value.by === 'month' || state.value.by === 'week') return null
  const before = applyFilters(entries.value, state.value.filters, shiftRange(range.value, -1), currency.value)
  return new Map(groupBy(before, state.value.by, state.value.filters.direction).map((bucket) => [bucket.key, bucket.total]))
})

const groupNames = computed(() =>
  Object.fromEntries((ledger.ledger?.groups ?? []).map((group) => [`${group.is_credit ? 'C' : 'D'}:${group.key}`, group.name])),
)

function patchState(patch: Partial<ExploreState>): void {
  state.value = { ...state.value, ...patch }
}

function update(patch: Partial<LedgerFilters>): void {
  filters.value = { ...filters.value, ...patch }
}

function toggle<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list : [...list, value]
}

function selectBucket(bucket: Bucket): void {
  const f = filters.value
  switch (state.value.by) {
    case 'group':
      return update({ groups: toggle(f.groups, bucket.key) })
    case 'month':
      return update({ preset: 'custom', from: bucket.key, to: bucket.key })
    case 'account':
      return update({ accounts: toggle(f.accounts, bucket.key) })
    case 'type':
      return update({ types: toggle(f.types, bucket.key as CashflowType) })
    case 'amount-band':
      return update(amountBandFilter(bucket.key))
  }
}

/** The split is a second reading: folded until asked for, the operations first. */
const showBreakdown = ref(false)

// ── Actions ─────────────────────────────────────────────────

const retyping = ref<BankTransactionItem | null>(null)

/** The shape the type picker reads, built from a ledger row. */
function asTransaction(entry: LedgerEntry): BankTransactionItem {
  return {
    id: entry.id,
    account_id: entry.account.id,
    account_name: entry.account.name,
    operation_date: entry.day || null,
    amount: entry.amount,
    currency: entry.currency,
    is_credit: entry.isCredit,
    is_pending: entry.isPending,
    label: entry.label || null,
    transfer_account_id: null,
    transfer_account_name: null,
    transfer_id: null,
    transfer_status: entry.transferStatus,
    cashflow_type: entry.cashflowType,
    type_source: entry.typeSource,
    type_rule_id: entry.typeRuleId,
    flow_question: null,
    // The ledger carries the type's source but not the deposit behind it: the
    // picker explains the deduction where the operation itself is listed.
    contribution: null,
    asks_contribution: false,
    recurring: null,
    recurring_question: null,
  }
}

function onTyped(result: BankTransactionTypeResult, outranked: string | null = null): void {
  const count = result.covered_count
  const typed = `${count} opération${count > 1 ? 's' : ''} comptée${count > 1 ? 's' : ''} en ${CASHFLOW_TYPE_LABELS[result.transaction.cashflow_type]}.`
  // Never silent: the choice now comes before a rule written by hand.
  const before = outranked
    ? ` ${result.transaction.type_rule_id ? 'Règle créée ; pour ce libellé, elle' : 'Ce choix'} passe avant la règle ${outranked}.`
    : ''
  toast.show(typed + before)
}

function exportCsv(): void {
  const blob = new Blob([toCsv(selected.value)], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = range.value ? `operations-${range.value.from}_${range.value.to}.csv` : 'operations.csv'
  link.click()
  URL.revokeObjectURL(url)
}

async function copyLink(): Promise<void> {
  try {
    await navigator.clipboard.writeText(window.location.href)
    toast.show('Lien copié : il rouvre cette sélection.')
  } catch {
    toast.show("Impossible de copier le lien : copiez l'adresse de la page.", { variant: 'danger' })
  }
}
</script>

<template>
  <div>
    <BaseAlert v-if="ledger.error" variant="danger" class="mb-6">
      {{ ledger.error }}
      <BaseButton size="sm" variant="outline" class="ml-3" @click="ledger.fetchLedger()">Réessayer</BaseButton>
    </BaseAlert>

    <div v-if="!ledger.ledger && !ledger.error" class="space-y-4">
      <BaseSkeleton variant="rect" width="100%" height="6rem" />
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <BaseSkeleton v-for="i in 4" :key="i" variant="rect" width="100%" height="5.5rem" />
      </div>
      <BaseSkeleton variant="rect" width="100%" height="18rem" />
    </div>

    <BaseEmptyState
      v-else-if="ledger.ledger && !entries.length"
      title="Aucune opération à explorer"
      description="Synchronisez une banque ou importez un relevé : la recherche lit vos opérations."
    >
      <template #icon><Landmark class="w-8 h-8 text-text-muted dark:text-text-dark-muted" /></template>
      <template #action>
        <BaseButton :to="{ name: 'bank' }" variant="outline">Aller à Banque</BaseButton>
      </template>
    </BaseEmptyState>

    <div v-else-if="ledger.ledger" class="space-y-6">
      <BaseCard>
        <ExploreFilters v-model="filters" :accounts="ledger.ledger.accounts" :range="range" :group-names="groupNames" />
      </BaseCard>

      <ExploreSummary :summary="summary" :direction="state.filters.direction" :currency="currency" />

      <ExploreOperations
        :entries="selected"
        @retype="(entry) => (retyping = asTransaction(entry))"
        @export="exportCsv"
        @copy-link="copyLink"
      />

      <div>
        <button
          type="button"
          class="inline-flex items-center gap-1.5 text-sm font-medium text-text-muted dark:text-text-dark-muted hover:text-text-main dark:hover:text-text-dark-main"
          :aria-expanded="showBreakdown"
          @click="showBreakdown = !showBreakdown"
        >
          <ChevronDown :class="['w-4 h-4 transition-transform', showBreakdown ? 'rotate-180' : '']" />
          Répartition de la sélection
        </button>
        <ExploreBreakdown
          v-if="showBreakdown"
          class="mt-3"
          :buckets="buckets"
          :previous="previousTotals"
          :by="state.by"
          :currency="currency"
          @update:by="(value) => patchState({ by: value })"
          @select="selectBucket"
        />
      </div>

      <p class="text-xs text-text-muted dark:text-text-dark-muted">
        Montants en {{ currency }}. Hors virements entre vos comptes, annulations et opérations en attente,
        sauf si vous les incluez : les totaux sont alors ceux du Réel.
      </p>
    </div>

    <BankTypePicker :open="retyping !== null" :tx="retyping" @close="retyping = null" @saved="onTyped" />
  </div>
</template>
