<script setup lang="ts">
import { History, Pencil, RefreshCw, Tag, Trash2 } from 'lucide-vue-next'

import { onMounted, ref, computed, watch } from 'vue'
import { apiClient } from '@/api/client'
import { getOrFetchCached, invalidateCacheKey } from '@/services/cache'
import { useAssetStore } from '@/stores/asset'
import { useConfirm } from '@/composables/useConfirm'
import { useDarkMode } from '@/composables/useDarkMode'
import { useFormatters } from '@/composables/useFormatters'
import { useHistoryGranularity } from '@/composables/useHistoryGranularity'
import { usePrivacyMode } from '@/composables/usePrivacyMode'
import { useToast } from '@/composables/useToast'
import AssetFormModal from '@/components/modals/AssetFormModal.vue'
import AssetHistoryModal from '@/components/modals/AssetHistoryModal.vue'
import HistoryLineChart from '@/components/charts/HistoryLineChart.vue'
import {
  BaseAddButton, BaseButton, BaseCard, BaseEmptyState, BaseInput, BaseModal, BaseSegmentedControl,
  BaseSpinner, BaseStatCard,
} from '@/components'
import type { AccountHistorySnapshotResponse, AssetCreate, AssetUpdate, AssetResponse } from '@/types'

const asset = useAssetStore()
const { formatCurrency, formatDate, formatDateShort } = useFormatters()
const { maskValue } = usePrivacyMode()
const { isDark } = useDarkMode()
const { confirmDialog } = useConfirm()
const { show } = useToast()

const showAssetModal = ref(false)
const editingAsset = ref<AssetResponse | null>(null)
const historyAsset = ref<AssetResponse | null>(null)

const sellingAsset = ref<AssetResponse | null>(null)
const sellPrice = ref<number | string>('')
const sellDate = ref<string>(new Date().toISOString().substring(0, 10))

const assetHistory = ref<AccountHistorySnapshotResponse[]>([])
const isLoadingAssetHistory = ref(false)
const assetHistoryCacheKey = 'asset:history:global'

async function fetchAssetHistory(force = false): Promise<void> {
  isLoadingAssetHistory.value = true
  try {
    const history = await getOrFetchCached<AccountHistorySnapshotResponse[]>(
      assetHistoryCacheKey,
      () => apiClient.get<AccountHistorySnapshotResponse[]>('/assets/history'),
      60 * 60 * 1000,
      force,
    )
    assetHistory.value = [...history].sort((a, b) => a.snapshot_date.localeCompare(b.snapshot_date))
  } catch (e) {
    asset.error = e instanceof Error ? e.message : 'Erreur lors du chargement de l\'évolution des biens'
  } finally {
    isLoadingAssetHistory.value = false
  }
}

// Every asset or valuation write comes back with the history already rebuilt,
// including those made from the history modal.
watch(() => asset.dataRevision, () => {
  invalidateCacheKey(assetHistoryCacheKey)
  void fetchAssetHistory(true)
})

const {
  granularity: historyGranularity,
  granularityOptions,
  applyGranularity,
} = useHistoryGranularity(() => assetHistory.value)

const evolutionSeries = computed(() => {
  const history = applyGranularity(assetHistory.value)
  return history.length ? [{ name: 'Valeur des biens', history }] : []
})

onMounted(async () => {
  await asset.fetchAssets()
  // The chart has its own loading state: the list does not wait for it.
  void fetchAssetHistory()
})

const countLine = computed(() => {
  const summary = asset.summary
  if (!summary) return undefined
  const assets = `${summary.asset_count} bien${summary.asset_count > 1 ? 's' : ''}`
  const categories = summary.categories.length
  return categories > 1 ? `${assets} · ${categories} catégories` : assets
})

function openAddAsset(): void {
  editingAsset.value = null
  showAssetModal.value = true
}

function openEditAsset(a: AssetResponse): void {
  editingAsset.value = a
  showAssetModal.value = true
}

function openSellModal(a: AssetResponse): void {
  sellingAsset.value = a
  sellPrice.value = a.estimated_value
  sellDate.value = new Date().toISOString().substring(0, 10)
}

// The API drops the estimates a backdated sale leaves behind it: said before it happens.
const droppedEstimate = computed(() => {
  const last = sellingAsset.value?.last_valuation_date?.slice(0, 10)
  return last && sellDate.value && last > sellDate.value ? last : null
})

async function confirmSell(): Promise<void> {
  const selling = sellingAsset.value
  if (!selling) return
  const price = Number(sellPrice.value) || 0
  const sold = await asset.sellAsset(selling.id, {
    sold_price: price,
    sold_at: sellDate.value || new Date().toISOString().substring(0, 10),
  })
  if (!sold) return
  sellingAsset.value = null
  show(price > 0 ? `« ${selling.name} » vendu` : `« ${selling.name} » donné`)
}

async function removeAsset(a: AssetResponse): Promise<void> {
  const ok = await confirmDialog({
    title: 'Supprimer le bien',
    message: `Supprimer « ${a.name} » et tout son historique ? Pour un bien vendu ou donné, utilisez plutôt « Vendu / Donné » : il reste dans l'historique.`,
    confirmLabel: 'Supprimer',
  })
  if (!ok) return
  if (await asset.deleteAsset(a.id)) show(`« ${a.name} » supprimé`)
}

async function onSaveAsset(data: AssetCreate | AssetUpdate): Promise<void> {
  showAssetModal.value = false
  const editing = editingAsset.value
  const result = editing
    ? await asset.updateAsset(editing.id, data as AssetUpdate)
    : await asset.createAsset(data as AssetCreate)
  if (!result) {
    showAssetModal.value = true
    return
  }
  show(editing ? 'Bien modifié' : `« ${result.name} » ajouté`)
}

const groupedAssets = computed(() => {
  if (!asset.summary) return []
  const map = new Map<string, AssetResponse[]>()
  for (const a of asset.summary.assets) {
    const list = map.get(a.category) ?? []
    list.push(a)
    map.set(a.category, list)
  }
  return Array.from(map.entries()).map(([category, items]) => ({ category, items }))
})
</script>

<template>
  <div>
    <div v-if="asset.isLoading && !asset.summary" class="flex justify-center py-20">
      <BaseSpinner size="lg" label="Chargement..." />
    </div>

    <div v-else-if="asset.summary" class="space-y-6">
      <BaseStatCard
        label="Valeur de vos biens"
        :value="maskValue(formatCurrency(asset.summary.total_estimated_value))"
        :sub-value="countLine"
      />

      <BaseCard v-if="asset.summary.asset_count || assetHistory.length" title="Évolution">
        <div v-if="isLoadingAssetHistory && !assetHistory.length" class="h-72 flex items-center justify-center">
          <BaseSpinner size="md" label="Chargement de l'historique..." />
        </div>
        <HistoryLineChart
          v-else-if="evolutionSeries.length"
          :series="evolutionSeries"
          :is-dark="isDark"
          :granularity="historyGranularity"
          :loading="isLoadingAssetHistory"
        >
          <template #leading>
            <BaseButton icon size="sm" variant="outline" aria-label="Actualiser" @click="fetchAssetHistory(true)">
              <RefreshCw class="w-4 h-4" :class="{ 'animate-spin': isLoadingAssetHistory }" />
            </BaseButton>
            <BaseSegmentedControl v-model="historyGranularity" :options="granularityOptions" variant="primary" size="sm" />
          </template>
        </HistoryLineChart>
        <BaseEmptyState
          v-else
          title="Pas encore de données historiques"
          description="L'évolution s'affichera dès qu'un bien aura une date d'achat ou une estimation"
        />
      </BaseCard>

      <BaseCard>
        <template #header>
          <div class="flex items-center justify-between gap-3">
            <div>
              <h3 class="text-lg font-semibold text-text-main dark:text-text-dark-main">Biens personnels</h3>
              <p class="text-sm text-text-muted dark:text-text-dark-muted mt-0.5">Objets, véhicules, skins, collections…</p>
            </div>
            <BaseAddButton size="sm" @click="openAddAsset">Ajouter</BaseAddButton>
          </div>
        </template>

        <BaseEmptyState
          v-if="asset.summary.asset_count === 0"
          title="Aucun bien enregistré"
          description="Ajoutez vos possessions pour les inclure dans votre patrimoine"
          action-label="Ajouter un bien"
          @action="openAddAsset"
        />

        <div v-else class="space-y-6">
          <div v-if="asset.summary.categories.length > 1" class="flex flex-wrap gap-2">
            <span
              v-for="cat in asset.summary.categories"
              :key="cat.category"
              class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-primary/10 text-primary"
            >
              {{ cat.category }}
              <span class="opacity-70">{{ formatCurrency(cat.total_estimated_value) }}</span>
            </span>
          </div>

          <div v-for="group in groupedAssets" :key="group.category" class="space-y-2">
            <h4 class="text-sm font-semibold text-text-muted dark:text-text-dark-muted uppercase tracking-wide">
              {{ group.category }}
            </h4>
            <div class="space-y-2">
              <div
                v-for="a in group.items"
                :key="a.id"
                class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between p-4 rounded-secondary border border-surface-border dark:border-surface-dark-border bg-surface dark:bg-surface-dark hover:border-primary/20 transition-colors"
              >
                <div class="flex items-start justify-between gap-4 min-w-0 flex-1">
                  <div class="min-w-0">
                    <p class="font-medium text-text-main dark:text-text-dark-main truncate">{{ a.name }}</p>
                    <p class="mt-0.5 text-xs text-text-muted dark:text-text-dark-muted">
                      <template v-if="a.purchase_price !== null && Number(a.purchase_price) > 0">Acheté {{ formatCurrency(a.purchase_price) }}</template>
                      <template v-if="a.acquisition_date">
                        {{ a.purchase_price !== null && Number(a.purchase_price) > 0 ? ' · ' : 'Acquis ' }}<span class="hidden sm:inline">le {{ formatDate(a.acquisition_date) }}</span><span class="sm:hidden">{{ formatDateShort(a.acquisition_date) }}</span>
                      </template>
                    </p>
                  </div>
                  <div class="text-right shrink-0">
                    <p class="font-semibold tabular-nums text-text-main dark:text-text-dark-main">{{ formatCurrency(a.estimated_value) }}</p>
                    <p v-if="a.last_valuation_date" class="text-xs text-text-muted dark:text-text-dark-muted">
                      estimé <span class="hidden sm:inline">le {{ formatDate(a.last_valuation_date) }}</span><span class="sm:hidden">{{ formatDateShort(a.last_valuation_date) }}</span>
                    </p>
                  </div>
                </div>
                <div class="flex items-center justify-end gap-1 -mr-1.5 sm:ml-2">
                  <BaseButton icon size="sm" variant="ghost" title="Historique" :aria-label="`Historique de ${a.name}`" @click="historyAsset = a">
                    <History class="w-4 h-4" />
                  </BaseButton>
                  <BaseButton icon size="sm" variant="ghost" title="Modifier" :aria-label="`Modifier ${a.name}`" @click="openEditAsset(a)">
                    <Pencil class="w-4 h-4" />
                  </BaseButton>
                  <BaseButton icon size="sm" variant="ghost" title="Vendu / Donné" :aria-label="`${a.name} vendu ou donné`" @click="openSellModal(a)">
                    <Tag class="w-4 h-4" />
                  </BaseButton>
                  <BaseButton icon size="sm" variant="ghost" title="Supprimer" :aria-label="`Supprimer ${a.name}`" @click="removeAsset(a)">
                    <Trash2 class="w-4 h-4" />
                  </BaseButton>
                </div>
              </div>
            </div>
          </div>
        </div>
      </BaseCard>
    </div>

    <AssetFormModal
      :open="showAssetModal"
      :asset="editingAsset"
      @close="showAssetModal = false"
      @save="onSaveAsset"
    />
    <AssetHistoryModal
      :open="historyAsset !== null"
      :asset="historyAsset"
      @close="historyAsset = null"
    />

    <BaseModal :open="sellingAsset !== null" title="Vendu / Donné" size="md" @close="sellingAsset = null">
      <div v-if="sellingAsset" class="space-y-4">
        <p class="text-sm text-text-body dark:text-text-dark-muted">
          <span class="font-semibold text-text-main dark:text-text-dark-main">{{ sellingAsset.name }}</span>
          quitte vos biens et reste dans l'onglet Historique. Un prix à 0 le marque comme donné.
        </p>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <BaseInput v-model="sellPrice" label="Prix de vente" type="number" placeholder="0" />
          <BaseInput v-model="sellDate" label="Date" type="date" />
        </div>
        <p v-if="droppedEstimate" class="text-xs text-text-muted dark:text-text-dark-muted">
          Les estimations datées après le {{ formatDate(sellDate) }} seront retirées (la dernière : {{ formatDate(droppedEstimate) }}).
        </p>
      </div>
      <template #footer>
        <BaseButton variant="ghost" @click="sellingAsset = null">Annuler</BaseButton>
        <BaseButton @click="confirmSell">{{ Number(sellPrice) > 0 ? 'Marquer comme vendu' : 'Marquer comme donné' }}</BaseButton>
      </template>
    </BaseModal>
  </div>
</template>
