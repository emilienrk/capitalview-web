/**
 * Where a stock or crypto transaction comes from (capitalview-api,
 * docs/stock-ledger.md O1): a short label shown beside the row.
 */

export const ORIGIN_MANUAL = 'manual'
export const ORIGIN_AUTO_PROVISION = 'auto_provision'

const SOURCE_LABELS: Record<string, string> = {
  generic_stock: 'CSV',
  generic_crypto: 'CSV',
  degiro: 'Degiro',
  trade_republic: 'Trade Republic',
  trade_republic_crypto: 'Trade Republic',
  binance: 'Binance',
  kraken: 'Kraken',
  coinbase: 'Coinbase',
}

/** The label of an origin; null when it is unknown (rows stored before it was kept). */
export function originLabel(origin: string | null | undefined): string | null {
  if (!origin) return null
  if (origin === ORIGIN_MANUAL) return 'Saisie'
  if (origin === ORIGIN_AUTO_PROVISION) return 'Provision auto'
  if (origin === 'photo') return 'Photo'
  if (origin === 'bulk') return 'Import CSV'
  if (origin.startsWith('csv:')) {
    const source = origin.slice(4)
    return `Import ${SOURCE_LABELS[source] ?? source}`
  }
  return origin
}

/** Why a provision row has no edit button. */
export const PROVISION_HINT =
  "Écrite par l'application pour couvrir un achat sans espèces. Elle se recalcule seule et disparaît quand un dépôt réel la couvre."
