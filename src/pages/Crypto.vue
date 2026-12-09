<script setup lang="ts">
import { AlertCircle, ArrowLeftRight, BarChart3, Camera, Check, ChevronLeft, ChevronRight, Circle, Pencil, Plus, RefreshCw, Upload } from 'lucide-vue-next'

import { onMounted, ref, reactive, computed, watch, toRef } from 'vue'
import { apiClient } from '@/api/client'
import { useCryptoStore } from '@/stores/crypto'
import { useSettingsStore } from '@/stores/settings'
import { useBankStore } from '@/stores/bank'
import { useHistoryGranularity } from '@/composables/useHistoryGranularity'
import { useCarousel } from '@/composables/useCarousel'
import { useStatsPager, type SummaryStatItem } from '@/composables/useStatsPager'
import { useConfirm } from '@/composables/useConfirm'
import { useFormatters } from '@/composables/useFormatters'
import { hideNegligibleAccounts } from '@/utils/chartSeries'
import { datetimeLocalToIso, isoToDatetimeLocal, nowDatetimeLocal } from '@/utils/datetime'
import { usePrivacyMode } from '@/composables/usePrivacyMode'
import { useDarkMode } from '@/composables/useDarkMode'
import PageHeader from '@/components/PageHeader.vue'
import {
  BaseCard, BaseButton, BaseAddButton, BaseInput, BaseSelect, BaseModal,
  BaseSpinner, BaseAlert, BaseEmptyState, BaseBadge, BaseAutocomplete, BaseSegmentedControl,
  ChartPerformanceBadge,
} from '@/components'
import CsvImportModal from '@/components/modals/CsvImportModal.vue'
import BinanceImportModal from '@/components/imports/BinanceImportModal.vue'
import ImportMenu, { type ImportMenuItem } from '@/components/imports/ImportMenu.vue'
import PlatformImportModal from '@/components/imports/PlatformImportModal.vue'
import PhotoImportModal from '@/components/modals/PhotoImportModal.vue'
import AssetPriceModal from '@/components/modals/AssetPriceModal.vue'
import HistoryLineChart from '@/components/charts/HistoryLineChart.vue'
import AllocationDonutChart from '@/components/charts/AllocationDonutChart.vue'
import type {
  AccountHistorySnapshotResponse,
  CryptoAccountCreate,
  CryptoAtomicTransactionType,
  CryptoCompositeTransactionType,
  CryptoCompositeTransactionCreate,
  CrossAccountTransferCreate,
  CryptoTransactionUpdate,
  TransactionResponse,
  AssetSearchResult,
  CryptoCompositeBulkItem,
  AccountSummaryResponse,
  PositionResponse,
} from '@/types'
import {
  type CryptoUiTransactionType,
  isFiatSymbol,
  toCompositeApiType,
} from '@/utils/cryptoTransactionTypes'
import CryptoAccountDetail from '@/components/crypto/CryptoAccountDetail.vue'
import CryptoSummaryStats from '@/components/crypto/CryptoSummaryStats.vue'
import { previousSnapshotPrices } from '@/utils/cryptoPositions'
import { toastWhileSet } from '@/composables/useToast'

const crypto = useCryptoStore()
toastWhileSet(toRef(crypto, 'error'))
const settingsStore = useSettingsStore()
const bank = useBankStore()
const { formatCurrency, formatPercent, formatDate, formatDayMonth, profitLossClass } = useFormatters()
const { privacyMode, togglePrivacyMode, maskValue } = usePrivacyMode()
const { isDark } = useDarkMode()
const { confirmDialog } = useConfirm()

const isSingleMode = computed(
  () =>
    settingsStore.settings?.crypto_module_enabled === true &&
    settingsStore.settings?.crypto_mode === 'SINGLE',
)

// Vision providers (matches backend registry CAPABILITY_PRIORITY["vision"])
const VISION_PROVIDER_IDS = ['google', 'anthropic', 'openrouter']
const hasVisionProvider = computed(() => {
  const s = settingsStore.settings
  if (!s?.ai_feature_enabled) return false
  return (s.ai_providers ?? []).some(
    p => p.has_key && VISION_PROVIDER_IDS.includes(p.provider)
  )
})

function formatEur(value: number | string | null | undefined): string {
  return formatCurrency(value, 'EUR')
}

function maskAmount(value: number | string | null | undefined): string {
  return maskValue(formatEur(value))
}

function signedAmount(value: number | string | null | undefined): string {
  if (value == null) return maskAmount(value)
  return `${Number(value) > 0 ? '+' : ''}${maskAmount(value)}`
}

type TxFormType = CryptoUiTransactionType | CryptoAtomicTransactionType
type TxFormData = Omit<CryptoCompositeTransactionCreate, 'type'> & { type: TxFormType }

const showAccountModal = ref(false)
const showTxModal = ref(false)
const showCsvImportModal = ref(false)
const showBinanceImportModal = ref(false)
const showPlatformImportModal = ref(false)
const platformImportAccountId = ref('')
const showPhotoImportModal = ref(false)
const csvImportAccountId = ref<string | null>(null)
const showMobilePnlLabels = ref(false)
const binanceImportAccountId = ref<string | null>(null)
const photoImportAccountId = ref<string | null>(null)
const selectedAccountId = ref<string | null>(null)
const transferToAccountId = ref<string>('')
const accountTransactions = ref<TransactionResponse[]>([])
const activeDetailTab = ref<'positions' | 'history'>('positions')
const editingTxId = ref<string | null>(null)
const editingGroupUuid = ref<string | null>(null)
// A leg of a multi-row operation is deleted with its operation, from the history.
const editingLegOfOperation = computed(() =>
  editingGroupUuid.value != null
  && accountTransactions.value.filter((tx) => tx.group_uuid === editingGroupUuid.value).length > 1,
)
// The euro leg that says whose money entered: a deposit, or a gift. The
// proceeds of a sale are no money coming in and never change nature.
const editingCashLeg = computed<TransactionResponse | null>(() => {
  if (!editingTxId.value) return null
  const legs = editingGroupUuid.value
    ? accountTransactions.value.filter((tx) => tx.group_uuid === editingGroupUuid.value)
    : accountTransactions.value.filter((tx) => tx.id === editingTxId.value)
  if (legs.some((tx) => tx.type === 'SPEND' && !isFiatSymbol(tx.asset_key))) return null
  const cash = legs.filter((tx) => (tx.type === 'DEPOSIT' || tx.type === 'GIFT') && tx.asset_key === 'EUR')
  return cash.length === 1 ? cash[0]! : null
})
const cashNature = ref<'DEPOSIT' | 'GIFT'>('DEPOSIT')
const cashNatureOptions = [
  { label: 'Mon argent · Dépôt', value: 'DEPOSIT' },
  { label: 'Offert · Cadeau', value: 'GIFT' },
]
const editingAccountId = ref<string | null>(null)
type CryptoChartSlide = 'evolution' | 'allocation' | 'pnl' | 'cumulative_pnl'
const chartSlides: Array<{ key: CryptoChartSlide; label: string }> = [
  { key: 'evolution', label: 'Évolution' },
  { key: 'allocation', label: 'Répartition' },
  { key: 'pnl', label: 'P/L journalier' },
  { key: 'cumulative_pnl', label: 'P/L cumulé' },
]
const {
  current: chartSlide,
  currentLabel: chartSlideLabel,
  next: nextChartSlide,
  prev: prevChartSlide,
  swipeHandlers: chartSwipe,
} = useCarousel(chartSlides)

/** Non-blocking balance warning shown after a transaction is created. */
const txWarning = ref<string | null>(null)
toastWhileSet(txWarning, 'warning')
/** Informational message shown after a transaction is created. */
const txInfo = ref<string | null>(null)
toastWhileSet(txInfo, 'info')
/** Inline validation error shown inside the transaction modal. */
const txFormError = ref<string | null>(null)
/** Inline validation error shown inside the account modal. */
const accountFormError = ref<string | null>(null)

// Bank deduction state for DEPOSIT. Off unless ticked: an imported statement replaces
// the entry it books only on the exact day and amount, a day apart it counts twice.
const deductFromBank = ref(false)
const selectedBankAccountId = ref<string | null>(null)

/**
 * The bank accounts a euro movement can be booked against, current accounts first.
 *
 * Euro ones only: the deduction (and the credit, on a withdrawal) books the euro
 * amount as an operation of the account, and converting here would put a rate
 * the app cannot vouch for into its balance (see docs/currencies.md in the API).
 * Never a synchronised one either: its balance is the bank's, and the transfer
 * shows up there on the next sync — booking it here as well would count it twice.
 */
// Current accounts only: a savings account (Livret A, LDD, PEL…) pays out to
// its holder's current account, never to a broker or an exchange.
const sortedBankAccounts = computed(() =>
  (bank.summary?.accounts ?? []).filter((a) => a.currency === 'EUR' && !a.is_linked && a.account_type === 'CHECKING'),
)

const searchResults = ref<(AssetSearchResult & { _source?: 'known' | 'api' })[]>([])
const isSearching = ref(false)
const searchQuery = ref('')

const searchResultsQuote = ref<(AssetSearchResult & { _source?: 'known' | 'api' })[]>([])
const isSearchingQuote = ref(false)
const searchQueryQuote = ref('')

const modalPositions = ref<PositionResponse[]>([])

interface CryptoAssetOption {
  symbol: string
  asset_key: string | null
  name: string | null
  _source: 'known' | 'api'
}

/** Crypto asset options restricted to positions the user currently holds in this account */
const ownedAssetOptions = computed((): CryptoAssetOption[] => {
  if (!modalPositions.value) return []
  return modalPositions.value
    .filter(p => p.asset_key !== 'EUR' && Number(p.total_amount) > 0)
    .map(p => ({
      symbol: p.symbol ?? p.asset_key ?? '',
      asset_key: p.asset_key ?? null,
      name: p.name ?? null,
      _source: 'known' as const,
    }))
    .sort((a, b) => (a.name ?? a.symbol).localeCompare(b.name ?? b.symbol))
})

const knownAssetOptions = computed((): CryptoAssetOption[] => {
  const seen = new Map<string, CryptoAssetOption>()

  // 1. Add all currently owned cryptos from this account first
  for (const pos of ownedAssetOptions.value) {
    const key = pos.asset_key || pos.symbol
    if (key && !seen.has(key)) {
      seen.set(key, {
        symbol: pos.symbol,
        asset_key: pos.asset_key,
        name: pos.name,
        _source: 'known',
      })
    }
  }

  // 2. Add other cryptos from the transactions history
  for (const tx of crypto.transactions) {
    if (tx.asset_key === 'EUR') continue
    const key = tx.asset_key || tx.symbol
    if (key && !seen.has(key)) {
      seen.set(key, {
        symbol: tx.symbol || key,
        asset_key: tx.asset_key || key,
        name: tx.name,
        _source: 'known',
      })
    }
  }

  const isOwned = (asset: CryptoAssetOption) => {
    return ownedAssetOptions.value.some(o =>
      (asset.asset_key && o.asset_key === asset.asset_key) ||
      (asset.symbol && o.symbol === asset.symbol)
    )
  }

  return Array.from(seen.values())
    .sort((a, b) => {
      const aOwned = isOwned(a)
      const bOwned = isOwned(b)
      if (aOwned && !bOwned) return -1
      if (!aOwned && bOwned) return 1
      return (a.name ?? a.symbol).localeCompare(b.name ?? b.symbol)
    })
})

const accountForm = reactive<CryptoAccountCreate>({
  name: '',
  platform: '',
  public_address: '',
  opened_at: null,
})

const txForm = reactive<TxFormData>({
  account_id: '',
  asset_key: '',
  name: '',
  type: 'BUY_FIAT',
  amount: 0,
  price_per_unit: 0,
  quote_asset_key: 'EUR',
  quote_amount: undefined,
  quote_price_per_unit: undefined,
  eur_amount: undefined,
  fee_included: true,
  fee_percentage: undefined,
  fee_eur: undefined,
  fee_asset_key: undefined,
  fee_amount: undefined,
  executed_at: nowDatetimeLocal(),
})

const quoteMode = ref<'EUR' | 'crypto'>('EUR')

const feeMode = ref<'none' | 'included' | 'separate' | 'token'>('none')
const feeInputMode = ref<'eur' | 'percent'>('eur')

const showQuoteStep = computed(() => txForm.type === 'BUY_FIAT' || txForm.type === 'BUY_SPOT')
const showFeeStep = computed(() => txForm.type === 'BUY_FIAT' || txForm.type === 'BUY_SPOT' || txForm.type === 'EXIT' || txForm.type === 'SELL_TO_FIAT' || txForm.type === 'TRANSFER_TO_ACCOUNT')

const wizardStep = ref(1)
const WIZARD_STEPS = 3
const wizardVisibleSteps = computed(() => {
  if (txForm.type === 'BUY_FIAT' || txForm.type === 'BUY_SPOT') return 3
  if (txForm.type === 'EXIT' || txForm.type === 'SELL_TO_FIAT' || txForm.type === 'TRANSFER_TO_ACCOUNT') return 2 // step1 + fee (skip quote)
  return 1
})
const isLastStep = computed(() =>
  wizardStep.value === 3 || wizardVisibleSteps.value === 1
)

watch(() => txForm.type, async (newType) => {
  wizardStep.value = 1
  feeMode.value = 'none'
  feeInputMode.value = 'eur'
  if (newType === 'BUY_FIAT') {
    quoteMode.value = 'EUR'
    txForm.quote_asset_key = 'EUR'
  } else if (newType === 'BUY_SPOT') {
    quoteMode.value = 'crypto'
    txForm.quote_asset_key = ''
    txForm.price_per_unit = 0
  } else if (newType === 'GIFT_FIAT') {
    txForm.asset_key = 'EUR'
    searchQuery.value = ''
    searchResults.value = []
  } else if (newType === 'FIAT_DEPOSIT' || newType === 'FIAT_WITHDRAW') {
    txForm.asset_key = 'EUR'
    searchQuery.value = ''
    searchResults.value = []
    // Pre-load bank accounts for the deduction option
    if (newType === 'FIAT_DEPOSIT' || newType === 'FIAT_WITHDRAW') {
      deductFromBank.value = false
      await bank.fetchAccounts()
      selectedBankAccountId.value = sortedBankAccounts.value[0]?.id ?? null
    }
  } else if (txForm.asset_key === 'EUR') {
    txForm.asset_key = ''
  }
})

const calculatedPricePerUnit = computed((): number | null => {
  if (txForm.type !== 'BUY_FIAT') return null
  const qty = Number(txForm.amount)
  const qAmt = Number(txForm.quote_amount)
  if (!qty || !qAmt) return null
  return qAmt / qty
})

function eurBaseAmount(): number {
  if (txForm.type === 'BUY_FIAT') return Number(txForm.quote_amount || 0)
  if (txForm.type === 'BUY_SPOT') return (Number(txForm.price_per_unit) || 0) * (Number(txForm.amount) || 0)
  if (txForm.type === 'TRANSFER_TO_ACCOUNT') {
    const sym = (txForm.asset_key || '').toUpperCase()
    const pos = crypto.currentAccount?.positions?.find((p) => p.asset_key.toUpperCase() === sym)
    const pru = pos?.average_buy_price ?? 0
    return (Number(txForm.amount) || 0) * pru
  }
  return Number(txForm.eur_amount || 0)
}

function onFeePercentageInput(val: string | number): void {
  const num = val !== '' && val != null ? Number(val) : undefined
  txForm.fee_percentage = num != null && num >= 0 ? num : undefined
  if (num && num > 0) {
    const base = eurBaseAmount()
    if (base > 0) {
      txForm.fee_eur = Number((base * num / 100).toFixed(8))
    }
  } else {
    txForm.fee_eur = undefined
  }
}

function onFeeEurInput(val: string | number): void {
  const num = val !== '' && val != null ? Number(val) : undefined
  txForm.fee_eur = num != null && num >= 0 ? num : undefined
  if (num && num > 0) {
    const base = eurBaseAmount()
    if (base > 0) {
      txForm.fee_percentage = Number((num / base * 100).toFixed(4))
    }
  } else {
    txForm.fee_percentage = undefined
  }
}

const feeActiveValue = computed((): string => {
  if (feeInputMode.value === 'eur') {
    return txForm.fee_eur != null ? String(txForm.fee_eur) : ''
  }
  return txForm.fee_percentage != null ? String(txForm.fee_percentage) : ''
})

const feeDisplayValue = ref<string>(feeActiveValue.value)
watch(feeActiveValue, (val) => {
  const parsed = parseFloat(feeDisplayValue.value.replace(',', '.'))
  const incoming = parseFloat(val)
  if (parsed !== incoming) {
    feeDisplayValue.value = val
  }
})

const feeConversionDisplay = computed((): string | null => {
  if (feeInputMode.value === 'eur') {
    if (txForm.fee_percentage != null && Number(txForm.fee_percentage) > 0) {
      return `${Number(txForm.fee_percentage).toLocaleString('fr-FR', { maximumFractionDigits: 4 })}\u00a0%`
    }
  } else {
    if (txForm.fee_eur != null && Number(txForm.fee_eur) > 0) {
      return `${Number(txForm.fee_eur).toLocaleString('fr-FR', { maximumFractionDigits: 2 })}\u00a0€`
    }
  }
  return null
})

function onUnifiedFeeInput(val: string): void {
  feeDisplayValue.value = val
  // Skip conversion for pure intermediary states
  if (val === '' || val === '-' || val.endsWith('.') || val.endsWith(',')) return
  if (feeInputMode.value === 'eur') {
    onFeeEurInput(val)
  } else {
    onFeePercentageInput(val)
  }
}

const previewPru = computed((): number | null => {
  const qty = Number(txForm.amount)
  if (!qty) return null

  let baseEur = 0
  if (txForm.type === 'BUY_FIAT') {
    baseEur = Number(txForm.quote_amount || 0)
  } else if (txForm.type === 'BUY_SPOT') {
    baseEur = (Number(txForm.price_per_unit) || 0) * qty
  } else {
    baseEur = Number(txForm.eur_amount || 0)
  }

  if (!baseEur) return null
  const feeEur = feeMode.value === 'separate' ? Number(txForm.fee_eur || 0) : 0
  return (baseEur + feeEur) / qty
})

type HistoricalPriceRequestSnapshot = {
  requestId: number
  type: TxFormType
  assetKey: string
  executedAt: string
  amount: number
}

const historicalPriceRequestSeq = ref(0)

function clearHistoricalAutoFillFields(type: TxFormType = txForm.type): void {
  if (type === 'BUY_FIAT') {
    txForm.quote_amount = undefined
    return
  }

  if (type === 'SELL_TO_FIAT' || type === 'CRYPTO_DEPOSIT' || type === 'GIFT') {
    txForm.eur_amount = undefined
    return
  }

  txForm.price_per_unit = undefined
}

function buildHistoricalPriceSnapshot(): HistoricalPriceRequestSnapshot | null {
  const assetKey = txForm.asset_key.trim().toUpperCase()
  if (!assetKey || !txForm.executed_at) return null

  return {
    requestId: ++historicalPriceRequestSeq.value,
    type: txForm.type,
    assetKey,
    executedAt: txForm.executed_at,
    amount: Number(txForm.amount) || 1,
  }
}

async function fetchAndApplyHistoricalPrice(snapshot: HistoricalPriceRequestSnapshot): Promise<void> {
  const price = await crypto.getMarketPrice(snapshot.assetKey, snapshot.executedAt.slice(0, 10))
  const currentSnapshotKey = [
    txForm.type,
    txForm.asset_key.trim().toUpperCase(),
    txForm.executed_at,
    Number(txForm.amount) || 1,
  ].join('|')
  const requestedSnapshotKey = [snapshot.type, snapshot.assetKey, snapshot.executedAt, snapshot.amount].join('|')

  if (snapshot.requestId !== historicalPriceRequestSeq.value) return
  if (currentSnapshotKey !== requestedSnapshotKey) return

  if (price === null) {
    clearHistoricalAutoFillFields(snapshot.type)
    return
  }

  const qty = snapshot.amount || 1
  if (snapshot.type === 'BUY_FIAT') {
    txForm.quote_amount = Number((price * qty).toFixed(2))
    return
  }

  if (snapshot.type === 'SELL_TO_FIAT' || snapshot.type === 'CRYPTO_DEPOSIT' || snapshot.type === 'GIFT') {
    txForm.eur_amount = Number((price * qty).toFixed(2))
    return
  }

  txForm.price_per_unit = Number(price.toFixed(4))
}

watch(
  () => [txForm.type, txForm.asset_key, txForm.executed_at, txForm.amount],
  () => {
    if (wizardStep.value !== 1) return
    historicalPriceRequestSeq.value += 1
    clearHistoricalAutoFillFields()
  },
)

function nextWizardStep(): void {
  if (wizardStep.value === 1 && txForm.asset_key && txForm.executed_at) {
    const snapshot = buildHistoricalPriceSnapshot()
    if (snapshot) {
      clearHistoricalAutoFillFields(snapshot.type)
      void fetchAndApplyHistoricalPrice(snapshot).catch((error) => {
        console.error('Failed to auto-fetch historical price', error)
      })
    }
  }

  if (wizardStep.value === 1 && showFeeStep.value && !showQuoteStep.value) {
    wizardStep.value = 3
  } else if (wizardStep.value < WIZARD_STEPS) {
    wizardStep.value++
  }
}

function prevWizardStep(): void {
  if (wizardStep.value === 3 && !showQuoteStep.value) {
    wizardStep.value = 1
  } else if (wizardStep.value > 1) {
    wizardStep.value--
  }
}

function clearFeeLeg(): void {
  txForm.fee_eur = undefined
  txForm.fee_percentage = undefined
  txForm.fee_included = true
  txForm.fee_asset_key = undefined
  txForm.fee_amount = undefined
  feeInputMode.value = 'eur'
}

const txTypeOptions = computed(() => {
  const base = [
    { label: 'Achat · EUR → Crypto', value: 'BUY_FIAT' },
    { label: 'Swap · Crypto ↔ Crypto', value: 'BUY_SPOT' },
    { label: 'Récompense · Staking / Intérêts', value: 'REWARD' },
    ...(autoDeposits.value ? [] : [{ label: 'Dépôt · EUR → Exchange', value: 'FIAT_DEPOSIT' }]),
    { label: 'Retrait · Exchange → Banque', value: 'FIAT_WITHDRAW' },
    { label: 'Dépôt · Crypto avec PRU', value: 'CRYPTO_DEPOSIT' },
    { label: 'Cadeau · Crypto offerte', value: 'GIFT' },
    { label: 'Cadeau · Euros offerts', value: 'GIFT_FIAT' },
    { label: 'Frais · Gaz on-chain', value: 'FEE' },
    { label: 'Vente · Crypto → EUR', value: 'SELL_TO_FIAT' },
    { label: 'Sortie · Don / Envoi hors périmètre', value: 'EXIT' },
  ]
  if (!isSingleMode.value) {
    base.push({ label: 'Transfert · Vers un autre portefeuille', value: 'TRANSFER_TO_ACCOUNT' })
  }
  return base
})

const txTypeDescriptions: Record<string, string> = {
  BUY_FIAT: 'Achat de crypto avec des euros depuis un exchange.',
  BUY_SPOT: 'Échange d\'une crypto contre une autre (swap).',
  REWARD: 'Crypto reçue via staking, intérêts ou récompense.',
  FIAT_DEPOSIT: 'Dépôt d\'euros sur un compte exchange.',
  FIAT_WITHDRAW: 'Transfert d\'euros de l\'exchange vers votre compte bancaire.',
  GIFT: 'Crypto reçue sans l\'avoir payée : parrainage, don d\'un proche. Sa valeur du jour devient son prix de revient, sans compter dans le P/L ni dans les versements.',
  GIFT_FIAT: 'Euros offerts par la plateforme ou reçus en don. Ajoutés aux liquidités, sans compter dans le P/L ni dans les versements.',
  CRYPTO_DEPOSIT: 'Réception de crypto achetée hors périmètre. Enregistre un dépôt EUR, un achat crypto et une sortie EUR pour refléter l\'investissement réel.',
  FEE: 'Frais de réseau payés on-chain (ex : gaz Ethereum).',
  SELL_TO_FIAT: 'Vente de crypto contre une devise fiat (ex: EUR).',
  EXIT: 'Don, envoi ou perte — aucune contrepartie EUR, valeur de cession nulle.',
  TRANSFER_TO_ACCOUNT: 'Déplacement de crypto vers un autre de vos portefeuilles — neutre fiscalement.',
}

const isFiatWithdraw = computed(() => txForm.type === 'FIAT_WITHDRAW' && isFiatSymbol(txForm.asset_key || ''))

watch(isFiatWithdraw, async (enabled) => {
  if (!enabled) return
  deductFromBank.value = false
  await bank.fetchAccounts()
  if (!selectedBankAccountId.value) {
    selectedBankAccountId.value = sortedBankAccounts.value[0]?.id ?? null
  }
})

function openCreateAccount(): void {
  accountFormError.value = null
  editingAccountId.value = null
  accountForm.name = ''
  accountForm.platform = ''
  accountForm.public_address = ''
  accountForm.opened_at = null
  showAccountModal.value = true
}

function openEditAccount(account: any): void {
  accountFormError.value = null
  editingAccountId.value = account.id
  accountForm.name = account.name
  accountForm.platform = account.platform || ''
  accountForm.public_address = account.public_address || ''
  accountForm.opened_at = account.opened_at ?? null
  showAccountModal.value = true
}

function checkDateValid(dateStr: string | null | undefined): string | null {
  if (!dateStr) return null;
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return "Date invalide.";
  if (d.getFullYear() < 2000) return "La date ne peut pas être avant l'année 2000.";
  if (d > new Date()) return "La date ne peut pas être dans le futur.";
  return null;
}

async function handleSubmitAccount(): Promise<void> {
  const dateErr = checkDateValid(accountForm.opened_at)
  if (dateErr) {
    accountFormError.value = dateErr
    return
  }
  accountFormError.value = null
  showAccountModal.value = false
  let result
  if (editingAccountId.value) {
    result = await crypto.updateAccount(editingAccountId.value, { ...accountForm })
  } else {
    result = await crypto.createAccount({ ...accountForm })
  }
  if (result) {
    await reloadChartsAfterMutation(editingAccountId.value ?? result.id)
  }
}

async function openAddTransaction(accountId: string): Promise<void> {
  txWarning.value = null
  txInfo.value = null
  txFormError.value = null
  editingTxId.value = null
  txForm.account_id = accountId
  txForm.asset_key = ''
  txForm.name = ''
  txForm.type = 'BUY_FIAT'
  txForm.amount = 0
  txForm.price_per_unit = undefined
  txForm.quote_asset_key = 'EUR'
  txForm.quote_amount = undefined
  txForm.quote_price_per_unit = undefined
  txForm.eur_amount = undefined
  txForm.fee_included = true
  txForm.fee_percentage = undefined
  txForm.fee_eur = undefined
  txForm.fee_asset_key = undefined
  txForm.fee_amount = undefined
  feeMode.value = 'none'
  txForm.executed_at = nowDatetimeLocal()
  txForm.tx_hash = undefined
  txForm.notes = undefined
  searchQuery.value = ''

  // Load the target account's positions for the modal in background without expanding the card in the UI
  try {
    if (selectedAccountId.value === accountId && crypto.currentAccount) {
      modalPositions.value = crypto.currentAccount.positions ?? []
    } else {
      const summary = await apiClient.get<AccountSummaryResponse>(`/crypto/accounts/${accountId}?db_only=true`)
      modalPositions.value = summary.positions ?? []
    }
  } catch (e) {
    console.error('Error loading positions for crypto modal:', e)
    modalPositions.value = []
  }

  // Pre-populate searchResults (options for main autocomplete) with owned assets
  searchResults.value = ownedAssetOptions.value.map(k => ({
    symbol: k.symbol,
    asset_key: k.asset_key,
    name: k.name,
    exchange: null,
    type: null,
    currency: null,
    _source: k._source
  })).slice(0, 10)

  searchQueryQuote.value = ''
  searchResultsQuote.value = []
  quoteMode.value = 'EUR'
  wizardStep.value = 1
  transferToAccountId.value = ''
  showTxModal.value = true
}

function openCsvImport(accountId?: string): void {
  csvImportAccountId.value = accountId ?? crypto.accounts[0]?.id ?? null
  showCsvImportModal.value = true
}

function openBinanceImport(accountId?: string): void {
  binanceImportAccountId.value = accountId ?? crypto.accounts[0]?.id ?? null
  showBinanceImportModal.value = true
}

async function handleBinanceImported(): Promise<void> {
  showBinanceImportModal.value = false
  if (binanceImportAccountId.value) {
    await refreshAccountView(binanceImportAccountId.value)
    crypto.fetchTransactions()
    await reloadChartsAfterMutation(binanceImportAccountId.value)
  }
}

function openPlatformImport(accountId?: string): void {
  platformImportAccountId.value = accountId ?? crypto.accounts[0]?.id ?? ''
  showPlatformImportModal.value = true
}

async function handlePlatformImported(): Promise<void> {
  showPlatformImportModal.value = false
  if (platformImportAccountId.value) {
    await refreshAccountView(platformImportAccountId.value)
    crypto.fetchTransactions()
    await reloadChartsAfterMutation(platformImportAccountId.value)
  }
}

const IMPORT_MENU_ITEMS: ImportMenuItem[] = [
  { key: 'csv', label: 'CSV générique', icon: BarChart3 },
  { key: 'binance', label: 'Binance CSV', icon: Circle },
  { key: 'platform', label: 'Autres plateformes', icon: Upload },
]

function onImportMenuSelect(key: string, accountId?: string): void {
  if (key === 'csv') openCsvImport(accountId)
  else if (key === 'binance') openBinanceImport(accountId)
  else if (key === 'platform') openPlatformImport(accountId)
}

async function handleCsvImport(transactions: CryptoCompositeBulkItem[]): Promise<boolean> {
  if (!csvImportAccountId.value) return false

  const result = await crypto.bulkCompositeImportTransactions(csvImportAccountId.value, transactions)

  if (result) {
    showCsvImportModal.value = false
    await refreshAccountView(csvImportAccountId.value)
    crypto.fetchTransactions()
    await reloadChartsAfterMutation(csvImportAccountId.value)
    return true
  }
  return false
}

function openPhotoImport(accountId: string): void {
  photoImportAccountId.value = accountId
  showPhotoImportModal.value = true
}

async function handlePhotoImport(transactions: any[]): Promise<void> {
  if (!photoImportAccountId.value || transactions.length === 0) return

  // Single bulk request instead of N sequential ones; the backend reports
  // per-line failures so the user gets feedback instead of silent drops.
  const items: CryptoCompositeBulkItem[] = transactions.map((tx) => ({
    type: tx.type,
    asset_key: tx.asset_key,
    amount: Number(tx.amount),
    quote_asset_key: tx.quote_asset_key ?? undefined,
    quote_amount: tx.quote_amount ? Number(tx.quote_amount) : undefined,
    fee_included: false,
    fee_asset_key: tx.fee_asset_key ?? undefined,
    fee_amount: tx.fee_amount ? Number(tx.fee_amount) : undefined,
    executed_at: tx.executed_at,
    notes: tx.notes ?? undefined,
    tx_hash: tx.tx_hash ?? undefined,
  }))

  const result = await crypto.bulkCompositeImportTransactions(photoImportAccountId.value, items, 'photo')
  if (result) {
    txInfo.value = `${result.groups_count} opération(s) importée(s) depuis la photo.`
  }

  await refreshAccountView(photoImportAccountId.value)
  crypto.fetchTransactions()
  await reloadChartsAfterMutation(photoImportAccountId.value)
}

function openEditTransaction(tx: any): void {
  txFormError.value = null
  editingTxId.value = tx.id
  editingGroupUuid.value = tx.group_uuid || null
  txForm.account_id = selectedAccountId.value!
  txForm.asset_key = tx.asset_key
  txForm.name = tx.type === 'ANCHOR' ? 'Euro' : (tx.name || '')
  txForm.type = tx.type
  txForm.amount = tx.amount
  txForm.price_per_unit = tx.price_per_unit
  txForm.quote_asset_key = 'EUR'
  txForm.quote_amount = undefined
  txForm.quote_price_per_unit = undefined
  txForm.eur_amount = undefined
  txForm.fee_included = true
  txForm.fee_percentage = undefined
  txForm.fee_eur = undefined
  txForm.fee_asset_key = undefined
  txForm.fee_amount = undefined
  txForm.executed_at = isoToDatetimeLocal(tx.executed_at)
  cashNature.value = editingCashLeg.value?.type === 'GIFT' ? 'GIFT' : 'DEPOSIT'

  // Populate positions for the modal
  modalPositions.value = crypto.currentAccount?.positions ?? []

  searchQuery.value = tx.name || tx.asset_key
  searchResults.value = []
  showTxModal.value = true
}

let searchTimeout: ReturnType<typeof setTimeout> | null = null
async function handleSearchInput(value: string): Promise<void> {
  searchQuery.value = value
  
  const q = value.trim().toLowerCase()
  if (!q) {
    searchResults.value = ownedAssetOptions.value.map(k => ({
      symbol: k.symbol,
      asset_key: k.asset_key,
      name: k.name,
      exchange: null,
      type: null,
      currency: null,
      _source: k._source
    })).slice(0, 10)
    return
  }

  // Filter known/owned assets immediately (client-side)
  const knownMatches = knownAssetOptions.value.filter(a =>
    (a.symbol?.toLowerCase().includes(q) ?? false) ||
    (a.name?.toLowerCase().includes(q) ?? false) ||
    (a.asset_key?.toLowerCase().includes(q) ?? false)
  )

  // Decide whether to also call the API:
  // - fewer than 3 known matches AND at least 2 chars typed
  const needsApi = q.length >= 2 && knownMatches.length < 3

  if (!needsApi) {
    searchResults.value = knownMatches.map(k => ({
      symbol: k.symbol,
      asset_key: k.asset_key,
      name: k.name,
      exchange: null,
      type: null,
      currency: null,
      _source: k._source
    }))
    return
  }

  // Show known matches immediately, then append API results
  searchResults.value = knownMatches.map(k => ({
    symbol: k.symbol,
    asset_key: k.asset_key,
    name: k.name,
    exchange: null,
    type: null,
    currency: null,
    _source: k._source
  }))

  if (searchTimeout) clearTimeout(searchTimeout)
  isSearching.value = true
  
  searchTimeout = setTimeout(async () => {
    try {
      if (document.activeElement?.id !== 'crypto-tx-asset') return

      const apiRaw = await crypto.searchAssets(value)
      // Deduplicate: skip API results already covered by known assets or EUR
      const apiExtra = apiRaw
        .filter(r => r.symbol !== 'EUR' && r.asset_key !== 'EUR')
        .filter(r => !knownMatches.some(k =>
          (r.asset_key && r.asset_key === k.asset_key) || r.symbol === k.symbol
        ))
      
      if (document.activeElement?.id !== 'crypto-tx-asset') return
      searchResults.value = [...searchResults.value, ...apiExtra]
    } catch (error) {
      console.error('Search error:', error)
    } finally {
      isSearching.value = false
    }
  }, 300)
}

function handleSelectAsset(asset: AssetSearchResult): void {
  if (searchTimeout) {
    clearTimeout(searchTimeout)
    searchTimeout = null
  }
  isSearching.value = false

  txForm.asset_key = asset.asset_key || asset.symbol
  txForm.name = asset.name || asset.symbol
  searchQuery.value = formatAssetDisplay(asset)
  searchResults.value = []
}

let searchTimeoutQuote: ReturnType<typeof setTimeout> | null = null
async function handleSearchInputQuote(value: string): Promise<void> {
  searchQueryQuote.value = value
  
  const q = value.trim().toLowerCase()
  if (!q) {
    searchResultsQuote.value = ownedAssetOptions.value.map(k => ({
      symbol: k.symbol,
      asset_key: k.asset_key,
      name: k.name,
      exchange: null,
      type: null,
      currency: null,
      _source: k._source
    })).slice(0, 10)
    return
  }

  // Filter known/owned assets immediately (client-side)
  const knownMatches = knownAssetOptions.value.filter(a =>
    (a.symbol?.toLowerCase().includes(q) ?? false) ||
    (a.name?.toLowerCase().includes(q) ?? false) ||
    (a.asset_key?.toLowerCase().includes(q) ?? false)
  )

  const needsApi = q.length >= 2 && knownMatches.length < 3

  if (!needsApi) {
    searchResultsQuote.value = knownMatches.map(k => ({
      symbol: k.symbol,
      asset_key: k.asset_key,
      name: k.name,
      exchange: null,
      type: null,
      currency: null,
      _source: k._source
    }))
    return
  }

  // Show known matches immediately, then append API results
  searchResultsQuote.value = knownMatches.map(k => ({
    symbol: k.symbol,
    asset_key: k.asset_key,
    name: k.name,
    exchange: null,
    type: null,
    currency: null,
    _source: k._source
  }))

  if (searchTimeoutQuote) clearTimeout(searchTimeoutQuote)
  isSearchingQuote.value = true
  
  searchTimeoutQuote = setTimeout(async () => {
    try {
      if (document.activeElement?.id !== 'crypto-tx-quote') return

      const apiRaw = await crypto.searchAssets(value)
      // Deduplicate: skip API results already covered by known assets or EUR
      const apiExtra = apiRaw
        .filter(r => r.symbol !== 'EUR' && r.asset_key !== 'EUR')
        .filter(r => !knownMatches.some(k =>
          (r.asset_key && r.asset_key === k.asset_key) || r.symbol === k.symbol
        ))
      
      if (document.activeElement?.id !== 'crypto-tx-quote') return
      searchResultsQuote.value = [...searchResultsQuote.value, ...apiExtra]
    } catch {
      // keep current known matches on error
    } finally {
      isSearchingQuote.value = false
    }
  }, 300)
}

function handleSelectAssetQuote(asset: AssetSearchResult): void {
  if (searchTimeoutQuote) {
    clearTimeout(searchTimeoutQuote)
    searchTimeoutQuote = null
  }
  isSearchingQuote.value = false

  txForm.quote_asset_key = asset.symbol
  searchQueryQuote.value = formatAssetDisplay(asset)
  searchResultsQuote.value = []
}

const currentVisibleStep = computed(() => {
  if (wizardStep.value === 3 && !showQuoteStep.value) return 2
  return wizardStep.value
})

// With automatic deposits (Réglages › Modules) purchases are read as funded by
// deposits never entered, so the negative euro balance they leave stays out of sight.
const autoDeposits = computed(() => settingsStore.settings?.crypto_auto_deposits ?? false)
const accountPositions = computed(() =>
  (crypto.currentAccount?.positions ?? []).filter((pos) => !autoDeposits.value || Number(pos.total_amount) >= 0),
)

const fiatDepositNegativeEurBalance = computed<number | null>(() => {
  if (!showTxModal.value || txForm.type !== 'FIAT_DEPOSIT') return null
  if (!crypto.currentAccount || selectedAccountId.value !== txForm.account_id) return null

  const eurPosition = crypto.currentAccount.positions?.find((p) => p.asset_key === 'EUR')
  if (!eurPosition) return null

  const eurBalance = Number(eurPosition.total_amount ?? 0)
  if (!Number.isFinite(eurBalance) || eurBalance >= 0) return null
  return Math.abs(eurBalance)
})

const cryptoChartSeries = computed(() => {
  const totalHistory = applyGranularity(crypto.history)
  const accountSeries = hideNegligibleAccounts((crypto.accounts ?? [])
    .map((account) => ({
      name: account.name,
      history: applyGranularity(crypto.accountHistoryById[account.id] ?? []),
    }))
    .filter((series) => series.history.length > 0))

  // One wallet: the total is the same curve drawn twice.
  if ((crypto.accounts ?? []).length <= 1) {
    return accountSeries
  }

  const series = [{ name: 'Valeur totale', history: totalHistory }, ...accountSeries]
  return series.filter((line) => line.history.length > 0)
})

const priceChartAsset = ref<{ assetKey: string; name: string | null } | null>(null)

/** Open the price curve of one holding, with this wallet's trades marked on it. */
function openPriceChart(position: PositionResponse): void {
  priceChartAsset.value = {
    assetKey: position.asset_key,
    name: position.name || position.asset_key,
  }
}

const historyForAnalytics = computed<AccountHistorySnapshotResponse[]>(() => {
  const accountId = selectedAccountId.value
  if (accountId && crypto.accountHistoryById[accountId]?.length) {
    return [...crypto.accountHistoryById[accountId]].sort(
      (a, b) => new Date(a.snapshot_date).getTime() - new Date(b.snapshot_date).getTime(),
    )
  }

  return [...crypto.history].sort(
    (a, b) => new Date(a.snapshot_date).getTime() - new Date(b.snapshot_date).getTime(),
  )
})

const {
  granularity: historyGranularity,
  granularityOptions,
  applyGranularity,
} = useHistoryGranularity(() => historyForAnalytics.value)

/** The latest daily P/L, and the day of the snapshot it is measured from. */
function latestDailyPnlFromHistory(history: AccountHistorySnapshotResponse[]): { value: number; since: string | null } | null {
  for (let idx = history.length - 1; idx >= 0; idx -= 1) {
    const snapshot = history[idx]
    if (!snapshot) continue
    const dailyPnl = parsePnlValue(snapshot.daily_pnl)
    if (dailyPnl != null) return { value: dailyPnl, since: history[idx - 1]?.snapshot_date ?? null }
  }
  return null
}

const cryptoLatestDaily = computed(() => latestDailyPnlFromHistory(historyForAnalytics.value))
const cryptoLatestDailyPnl = computed<number | null>(() => cryptoLatestDaily.value?.value ?? null)

const priceReference = computed(() => {
  const accountId = selectedAccountId.value
  if (!accountId) return null
  return previousSnapshotPrices(crypto.accountHistoryById[accountId] ?? [], nowDatetimeLocal().slice(0, 10))
})

watch([selectedAccountId, isSingleMode], () => {
  resetCryptoSummaryStatsPage()
})

function parsePnlValue(value: unknown): number | null {
  if (value == null) return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

const cryptoDailyPnlPoints = computed<AccountHistorySnapshotResponse[]>(() => {
  const history = historyForAnalytics.value
  if (history.length <= 1) return []

  return history
    .slice(1)
    .map((point) => {
      const dailyPnl = parsePnlValue(point.daily_pnl)
      if (dailyPnl == null) return null
      return {
        ...point,
        total_value: dailyPnl,
      }
    })
    .filter((point): point is AccountHistorySnapshotResponse => point != null)
})

const cryptoCumulativePnlPoints = computed<AccountHistorySnapshotResponse[]>(() => {
  const history = historyForAnalytics.value
  if (history.length <= 1) return []

  return history
    .slice(1)
    .map((point) => {
      const cumulativePnl = parsePnlValue(point.cumulative_pnl)
      if (cumulativePnl == null) return null
      return {
        ...point,
        total_value: cumulativePnl,
      }
    })
    .filter((point): point is AccountHistorySnapshotResponse => point != null)
})

const cryptoDailyPnlAverage = computed<number | null>(() => {
  const dailyValues = cryptoDailyPnlPoints.value
    .map((point) => Number(point.total_value))
    .filter((value) => Number.isFinite(value))

  if (!dailyValues.length) return null

  const sum = dailyValues.reduce((acc, value) => acc + value, 0)
  return sum / dailyValues.length
})

const PNL_VIEWS = ['latent', 'realized', 'total'] as const
const pnlView = ref<(typeof PNL_VIEWS)[number]>('latent')
function cyclePnlView(): void {
  const i = PNL_VIEWS.indexOf(pnlView.value)
  pnlView.value = PNL_VIEWS[(i + 1) % PNL_VIEWS.length]!
}

// Same curation as Bourse: most relevant first (the first page is what fits
// above the fold), zero-valued tiles dropped.
const cryptoSummaryStats = computed<SummaryStatItem[]>(() => {
  const summary = crypto.currentAccount
  if (!summary) return []

  const invested = Number(summary.total_invested)
  const pct = (v: number | null) => (v != null && invested > 0 ? (Number(v) / invested) * 100 : null)
  const pnlByView = {
    latent: { label: 'P/L latent', short: 'latent', perfLabel: 'Perf. latente', value: summary.profit_loss, pct: summary.profit_loss_percentage },
    realized: { label: 'P/L réalisé', short: 'réalisé', perfLabel: 'Perf. réalisée', value: summary.realized_profit_loss, pct: pct(summary.realized_profit_loss) },
    total: { label: 'P/L total', short: 'total', perfLabel: 'Perf. totale', value: summary.total_profit_loss, pct: pct(summary.total_profit_loss) },
  } as const
  const pnl = pnlByView[pnlView.value]
  const otherPnl = PNL_VIEWS.filter((view) => view !== pnlView.value)
    .map((view) => `${pnlByView[view].short} ${signedAmount(pnlByView[view].value)}`)
    .join(' · ')

  const rawCash = Number(summary.cash_balance ?? 0)
  const cash = rawCash < 0 && autoDeposits.value ? 0 : rawCash
  const deposits = Number(summary.total_deposits ?? 0)
  const daily = cryptoLatestDaily.value
  const stats: SummaryStatItem[] = [
    { key: 'invested', label: 'Investi', value: maskAmount(summary.total_invested) },
    {
      key: 'current_value',
      label: 'Valeur actuelle',
      value: maskAmount(summary.current_value),
      // The curve adds positive cash to the holdings; say so, or the two never meet.
      note: cash > 0 ? `hors liquidités (${maskAmount(cash)})` : undefined,
    },
    {
      key: 'profit_loss',
      label: pnl.label,
      value: maskAmount(pnl.value),
      valueClass: profitLossClass(pnl.value),
      note: otherPnl,
      onSelect: cyclePnlView,
    },
    {
      key: 'performance',
      label: pnl.perfLabel,
      value: formatPercent(pnl.pct),
      valueClass: profitLossClass(pnl.pct),
      onSelect: cyclePnlView,
    },
  ]

  if (daily && daily.value !== 0) {
    stats.push({
      key: 'daily_pnl',
      label: daily.since ? `P/L depuis le ${formatDayMonth(daily.since)}` : 'P/L journalier',
      value: signedAmount(daily.value),
      valueClass: profitLossClass(daily.value),
    })
  }

  // Negative cash means buys were paid with money never recorded as deposited:
  // the deposits then read as a minimum, like a PEA's on Bourse.
  if (cash < 0) {
    stats.push({
      key: 'total_deposits',
      label: 'Apports',
      prefix: 'au moins',
      value: maskAmount(deposits - cash),
      note: deposits
        ? `${maskAmount(deposits)} saisis ; le solde en euros montre qu'il en manque`
        : 'aucun dépôt saisi ; le solde en euros montre ce minimum',
    })
  } else if (deposits) {
    stats.push({ key: 'total_deposits', label: 'Dépôts cumulés', value: maskAmount(deposits) })
  }
  if (Number(summary.total_withdrawals ?? 0)) {
    stats.push({ key: 'total_withdrawals', label: 'Retraits cumulés', value: maskAmount(summary.total_withdrawals) })
  }
  if (cash) {
    stats.push({ key: 'cash_balance', label: 'Liquidités', value: maskAmount(cash), note: cash < 0 ? 'apports non saisis' : undefined })
  }
  return stats
})

const {
  page: cryptoSummaryStatsPage,
  pages: cryptoSummaryStatPages,
  activeStats: activeCryptoSummaryStats,
  resetPage: resetCryptoSummaryStatsPage,
} = useStatsPager(cryptoSummaryStats)

const pnlChartSeries = computed(() => {
  const dailyPnlSeries = cryptoDailyPnlPoints.value

  if (!dailyPnlSeries.length) return []

  const average = cryptoDailyPnlAverage.value ?? 0
  const averageSeries = dailyPnlSeries.map((point) => ({
    ...point,
    total_value: average,
  }))

  return [
    { name: 'P/L journalier', history: dailyPnlSeries },
    { name: 'Moyenne journalière', history: averageSeries },
  ]
})

const allTimePnlChartSeries = computed(() => {
  const allTimePnlSeries = applyGranularity(cryptoCumulativePnlPoints.value)

  if (!allTimePnlSeries.length) return []

  return [
    { name: 'P/L cumulé', history: allTimePnlSeries },
  ]
})

const allocationSegments = computed(() => {
  const hasSelectedAccount = selectedAccountId.value && crypto.currentAccount?.account_id === selectedAccountId.value

  if (!hasSelectedAccount && !isSingleMode.value) {
    const byAccountSegments = (crypto.accounts ?? [])
      .map((account) => {
        const accountHistory = crypto.accountHistoryById[account.id] ?? []
        const latestSnapshot = accountHistory[accountHistory.length - 1]
        return {
          name: account.name,
          value: Number(latestSnapshot?.total_value ?? 0),
        }
      })
      .filter((segment) => segment.value > 0)
      .sort((a, b) => b.value - a.value)

    if (byAccountSegments.length > 1) {
      return byAccountSegments
    }

    if (byAccountSegments.length === 1) {
      return byAccountSegments
    }
  }

  const positions = crypto.currentAccount?.positions ?? []
  return positions
    .filter((position) => !isFiatSymbol(position.asset_key))
    .map((position) => ({
      name: position.asset_key || position.name || 'Inconnu',
      value: Number(position.current_value ?? 0),
    }))
    .filter((segment) => segment.value > 0)
    .sort((a, b) => b.value - a.value)
})

async function loadCryptoChartHistories(force = false): Promise<void> {
  await Promise.all([
    crypto.fetchHistory(force),
    ...crypto.accounts.map((account) => crypto.fetchHistoryForAccount(account.id, force)),
  ])
}

/**
 * After a mutation, refresh only the global history and the affected
 * account(s) instead of force-reloading every account. Other accounts'
 * cache entries are invalidated so any later read refetches lazily.
 */
async function reloadChartsAfterMutation(...accountIds: Array<string | null | undefined>): Promise<void> {
  crypto.invalidateHistoryCache()
  const ids = accountIds.filter((id): id is string => !!id)
  await Promise.all([
    crypto.fetchHistory(true),
    ...ids.map((id) => crypto.fetchHistoryForAccount(id, true)),
  ])
}

const hasActiveChartData = computed(() => {
  if (chartSlide.value === 'evolution') return cryptoChartSeries.value.length > 0
  if (chartSlide.value === 'pnl') return pnlChartSeries.value.length > 0
  if (chartSlide.value === 'cumulative_pnl') return allTimePnlChartSeries.value.length > 0
  return true
})

function formatAssetDisplay(asset: AssetSearchResult): string {
  return asset.name || asset.symbol || asset.asset_key || ''
}

async function handleSubmitTransaction(): Promise<void> {
  const dateErr = checkDateValid(txForm.executed_at)
  if (dateErr) {
    txFormError.value = dateErr
    return
  }

  txWarning.value = null
  txInfo.value = null
  txFormError.value = null

  if (!txForm.asset_key && searchQuery.value) {
    txForm.asset_key = searchQuery.value.toUpperCase()
  }

  if (txForm.type !== 'ANCHOR' && txForm.amount <= 0) {
    txFormError.value = 'La quantité doit être strictement positive.'
    return
  } else if (txForm.type === 'ANCHOR' && txForm.amount < 0) {
    txFormError.value = 'La quantité ne peut pas être négative.'
    return
  }

  if (feeMode.value === 'separate' && txForm.type !== 'BUY_SPOT' && txForm.type !== 'EXIT' && txForm.type !== 'TRANSFER_TO_ACCOUNT') {
    if (!txForm.fee_eur && !txForm.fee_percentage) {
      txFormError.value = 'Frais séparés : veuillez renseigner le montant en euros ou le pourcentage.'
      return
    }
    if (!txForm.fee_eur && txForm.fee_percentage) {
      const base = eurBaseAmount()
      if (base > 0) {
        txForm.fee_eur = Number((base * txForm.fee_percentage / 100).toFixed(8))
      }
    }
  }

  if (feeMode.value !== 'none') {
    if (txForm.fee_asset_key && (!txForm.fee_amount || Number(txForm.fee_amount) <= 0)) {
      txFormError.value = 'Frais en token : veuillez renseigner la quantité prélevée.'
      return
    }
    if (!txForm.fee_asset_key && txForm.fee_amount && Number(txForm.fee_amount) > 0) {
      txFormError.value = 'Frais en token : veuillez renseigner le symbole du token.'
      return
    }
  }

  if (txForm.price_per_unit !== undefined && txForm.price_per_unit < 0) {
    txFormError.value = 'Le prix doit être positif ou nul.'
    return
  }

  if (txForm.type === 'TRANSFER_TO_ACCOUNT') {
    if (!transferToAccountId.value) {
      txFormError.value = 'Veuillez sélectionner un compte de destination.'
      return
    }
    const transferPayload: CrossAccountTransferCreate = {
      from_account_id: txForm.account_id,
      to_account_id: transferToAccountId.value,
      asset_key: txForm.asset_key || searchQuery.value.toUpperCase(),
      name: txForm.name || undefined,
      amount: txForm.amount,
      fee_asset_key: feeMode.value !== 'none' ? (txForm.fee_asset_key || undefined) : undefined,
      fee_amount: feeMode.value !== 'none' ? (txForm.fee_amount || undefined) : undefined,
      executed_at: datetimeLocalToIso(txForm.executed_at),
      tx_hash: txForm.tx_hash || undefined,
      notes: txForm.notes || undefined,
    }
    showTxModal.value = false
    const result = await crypto.createCrossAccountTransfer(transferPayload)
    if (result) {
      if (result.warning) txWarning.value = result.warning
      if (result.info) txInfo.value = result.info
      // Only the displayed account feeds `currentAccount` — fetching both
      // in parallel would race and leave a random winner on screen.
      if (selectedAccountId.value) {
        await Promise.all([
          crypto.fetchAccount(selectedAccountId.value),
          fetchAccountTransactions(selectedAccountId.value),
        ])
      }
      crypto.fetchTransactions()
      await reloadChartsAfterMutation(txForm.account_id, transferToAccountId.value)
    }
    return
  }

  let success = false
  showTxModal.value = false
  // The modal is closed while this saves, and the next row the user opens
  // rewrites the form: everything read after the first await is taken now.
  const form = { ...txForm }
  const withdraw = isFiatWithdraw.value
  const bankAccountId = deductFromBank.value ? selectedBankAccountId.value : null

  if (editingTxId.value) {
    const editedId = editingTxId.value
    const edited = accountTransactions.value.find((tx) => tx.id === editedId)
    const cashLeg = editingCashLeg.value
    const updateData: CryptoTransactionUpdate = {}
    if (form.type === 'ANCHOR') updateData.amount = form.amount
    if (!edited || form.executed_at !== isoToDatetimeLocal(edited.executed_at)) {
      updateData.executed_at = datetimeLocalToIso(form.executed_at)
    }
    // A date set on any row moves its whole group, so the cash leg carries both:
    // one request, one history rebuild.
    const retype = cashLeg && cashLeg.type !== cashNature.value ? cashLeg : null
    if (retype) updateData.type = cashNature.value
    if (!Object.keys(updateData).length) return
    success = !!(await crypto.updateTransaction(retype?.id ?? editedId, updateData))
  } else {
    const payload: CryptoCompositeTransactionCreate = {
      ...txForm,
      asset_key: txForm.asset_key || undefined,
      executed_at: datetimeLocalToIso(txForm.executed_at),
      type: toCompositeApiType(txForm.type as CryptoUiTransactionType | CryptoCompositeTransactionType),
    } as CryptoCompositeTransactionCreate

    if (txForm.type === 'BUY_FIAT' || txForm.type === 'BUY_SPOT') {
      if (txForm.type === 'BUY_FIAT') {
        payload.quote_asset_key = 'EUR'
        payload.quote_price_per_unit = undefined
      } else {
        payload.eur_amount = (Number(txForm.price_per_unit) || 0) * (Number(txForm.amount) || 0)
        payload.quote_price_per_unit = undefined
      }
    }

    const result = await crypto.createCompositeTransaction(payload)
    if (result?.warning) txWarning.value = result.warning
    if (result?.info) txInfo.value = result.info
    success = !!result
  }

  if (success) {
    // For FIAT_DEPOSIT: deduct from bank. For FIAT_WITHDRAW on EUR: credit bank.
    if ((form.type === 'FIAT_DEPOSIT' || withdraw) && bankAccountId) {
      const bankAcc = sortedBankAccounts.value.find(a => a.id === bankAccountId)
      if (bankAcc) {
        // A real operation on the bank account, dated like the transfer: its
        // balance is the sum of its operations, never a figure written over.
        // "Virement": the label the lexicon reads as a transfer, which is what
        // lets the declared deposit type it as an investment.
        const target = crypto.accounts.find((a) => a.id === form.account_id)
        const entry = {
          day: form.executed_at.slice(0, 10),
        }
        if (form.type === 'FIAT_DEPOSIT') {
          const ok = Number(bankAcc.balance) >= Number(form.amount) || await confirmDialog({
            title: 'Solde insuffisant',
            message: `Le solde du compte « ${bankAcc.name} » (${formatCurrency(bankAcc.balance, bankAcc.currency)}) est insuffisant. Déduire quand même ?`,
            confirmLabel: 'Déduire quand même',
            variant: 'primary',
          })
          if (ok) {
            await bank.addEntry(bankAccountId, {
              ...entry,
              amount: -Number(form.amount),
              label: target ? `Virement vers ${target.name}` : 'Virement',
            })
          }
        } else {
          // FIAT_WITHDRAW on EUR: the amount comes back to the bank account
          await bank.addEntry(bankAccountId, {
            ...entry,
            amount: Number(form.amount),
            label: target ? `Virement depuis ${target.name}` : 'Virement',
          })
        }
      }
    }
    if (selectedAccountId.value) {
      await Promise.all([
        crypto.fetchAccount(selectedAccountId.value),
        fetchAccountTransactions(selectedAccountId.value),
      ])
    }
    crypto.fetchTransactions()
    await reloadChartsAfterMutation(form.account_id)
  }
}

async function deleteTransaction(id: string): Promise<void> {
  const confirmed = await confirmDialog({
    title: 'Supprimer la transaction',
    message: 'Supprimer cette transaction ?',
    confirmLabel: 'Supprimer',
  })
  if (confirmed) {
    showTxModal.value = false
    await removeTransaction(id)
  }
}

async function deleteOperation(legId: string, summary: string): Promise<void> {
  const confirmed = await confirmDialog({
    title: 'Supprimer l’opération',
    message: `${summary}\n\nToutes ses écritures seront supprimées. Cette action est définitive.`,
    confirmLabel: 'Supprimer',
  })
  if (confirmed) await removeTransaction(legId)
}

async function removeTransaction(id: string): Promise<void> {
  await crypto.deleteTransaction(id)
  if (selectedAccountId.value) {
    await Promise.all([
      crypto.fetchAccount(selectedAccountId.value),
      fetchAccountTransactions(selectedAccountId.value)
    ])
  }
  crypto.fetchTransactions()
  await reloadChartsAfterMutation(selectedAccountId.value)
}

async function fetchAccountTransactions(id: string): Promise<void> {
  accountTransactions.value = await crypto.fetchAccountTransactions(id)
}

const chartPerformance = ref<{ diff: number; percent: number | null } | null>(null)

/** Select (or re-select) an account and reload its data — never toggles. */
async function refreshAccountView(id: string): Promise<void> {
  selectedAccountId.value = id
  activeDetailTab.value = 'positions'
  // First load: fast cached data from DB
  await Promise.all([
    crypto.fetchAccount(id, true),
    fetchAccountTransactions(id)
  ])
  // Then refresh in background with live market data
  crypto.refreshAccount(id)
}

async function selectAccount(id: string): Promise<void> {
  if (selectedAccountId.value === id) {
    selectedAccountId.value = null
    accountTransactions.value = []
    crypto.currentAccount = null
    return
  }

  await refreshAccountView(id)
}

async function handleDeleteAccount(id: string): Promise<void> {
  const confirmed = await confirmDialog({
    title: 'Supprimer le portefeuille',
    message: 'Supprimer ce portefeuille crypto et toutes ses transactions ? Cette action est définitive.',
    confirmLabel: 'Supprimer',
  })
  if (confirmed) {
    showAccountModal.value = false
    await crypto.deleteAccount(id)
    if (selectedAccountId.value === id) {
      selectedAccountId.value = null
      crypto.currentAccount = null
    }
    await reloadChartsAfterMutation()
  }
}

onMounted(async () => {
  // Independent of the account list — start immediately in parallel
  crypto.fetchTransactions()

  if (!settingsStore.settings) {
    await settingsStore.fetchSettings()
  }

  if (isSingleMode.value) {
    await crypto.fetchDefaultAccount()
    const defaultId = crypto.accounts[0]?.id
    if (defaultId) {
      selectedAccountId.value = defaultId
      void fetchAccountTransactions(defaultId)
    }
  } else {
    await crypto.fetchAccounts()
  }

  // Charts load in the background — their sections have loading states,
  // so positions/accounts render without waiting for the histories.
  void loadCryptoChartHistories()
})
</script>

<template>
  <div>
    <PageHeader title="Crypto" :description="isSingleMode ? 'Patrimoine global crypto-monnaies' : 'Portefeuilles et transactions crypto-monnaies'">
      <template #actions>
        <!-- SINGLE mode: actions directly in header (no account management) -->
        <template v-if="isSingleMode && selectedAccountId">
          <ImportMenu
            size="sm"
            :items="IMPORT_MENU_ITEMS"
            @select="key => onImportMenuSelect(key, selectedAccountId!)"
          />
          <BaseAddButton size="sm" @click="openAddTransaction(selectedAccountId!)">transaction</BaseAddButton>
        </template>
        <!-- MULTI mode: import + account creation -->
        <template v-else-if="!isSingleMode">
          <ImportMenu
            v-if="crypto.accounts.length"
            size="sm"
            :items="IMPORT_MENU_ITEMS"
            @select="key => onImportMenuSelect(key)"
          />
          <BaseAddButton size="sm" @click="openCreateAccount">Nouveau portefeuille</BaseAddButton>
        </template>
      </template>
    </PageHeader>

    <!-- ── SINGLE MODE view ─────────────────────────────────── -->
    <template v-if="isSingleMode">
      <div v-if="crypto.isLoading && !crypto.currentAccount" class="flex justify-center py-20">
        <BaseSpinner size="lg" label="Chargement..." />
      </div>


      <div v-if="!crypto.error && crypto.currentAccount" class="flex flex-col">
        <CryptoSummaryStats
          v-model:page="cryptoSummaryStatsPage"
          class="mb-6"
          :stats="activeCryptoSummaryStats"
          :page-count="cryptoSummaryStatPages.length"
        />

        <BaseCard title="Analyse du portefeuille crypto" subtitle="Évolution, répartition et performance" class="mb-6 max-md:order-last">
          <div class="mb-3 flex items-center justify-between gap-2">
            <!-- Left: slide label + prev/next -->
            <div class="flex items-center gap-1 min-w-0">
              <BaseButton icon size="sm" variant="ghost" class="shrink-0" @click="prevChartSlide">
                <ChevronLeft class="w-4 h-4" />
              </BaseButton>
              <p class="text-xs font-medium text-text-main dark:text-text-dark-main truncate">
                {{ chartSlideLabel }}
              </p>
              <BaseButton icon size="sm" variant="ghost" class="shrink-0" @click="nextChartSlide">
                <ChevronRight class="w-4 h-4" />
              </BaseButton>
            </div>

            <!-- Right: stats -->
            <div class="flex items-center gap-2 shrink-0">
              <div v-if="chartSlide === 'pnl'" class="flex items-center gap-2 shrink-0 cursor-pointer" @click="showMobilePnlLabels = !showMobilePnlLabels">
                <span :class="['text-[11px] text-text-muted dark:text-text-dark-muted transition duration-200', showMobilePnlLabels ? 'inline' : 'hidden sm:inline']">Moy.</span>
                <span :class="['text-xs font-semibold', profitLossClass(cryptoDailyPnlAverage)]">
                  {{ maskAmount(cryptoDailyPnlAverage) }}
                </span>
                <span :class="['text-text-muted dark:text-text-dark-muted text-[10px]', showMobilePnlLabels ? 'inline' : 'hidden sm:inline']">•</span>
                <span :class="['text-[11px] text-text-muted dark:text-text-dark-muted transition duration-200', showMobilePnlLabels ? 'inline' : 'hidden sm:inline']">Auj.</span>
                <span :class="['text-xs font-semibold', profitLossClass(cryptoLatestDailyPnl)]">
                  {{ maskAmount(cryptoLatestDailyPnl) }}
                </span>
              </div>
              
              <ChartPerformanceBadge
                v-else-if="(chartSlide === 'evolution' || chartSlide === 'cumulative_pnl')"
                :performance="chartPerformance"
              />
            </div>
          </div>
          
          <div
            class="min-h-[340px]"
            @touchstart.passive="chartSwipe.onTouchStart"
            @touchend.passive="chartSwipe.onTouchEnd"
          >
          <div v-if="crypto.historyLoading && !hasActiveChartData" class="h-72 flex items-center justify-center">
            <BaseSpinner size="md" label="Chargement de l'historique..." />
          </div>

          <template v-else-if="chartSlide === 'evolution'">
            <template v-if="cryptoChartSeries.length > 0">
              <HistoryLineChart
                :series="cryptoChartSeries"
                show-flows
                :is-dark="isDark"
                :granularity="historyGranularity"
                :loading="crypto.historyLoading"
                show-performance
                @update:performance="chartPerformance = $event"
              >
                <template #leading>
                  <BaseButton icon size="sm" variant="outline" @click="loadCryptoChartHistories(true)">
                    <RefreshCw class="w-4 h-4" :class="{ 'animate-spin': crypto.historyLoading }" />
                  </BaseButton>
                  <BaseSegmentedControl v-model="historyGranularity" :options="granularityOptions" variant="primary" size="sm" />
                </template>
              </HistoryLineChart>
            </template>
            <BaseEmptyState
              v-else
              title="Pas encore de données historiques"
              description="L'évolution s'affichera dès que des snapshots sont disponibles"
            />
          </template>

          <template v-else-if="chartSlide === 'allocation'">
            <template v-if="allocationSegments.length">
              <AllocationDonutChart :segments="allocationSegments" :is-dark="isDark" reserve-top-space />
            </template>
            <BaseEmptyState
              v-else
              title="Pas de répartition disponible"
              description="Ajoutez des positions crypto pour voir la concentration du risque"
            />
          </template>

          <template v-else-if="chartSlide === 'pnl'">
            <template v-if="pnlChartSeries.length > 0">
              <HistoryLineChart
                :series="pnlChartSeries"
                :is-dark="isDark"
                granularity="daily"
                :loading="crypto.historyLoading"
              >
                <template #leading>
                  <BaseButton icon size="sm" variant="outline" @click="loadCryptoChartHistories(true)">
                    <RefreshCw class="w-4 h-4" :class="{ 'animate-spin': crypto.historyLoading }" />
                  </BaseButton>
                </template>
              </HistoryLineChart>
            </template>
            <BaseEmptyState
              v-else
              title="Pas de P/L journalier disponible"
              description="L'indicateur apparaîtra avec un historique de portefeuille"
            />
          </template>

          <template v-else-if="chartSlide === 'cumulative_pnl'">
            <template v-if="allTimePnlChartSeries.length > 0">
              <HistoryLineChart
                :series="allTimePnlChartSeries"
                :is-dark="isDark"
                :granularity="historyGranularity"
                :loading="crypto.historyLoading"
                show-performance
                @update:performance="chartPerformance = $event"
              >
                <template #leading>
                  <BaseButton icon size="sm" variant="outline" @click="loadCryptoChartHistories(true)">
                    <RefreshCw class="w-4 h-4" :class="{ 'animate-spin': crypto.historyLoading }" />
                  </BaseButton>
                  <BaseSegmentedControl v-model="historyGranularity" :options="granularityOptions" variant="primary" size="sm" />
                </template>
              </HistoryLineChart>
            </template>
            <BaseEmptyState
              v-else
              title="Pas de P/L cumulé disponible"
              description="L'indicateur apparaîtra avec un historique de portefeuille"
            />
          </template>
        </div>
        </BaseCard>

        <BaseCard class="max-md:mb-6">
          <CryptoAccountDetail
            v-model:tab="activeDetailTab"
            :positions="accountPositions"
            :transactions="accountTransactions"
            :price-reference="priceReference"
            :negative-balances="crypto.currentAccount?.negative_balances"
            @edit-transaction="openEditTransaction"
            @delete-operation="deleteOperation"
            @show-price="openPriceChart"
          />
        </BaseCard>
      </div>
    </template>

    <!-- ── MULTI MODE view ────────────────────────────────── -->
    <template v-else>
      <div v-if="crypto.isLoading && !crypto.accounts.length" class="flex justify-center py-20">
        <BaseSpinner size="lg" label="Chargement..." />
      </div>


      <BaseCard v-if="crypto.accounts.length" title="Analyse du portefeuille crypto" subtitle="Évolution, répartition et performance" class="mb-6">
        <div class="mb-3 flex items-center justify-between gap-2">
          <div class="flex items-center gap-1 min-w-0">
            <BaseButton icon size="sm" variant="ghost" class="shrink-0" @click="prevChartSlide">
              <ChevronLeft class="w-4 h-4" />
            </BaseButton>
            <p class="text-xs font-medium text-text-main dark:text-text-dark-main truncate">
              {{ chartSlideLabel }}
            </p>
            <BaseButton icon size="sm" variant="ghost" class="shrink-0" @click="nextChartSlide">
              <ChevronRight class="w-4 h-4" />
            </BaseButton>
          </div>

          <div class="flex items-center gap-2 shrink-0">
            <div v-if="chartSlide === 'pnl'" class="flex items-center gap-2 shrink-0 cursor-pointer" @click="showMobilePnlLabels = !showMobilePnlLabels">
              <span :class="['text-[11px] text-text-muted dark:text-text-dark-muted transition duration-200', showMobilePnlLabels ? 'inline' : 'hidden sm:inline']">Moy.</span>
              <span :class="['text-xs font-semibold', profitLossClass(cryptoDailyPnlAverage)]">
                {{ maskAmount(cryptoDailyPnlAverage) }}
              </span>
              <span :class="['text-text-muted dark:text-text-dark-muted text-[10px]', showMobilePnlLabels ? 'inline' : 'hidden sm:inline']">•</span>
              <span :class="['text-[11px] text-text-muted dark:text-text-dark-muted transition duration-200', showMobilePnlLabels ? 'inline' : 'hidden sm:inline']">Auj.</span>
              <span :class="['text-xs font-semibold', profitLossClass(cryptoLatestDailyPnl)]">
                {{ maskAmount(cryptoLatestDailyPnl) }}
              </span>
            </div>

            <ChartPerformanceBadge
              v-else-if="(chartSlide === 'evolution' || chartSlide === 'cumulative_pnl')"
              :performance="chartPerformance"
            />
          </div>
        </div>

        <div
          class="min-h-[340px]"
          @touchstart.passive="chartSwipe.onTouchStart"
          @touchend.passive="chartSwipe.onTouchEnd"
        >
          <div v-if="crypto.historyLoading && !hasActiveChartData" class="h-72 flex items-center justify-center">
            <BaseSpinner size="md" label="Chargement de l'historique..." />
          </div>

          <template v-else-if="chartSlide === 'evolution'">
            <template v-if="cryptoChartSeries.length > 0">
              <HistoryLineChart
                :series="cryptoChartSeries"
                show-flows
                :is-dark="isDark"
                :granularity="historyGranularity"
                :loading="crypto.historyLoading"
                show-performance
                @update:performance="chartPerformance = $event"
              >
                <template #leading>
                  <BaseButton icon size="sm" variant="outline" @click="loadCryptoChartHistories(true)">
                    <RefreshCw class="w-4 h-4" :class="{ 'animate-spin': crypto.historyLoading }" />
                  </BaseButton>
                  <BaseSegmentedControl v-model="historyGranularity" :options="granularityOptions" variant="primary" size="sm" />
                </template>
              </HistoryLineChart>
            </template>
            <BaseEmptyState
              v-else
              title="Pas encore de données historiques"
              description="L'évolution s'affichera dès que des snapshots sont disponibles"
            />
          </template>

          <template v-else-if="chartSlide === 'allocation'">
            <template v-if="allocationSegments.length">
              <AllocationDonutChart :segments="allocationSegments" :is-dark="isDark" reserve-top-space />
            </template>
            <BaseEmptyState
              v-else
              title="Pas de répartition disponible"
              description="Ajoutez des positions crypto pour voir la concentration du risque"
            />
          </template>

          <template v-else-if="chartSlide === 'pnl'">
            <template v-if="pnlChartSeries.length > 0">
              <HistoryLineChart
                :series="pnlChartSeries"
                :is-dark="isDark"
                granularity="daily"
                :loading="crypto.historyLoading"
              >
                <template #leading>
                  <BaseButton icon size="sm" variant="outline" @click="loadCryptoChartHistories(true)">
                    <RefreshCw class="w-4 h-4" :class="{ 'animate-spin': crypto.historyLoading }" />
                  </BaseButton>
                </template>
              </HistoryLineChart>
            </template>
            <BaseEmptyState
              v-else
              title="Pas de P/L journalier disponible"
              description="L'indicateur apparaîtra avec un historique de portefeuille"
            />
          </template>

          <template v-else-if="chartSlide === 'cumulative_pnl'">
            <template v-if="allTimePnlChartSeries.length > 0">
              <HistoryLineChart
                :series="allTimePnlChartSeries"
                :is-dark="isDark"
                :granularity="historyGranularity"
                :loading="crypto.historyLoading"
                show-performance
                @update:performance="chartPerformance = $event"
              >
                <template #leading>
                  <BaseButton icon size="sm" variant="outline" @click="loadCryptoChartHistories(true)">
                    <RefreshCw class="w-4 h-4" :class="{ 'animate-spin': crypto.historyLoading }" />
                  </BaseButton>
                  <BaseSegmentedControl v-model="historyGranularity" :options="granularityOptions" variant="primary" size="sm" />
                </template>
              </HistoryLineChart>
            </template>
            <BaseEmptyState
              v-else
              title="Pas de P/L cumulé disponible"
              description="L'indicateur apparaîtra avec un historique de portefeuille"
            />
          </template>
        </div>
      </BaseCard>

      <div v-if="crypto.accounts.length" class="space-y-4">
        <BaseCard
          v-for="account in crypto.accounts"
          :key="account.id"
          :class="[
            'transition duration-150',
            selectedAccountId === account.id ? 'ring-2 ring-primary ring-offset-2 dark:ring-offset-background-dark' : '',
          ]"
        >
          <!-- Account header -->
          <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div
              class="flex-1 cursor-pointer min-w-0"
              @click="selectAccount(account.id)"
            >
              <div class="flex items-center gap-2.5">
                <h3 class="font-semibold text-text-main dark:text-text-dark-main truncate">{{ account.name }}</h3>
                <span v-if="account.platform" class="px-2 py-0.5 rounded-badge text-[11px] font-medium bg-surface-active dark:bg-surface-dark-active text-text-muted dark:text-text-dark-muted">
                  {{ account.platform }}
                </span>
              </div>
              <p v-if="account.opened_at" class="text-xs text-text-muted dark:text-text-dark-muted mt-1">Ouvert le {{ formatDate(account.opened_at) }}</p>
              <p v-if="account.public_address" class="text-xs text-text-muted dark:text-text-dark-muted font-mono truncate max-w-60 mt-1">{{ account.public_address }}</p>
            </div>
            <!-- Actions: wrap on mobile -->
            <div class="flex flex-wrap items-center gap-2 shrink-0">
              <BaseAddButton variant="ghost" size="sm" @click.stop="openAddTransaction(account.id)">
                Transaction
              </BaseAddButton>
              <BaseButton size="sm" variant="ghost" :aria-label="`Modifier le compte ${account.name}`" @click.stop="openEditAccount(account)">
                <Pencil class="w-4 h-4" />
              </BaseButton>
            </div>
          </div>

          <!-- Inline Detail -->
          <div
            v-if="selectedAccountId === account.id && crypto.currentAccount"
            class="mt-6 pt-6 border-t border-surface-border dark:border-surface-dark-border"
          >
            <CryptoSummaryStats
              v-model:page="cryptoSummaryStatsPage"
              class="mb-6"
              inset
              :stats="activeCryptoSummaryStats"
              :page-count="cryptoSummaryStatPages.length"
            />

            <CryptoAccountDetail
              v-model:tab="activeDetailTab"
              :positions="accountPositions"
              :transactions="accountTransactions"
              :price-reference="priceReference"
              :negative-balances="crypto.currentAccount?.negative_balances"
              @edit-transaction="openEditTransaction"
              @delete-operation="deleteOperation"
              @show-price="openPriceChart"
            />
          </div>
        </BaseCard>
      </div>

      <BaseEmptyState
        v-else-if="!crypto.isLoading"
        title="Aucun portefeuille crypto"
        description="Ajoutez votre premier portefeuille pour suivre vos crypto-monnaies"
        action-label="Ajouter un portefeuille"
        @action="openCreateAccount"
      />
    </template>

    <!-- Asset Price Modal -->
    <AssetPriceModal
      :open="priceChartAsset !== null"
      :asset-key="priceChartAsset?.assetKey ?? null"
      :asset-name="priceChartAsset?.name ?? null"
      :account-id="selectedAccountId"
      @close="priceChartAsset = null"
    />

    <!-- Create/Edit Account Modal -->
    <BaseModal :open="showAccountModal" :title="editingAccountId ? 'Modifier le portefeuille' : 'Nouveau portefeuille crypto'" @close="showAccountModal = false">
      <BaseAlert v-if="accountFormError" variant="danger" dismissible class="mb-4" @dismiss="accountFormError = null">
        {{ accountFormError }}
      </BaseAlert>
      <form @submit.prevent="handleSubmitAccount" class="space-y-4">
        <BaseInput v-model="accountForm.name" label="Nom" placeholder="Nom du portefeuille" required />
        <BaseInput v-model="accountForm.platform!" label="Nom du wallet" placeholder="Nom du wallet" />
        <BaseInput v-model="accountForm.public_address!" label="Adresse publique" placeholder="Adresse publique" />
        <BaseInput v-model="accountForm.opened_at!" label="Date d'ouverture" type="date" />
      </form>
      <template #footer>
        <div class="flex justify-between w-full">
          <BaseButton v-if="editingAccountId" variant="danger" @click="handleDeleteAccount(editingAccountId)">
            Supprimer
          </BaseButton>
          <div v-else></div>
          <div class="flex gap-2">
            <BaseButton variant="ghost" @click="showAccountModal = false">Annuler</BaseButton>
            <BaseButton :loading="crypto.isLoading" @click="handleSubmitAccount">
              {{ editingAccountId ? 'Enregistrer' : 'Créer' }}
            </BaseButton>
          </div>
        </div>
      </template>
    </BaseModal>

    <!-- Create/Edit Transaction Modal -->
    <BaseModal
      :open="showTxModal"
      size="lg"
      @close="showTxModal = false"
    >
      <template #header>
        <div class="flex flex-col gap-0.5 min-w-0">
          <h2 class="text-lg font-semibold text-text-main dark:text-text-dark-main">
            {{ editingTxId ? 'Modifier la transaction' : 'Nouvelle transaction' }}
          </h2>
          <Transition name="cv-reveal">
            <p v-if="!editingTxId && txForm.type" class="text-xs text-text-muted dark:text-text-dark-muted truncate">
              {{ txTypeOptions.find(o => o.value === txForm.type)?.label }}
            </p>
          </Transition>
        </div>
      </template>
      <BaseAlert v-if="txFormError" variant="danger" dismissible class="mb-4" @dismiss="txFormError = null">
        {{ txFormError }}
      </BaseAlert>
      <!-- Edit mode -->
      <form v-if="editingTxId" @submit.prevent="handleSubmitTransaction" class="space-y-4">
        <!-- Read-only symbol & name -->
        <div class="flex items-center gap-3 px-3 py-2.5 rounded-secondary bg-background-subtle dark:bg-background-dark-subtle border border-surface-border dark:border-surface-dark-border">
          <span class="font-semibold text-text-main dark:text-text-dark-main">{{ txForm.asset_key }}</span>
          <span v-if="txForm.name" class="text-sm text-text-muted dark:text-text-dark-muted">{{ txForm.name }}</span>
        </div>
        <BaseInput v-if="txForm.type === 'ANCHOR'" v-model="txForm.amount" label="Valeur en euros" type="number" step="any" min="0" required />
        <template v-if="editingCashLeg">
          <BaseSelect v-model="cashNature" label="Provenance de l’argent" :options="cashNatureOptions" />
          <p class="-mt-2 text-xs text-text-muted dark:text-text-dark-muted">
            {{ cashNature === 'GIFT'
              ? 'Offert : compté dans la valeur, sans entrer dans le P/L ni dans les versements.'
              : 'Versé par vous : compté dans vos versements.' }}
          </p>
        </template>
        <p v-if="txForm.type !== 'ANCHOR'" class="text-xs text-text-muted dark:text-text-dark-muted flex items-center gap-1.5">
          <AlertCircle class="w-3.5 h-3.5 shrink-0" />
          {{ editingCashLeg ? 'Seules la date et la provenance se modifient.' : 'Seule la date se modifie.' }} Pour changer une quantité ou un actif, supprimez l’opération et recréez-la.
        </p>
        <div>
          <BaseInput v-model="txForm.executed_at" label="Date d'exécution" type="datetime-local" required />
          <p v-if="editingLegOfOperation" class="mt-1.5 text-xs text-info dark:text-info flex items-center gap-1.5">
            <AlertCircle class="w-3.5 h-3.5 shrink-0" />
            Cette écriture fait partie d’une opération : modifier la date met à jour toute l’opération.
          </p>
        </div>
      </form>

      <!-- Create mode — multi-step wizard -->
      <div v-else>
        <div class="flex items-center justify-center mb-6 gap-0">
          <template v-for="s in wizardVisibleSteps" :key="s">
            <div
              :class="[
                'rounded-full transition-[width,height,background-color,box-shadow] duration-300',
                s < currentVisibleStep
                  ? 'w-2 h-2 bg-primary/60'
                  : s === currentVisibleStep
                    ? 'w-2.5 h-2.5 bg-primary shadow-sm'
                    : 'w-2 h-2 bg-surface-border dark:bg-surface-dark-border',
              ]"
            />
            <div
              v-if="s < wizardVisibleSteps"
              :class="[
                'h-px w-8 mx-2 rounded-full transition-colors duration-300',
                s < currentVisibleStep ? 'bg-primary/50' : 'bg-surface-border dark:bg-surface-dark-border',
              ]"
            />
          </template>
        </div>

        <div v-if="wizardStep === 1" class="space-y-5">

          <div>
            <p class="text-sm font-medium text-text-main dark:text-text-dark-main">Opération</p>
            <p class="text-xs text-text-muted dark:text-text-dark-muted mt-0.5">Sélectionnez le type et renseignez les informations principales.</p>
          </div>

          <div class="space-y-2">
            <BaseSelect v-model="txForm.type" label="Type de transaction" :options="txTypeOptions" required />
            <Transition name="cv-reveal">
              <div
                v-if="txTypeDescriptions[txForm.type]"
                class="flex items-start gap-2 px-3 py-2 rounded-secondary bg-background-subtle dark:bg-background-dark-subtle border border-surface-border dark:border-surface-dark-border"
              >
                <Circle class="w-3.5 h-3.5 text-primary shrink-0 mt-0.5" />
                <span class="text-xs text-text-muted dark:text-text-dark-muted leading-relaxed">{{ txTypeDescriptions[txForm.type] }}</span>
              </div>
            </Transition>
          </div>

          <template v-if="txForm.type === 'FIAT_DEPOSIT' || isFiatWithdraw">
            <BaseInput
              v-model="txForm.asset_key"
              label="Devise"
              placeholder="EUR"
              required
            />
          </template>

          <template v-else-if="txForm.type !== 'GIFT_FIAT'">
            <BaseAutocomplete
              id="crypto-tx-asset"
              :model-value="searchQuery"
              @update:model-value="handleSearchInput"
              @select="handleSelectAsset"
              label="Nom de la crypto"
              placeholder="Rechercher une crypto..."
              :options="searchResults"
              :display-value="formatAssetDisplay"
              :loading="isSearching"
              remote
              :show-all-on-focus="true"
            >
              <template #item="{ item }">
                <div class="flex items-center justify-between gap-2 w-full">
                  <div class="min-w-0 flex items-baseline gap-1.5 truncate">
                    <span class="font-medium text-text-main dark:text-text-dark-main">
                      {{ item.name || item.symbol }}
                    </span>
                    <span class="text-text-muted dark:text-text-dark-muted text-xs">
                      ({{ item.symbol }})
                    </span>
                  </div>  
                  <span
                    :class="[
                      'text-xs shrink-0 px-1.5 py-0.5 rounded-secondary font-medium',
                      item._source === 'known'
                        ? 'bg-primary-light text-primary'
                        : 'bg-background-subtle dark:bg-background-dark-subtle text-text-muted dark:text-text-dark-muted',
                    ]"
                  >{{ item._source === 'known' ? 'portefeuille' : 'marché' }}</span>
                </div>
              </template>
            </BaseAutocomplete>
            <BaseInput
              v-model="txForm.asset_key"
              label="Symbole"
              placeholder="BTC, ETH, SOL..."
              required
            />
          </template>

          <BaseInput
            v-model="txForm.amount"
            :label="
              (txForm.type === 'FIAT_DEPOSIT' || txForm.type === 'GIFT_FIAT' || isFiatWithdraw) ? 'Montant (€)'
              : txForm.type === 'FEE' ? 'Quantité de gaz brûlée'
              : txForm.type === 'SELL_TO_FIAT' ? 'Quantité vendue / dépensée'
              : txForm.type === 'EXIT' ? 'Quantité envoyée / donnée'
              : txForm.type === 'TRANSFER_TO_ACCOUNT' ? 'Quantité à transférer'
              : 'Quantité reçue'
            "
            type="number"
            step="any"
            min="0"
            required
          />

          <div
            v-if="txForm.type === 'FIAT_DEPOSIT' && fiatDepositNegativeEurBalance !== null"
            class="flex items-start gap-2 px-3 py-2 rounded-secondary bg-info/5 dark:bg-info/10 border border-info/20"
          >
            <Circle class="w-3.5 h-3.5 text-info shrink-0 mt-0.5" />
            <span class="text-xs text-info leading-relaxed">
              Solde EUR actuel négatif sur ce compte :
              <strong>{{ formatEur(-fiatDepositNegativeEurBalance) }}</strong>.
              Ce dépôt commencera d'abord par combler ce déficit.
            </span>
          </div>

          <div v-if="txForm.type === 'SELL_TO_FIAT'" class="flex items-start gap-2 px-3 py-2 rounded-secondary bg-info/5 dark:bg-info/10 border border-info/20">
            <Circle class="w-3.5 h-3.5 text-info shrink-0 mt-0.5" />
            <span class="text-xs text-info leading-relaxed">
              Vente imposable — la contrepartie fiat est créditée au solde exchange. Si aucun euro n'est reçu, utiliser <strong>Sortie · Don / Envoi hors périmètre</strong>.
            </span>
          </div>

          <div v-if="txForm.type === 'EXIT'" class="flex items-start gap-2 px-3 py-2 rounded-secondary bg-warning/5 dark:bg-warning/10 border border-warning/20">
            <Circle class="w-3.5 h-3.5 text-warning shrink-0 mt-0.5" />
            <span class="text-xs text-warning leading-relaxed">Sortie non-imposable — aucun euro crédité, valeur de cession nulle. En cas de réception d’euros, utiliser <strong>Vente · Crypto → EUR</strong>.</span>
          </div>

          <BaseInput
            v-if="txForm.type === 'CRYPTO_DEPOSIT' || txForm.type === 'GIFT'"
            v-model="txForm.eur_amount!"
            :label="txForm.type === 'GIFT' ? 'Valeur au jour du cadeau (EUR)' : 'Coût de revient (EUR)'"
            type="number"
            step="any"
            min="0"
            required
          />

          <BaseInput
            v-if="txForm.type === 'SELL_TO_FIAT'"
            v-model="txForm.eur_amount!"
            label="Montant reçu (EUR)"
            type="number"
            step="any"
            min="0"
            required
          />

          <BaseInput
            v-if="txForm.type === 'BUY_SPOT'"
            v-model="txForm.price_per_unit!"
            label="Prix unitaire (€)"
            type="number"
            step="any"
            min="0"
            required
          />

          <BaseInput
            v-if="!showQuoteStep && !['CRYPTO_DEPOSIT', 'GIFT', 'GIFT_FIAT', 'SELL_TO_FIAT', 'FIAT_DEPOSIT', 'FIAT_WITHDRAW', 'FEE', 'BUY_SPOT', 'EXIT', 'TRANSFER_TO_ACCOUNT'].includes(txForm.type)"
            v-model="txForm.price_per_unit!"
            label="Prix unitaire (€)"
            type="number"
            step="any"
            min="0"
          />

          <BaseSelect
            v-if="txForm.type === 'TRANSFER_TO_ACCOUNT'"
            v-model="transferToAccountId"
            label="Compte de destination"
            :options="crypto.accounts.filter(a => a.id !== txForm.account_id).map(a => ({ label: a.name, value: a.id }))"
            required
          />

          <div
            v-if="txForm.type === 'TRANSFER_TO_ACCOUNT'"
            class="flex items-start gap-2 px-3 py-2.5 rounded-secondary bg-info/5 dark:bg-info/10 border border-info/20"
          >
            <Circle class="w-3.5 h-3.5 text-info shrink-0 mt-0.5" />
            <span class="text-xs text-info leading-relaxed">
              L'ancre EUR du compte crédité sera calculée automatiquement : <strong>Quantité × PRU actuel du compte débité</strong>. Le coût de revient se transfère à l'identique, sans événement fiscal.
            </span>
          </div>

          <BaseInput v-model="txForm.executed_at" label="Date d'exécution" type="datetime-local" required />

          <!-- Bank account option — FIAT_DEPOSIT deducts, FIAT_WITHDRAW credits.
               Only offered for a manually kept euro account. -->
          <div v-if="(txForm.type === 'FIAT_DEPOSIT' || isFiatWithdraw) && sortedBankAccounts.length" class="rounded-card border border-surface-border dark:border-surface-dark-border p-4 space-y-3">
            <label class="flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                v-model="deductFromBank"
                class="h-4 w-4 rounded accent-primary"
              />
              <span class="text-sm font-medium text-text-main dark:text-text-dark-main">
                {{ txForm.type === 'FIAT_DEPOSIT' ? 'Déduire de mon compte bancaire' : 'Créditer mon compte bancaire' }}
              </span>
            </label>

            <div v-if="deductFromBank" class="space-y-2">
              <label class="block text-xs text-text-muted dark:text-text-dark-muted">{{ txForm.type === 'FIAT_DEPOSIT' ? 'Compte source' : 'Compte de destination' }}</label>
              <select
                v-model="selectedBankAccountId"
                class="w-full px-3 py-2 text-sm rounded-input border border-surface-border dark:border-surface-dark-border bg-surface dark:bg-surface-dark text-text-main dark:text-text-dark-main focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
              >
                <option
                  v-for="acc in sortedBankAccounts"
                  :key="acc.id"
                  :value="acc.id"
                >
                  {{ acc.name }} — {{ formatCurrency(acc.balance, acc.currency) }}
                </option>
              </select>
            </div>

          </div>
        </div>

        <div v-else-if="wizardStep === 2 && showQuoteStep" class="space-y-5">

          <div>
            <p class="text-sm font-medium text-text-main dark:text-text-dark-main">Contrepartie</p>
            <p class="text-xs text-text-muted dark:text-text-dark-muted mt-0.5">Indiquez le montant échangé en retour de votre opération.</p>
          </div>

          <div class="flex items-center gap-3 px-4 py-3 rounded-card bg-primary/5 dark:bg-primary/10 border border-primary/15">
            <div class="w-8 h-8 rounded-full bg-primary/10 dark:bg-primary/20 flex items-center justify-center shrink-0">
              <Plus class="w-4 h-4 text-primary" />
            </div>
            <div class="min-w-0">
              <p class="text-xs text-text-muted dark:text-text-dark-muted">Reçu</p>
              <p class="text-sm font-bold text-text-main dark:text-text-dark-main tabular-nums">{{ txForm.amount }} {{ txForm.asset_key }}</p>
            </div>
          </div>

          <template v-if="txForm.type === 'BUY_FIAT'">
            <BaseInput
              v-model="txForm.quote_amount!"
              label="Montant EUR dépensé"
              type="number"
              step="any"
              min="0"
              required
            />
          </template>

          <template v-else-if="txForm.type === 'BUY_SPOT'">
            <BaseAutocomplete
              id="crypto-tx-quote"
              :model-value="searchQueryQuote"
              @update:model-value="handleSearchInputQuote"
              @select="handleSelectAssetQuote"
              label="Crypto dépensée"
              placeholder="Rechercher USDC, ETH, SOL..."
              :options="searchResultsQuote"
              :display-value="formatAssetDisplay"
              :loading="isSearchingQuote"
              remote
              :show-all-on-focus="true"
            >
              <template #item="{ item }">
                <div class="flex items-center justify-between gap-2 w-full">
                  <div class="min-w-0 flex items-baseline gap-1.5 truncate">
                    <span class="font-medium text-text-main dark:text-text-dark-main">
                      {{ item.name || item.symbol }}
                    </span>
                    <span class="text-text-muted dark:text-text-dark-muted text-xs">
                      ({{ item.symbol }})
                    </span>
                  </div>  
                  <span
                    :class="[
                      'text-xs shrink-0 px-1.5 py-0.5 rounded-secondary font-medium',
                      item._source === 'known'
                        ? 'bg-primary-light text-primary'
                        : 'bg-background-subtle dark:bg-background-dark-subtle text-text-muted dark:text-text-dark-muted',
                    ]"
                  >{{ item._source === 'known' ? 'portefeuille' : 'marché' }}</span>
                </div>
              </template>
            </BaseAutocomplete>
            <BaseInput
              v-model="txForm.quote_asset_key!"
              label="Symbole"
              required
            />
            <BaseInput
              v-model="txForm.quote_amount!"
              label="Quantité dépensée"
              type="number"
              step="any"
              min="0"
              required
            />
          </template>

          <Transition name="cv-reveal">
            <div
              v-if="calculatedPricePerUnit"
              class="rounded-card bg-primary/8 dark:bg-primary/15 border border-primary/20 px-5 py-4"
            >
              <p class="text-[10px] font-semibold uppercase tracking-wider text-primary/70 mb-1.5">Prix unitaire calculé</p>
              <p class="text-2xl font-bold text-text-main dark:text-text-dark-main tabular-nums">
                1 {{ txForm.asset_key }} ≈ {{ calculatedPricePerUnit.toLocaleString('fr-FR', { maximumFractionDigits: 4 }) }} €
              </p>
            </div>
          </Transition>
        </div>

        <div v-else-if="wizardStep === 3 && showFeeStep" class="space-y-5">

          <div>
            <p class="text-sm font-medium text-text-main dark:text-text-dark-main">Frais</p>
            <p class="text-xs text-text-muted dark:text-text-dark-muted mt-0.5">Configurez les frais éventuels liés à cette transaction.</p>
          </div>

          <template v-if="txForm.type !== 'BUY_SPOT' && txForm.type !== 'EXIT' && txForm.type !== 'TRANSFER_TO_ACCOUNT'">
            <div class="inline-flex items-center gap-0.5 bg-surface dark:bg-surface-dark p-1 rounded-button border border-surface-border dark:border-surface-dark-border">
              <button
                type="button"
                @click="feeMode = 'none'; clearFeeLeg()"
                :class="[
                  'px-3 py-1.5 text-sm font-medium rounded-secondary transition',
                  feeMode === 'none'
                    ? 'bg-primary text-primary-content shadow-sm'
                    : 'text-text-muted dark:text-text-dark-muted hover:text-text-main dark:hover:text-text-dark-main',
                ]"
              >Pas de frais</button>
              <button
                type="button"
                @click="feeMode = 'included'; txForm.fee_included = true; txForm.fee_eur = undefined; txForm.fee_percentage = undefined"
                :class="[
                  'px-3 py-1.5 text-sm font-medium rounded-secondary transition',
                  feeMode === 'included'
                    ? 'bg-primary text-primary-content shadow-sm'
                    : 'text-text-muted dark:text-text-dark-muted hover:text-text-main dark:hover:text-text-dark-main',
                ]"
              >Inclus dans le prix</button>
              <button
                type="button"
                @click="feeMode = 'separate'; txForm.fee_included = false; txForm.fee_percentage = undefined"
                :class="[
                  'px-3 py-1.5 text-sm font-medium rounded-secondary transition',
                  feeMode === 'separate'
                    ? 'bg-primary text-primary-content shadow-sm'
                    : 'text-text-muted dark:text-text-dark-muted hover:text-text-main dark:hover:text-text-dark-main',
                ]"
              >Frais séparés</button>
            </div>

            <div v-if="feeMode === 'none'" class="flex items-center gap-1.5">
              <Circle class="w-3.5 h-3.5 text-text-muted dark:text-text-dark-muted shrink-0" />
              <span class="text-[11px] text-text-muted dark:text-text-dark-muted leading-relaxed">Aucun frais comptabilisé. Le PRU est calculé sur le montant brut.</span>
            </div>

            <template v-else-if="feeMode === 'included'">
              <div class="flex items-center gap-1.5">
                <Circle class="w-3.5 h-3.5 text-text-muted dark:text-text-dark-muted shrink-0" />
                <span class="text-[11px] text-text-muted dark:text-text-dark-muted leading-relaxed">Les frais sont inclus dans le montant. Le PRU intègre la totalité.</span>
              </div>
            </template>

            <template v-else>
              <div class="space-y-3">
                <label class="block text-sm font-medium text-text-main dark:text-text-dark-main">
                  Montant des frais <span class="text-danger ml-0.5">*</span>
                </label>

                <div class="relative">
                  <input
                    :value="feeDisplayValue"
                    @input="onUnifiedFeeInput(($event.target as HTMLInputElement).value)"
                    type="text"
                    inputmode="decimal"
                    required
                    :placeholder="feeInputMode === 'eur' ? '0.00' : '0.00'"
                    class="w-full pl-4 pr-26 py-3 rounded-input border border-surface-border dark:border-surface-dark-border bg-surface dark:bg-surface-dark text-lg font-semibold tabular-nums text-text-main dark:text-text-dark-main placeholder:text-text-muted/30 focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition duration-150"
                  />
                  <!-- Embedded unit toggle pill -->
                  <div class="absolute inset-y-0 right-2 flex items-center">
                    <div class="flex items-center bg-background-subtle dark:bg-background-dark rounded-button p-0.5 border border-surface-border/60 dark:border-surface-dark-border/60 shadow-sm">
                      <button
                        type="button"
                        @click="feeInputMode = 'eur'"
                        :class="[
                          'relative z-10 px-3 py-1 text-xs font-bold rounded-secondary transition duration-200',
                          feeInputMode === 'eur'
                            ? 'bg-primary text-primary-content shadow-sm'
                            : 'text-text-muted dark:text-text-dark-muted hover:text-text-main dark:hover:text-text-dark-main',
                        ]"
                      >EUR</button>
                      <button
                        type="button"
                        @click="feeInputMode = 'percent'"
                        :class="[
                          'relative z-10 px-3 py-1 text-xs font-bold rounded-secondary transition duration-200',
                          feeInputMode === 'percent'
                            ? 'bg-primary text-primary-content shadow-sm'
                            : 'text-text-muted dark:text-text-dark-muted hover:text-text-main dark:hover:text-text-dark-main',
                        ]"
                      >%</button>
                    </div>
                  </div>
                </div>

                <!-- Live conversion display -->
                <Transition name="cv-reveal">
                  <div v-if="feeConversionDisplay" class="flex items-center gap-2 pl-0.5">
                    <div class="flex items-center justify-center w-5 h-5 rounded-full bg-primary/10">
                      <ArrowLeftRight class="w-3 h-3 text-primary" />
                    </div>
                    <span class="text-xs text-text-muted dark:text-text-dark-muted">
                      ≈ <span class="font-semibold text-primary">{{ feeConversionDisplay }}</span>
                    </span>
                  </div>
                </Transition>
              </div>

              <Transition name="cv-reveal">
                <div
                  v-if="txForm.fee_eur && Number(txForm.fee_eur) > 0"
                  class="rounded-card bg-warning/8 dark:bg-warning/15 border border-warning/20 px-5 py-3.5"
                >
                  <p class="text-[10px] font-semibold uppercase tracking-wider text-warning/70 mb-1">Coût total</p>
                  <p class="text-xl font-bold text-text-main dark:text-text-dark-main tabular-nums">
                    {{ (Number(txForm.quote_amount || txForm.eur_amount || 0) + Number(txForm.fee_eur)).toLocaleString('fr-FR', { maximumFractionDigits: 2 }) }}&nbsp;€
                  </p>
                </div>
              </Transition>
            </template>

            <Transition name="cv-reveal">
              <div
                v-if="previewPru"
                class="rounded-card bg-primary/8 dark:bg-primary/15 border border-primary/20 px-5 py-4"
              >
                <div class="flex items-center justify-between mb-1.5">
                  <p class="text-[10px] font-semibold uppercase tracking-wider text-primary/70">PRU prévisionnel</p>
                  <span v-if="feeMode === 'separate'" class="text-[10px] font-medium text-warning bg-warning/10 px-1.5 py-0.5 rounded-badge">frais inclus</span>
                </div>
                <p class="text-2xl font-bold text-text-main dark:text-text-dark-main tabular-nums">
                  1&nbsp;{{ txForm.asset_key }}&nbsp;=&nbsp;{{ previewPru.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 6 }) }}&nbsp;€
                </p>
              </div>
            </Transition>

            <div v-if="feeMode !== 'none'" class="border-t border-surface-border dark:border-surface-dark-border pt-4 space-y-3">
              <div>
                <p class="text-xs font-semibold text-text-muted dark:text-text-dark-muted uppercase tracking-wider">
                  Frais en token
                  <span class="ml-1 text-[10px] font-normal normal-case tracking-normal">(optionnel)</span>
                </p>
                <p class="text-[11px] text-text-muted dark:text-text-dark-muted mt-0.5">Si les frais ont été prélevés dans un autre token (ex : BNB, ETH).</p>
              </div>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <BaseInput
                  v-model="txForm.fee_asset_key!"
                  label="Symbole du token"
                  @input="(e: Event) => { txForm.fee_asset_key = (e.target as HTMLInputElement).value.toUpperCase() }"
                />
                <BaseInput
                  v-model="txForm.fee_amount!"
                  label="Quantité"
                  type="number"
                  step="any"
                  min="0"
                />
              </div>
              <Transition name="cv-reveal">
                <div
                  v-if="txForm.fee_asset_key && txForm.fee_amount && Number(txForm.fee_amount) > 0"
                  class="rounded-secondary bg-info/10 border border-info/20 px-3 py-2 flex items-center gap-2"
                >
                  <Check class="w-3.5 h-3.5 text-info shrink-0" />
                  <p class="text-xs text-info">{{ txForm.fee_amount }} {{ txForm.fee_asset_key }} seront déduits du solde.</p>
                </div>
              </Transition>
            </div>
          </template>

          <template v-else-if="txForm.type === 'TRANSFER_TO_ACCOUNT'">
            <!-- Toggle 2 options -->
            <div class="inline-flex items-center gap-0.5 bg-surface dark:bg-surface-dark p-1 rounded-button border border-surface-border dark:border-surface-dark-border">
              <button
                type="button"
                @click="feeMode = 'none'; clearFeeLeg()"
                :class="[
                  'px-3 py-1.5 text-sm font-medium rounded-secondary transition',
                  feeMode === 'none'
                    ? 'bg-primary text-primary-content shadow-sm'
                    : 'text-text-muted dark:text-text-dark-muted hover:text-text-main dark:hover:text-text-dark-main',
                ]"
              >Pas de frais</button>
              <button
                type="button"
                @click="feeMode = 'token'; txForm.fee_included = false; txForm.fee_eur = undefined; txForm.fee_percentage = undefined"
                :class="[
                  'px-3 py-1.5 text-sm font-medium rounded-secondary transition',
                  feeMode === 'token'
                    ? 'bg-primary text-primary-content shadow-sm'
                    : 'text-text-muted dark:text-text-dark-muted hover:text-text-main dark:hover:text-text-dark-main',
                ]"
              >Frais on-chain</button>
            </div>

            <div v-if="feeMode === 'none'" class="flex items-center gap-1.5">
              <Circle class="w-3.5 h-3.5 text-text-muted dark:text-text-dark-muted shrink-0" />
              <span class="text-[11px] text-text-muted dark:text-text-dark-muted leading-relaxed">Aucun frais de réseau. Le solde est débité uniquement du montant transféré.</span>
            </div>

            <template v-else-if="feeMode === 'token'">
              <div class="space-y-3">
                <p class="text-xs text-text-muted dark:text-text-dark-muted">Frais de réseau prélevés dans un token (ex : ETH pour le gaz, BNB, SOL…)</p>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <BaseInput
                    v-model="txForm.fee_asset_key!"
                    label="Token de frais"
                    placeholder="ETH, BNB…"
                    @input="(e: Event) => { txForm.fee_asset_key = (e.target as HTMLInputElement).value.toUpperCase() }"
                    required
                  />
                  <BaseInput
                    v-model="txForm.fee_amount!"
                    label="Quantité prélevée"
                    type="number"
                    step="any"
                    min="0"
                    required
                  />
                </div>
                <Transition name="cv-reveal">
                  <div
                    v-if="txForm.fee_asset_key && txForm.fee_amount && Number(txForm.fee_amount) > 0"
                    class="rounded-secondary bg-info/10 border border-info/20 px-3 py-2 flex items-center gap-2"
                  >
                    <Check class="w-3.5 h-3.5 text-info shrink-0" />
                    <p class="text-xs text-info">{{ txForm.fee_amount }} {{ txForm.fee_asset_key }} seront déduits du solde du compte source.</p>
                  </div>
                </Transition>
              </div>
            </template>
          </template>

          <template v-else>
            <!-- Toggle 3 options -->
            <div class="inline-flex items-center gap-0.5 bg-surface dark:bg-surface-dark p-1 rounded-button border border-surface-border dark:border-surface-dark-border">
              <button
                type="button"
                @click="feeMode = 'none'; clearFeeLeg()"
                :class="[
                  'px-3 py-1.5 text-sm font-medium rounded-secondary transition',
                  feeMode === 'none'
                    ? 'bg-primary text-primary-content shadow-sm'
                    : 'text-text-muted dark:text-text-dark-muted hover:text-text-main dark:hover:text-text-dark-main',
                ]"
              >Pas de frais</button>
              <button
                type="button"
                @click="feeMode = 'included'; txForm.fee_included = true; txForm.fee_eur = undefined; txForm.fee_percentage = undefined"
                :class="[
                  'px-3 py-1.5 text-sm font-medium rounded-secondary transition',
                  feeMode === 'included'
                    ? 'bg-primary text-primary-content shadow-sm'
                    : 'text-text-muted dark:text-text-dark-muted hover:text-text-main dark:hover:text-text-dark-main',
                ]"
              >Inclus dans le taux</button>
              <button
                type="button"
                @click="feeMode = 'separate'; txForm.fee_included = false; txForm.fee_eur = undefined; txForm.fee_percentage = undefined"
                :class="[
                  'px-3 py-1.5 text-sm font-medium rounded-secondary transition',
                  feeMode === 'separate'
                    ? 'bg-primary text-primary-content shadow-sm'
                    : 'text-text-muted dark:text-text-dark-muted hover:text-text-main dark:hover:text-text-dark-main',
                ]"
              >Frais séparés</button>
            </div>

            <div v-if="feeMode === 'none'" class="flex items-center gap-1.5">
              <Circle class="w-3.5 h-3.5 text-text-muted dark:text-text-dark-muted shrink-0" />
              <span class="text-[11px] text-text-muted dark:text-text-dark-muted leading-relaxed">Aucun frais comptabilisé. Le PRU reste calculé sur la cotation précédente.</span>
            </div>

            <template v-else-if="feeMode === 'included'">
              <div class="flex items-center gap-1.5">
                <Circle class="w-3.5 h-3.5 text-text-muted dark:text-text-dark-muted shrink-0" />
                <span class="text-[11px] text-text-muted dark:text-text-dark-muted leading-relaxed">Frais inclus dans le taux de change. Une ligne FEE sera créée pour débiter le solde.</span>
              </div>
              <div class="grid grid-cols-2 gap-3">
                <BaseInput
                  v-model="txForm.fee_asset_key!"
                  label="Symbole du token"
                  @input="(e: Event) => { txForm.fee_asset_key = (e.target as HTMLInputElement).value.toUpperCase() }"
                  required
                />
                <BaseInput
                  v-model="txForm.fee_amount!"
                  label="Quantité"
                  type="number"
                  step="any"
                  min="0"
                  required
                />
              </div>
              <Transition name="cv-reveal">
                <div
                  v-if="txForm.fee_asset_key && txForm.fee_amount && Number(txForm.fee_amount) > 0"
                  class="rounded-secondary bg-info/10 border border-info/20 px-3 py-2 flex items-center gap-2"
                >
                  <Check class="w-3.5 h-3.5 text-info shrink-0" />
                  <p class="text-xs text-info">{{ txForm.fee_amount }} {{ txForm.fee_asset_key }} seront déduits de ton solde. PRU inchangé.</p>
                </div>
              </Transition>
            </template>

            <!-- Frais séparés : fee_eur requis → augmente le PRU -->
            <template v-else-if="feeMode === 'separate'">
              <div class="space-y-3">
                <!-- Label -->
                <label class="block text-sm font-medium text-text-main dark:text-text-dark-main">
                  Montant des frais <span class="text-danger ml-0.5">*</span>
                </label>

                <!-- Input + unit toggle -->
                <div class="relative">
                  <input
                    :value="feeDisplayValue"
                    @input="onUnifiedFeeInput(($event.target as HTMLInputElement).value)"
                    type="text"
                    inputmode="decimal"
                    required
                    :placeholder="feeInputMode === 'eur' ? '0.00' : '0.00'"
                    class="w-full pl-4 pr-26 py-3 rounded-input border border-surface-border dark:border-surface-dark-border bg-surface dark:bg-surface-dark text-lg font-semibold tabular-nums text-text-main dark:text-text-dark-main placeholder:text-text-muted/30 focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition duration-150"
                  />
                  <!-- Embedded unit toggle pill -->
                  <div class="absolute inset-y-0 right-2 flex items-center">
                    <div class="flex items-center bg-background-subtle dark:bg-background-dark rounded-button p-0.5 border border-surface-border/60 dark:border-surface-dark-border/60 shadow-sm">
                      <button
                        type="button"
                        @click="feeInputMode = 'eur'"
                        :class="[
                          'relative z-10 px-3 py-1 text-xs font-bold rounded-secondary transition duration-200',
                          feeInputMode === 'eur'
                            ? 'bg-primary text-primary-content shadow-sm'
                            : 'text-text-muted dark:text-text-dark-muted hover:text-text-main dark:hover:text-text-dark-main',
                        ]"
                      >EUR</button>
                      <button
                        type="button"
                        @click="feeInputMode = 'percent'"
                        :class="[
                          'relative z-10 px-3 py-1 text-xs font-bold rounded-secondary transition duration-200',
                          feeInputMode === 'percent'
                            ? 'bg-primary text-primary-content shadow-sm'
                            : 'text-text-muted dark:text-text-dark-muted hover:text-text-main dark:hover:text-text-dark-main',
                        ]"
                      >%</button>
                    </div>
                  </div>
                </div>

                <!-- Live conversion display -->
                <Transition name="cv-reveal">
                  <div v-if="feeConversionDisplay" class="flex items-center gap-2 pl-0.5">
                    <div class="flex items-center justify-center w-5 h-5 rounded-full bg-primary/10">
                      <ArrowLeftRight class="w-3 h-3 text-primary" />
                    </div>
                    <span class="text-xs text-text-muted dark:text-text-dark-muted">
                      ≈ <span class="font-semibold text-primary">{{ feeConversionDisplay }}</span>
                    </span>
                  </div>
                </Transition>
              </div>

              <div class="grid grid-cols-2 gap-3">
                <BaseInput
                  v-model="txForm.fee_asset_key!"
                  label="Symbole du token"
                  @input="(e: Event) => { txForm.fee_asset_key = (e.target as HTMLInputElement).value.toUpperCase() }"
                  required
                />
                <BaseInput
                  v-model="txForm.fee_amount!"
                  label="Quantité"
                  type="number"
                  step="any"
                  min="0"
                  required
                />
              </div>

              <Transition name="cv-reveal">
                <div
                  v-if="txForm.fee_eur && Number(txForm.fee_eur) > 0"
                  class="rounded-card bg-warning/8 dark:bg-warning/15 border border-warning/20 px-5 py-4 space-y-3"
                >
                  <div>
                    <p class="text-[10px] font-semibold uppercase tracking-wider text-warning/70 mb-1">Coût total</p>
                    <p class="text-xl font-bold text-text-main dark:text-text-dark-main tabular-nums">
                      {{ (Number(txForm.eur_amount || 0) + Number(txForm.fee_eur)).toLocaleString('fr-FR', { maximumFractionDigits: 2 }) }}&nbsp;€
                    </p>
                  </div>
                  <div v-if="previewPru" class="border-t border-warning/20 pt-3">
                    <div class="flex items-center justify-between mb-1">
                      <p class="text-[10px] font-semibold uppercase tracking-wider text-primary/70">PRU prévisionnel</p>
                      <span class="text-[10px] font-medium text-warning bg-warning/10 px-1.5 py-0.5 rounded-badge">frais inclus</span>
                    </div>
                    <p class="text-xl font-bold text-text-main dark:text-text-dark-main tabular-nums">
                      1&nbsp;{{ txForm.asset_key }}&nbsp;=&nbsp;{{ previewPru.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 6 }) }}&nbsp;€
                    </p>
                  </div>
                </div>
              </Transition>
            </template>
          </template>
        </div>
      </div>

      <template #footer>
        <div class="flex justify-between w-full">
          <!-- Edit footer -->
          <template v-if="editingTxId">
            <BaseButton v-if="!editingLegOfOperation" variant="danger" @click="deleteTransaction(editingTxId)">Supprimer</BaseButton>
            <div class="ml-auto flex gap-2">
              <BaseButton variant="ghost" @click="showTxModal = false">Annuler</BaseButton>
              <BaseButton :loading="crypto.isLoading" @click="handleSubmitTransaction">Enregistrer</BaseButton>
            </div>
          </template>

          <!-- Wizard footer -->
          <template v-else>
            <div>
              <BaseButton v-if="wizardStep > 1" variant="ghost" @click="prevWizardStep">
                <span class="flex items-center gap-1">
                  <ChevronLeft class="w-4 h-4" />
                  Retour
                </span>
              </BaseButton>
              <BaseButton
                v-else
                variant="ghost"
                size="sm"
                :disabled="!hasVisionProvider"
                :title="hasVisionProvider ? 'Importer depuis une photo' : 'Configurez un provider IA avec support Vision (Google, Anthropic ou OpenRouter) pour activer cette fonctionnalité'"
                @click="openPhotoImport(txForm.account_id); showTxModal = false"
              >
                <Camera class="w-4 h-4 sm:mr-1.5" />
                <span class="hidden sm:inline">Depuis une photo</span>
              </BaseButton>
            </div>
            <div class="flex gap-2">
              <BaseButton variant="ghost" @click="showTxModal = false">Annuler</BaseButton>
              <template v-if="isLastStep">
                <BaseButton :loading="crypto.isLoading || bank.isLoading" @click="handleSubmitTransaction">
                  <span class="flex items-center gap-1.5">
                    <Check class="w-4 h-4" />
                    Confirmer
                  </span>
                </BaseButton>
              </template>
              <BaseButton v-else @click="nextWizardStep">
                <span class="flex items-center gap-1">
                  Continuer
                  <ChevronRight class="w-4 h-4" />
                </span>
              </BaseButton>
            </div>
          </template>
        </div>
      </template>
    </BaseModal>

    <!-- ── CSV Import Modal ────────────────────────────── -->
    <CsvImportModal
      :open="showCsvImportModal"
      :account-id="csvImportAccountId || ''"
      asset-type="crypto"
      :accounts="crypto.accounts"
      :on-import="handleCsvImport"
      @update:account-id="id => csvImportAccountId = id"
      @close="showCsvImportModal = false"
    />

    <!-- ── Binance Import Modal ────────────────────────── -->
    <BinanceImportModal
      :open="showBinanceImportModal"
      :account-id="binanceImportAccountId || ''"
      :accounts="crypto.accounts"
      @update:account-id="id => binanceImportAccountId = id"
      @close="showBinanceImportModal = false"
      @imported="handleBinanceImported"
    />

    <!-- ── Platform Import Modal (unified) ────────────── -->
    <PlatformImportModal
      :open="showPlatformImportModal"
      category="crypto"
      :accounts="crypto.accounts"
      v-model:accountId="platformImportAccountId"
      @close="showPlatformImportModal = false"
      @imported="handlePlatformImported"
    />

    <!-- ── Photo Import Modal ─────────────────────────── -->
    <PhotoImportModal
      :open="showPhotoImportModal"
      asset-type="crypto"
      :account-id="photoImportAccountId || ''"
      @confirm="handlePhotoImport"
      @close="showPhotoImportModal = false"
    />
  </div>
</template>