<script setup lang="ts">
/**
 * Every possession, owned or gone: when it came in and at what price, when it
 * left and for how much. The difference with the purchase price is an
 * indication only: these are possessions, not investments.
 */
import { ArrowDown, ArrowUp, RotateCcw, Search } from 'lucide-vue-next'
import { computed, onMounted, ref, watch } from 'vue'

import { BaseAlert, BaseCard, BaseEmptyState, BaseSegmentedControl } from '@/components'
import AssetHistoryModal from '@/components/modals/AssetHistoryModal.vue'
import { useConfirm } from '@/composables/useConfirm'
import { useFormatters } from '@/composables/useFormatters'
import { usePrivacyMode } from '@/composables/usePrivacyMode'
import { useToast } from '@/composables/useToast'
import { useAssetStore } from '@/stores/asset'
import type { AssetResponse } from '@/types'
import { buildAssetLedger, matchesAssetLedger, type AssetLedgerRow } from '@/utils/assetLedger'

const asset = useAssetStore()
const { formatCurrency, formatDate, formatDateShort } = useFormatters()
const { maskValue } = usePrivacyMode()
const { confirmDialog } = useConfirm()
const { show } = useToast()

onMounted(() => void asset.fetchJournal())
watch(() => asset.dataRevision, () => void asset.fetchJournal())

type Filter = 'all' | 'owned' | 'gone'
const filter = ref<Filter>('all')
const query = ref('')
const filterOptions = [
  { label: 'Tous', value: 'all' },
  { label: 'En possession', value: 'owned' },
  { label: 'Vendus', value: 'gone' },
]

type SortKey = 'lastMove' | 'boughtAt' | 'soldAt' | 'change'
const sort = ref<{ key: SortKey; desc: boolean }>({ key: 'lastMove', desc: true })
function sortBy(key: SortKey): void {
  sort.value = sort.value.key === key ? { key, desc: !sort.value.desc } : { key, desc: true }
}

const allRows = computed(() => buildAssetLedger(asset.journal ?? []))
const rows = computed(() => {
  const { key, desc } = sort.value
  const filtered = allRows.value.filter((row) =>
    (filter.value === 'all' || (filter.value === 'owned') === (row.status === 'owned'))
    && matchesAssetLedger(row, query.value))
  // Rows without the sorted value stay at the bottom, whichever the direction.
  return [...filtered].sort((a, b) => {
    const x = a[key]
    const y = b[key]
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1
    const order = typeof x === 'number' ? x - (y as number) : x.localeCompare(y as string)
    return desc ? -order : order
  })
})

function signed(value: number): string {
  return `${value > 0 ? '+' : ''}${formatCurrency(value)}`
}

const historyAsset = ref<AssetResponse | null>(null)

async function cancelSale(row: AssetLedgerRow): Promise<void> {
  const ok = await confirmDialog({
    title: 'Annuler la vente',
    message: `« ${row.asset.name} » revient dans vos biens, à sa dernière valeur estimée avant la vente.`,
    confirmLabel: 'Annuler la vente',
    cancelLabel: 'Garder',
    variant: 'primary',
  })
  if (!ok) return
  if (await asset.cancelSale(row.asset.id)) show(`« ${row.asset.name} » est de nouveau dans vos biens`)
}
</script>

<template>
  <div>
    <BaseAlert v-if="asset.error" variant="danger" class="mb-6">{{ asset.error }}</BaseAlert>

    <BaseCard>
      <div class="flex flex-col sm:flex-row sm:items-center gap-3 mb-4">
        <label class="relative flex-1">
          <Search class="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-text-muted dark:text-text-dark-muted pointer-events-none" />
          <input
            v-model="query"
            type="search"
            placeholder="Rechercher un bien ou une catégorie"
            class="w-full h-9 pl-9 pr-3 rounded-input border border-surface-border dark:border-surface-dark-border bg-surface dark:bg-surface-dark text-sm text-text-main dark:text-text-dark-main placeholder:text-text-muted dark:placeholder:text-text-dark-muted focus:outline-none focus:border-primary"
          >
        </label>
        <BaseSegmentedControl v-model="filter" :options="filterOptions" size="sm" />
      </div>

      <div v-if="asset.journal === null" class="h-32 flex items-center justify-center text-sm text-text-muted dark:text-text-dark-muted">
        Chargement…
      </div>

      <BaseEmptyState
        v-else-if="!allRows.length"
        title="Aucun bien"
        description="Vos biens, achetés comme vendus, apparaîtront ici"
      />

      <p v-else-if="!rows.length" class="py-10 text-center text-sm text-text-muted dark:text-text-dark-muted">
        Aucun bien ne correspond
      </p>

      <template v-else>
        <!-- Desktop: one column per fact, sortable by date and difference -->
        <table class="hidden md:table w-full text-sm">
          <thead>
            <tr class="text-left text-xs font-medium text-text-muted dark:text-text-dark-muted">
              <th scope="col" class="pb-2 font-medium">Bien</th>
              <th v-for="col in ([['boughtAt', 'Achat'], ['soldAt', 'Vente'], ['change', 'Écart']] as const)" :key="col[0]" scope="col" class="pb-2 font-medium" :class="col[0] === 'change' ? 'text-right' : ''">
                <button class="inline-flex items-center gap-1 hover:text-text-main dark:hover:text-text-dark-main" @click="sortBy(col[0])">
                  {{ col[1] }}
                  <component :is="sort.desc ? ArrowDown : ArrowUp" v-if="sort.key === col[0]" class="w-3 h-3" />
                </button>
              </th>
              <th scope="col" class="pb-2 w-8"><span class="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody class="tabular-nums">
            <tr
              v-for="row in rows"
              :key="row.asset.id"
              class="border-t border-surface-border dark:border-surface-dark-border hover:bg-primary/5 cursor-pointer transition-colors"
              @click="historyAsset = row.asset"
            >
              <th scope="row" class="py-3 pr-4 text-left font-normal">
                <span class="block font-medium text-text-main dark:text-text-dark-main">{{ row.asset.name }}</span>
                <span class="block text-xs text-text-muted dark:text-text-dark-muted">{{ row.asset.category }}</span>
              </th>
              <td class="py-3 pr-4">
                <span class="block text-text-main dark:text-text-dark-main">{{ row.purchase !== null ? maskValue(formatCurrency(row.purchase)) : '—' }}</span>
                <span class="block text-xs text-text-muted dark:text-text-dark-muted">{{ row.boughtAt ? formatDate(row.boughtAt) : 'date inconnue' }}</span>
              </td>
              <td class="py-3 pr-4">
                <template v-if="row.status === 'owned'">
                  <span class="block text-text-muted dark:text-text-dark-muted">En possession</span>
                  <span class="block text-xs text-text-muted dark:text-text-dark-muted">estimé {{ maskValue(formatCurrency(row.value)) }}</span>
                </template>
                <template v-else>
                  <span class="block text-text-main dark:text-text-dark-main">{{ row.status === 'given' ? 'Donné' : maskValue(formatCurrency(row.value)) }}</span>
                  <span class="block text-xs text-text-muted dark:text-text-dark-muted">{{ formatDate(row.soldAt) }}</span>
                </template>
              </td>
              <td class="py-3 text-right text-text-muted dark:text-text-dark-muted">
                {{ row.change ? maskValue(signed(row.change)) : '' }}
              </td>
              <td class="py-3 text-right">
                <button
                  v-if="row.status !== 'owned'"
                  class="p-1.5 rounded-secondary text-text-muted/60 dark:text-text-dark-muted/60 hover:text-primary hover:bg-primary/10 transition-colors"
                  title="Annuler la vente"
                  @click.stop="cancelSale(row)"
                >
                  <RotateCcw class="w-3.5 h-3.5" />
                </button>
              </td>
            </tr>
          </tbody>
        </table>

        <!-- Phone: the same facts, stacked -->
        <ul class="md:hidden divide-y divide-surface-border dark:divide-surface-dark-border">
          <li v-for="row in rows" :key="row.asset.id" class="flex items-start gap-2 py-3" @click="historyAsset = row.asset">
            <div class="min-w-0 flex-1 tabular-nums">
              <div class="flex items-baseline justify-between gap-3">
                <p class="font-medium text-text-main dark:text-text-dark-main truncate">{{ row.asset.name }}</p>
                <p v-if="row.change" class="shrink-0 text-xs text-text-muted dark:text-text-dark-muted">{{ maskValue(signed(row.change)) }}</p>
              </div>
              <p class="text-xs text-text-muted dark:text-text-dark-muted">
                {{ row.purchase !== null ? `Acheté ${maskValue(formatCurrency(row.purchase))}` : 'Acquis' }}
                · {{ row.boughtAt ? formatDateShort(row.boughtAt) : 'date inconnue' }}
              </p>
              <p class="text-xs text-text-muted dark:text-text-dark-muted">
                <template v-if="row.status === 'owned'">En possession · estimé {{ maskValue(formatCurrency(row.value)) }}</template>
                <template v-else>{{ row.status === 'given' ? 'Donné' : `Vendu ${maskValue(formatCurrency(row.value))}` }} · {{ formatDateShort(row.soldAt) }}</template>
              </p>
            </div>
            <button
              v-if="row.status !== 'owned'"
              class="p-1.5 -mr-1.5 rounded-secondary text-text-muted/60 dark:text-text-dark-muted/60 hover:text-primary hover:bg-primary/10 transition-colors"
              title="Annuler la vente"
              @click.stop="cancelSale(row)"
            >
              <RotateCcw class="w-3.5 h-3.5" />
            </button>
          </li>
        </ul>
      </template>
    </BaseCard>

    <AssetHistoryModal :open="historyAsset !== null" :asset="historyAsset" @close="historyAsset = null" />
  </div>
</template>
