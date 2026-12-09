<script setup lang="ts">
import { Download, Upload, Wand2 } from 'lucide-vue-next'
import { ref, reactive, computed, watch } from 'vue'
import BaseModal from '@/components/base/BaseModal.vue'
import BaseButton from '@/components/base/BaseButton.vue'
import BaseAlert from '@/components/base/BaseAlert.vue'
import BaseSpinner from '@/components/base/BaseSpinner.vue'
import ColumnMappingForm from '@/components/imports/ColumnMappingForm.vue'
import { useImportsStore } from '@/stores/imports'
import { originLabel } from '@/utils/transactionOrigin'
import type {
  BinanceImportGroupPreview,
  ImportCategory,
  ImportOptions,
  ImportPreviewResponse,
  ImportSourceInfo,
  StockImportDecision,
  StockImportRowPreview,
  BankImportTransactionPreview,
  BankImportCurvePreview,
} from '@/types'

interface ImportTargetAccount {
  id: string
  name: string
  /** Bank accounts only: attached to a bank, which then owns their history. */
  is_linked?: boolean
  history_served_from?: string | null
}

interface Props {
  open: boolean
  category: ImportCategory
  accounts: ImportTargetAccount[]
  accountId?: string
  initialSourceId?: string
}
const props = defineProps<Props>()
const emit = defineEmits<{
  close: []
  imported: [accountId: string]
  'update:accountId': [id: string]
}>()

const imports = useImportsStore()

type Step = 'source' | 'mapping' | 'review' | 'result'
const step = ref<Step>('source')

const sources = ref<ImportSourceInfo[]>([])
const selectedSourceId = ref('')
const detectedSourceId = ref('')

const localAccountId = ref(props.accountId ?? props.accounts[0]?.id ?? '')
watch(() => props.accountId, (v) => { if (v) localAccountId.value = v })
watch(localAccountId, (v) => emit('update:accountId', v))

const fileName = ref<string | null>(null)
const csvContent = ref('')
const csvHeaders = ref<string[]>([])
const options = ref<ImportOptions>({})

const preview = ref<ImportPreviewResponse | null>(null)
const cryptoGroups = ref<BinanceImportGroupPreview[]>([])
const stockRows = ref<StockImportRowPreview[]>([])
const bankTransactions = ref<BankImportTransactionPreview[]>([])
// Linked account only: the curve the movements draw up to the bank's history.
const bankCurve = ref<BankImportCurvePreview | null>(null)

// The menu already asked which import this is; re-presenting the picker makes
// the choice look unmade. Kept one click away for a wrong pick or a detection.
const sourcePicked = ref(false)

const skipDuplicates = ref(true)

const isLoading = ref(false)
const error = ref<string | null>(null)
const result = reactive({ imported: 0, skipped: 0, groups: null as number | null, coveredByBank: 0, replaced: 0, provisions: 0 })

const selectedSource = computed(() => sources.value.find((s) => s.source_id === selectedSourceId.value) ?? null)

/**
 * A bank-linked account only takes a file cut where the bank's history starts:
 * a source that cannot do so is not offered those accounts.
 */
const selectableAccounts = computed(() =>
  props.category === 'bank' && selectedSource.value && !selectedSource.value.fills_before_bank_history
    ? props.accounts.filter((a) => !a.is_linked)
    : props.accounts,
)
watch(selectableAccounts, (list) => {
  if (list[0] && !list.some((a) => a.id === localAccountId.value)) localAccountId.value = list[0].id
})

const linkedTarget = computed(() => {
  if (props.category !== 'bank') return null
  const account = props.accounts.find((a) => a.id === localAccountId.value)
  return account?.is_linked ? account : null
})

/** The source's assumed columns, all already named by the file. */
const fileMatchesDefaultMapping = computed(() => {
  const expected = selectedSource.value?.default_mapping
  if (!expected || !csvHeaders.value.length) return false
  const headers = new Set(csvHeaders.value.map((h) => h.toLowerCase()))
  return Object.values(expected).every((column) => headers.has(column.toLowerCase()))
})

// Mapping is the fallback, not the toll: a file whose columns are already the
// expected ones goes straight to the preview.
const needsMapping = computed(
  () => !!selectedSource.value?.supports_mapping && !fileMatchesDefaultMapping.value,
)

/** Whether the current mapping has enough required fields to preview. */
const mappingReady = computed(() => {
  const m = options.value.mapping
  if (!m) return false
  if (props.category === 'bank') return !!m.date && !!m.amount
  return !!m.date && !!m.asset && !!m.quantity
})

const modalTitle = computed(() => {
  const map: Record<ImportCategory, string> = { crypto: 'Import crypto', stock: 'Import titres', bank: 'Import bancaire' }
  return map[props.category]
})

// ── Lifecycle ────────────────────────────────────────────────
watch(() => props.open, async (open) => {
  if (!open) return
  reset()
  try {
    sources.value = await imports.sourcesFor(props.category)
    if (props.initialSourceId && sources.value.some((s) => s.source_id === props.initialSourceId)) {
      selectedSourceId.value = props.initialSourceId
    } else if (sources.value.length && !selectedSourceId.value) {
      // default to first non-generic source
      selectedSourceId.value = (sources.value.find((s) => !s.supports_mapping) ?? sources.value[0]!).source_id
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Impossible de charger les sources d\'import'
  }
})

function reset() {
  step.value = 'source'
  fileName.value = null
  csvContent.value = ''
  csvHeaders.value = []
  options.value = {}
  preview.value = null
  cryptoGroups.value = []
  stockRows.value = []
  bankTransactions.value = []
  bankCurve.value = null
  detectedSourceId.value = ''
  sourcePicked.value = false
  skipDuplicates.value = true
  error.value = null
  isLoading.value = false
  if (props.accountId) localAccountId.value = props.accountId
  else if (props.accounts[0]) localAccountId.value = props.accounts[0].id
}

// ── File handling & detection ────────────────────────────────
function parseHeaders(csv: string): string[] {
  let content = csv.startsWith('﻿') ? csv.slice(1) : csv
  const firstLine = content.split(/\r?\n/).find((l) => l.trim() !== '') ?? ''
  const counts: Record<string, number> = {
    ',': (firstLine.match(/,/g) || []).length,
    ';': (firstLine.match(/;/g) || []).length,
    '\t': (firstLine.match(/\t/g) || []).length,
  }
  const delimiter = (Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0]) || ','
  return firstLine.split(delimiter).map((h) => h.trim().replace(/^"|"$/g, '')).filter(Boolean)
}

function onFileSelect(event: Event) {
  error.value = null
  const target = event.target as HTMLInputElement
  const file = target.files?.[0]
  if (!file) return
  if (!file.name.endsWith('.csv')) {
    error.value = 'Veuillez sélectionner un fichier CSV (.csv)'
    return
  }
  fileName.value = file.name
  const reader = new FileReader()
  reader.onload = async (e) => {
    const text = e.target?.result as string
    if (!text) { error.value = 'Fichier vide'; return }
    csvContent.value = text
    csvHeaders.value = parseHeaders(text)
    await runDetect()
  }
  reader.onerror = () => { error.value = 'Erreur de lecture du fichier.' }
  reader.readAsText(file)
}

async function runDetect() {
  try {
    const matches = await imports.detect(csvContent.value)
    const best = matches.find((m) => sources.value.some((s) => s.source_id === m.source_id))
    if (best) {
      detectedSourceId.value = best.source_id
      selectedSourceId.value = best.source_id
    }
  } catch {
    // detection is best-effort; ignore failures
  }
}

// ── Preview ──────────────────────────────────────────────────
async function goFromSource() {
  if (!selectedSourceId.value || !csvContent.value) return
  if (needsMapping.value) {
    step.value = 'mapping'
    return
  }
  await runPreview()
}

async function runPreview() {
  isLoading.value = true
  error.value = null
  try {
    const res = await imports.preview(
      selectedSourceId.value,
      csvContent.value,
      localAccountId.value || undefined,
      options.value,
    )
    if (res.total_rows === 0) {
      error.value = res.bank_history_from && res.covered_by_bank_count
        ? `Toutes les opérations de ce fichier sont déjà fournies par la banque, dont l'historique commence le ${fmtDate(res.bank_history_from)}.`
        : 'Aucune donnée exploitable trouvée dans le fichier.'
      return
    }
    preview.value = res
    cryptoGroups.value = res.crypto ? res.crypto.groups.map((g) => ({ ...g, rows: [...g.rows] })) : []
    stockRows.value = res.stock_rows ? res.stock_rows.map((r) => ({ ...r })) : []
    bankTransactions.value = res.bank_transactions ? res.bank_transactions.map((t) => ({ ...t })) : []
    bankCurve.value = res.bank_curve
    step.value = 'review'
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Erreur lors de l\'analyse du fichier'
  } finally {
    isLoading.value = false
  }
}

// ── Review helpers ───────────────────────────────────────────

/** Newest first, as a statement reads; the payload keeps the file's order. */
const bankTransactionsShown = computed(() =>
  [...bankTransactions.value].sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0)),
)

const ROW_STATUS_BADGES: Record<string, { label: string; title: string; tone: string }> = {
  duplicate: {
    label: 'Doublon',
    title: 'Déjà enregistrée : ignorée.',
    tone: 'bg-surface-border/60 text-text-muted dark:bg-surface-dark-border dark:text-text-dark-muted',
  },
  replaces_manual: {
    label: 'Remplace une saisie',
    title: 'Une opération saisie à la main, même jour et même montant, sera remplacée par celle-ci.',
    tone: 'bg-info/10 text-info',
  },
  ambiguous: {
    label: 'Ambiguë',
    title: 'Une autre opération du même montant, le même jour, existe déjà ou figure aussi dans le fichier. Excluez-la si c\'est la même.',
    tone: 'bg-warning/10 text-warning',
  },
}

function signedOf(t: BankImportTransactionPreview): number {
  return t.direction === 'CRDT' ? Number(t.amount) : -Number(t.amount)
}

/** The balance at the file's last operation, less what the user left out. */
const balanceAfter = computed(() => {
  const base = preview.value?.bank_balance_after
  if (base == null) return null
  const excluded = bankTransactions.value
    .filter((t) => t.excluded && (t.status === 'new' || t.status === 'ambiguous'))
    .reduce((sum, t) => sum + signedOf(t), 0)
  return Number(base) - excluded
})

function euros(value: number): string {
  return `${Number(value).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`
}
const validStockRows = computed(() => stockRows.value.filter((r) => !r.error))

// What each status means, and the user's three answers (capitalview-api docs/stock-ledger.md D4).
const STOCK_STATUS_BADGES: Record<string, { label: string; title: string; tone: string }> = {
  duplicate: {
    label: 'Déjà importée',
    title: 'La même ligne, à la seconde près, est déjà enregistrée.',
    tone: 'bg-surface-border/60 text-text-muted dark:bg-surface-dark-border dark:text-text-dark-muted',
  },
  probable_duplicate: {
    label: 'Doublon probable',
    title: 'Une ligne du même jour, même actif, même quantité, prix à 1 % près, est déjà enregistrée.',
    tone: 'bg-warning/10 text-warning',
  },
  replaces_manual: {
    label: 'Remplace une saisie',
    title: 'Une saisie à la main du même jour lui ressemble : la ligne du fichier la remplace, l\'avis d\'opéré fait foi.',
    tone: 'bg-info/10 text-info',
  },
  ambiguous: {
    label: 'Ambiguë',
    title: 'Plus de lignes semblables d\'un côté que de l\'autre : choisissez pour chacune.',
    tone: 'bg-warning/10 text-warning',
  },
}
const STOCK_DECISIONS: { value: StockImportDecision; label: string }[] = [
  { value: 'replace', label: 'Remplacer l\'existante' },
  { value: 'skip', label: 'Ignorer' },
  { value: 'keep', label: 'Garder les deux' },
]

/** Replacing a row identical in every written field would change nothing. */
function decisionsFor(row: StockImportRowPreview) {
  return row.match?.identical ? STOCK_DECISIONS.filter((d) => d.value !== 'replace') : STOCK_DECISIONS
}

function matchSummary(row: StockImportRowPreview): string {
  const m = row.match
  if (!m) return ''
  const what = row.asset_key === 'EUR' ? euros(m.amount) : `${m.amount} × ${m.price_per_unit}`
  return `Existante : ${fmtDate(m.executed_at)} · ${what} · ${originLabel(m.origin) ?? 'origine inconnue'}`
}
const stockErrorCount = computed(() => stockRows.value.filter((r) => r.error).length)
const stockMissingAsset = computed(() =>
  validStockRows.value.filter((r) => r.needs_asset_key || (!r.asset_key && ['BUY', 'SELL', 'DIVIDEND'].includes(r.type))),
)

const cryptoNeedsEur = computed(() => cryptoGroups.value.filter((g) => g.needs_eur_input))
const canConfirm = computed(() => {
  if (props.category === 'crypto') {
    return cryptoNeedsEur.value.every((g) => g.eur_amount !== null && g.eur_amount >= 0)
  }
  if (props.category === 'stock') {
    return validStockRows.value.length > 0 && stockMissingAsset.value.length === 0
  }
  return bankTransactions.value.length > 0
})

function setAssetKey(row: StockImportRowPreview, value: string) {
  row.asset_key = value.trim().toUpperCase() || null
  if (row.asset_key) row.needs_asset_key = false
}

function setGroupEur(group: BinanceImportGroupPreview, value: string) {
  const n = value === '' ? null : parseFloat(value.replace(',', '.'))
  group.eur_amount = n !== null && !isNaN(n) ? n : null
}

// ── Confirm ──────────────────────────────────────────────────
async function runConfirm() {
  if (!localAccountId.value) { error.value = 'Sélectionnez un compte de destination.'; return }
  isLoading.value = true
  error.value = null
  try {
    const res = await imports.confirm(selectedSourceId.value, {
      account_id: localAccountId.value,
      skip_duplicates: skipDuplicates.value,
      options: options.value,
      crypto_groups: props.category === 'crypto' ? cryptoGroups.value : null,
      stock_rows: props.category === 'stock' ? validStockRows.value : null,
      bank_transactions: props.category === 'bank' ? bankTransactions.value : null,
    })
    result.imported = res.imported_count
    result.skipped = res.skipped_duplicates
    result.groups = res.groups_count
    result.coveredByBank = res.covered_by_bank_count
    result.replaced = res.replaced_count ?? 0
    result.provisions = res.provisions_changed ?? 0
    step.value = 'result'
    emit('imported', localAccountId.value)
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Erreur lors de l\'import'
  } finally {
    isLoading.value = false
  }
}

function handleClose() {
  emit('close')
}

function downloadTemplate() {
  const template = selectedSource.value?.template_csv
  if (!template) return
  const url = URL.createObjectURL(new Blob([template], { type: 'text/csv' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `modele_${selectedSource.value!.source_id}.csv`
  link.click()
  URL.revokeObjectURL(url)
}

// ── Display helpers ──────────────────────────────────────────
function fmtDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' })
  } catch { return iso }
}
/** The eve of a YYYY-MM-DD day, as YYYY-MM-DD. */
function dayBefore(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}
function typeLabel(t: string): string {
  const map: Record<string, string> = {
    BUY: 'Achat', SELL: 'Vente', SPEND: 'Dépense', FEE: 'Frais', REWARD: 'Récompense',
    DEPOSIT: 'Dépôt', DIVIDEND: 'Dividende', GIFT: 'Cadeau', TRANSFER: 'Transfert', WITHDRAW: 'Sortie', ANCHOR: 'Ancre €',
  }
  return map[t] ?? t
}
function typeBadgeClass(t: string): string {
  switch (t) {
    case 'BUY': case 'DEPOSIT': case 'DIVIDEND': case 'GIFT': return 'bg-success/10 text-success'
    case 'SELL': case 'SPEND': case 'WITHDRAW': return 'bg-danger/10 text-danger'
    case 'FEE': return 'bg-warning/10 text-warning'
    case 'REWARD': return 'bg-info/10 text-info'
    default: return 'bg-secondary/10 text-secondary'
  }
}
</script>

<template>
  <BaseModal :open="props.open" :title="modalTitle" size="lg" @close="handleClose">
    <!-- ── STEP 1: Source + file ───────────────────────── -->
    <template v-if="step === 'source'">
      <div class="space-y-4">
        <!-- Account -->
        <div v-if="selectableAccounts.length >= 1">
          <label class="block text-sm font-medium text-text-main dark:text-text-dark-main mb-1">Compte de destination</label>
          <select v-model="localAccountId" class="w-full px-3 py-2 text-sm rounded-input border border-surface-border dark:border-surface-dark-border bg-surface dark:bg-surface-dark text-text-main dark:text-text-dark-main focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary">
            <option v-for="acc in selectableAccounts" :key="acc.id" :value="acc.id">{{ acc.name }}</option>
          </select>
        </div>
        <BaseAlert v-else-if="props.accounts.length" variant="warning">
          Tous vos comptes sont synchronisés avec leur banque, qui fournit leur courbe de soldes.
          Importez plutôt des opérations : elles complètent l'historique d'avant la banque.
        </BaseAlert>

        <BaseAlert v-if="linkedTarget" variant="info">
          Compte synchronisé : seules les opérations antérieures à l'historique bancaire seront
          importées<template v-if="linkedTarget.history_served_from">, soit jusqu'au
          {{ fmtDate(dayBefore(linkedTarget.history_served_from)) }}</template>. La suite vient déjà
          de la banque.
        </BaseAlert>

        <!-- Source, folded when the caller already chose it -->
        <div v-if="props.initialSourceId && !sourcePicked && selectedSource" class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <p class="text-sm font-medium text-text-main dark:text-text-dark-main">{{ selectedSource.label }}</p>
            <p class="text-xs text-text-muted dark:text-text-dark-muted mt-0.5">{{ selectedSource.file_hint }}</p>
          </div>
          <div class="shrink-0 flex items-center gap-3">
            <button
              v-if="selectedSource.template_csv"
              type="button"
              class="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:text-primary-hover transition-colors"
              @click="downloadTemplate"
            >
              <Download class="w-3.5 h-3.5" />
              Modèle
            </button>
            <button
              type="button"
              class="text-xs font-medium text-primary hover:text-primary-hover transition-colors"
              @click="sourcePicked = true"
            >
              Changer
            </button>
          </div>
        </div>

        <div v-else>
          <div class="flex items-center justify-between mb-1">
            <label class="block text-sm font-medium text-text-main dark:text-text-dark-main">Plateforme / format</label>
            <button
              v-if="selectedSource?.template_csv"
              type="button"
              class="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:text-primary-hover transition-colors"
              @click="downloadTemplate"
            >
              <Download class="w-3.5 h-3.5" />
              Modèle
            </button>
          </div>
          <select v-model="selectedSourceId" class="w-full px-3 py-2 text-sm rounded-input border border-surface-border dark:border-surface-dark-border bg-surface dark:bg-surface-dark text-text-main dark:text-text-dark-main focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary">
            <option v-for="s in sources" :key="s.source_id" :value="s.source_id">
              {{ s.label }}{{ s.source_id === detectedSourceId ? ' — détecté' : '' }}
            </option>
          </select>
          <p v-if="selectedSource" class="text-xs text-text-muted dark:text-text-dark-muted mt-1">{{ selectedSource.file_hint }}</p>
        </div>

        <!-- File dropzone -->
        <label class="flex flex-col items-center justify-center w-full h-32 border-2 border-dashed border-surface-border dark:border-surface-dark-border rounded-card cursor-pointer hover:border-primary transition-colors">
          <Upload class="w-7 h-7 text-text-muted dark:text-text-dark-muted mb-2" />
          <span v-if="fileName" class="text-sm font-medium text-text-main dark:text-text-dark-main">{{ fileName }}</span>
          <span v-else class="text-sm text-text-muted dark:text-text-dark-muted">Cliquer pour choisir un fichier .csv</span>
          <input type="file" accept=".csv" class="hidden" @change="onFileSelect" />
        </label>

        <!-- Nothing left to configure: say so, and keep the mapping reachable
             for the file that happens to want other options anyway. -->
        <BaseAlert v-if="csvContent && selectedSource?.supports_mapping && !needsMapping" variant="info">
          <span class="inline-flex items-center gap-1.5">
            <Wand2 class="w-4 h-4" /> Colonnes reconnues, rien à configurer.
          </span>
          <button
            type="button"
            class="ml-2 text-xs font-medium underline underline-offset-2"
            @click="step = 'mapping'"
          >
            Ajuster les colonnes
          </button>
        </BaseAlert>
        <BaseAlert v-else-if="detectedSourceId && detectedSourceId === selectedSourceId" variant="info">
          <span class="inline-flex items-center gap-1.5"><Wand2 class="w-4 h-4" /> Format détecté automatiquement.</span>
        </BaseAlert>
        <BaseAlert v-if="error" variant="danger">{{ error }}</BaseAlert>

        <div v-if="isLoading" class="flex items-center justify-center py-2">
          <BaseSpinner /><span class="ml-2 text-sm text-text-muted">Analyse…</span>
        </div>
      </div>
    </template>

    <!-- ── STEP 2: Mapping ─────────────────────────────── -->
    <template v-else-if="step === 'mapping'">
      <ColumnMappingForm
        v-model="options"
        :headers="csvHeaders"
        :category="props.category"
      />
      <BaseAlert v-if="error" variant="danger" class="mt-4">{{ error }}</BaseAlert>
    </template>

    <!-- ── STEP 3: Review ──────────────────────────────── -->
    <template v-else-if="step === 'review'">
      <div class="flex flex-wrap gap-4 mb-4 text-sm">
        <span class="text-text-body dark:text-text-dark-body"><strong>{{ preview?.total_rows }}</strong> lignes</span>
        <span v-if="preview && preview.duplicates_count > 0" class="text-text-muted dark:text-text-dark-muted">
          {{ preview.duplicates_count }} doublon(s)
        </span>
        <span v-if="stockErrorCount > 0" class="text-danger">{{ stockErrorCount }} ligne(s) en erreur (ignorées)</span>
      </div>

      <BaseAlert v-if="preview?.bank_history_from" variant="info" class="mb-2">
        Import jusqu'au <strong>{{ fmtDate(dayBefore(preview.bank_history_from)) }}</strong> : la banque
        fournit l'historique à partir du {{ fmtDate(preview.bank_history_from) }}.
        <template v-if="preview.covered_by_bank_count">
          {{ preview.covered_by_bank_count }} opération(s) déjà fournie(s) par la banque ignorée(s).
        </template>
      </BaseAlert>
      <BaseAlert v-for="(w, i) in preview?.warnings || []" :key="i" variant="warning" class="mb-2">{{ w }}</BaseAlert>
      <BaseAlert v-if="error" variant="danger" class="mb-4">{{ error }}</BaseAlert>

      <!-- CRYPTO -->
      <div v-if="props.category === 'crypto'" class="overflow-x-auto -mx-6 px-6">
        <table class="w-full text-xs border-collapse min-w-144">
          <thead>
            <tr class="border-b border-surface-border dark:border-surface-dark-border text-left">
              <th class="py-2 pr-2 font-medium text-text-muted dark:text-text-dark-muted w-28">Date</th>
              <th class="py-2 pr-2 font-medium text-text-muted dark:text-text-dark-muted">Détails</th>
              <th class="py-2 font-medium text-text-muted dark:text-text-dark-muted w-36 text-right">Montant €</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="g in cryptoGroups" :key="g.group_index"
                class="border-b border-surface-border/50 dark:border-surface-dark-border/50"
                :class="{ 'opacity-50': g.is_duplicate }">
              <td class="py-2 pr-2 align-top whitespace-nowrap text-text-body dark:text-text-dark-body">{{ fmtDate(g.timestamp) }}</td>
              <td class="py-2 pr-2 align-top">
                <div v-for="(r, ri) in g.rows" :key="ri" class="flex items-center gap-1 mb-0.5">
                  <span :class="['inline-block px-1.5 py-0.5 rounded-badge text-[10px] font-semibold', typeBadgeClass(r.mapped_type)]">{{ typeLabel(r.mapped_type) }}</span>
                  <span class="text-text-body dark:text-text-dark-body">{{ r.mapped_amount }} {{ r.mapped_asset_key }}</span>
                </div>
              </td>
              <td class="py-2 align-top text-right">
                <template v-if="g.has_eur">
                  <span class="text-success font-medium">{{ g.auto_eur_amount?.toLocaleString('fr-FR', { maximumFractionDigits: 2 }) }} €</span>
                </template>
                <template v-else-if="g.needs_eur_input">
                  <input type="text" inputmode="decimal" placeholder="€"
                         :value="g.eur_amount ?? ''"
                         @input="setGroupEur(g, ($event.target as HTMLInputElement).value)"
                         class="w-24 text-right text-xs px-2 py-1 rounded-input border border-surface-border dark:border-surface-dark-border bg-surface dark:bg-surface-dark text-text-main dark:text-text-dark-main focus:ring-1 focus:ring-primary outline-none" />
                </template>
                <template v-else><span class="text-text-muted">—</span></template>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- STOCK -->
      <div v-else-if="props.category === 'stock'" class="overflow-x-auto -mx-6 px-6">
        <!-- Real deposits take over the provisions written for purchases short of cash. -->
        <div
          v-if="preview?.stock_provisions?.length"
          class="mb-4 p-3 rounded-card border border-info/30 bg-info/5 text-sm text-text-body dark:text-text-dark-body"
        >
          <p class="font-medium text-text-main dark:text-text-dark-main">
            {{ preview.stock_provisions.length }} provision(s) automatique(s) recalculée(s) par cet import
          </p>
          <ul class="mt-1 space-y-0.5 text-xs">
            <li v-for="(p, i) in preview.stock_provisions" :key="i" class="flex justify-between gap-3">
              <span>
                {{ fmtDate(p.executed_at) }}
                <template v-if="p.absorbed_by.length"> · couverte par le dépôt du {{ p.absorbed_by.map(fmtDate).join(', ') }}</template>
              </span>
              <span class="tabular-nums whitespace-nowrap">
                <template v-if="p.before === null">nouvelle : {{ euros(p.after ?? 0) }}</template>
                <template v-else-if="p.after === null">{{ euros(p.before) }} → supprimée</template>
                <template v-else>{{ euros(p.before) }} → {{ euros(p.after) }}</template>
              </span>
            </li>
          </ul>
        </div>
        <table class="w-full text-xs border-collapse">
          <thead>
            <tr class="border-b border-surface-border dark:border-surface-dark-border text-left">
              <th class="py-2 pr-2 font-medium text-text-muted dark:text-text-dark-muted w-24">Date</th>
              <th class="py-2 pr-2 font-medium text-text-muted dark:text-text-dark-muted">Type</th>
              <th class="py-2 pr-2 font-medium text-text-muted dark:text-text-dark-muted">Actif</th>
              <th class="py-2 pr-2 font-medium text-text-muted dark:text-text-dark-muted text-right">Qté</th>
              <th class="py-2 pr-2 font-medium text-text-muted dark:text-text-dark-muted text-right">Prix</th>
              <th class="py-2 font-medium text-text-muted dark:text-text-dark-muted text-right">Frais</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in stockRows" :key="row.row_index"
                class="border-b border-surface-border/50 dark:border-surface-dark-border/50"
                :class="{ 'bg-danger/5': row.error, 'opacity-50': row.decision === 'skip' }">
              <td class="py-2 pr-2 align-top whitespace-nowrap text-text-body dark:text-text-dark-body">{{ fmtDate(row.executed_at) }}</td>
              <td class="py-2 pr-2 align-top">
                <span :class="['inline-block px-1.5 py-0.5 rounded-badge text-[10px] font-semibold', typeBadgeClass(row.type)]">{{ typeLabel(row.type) }}</span>
              </td>
              <td class="py-2 pr-2 align-top">
                <template v-if="!row.error && (row.needs_asset_key || (!row.asset_key && ['BUY','SELL','DIVIDEND'].includes(row.type)))">
                  <input type="text" placeholder="Symbole"
                         :value="row.asset_key ?? ''"
                         @input="setAssetKey(row, ($event.target as HTMLInputElement).value)"
                         class="w-24 text-xs px-2 py-1 rounded-input border border-warning/60 bg-surface dark:bg-surface-dark text-text-main dark:text-text-dark-main focus:ring-1 focus:ring-primary outline-none" />
                </template>
                <span v-else class="text-text-body dark:text-text-dark-body font-medium">{{ row.asset_key || '—' }}</span>
                <p v-if="row.error" class="text-[10px] text-danger mt-0.5">{{ row.error }}</p>
                <div v-if="row.status && STOCK_STATUS_BADGES[row.status]" class="mt-1 space-y-1">
                  <span
                    :class="['inline-block px-1.5 py-0.5 rounded-badge text-[10px] font-semibold', STOCK_STATUS_BADGES[row.status]!.tone]"
                    :title="STOCK_STATUS_BADGES[row.status]!.title"
                  >{{ STOCK_STATUS_BADGES[row.status]!.label }}</span>
                  <p class="text-[10px] text-text-muted dark:text-text-dark-muted">{{ matchSummary(row) }}</p>
                  <select
                    v-model="row.decision"
                    :aria-label="`Que faire de la ligne du ${fmtDate(row.executed_at)}`"
                    class="text-[11px] px-1.5 py-0.5 rounded-input border border-surface-border dark:border-surface-dark-border bg-surface dark:bg-surface-dark text-text-main dark:text-text-dark-main focus:ring-1 focus:ring-primary outline-none"
                  >
                    <option v-for="d in decisionsFor(row)" :key="d.value" :value="d.value">{{ d.label }}</option>
                  </select>
                </div>
              </td>
              <td class="py-2 pr-2 align-top text-right text-text-body dark:text-text-dark-body">{{ row.amount }}</td>
              <td class="py-2 pr-2 align-top text-right text-text-body dark:text-text-dark-body">{{ row.price_per_unit }}</td>
              <td class="py-2 align-top text-right text-text-body dark:text-text-dark-body">{{ row.fees }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- BANK -->
      <template v-else>
      <!-- An account no bank feeds: its operations are its balance. -->
      <p v-if="bankTransactions.length && balanceAfter !== null && preview?.bank_balance_after_date" class="mb-3 text-sm text-text-body dark:text-text-dark-body">
        Solde après import au {{ fmtDate(preview.bank_balance_after_date) }} :
        <strong class="text-text-main dark:text-text-dark-main tabular-nums">{{ euros(balanceAfter) }}</strong>
      </p>
      <!-- The file reaches over the opening balance: it is carried back, never dropped. -->
      <div
        v-if="preview?.bank_carried"
        class="mb-4 p-3 rounded-card border border-info/30 bg-info/5 text-sm text-text-body dark:text-text-dark-body"
      >
        <p class="font-medium text-text-main dark:text-text-dark-main">
          Le fichier remonte avant le solde d'ouverture du {{ fmtDate(preview.bank_carried.day) }}
          ({{ euros(preview.bank_carried.amount) }})
        </p>
        <p class="mt-1 text-xs">
          Ce solde est conservé : l'ajustement passe au {{ fmtDate(preview.bank_carried.to_day) }} pour
          <span class="tabular-nums">{{ euros(preview.bank_carried.to_amount) }}</span>, ce qui laisse le solde du
          {{ fmtDate(preview.bank_carried.day) }} inchangé. Si le fichier commence à l'ouverture du compte, supprimez
          ensuite cet ajustement dans la liste des opérations.
        </p>
      </div>
      <div
        v-if="preview?.bank_replaced?.length"
        class="mb-4 p-3 rounded-card border border-info/30 bg-info/5 text-sm text-text-body dark:text-text-dark-body"
      >
        <p class="font-medium text-text-main dark:text-text-dark-main">
          {{ preview.bank_replaced.length }} ajustement(s) remplacé(s) par les opérations du fichier
        </p>
        <ul class="mt-1 space-y-0.5 text-xs">
          <li v-for="(e, i) in preview.bank_replaced" :key="i" class="flex justify-between gap-3">
            <span>{{ fmtDate(e.day) }}<template v-if="e.label"> · {{ e.label }}</template></span>
            <span class="tabular-nums whitespace-nowrap">{{ Number(e.amount) > 0 ? '+' : '' }}{{ euros(e.amount) }}</span>
          </li>
        </ul>
      </div>
      <!-- Linked account: the curve the movements draw up to the bank's history -->
      <p
        v-if="bankTransactions.length && bankCurve"
        class="mb-4 text-sm text-text-muted dark:text-text-dark-muted"
      >
        Courbe reconstruite du {{ fmtDate(bankCurve.start_date) }} au
        {{ fmtDate(bankCurve.end_date) }} pour rejoindre celle de la banque —
        solde final
        <strong class="text-text-main dark:text-text-dark-main tabular-nums">{{ euros(bankCurve.closing_balance) }}</strong>
      </p>

      <!-- Movements -->
      <div class="overflow-x-auto -mx-6 px-6">
        <table class="w-full text-sm border-collapse">
          <thead>
            <tr class="border-b border-surface-border dark:border-surface-dark-border text-left">
              <th class="py-2 pr-2 font-medium text-text-muted dark:text-text-dark-muted">Date</th>
              <th class="py-2 pr-2 font-medium text-text-muted dark:text-text-dark-muted">Libellé</th>
              <th class="py-2 font-medium text-text-muted dark:text-text-dark-muted text-right">Montant</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(t, i) in bankTransactionsShown" :key="i"
                class="border-b border-surface-border/50 dark:border-surface-dark-border/50"
                :class="{ 'opacity-50': t.is_duplicate || t.excluded }">
              <td class="py-2 pr-2 whitespace-nowrap text-text-body dark:text-text-dark-body">{{ fmtDate(t.day) }}</td>
              <td class="py-2 pr-2 text-text-body dark:text-text-dark-body">
                {{ t.label || '—' }}
                <span
                  v-if="t.status && ROW_STATUS_BADGES[t.status]"
                  :class="['ml-1 inline-block px-1.5 py-0.5 rounded-badge text-[10px] font-semibold', ROW_STATUS_BADGES[t.status]!.tone]"
                  :title="ROW_STATUS_BADGES[t.status]!.title"
                >
                  {{ ROW_STATUS_BADGES[t.status]!.label }}
                </span>
                <label v-if="t.status === 'ambiguous'" class="mt-1 flex items-center gap-1.5 text-xs text-warning cursor-pointer">
                  <input v-model="t.excluded" type="checkbox" class="w-3.5 h-3.5 rounded accent-primary" />
                  Déjà enregistrée : l'exclure de l'import
                </label>
              </td>
              <!-- The sign was consumed into `direction` server-side; put it back
                   so the row reads like the statement it came from. -->
              <td
                class="py-2 text-right whitespace-nowrap tabular-nums"
                :class="t.direction === 'CRDT' ? 'text-success' : 'text-text-body dark:text-text-dark-body'"
              >
                {{ t.direction === 'CRDT' ? '+' : '−' }}{{ Number(t.amount).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) }} €
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      </template>

      <!-- Options -->
      <div class="mt-4 space-y-2">
        <label v-if="props.category === 'crypto'" class="flex items-center gap-2 text-sm cursor-pointer">
          <input v-model="skipDuplicates" type="checkbox" class="w-4 h-4 rounded accent-primary" />
          <span class="text-text-body dark:text-text-dark-body">Ignorer les doublons déjà importés</span>
        </label>
        <p v-else-if="props.category === 'stock'" class="text-sm text-text-muted dark:text-text-dark-muted">
          Une ligne semblable à une ligne déjà enregistrée (même jour, même actif, même quantité, prix à 1 % près)
          se règle ci-dessus. Rien n'est supprimé : remplacer réécrit la ligne existante avec celle du fichier.
        </p>
        <p v-else-if="linkedTarget" class="text-sm text-text-muted dark:text-text-dark-muted">
          La courbe du compte est reconstruite sur la période couverte par le fichier ; en dehors,
          rien n'est touché. Les opérations déjà connues sont ignorées : réimporter le même relevé
          ne crée pas de doublon.
        </p>
        <p v-else class="text-sm text-text-muted dark:text-text-dark-muted">
          Le solde et la courbe du compte sont recalculés à partir de toutes ses opérations.
          Les opérations déjà connues sont ignorées : réimporter le même relevé ne crée pas de doublon.
        </p>
      </div>
    </template>

    <!-- ── STEP 4: Result ──────────────────────────────── -->
    <template v-else>
      <BaseAlert variant="success" class="mb-4">Import terminé avec succès !</BaseAlert>
      <div class="text-sm text-text-body dark:text-text-dark-body space-y-1">
        <p><strong>{{ result.imported }}</strong> élément(s) importé(s)</p>
        <p v-if="result.groups !== null"><strong>{{ result.groups }}</strong> opération(s) traitée(s)</p>
        <p v-if="result.skipped > 0" class="text-text-muted dark:text-text-dark-muted">{{ result.skipped }} doublon(s) ignoré(s)</p>
        <p v-if="result.coveredByBank > 0" class="text-text-muted dark:text-text-dark-muted">{{ result.coveredByBank }} opération(s) déjà fournie(s) par la banque ignorée(s)</p>
        <p v-if="result.replaced > 0" class="text-text-muted dark:text-text-dark-muted">
          {{ result.replaced }} {{ props.category === 'stock' ? 'ligne(s) existante(s) remplacée(s)' : 'ajustement(s) remplacé(s)' }}
        </p>
        <p v-if="result.provisions > 0" class="text-text-muted dark:text-text-dark-muted">{{ result.provisions }} provision(s) automatique(s) recalculée(s)</p>
      </div>
    </template>

    <!-- ── Footer ──────────────────────────────────────── -->
    <template #footer>
      <template v-if="step === 'source'">
        <BaseButton variant="outline" @click="handleClose">Annuler</BaseButton>
        <BaseButton :disabled="!csvContent || !selectedSourceId || !selectableAccounts.length || isLoading" :loading="isLoading" @click="goFromSource">
          {{ needsMapping ? 'Configurer les colonnes' : 'Aperçu' }}
        </BaseButton>
      </template>
      <template v-else-if="step === 'mapping'">
        <BaseButton variant="outline" @click="step = 'source'">Retour</BaseButton>
        <BaseButton :disabled="!mappingReady || isLoading" :loading="isLoading" @click="runPreview">
          Aperçu
        </BaseButton>
      </template>
      <template v-else-if="step === 'review'">
        <BaseButton variant="outline" @click="step = needsMapping ? 'mapping' : 'source'">Retour</BaseButton>
        <BaseButton :disabled="!canConfirm || isLoading" :loading="isLoading" @click="runConfirm">Importer</BaseButton>
      </template>
      <template v-else>
        <BaseButton @click="handleClose">Fermer</BaseButton>
      </template>
    </template>
  </BaseModal>
</template>
