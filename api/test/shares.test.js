/**
 * Integration tests for sharing a file with another user (story 1).
 * The service is replaced by fakes (vi.mock), so these tests run without Docker.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import express from 'express'
import request from 'supertest'
import router from '../src/routes/auto/shares.route.js'
import {
  shareFile,
  shareFolder,
  listMyShares,
  revokeShare,
  listSharedWithMe,
  listFoldersSharedWithMe,
  getSharedFolderContent,
  downloadSharedFile,
  ShareError
} from '../src/services/share.service.js'
import { QuarantineError } from '../src/services/file.service.js'
import { errorHandler } from '../src/utils/errorHandler.js'

vi.mock('../src/services/share.service.js', async (importOriginal) => {
  const original = await importOriginal()
  return {
    ShareError: original.ShareError,
    shareFile: vi.fn(),
    shareFolder: vi.fn(),
    listMyShares: vi.fn(),
    revokeShare: vi.fn(),
    listSharedWithMe: vi.fn(),
    listFoldersSharedWithMe: vi.fn(),
    getSharedFolderContent: vi.fn(),
    downloadSharedFile: vi.fn()
  }
})

const FILE_ID = '3f2c1a9e-8b7d-4c6e-9f10-1234567890ab'
const SHARE_ID = 'c3c3c3c3-0000-4000-8000-000000000003'
const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000'
const FOLDER_ID = 'd4d4d4d4-0000-4000-8000-000000000004'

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
  shareFile.mockImplementation(async (_owner, fileId, email) => (
    fileId === FILE_ID ? { id: SHARE_ID, recipient: { email } } : null
  ))
  listMyShares.mockResolvedValue([{ id: SHARE_ID }])
  revokeShare.mockImplementation(async (_owner, id) => id === SHARE_ID)
  listSharedWithMe.mockResolvedValue([{ id: FILE_ID, original_name: 'report.pdf' }])
  listFoldersSharedWithMe.mockResolvedValue([{ id: FOLDER_ID, name: 'Invoices' }])
  shareFolder.mockImplementation(async (_owner, folderId, email) => (
    folderId === FOLDER_ID ? { id: SHARE_ID, folder_name: 'Invoices', recipient: { email } } : null
  ))
  getSharedFolderContent.mockImplementation(async (_user, folderId) => (
    folderId === FOLDER_ID ? { folder: { id: FOLDER_ID, name: 'Invoices' }, folders: [], files: [] } : null
  ))
  downloadSharedFile.mockImplementation(async (_user, fileId) => (
    fileId === FILE_ID ? { name: 'report.txt', mimeType: 'text/plain', content: Buffer.from('hello') } : null
  ))
})

describe('POST /api/files/:fileId/shares', () => {
  it('shares a file and returns 201', async () => {
    const res = await request(app).post(`/api/files/${FILE_ID}/shares`).send({ email: 'bob@example.test' })
    expect(res.status).toBe(201)
    expect(res.body.share.recipient.email).toBe('bob@example.test')
    expect(shareFile).toHaveBeenCalledWith('test-owner', FILE_ID, 'bob@example.test')
  })

  it('works without a body (the service refuses the missing email)', async () => {
    shareFile.mockRejectedValueOnce(new ShareError(400, 'Enter the email of a SecureShare user'))
    const res = await request(app).post(`/api/files/${FILE_ID}/shares`)
    expect(res.status).toBe(400)
    expect(shareFile).toHaveBeenCalledWith('test-owner', FILE_ID, undefined)
  })

  it('returns 404 for an unknown file', async () => {
    const res = await request(app).post(`/api/files/${UNKNOWN_ID}/shares`).send({ email: 'bob@example.test' })
    expect(res.status).toBe(404)
  })

  it('returns 404 for an id that is not a UUID, without calling the service', async () => {
    const res = await request(app).post('/api/files/123/shares').send({ email: 'bob@example.test' })
    expect(res.status).toBe(404)
    expect(shareFile).not.toHaveBeenCalled()
  })

  it('returns 403 for a file that is not clean', async () => {
    shareFile.mockRejectedValueOnce(new QuarantineError('pending'))
    const res = await request(app).post(`/api/files/${FILE_ID}/shares`).send({ email: 'bob@example.test' })
    expect(res.status).toBe(403)
  })

  it('returns 409 when the file is already shared with this user', async () => {
    shareFile.mockRejectedValueOnce(new ShareError(409, 'This file is already shared with this user'))
    const res = await request(app).post(`/api/files/${FILE_ID}/shares`).send({ email: 'bob@example.test' })
    expect(res.status).toBe(409)
  })
})

describe('GET /api/shares', () => {
  it('returns my shares', async () => {
    const res = await request(app).get('/api/shares')
    expect(res.status).toBe(200)
    expect(res.body.shares).toHaveLength(1)
    expect(listMyShares).toHaveBeenCalledWith('test-owner')
  })

  it('returns 500 when the database fails', async () => {
    listMyShares.mockRejectedValueOnce(new Error('db down'))
    expect((await request(app).get('/api/shares')).status).toBe(500)
  })
})

describe('DELETE /api/shares/:shareId', () => {
  it('revokes a share and returns 204', async () => {
    const res = await request(app).delete(`/api/shares/${SHARE_ID}`)
    expect(res.status).toBe(204)
    expect(revokeShare).toHaveBeenCalledWith('test-owner', SHARE_ID)
  })

  it('returns 404 for an unknown share', async () => {
    expect((await request(app).delete(`/api/shares/${UNKNOWN_ID}`)).status).toBe(404)
  })

  it('returns 404 for an id that is not a UUID, without calling the service', async () => {
    expect((await request(app).delete('/api/shares/123')).status).toBe(404)
    expect(revokeShare).not.toHaveBeenCalled()
  })

  it('returns 500 when the database fails', async () => {
    revokeShare.mockRejectedValueOnce(new Error('db down'))
    expect((await request(app).delete(`/api/shares/${SHARE_ID}`)).status).toBe(500)
  })
})

describe('GET /api/shared-with-me', () => {
  it('returns the files and folders shared with me', async () => {
    const res = await request(app).get('/api/shared-with-me')
    expect(res.status).toBe(200)
    expect(res.body.files[0].original_name).toBe('report.pdf')
    expect(res.body.folders[0].name).toBe('Invoices')
    expect(listSharedWithMe).toHaveBeenCalledWith('test-owner')
    expect(listFoldersSharedWithMe).toHaveBeenCalledWith('test-owner')
  })

  it('returns 500 when the database fails', async () => {
    listSharedWithMe.mockRejectedValueOnce(new Error('db down'))
    expect((await request(app).get('/api/shared-with-me')).status).toBe(500)
  })
})

describe('GET /api/shared-with-me/:fileId/download', () => {
  it('sends the file as an attachment', async () => {
    const res = await request(app).get(`/api/shared-with-me/${FILE_ID}/download`)
    expect(res.status).toBe(200)
    expect(res.headers['content-disposition']).toContain('report.txt')
    expect(res.text).toBe('hello')
  })

  it('sends a generic type when the file has none', async () => {
    downloadSharedFile.mockResolvedValueOnce({ name: 'data', mimeType: null, content: Buffer.from('x') })
    const res = await request(app).get(`/api/shared-with-me/${FILE_ID}/download`)
    expect(res.headers['content-type']).toContain('application/octet-stream')
  })

  it('returns 404 when the file is not shared with me', async () => {
    expect((await request(app).get(`/api/shared-with-me/${UNKNOWN_ID}/download`)).status).toBe(404)
  })

  it('returns 404 for an id that is not a UUID', async () => {
    expect((await request(app).get('/api/shared-with-me/123/download')).status).toBe(404)
    expect(downloadSharedFile).not.toHaveBeenCalled()
  })

  it('returns 403 when the file is no longer clean', async () => {
    downloadSharedFile.mockRejectedValueOnce(new QuarantineError('malicious'))
    expect((await request(app).get(`/api/shared-with-me/${FILE_ID}/download`)).status).toBe(403)
  })
})

describe('POST /api/folders/:folderId/shares', () => {
  it('shares a folder and returns 201', async () => {
    const res = await request(app).post(`/api/folders/${FOLDER_ID}/shares`).send({ email: 'bob@example.test' })
    expect(res.status).toBe(201)
    expect(res.body.share.folder_name).toBe('Invoices')
    expect(shareFolder).toHaveBeenCalledWith('test-owner', FOLDER_ID, 'bob@example.test')
  })

  it('returns 404 for an unknown folder', async () => {
    const res = await request(app).post(`/api/folders/${UNKNOWN_ID}/shares`).send({ email: 'bob@example.test' })
    expect(res.status).toBe(404)
    expect(res.body.message).toBe('Folder not found')
  })

  it('returns 404 for an id that is not a UUID, without calling the service', async () => {
    expect((await request(app).post('/api/folders/123/shares').send({})).status).toBe(404)
    expect(shareFolder).not.toHaveBeenCalled()
  })

  it('returns 409 when the folder is already shared with this user', async () => {
    shareFolder.mockRejectedValueOnce(new ShareError(409, 'This folder is already shared with this user'))
    const res = await request(app).post(`/api/folders/${FOLDER_ID}/shares`).send({ email: 'bob@example.test' })
    expect(res.status).toBe(409)
  })
})

describe('GET /api/shared-with-me/folders/:folderId', () => {
  it('shows what is inside a shared folder', async () => {
    const res = await request(app).get(`/api/shared-with-me/folders/${FOLDER_ID}`)
    expect(res.status).toBe(200)
    expect(res.body.folder.name).toBe('Invoices')
    expect(getSharedFolderContent).toHaveBeenCalledWith('test-owner', FOLDER_ID)
  })

  it('returns 404 when the folder is not shared with me', async () => {
    expect((await request(app).get(`/api/shared-with-me/folders/${UNKNOWN_ID}`)).status).toBe(404)
  })

  it('returns 404 for an id that is not a UUID', async () => {
    expect((await request(app).get('/api/shared-with-me/folders/123')).status).toBe(404)
    expect(getSharedFolderContent).not.toHaveBeenCalled()
  })

  it('returns 500 when the database fails', async () => {
    getSharedFolderContent.mockRejectedValueOnce(new Error('db down'))
    expect((await request(app).get(`/api/shared-with-me/folders/${FOLDER_ID}`)).status).toBe(500)
  })
})
