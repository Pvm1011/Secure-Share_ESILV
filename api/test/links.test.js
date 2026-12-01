/**
 * Integration tests for the share links API (SCRUM-26, FR-STO-06).
 * The service is replaced by fakes (vi.mock), so these tests run without Docker.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import express from 'express'
import request from 'supertest'
import router from '../src/routes/auto/links.route.js'
import {
  createLink,
  listLinks,
  revokeLink,
  getLinkInfo,
  downloadWithLink,
  LinkError
} from '../src/services/link.service.js'
import { QuarantineError } from '../src/services/file.service.js'
import { errorHandler } from '../src/utils/errorHandler.js'

vi.mock('../src/services/link.service.js', async (importOriginal) => {
  const original = await importOriginal()
  return {
    LinkError: original.LinkError,
    createLink: vi.fn(),
    listLinks: vi.fn(),
    revokeLink: vi.fn(),
    getLinkInfo: vi.fn(),
    downloadWithLink: vi.fn()
  }
})

const FILE_ID = '3f2c1a9e-8b7d-4c6e-9f10-1234567890ab'
const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000'
const TOKEN = 'a'.repeat(43)
const LINK_ID = 'b2c3d4e5-0000-4000-8000-0000000000aa'

const app = express()
app.use(express.json())
// In the real app, the authenticate middleware (axis 1) sets req.user from the login token
app.use((req, res, next) => {
  req.user = { id: 'test-owner' }
  next()
})
app.use(router)
app.use(errorHandler)

beforeEach(() => {
  vi.clearAllMocks()
  createLink.mockImplementation(async (_owner, fileId) => (
    fileId === FILE_ID ? { id: 'link-1', token: TOKEN, url: `http://localhost:3000/s/${TOKEN}` } : null
  ))
  getLinkInfo.mockResolvedValue({ file_name: 'report.pdf', needs_password: false })
  downloadWithLink.mockResolvedValue({ name: 'report.txt', mimeType: 'text/plain', content: Buffer.from('hello') })
  listLinks.mockResolvedValue([{ id: LINK_ID, file_name: 'report.pdf', status: 'active' }])
  revokeLink.mockImplementation(async (_owner, id) => id === LINK_ID)
})

describe('POST /api/files/:fileId/links', () => {
  it('creates a link and returns 201 with its address', async () => {
    const res = await request(app)
      .post(`/api/files/${FILE_ID}/links`)
      .send({ expiresInDays: 7, password: 'longenough', maxDownloads: 3 })

    expect(res.status).toBe(201)
    expect(res.body.link.url).toContain('/s/')
    expect(createLink).toHaveBeenCalledWith('test-owner', FILE_ID, { expiresInDays: 7, password: 'longenough', maxDownloads: 3 })
  })

  it('works without any option', async () => {
    const res = await request(app).post(`/api/files/${FILE_ID}/links`)
    expect(res.status).toBe(201)
    expect(createLink).toHaveBeenCalledWith('test-owner', FILE_ID, {})
  })

  it('returns 404 for an unknown file', async () => {
    const res = await request(app).post(`/api/files/${UNKNOWN_ID}/links`).send({})
    expect(res.status).toBe(404)
  })

  it('returns 404 for an id that is not a UUID, without calling the service', async () => {
    const res = await request(app).post('/api/files/123/links').send({})
    expect(res.status).toBe(404)
    expect(createLink).not.toHaveBeenCalled()
  })

  it('returns 403 for a file that is not clean (FR-THR-05)', async () => {
    createLink.mockRejectedValueOnce(new QuarantineError('pending'))
    const res = await request(app).post(`/api/files/${FILE_ID}/links`).send({})
    expect(res.status).toBe(403)
    expect(res.body.message).toContain('scan status')
  })

  it('returns 400 for invalid options', async () => {
    createLink.mockRejectedValueOnce(new LinkError(400, 'expiresInDays must be a whole number between 1 and 30'))
    const res = await request(app).post(`/api/files/${FILE_ID}/links`).send({ expiresInDays: 90 })
    expect(res.status).toBe(400)
  })
})

describe('GET /api/public/links/:token', () => {
  it('describes the shared file', async () => {
    const res = await request(app).get(`/api/public/links/${TOKEN}`)
    expect(res.status).toBe(200)
    expect(res.body.link.file_name).toBe('report.pdf')
    expect(getLinkInfo).toHaveBeenCalledWith(TOKEN)
  })

  it('returns 410 for an expired link', async () => {
    getLinkInfo.mockRejectedValueOnce(new LinkError(410, 'This link has expired'))
    const res = await request(app).get(`/api/public/links/${TOKEN}`)
    expect(res.status).toBe(410)
    expect(res.body.message).toBe('This link has expired')
  })

  it('returns 404 for an unknown link', async () => {
    getLinkInfo.mockRejectedValueOnce(new LinkError(404, 'Link not found'))
    const res = await request(app).get(`/api/public/links/${TOKEN}`)
    expect(res.status).toBe(404)
  })
})

describe('POST /api/public/links/:token/download', () => {
  it('sends the file as an attachment', async () => {
    const res = await request(app).post(`/api/public/links/${TOKEN}/download`).send({ password: 'longenough' })
    expect(res.status).toBe(200)
    expect(res.headers['content-disposition']).toContain('report.txt')
    expect(res.text).toBe('hello')
    expect(downloadWithLink).toHaveBeenCalledWith(TOKEN, 'longenough')
  })

  it('works without a body', async () => {
    const res = await request(app).post(`/api/public/links/${TOKEN}/download`)
    expect(res.status).toBe(200)
    expect(downloadWithLink).toHaveBeenCalledWith(TOKEN, undefined)
  })

  it('sends a generic type when the file has none', async () => {
    downloadWithLink.mockResolvedValueOnce({ name: 'data', mimeType: null, content: Buffer.from('x') })
    const res = await request(app).post(`/api/public/links/${TOKEN}/download`)
    expect(res.headers['content-type']).toContain('application/octet-stream')
  })

  it('returns 401 for a wrong password', async () => {
    downloadWithLink.mockRejectedValueOnce(new LinkError(401, 'Wrong password'))
    const res = await request(app).post(`/api/public/links/${TOKEN}/download`).send({ password: 'nope' })
    expect(res.status).toBe(401)
    expect(res.body.error).toBe(true)
  })

  it('returns 410 when the download limit is reached', async () => {
    downloadWithLink.mockRejectedValueOnce(new LinkError(410, 'This link has reached its download limit'))
    const res = await request(app).post(`/api/public/links/${TOKEN}/download`)
    expect(res.status).toBe(410)
  })
})

describe('GET /api/links (SCRUM-28)', () => {
  it('returns my active links', async () => {
    const res = await request(app).get('/api/links')
    expect(res.status).toBe(200)
    expect(res.body.links).toHaveLength(1)
    expect(listLinks).toHaveBeenCalledWith('test-owner', { all: false })
  })

  it('returns all my links with ?all=true', async () => {
    const res = await request(app).get('/api/links?all=true')
    expect(res.status).toBe(200)
    expect(listLinks).toHaveBeenCalledWith('test-owner', { all: true })
  })

  it('returns 500 when the database fails', async () => {
    listLinks.mockRejectedValueOnce(new Error('db down'))
    const res = await request(app).get('/api/links')
    expect(res.status).toBe(500)
  })
})

describe('DELETE /api/links/:linkId (SCRUM-27)', () => {
  it('revokes a link and returns 204', async () => {
    const res = await request(app).delete(`/api/links/${LINK_ID}`)
    expect(res.status).toBe(204)
    expect(revokeLink).toHaveBeenCalledWith('test-owner', LINK_ID)
  })

  it('returns 404 for an unknown link', async () => {
    const res = await request(app).delete(`/api/links/${UNKNOWN_ID}`)
    expect(res.status).toBe(404)
  })

  it('returns 404 for an id that is not a UUID, without calling the service', async () => {
    const res = await request(app).delete('/api/links/123')
    expect(res.status).toBe(404)
    expect(revokeLink).not.toHaveBeenCalled()
  })

  it('returns 500 when the database fails', async () => {
    revokeLink.mockRejectedValueOnce(new Error('db down'))
    const res = await request(app).delete(`/api/links/${LINK_ID}`)
    expect(res.status).toBe(500)
  })
})
