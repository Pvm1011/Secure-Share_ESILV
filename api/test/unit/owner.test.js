import { describe, it, expect } from 'vitest'
import { getOwnerId } from '../../src/utils/owner.js'

describe('getOwnerId', () => {
  it('uses the logged-in user', () => {
    expect(getOwnerId({ user: { id: 'u-42' } })).toBe('u-42')
  })

  it('refuses a request without a logged-in user (401)', () => {
    expect(() => getOwnerId({})).toThrow('Please sign in again.')
    try {
      getOwnerId({ user: {} })
    } catch (err) {
      expect(err.status).toBe(401)
    }
  })
})
