import { describe, expect, it } from 'vitest'

import { buildAssetLedger, matchesAssetLedger } from '@/utils/assetLedger'
import type { AssetResponse } from '@/types'

function asset(overrides: Partial<AssetResponse>): AssetResponse {
  return {
    id: 'a',
    name: 'Vélo',
    description: null,
    category: 'Sport',
    purchase_price: null,
    estimated_value: 0,
    currency: 'EUR',
    acquisition_date: null,
    profit_loss: null,
    sold_price: null,
    sold_at: null,
    last_valuation_date: null,
    created_at: '2025-02-10T09:00:00Z',
    updated_at: '2025-02-10T09:00:00Z',
    ...overrides,
  }
}

describe('buildAssetLedger', () => {
  it('compares a sale with the purchase price', () => {
    const [row] = buildAssetLedger([
      asset({ purchase_price: 500, acquisition_date: '2024-03-01', sold_price: 420, sold_at: '2025-06-15' }),
    ])
    expect(row).toMatchObject({ status: 'sold', boughtAt: '2024-03-01', soldAt: '2025-06-15', value: 420, change: -80 })
  })

  it('compares an owned asset by its latest estimate', () => {
    const [row] = buildAssetLedger([asset({ purchase_price: '1450' as never, estimated_value: '1100' as never })])
    expect(row).toMatchObject({ status: 'owned', purchase: 1450, value: 1100, change: -350 })
  })

  it('reads a sale at 0 as a gift, with no loss', () => {
    const [row] = buildAssetLedger([asset({ purchase_price: 300, sold_price: 0, sold_at: '2025-01-01' })])
    expect(row).toMatchObject({ status: 'given', value: null, change: null })
  })

  it('gives no difference without a purchase price', () => {
    const [row] = buildAssetLedger([asset({ estimated_value: 800 })])
    expect(row).toMatchObject({ purchase: null, change: null, boughtAt: null })
  })

  it('puts the latest movement first, a sale counting over an older purchase', () => {
    const rows = buildAssetLedger([
      asset({ id: 'old', acquisition_date: '2021-01-01', sold_price: 10, sold_at: '2025-05-05' }),
      asset({ id: 'new', acquisition_date: '2024-01-01' }),
      asset({ id: 'undated' }),
    ])
    expect(rows.map((r) => r.asset.id)).toEqual(['old', 'undated', 'new'])
  })
})

describe('matchesAssetLedger', () => {
  it('finds a row by name or category, ignoring case', () => {
    const [row] = buildAssetLedger([asset({ name: 'PlayStation 5', category: 'Électronique' })])
    expect(matchesAssetLedger(row!, 'playstation')).toBe(true)
    expect(matchesAssetLedger(row!, 'électro')).toBe(true)
    expect(matchesAssetLedger(row!, 'vélo')).toBe(false)
  })
})
