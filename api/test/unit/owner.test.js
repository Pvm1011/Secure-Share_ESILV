import { describe, it, expect } from 'vitest'
import { getOwnerId } from '../../src/utils/owner.js'

describe('getOwnerId', () => {
  it('uses the logged-in user when there is one', () => {
    expect(getOwnerId({ user: { id: 'u-42' } })).toBe('u-42')
  })

  it('falls back to demo-user before login exists', () => {
    expect(getOwnerId({})).toBe('demo-user')
  })
})
