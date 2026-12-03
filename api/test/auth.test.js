import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import request from 'supertest'
import argon2 from 'argon2'
import app from '../src/app.js'
import { query } from '../src/config/db.js'
import { checkPasswordBreach } from '../src/auth/breach.js'
import { issueToken } from '../src/auth/session.js'

vi.mock('../src/config/db.js', () => ({ query: vi.fn() }))
vi.mock('../src/auth/breach.js', () => ({ checkPasswordBreach: vi.fn() }))

const input = { username: 'Alice', email: 'Alice@example.test', password: 'LocalExample!2026' }
const user = { id: 'alice-id', username: input.username, email: input.email.toLowerCase(), role: 'user' }

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('JWT_SECRET', 'unit-test-only-key-with-more-than-32-characters')
  checkPasswordBreach.mockResolvedValue({ breached: false })
})
afterEach(() => vi.unstubAllEnvs())

it('registers a regular user with a hash and uses login identity for the file list', async () => {
  query.mockResolvedValueOnce({ rows: [user] })
  const created = await request(app).post('/api/auth/register').send({ ...input, role: 'admin' })
  expect(created.status).toBe(201)
  const [, args] = query.mock.calls[0]
  expect(args.slice(0, 2)).toEqual([input.username, user.email])
  expect(args).toHaveLength(3)
  expect(await argon2.verify(args[2], input.password)).toBe(true)
  query.mockResolvedValueOnce({ rows: [{ ...user, password_hash: args[2] }] })
  const login = await request(app).post('/api/auth/login').send(input)
  expect(login.status).toBe(200)
  expect(login.body.user).toEqual(user)
  query.mockResolvedValueOnce({ rows: [] })
  const files = await request(app).get('/api/files').set('Authorization', 'Bearer ' + login.body.token)
  expect(files.status).toBe(200)
  expect(query.mock.calls.at(-1)[1]).toEqual([user.id])
})

it('rejects anonymous file and admin requests before contacting storage', async () => {
  for (const path of ['/api/files', '/api/scans', '/api/quarantine']) {
    expect((await request(app).get(path)).status).toBe(401)
  }
  expect((await request(app).get('/api/files').set('Authorization', 'Bearer invalid')).status).toBe(401)
  expect(query).not.toHaveBeenCalled()
})

it('rejects a regular user on admin routes', async () => {
  const res = await request(app).get('/api/scans').set('Authorization', 'Bearer ' + issueToken(user))
  expect(res.status).toBe(403)
})

it('refuses a breached password and defers registration while the check is unavailable', async () => {
  checkPasswordBreach.mockResolvedValueOnce({ breached: true })
  expect((await request(app).post('/api/auth/register').send(input)).status).toBe(400)
  checkPasswordBreach.mockRejectedValueOnce(new Error('offline'))
  expect((await request(app).post('/api/auth/register').send(input)).status).toBe(503)
  expect(query).not.toHaveBeenCalled()
})

it('rejects unknown credentials and accounts requiring a second factor', async () => {
  query.mockResolvedValueOnce({ rows: [] })
  expect((await request(app).post('/api/auth/login').send(input)).status).toBe(401)
  query.mockResolvedValueOnce({ rows: [{ ...user, password_hash: await argon2.hash(input.password), two_factor_enabled: true }] })
  expect((await request(app).post('/api/auth/login').send(input)).status).toBe(403)
})

it('withholds the token for a wrong or already consumed authenticator code', async () => {
  vi.stubEnv('MASTER_KEY', '01'.repeat(32))
  const { encrypt, getMasterKey } = await import('../src/utils/crypto.js')
  const { iv, tag, data } = encrypt(Buffer.from('12345678901234567890'), getMasterKey())
  const row = { ...user, password_hash: await argon2.hash(input.password), two_factor_enabled: true, factor_seed: Buffer.concat([iv, tag, data]) }
  vi.spyOn(Date, 'now').mockReturnValue(59000)
  try {
    for (const [code, rowCount, status] of [['xxxxxx', 0, 401], ['287082', 1, 200], ['287082', 0, 401]]) {
      query.mockResolvedValueOnce({ rows: [row] })
      if (code === '287082') query.mockResolvedValueOnce({ rowCount })
      const res = await request(app).post('/api/auth/login').send({ ...input, code })
      expect(res.status).toBe(status)
      expect(Boolean(res.body.token)).toBe(status === 200)
    }
  } finally {
    vi.restoreAllMocks()
  }
})
