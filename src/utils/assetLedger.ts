import type { AssetResponse } from '@/types'

/** Where a possession stands: still owned, sold, or given away (a sale at 0). */
export type AssetLedgerStatus = 'owned' | 'sold' | 'given'

export interface AssetLedgerRow {
  asset: AssetResponse
  status: AssetLedgerStatus
  /** ISO day of the acquisition; null when the user never gave one. */
  boughtAt: string | null
  purchase: number | null
  soldAt: string | null
  /** The sale price, or for an asset still owned its latest estimate. */
  value: number | null
  /** `value` minus the purchase price; null without a purchase price, or for a gift. */
  change: number | null
  /** The row's latest movement, for the default newest-first order. */
  lastMove: string
}

const positive = (value: number | string | null | undefined): number | null => {
  const n = Number(value)
  return value !== null && value !== undefined && Number.isFinite(n) && n > 0 ? n : null
}

export function buildAssetLedger(assets: AssetResponse[]): AssetLedgerRow[] {
  return assets
    .map((asset): AssetLedgerRow => {
      const purchase = positive(asset.purchase_price)
      const soldAt = asset.sold_at?.slice(0, 10) ?? null
      const status: AssetLedgerStatus = soldAt === null ? 'owned' : positive(asset.sold_price) === null ? 'given' : 'sold'
      const value = status === 'owned' ? Number(asset.estimated_value) : status === 'sold' ? Number(asset.sold_price) : null
      const boughtAt = asset.acquisition_date?.slice(0, 10) ?? null
      return {
        asset,
        status,
        boughtAt,
        purchase,
        soldAt,
        value,
        change: value !== null && purchase !== null ? value - purchase : null,
        lastMove: soldAt ?? boughtAt ?? asset.created_at.slice(0, 10),
      }
    })
    .sort((a, b) => b.lastMove.localeCompare(a.lastMove))
}

export function matchesAssetLedger(row: AssetLedgerRow, query: string): boolean {
  const q = query.trim().toLocaleLowerCase('fr')
  return !q || `${row.asset.name} ${row.asset.category}`.toLocaleLowerCase('fr').includes(q)
}
