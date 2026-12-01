/**
 * Axis 1 + axis 2: the routes added after the login (folders, share links)
 * must also require a valid login token. Share links stay public.
 * Uses the real Express app, with a fake database.
 */
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import request from 'supertest'
import app from '../src/app.js'
import { query } from '../src/config/db.js'
import { issueToken } from '../src/auth/session.js'

vi.mock('../src/config/db.js', () => ({ query: vi.fn() }))

const ID = '3f2c1a9e-8b7d-4c6e-9f10-1234567890ab'
const user = { id: 'alice-id', role: 'user' }

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('JWT_SECRET', 'unit-test-only-key-with-more-than-32-characters')
  query.mockResolvedValue({ rows: [] })
})
afterEach(() => vi.unstubAllEnvs())

describe('private routes need a login token', () => {
  const requests = [
    ['get', '/api/folders'],
    ['post', '/api/folders'],
    ['get', `/api/folders/${ID}`],
    ['put', `/api/folders/${ID}`],
    ['delete', `/api/folders/${ID}`],
    ['get', '/api/links'],
    ['delete', `/api/links/${ID}`],
    ['post', `/api/files/${ID}/links`],
    ['post', `/api/files/${ID}/shares`],
    ['get', '/api/shares'],
    ['delete', `/api/shares/${ID}`],
    ['get', '/api/shared-with-me'],
    ['get', `/api/shared-with-me/${ID}/download`],
    ['post', `/api/folders/${ID}/shares`],
    ['get', `/api/shared-with-me/folders/${ID}`]
  ]

  for (const [method, path] of requests) {
    it(`refuses an anonymous ${method.toUpperCase()} ${path}`, async () => {
      const res = await request(app)[method](path)
      expect(res.status).toBe(401)
      expect(query).not.toHaveBeenCalled()
    })
  }

  it('refuses a fake token', async () => {
    const res = await request(app).get('/api/folders').set('Authorization', 'Bearer not-a-real-token')
    expect(res.status).toBe(401)
  })
})

describe('the login identity is used for folders and links', () => {
  it('lists the folders of the logged-in user only', async () => {
    const res = await request(app).get('/api/folders').set('Authorization', 'Bearer ' + issueToken(user))
    expect(res.status).toBe(200)
    expect(query.mock.calls.at(-1)[1]).toEqual([user.id])
  })

  it('lists the share links of the logged-in user only', async () => {
    const res = await request(app).get('/api/links').set('Authorization', 'Bearer ' + issueToken(user))
    expect(res.status).toBe(200)
    expect(query.mock.calls.at(-1)[1]).toEqual([user.id])
  })
})

describe('share links stay public (people without an account)', () => {
  it('answers an unknown link with 404, not 401', async () => {
    const res = await request(app).get('/api/public/links/' + 'a'.repeat(43))
    expect(res.status).toBe(404)
  })

  it('does not ask for a login token to download through a link', async () => {
    const res = await request(app).post('/api/public/links/' + 'a'.repeat(43) + '/download')
    expect(res.status).toBe(404)
  })
})
