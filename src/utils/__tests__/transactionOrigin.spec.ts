import { describe, expect, it } from 'vitest'

import { originLabel } from '@/utils/transactionOrigin'

describe('originLabel', () => {
  it('names each origin the API writes', () => {
    expect(originLabel('manual')).toBe('Saisie')
    expect(originLabel('auto_provision')).toBe('Provision auto')
    expect(originLabel('photo')).toBe('Photo')
    expect(originLabel('bulk')).toBe('Import CSV')
    expect(originLabel('csv:degiro')).toBe('Import Degiro')
    expect(originLabel('csv:generic_stock')).toBe('Import CSV')
  })

  it('keeps an unknown parser readable and says nothing of an unknown origin', () => {
    expect(originLabel('csv:new_broker')).toBe('Import new_broker')
    expect(originLabel(null)).toBeNull()
    expect(originLabel(undefined)).toBeNull()
  })
})
