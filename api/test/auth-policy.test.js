import { afterEach, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { checkPasswordBreach } from '../src/auth/breach.js'
import { validatePassword } from '../src/auth/password.js'

afterEach(() => vi.unstubAllGlobals())

it('enforces every condition of the registration policy', () => {
  for (const password of ['short', 'alllowercase123!', 'ALLUPPERCASE123!', 'MissingNumberHere!', 'MissingSymbol123']) {
    expect(validatePassword(password).valid).toBe(false)
  }
  expect(validatePassword('LocalExample!2026').valid).toBe(true)
})

it('sends only the prefix and treats zero-count padding as clean', async () => {
  const pw = 'LocalExample!2026'
  const hash = createHash('sha1').update(pw).digest('hex').toUpperCase()
  const lookup = vi.fn()
  vi.stubGlobal('fetch', lookup)
  for (const count of [0, 3]) {
    lookup.mockResolvedValueOnce(new Response(hash.slice(5) + ':' + count))
    expect(await checkPasswordBreach(pw)).toEqual({ breached: count > 0, count })
  }
  expect(lookup.mock.calls[0][0]).toBe('https://api.pwnedpasswords.com/range/' + hash.slice(0, 5))
})

it('rejects invalid responses and unavailable lookups', async () => {
  const lookup = vi.fn()
  vi.stubGlobal('fetch', lookup)
  lookup.mockResolvedValueOnce(new Response('invalid'))
  await expect(checkPasswordBreach('example')).rejects.toThrow()
  lookup.mockResolvedValueOnce(new Response('', { status: 503 }))
  await expect(checkPasswordBreach('example')).rejects.toThrow()
})
